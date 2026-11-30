import type { FastifyReply, FastifyRequest } from "fastify";
import { hasPermission, type Permission, type UserRole } from "@vyaparos/types";
import { prisma } from "../database/prisma.js";
import { AppError } from "../utils/errors.js";

interface LoadedMembership {
  organizationId: string;
  branchId: string | null;
  role: string;
  customPermissionsJson: string | null;
  organization: {
    id: string;
    isSuspended: boolean;
    branches: Array<{ id: string; isMain: boolean }>;
  };
}

export interface AuthContext {
  userId: string;
  sessionId: string;
  isSuperAdmin: boolean;
  memberships?: LoadedMembership[];
}

export interface OrgScopeContext extends AuthContext {
  organizationId: string;
  branchId: string;
  role: UserRole;
}

declare module "fastify" {
  interface FastifyRequest {
    authContext?: AuthContext;
    orgScope?: OrgScopeContext;
  }
}

interface CachedSessionEntry {
  expiresAt: number;
  authContext: AuthContext;
  mustChangePassword: boolean;
}

const SESSION_CACHE_TTL_MS = 12_000;
const SESSION_CACHE_MAX_SIZE = 500;
const sessionContextCache = new Map<string, CachedSessionEntry>();

export function invalidateAuthSessionCache(sessionId?: string): void {
  if (!sessionId) return;
  sessionContextCache.delete(sessionId);
}

export function invalidateUserAuthCache(userId?: string): void {
  if (!userId) return;
  for (const [sid, entry] of sessionContextCache.entries()) {
    if (entry.authContext.userId === userId) {
      sessionContextCache.delete(sid);
    }
  }
}

export function clearAllAuthSessionCache(): void {
  sessionContextCache.clear();
}

function enforceForcedPasswordChangeGate(request: FastifyRequest, mustChangePassword: boolean): void {
  if (!mustChangePassword) return;
  const routePath = request.url.split("?")[0] || "";
  const allowedWhileForcedReset = new Set([
    "/api/v1/auth/me",
    "/api/v1/auth/change-password",
    "/api/v1/users/change-password",
    "/api/v1/auth/logout",
    "/api/v1/auth/logout-all",
  ]);
  if (!allowedWhileForcedReset.has(routePath)) {
    throw new AppError(
      403,
      "PASSWORD_CHANGE_REQUIRED",
      "You must change your initial bootstrap password before accessing operational APIs."
    );
  }
}

export async function authenticate(request: FastifyRequest, _reply: FastifyReply) {
  try {
    const rawXTokenHeader = request.headers["x-access-token"];
    const rawXToken =
      typeof rawXTokenHeader === "string"
        ? rawXTokenHeader.trim()
        : Array.isArray(rawXTokenHeader)
        ? rawXTokenHeader[0]?.trim()
        : undefined;

    const payload = rawXToken
      ? request.server.jwt.verify<{ sub: string; sid: string; sa?: boolean }>(rawXToken)
      : await request.jwtVerify<{
          sub: string;
          sid: string;
          sa?: boolean;
        }>();

    const useCache = process.env.NODE_ENV !== "test";
    if (useCache) {
      const cached = sessionContextCache.get(payload.sid);
      if (cached && cached.expiresAt > Date.now()) {
        enforceForcedPasswordChangeGate(request, cached.mustChangePassword);
        request.authContext = cached.authContext;
        return;
      }
    }

    const session = await prisma.session.findUnique({
      relationLoadStrategy: "join",
      where: { id: payload.sid },
      include: {
        user: {
          include: {
            memberships: {
              where: { isActive: true },
              include: {
                organization: {
                  select: {
                    id: true,
                    isSuspended: true,
                    branches: {
                      where: { isActive: true },
                      select: { id: true, isMain: true },
                      orderBy: { isMain: "desc" },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!session || !session.isValid || !session.user.isActive) {
      sessionContextCache.delete(payload.sid);
      throw new AppError(401, "SESSION_INVALID", "Session expired or revoked. Please sign in again.");
    }

    const authContext: AuthContext = {
      userId: session.userId,
      sessionId: session.id,
      isSuperAdmin: session.user.isSuperAdmin,
      memberships: session.user.memberships,
    };

    if (useCache) {
      if (sessionContextCache.size >= SESSION_CACHE_MAX_SIZE) {
        const oldestKey = sessionContextCache.keys().next().value;
        if (oldestKey) sessionContextCache.delete(oldestKey);
      }
      sessionContextCache.set(payload.sid, {
        expiresAt: Date.now() + SESSION_CACHE_TTL_MS,
        authContext,
        mustChangePassword: session.user.mustChangePassword,
      });
    }

    enforceForcedPasswordChangeGate(request, session.user.mustChangePassword);
    request.authContext = authContext;
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(401, "UNAUTHORIZED", "Valid authentication token required.");
  }
}

export function requirePermission(permission?: Permission) {
  return async function (request: FastifyRequest, reply: FastifyReply) {
    await authenticate(request, reply);
    const auth = request.authContext!;

    const headerOrgId = request.headers["x-organization-id"] as string | undefined;
    const headerBranchId = request.headers["x-branch-id"] as string | undefined;

    const memberships = auth.memberships ?? [];

    const selectedMembership = headerOrgId
      ? memberships.find((m) => m.organizationId === headerOrgId)
      : memberships[0];

    // Allow platform super admin to inspect an organization if specified
    if (!selectedMembership && auth.isSuperAdmin) {
      const targetOrg = headerOrgId
        ? await prisma.organization.findUnique({
            relationLoadStrategy: "join",
            where: { id: headerOrgId },
            include: { branches: { where: { isActive: true }, orderBy: { isMain: "desc" } } },
          })
        : await prisma.organization.findFirst({
            relationLoadStrategy: "join",
            include: { branches: { where: { isActive: true }, orderBy: { isMain: "desc" } } },
          });

      if (!targetOrg) {
        throw new AppError(404, "ORG_NOT_FOUND", "Organization not found.");
      }
      const resolvedBranch =
        targetOrg.branches.find((b) => b.id === headerBranchId)?.id ??
        targetOrg.branches[0]?.id ??
        "";

      request.orgScope = {
        ...auth,
        organizationId: targetOrg.id,
        branchId: resolvedBranch,
        role: "SUPER_ADMIN",
      };
      return;
    }

    if (!selectedMembership) {
      throw new AppError(403, "ORG_ACCESS_DENIED", "You do not have access to this organization.");
    }

    if (selectedMembership.organization.isSuspended && !auth.isSuperAdmin) {
      throw new AppError(403, "ORG_SUSPENDED", "This business account is currently suspended.");
    }

    const role = (auth.isSuperAdmin ? "SUPER_ADMIN" : selectedMembership.role) as UserRole;
    const customPerms = selectedMembership.customPermissionsJson
      ? (JSON.parse(selectedMembership.customPermissionsJson) as Permission[])
      : null;

    if (permission && !hasPermission(role, permission, customPerms)) {
      throw new AppError(
        403,
        "INSUFFICIENT_PERMISSION",
        `Role "${role}" lacks required permission "${permission}".`
      );
    }

    // Enforce branch scope if membership is locked to a specific branch (except Owners/Admins/Accountants)
    const orgBranches = selectedMembership.organization.branches;
    let resolvedBranchId =
      orgBranches.find((b) => b.id === headerBranchId)?.id ??
      selectedMembership.branchId ??
      orgBranches[0]?.id ??
      "";

    if (
      selectedMembership.branchId &&
      !["SUPER_ADMIN", "BUSINESS_OWNER", "ADMIN", "ACCOUNTANT", "AUDITOR"].includes(role)
    ) {
      resolvedBranchId = selectedMembership.branchId;
    }

    request.orgScope = {
      ...auth,
      organizationId: selectedMembership.organizationId,
      branchId: resolvedBranchId,
      role,
    };
  };
}

export async function requireSuperAdmin(request: FastifyRequest, reply: FastifyReply) {
  await authenticate(request, reply);
  if (!request.authContext?.isSuperAdmin) {
    throw new AppError(403, "SUPER_ADMIN_REQUIRED", "Platform Super Admin privileges required.");
  }
}
