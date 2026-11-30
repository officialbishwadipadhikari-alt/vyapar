import crypto from "node:crypto";
import Fastify from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import jwt from "@fastify/jwt";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import { ZodError } from "zod";
import { getAllowedCorsOrigins, validateEnvAtBoot } from "./config/env.js";
import { initDatabase, prisma } from "./database/prisma.js";
import { getMailHealthStatus, verifyMailerConnection } from "./integrations/mailer.js";
import { AppError } from "./utils/errors.js";
import { authRoutes } from "./modules/auth.routes.js";
import { organizationRoutes } from "./modules/organizations.routes.js";
import { dashboardRoutes } from "./modules/dashboard.routes.js";
import { catalogRoutes } from "./modules/catalog.routes.js";
import { posAndSalesRoutes } from "./modules/pos_sales.routes.js";
import { partiesAndPurchasesRoutes } from "./modules/parties_purchases.routes.js";
import { financeOpsRoutes } from "./modules/finance_ops.routes.js";
import { advancedOpsRoutes } from "./modules/advanced_ops.routes.js";
import { storefrontRoutes } from "./modules/storefront.routes.js";
import { staticHostingRoutes } from "./modules/static_hosting.js";

function timingSafeCompareString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function buildApp() {
  validateEnvAtBoot();
  await initDatabase();

  const isProd = process.env.NODE_ENV === "production";
  const isTest = process.env.NODE_ENV === "test";

  if (!isTest) {
    await verifyMailerConnection();
  }

  const app = Fastify({
    trustProxy: process.env.TRUST_PROXY ? process.env.TRUST_PROXY === "true" : isProd,
    bodyLimit: Number(process.env.BODY_LIMIT_BYTES || 1_048_576), // 1 MiB max JSON body
    genReqId: (req) => {
      const incoming = req.headers["x-request-id"];
      if (typeof incoming === "string" && /^[a-zA-Z0-9._-]{1,64}$/.test(incoming)) {
        return incoming;
      }
      return crypto.randomUUID();
    },
    logger: isTest
      ? false
      : {
          level: process.env.LOG_LEVEL || "info",
          redact: {
            paths: [
              "req.headers.authorization",
              "req.headers.cookie",
              'req.headers["x-customer-token"]',
              "*.password",
              "*.currentPassword",
              "*.newPassword",
              "*.passwordHash",
              "*.otpCode",
              "*.otpHash",
              "*.refreshToken",
              "*.accessToken",
              "*.customerToken",
              "*.gmailAppPassword",
              "*.secret",
            ],
            censor: "[REDACTED]",
          },
        },
  });

  await app.register(helmet, {
    contentSecurityPolicy: isProd
      ? {
          // The compiled SPAs are served from this same origin, so the policy has to
          // allow Vite's inlined boot script/styles, the PWA service worker, OSM tiles
          // and Supabase-hosted assets — while still blocking framing and objects.
          directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "'unsafe-inline'"],
            styleSrc: ["'self'", "'unsafe-inline'"],
            imgSrc: ["'self'", "data:", "blob:", "https://tile.openstreetmap.org", "https://*.tile.openstreetmap.org", "https://*.supabase.co"],
            connectSrc: ["'self'", "https://*.supabase.co", "https://tile.openstreetmap.org"],
            fontSrc: ["'self'", "data:"],
            workerSrc: ["'self'", "blob:"],
            manifestSrc: ["'self'"],
            frameAncestors: ["'none'"],
            objectSrc: ["'none'"],
            upgradeInsecureRequests: [],
          },
        }
      : false,
    crossOriginResourcePolicy: { policy: "same-site" },
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
  });

  const allowedOrigins = getAllowedCorsOrigins();
  await app.register(cors, {
    origin: (origin, cb) => {
      // Non-browser / server-to-server requests have no Origin header
      if (!origin) {
        cb(null, true);
        return;
      }
      if (!isProd && allowedOrigins.length === 0) {
        cb(null, true);
        return;
      }
      if (allowedOrigins.includes(origin)) {
        cb(null, true);
        return;
      }
      cb(new AppError(403, "CORS_ORIGIN_FORBIDDEN", "Origin is not allowed by CORS policy."), false);
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "X-Access-Token",
      "X-Organization-Id",
      "X-Branch-Id",
      "Idempotency-Key",
      "X-Customer-Token",
      "X-Request-Id",
    ],
  });

  await app.register(rateLimit, {
    max: Number(process.env.RATE_LIMIT_MAX || 300),
    timeWindow: "1 minute",
  });

  const jwtSecret =
    process.env.JWT_ACCESS_SECRET ||
    process.env.JWT_SECRET ||
    "vyaparos-nepal-dev-access-secret-key-2083-bs-secure";

  await app.register(jwt, {
    secret: jwtSecret,
  });

  const enableSwaggerDocs =
    !isProd ||
    (Boolean(process.env.DOCS_BASIC_AUTH_USER?.trim()) &&
      Boolean(process.env.DOCS_BASIC_AUTH_PASS?.trim()));

  if (enableSwaggerDocs) {
    await app.register(swagger, {
      openapi: {
        info: {
          title: "VyaparOS Nepal REST API",
          description:
            "Multi-tenant Retail, Wholesale, POS, Double-Entry Nepal Accounting, Digital Khata & Offline Sync API",
          version: "1.0.0",
        },
        servers: [{ url: "/" }],
      },
    });

    if (isProd) {
      app.addHook("onRequest", async (request, reply) => {
        if (!request.url.startsWith("/docs")) return;
        const expectedUser = process.env.DOCS_BASIC_AUTH_USER!.trim();
        const expectedPass = process.env.DOCS_BASIC_AUTH_PASS!.trim();
        const authHeader = request.headers.authorization || "";
        if (!authHeader.startsWith("Basic ")) {
          reply.header("WWW-Authenticate", 'Basic realm="VyaparOS API Docs"');
          return reply.status(401).send({ error: { code: "DOCS_AUTH_REQUIRED", message: "Basic authentication required." } });
        }
        const decoded = Buffer.from(authHeader.slice(6), "base64").toString("utf8");
        const sepIdx = decoded.indexOf(":");
        const user = sepIdx >= 0 ? decoded.slice(0, sepIdx) : "";
        const pass = sepIdx >= 0 ? decoded.slice(sepIdx + 1) : "";
        if (!timingSafeCompareString(user, expectedUser) || !timingSafeCompareString(pass, expectedPass)) {
          reply.header("WWW-Authenticate", 'Basic realm="VyaparOS API Docs"');
          return reply.status(401).send({ error: { code: "DOCS_AUTH_INVALID", message: "Invalid documentation credentials." } });
        }
      });
    }

    await app.register(swaggerUi, {
      routePrefix: "/docs",
    });
  }

  app.addHook("onSend", async (request, reply) => {
    reply.header("X-Request-Id", request.id);
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Referrer-Policy", "strict-origin-when-cross-origin");
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      return reply.status(error.statusCode).send({
        error: {
          code: error.code,
          message: error.message,
          details: error.details,
          requestId: request.id,
        },
      });
    }

    if (error instanceof ZodError) {
      const firstIssue = error.issues[0];
      return reply.status(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: firstIssue
            ? `${firstIssue.path.join(".") || "input"}: ${firstIssue.message}`
            : "Invalid request data.",
          details: error.issues,
          requestId: request.id,
        },
      });
    }

    const statusCode = (error as { statusCode?: number }).statusCode ?? 500;
    if (statusCode >= 500) {
      request.log.error({ err: error, reqId: request.id }, "Unhandled API error");
    }
    return reply.status(statusCode).send({
      error: {
        code: statusCode === 429 ? "RATE_LIMITED" : statusCode === 413 ? "PAYLOAD_TOO_LARGE" : "INTERNAL_ERROR",
        message: statusCode < 500 ? error.message : "An unexpected server error occurred.",
        requestId: request.id,
      },
    });
  });

  app.get("/api/v1/health", async (_request, reply) => {
    try {
      await prisma.$queryRawUnsafe("SELECT 1;");
      return {
        status: "ok",
        service: "vyaparos-nepal-api",
        database: "ok",
        mail: getMailHealthStatus(),
        timestamp: new Date().toISOString(),
        paymentMode: process.env.PAYMENT_MODE ?? "sandbox",
        irdCbmsMode: process.env.IRD_CBMS_CERTIFIED === "true" ? "certified" : "internal_export_only",
      };
    } catch {
      return reply.status(503).send({
        status: "degraded",
        service: "vyaparos-nepal-api",
        database: "down",
        mail: getMailHealthStatus(),
        timestamp: new Date().toISOString(),
      });
    }
  });

  app.get("/api/v1/ready", async (_request, reply) => {
    let dbOk = false;
    try {
      await prisma.$queryRawUnsafe("SELECT 1;");
      dbOk = true;
    } catch {
      dbOk = false;
    }
    const mailStatus = getMailHealthStatus();
    const isReady = dbOk && (mailStatus === "ok" || process.env.NODE_ENV !== "production");

    return reply.status(isReady ? 200 : 503).send({
      ready: isReady,
      checks: {
        database: dbOk ? "ok" : "down",
        mail: mailStatus,
      },
      timestamp: new Date().toISOString(),
    });
  });

  // Register Versioned /api/v1 Routes
  await app.register(
    async (v1) => {
      await v1.register(authRoutes);
      await v1.register(organizationRoutes);
      await v1.register(dashboardRoutes);
      await v1.register(catalogRoutes);
      await v1.register(posAndSalesRoutes);
      await v1.register(partiesAndPurchasesRoutes);
      await v1.register(financeOpsRoutes);
      await v1.register(advancedOpsRoutes);
      await v1.register(storefrontRoutes);
    },
    { prefix: "/api/v1" }
  );

  // Serve the compiled Customer + Seller websites from this same process so one
  // container deployment publishes API + both public websites.
  await app.register(staticHostingRoutes);

  return app;
}
