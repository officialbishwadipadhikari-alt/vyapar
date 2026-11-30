import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { loginSchema, registerSchema, registerSendOtpSchema } from "@vyaparos/validation";
import { ROLE_PERMISSIONS, type UserRole } from "@vyaparos/types";
import { prisma } from "../database/prisma.js";
import { provisionOrganizationDefaults } from "../database/provisionOrganization.js";
import {
  authenticate,
  invalidateAuthSessionCache,
  invalidateUserAuthCache,
} from "../middleware/auth.js";
import { AppError } from "../utils/errors.js";
import { writeAuditLog } from "../utils/audit.js";
import {
  OTP_EXPIRY_SECONDS,
  OTP_RESEND_COOLDOWN_SECONDS,
  checkOtpSendRateLimits,
  isValidEmailAddress,
  issueEmailOtpChallenge,
  normalizeEmail,
  recordIpOtpAttempt,
  verifyEmailOtpChallenge,
} from "../utils/otp.js";

export const BCRYPT_SALT_ROUNDS = 12;
const DEFAULT_ACCESS_TOKEN_TTL = "15m";
const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOGIN_LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes

function hashToken(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

function normalizePhone(input: string): string {
  return input.replace(/^\+?977[-\s]?/, "").replace(/\s|-/g, "");
}

function getAccessTokenTtl(): string {
  return process.env.JWT_ACCESS_EXPIRES_IN?.trim() || DEFAULT_ACCESS_TOKEN_TTL;
}

async function buildAuthPayload(
  app: FastifyInstance,
  userId: string,
  deviceName = "Web Client",
  ipAddress?: string,
  userAgent?: string
) {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    include: {
      memberships: {
        where: { isActive: true },
        include: {
          organization: {
            include: {
              branches: { where: { isActive: true }, orderBy: { isMain: "desc" } },
              settings: true,
              subscriptions: { where: { status: "ACTIVE" }, take: 1, orderBy: { createdAt: "desc" } },
            },
          },
        },
      },
    },
  });

  const session = await prisma.session.create({
    data: {
      userId: user.id,
      deviceName,
      ipAddress: ipAddress ?? null,
      userAgent: userAgent ?? null,
    },
  });

  const rawRefresh = crypto.randomBytes(40).toString("hex");
  const refreshHash = hashToken(rawRefresh);

  await prisma.refreshToken.create({
    data: {
      sessionId: session.id,
      userId: user.id,
      tokenHash: refreshHash,
      expiresAt: new Date(Date.now() + 30 * 86_400_000),
    },
  });

  const accessToken = app.jwt.sign(
    { sub: user.id, sid: session.id, sa: user.isSuperAdmin },
    { expiresIn: getAccessTokenTtl() }
  );

  const organizations = user.memberships.map((m) => {
    const role = (user.isSuperAdmin ? "SUPER_ADMIN" : m.role) as UserRole;
    return {
      id: m.organization.id,
      name: m.organization.name,
      nameNe: m.organization.nameNe,
      slug: m.organization.slug,
      panNumber: m.organization.panNumber,
      vatRegistered: m.organization.vatRegistered,
      city: m.organization.city,
      province: m.organization.province,
      fiscalYearCode: m.organization.fiscalYearCode,
      role,
      assignedBranchId: m.branchId,
      permissions: ROLE_PERMISSIONS[role] ?? [],
      branches: m.organization.branches,
      settings: m.organization.settings,
      subscription: m.organization.subscriptions[0] ?? null,
    };
  });

  return {
    user: {
      id: user.id,
      email: user.email,
      phone: user.phone,
      fullName: user.fullName,
      isSuperAdmin: user.isSuperAdmin,
      isVerified: user.isVerified,
      isEmailVerified: user.isEmailVerified,
      mustChangePassword: user.mustChangePassword,
      preferredLocale: user.preferredLocale,
    },
    organizations,
    accessToken,
    refreshToken: rawRefresh,
    sessionId: session.id,
  };
}

function resolveDefaultNepalCoords(city: string, province: string): { lat: number; lng: number } {
  const c = city.trim().toLowerCase();
  const p = province.trim().toLowerCase();
  if (c.includes("bhadrapur")) return { lat: 26.5444, lng: 88.0944 };
  if (c.includes("birtamode")) return { lat: 26.6438, lng: 87.9912 };
  if (c.includes("damak")) return { lat: 26.6646, lng: 87.7011 };
  if (c.includes("biratnagar") || c.includes("itahari") || c.includes("dharan"))
    return { lat: 26.4525, lng: 87.2718 };
  if (c.includes("kathmandu") || c.includes("lalitpur") || c.includes("bhaktapur"))
    return { lat: 27.7172, lng: 85.324 };
  if (c.includes("pokhara")) return { lat: 28.2096, lng: 83.9856 };
  if (c.includes("butwal") || c.includes("bhairahawa")) return { lat: 27.7006, lng: 83.4484 };
  if (c.includes("chitwan") || c.includes("bharatpur")) return { lat: 27.6833, lng: 84.4333 };
  if (c.includes("janakpur") || c.includes("birgunj")) return { lat: 26.7271, lng: 85.9407 };
  if (p.includes("bagmati")) return { lat: 27.7172, lng: 85.324 };
  if (p.includes("gandaki")) return { lat: 28.2096, lng: 83.9856 };
  if (p.includes("lumbini")) return { lat: 27.7006, lng: 83.4484 };
  if (p.includes("madhesh")) return { lat: 26.7271, lng: 85.9407 };
  if (p.includes("karnali")) return { lat: 28.5975, lng: 81.6276 };
  if (p.includes("sudurpashchim")) return { lat: 28.7014, lng: 80.5898 };
  return { lat: 26.5444, lng: 88.0944 }; // Default Koshi Province
}

export async function authRoutes(app: FastifyInstance) {
  // POST /api/v1/auth/register/send-otp (Step 1 of New Business Registration — verifies Gmail before provisioning)
  app.post(
    "/auth/register/send-otp",
    {
      config: {
        rateLimit: { max: 8, timeWindow: "1 minute" },
      },
    },
    async (request) => {
      const body = registerSendOtpSchema.parse(request.body);
      const cleanEmail = normalizeEmail(body.email);
      const cleanPhone = normalizePhone(body.phone);

      const existing = await prisma.user.findFirst({
        where: { OR: [{ email: cleanEmail }, { phone: cleanPhone }] },
      });
      if (existing) {
        throw new AppError(
          409,
          "USER_EXISTS",
          "An account with this email or Nepali mobile number already exists. Please Sign In or Reset Password. / यो इमेल वा मोबाइल नम्बर पहिले नै दर्ता छ।"
        );
      }

      const issued = await issueEmailOtpChallenge({
        email: cleanEmail,
        purpose: "EMAIL_VERIFY",
        ipAddress: request.ip,
        storeName: body.businessName,
        storeNameNe: body.businessNameNe || undefined,
      });

      return {
        data: {
          sent: true,
          email: cleanEmail,
          deliveryChannel: "EMAIL",
          expiresInSeconds: issued.expiresInSeconds,
          resendCooldownSeconds: issued.resendCooldownSeconds,
          ...(issued.devMailPreviewUrl ? { devMailPreviewUrl: issued.devMailPreviewUrl } : {}),
          message: `We sent a 6-digit verification code to ${cleanEmail}. Enter it below to complete your business registration. / ${cleanEmail} मा ६-अंकको कोड पठाइएको छ।`,
        },
      };
    }
  );

  // POST /api/v1/auth/register (Step 2 — verifies 6-digit Gmail OTP & provisions Organization + Nepal Chart of Accounts)
  app.post(
    "/auth/register",
    {
      config: {
        rateLimit: { max: 5, timeWindow: "1 minute" },
      },
    },
    async (request, reply) => {
      const body = registerSchema.parse(request.body);
      const cleanPhone = normalizePhone(body.phone);
      const cleanEmail = normalizeEmail(body.email);

      const existing = await prisma.user.findFirst({
        where: { OR: [{ email: cleanEmail }, { phone: cleanPhone }] },
      });
      if (existing) {
        throw new AppError(
          409,
          "USER_EXISTS",
          "An account with this email or Nepali phone number already exists."
        );
      }

      // Enforce 6-digit email OTP verification on registration in development & production
      // (and in test whenever otpCode is supplied)
      const requireEmailOtp = process.env.NODE_ENV !== "test" || Boolean(body.otpCode);
      if (requireEmailOtp) {
        if (!body.otpCode) {
          throw new AppError(
            400,
            "EMAIL_OTP_REQUIRED",
            "Please verify your email address with the 6-digit OTP code before creating your business workspace. / व्यवसाय दर्ता पूरा गर्न ६-अंकको इमेल कोड राख्नुहोस्।"
          );
        }
        await verifyEmailOtpChallenge({
          email: cleanEmail,
          code: body.otpCode,
          purpose: "EMAIL_VERIFY",
        });
      }

      const passwordHash = await bcrypt.hash(body.password, BCRYPT_SALT_ROUNDS);
      const slugBase = body.businessName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      const slug = `${slugBase || "nepal-pasal"}-${crypto.randomBytes(2).toString("hex")}`;
      const coords = resolveDefaultNepalCoords(body.city, body.province);

      const created = await prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            email: cleanEmail,
            phone: cleanPhone,
            passwordHash,
            fullName: body.fullName,
            isEmailVerified: requireEmailOtp,
            isVerified: true,
          },
        });

        const org = await tx.organization.create({
          data: {
            name: body.businessName,
            nameNe: body.businessNameNe || null,
            slug,
            businessType: body.businessType,
            panNumber: body.panNumber || null,
            vatNumber: body.vatRegistered ? body.panNumber || null : null,
            vatRegistered: body.vatRegistered,
            phone: cleanPhone,
            email: cleanEmail,
            city: body.city,
            province: body.province,
            fiscalYearCode: "2083/84",
          },
        });

        const branch = await tx.branch.create({
          data: {
            organizationId: org.id,
            name: body.branchName || "Main Branch",
            code: "BR-MAIN",
            city: body.city,
            phone: cleanPhone,
            latitude: coords.lat,
            longitude: coords.lng,
            deliveryRadiusKm: 10,
            deliveryAvailable: true,
            pickupAvailable: true,
            isMain: true,
          },
        });

        await tx.membership.create({
          data: {
            userId: user.id,
            organizationId: org.id,
            branchId: branch.id,
            role: "BUSINESS_OWNER",
          },
        });

        await provisionOrganizationDefaults(tx, {
          organizationId: org.id,
          mainBranchId: branch.id,
          tier: "STARTER",
        });

        await writeAuditLog(tx, {
          organizationId: org.id,
          branchId: branch.id,
          userId: user.id,
          action: "BUSINESS_REGISTERED",
          entityType: "Organization",
          entityId: org.id,
          ipAddress: request.ip,
          details: {
            businessName: org.name,
            city: org.city,
            email: cleanEmail,
            emailVerified: requireEmailOtp,
          },
        });

        return { user, org };
      }, { maxWait: 15000, timeout: 30000 });

      const authData = await buildAuthPayload(
        app,
        created.user.id,
        "Registration Session",
        request.ip,
        request.headers["user-agent"]
      );

      return reply.code(201).send({
        data: {
          ...authData,
          emailVerificationRequired: !requireEmailOtp,
          emailVerificationDispatched: requireEmailOtp,
        },
      });
    }
  );

  // POST /api/v1/auth/login
  app.post(
    "/auth/login",
    {
      config: {
        rateLimit: { max: 10, timeWindow: "1 minute" },
      },
    },
    async (request) => {
      const body = loginSchema.parse(request.body);
      const identifier = body.identifier.trim();
      const cleanPhone = normalizePhone(identifier);
      const now = new Date();

      const user = await prisma.user.findFirst({
        where: {
          OR: [{ email: identifier.toLowerCase() }, { phone: cleanPhone }, { phone: identifier }],
        },
      });

      if (!user || !user.isActive) {
        await writeAuditLog(prisma, {
          action: "USER_LOGIN_FAILED",
          entityType: "User",
          ipAddress: request.ip,
          details: { reason: "UNKNOWN_OR_INACTIVE_IDENTIFIER" },
        });
        throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email/phone or password.");
      }

      if (user.lockedUntil && user.lockedUntil.getTime() > now.getTime()) {
        const retryAfterSeconds = Math.ceil((user.lockedUntil.getTime() - now.getTime()) / 1000);
        await writeAuditLog(prisma, {
          userId: user.id,
          action: "USER_LOGIN_BLOCKED_LOCKOUT",
          entityType: "User",
          entityId: user.id,
          ipAddress: request.ip,
          details: { retryAfterSeconds },
        });
        throw new AppError(
          429,
          "ACCOUNT_TEMPORARILY_LOCKED",
          `Account temporarily locked due to repeated failed sign-in attempts. Try again in ${Math.ceil(retryAfterSeconds / 60)} minute(s).`,
          { retryAfterSeconds }
        );
      }

      const matches = await bcrypt.compare(body.password, user.passwordHash);
      if (!matches) {
        const nextFailed = user.failedLoginAttempts + 1;
        const shouldLock = nextFailed >= MAX_FAILED_LOGIN_ATTEMPTS;
        await prisma.user.update({
          where: { id: user.id },
          data: {
            failedLoginAttempts: nextFailed,
            ...(shouldLock ? { lockedUntil: new Date(now.getTime() + LOGIN_LOCKOUT_MS) } : {}),
          },
        });
        await writeAuditLog(prisma, {
          userId: user.id,
          action: shouldLock ? "USER_ACCOUNT_LOCKED" : "USER_LOGIN_FAILED",
          entityType: "User",
          entityId: user.id,
          ipAddress: request.ip,
          details: { failedLoginAttempts: nextFailed },
        });
        throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email/phone or password.");
      }

      if (user.failedLoginAttempts > 0 || user.lockedUntil) {
        await prisma.user.update({
          where: { id: user.id },
          data: { failedLoginAttempts: 0, lockedUntil: null },
        });
      }

      const authData = await buildAuthPayload(
        app,
        user.id,
        body.deviceName ?? "Web Counter Session",
        request.ip,
        request.headers["user-agent"]
      );

      await writeAuditLog(prisma, {
        organizationId: authData.organizations[0]?.id ?? null,
        userId: user.id,
        action: "USER_LOGIN",
        entityType: "Session",
        entityId: authData.sessionId,
        ipAddress: request.ip,
      });

      return { data: authData };
    }
  );

  // POST /api/v1/auth/refresh (Refresh Token Rotation + Token Family Reuse Detection)
  app.post(
    "/auth/refresh",
    {
      config: {
        rateLimit: { max: 20, timeWindow: "1 minute" },
      },
    },
    async (request) => {
      const { refreshToken } = request.body as { refreshToken?: string };
      if (!refreshToken) {
        throw new AppError(400, "REFRESH_TOKEN_MISSING", "Refresh token is required.");
      }

      const incomingHash = hashToken(refreshToken);
      const stored = await prisma.refreshToken.findUnique({
        where: { tokenHash: incomingHash },
        include: { session: true, user: true },
      });

      if (!stored || stored.revokedAt || stored.expiresAt < new Date() || !stored.session.isValid) {
        if (stored?.revokedAt) {
          // Refresh-token reuse detected — revoke entire session & all refresh tokens in this family!
          const now = new Date();
          await prisma.$transaction([
            prisma.session.update({
              where: { id: stored.sessionId },
              data: { isValid: false },
            }),
            prisma.refreshToken.updateMany({
              where: { sessionId: stored.sessionId, revokedAt: null },
              data: { revokedAt: now },
            }),
          ]);
          await writeAuditLog(prisma, {
            userId: stored.userId,
            action: "REFRESH_TOKEN_REUSE_DETECTED",
            entityType: "Session",
            entityId: stored.sessionId,
            ipAddress: request.ip,
          });
          throw new AppError(
            401,
            "REFRESH_TOKEN_REUSE",
            "Refresh token reuse detected. Session revoked for security — please sign in again."
          );
        }
        throw new AppError(401, "REFRESH_TOKEN_INVALID", "Refresh token expired or revoked.");
      }

      const newRawRefresh = crypto.randomBytes(40).toString("hex");
      const newHash = hashToken(newRawRefresh);

      await prisma.$transaction([
        prisma.refreshToken.update({
          where: { id: stored.id },
          data: { revokedAt: new Date(), replacedByTokenHash: newHash },
        }),
        prisma.refreshToken.create({
          data: {
            sessionId: stored.sessionId,
            userId: stored.userId,
            tokenHash: newHash,
            expiresAt: new Date(Date.now() + 30 * 86_400_000),
          },
        }),
        prisma.session.update({
          where: { id: stored.sessionId },
          data: { lastActiveAt: new Date() },
        }),
      ]);

      const accessToken = app.jwt.sign(
        { sub: stored.userId, sid: stored.sessionId, sa: stored.user.isSuperAdmin },
        { expiresIn: getAccessTokenTtl() }
      );

      return { data: { accessToken, refreshToken: newRawRefresh } };
    }
  );

  // POST /api/v1/auth/otp/send (Merchant Email Verification OTP — generic anti-enumeration response)
  app.post(
    "/auth/otp/send",
    {
      config: {
        rateLimit: { max: 10, timeWindow: "1 minute" },
      },
    },
    async (request) => {
      const { email } = (request.body ?? {}) as { email?: string };
      if (!email || !isValidEmailAddress(email)) {
        throw new AppError(400, "EMAIL_REQUIRED", "A valid email address is required.");
      }
      const cleanEmail = normalizeEmail(email);

      await checkOtpSendRateLimits({
        email: cleanEmail,
        ipAddress: request.ip,
        purpose: "EMAIL_VERIFY",
      });

      let devMailPreviewUrl: string | undefined;
      const user = await prisma.user.findUnique({ where: { email: cleanEmail } });
      if (user && user.isActive) {
        const issued = await issueEmailOtpChallenge({
          email: cleanEmail,
          purpose: "EMAIL_VERIFY",
          ipAddress: request.ip,
        });
        devMailPreviewUrl = issued.devMailPreviewUrl;
      } else {
        recordIpOtpAttempt(request.ip);
      }

      return {
        data: {
          sent: true,
          deliveryChannel: "EMAIL",
          expiresInSeconds: OTP_EXPIRY_SECONDS,
          resendCooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
          ...(devMailPreviewUrl ? { devMailPreviewUrl } : {}),
          message:
            "If an active account matches this email address, a 6-digit verification code has been sent. / यदि खाता उपलब्ध छ भने ६-अंकको कोड इमेलमा पठाइएको छ।",
        },
      };
    }
  );

  const handleMerchantEmailVerify = async (request: FastifyRequest) => {
    const { email, otpCode } = (request.body ?? {}) as { email?: string; otpCode?: string };
    if (!email || !otpCode) {
      throw new AppError(400, "INVALID_OTP_PAYLOAD", "Email address and 6-digit OTP code are required.");
    }
    const cleanEmail = normalizeEmail(email);

    await verifyEmailOtpChallenge({
      email: cleanEmail,
      code: otpCode,
      purpose: "EMAIL_VERIFY",
    });

    const user = await prisma.user.findUnique({ where: { email: cleanEmail } });
    if (user) {
      await prisma.user.update({
        where: { id: user.id },
        data: { isEmailVerified: true, isVerified: true },
      });
      await writeAuditLog(prisma, {
        userId: user.id,
        action: "USER_EMAIL_VERIFIED",
        entityType: "User",
        entityId: user.id,
        ipAddress: request.ip,
      });
    }

    return { data: { verified: true, isEmailVerified: true } };
  };

  // POST /api/v1/auth/verify-otp and alias /api/v1/auth/otp/verify
  app.post(
    "/auth/verify-otp",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    handleMerchantEmailVerify
  );
  app.post(
    "/auth/otp/verify",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    handleMerchantEmailVerify
  );

  // POST /api/v1/auth/forgot-password (Anti-enumeration email OTP dispatch)
  app.post(
    "/auth/forgot-password",
    {
      config: {
        rateLimit: { max: 8, timeWindow: "1 minute" },
      },
    },
    async (request) => {
      const { email } = (request.body ?? {}) as { email?: string };
      if (!email || !isValidEmailAddress(email)) {
        throw new AppError(400, "EMAIL_REQUIRED", "Please enter a valid email address.");
      }
      const cleanEmail = normalizeEmail(email);

      await checkOtpSendRateLimits({
        email: cleanEmail,
        ipAddress: request.ip,
        purpose: "PASSWORD_RESET",
      });

      let devMailPreviewUrl: string | undefined;
      const user = await prisma.user.findUnique({ where: { email: cleanEmail } });
      if (user && user.isActive) {
        const issued = await issueEmailOtpChallenge({
          email: cleanEmail,
          purpose: "PASSWORD_RESET",
          ipAddress: request.ip,
        });
        devMailPreviewUrl = issued.devMailPreviewUrl;
        await writeAuditLog(prisma, {
          userId: user.id,
          action: "PASSWORD_RESET_OTP_REQUESTED",
          entityType: "User",
          entityId: user.id,
          ipAddress: request.ip,
        });
      } else {
        recordIpOtpAttempt(request.ip);
      }

      return {
        data: {
          sent: true,
          deliveryChannel: "EMAIL",
          expiresInSeconds: OTP_EXPIRY_SECONDS,
          resendCooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
          ...(devMailPreviewUrl ? { devMailPreviewUrl } : {}),
          message:
            "If an account matches this email address, a 6-digit password reset code has been sent. / यदि खाता उपलब्ध छ भने पासवर्ड रिसेट कोड इमेलमा पठाइएको छ।",
        },
      };
    }
  );

  // POST /api/v1/auth/reset-password
  app.post(
    "/auth/reset-password",
    {
      config: {
        rateLimit: { max: 10, timeWindow: "1 minute" },
      },
    },
    async (request) => {
      const { email, otpCode, newPassword } = (request.body ?? {}) as {
        email?: string;
        otpCode?: string;
        newPassword?: string;
      };
      if (!email || !otpCode || !newPassword || newPassword.length < 8) {
        throw new AppError(
          400,
          "INVALID_RESET_PAYLOAD",
          "Email, 6-digit code, and a new password of at least 8 characters are required."
        );
      }
      const cleanEmail = normalizeEmail(email);

      await verifyEmailOtpChallenge({
        email: cleanEmail,
        code: otpCode,
        purpose: "PASSWORD_RESET",
      });

      const user = await prisma.user.findUnique({ where: { email: cleanEmail } });
      if (!user || !user.isActive) {
        throw new AppError(400, "OTP_INVALID_OR_EXPIRED", "Invalid or expired verification code.");
      }

      const passwordHash = await bcrypt.hash(newPassword, BCRYPT_SALT_ROUNDS);
      const now = new Date();

      await prisma.$transaction([
        prisma.user.update({
          where: { id: user.id },
          data: {
            passwordHash,
            isEmailVerified: true,
            mustChangePassword: false,
            failedLoginAttempts: 0,
            lockedUntil: null,
          },
        }),
        prisma.session.updateMany({
          where: { userId: user.id },
          data: { isValid: false },
        }),
        prisma.refreshToken.updateMany({
          where: { userId: user.id, revokedAt: null },
          data: { revokedAt: now },
        }),
      ]);

      await writeAuditLog(prisma, {
        userId: user.id,
        action: "USER_PASSWORD_RESET",
        entityType: "User",
        entityId: user.id,
        ipAddress: request.ip,
      });

      return { data: { reset: true } };
    }
  );

  // GET /api/v1/auth/me
  app.get("/auth/me", { preHandler: [authenticate] }, async (request) => {
    const { userId, sessionId } = request.authContext!;
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: {
        memberships: {
          where: { isActive: true },
          include: {
            organization: {
              include: {
                branches: { where: { isActive: true }, orderBy: { isMain: "desc" } },
                settings: true,
                subscriptions: { where: { status: "ACTIVE" }, take: 1, orderBy: { createdAt: "desc" } },
              },
            },
          },
        },
      },
    });

    const organizations = user.memberships.map((m) => {
      const role = (user.isSuperAdmin ? "SUPER_ADMIN" : m.role) as UserRole;
      return {
        id: m.organization.id,
        name: m.organization.name,
        nameNe: m.organization.nameNe,
        slug: m.organization.slug,
        panNumber: m.organization.panNumber,
        vatRegistered: m.organization.vatRegistered,
        city: m.organization.city,
        province: m.organization.province,
        fiscalYearCode: m.organization.fiscalYearCode,
        role,
        assignedBranchId: m.branchId,
        permissions: ROLE_PERMISSIONS[role] ?? [],
        branches: m.organization.branches,
        settings: m.organization.settings,
        subscription: m.organization.subscriptions[0] ?? null,
      };
    });

    return {
      data: {
        user: {
          id: user.id,
          email: user.email,
          phone: user.phone,
          fullName: user.fullName,
          isSuperAdmin: user.isSuperAdmin,
          isVerified: user.isVerified,
          isEmailVerified: user.isEmailVerified,
          mustChangePassword: user.mustChangePassword,
          preferredLocale: user.preferredLocale,
        },
        sessionId,
        organizations,
      },
    };
  });

  // POST /api/v1/auth/logout (Revoke current session)
  app.post("/auth/logout", { preHandler: [authenticate] }, async (request) => {
    const { userId, sessionId } = request.authContext!;
    await prisma.$transaction([
      prisma.session.updateMany({
        where: { id: sessionId, userId },
        data: { isValid: false },
      }),
      prisma.refreshToken.updateMany({
        where: { sessionId, userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
    await writeAuditLog(prisma, {
      userId,
      action: "USER_LOGOUT",
      entityType: "Session",
      entityId: sessionId,
      ipAddress: request.ip,
    });
    invalidateAuthSessionCache(sessionId);
    return { data: { loggedOut: true } };
  });

  // GET /api/v1/auth/sessions
  app.get("/auth/sessions", { preHandler: [authenticate] }, async (request) => {
    const sessions = await prisma.session.findMany({
      where: { userId: request.authContext!.userId, isValid: true },
      orderBy: { lastActiveAt: "desc" },
    });
    return {
      data: sessions.map((s) => ({
        ...s,
        isCurrent: s.id === request.authContext!.sessionId,
      })),
    };
  });

  // DELETE /api/v1/auth/sessions/:id (Logout single device)
  app.delete("/auth/sessions/:id", { preHandler: [authenticate] }, async (request) => {
    const { id } = request.params as { id: string };
    await prisma.session.updateMany({
      where: { id, userId: request.authContext!.userId },
      data: { isValid: false },
    });
    await prisma.refreshToken.updateMany({
      where: { sessionId: id, userId: request.authContext!.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await writeAuditLog(prisma, {
      userId: request.authContext!.userId,
      action: "USER_SESSION_REVOKED",
      entityType: "Session",
      entityId: id,
      ipAddress: request.ip,
    });
    invalidateAuthSessionCache(id);
    return { data: { loggedOut: true } };
  });

  // POST /api/v1/auth/logout-all
  app.post("/auth/logout-all", { preHandler: [authenticate] }, async (request) => {
    await prisma.session.updateMany({
      where: { userId: request.authContext!.userId },
      data: { isValid: false },
    });
    await prisma.refreshToken.updateMany({
      where: { userId: request.authContext!.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await writeAuditLog(prisma, {
      userId: request.authContext!.userId,
      action: "USER_LOGOUT_ALL_SESSIONS",
      entityType: "User",
      entityId: request.authContext!.userId,
      ipAddress: request.ip,
    });
    invalidateUserAuthCache(request.authContext!.userId);
    return { data: { loggedOutAll: true } };
  });

  // PATCH /api/v1/users/profile
  app.patch("/users/profile", { preHandler: [authenticate] }, async (request) => {
    const { fullName, preferredLocale } = request.body as {
      fullName?: string;
      preferredLocale?: string;
    };
    const updated = await prisma.user.update({
      where: { id: request.authContext!.userId },
      data: {
        ...(fullName ? { fullName: fullName.trim() } : {}),
        ...(preferredLocale ? { preferredLocale } : {}),
      },
    });
    return {
      data: {
        id: updated.id,
        email: updated.email,
        phone: updated.phone,
        fullName: updated.fullName,
        preferredLocale: updated.preferredLocale,
      },
    };
  });

  const handleChangePassword = async (request: FastifyRequest) => {
    const { currentPassword, newPassword } = (request.body ?? {}) as {
      currentPassword?: string;
      newPassword?: string;
    };
    if (!currentPassword || !newPassword || newPassword.length < 8) {
      throw new AppError(
        400,
        "INVALID_PASSWORD",
        "Current password and an 8+ character new password are required."
      );
    }
    const { userId, sessionId } = request.authContext!;
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const ok = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!ok) throw new AppError(400, "WRONG_PASSWORD", "Current password does not match.");
    const passwordHash = await bcrypt.hash(newPassword, BCRYPT_SALT_ROUNDS);
    const now = new Date();
    await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: { passwordHash, mustChangePassword: false },
      }),
      prisma.session.updateMany({
        where: { userId: user.id, id: { not: sessionId } },
        data: { isValid: false },
      }),
      prisma.refreshToken.updateMany({
        where: { userId: user.id, sessionId: { not: sessionId }, revokedAt: null },
        data: { revokedAt: now },
      }),
    ]);
    await writeAuditLog(prisma, {
      userId: user.id,
      action: "USER_PASSWORD_CHANGED",
      entityType: "User",
      entityId: user.id,
      ipAddress: request.ip,
    });
    invalidateUserAuthCache(user.id);
    return { data: { updated: true, mustChangePassword: false } };
  };

  // POST /api/v1/users/change-password and alias /api/v1/auth/change-password
  app.post("/users/change-password", { preHandler: [authenticate] }, handleChangePassword);
  app.post("/auth/change-password", { preHandler: [authenticate] }, handleChangePassword);
}
