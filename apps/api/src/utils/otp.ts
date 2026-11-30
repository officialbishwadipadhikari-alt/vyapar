import crypto from "node:crypto";
import { prisma } from "../database/prisma.js";
import { AppError } from "./errors.js";
import { sendOtpEmail, type OtpEmailPurpose } from "../integrations/mailer.js";

export const OTP_EXPIRY_SECONDS = 10 * 60; // 10 minutes
export const OTP_RESEND_COOLDOWN_SECONDS = 60; // 60 seconds
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_MAX_PER_EMAIL_PER_HOUR = 5;
export const OTP_MAX_PER_IP_PER_HOUR = 10;

// In-memory IP bucket for anti-enumeration requests that do not create an OTP row
// (Database OTPVerification rows also enforce multi-instance limits for issued OTPs).
const ipHourlyBuckets = new Map<string, number[]>();

export function resetOtpRateLimitsForTesting(): void {
  ipHourlyBuckets.clear();
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidEmailAddress(email: string): boolean {
  const normalized = normalizeEmail(email);
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalized) && normalized.length <= 254;
}

function getOtpHmacSecret(): string {
  const secret =
    process.env.OTP_HMAC_SECRET || process.env.JWT_ACCESS_SECRET || process.env.JWT_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("FATAL: OTP_HMAC_SECRET or JWT_ACCESS_SECRET must be set in production.");
    }
    return "vyaparos-dev-otp-hmac-secret-do-not-use-in-prod";
  }
  return secret;
}

export function generateSixDigitOtp(): string {
  return crypto.randomInt(100000, 1000000).toString();
}

export function computeOtpHmac(params: {
  purpose: string;
  target: string;
  code: string;
  organizationId?: string | null;
}): string {
  const orgPart = params.organizationId || "platform";
  const payload = `${orgPart}:${params.purpose}:${params.target.trim().toLowerCase()}:${params.code.trim()}`;
  return crypto.createHmac("sha256", getOtpHmacSecret()).update(payload).digest("hex");
}

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  const aBuf = Buffer.from(aHex, "hex");
  const bBuf = Buffer.from(bHex, "hex");
  if (aBuf.length !== bBuf.length || aBuf.length === 0) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

export async function checkOtpSendRateLimits(params: {
  email: string;
  ipAddress: string;
  purpose: OtpEmailPurpose;
  organizationId?: string | null;
  now?: Date;
}): Promise<void> {
  const now = params.now ?? new Date();
  const normalizedEmail = normalizeEmail(params.email);
  const ip = (params.ipAddress || "unknown").trim();
  const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);

  // 1. Check IP hourly limit (max 10 OTP emails / IP / hour across DB + anti-enumeration memory bucket)
  const recentMemIp = (ipHourlyBuckets.get(ip) || []).filter((ts) => ts > oneHourAgo.getTime());
  ipHourlyBuckets.set(ip, recentMemIp);

  const dbIpCount = await prisma.oTPVerification.count({
    where: {
      ipAddress: ip,
      createdAt: { gte: oneHourAgo },
      purpose: { in: ["CUSTOMER_AUTH", "EMAIL_VERIFY", "PASSWORD_RESET"] },
    },
  });

  if (Math.max(recentMemIp.length, dbIpCount) >= OTP_MAX_PER_IP_PER_HOUR) {
    throw new AppError(
      429,
      "OTP_IP_RATE_LIMIT",
      "Too many verification requests from this network. Please wait before trying again. / धेरै पटक कोड मागिएको छ, कृपया केही समय प्रतीक्षा गर्नुहोस्।"
    );
  }

  // 2. Check Email hourly limit (max 5 OTP emails / email / hour)
  const emailHourCount = await prisma.oTPVerification.count({
    where: {
      targetEmail: normalizedEmail,
      createdAt: { gte: oneHourAgo },
    },
  });

  if (emailHourCount >= OTP_MAX_PER_EMAIL_PER_HOUR) {
    throw new AppError(
      429,
      "OTP_EMAIL_RATE_LIMIT",
      "Maximum 5 verification codes per hour reached for this email address. Please try again later. / यस इमेलमा प्रति घण्टा अधिकतम ५ पटक मात्र कोड पठाउन सकिन्छ।"
    );
  }

  // 3. Check 60-second resend cooldown for same (purpose, organizationId, targetEmail)
  const latestChallenge = await prisma.oTPVerification.findFirst({
    where: {
      purpose: params.purpose,
      targetEmail: normalizedEmail,
      organizationId: params.organizationId ?? null,
    },
    orderBy: { createdAt: "desc" },
  });

  if (latestChallenge) {
    const elapsedMs = now.getTime() - latestChallenge.createdAt.getTime();
    const cooldownMs = OTP_RESEND_COOLDOWN_SECONDS * 1000;
    if (elapsedMs < cooldownMs) {
      const retryAfterSeconds = Math.max(1, Math.ceil((cooldownMs - elapsedMs) / 1000));
      throw new AppError(
        429,
        "OTP_RESEND_COOLDOWN",
        `Please wait ${retryAfterSeconds}s before requesting another code. / अर्को कोड माग्न ${retryAfterSeconds} सेकेन्ड पर्खनुहोस्।`,
        { retryAfterSeconds }
      );
    }
  }
}

export function recordIpOtpAttempt(ipAddress: string, now: Date = new Date()): void {
  const ip = (ipAddress || "unknown").trim();
  const oneHourAgoMs = now.getTime() - 60 * 60 * 1000;
  const list = (ipHourlyBuckets.get(ip) || []).filter((ts) => ts > oneHourAgoMs);
  list.push(now.getTime());
  ipHourlyBuckets.set(ip, list);
}

export async function issueEmailOtpChallenge(params: {
  email: string;
  purpose: Exclude<OtpEmailPurpose, "PICKUP_ORDER_CODE">;
  ipAddress: string;
  organizationId?: string | null;
  storeName?: string;
  storeNameNe?: string;
  now?: Date;
}): Promise<{
  challengeId: string;
  expiresAt: Date;
  expiresInSeconds: number;
  resendCooldownSeconds: number;
  devMailPreviewUrl?: string;
}> {
  const now = params.now ?? new Date();
  const normalizedEmail = normalizeEmail(params.email);
  if (!isValidEmailAddress(normalizedEmail)) {
    throw new AppError(400, "INVALID_EMAIL", "Please enter a valid email address. / कृपया सही इमेल ठेगाना राख्नुहोस्।");
  }

  await checkOtpSendRateLimits({
    email: normalizedEmail,
    ipAddress: params.ipAddress,
    purpose: params.purpose,
    organizationId: params.organizationId ?? null,
    now,
  });

  const otpCode = generateSixDigitOtp();
  const otpHash = computeOtpHmac({
    purpose: params.purpose,
    target: normalizedEmail,
    code: otpCode,
    organizationId: params.organizationId ?? null,
  });
  const expiresAt = new Date(now.getTime() + OTP_EXPIRY_SECONDS * 1000);

  // Expire any older unverified challenge for this same tuple so only the latest code is valid
  await prisma.oTPVerification.updateMany({
    where: {
      purpose: params.purpose,
      targetEmail: normalizedEmail,
      organizationId: params.organizationId ?? null,
      isVerified: false,
      expiresAt: { gt: now },
    },
    data: {
      expiresAt: now,
    },
  });

  const challenge = await prisma.oTPVerification.create({
    data: {
      organizationId: params.organizationId ?? null,
      purpose: params.purpose,
      targetEmail: normalizedEmail,
      otpHash,
      attemptCount: 0,
      maxAttempts: OTP_MAX_ATTEMPTS,
      ipAddress: (params.ipAddress || "unknown").trim(),
      expiresAt,
      createdAt: now,
    },
  });

  recordIpOtpAttempt(params.ipAddress, now);

  let devMailPreviewUrl: string | undefined;
  try {
    const mailResult = await sendOtpEmail({
      to: normalizedEmail,
      otpCode,
      purpose: params.purpose,
      storeName: params.storeName,
      storeNameNe: params.storeNameNe,
    });
    if (process.env.NODE_ENV === "development" && mailResult?.devPreviewUrl) {
      devMailPreviewUrl = mailResult.devPreviewUrl;
    }
  } catch (err) {
    // Roll back unsendable challenge so user isn't stuck on 60s cooldown after SMTP outage
    await prisma.oTPVerification.delete({ where: { id: challenge.id } }).catch(() => undefined);
    throw err;
  }

  return {
    challengeId: challenge.id,
    expiresAt,
    expiresInSeconds: OTP_EXPIRY_SECONDS,
    resendCooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
    ...(devMailPreviewUrl ? { devMailPreviewUrl } : {}),
  };
}

export async function verifyEmailOtpChallenge(params: {
  email: string;
  code: string;
  purpose: Exclude<OtpEmailPurpose, "PICKUP_ORDER_CODE">;
  organizationId?: string | null;
  now?: Date;
}): Promise<{ challengeId: string }> {
  const now = params.now ?? new Date();
  const normalizedEmail = normalizeEmail(params.email);
  const trimmedCode = params.code.trim();

  if (!/^\d{6}$/.test(trimmedCode)) {
    throw new AppError(400, "INVALID_OTP_FORMAT", "Verification code must be 6 digits. / कोड ६ अंकको हुनुपर्छ।");
  }

  const challenge = await prisma.oTPVerification.findFirst({
    where: {
      purpose: params.purpose,
      targetEmail: normalizedEmail,
      organizationId: params.organizationId ?? null,
    },
    orderBy: { createdAt: "desc" },
  });

  if (!challenge || challenge.isVerified) {
    throw new AppError(
      400,
      "OTP_INVALID_OR_EXPIRED",
      "Invalid or expired verification code. Please request a new code. / कोड मिलेन वा म्याद सकियो।"
    );
  }

  if (challenge.lockedAt || challenge.attemptCount >= challenge.maxAttempts) {
    throw new AppError(
      429,
      "OTP_CHALLENGE_LOCKED",
      "Too many incorrect attempts. This code is locked — please request a new verification code. / ५ पटक गलत कोड प्रयास भएकोले यो कोड बन्द गरियो। नयाँ कोड माग्नुहोस्।",
      { attemptsRemaining: 0 }
    );
  }

  if (challenge.expiresAt.getTime() <= now.getTime()) {
    throw new AppError(
      400,
      "OTP_EXPIRED",
      "Verification code has expired (valid for 10 minutes). Please request a new code. / १० मिनेटको समय सकियो, कृपया नयाँ कोड माग्नुहोस्।"
    );
  }

  const expectedHash = computeOtpHmac({
    purpose: params.purpose,
    target: normalizedEmail,
    code: trimmedCode,
    organizationId: params.organizationId ?? null,
  });

  if (!timingSafeHexEqual(challenge.otpHash, expectedHash)) {
    const nextAttempts = challenge.attemptCount + 1;
    const isNowLocked = nextAttempts >= challenge.maxAttempts;
    const attemptsRemaining = Math.max(0, challenge.maxAttempts - nextAttempts);

    await prisma.oTPVerification.update({
      where: { id: challenge.id },
      data: {
        attemptCount: nextAttempts,
        ...(isNowLocked ? { lockedAt: now } : {}),
      },
    });

    if (isNowLocked) {
      throw new AppError(
        429,
        "OTP_CHALLENGE_LOCKED",
        "Too many incorrect attempts. This code is locked — please request a new verification code. / ५ पटक गलत प्रयास भयो, कृपया नयाँ कोड माग्नुहोस्।",
        { attemptsRemaining: 0 }
      );
    }

    throw new AppError(
      400,
      "INVALID_OTP",
      `Incorrect verification code (${attemptsRemaining} attempt${attemptsRemaining === 1 ? "" : "s"} remaining). / गलत कोड (${attemptsRemaining} प्रयास बाँकी)।`,
      { attemptsRemaining }
    );
  }

  // Single-use atomic mark verified
  const updated = await prisma.oTPVerification.updateMany({
    where: {
      id: challenge.id,
      isVerified: false,
      lockedAt: null,
    },
    data: {
      isVerified: true,
      verifiedAt: now,
    },
  });

  if (updated.count !== 1) {
    throw new AppError(400, "OTP_ALREADY_USED", "This verification code has already been used.");
  }

  return { challengeId: challenge.id };
}
