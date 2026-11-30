import Dexie, { type Table } from "dexie";
import { api } from "../services/api";
import { useAppStore } from "../stores/appStore";

export interface CachedProduct {
  id: string;
  organizationId: string;
  name: string;
  nameNe?: string | null;
  sku: string;
  barcode?: string | null;
  categoryId: string;
  categoryName: string;
  unitSymbol: string;
  purchasePricePaisa: number;
  sellingPricePaisa: number;
  wholesalePricePaisa: number;
  branchQtyMilli: number;
  minStockMilli: number;
  taxMode: "VAT_13_EXCLUSIVE" | "VAT_13_INCLUSIVE" | "VAT_EXEMPT";
  isFavorite: boolean;
  updatedAt: string;
}

export interface CachedCustomer {
  id: string;
  organizationId: string;
  name: string;
  phone: string;
  panNumber?: string | null;
  customerGroup: string;
  creditLimitPaisa: number;
  currentBalancePaisa: number;
}

export interface HeldCartRecord {
  id?: number;
  organizationId: string;
  branchId: string;
  label: string;
  customerName: string;
  customerId: string | null;
  isWholesale: boolean;
  invoiceDiscountPaisa: number;
  itemsJson: string;
  createdAt: string;
}

export interface OfflineOutboxRecord {
  id?: number;
  idempotencyKey: string;
  organizationId: string;
  branchId: string;
  deviceId: string;
  operationType: "POS_SALE";
  payloadJson: string;
  summaryText: string;
  amountPaisa: number;
  status: "PENDING" | "APPLIED" | "CONFLICT" | "DEDUPLICATED";
  conflictReason?: string;
  serverInvoiceNumber?: string;
  retryCount: number;
  clientCreatedAt: string;
}

class VyaparOSOfflineDB extends Dexie {
  products!: Table<CachedProduct, string>;
  customers!: Table<CachedCustomer, string>;
  heldCarts!: Table<HeldCartRecord, number>;
  outbox!: Table<OfflineOutboxRecord, number>;

  constructor() {
    super("VyaparOSNepalDB");
    this.version(1).stores({
      products: "id, organizationId, sku, barcode, categoryId, isFavorite",
      customers: "id, organizationId, phone, name",
      heldCarts: "++id, organizationId, branchId, createdAt",
      outbox: "++id, &idempotencyKey, organizationId, status, clientCreatedAt",
    });
  }
}

export const offlineDb = new VyaparOSOfflineDB();

export async function cacheCatalogLocally(
  organizationId: string,
  rawProducts: Array<Record<string, unknown>>
) {
  const mapped: CachedProduct[] = rawProducts.map((p) => ({
    id: String(p.id),
    organizationId,
    name: String(p.name),
    nameNe: p.nameNe ? String(p.nameNe) : null,
    sku: String(p.sku),
    barcode: p.barcode ? String(p.barcode) : null,
    categoryId: String(p.categoryId),
    categoryName: (p.category as { name?: string } | undefined)?.name ?? "General",
    unitSymbol: (p.unit as { symbol?: string } | undefined)?.symbol ?? "pcs",
    purchasePricePaisa: Number(p.purchasePricePaisa ?? 0),
    sellingPricePaisa: Number(p.sellingPricePaisa ?? 0),
    wholesalePricePaisa: Number(p.wholesalePricePaisa ?? p.sellingPricePaisa ?? 0),
    branchQtyMilli: Number(p.branchQtyMilli ?? 0),
    minStockMilli: Number(p.minStockMilli ?? 0),
    taxMode: (p.taxMode as CachedProduct["taxMode"]) ?? "VAT_13_INCLUSIVE",
    isFavorite: Boolean(p.isFavorite),
    updatedAt: new Date().toISOString(),
  }));

  await offlineDb.products.bulkPut(mapped);
}

export async function cacheCustomersLocally(
  organizationId: string,
  rawCustomers: Array<Record<string, unknown>>
) {
  const mapped: CachedCustomer[] = rawCustomers.map((c) => ({
    id: String(c.id),
    organizationId,
    name: String(c.name),
    phone: String(c.phone),
    panNumber: c.panNumber ? String(c.panNumber) : null,
    customerGroup: String(c.customerGroup ?? "RETAIL"),
    creditLimitPaisa: Number(c.creditLimitPaisa ?? 0),
    currentBalancePaisa: Number(c.currentBalancePaisa ?? 0),
  }));
  await offlineDb.customers.bulkPut(mapped);
}

export async function syncPendingOutbox(): Promise<{
  syncedCount: number;
  conflictCount: number;
}> {
  const state = useAppStore.getState();
  if (state.simulatedOffline || !navigator.onLine || !state.activeOrganizationId) {
    return { syncedCount: 0, conflictCount: 0 };
  }

  const pending = await offlineDb.outbox
    .where("status")
    .equals("PENDING")
    .filter((op) => op.organizationId === state.activeOrganizationId)
    .toArray();

  if (pending.length === 0) return { syncedCount: 0, conflictCount: 0 };

  const res = await api.post<{
    results: Array<{
      idempotencyKey: string;
      status: "APPLIED" | "DEDUPLICATED" | "CONFLICT" | "FAILED";
      invoiceNumber?: string;
      conflictReason?: string;
    }>;
  }>("/sync/push", {
    operations: pending.map((op) => ({
      idempotencyKey: op.idempotencyKey,
      deviceId: op.deviceId,
      branchId: op.branchId,
      operationType: op.operationType,
      payload: JSON.parse(op.payloadJson),
      clientCreatedAt: op.clientCreatedAt,
    })),
  });

  let syncedCount = 0;
  let conflictCount = 0;

  for (const item of res.results) {
    const local = pending.find((p) => p.idempotencyKey === item.idempotencyKey);
    if (!local?.id) continue;
    if (item.status === "APPLIED" || item.status === "DEDUPLICATED") {
      syncedCount++;
      await offlineDb.outbox.update(local.id, {
        status: item.status,
        serverInvoiceNumber: item.invoiceNumber,
      });
    } else {
      conflictCount++;
      await offlineDb.outbox.update(local.id, {
        status: "CONFLICT",
        conflictReason: item.conflictReason ?? "Server validation conflict",
        retryCount: local.retryCount + 1,
      });
    }
  }

  return { syncedCount, conflictCount };
}
