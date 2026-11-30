/**
 * @vyaparos/types
 * Canonical domain enums, RBAC Role & Permission matrices, SaaS plan quotas, and state machines.
 */

export const USER_ROLES = [
  "SUPER_ADMIN",
  "BUSINESS_OWNER",
  "ADMIN",
  "STORE_MANAGER",
  "CASHIER",
  "ACCOUNTANT",
  "INVENTORY_MANAGER",
  "SALES_MANAGER",
  "AUDITOR",
] as const;

export type UserRole = (typeof USER_ROLES)[number];

export const PERMISSIONS = [
  "dashboard:read",
  "pos:operate",
  "pos:price_override",
  "sales:read",
  "sales:return",
  "inventory:read",
  "inventory:write",
  "inventory:adjust",
  "purchases:read",
  "purchases:write",
  "customers:read",
  "customers:write",
  "suppliers:read",
  "suppliers:write",
  "khata:read",
  "khata:write",
  "accounting:read",
  "accounting:post",
  "accounting:reverse",
  "expenses:read",
  "expenses:write",
  "expenses:approve",
  "cheques:read",
  "cheques:write",
  "cash:read",
  "cash:operate",
  "wholesale:read",
  "wholesale:write",
  "orders:read",
  "orders:manage",
  "reports:read",
  "reports:export",
  "licenses:read",
  "licenses:write",
  "settings:read",
  "settings:write",
  "users:manage",
  "branches:manage",
  "platform:super_admin",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const ALL_BUSINESS_PERMISSIONS: Permission[] = PERMISSIONS.filter(
  (p) => p !== "platform:super_admin"
);

export const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  SUPER_ADMIN: PERMISSIONS,
  BUSINESS_OWNER: ALL_BUSINESS_PERMISSIONS,
  ADMIN: ALL_BUSINESS_PERMISSIONS,
  STORE_MANAGER: [
    "dashboard:read",
    "pos:operate",
    "pos:price_override",
    "sales:read",
    "sales:return",
    "inventory:read",
    "inventory:write",
    "inventory:adjust",
    "purchases:read",
    "purchases:write",
    "customers:read",
    "customers:write",
    "suppliers:read",
    "suppliers:write",
    "khata:read",
    "khata:write",
    "expenses:read",
    "expenses:write",
    "cheques:read",
    "cash:read",
    "cash:operate",
    "wholesale:read",
    "wholesale:write",
    "orders:read",
    "orders:manage",
    "reports:read",
    "reports:export",
    "licenses:read",
    "settings:read",
  ],
  CASHIER: [
    "dashboard:read",
    "pos:operate",
    "sales:read",
    "inventory:read",
    "customers:read",
    "customers:write",
    "khata:read",
    "khata:write",
    "cash:read",
    "cash:operate",
    "orders:read",
    "orders:manage",
  ],
  ACCOUNTANT: [
    "dashboard:read",
    "sales:read",
    "sales:return",
    "inventory:read",
    "purchases:read",
    "customers:read",
    "suppliers:read",
    "khata:read",
    "khata:write",
    "accounting:read",
    "accounting:post",
    "accounting:reverse",
    "expenses:read",
    "expenses:write",
    "expenses:approve",
    "cheques:read",
    "cheques:write",
    "cash:read",
    "reports:read",
    "reports:export",
    "licenses:read",
    "licenses:write",
    "settings:read",
  ],
  INVENTORY_MANAGER: [
    "dashboard:read",
    "inventory:read",
    "inventory:write",
    "inventory:adjust",
    "purchases:read",
    "purchases:write",
    "suppliers:read",
    "suppliers:write",
    "wholesale:read",
    "wholesale:write",
    "orders:read",
    "orders:manage",
    "reports:read",
  ],
  SALES_MANAGER: [
    "dashboard:read",
    "pos:operate",
    "pos:price_override",
    "sales:read",
    "sales:return",
    "inventory:read",
    "customers:read",
    "customers:write",
    "khata:read",
    "khata:write",
    "wholesale:read",
    "wholesale:write",
    "orders:read",
    "orders:manage",
    "reports:read",
    "reports:export",
  ],
  AUDITOR: [
    "dashboard:read",
    "sales:read",
    "inventory:read",
    "purchases:read",
    "customers:read",
    "suppliers:read",
    "khata:read",
    "accounting:read",
    "expenses:read",
    "cheques:read",
    "cash:read",
    "wholesale:read",
    "orders:read",
    "reports:read",
    "reports:export",
    "licenses:read",
    "settings:read",
  ],
};

export function hasPermission(
  role: UserRole,
  permission: Permission,
  customPermissions?: readonly Permission[] | null
): boolean {
  if (role === "SUPER_ADMIN") return true;
  if (customPermissions && customPermissions.length > 0) {
    return customPermissions.includes(permission);
  }
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

export type AccountType = "ASSET" | "LIABILITY" | "EQUITY" | "INCOME" | "EXPENSE";

export type PaymentMethod =
  | "CASH"
  | "BANK_TRANSFER"
  | "QR_FONEPAY"
  | "WALLET_ESEWA"
  | "WALLET_KHALTI"
  | "CONNECT_IPS"
  | "CHEQUE"
  | "CREDIT";

export type ChequeStatus = "PENDING" | "DEPOSITED" | "CLEARED" | "BOUNCED" | "CANCELLED";

export const VALID_CHEQUE_TRANSITIONS: Record<ChequeStatus, readonly ChequeStatus[]> = {
  PENDING: ["DEPOSITED", "CANCELLED"],
  DEPOSITED: ["CLEARED", "BOUNCED"],
  CLEARED: [],
  BOUNCED: ["DEPOSITED", "CANCELLED"],
  CANCELLED: [],
};

export type PickupOrderStatus =
  | "PENDING"
  | "CONFIRMED"
  | "PREPARING"
  | "READY"
  | "COLLECTED"
  | "CANCELLED";

export const VALID_PICKUP_ORDER_TRANSITIONS: Record<
  PickupOrderStatus,
  readonly PickupOrderStatus[]
> = {
  PENDING: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["PREPARING", "CANCELLED"],
  PREPARING: ["READY", "CANCELLED"],
  READY: ["COLLECTED", "CANCELLED"],
  COLLECTED: [],
  CANCELLED: [],
};

export type SubscriptionTier = "FREE" | "STARTER" | "GROWTH" | "PROFESSIONAL" | "ENTERPRISE";

export interface PlanConfiguration {
  tier: SubscriptionTier;
  nameEn: string;
  nameNe: string;
  monthlyPricePaisa: number;
  annualPricePaisa: number;
  maxUsers: number;
  maxBranches: number;
  maxProducts: number;
  maxMonthlyInvoices: number;
  storageMb: number;
  advancedReporting: boolean;
  apiAccess: boolean;
}

export const DEFAULT_SAAS_PLANS: Record<SubscriptionTier, PlanConfiguration> = {
  FREE: {
    tier: "FREE",
    nameEn: "Free Kirana Starter",
    nameNe: "निःशुल्क किराना सुरुवात",
    monthlyPricePaisa: 0,
    annualPricePaisa: 0,
    maxUsers: 2,
    maxBranches: 1,
    maxProducts: 150,
    maxMonthlyInvoices: 300,
    storageMb: 250,
    advancedReporting: false,
    apiAccess: false,
  },
  STARTER: {
    tier: "STARTER",
    nameEn: "Starter Pasal",
    nameNe: "स्टार्टर पसल",
    monthlyPricePaisa: 99900, // Rs. 999
    annualPricePaisa: 999000, // Rs. 9,990
    maxUsers: 5,
    maxBranches: 1,
    maxProducts: 1000,
    maxMonthlyInvoices: 2500,
    storageMb: 2048,
    advancedReporting: true,
    apiAccess: false,
  },
  GROWTH: {
    tier: "GROWTH",
    nameEn: "Growth Retail & Wholesale",
    nameNe: "ग्रोथ खुद्रा तथा थोक",
    monthlyPricePaisa: 249900, // Rs. 2,499
    annualPricePaisa: 2499000, // Rs. 24,990
    maxUsers: 15,
    maxBranches: 3,
    maxProducts: 10000,
    maxMonthlyInvoices: 15000,
    storageMb: 10240,
    advancedReporting: true,
    apiAccess: true,
  },
  PROFESSIONAL: {
    tier: "PROFESSIONAL",
    nameEn: "Professional Multi-Branch",
    nameNe: "प्रोफेशनल बहु-शाखा",
    monthlyPricePaisa: 499900, // Rs. 4,999
    annualPricePaisa: 4999000, // Rs. 49,990
    maxUsers: 50,
    maxBranches: 10,
    maxProducts: 50000,
    maxMonthlyInvoices: 100000,
    storageMb: 51200,
    advancedReporting: true,
    apiAccess: true,
  },
  ENTERPRISE: {
    tier: "ENTERPRISE",
    nameEn: "Enterprise Distributor",
    nameNe: "इन्टरप्राइज वितरक",
    monthlyPricePaisa: 1199900, // Rs. 11,999
    annualPricePaisa: 11999000,
    maxUsers: 500,
    maxBranches: 100,
    maxProducts: 500000,
    maxMonthlyInvoices: 1000000,
    storageMb: 512000,
    advancedReporting: true,
    apiAccess: true,
  },
};
