import { z } from "zod";
import { validateMailConfigAtBoot } from "../integrations/mailer.js";

const KNOWN_DEV_PLACEHOLDER_SECRETS = new Set([
  "vyaparos-nepal-dev-access-secret-key-2083-bs-secure",
  "vyaparos-dev-otp-hmac-secret-do-not-use-in-prod",
  "changeme",
  "secret",
  "replace_with_32_byte_random_secret",
]);

function parseDurationToSeconds(ttl: string): number | null {
  const m = ttl.trim().match(/^(\d+)\s*(s|m|h|d)$/i);
  if (!m) return null;
  const val = Number(m[1]);
  const unit = m[2]!.toLowerCase();
  if (unit === "s") return val;
  if (unit === "m") return val * 60;
  if (unit === "h") return val * 3600;
  if (unit === "d") return val * 86400;
  return null;
}

const baseEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().default("127.0.0.1"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  DIRECT_URL: z.string().optional(),
  JWT_ACCESS_SECRET: z.string().optional(),
  JWT_SECRET: z.string().optional(),
  JWT_REFRESH_SECRET: z.string().optional(),
  JWT_ACCESS_EXPIRES_IN: z.string().default("15m"),
  OTP_HMAC_SECRET: z.string().optional(),
  CORS_ORIGINS: z.string().optional(),
  OTP_DELIVERY: z.enum(["email", "console"]).optional(),
});

/**
 * Validates critical runtime secrets and environment invariants at API boot.
 * Fails immediately with an actionable message if any production secret is missing,
 * shorter than 32 characters, or left at a development placeholder value.
 */
export function validateEnvAtBoot(env: NodeJS.ProcessEnv = process.env): void {
  const parsed = baseEnvSchema.safeParse(env);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`[EnvValidation] Invalid environment configuration: ${msg}`);
  }

  const data = parsed.data;
  validateMailConfigAtBoot(env);

  if (data.NODE_ENV !== "production") {
    return;
  }

  // 1. Production DATABASE_URL must be PostgreSQL (never local SQLite file:)
  if (
    !data.DATABASE_URL.startsWith("postgresql://") &&
    !data.DATABASE_URL.startsWith("postgres://")
  ) {
    throw new Error(
      "[EnvValidation] FATAL: Production DATABASE_URL must be a PostgreSQL connection string (postgresql://...)."
    );
  }

  // 2. Validate cryptographic secrets (>= 32 bytes, non-placeholder, distinct access/refresh)
  const accessSecret = (data.JWT_ACCESS_SECRET || data.JWT_SECRET || "").trim();
  const refreshSecret = (data.JWT_REFRESH_SECRET || "").trim();
  const otpHmacSecret = (data.OTP_HMAC_SECRET || "").trim();

  for (const [name, val] of [
    ["JWT_ACCESS_SECRET", accessSecret],
    ["JWT_REFRESH_SECRET", refreshSecret],
    ["OTP_HMAC_SECRET", otpHmacSecret],
  ] as const) {
    if (Buffer.byteLength(val, "utf8") < 32) {
      throw new Error(
        `[EnvValidation] FATAL: ${name} must be set and at least 32 bytes long in NODE_ENV=production.`
      );
    }
    if (KNOWN_DEV_PLACEHOLDER_SECRETS.has(val) || /changeme|placeholder|example/i.test(val)) {
      throw new Error(
        `[EnvValidation] FATAL: ${name} uses an insecure default/placeholder value in NODE_ENV=production.`
      );
    }
  }

  if (accessSecret === refreshSecret) {
    throw new Error(
      "[EnvValidation] FATAL: JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct secrets in production."
    );
  }

  // 3. Access token TTL must be <= 15 minutes in production
  const ttlSeconds = parseDurationToSeconds(data.JWT_ACCESS_EXPIRES_IN);
  if (ttlSeconds === null || ttlSeconds <= 0 || ttlSeconds > 15 * 60) {
    throw new Error(
      `[EnvValidation] FATAL: JWT_ACCESS_EXPIRES_IN ("${data.JWT_ACCESS_EXPIRES_IN}") must be <= 15m in production.`
    );
  }

  // 4. Explicit CORS_ORIGINS allowlist required in production (no wildcards)
  const rawOrigins = (data.CORS_ORIGINS || "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  if (rawOrigins.length === 0 || rawOrigins.includes("*")) {
    throw new Error(
      "[EnvValidation] FATAL: CORS_ORIGINS must specify one or more explicit origin URLs (no '*') in NODE_ENV=production."
    );
  }
  for (const origin of rawOrigins) {
    try {
      const u = new URL(origin);
      if (u.protocol !== "https:" && u.protocol !== "http:") {
        throw new Error("Invalid protocol");
      }
    } catch {
      throw new Error(
        `[EnvValidation] FATAL: Invalid origin "${origin}" in CORS_ORIGINS. Expected full origin like https://app.example.com.np.`
      );
    }
  }
}

export function getAllowedCorsOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.CORS_ORIGINS || "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
}
