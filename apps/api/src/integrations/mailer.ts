import nodemailer, { type Transporter } from "nodemailer";
import { AppError } from "../utils/errors.js";

/**
 * VyaparOS Nepal — Transactional Email & OTP Delivery Service
 *
 * Default transport: Gmail SMTP over implicit TLS (smtp.gmail.com:465) using a
 * 16-character Google App Password (GMAIL_USER + GMAIL_APP_PASSWORD).
 *
 * Switching to another transactional SMTP provider (AWS SES, Resend, Postmark, Mailgun)
 * requires ZERO code changes — set these environment variables instead:
 *   SMTP_HOST=email-smtp.ap-south-1.amazonaws.com
 *   SMTP_PORT=465
 *   SMTP_SECURE=true
 *   SMTP_USER=<smtp_username>
 *   SMTP_PASS=<smtp_password>
 *   SMTP_FROM_ADDRESS=no-reply@yourdomain.com.np
 *   MAIL_FROM_NAME="VyaparOS Nepal"
 */

export type OtpEmailPurpose =
  | "CUSTOMER_AUTH"
  | "EMAIL_VERIFY"
  | "PASSWORD_RESET"
  | "PICKUP_ORDER_CODE";

export interface SendOtpEmailInput {
  to: string;
  otpCode: string;
  purpose: OtpEmailPurpose;
  storeName?: string;
  storeNameNe?: string;
  orderNumber?: string;
  recipientName?: string;
}

export interface SentMailCapture {
  to: string;
  from: string;
  subject: string;
  text: string;
  html: string;
  purpose?: OtpEmailPurpose;
  sentAt: Date;
}

let cachedTransporter: Transporter | null = null;
let cachedEtherealTransporter: Transporter | null = null;
let testTransportOverride: ((mail: SentMailCapture) => Promise<void>) | null = null;
let mailHealthStatus: "ok" | "down" = "down";

let dailyCounterUtcDate = new Date().toISOString().slice(0, 10);
let dailySentCount = 0;

function getDeliveryMode(): "email" | "console" {
  const raw = (process.env.OTP_DELIVERY || (process.env.NODE_ENV === "production" ? "email" : "console"))
    .trim()
    .toLowerCase();
  if (raw !== "email" && raw !== "console") {
    throw new Error(`Invalid OTP_DELIVERY="${raw}". Expected "email" or "console".`);
  }
  return raw;
}

function resolveSmtpCredentials() {
  const smtpHost = process.env.SMTP_HOST?.trim();
  const smtpUser = process.env.SMTP_USER?.trim();
  const smtpPass = process.env.SMTP_PASS?.trim();
  if (smtpHost && smtpUser && smtpPass) {
    const port = Number(process.env.SMTP_PORT || 465);
    const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === "true" : port === 465;
    const fromAddress = process.env.SMTP_FROM_ADDRESS?.trim() || smtpUser;
    return {
      host: smtpHost,
      port,
      secure,
      user: smtpUser,
      pass: smtpPass,
      fromAddress,
    };
  }

  const gmailUser = process.env.GMAIL_USER?.trim();
  const gmailPass = process.env.GMAIL_APP_PASSWORD?.replace(/\s+/g, "").trim();
  if (gmailUser && gmailPass) {
    return {
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      user: gmailUser,
      pass: gmailPass,
      fromAddress: gmailUser,
    };
  }

  return null;
}

/**
 * Enforces strict production boot invariants:
 * - OTP_DELIVERY=console is strictly forbidden in NODE_ENV=production.
 * - Valid SMTP / Gmail App Password credentials must be present whenever OTP_DELIVERY=email
 *   or NODE_ENV=production.
 */
export function validateMailConfigAtBoot(env: NodeJS.ProcessEnv = process.env): void {
  const isProd = env.NODE_ENV === "production";
  const mode = (env.OTP_DELIVERY || (isProd ? "email" : "console")).trim().toLowerCase();

  if (mode !== "email" && mode !== "console") {
    throw new Error(`[Mailer] Invalid OTP_DELIVERY="${mode}". Must be "email" or "console".`);
  }

  if (isProd && mode === "console") {
    throw new Error(
      "[Mailer] FATAL: OTP_DELIVERY=console is forbidden when NODE_ENV=production. Configure OTP_DELIVERY=email with GMAIL_USER + GMAIL_APP_PASSWORD (or SMTP_HOST/SMTP_USER/SMTP_PASS)."
    );
  }

  if (mode === "email" || isProd) {
    const hasCustomSmtp = Boolean(env.SMTP_HOST?.trim() && env.SMTP_USER?.trim() && env.SMTP_PASS?.trim());
    const hasGmail = Boolean(env.GMAIL_USER?.trim() && env.GMAIL_APP_PASSWORD?.trim());
    if (!hasCustomSmtp && !hasGmail) {
      throw new Error(
        "[Mailer] FATAL: OTP_DELIVERY=email requires GMAIL_USER and GMAIL_APP_PASSWORD (or SMTP_HOST, SMTP_USER, SMTP_PASS)."
      );
    }
  }
}

function getOrCreateTransporter(): Transporter {
  if (cachedTransporter) return cachedTransporter;
  const creds = resolveSmtpCredentials();
  if (!creds) {
    throw new Error("SMTP credentials are not configured.");
  }
  cachedTransporter = nodemailer.createTransport({
    host: creds.host,
    port: creds.port,
    secure: creds.secure,
    auth: {
      user: creds.user,
      pass: creds.pass,
    },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
  return cachedTransporter;
}

export async function verifyMailerConnection(): Promise<"ok" | "down"> {
  if (testTransportOverride) {
    mailHealthStatus = "ok";
    return mailHealthStatus;
  }

  const mode = getDeliveryMode();
  if (mode === "console" && process.env.NODE_ENV !== "production") {
    mailHealthStatus = "ok";
    return mailHealthStatus;
  }

  try {
    const transporter = getOrCreateTransporter();
    await transporter.verify();
    mailHealthStatus = "ok";
  } catch {
    mailHealthStatus = "down";
  }
  return mailHealthStatus;
}

export function getMailHealthStatus(): "ok" | "down" {
  if (testTransportOverride) return "ok";
  if (process.env.NODE_ENV !== "production" && getDeliveryMode() === "console") {
    return "ok";
  }
  return mailHealthStatus;
}

function checkAndIncrementDailyQuota(): void {
  const todayUtc = new Date().toISOString().slice(0, 10);
  if (todayUtc !== dailyCounterUtcDate) {
    dailyCounterUtcDate = todayUtc;
    dailySentCount = 0;
  }
  const dailyLimit = Math.max(1, Number(process.env.DAILY_EMAIL_LIMIT || 450));
  if (dailySentCount >= dailyLimit) {
    throw new AppError(
      503,
      "EMAIL_QUOTA_REACHED",
      "Daily email verification limit reached. Please try again later or contact the store directly. / आजको इमेल सीमा पूरा भयो, कृपया केही समयपछि पुनः प्रयास गर्नुहोस्।"
    );
  }
  dailySentCount += 1;
}

export function getDailyEmailQuotaSnapshot() {
  const todayUtc = new Date().toISOString().slice(0, 10);
  if (todayUtc !== dailyCounterUtcDate) {
    return { dateUtc: todayUtc, sentCount: 0, limit: Number(process.env.DAILY_EMAIL_LIMIT || 450) };
  }
  return {
    dateUtc: dailyCounterUtcDate,
    sentCount: dailySentCount,
    limit: Number(process.env.DAILY_EMAIL_LIMIT || 450),
  };
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const PURPOSE_META: Record<
  OtpEmailPurpose,
  { en: string; ne: string; subjectPrefix: string; validityLineEn: string; validityLineNe: string }
> = {
  CUSTOMER_AUTH: {
    en: "Login",
    ne: "ग्राहक लगइन प्रमाणीकरण",
    subjectPrefix: "Login Code",
    validityLineEn: "Valid for 10 minutes",
    validityLineNe: "१० मिनेटसम्म मान्य",
  },
  EMAIL_VERIFY: {
    en: "Verify Account",
    ne: "खाता इमेल प्रमाणीकरण",
    subjectPrefix: "Verify Account",
    validityLineEn: "Valid for 10 minutes",
    validityLineNe: "१० मिनेटसम्म मान्य",
  },
  PASSWORD_RESET: {
    en: "Reset Password",
    ne: "पासवर्ड रिसेट प्रमाणीकरण",
    subjectPrefix: "Password Reset Code",
    validityLineEn: "Valid for 10 minutes",
    validityLineNe: "१० मिनेटसम्म मान्य",
  },
  PICKUP_ORDER_CODE: {
    en: "Order Pickup Code",
    ne: "अर्डर पिकअप तथा हस्तान्तरण कोड",
    subjectPrefix: "Order Pickup Code",
    validityLineEn: "Present this code at pickup/delivery handover",
    validityLineNe: "सामान लिँदा पसल वा डेलिभरी कर्मचारीलाई यो कोड देखाउनुहोस्",
  },
};

export function renderBilingualOtpEmail(input: SendOtpEmailInput): {
  subject: string;
  text: string;
  html: string;
} {
  const brandEn = input.storeName?.trim() || "VyaparOS Nepal";
  const brandNe = input.storeNameNe?.trim() || "व्यापार ओएस नेपाल";
  const meta = PURPOSE_META[input.purpose];
  const orderRef = input.orderNumber ? ` (${input.orderNumber})` : "";

  const subject = `[${brandEn}] ${meta.subjectPrefix}${orderRef}: ${input.otpCode}`;

  const textLines = [
    `${brandEn} / ${brandNe}`,
    `Purpose / प्रयोजन: ${meta.en} / ${meta.ne}${orderRef}`,
    "",
    `Your 6-digit verification code / तपाईंको ६-अंकको कोड: ${input.otpCode}`,
    "",
    input.purpose === "PICKUP_ORDER_CODE"
      ? `${meta.validityLineEn} / ${meta.validityLineNe}`
      : "Valid for 10 minutes / १० मिनेटसम्म मान्य",
    "Do not share this code / यो कोड कसैलाई नदिनुहोस्",
    "",
    "If you did not request this email, you can safely ignore it.",
    "यदि तपाईंले यो अनुरोध गर्नुभएको होइन भने कृपया यो इमेल बेवास्ता गर्नुहोस्।",
  ];

  const safeBrandEn = escapeHtml(brandEn);
  const safeBrandNe = escapeHtml(brandNe);
  const safeCode = escapeHtml(input.otpCode);
  const safeOrder = input.orderNumber ? escapeHtml(input.orderNumber) : "";

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans Devanagari',Roboto,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;">
    <tr>
      <td style="background:#0f172a;padding:18px 24px;color:#ffffff;">
        <div style="font-size:17px;font-weight:700;">${safeBrandEn}</div>
        <div style="font-size:13px;color:#cbd5e1;margin-top:2px;">${safeBrandNe}</div>
      </td>
    </tr>
    <tr>
      <td style="padding:24px;">
        <div style="font-size:13px;font-weight:600;color:#475569;text-transform:uppercase;letter-spacing:0.04em;">
          ${escapeHtml(meta.en)} &middot; ${escapeHtml(meta.ne)}${safeOrder ? ` &middot; #${safeOrder}` : ""}
        </div>
        <p style="margin:14px 0 10px;font-size:14px;line-height:1.55;color:#334155;">
          Use the 6-digit verification code below:<br />
          तल दिइएको ६-अंकको प्रमाणीकरण कोड प्रयोग गर्नुहोस्:
        </p>
        <div style="margin:18px 0;padding:16px;background:#f1f5f9;border:1px dashed #94a3b8;border-radius:10px;text-align:center;">
          <span style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:30px;font-weight:800;letter-spacing:0.25em;color:#0f172a;">${safeCode}</span>
        </div>
        <p style="margin:12px 0 6px;font-size:13px;font-weight:600;color:#0f172a;">
          ${
            input.purpose === "PICKUP_ORDER_CODE"
              ? `${escapeHtml(meta.validityLineEn)} / ${escapeHtml(meta.validityLineNe)}`
              : "Valid for 10 minutes / १० मिनेटसम्म मान्य"
          }
        </p>
        <p style="margin:6px 0 14px;font-size:13px;font-weight:700;color:#b91c1c;">
          Do not share this code / यो कोड कसैलाई नदिनुहोस्
        </p>
        <hr style="border:none;border-top:1px solid #e2e8f0;margin:16px 0;" />
        <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">
          If you did not initiate this request, please ignore this message.<br />
          यदि तपाईंले यो अनुरोध गर्नुभएको होइन भने यो सन्देशलाई बेवास्ता गर्नुहोस्।
        </p>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject, text: textLines.join("\n"), html };
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export async function sendOtpEmail(
  input: SendOtpEmailInput
): Promise<{ devPreviewUrl?: string }> {
  checkAndIncrementDailyQuota();

  const fromName = (process.env.MAIL_FROM_NAME || "VyaparOS Nepal").trim();
  const creds = resolveSmtpCredentials();
  const fromAddress = creds?.fromAddress || "no-reply@vyaparos.local";
  const formattedFrom = `"${fromName.replace(/"/g, "")}" <${fromAddress}>`;
  const rendered = renderBilingualOtpEmail(input);

  if (testTransportOverride) {
    await testTransportOverride({
      to: input.to,
      from: formattedFrom,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
      purpose: input.purpose,
      sentAt: new Date(),
    });
    mailHealthStatus = "ok";
    return {};
  }

  const mode = getDeliveryMode();
  if (mode === "console") {
    if (process.env.NODE_ENV === "production") {
      throw new Error("OTP_DELIVERY=console is forbidden in production.");
    }
    if (process.env.NODE_ENV !== "test") {
      process.stdout.write(
        `[DEV-MAIL-CONSOLE] to=${input.to} purpose=${input.purpose} code=${input.otpCode}\n`
      );
      // In local development when GMAIL_APP_PASSWORD isn't configured yet, also deliver via
      // Nodemailer Ethereal SMTP so developers can open the rendered email in real webmail.
      try {
        if (!cachedEtherealTransporter) {
          const testAccount = await nodemailer.createTestAccount();
          cachedEtherealTransporter = nodemailer.createTransport({
            host: testAccount.smtp.host,
            port: testAccount.smtp.port,
            secure: testAccount.smtp.secure,
            auth: {
              user: testAccount.user,
              pass: testAccount.pass,
            },
            connectionTimeout: 5_000,
            greetingTimeout: 5_000,
            socketTimeout: 8_000,
          });
        }
        const info = await cachedEtherealTransporter.sendMail({
          from: formattedFrom,
          to: input.to,
          subject: rendered.subject,
          text: rendered.text,
          html: rendered.html,
        });
        const preview = nodemailer.getTestMessageUrl(info);
        if (typeof preview === "string" && preview.startsWith("https://")) {
          return { devPreviewUrl: preview };
        }
      } catch {
        // Non-fatal in console dev mode if external Ethereal relay is unreachable
      }
    }
    return {};
  }

  const transporter = getOrCreateTransporter();
  const backoffsMs = [200, 600, 1500];
  let lastError: unknown = null;

  for (let attempt = 0; attempt < backoffsMs.length; attempt++) {
    try {
      await transporter.sendMail({
        from: formattedFrom,
        to: input.to,
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
      });
      mailHealthStatus = "ok";
      return {};
    } catch (err) {
      lastError = err;
      mailHealthStatus = "down";
      if (attempt < backoffsMs.length - 1) {
        await sleep(backoffsMs[attempt]!);
      }
    }
  }

  throw new AppError(
    503,
    "EMAIL_DELIVERY_FAILED",
    "Unable to deliver verification email right now. Please try again in a moment.",
    process.env.NODE_ENV === "production" ? undefined : { cause: String(lastError) }
  );
}

/**
 * Non-blocking fire-and-forget email dispatch (used e.g. for Pickup Order handover codes
 * so order placement never blocks on external SMTP latency).
 */
export function sendOtpEmailInBackground(
  input: SendOtpEmailInput,
  onError?: (err: unknown) => void
): void {
  void sendOtpEmail(input).catch((err) => {
    if (onError) onError(err);
  });
}

export function setMailerTransportForTesting(
  handler: ((mail: SentMailCapture) => Promise<void>) | null
): void {
  testTransportOverride = handler;
  cachedTransporter = null;
}

export function resetMailerQuotaForTesting(initialCount = 0): void {
  dailyCounterUtcDate = new Date().toISOString().slice(0, 10);
  dailySentCount = initialCount;
}

export function getMailerConfigSummary() {
  const mode = getDeliveryMode();
  const creds = resolveSmtpCredentials();
  const quota = getDailyEmailQuotaSnapshot();
  const maskedSender = creds?.fromAddress
    ? creds.fromAddress.replace(/^(.{2})(.*)(@.*)$/, "$1***$3")
    : null;

  return {
    deliveryMode: mode, // "email" | "console"
    provider:
      mode === "email"
        ? creds?.host === "smtp.gmail.com"
          ? "GMAIL_SMTP"
          : "CUSTOM_SMTP"
        : "DEV_ETHEREAL_WEBMAIL",
    smtpHost: creds?.host ?? "smtp.ethereal.email",
    smtpPort: creds?.port ?? 587,
    senderEmailMasked: maskedSender,
    mailFromName: (process.env.MAIL_FROM_NAME || "VyaparOS Nepal").trim(),
    health: getMailHealthStatus(),
    quota,
  };
}

export async function configureLiveGmailSmtp(params: {
  gmailUser: string;
  gmailAppPassword: string;
  mailFromName?: string;
}): Promise<{ verified: true; senderEmail: string }> {
  const cleanUser = params.gmailUser.trim().toLowerCase();
  const cleanPass = params.gmailAppPassword.replace(/\s+/g, "").trim();
  if (!cleanUser.includes("@") || cleanPass.length < 12) {
    throw new AppError(
      400,
      "INVALID_GMAIL_CREDENTIALS",
      "Provide a valid Gmail address and your 16-character Google App Password."
    );
  }

  const probe = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user: cleanUser, pass: cleanPass },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });

  try {
    await probe.verify();
  } catch (err) {
    throw new AppError(
      400,
      "SMTP_VERIFY_FAILED",
      "Gmail SMTP login failed. Ensure 2-Step Verification is ON in your Google Account and paste a 16-character App Password (not your regular Google password).",
      process.env.NODE_ENV === "production" ? undefined : { cause: String(err) }
    );
  }

  process.env.GMAIL_USER = cleanUser;
  process.env.GMAIL_APP_PASSWORD = cleanPass;
  process.env.OTP_DELIVERY = "email";
  if (params.mailFromName?.trim()) {
    process.env.MAIL_FROM_NAME = params.mailFromName.trim();
  }
  cachedTransporter = probe;
  mailHealthStatus = "ok";

  return { verified: true, senderEmail: cleanUser };
}

export function sendOrderStatusNotificationInBackground(params: {
  to: string;
  customerName: string;
  storeName: string;
  orderNumber: string;
  toStatus: string;
  pickupOtpCode?: string;
}): void {
  const cleanTo = params.to.trim().toLowerCase();
  if (!cleanTo.includes("@")) return;

  void (async () => {
    try {
      const fromName = (process.env.MAIL_FROM_NAME || params.storeName || "VyaparOS Nepal").trim();
      const creds = resolveSmtpCredentials();
      const fromAddress = creds?.fromAddress || "no-reply@vyaparos.local";
      const formattedFrom = `"${fromName.replace(/"/g, "")}" <${fromAddress}>`;

      const statusLabel =
        params.toStatus === "READY"
          ? "READY FOR HANDOVER / तयार छ"
          : params.toStatus === "COLLECTED"
          ? "COMPLETED & DELIVERED / सम्पन्न भयो"
          : params.toStatus;

      const subject = `[${params.storeName}] Order ${params.orderNumber} — ${statusLabel}`;
      const otpLine =
        params.toStatus === "READY" && params.pickupOtpCode
          ? `\nHandover / Pickup OTP Code: ${params.pickupOtpCode}\nहस्तान्तरण कोड: ${params.pickupOtpCode}\n`
          : "";
      const text = `Namaste ${params.customerName},\n\nYour order ${params.orderNumber} at ${params.storeName} is now: ${statusLabel}.${otpLine}\nThank you for shopping locally with ${params.storeName}!`;
      const html = `<div style="font-family:Inter,Arial,sans-serif;max-width:520px;margin:0 auto;padding:20px;border:1px solid #e2e8f0;border-radius:12px;">
        <h2 style="margin:0 0 8px;color:#0f172a;font-size:18px;">${escapeHtml(params.storeName)}</h2>
        <p style="margin:0 0 12px;color:#334155;font-size:14px;">Namaste <strong>${escapeHtml(params.customerName)}</strong>,</p>
        <p style="margin:0 0 12px;color:#0f172a;font-size:14px;">Your order <strong>${escapeHtml(params.orderNumber)}</strong> status has been updated to: <strong>${escapeHtml(statusLabel)}</strong>.</p>
        ${
          params.toStatus === "READY" && params.pickupOtpCode
            ? `<div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:8px;padding:12px;text-align:center;margin:14px 0;">
                 <div style="font-size:12px;color:#065f46;">6-Digit Handover / Pickup OTP Code</div>
                 <div style="font-size:26px;font-weight:700;letter-spacing:4px;color:#047857;font-family:monospace;">${escapeHtml(params.pickupOtpCode)}</div>
               </div>`
            : ""
        }
        <p style="margin:12px 0 0;color:#64748b;font-size:12px;">Powered by VyaparOS Nepal</p>
      </div>`;

      if (testTransportOverride) {
        await testTransportOverride({
          to: cleanTo,
          from: formattedFrom,
          subject,
          text,
          html,
          purpose: "PICKUP_ORDER_CODE",
          sentAt: new Date(),
        });
        return;
      }

      if (getDeliveryMode() === "email") {
        const transporter = getOrCreateTransporter();
        await transporter.sendMail({ from: formattedFrom, to: cleanTo, subject, text, html });
      }
    } catch {
      // Non-fatal background notification
    }
  })();
}

