import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import type { FastifyInstance } from "fastify";
import { DEFAULT_SAAS_PLANS, type SubscriptionTier } from "@vyaparos/types";
import { inviteMemberSchema } from "@vyaparos/validation";
import { prisma } from "../database/prisma.js";
import {
  configureLiveGmailSmtp,
  getMailerConfigSummary,
  sendOtpEmail,
} from "../integrations/mailer.js";
import { clearAllAuthSessionCache, requirePermission } from "../middleware/auth.js";
import { AppError } from "../utils/errors.js";
import { writeAuditLog } from "../utils/audit.js";

function persistDevEnvGmailConfig(gmailUser: string, gmailAppPassword: string, mailFromName?: string) {
  if (process.env.NODE_ENV !== "development") return;
  try {
    const envPath = path.resolve(process.cwd(), ".env");
    if (!fs.existsSync(envPath)) return;
    let content = fs.readFileSync(envPath, "utf8");
    const upsertLine = (key: string, val: string) => {
      const escaped = `"${val.replace(/"/g, "")}"`;
      const regex = new RegExp(`^${key}=.*$`, "m");
      if (regex.test(content)) {
        content = content.replace(regex, `${key}=${escaped}`);
      } else {
        content = `${content.trimEnd()}\n${key}=${escaped}\n`;
      }
    };
    content = content.replace(/^OTP_DELIVERY=.*$/m, "OTP_DELIVERY=email");
    if (!/^OTP_DELIVERY=/m.test(content)) {
      content = `${content.trimEnd()}\nOTP_DELIVERY=email\n`;
    }
    upsertLine("GMAIL_USER", gmailUser);
    upsertLine("GMAIL_APP_PASSWORD", gmailAppPassword);
    if (mailFromName?.trim()) {
      upsertLine("MAIL_FROM_NAME", mailFromName.trim());
    }
    fs.writeFileSync(envPath, content, "utf8");
  } catch {
    // Non-fatal if .env is read-only
  }
}

export async function organizationRoutes(app: FastifyInstance) {
  // GET /api/v1/organizations/current
  app.get("/organizations/current", { preHandler: [requirePermission("settings:read")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const org = await prisma.organization.findUniqueOrThrow({
      where: { id: organizationId },
      include: {
        settings: true,
        branches: { orderBy: { isMain: "desc" } },
        integrations: true,
        subscriptions: { where: { status: "ACTIVE" }, take: 1, orderBy: { createdAt: "desc" } },
      },
    });
    return { data: org };
  });

  // PATCH /api/v1/organizations/current
  app.patch("/organizations/current", { preHandler: [requirePermission("settings:write")] }, async (request) => {
    const { organizationId, userId } = request.orgScope!;
    const body = request.body as {
      name?: string;
      nameNe?: string;
      panNumber?: string;
      vatRegistered?: boolean;
      phone?: string;
      email?: string;
      address?: string;
      city?: string;
      province?: string;
      invoicePrefix?: string;
      receiptFooterMessage?: string;
      soundboxEnabled?: boolean;
      whatsappRemindersEnabled?: boolean;
    };

    const updated = await prisma.organization.update({
      where: { id: organizationId },
      data: {
        ...(body.name ? { name: body.name } : {}),
        ...(body.nameNe !== undefined ? { nameNe: body.nameNe } : {}),
        ...(body.panNumber !== undefined ? { panNumber: body.panNumber, vatNumber: body.panNumber } : {}),
        ...(body.vatRegistered !== undefined ? { vatRegistered: body.vatRegistered } : {}),
        ...(body.phone !== undefined ? { phone: body.phone } : {}),
        ...(body.email !== undefined ? { email: body.email } : {}),
        ...(body.address !== undefined ? { address: body.address } : {}),
        ...(body.city !== undefined ? { city: body.city } : {}),
        ...(body.province !== undefined ? { province: body.province } : {}),
      },
    });

    if (
      body.invoicePrefix !== undefined ||
      body.receiptFooterMessage !== undefined ||
      body.soundboxEnabled !== undefined ||
      body.whatsappRemindersEnabled !== undefined
    ) {
      await prisma.businessSetting.upsert({
        where: { organizationId },
        update: {
          ...(body.invoicePrefix ? { invoicePrefix: body.invoicePrefix } : {}),
          ...(body.receiptFooterMessage !== undefined ? { receiptFooterMessage: body.receiptFooterMessage } : {}),
          ...(body.soundboxEnabled !== undefined ? { soundboxEnabled: body.soundboxEnabled } : {}),
          ...(body.whatsappRemindersEnabled !== undefined
            ? { whatsappRemindersEnabled: body.whatsappRemindersEnabled }
            : {}),
        },
        create: { organizationId },
      });
    }

    await writeAuditLog(prisma, {
      organizationId,
      userId,
      action: "ORGANIZATION_SETTINGS_UPDATED",
      entityType: "Organization",
      entityId: organizationId,
      details: body,
    });

    return { data: updated };
  });

  // GET /api/v1/branches
  app.get("/branches", { preHandler: [requirePermission("dashboard:read")] }, async (request) => {
    const branches = await prisma.branch.findMany({
      where: { organizationId: request.orgScope!.organizationId },
      orderBy: { isMain: "desc" },
    });
    return { data: branches };
  });

  // POST /api/v1/branches
  app.post("/branches", { preHandler: [requirePermission("branches:manage")] }, async (request, reply) => {
    const { organizationId, userId } = request.orgScope!;
    const body = request.body as {
      name: string;
      nameNe?: string;
      code: string;
      city: string;
      address?: string;
      phone?: string;
      latitude?: number | null;
      longitude?: number | null;
      deliveryRadiusKm?: number;
      deliveryAvailable?: boolean;
      pickupAvailable?: boolean;
    };

    if (!body.name || !body.code || !body.city) {
      throw new AppError(400, "INVALID_BRANCH", "Branch name, code, and city are required.");
    }

    // Check SaaS subscription branch limit dynamically from DB!
    const sub = await prisma.subscription.findFirst({
      where: { organizationId, status: "ACTIVE" },
      orderBy: { createdAt: "desc" },
    });
    const currentCount = await prisma.branch.count({ where: { organizationId, isActive: true } });
    if (sub && currentCount >= sub.maxBranches) {
      throw new AppError(
        403,
        "PLAN_LIMIT_REACHED",
        `Your ${sub.tier} plan allows up to ${sub.maxBranches} active branches. Upgrade your subscription to add more branches.`
      );
    }

    const branch = await prisma.branch.create({
      data: {
        organizationId,
        name: body.name.trim(),
        nameNe: body.nameNe?.trim() || null,
        code: body.code.trim().toUpperCase(),
        city: body.city.trim(),
        address: body.address?.trim() || null,
        phone: body.phone?.trim() || null,
        latitude: typeof body.latitude === "number" && Number.isFinite(body.latitude) ? body.latitude : null,
        longitude: typeof body.longitude === "number" && Number.isFinite(body.longitude) ? body.longitude : null,
        deliveryRadiusKm:
          typeof body.deliveryRadiusKm === "number" && body.deliveryRadiusKm > 0 ? body.deliveryRadiusKm : 10,
        deliveryAvailable: body.deliveryAvailable ?? true,
        pickupAvailable: body.pickupAvailable ?? true,
      },
    });

    await writeAuditLog(prisma, {
      organizationId,
      branchId: branch.id,
      userId,
      action: "BRANCH_CREATED",
      entityType: "Branch",
      entityId: branch.id,
      details: { name: branch.name, code: branch.code, latitude: branch.latitude, longitude: branch.longitude },
    });
    clearAllAuthSessionCache();

    return reply.code(201).send({ data: branch });
  });

  // PATCH /api/v1/branches/:id (Update branch OpenStreetMap pin, delivery zone & fulfillment options)
  app.patch("/branches/:id", { preHandler: [requirePermission("branches:manage")] }, async (request) => {
    const { organizationId, userId } = request.orgScope!;
    const { id } = request.params as { id: string };
    const body = request.body as {
      name?: string;
      nameNe?: string;
      city?: string;
      address?: string;
      phone?: string;
      latitude?: number | null;
      longitude?: number | null;
      deliveryRadiusKm?: number;
      deliveryAvailable?: boolean;
      pickupAvailable?: boolean;
    };

    const existing = await prisma.branch.findFirst({ where: { id, organizationId } });
    if (!existing) throw new AppError(404, "BRANCH_NOT_FOUND", "Branch not found in your organization.");

    const updated = await prisma.branch.update({
      where: { id },
      data: {
        ...(body.name !== undefined ? { name: body.name.trim() } : {}),
        ...(body.nameNe !== undefined ? { nameNe: body.nameNe.trim() || null } : {}),
        ...(body.city !== undefined ? { city: body.city.trim() } : {}),
        ...(body.address !== undefined ? { address: body.address.trim() || null } : {}),
        ...(body.phone !== undefined ? { phone: body.phone.trim() || null } : {}),
        ...(body.latitude !== undefined ? { latitude: body.latitude } : {}),
        ...(body.longitude !== undefined ? { longitude: body.longitude } : {}),
        ...(typeof body.deliveryRadiusKm === "number" && body.deliveryRadiusKm > 0
          ? { deliveryRadiusKm: body.deliveryRadiusKm }
          : {}),
        ...(typeof body.deliveryAvailable === "boolean" ? { deliveryAvailable: body.deliveryAvailable } : {}),
        ...(typeof body.pickupAvailable === "boolean" ? { pickupAvailable: body.pickupAvailable } : {}),
      },
    });

    await writeAuditLog(prisma, {
      organizationId,
      branchId: updated.id,
      userId,
      action: "BRANCH_UPDATED",
      entityType: "Branch",
      entityId: updated.id,
      details: { latitude: updated.latitude, longitude: updated.longitude, deliveryRadiusKm: updated.deliveryRadiusKm },
    });

    return { data: updated };
  });

  // GET /api/v1/organizations/members
  app.get("/organizations/members", { preHandler: [requirePermission("settings:read")] }, async (request) => {
    const members = await prisma.membership.findMany({
      where: { organizationId: request.orgScope!.organizationId },
      include: {
        user: { select: { id: true, fullName: true, email: true, phone: true, isActive: true } },
        branch: { select: { id: true, name: true, code: true } },
      },
      orderBy: { joinedAt: "asc" },
    });
    return { data: members };
  });

  // POST /api/v1/organizations/members (Invite / Create Staff with RBAC Role)
  app.post("/organizations/members", { preHandler: [requirePermission("users:manage")] }, async (request, reply) => {
    const { organizationId, userId } = request.orgScope!;
    const body = inviteMemberSchema.parse(request.body);

    if (body.role === "SUPER_ADMIN") {
      throw new AppError(403, "FORBIDDEN_ROLE", "Cannot assign platform SUPER_ADMIN to a tenant employee.");
    }

    const sub = await prisma.subscription.findFirst({
      where: { organizationId, status: "ACTIVE" },
      orderBy: { createdAt: "desc" },
    });
    const memberCount = await prisma.membership.count({ where: { organizationId, isActive: true } });
    if (sub && memberCount >= sub.maxUsers) {
      throw new AppError(
        403,
        "PLAN_LIMIT_REACHED",
        `Your ${sub.tier} plan allows up to ${sub.maxUsers} staff users.`
      );
    }

    let user = await prisma.user.findFirst({
      where: { OR: [{ email: body.email.toLowerCase() }, { phone: body.phone }] },
    });
    if (!user) {
      const passwordHash = await bcrypt.hash(body.password, 10);
      user = await prisma.user.create({
        data: {
          fullName: body.fullName,
          email: body.email.toLowerCase(),
          phone: body.phone,
          passwordHash,
        },
      });
    }

    const membership = await prisma.membership.upsert({
      where: { userId_organizationId: { userId: user.id, organizationId } },
      update: { role: body.role, branchId: body.branchId ?? null, isActive: true },
      create: {
        userId: user.id,
        organizationId,
        branchId: body.branchId ?? null,
        role: body.role,
      },
      include: {
        user: { select: { id: true, fullName: true, email: true, phone: true } },
        branch: { select: { id: true, name: true } },
      },
    });

    await writeAuditLog(prisma, {
      organizationId,
      userId,
      action: "STAFF_MEMBER_ADDED",
      entityType: "Membership",
      entityId: membership.id,
      details: { email: body.email, role: body.role },
    });

    return reply.code(201).send({ data: membership });
  });

  // PATCH /api/v1/organizations/members/:id
  app.patch("/organizations/members/:id", { preHandler: [requirePermission("users:manage")] }, async (request) => {
    const { organizationId, userId } = request.orgScope!;
    const { id } = request.params as { id: string };
    const { role, branchId, isActive } = request.body as {
      role?: string;
      branchId?: string | null;
      isActive?: boolean;
    };

    const existing = await prisma.membership.findFirst({ where: { id, organizationId } });
    if (!existing) throw new AppError(404, "NOT_FOUND", "Staff membership not found.");

    if (branchId) {
      const validBranch = await prisma.branch.findFirst({
        where: { id: branchId, organizationId },
        select: { id: true },
      });
      if (!validBranch) {
        throw new AppError(404, "BRANCH_NOT_FOUND", "Target branch does not belong to this organization.");
      }
    }

    const updated = await prisma.membership.update({
      where: { id },
      data: {
        ...(role && role !== "SUPER_ADMIN" ? { role } : {}),
        ...(branchId !== undefined ? { branchId } : {}),
        ...(isActive !== undefined ? { isActive } : {}),
      },
    });

    await writeAuditLog(prisma, {
      organizationId,
      userId,
      action: "STAFF_ROLE_UPDATED",
      entityType: "Membership",
      entityId: id,
      details: { role, branchId, isActive },
    });
    clearAllAuthSessionCache();

    return { data: updated };
  });

  // GET /api/v1/subscriptions/current
  app.get("/subscriptions/current", { preHandler: [requirePermission("settings:read")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const [subscription, usersCount, branchesCount, productsCount, monthlyInvoicesCount] = await Promise.all([
      prisma.subscription.findFirst({
        where: { organizationId, status: "ACTIVE" },
        orderBy: { createdAt: "desc" },
      }),
      prisma.membership.count({ where: { organizationId, isActive: true } }),
      prisma.branch.count({ where: { organizationId, isActive: true } }),
      prisma.product.count({ where: { organizationId, isActive: true } }),
      prisma.invoice.count({
        where: {
          organizationId,
          createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) },
        },
      }),
    ]);

    return {
      data: {
        subscription,
        usage: {
          usersCount,
          branchesCount,
          productsCount,
          monthlyInvoicesCount,
        },
        availablePlans: Object.values(DEFAULT_SAAS_PLANS),
      },
    };
  });

  // POST /api/v1/subscriptions/upgrade
  app.post("/subscriptions/upgrade", { preHandler: [requirePermission("settings:write")] }, async (request) => {
    const { organizationId, userId } = request.orgScope!;
    const { tier } = request.body as { tier: SubscriptionTier };
    const plan = DEFAULT_SAAS_PLANS[tier];
    if (!plan) throw new AppError(400, "INVALID_PLAN", "Unknown subscription tier.");

    await prisma.subscription.updateMany({
      where: { organizationId, status: "ACTIVE" },
      data: { status: "SUPERSEDED" },
    });

    const created = await prisma.subscription.create({
      data: {
        organizationId,
        tier: plan.tier,
        status: "ACTIVE",
        billingCycle: "ANNUAL",
        maxUsers: plan.maxUsers,
        maxBranches: plan.maxBranches,
        maxProducts: plan.maxProducts,
        maxMonthlyInvoices: plan.maxMonthlyInvoices,
        storageMb: plan.storageMb,
        advancedReporting: plan.advancedReporting,
        apiAccess: plan.apiAccess,
        amountPaidPaisa: BigInt(plan.annualPricePaisa),
        startDate: new Date(),
        endDate: new Date(Date.now() + 365 * 86_400_000),
      },
    });

    await writeAuditLog(prisma, {
      organizationId,
      userId,
      action: "SUBSCRIPTION_CHANGED",
      entityType: "Subscription",
      entityId: created.id,
      details: { tier: plan.tier },
    });

    return { data: created };
  });

  // ==========================================================================
  // EMAIL & GMAIL OTP DELIVERY CONFIGURATION (Owner / Admin / Super Admin)
  // ==========================================================================
  app.get(
    "/integrations/email-config",
    { preHandler: [requirePermission("settings:read")] },
    async () => {
      return { data: getMailerConfigSummary() };
    }
  );

  app.put(
    "/integrations/email-config",
    { preHandler: [requirePermission("settings:write")] },
    async (request) => {
      const { organizationId, userId } = request.orgScope!;
      const body = (request.body ?? {}) as {
        gmailUser?: string;
        gmailAppPassword?: string;
        mailFromName?: string;
      };

      const result = await configureLiveGmailSmtp({
        gmailUser: body.gmailUser ?? "",
        gmailAppPassword: body.gmailAppPassword ?? "",
        mailFromName: body.mailFromName,
      });

      persistDevEnvGmailConfig(
        result.senderEmail,
        (body.gmailAppPassword ?? "").replace(/\s+/g, "").trim(),
        body.mailFromName
      );

      await writeAuditLog(prisma, {
        organizationId,
        userId,
        action: "GMAIL_SMTP_CONFIGURED",
        entityType: "Organization",
        entityId: organizationId,
        ipAddress: request.ip,
        details: { senderEmail: result.senderEmail },
      });

      return {
        data: {
          ...getMailerConfigSummary(),
          message: `Connected to smtp.gmail.com:465 as ${result.senderEmail}. All Registration, Password Reset, and Customer OTP emails now deliver straight to real Gmail inboxes!`,
        },
      };
    }
  );

  app.post(
    "/integrations/email-config/test",
    {
      preHandler: [requirePermission("settings:write")],
      config: { rateLimit: { max: 5, timeWindow: "1 minute" } },
    },
    async (request) => {
      const { organizationId, userId } = request.orgScope!;
      const { targetEmail } = (request.body ?? {}) as { targetEmail?: string };
      const org = await prisma.organization.findUnique({
        where: { id: organizationId },
        select: { name: true, nameNe: true, email: true },
      });
      const recipient = (targetEmail || org?.email || "").trim().toLowerCase();
      if (!recipient.includes("@")) {
        throw new AppError(400, "INVALID_EMAIL", "Provide a valid recipient email address.");
      }

      const sampleCode = String(Math.floor(100000 + Math.random() * 900000));
      const mailRes = await sendOtpEmail({
        to: recipient,
        otpCode: sampleCode,
        purpose: "EMAIL_VERIFY",
        storeName: org?.name ?? "VyaparOS Nepal",
        storeNameNe: org?.nameNe ?? undefined,
      });

      await writeAuditLog(prisma, {
        organizationId,
        userId,
        action: "TEST_OTP_EMAIL_DISPATCHED",
        entityType: "Organization",
        entityId: organizationId,
        ipAddress: request.ip,
        details: { recipient },
      });

      const summary = getMailerConfigSummary();
      return {
        data: {
          sent: true,
          recipient,
          provider: summary.provider,
          ...(mailRes.devPreviewUrl ? { devMailPreviewUrl: mailRes.devPreviewUrl } : {}),
          message:
            summary.deliveryMode === "email"
              ? `Test verification email delivered to ${recipient} via ${summary.smtpHost}!`
              : `Test verification email captured via Dev Ethereal Webmail for ${recipient}. Configure Gmail App Password above to deliver directly to Gmail inboxes.`,
        },
      };
    }
  );
}
