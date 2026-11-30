import type { Prisma, PrismaClient } from "@prisma/client";

export async function writeAuditLog(
  db: PrismaClient | Prisma.TransactionClient,
  params: {
    organizationId?: string | null;
    branchId?: string | null;
    userId?: string | null;
    action: string;
    entityType: string;
    entityId?: string | null;
    details?: unknown;
    ipAddress?: string | null;
  }
) {
  await db.auditLog.create({
    data: {
      organizationId: params.organizationId ?? null,
      branchId: params.branchId ?? null,
      userId: params.userId ?? null,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId ?? null,
      detailsJson: params.details ? JSON.stringify(params.details) : null,
      ipAddress: params.ipAddress ?? null,
    },
  });
}
