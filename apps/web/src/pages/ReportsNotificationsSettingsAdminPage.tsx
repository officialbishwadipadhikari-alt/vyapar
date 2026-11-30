import React, { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import {
  CheckCheck,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Mail,
  MapPin,
  Plus,
  Printer,
  RefreshCw,
  ShieldAlert,
  Store,
  Trash2,
  Truck,
} from "lucide-react";
import { DEFAULT_SAAS_PLANS, USER_ROLES, type SubscriptionTier } from "@vyaparos/types";
import { formatQtyMilli } from "@vyaparos/shared";
import { api } from "../services/api";
import { offlineDb, syncPendingOutbox, type OfflineOutboxRecord } from "../offline/db";
import { downloadCsv, downloadExcelXml, useFormatters } from "../lib/exportUtils";
import { useAppStore } from "../stores/appStore";
import { KpiCard, LoadingState, Modal, PageHeader, StatusBadge } from "../components/CommonUI";
import { OpenStreetMapBranchPinEditor } from "../components/OpenStreetMapShops";

export function ReportsPage() {
  const { money, date } = useFormatters();
  const activeOrgId = useAppStore((s) => s.activeOrganizationId);

  const { data, isLoading } = useQuery({
    queryKey: ["reports-summary", activeOrgId],
    queryFn: () =>
      api.get<{
        cashierSales: Array<{ cashierName: string; invoiceCount: number; totalSalesPaisa: number }>;
        customerSales: Array<{ customerName: string; invoiceCount: number; totalSalesPaisa: number }>;
        productSales: Array<{ sku: string; productName: string; qtyMilli: number; revenuePaisa: number }>;
        stockValuationRows: Array<{
          sku: string;
          productName: string;
          category: string;
          branchName: string;
          unit: string;
          qtyMilli: number;
          avgCostPaisa: number;
          valuationPaisa: number;
          isLowStock: boolean;
        }>;
        supplierPurchases: Array<{
          purchaseNumber: string;
          supplierName: string;
          grandTotalPaisa: number;
          paidAmountPaisa: number;
          dueAmountPaisa: number;
          status: string;
          createdAt: string;
        }>;
      }>("/reports/summary"),
  });

  if (isLoading || !data) return <LoadingState message="Compiling business & IRD tax reports..." />;

  const totalSalesPaisa = data.productSales.reduce((s, r) => s + r.revenuePaisa, 0);
  const totalPurchasesPaisa = data.supplierPurchases.reduce((s, r) => s + r.grandTotalPaisa, 0);
  const totalStockValuePaisa = data.stockValuationRows.reduce((s, r) => s + r.valuationPaisa, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reporting & Export Center (व्यापारिक प्रतिवेदन केन्द्र)"
        subtitle="Audit-ready Product Revenue, Cashier Performance, Godown WAC Valuation & Supplier Purchase reports in CSV, Excel or Print PDF"
        actions={
          <button
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Printer className="h-3.5 w-3.5" /> Print / Save PDF
          </button>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <KpiCard label="Product Sales Volume" value={money(totalSalesPaisa)} tone="brand" />
        <KpiCard label="Total Supplier Purchases" value={money(totalPurchasesPaisa)} />
        <KpiCard label="Closing Godown Valuation (WAC)" value={money(totalStockValuePaisa)} tone="positive" />
      </div>

      {/* Report Export Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-5 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Product-Wise Sales & Revenue Report</h3>
            <p className="text-xs text-slate-500">{data.productSales.length} active SKUs sold</p>
          </div>
          <div className="flex gap-2">
            <button
              onClick={() =>
                downloadCsv(
                  "vyaparos_product_sales.csv",
                  ["SKU", "Product", "Qty_Sold", "Revenue_NPR"],
                  data.productSales.map((r) => [
                    r.sku,
                    r.productName,
                    r.qtyMilli / 1000,
                    (r.revenuePaisa / 100).toFixed(2),
                  ])
                )
              }
              className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" /> CSV
            </button>
            <button
              onClick={() =>
                downloadExcelXml(
                  "vyaparos_product_sales.xls",
                  "Product_Sales",
                  ["SKU", "Product", "Qty_Sold", "Revenue_NPR"],
                  data.productSales.map((r) => [
                    r.sku,
                    r.productName,
                    r.qtyMilli / 1000,
                    Number((r.revenuePaisa / 100).toFixed(2)),
                  ])
                )
              }
              className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" /> Excel (.xls)
            </button>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Branch Godown Stock Valuation (WAC)</h3>
            <p className="text-xs text-slate-500">{data.stockValuationRows.length} branch stock lines</p>
          </div>
          <div className="flex gap-2">
            <button
              onClick={() =>
                downloadCsv(
                  "vyaparos_inventory_valuation.csv",
                  ["SKU", "Product", "Branch", "Category", "Qty", "Unit", "WAC_Cost_NPR", "Valuation_NPR"],
                  data.stockValuationRows.map((i) => [
                    i.sku,
                    i.productName,
                    i.branchName,
                    i.category,
                    i.qtyMilli / 1000,
                    i.unit,
                    (i.avgCostPaisa / 100).toFixed(2),
                    (i.valuationPaisa / 100).toFixed(2),
                  ])
                )
              }
              className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" /> CSV
            </button>
            <button
              onClick={() =>
                downloadExcelXml(
                  "vyaparos_inventory_valuation.xls",
                  "Inventory_Valuation",
                  ["SKU", "Product", "Branch", "Qty", "Unit", "Valuation_NPR"],
                  data.stockValuationRows.map((i) => [
                    i.sku,
                    i.productName,
                    i.branchName,
                    i.qtyMilli / 1000,
                    i.unit,
                    Number((i.valuationPaisa / 100).toFixed(2)),
                  ])
                )
              }
              className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" /> Excel (.xls)
            </button>
          </div>
        </div>
      </div>

      {/* Cashier Sales, Top Customers & Supplier Purchases */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 px-4 py-3 text-sm font-semibold">
            Top Customer Sales Breakdown
          </div>
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-2">Customer</th>
                <th className="px-4 py-2 text-center">Invoices</th>
                <th className="px-4 py-2 text-right">Total Billed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.customerSales.map((c) => (
                <tr key={c.customerName}>
                  <td className="px-4 py-2 font-medium">{c.customerName}</td>
                  <td className="px-4 py-2 text-center">{c.invoiceCount}</td>
                  <td className="px-4 py-2 text-right font-semibold text-slate-900">
                    {money(c.totalSalesPaisa)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 px-4 py-3 text-sm font-semibold">
            Cashier Counter Productivity & Supplier Purchases
          </div>
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-2">Cashier / Staff</th>
                <th className="px-4 py-2 text-center">Bills Issued</th>
                <th className="px-4 py-2 text-right">Total Sales</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.cashierSales.map((cs) => (
                <tr key={cs.cashierName}>
                  <td className="px-4 py-2 font-medium">{cs.cashierName}</td>
                  <td className="px-4 py-2 text-center">{cs.invoiceCount}</td>
                  <td className="px-4 py-2 text-right font-semibold">{money(cs.totalSalesPaisa)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Product Performance Table */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-4 py-3 text-sm font-semibold">
          SKU-Wise Sales Volume & Supplier Purchase History
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-2">Product</th>
                <th className="px-4 py-2 text-right">Qty Sold</th>
                <th className="px-4 py-2 text-right">Revenue</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.productSales.slice(0, 12).map((p) => (
                <tr key={p.sku}>
                  <td className="px-4 py-2 font-medium">{p.productName}</td>
                  <td className="px-4 py-2 text-right">{formatQtyMilli(p.qtyMilli)}</td>
                  <td className="px-4 py-2 text-right font-semibold">{money(p.revenuePaisa)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <table className="w-full text-left text-xs tabular-nums">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-2">Purchase # & Supplier</th>
                <th className="px-4 py-2">Date</th>
                <th className="px-4 py-2 text-right">Grand Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.supplierPurchases.slice(0, 12).map((sp) => (
                <tr key={sp.purchaseNumber}>
                  <td className="px-4 py-2">
                    <div className="font-mono font-semibold">{sp.purchaseNumber}</div>
                    <div className="text-[11px] text-slate-500">{sp.supplierName}</div>
                  </td>
                  <td className="px-4 py-2 text-slate-500">{date(sp.createdAt)}</td>
                  <td className="px-4 py-2 text-right font-semibold">{money(sp.grandTotalPaisa)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function NotificationsPage() {
  const [outboxItems, setOutboxItems] = useState<OfflineOutboxRecord[]>([]);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { date } = useFormatters();
  const activeOrgId = useAppStore((s) => s.activeOrganizationId) ?? "";
  const addToast = useAppStore((s) => s.addToast);

  const { data: notifications, isLoading } = useQuery({
    queryKey: ["notifications", activeOrgId],
    queryFn: () =>
      api.get<
        Array<{
          id: string;
          type?: string;
          eventType?: string;
          severity: string;
          title: string;
          message: string;
          actionUrl?: string | null;
          isRead: boolean;
          createdAt: string;
        }>
      >("/notifications"),
  });

  const { data: syncOps } = useQuery({
    queryKey: ["sync-operations", activeOrgId],
    queryFn: () =>
      api.get<
        Array<{
          id: string;
          idempotencyKey: string;
          operationType: string;
          status: string;
          conflictReason?: string | null;
          processedAt: string;
        }>
      >("/sync/operations"),
  });

  async function refreshOutbox() {
    if (!activeOrgId) return;
    const rows = await offlineDb.outbox.where("organizationId").equals(activeOrgId).toArray();
    setOutboxItems(rows);
  }

  useEffect(() => {
    refreshOutbox();
  }, [activeOrgId]);

  async function handleReadAll() {
    await api.post("/notifications/read-all", {});
    queryClient.invalidateQueries({ queryKey: ["notifications"] });
    queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    addToast({ type: "success", title: "All Alerts Marked Read" });
  }

  async function handleSyncNow() {
    const res = await syncPendingOutbox();
    await refreshOutbox();
    queryClient.invalidateQueries({ queryKey: ["sync-operations"] });
    queryClient.invalidateQueries({ queryKey: ["invoices"] });
    queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    addToast({
      type: res.conflictCount > 0 ? "warning" : "success",
      title: "Offline Outbox Sync Complete",
      message: `${res.syncedCount} synced, ${res.conflictCount} conflicts.`,
    });
  }

  async function resolveServerConflict(opId: string, action: "FORCE_ACCEPT_STOCK_VARIANCE" | "DISCARD") {
    await api.post(`/sync/operations/${opId}/resolve`, {
      action,
      note: `Resolved via Sync Inspector (${action})`,
    });
    queryClient.invalidateQueries({ queryKey: ["sync-operations"] });
    queryClient.invalidateQueries({ queryKey: ["invoices"] });
    addToast({ type: "success", title: "Sync Conflict Resolved" });
  }

  async function discardOutboxItem(id?: number) {
    if (!id) return;
    await offlineDb.outbox.delete(id);
    await refreshOutbox();
  }

  const serverConflicts = (syncOps ?? []).filter((op) => op.status === "CONFLICT");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Notifications & Offline Sync Center (सूचना तथा अफलाइन सिङ्क)"
        subtitle="Proactive alerts for low stock, batch expiry, cheques, license renewals & IndexedDB offline queue"
        actions={
          <div className="flex gap-2">
            <button
              onClick={handleSyncNow}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Sync Offline Queue ({outboxItems.length})
            </button>
            <button
              onClick={handleReadAll}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
            >
              <CheckCheck className="h-3.5 w-3.5" /> Mark All Read
            </button>
          </div>
        }
      />

      {/* Offline Outbox & Conflict Resolver */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
        <h3 className="text-sm font-semibold text-slate-900">
          IndexedDB Offline Outbox ({outboxItems.length} local) & Sync Conflict Resolver ({serverConflicts.length} conflicts)
        </h3>
        {outboxItems.length === 0 && serverConflicts.length === 0 ? (
          <p className="text-xs text-slate-500">
            All offline POS sales are cleanly synchronized. Toggle "Offline Mode" in the top bar and complete a POS sale to test offline queuing & deduplicated sync!
          </p>
        ) : (
          <div className="space-y-2">
            {outboxItems.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between rounded border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-mono font-semibold">{item.operationType}</span> —{" "}
                  <span>{item.summaryText}</span> • <StatusBadge status={item.status} />
                  {item.conflictReason && (
                    <p className="text-red-600 mt-0.5">{item.conflictReason}</p>
                  )}
                </div>
                <button
                  onClick={() => discardOutboxItem(item.id)}
                  className="text-red-600 hover:text-red-800 inline-flex items-center gap-1"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Discard
                </button>
              </div>
            ))}

            {serverConflicts.map((op) => (
              <div
                key={op.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-red-200 bg-red-50 px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-mono font-semibold text-red-900">{op.idempotencyKey}</span>
                  <p className="text-red-700">{op.conflictReason}</p>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => resolveServerConflict(op.id, "FORCE_ACCEPT_STOCK_VARIANCE")}
                    className="rounded bg-brand-600 px-2.5 py-1 font-semibold text-white"
                  >
                    Force Apply Sale
                  </button>
                  <button
                    onClick={() => resolveServerConflict(op.id, "DISCARD")}
                    className="rounded border border-red-300 bg-white px-2.5 py-1 text-red-700"
                  >
                    Discard
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {isLoading ? (
        <LoadingState />
      ) : (
        <div className="space-y-2">
          {(notifications ?? []).map((n) => (
            <div
              key={n.id}
              className={`rounded-lg border p-4 flex items-start justify-between gap-4 ${
                n.isRead ? "border-slate-200 bg-white" : "border-brand-200 bg-brand-50/40"
              }`}
            >
              <div>
                <div className="flex items-center gap-2">
                  <StatusBadge status={n.severity} />
                  <span className="text-sm font-semibold text-slate-900">{n.title}</span>
                </div>
                <p className="mt-1 text-xs text-slate-600">{n.message}</p>
                <p className="mt-1 text-[11px] text-slate-400">
                  {n.eventType ? `${n.eventType.replaceAll("_", " ")} • ` : ""}
                  {date(n.createdAt, true)}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {n.actionUrl && (
                  <button
                    onClick={async () => {
                      if (!n.isRead) {
                        await api.patch(`/notifications/${n.id}/read`, {});
                        queryClient.invalidateQueries({ queryKey: ["notifications"] });
                      }
                      navigate(n.actionUrl!);
                    }}
                    className="inline-flex items-center gap-1 rounded border border-brand-300 bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-800 hover:bg-brand-100"
                  >
                    <ExternalLink className="h-3.5 w-3.5" /> Open
                  </button>
                )}
                {!n.isRead && (
                  <button
                    onClick={async () => {
                      await api.patch(`/notifications/${n.id}/read`, {});
                      queryClient.invalidateQueries({ queryKey: ["notifications"] });
                    }}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-50"
                  >
                    Dismiss
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function SettingsPage() {
  const [tab, setTab] = useState<"ORG" | "BRANCHES" | "TEAM" | "EMAIL" | "SECURITY" | "PLAN">("ORG");
  const [gmailForm, setGmailForm] = useState({
    gmailUser: "",
    gmailAppPassword: "",
    mailFromName: "VyaparOS Nepal",
  });
  const [testRecipient, setTestRecipient] = useState("");
  const [savingEmail, setSavingEmail] = useState(false);
  const [sendingTestEmail, setSendingTestEmail] = useState(false);
  const [lastTestMailPreviewUrl, setLastTestMailPreviewUrl] = useState<string | null>(null);
  const [branchModal, setBranchModal] = useState(false);
  const [editingBranchId, setEditingBranchId] = useState<string | null>(null);
  const [branchForm, setBranchForm] = useState<{
    code: string;
    name: string;
    city: string;
    address: string;
    phone: string;
    latitude: number | null;
    longitude: number | null;
    deliveryRadiusKm: number;
    deliveryAvailable: boolean;
    pickupAvailable: boolean;
  }>({
    code: "",
    name: "",
    city: "",
    address: "",
    phone: "",
    latitude: 26.5444,
    longitude: 88.0944,
    deliveryRadiusKm: 10,
    deliveryAvailable: true,
    pickupAvailable: true,
  });
  const [inviteModal, setInviteModal] = useState(false);
  const [inviteForm, setInviteForm] = useState({
    fullName: "",
    email: "",
    phone: "9841009988",
    role: "CASHIER",
    password: "StaffUser@2083",
  });
  const [pwForm, setPwForm] = useState({ currentPassword: "", newPassword: "" });

  const queryClient = useQueryClient();
  const activeOrgId = useAppStore((s) => s.activeOrganizationId);
  const addToast = useAppStore((s) => s.addToast);
  const { money, date } = useFormatters();

  const { data: org, isLoading } = useQuery({
    queryKey: ["org-current", activeOrgId],
    queryFn: () =>
      api.get<{
        id: string;
        name: string;
        nameNe?: string | null;
        panNumber?: string | null;
        vatNumber?: string | null;
        vatRegistered: boolean;
        address?: string | null;
        city?: string | null;
        phone?: string | null;
        settings?: { receiptFooterMessage?: string | null; fiscalYearBs?: string } | null;
        branches: Array<{
          id: string;
          code: string;
          name: string;
          city?: string | null;
          address?: string | null;
          phone?: string | null;
          latitude?: number | null;
          longitude?: number | null;
          deliveryRadiusKm?: number;
          deliveryAvailable?: boolean;
          pickupAvailable?: boolean;
          isMain: boolean;
        }>;
        subscriptions: Array<{ tier: SubscriptionTier; status: string }>;
      }>("/organizations/current"),
  });

  const { data: members } = useQuery({
    queryKey: ["org-members", activeOrgId],
    queryFn: () =>
      api.get<
        Array<{
          id: string;
          role: string;
          user: { fullName: string; email?: string | null; phone?: string | null };
        }>
      >("/organizations/members"),
  });

  const { data: sessions } = useQuery({
    queryKey: ["auth-sessions"],
    queryFn: () =>
      api.get<Array<{ id: string; deviceName?: string | null; ipAddress?: string | null; createdAt: string }>>(
        "/auth/sessions"
      ),
    enabled: tab === "SECURITY",
  });

  const { data: emailConfig, refetch: refetchEmailConfig } = useQuery({
    queryKey: ["email-config", activeOrgId],
    queryFn: () =>
      api.get<{
        deliveryMode: "email" | "console";
        provider: "GMAIL_SMTP" | "CUSTOM_SMTP" | "DEV_ETHEREAL_WEBMAIL";
        smtpHost: string;
        smtpPort: number;
        senderEmailMasked: string | null;
        mailFromName: string;
        health: "ok" | "down";
        quota: { dateUtc: string; sentCount: number; limit: number };
      }>("/integrations/email-config"),
    enabled: tab === "EMAIL",
  });

  const [orgForm, setOrgForm] = useState({
    name: "",
    panNumber: "",
    vatRegistered: true,
    address: "",
    receiptFooterMessage: "",
  });

  useEffect(() => {
    if (org) {
      setOrgForm({
        name: org.name,
        panNumber: org.panNumber ?? "",
        vatRegistered: org.vatRegistered,
        address: org.address ?? "",
        receiptFooterMessage: org.settings?.receiptFooterMessage ?? "",
      });
    }
  }, [org]);

  if (isLoading || !org) return <LoadingState />;

  const activeTier: SubscriptionTier = org.subscriptions?.[0]?.tier ?? "GROWTH";

  async function saveOrgProfile(e: React.FormEvent) {
    e.preventDefault();
    await api.patch("/organizations/current", orgForm);
    queryClient.invalidateQueries({ queryKey: ["org-current"] });
    addToast({ type: "success", title: "Organization Settings Saved" });
  }

  async function createBranch(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (editingBranchId) {
        await api.patch(`/branches/${editingBranchId}`, branchForm);
        addToast({
          type: "success",
          title: "Branch OpenStreetMap Pin & Delivery Zone Updated",
        });
      } else {
        await api.post("/branches", branchForm);
        addToast({ type: "success", title: "New Branch Created on OpenStreetMap" });
      }
      setBranchModal(false);
      setEditingBranchId(null);
      queryClient.invalidateQueries({ queryKey: ["org-current"] });
      queryClient.invalidateQueries({ queryKey: ["storefront-directory"] });
    } catch (err) {
      addToast({
        type: "error",
        title: "Branch Limit / Error",
        message: err instanceof Error ? err.message : "Failed",
      });
    }
  }

  async function inviteStaff(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.post("/organizations/members", inviteForm);
      setInviteModal(false);
      queryClient.invalidateQueries({ queryKey: ["org-members"] });
      addToast({ type: "success", title: "Staff Member Added with RBAC Role" });
    } catch (err) {
      addToast({
        type: "error",
        title: "Error",
        message: err instanceof Error ? err.message : "Could not add member",
      });
    }
  }

  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.post("/auth/change-password", pwForm);
      setPwForm({ currentPassword: "", newPassword: "" });
      addToast({ type: "success", title: "Password Updated" });
    } catch (err) {
      addToast({
        type: "error",
        title: "Password Change Failed",
        message: err instanceof Error ? err.message : "Check current password",
      });
    }
  }

  async function switchPlan(tier: SubscriptionTier) {
    await api.post("/subscriptions/upgrade", { tier });
    queryClient.invalidateQueries({ queryKey: ["org-current"] });
    addToast({ type: "success", title: `Switched to ${tier} Plan` });
  }

  return (
    <div>
      <PageHeader
        title="Organization, RBAC & SaaS Settings (सेटिङ तथा प्रशासन)"
        subtitle="Manage PAN/VAT details, multi-branch setup, staff RBAC roles, active devices & subscription tier"
      />

      <div className="mb-4 flex flex-wrap gap-1.5 border-b border-slate-200 pb-2">
        {(["ORG", "BRANCHES", "TEAM", "EMAIL", "SECURITY", "PLAN"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
              tab === t ? "bg-brand-600 text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            {t === "ORG" && "Business & IRD Tax Profile"}
            {t === "BRANCHES" && `Branches (${org.branches.length})`}
            {t === "TEAM" && `Staff & RBAC (${members?.length ?? 0})`}
            {t === "EMAIL" && "Email & Gmail OTP"}
            {t === "SECURITY" && "Security & Sessions"}
            {t === "PLAN" && `SaaS Plan (${activeTier})`}
          </button>
        ))}
      </div>

      {tab === "ORG" && (
        <form onSubmit={saveOrgProfile} className="max-w-2xl rounded-lg border border-slate-200 bg-white p-5 space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Registered Business Name</label>
              <input
                type="text"
                value={orgForm.name}
                onChange={(e) => setOrgForm({ ...orgForm, name: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Active Nepal Fiscal Year (BS)</label>
              <input
                type="text"
                disabled
                value={`FY ${org.settings?.fiscalYearBs ?? "2083/84"} (Shrawan–Ashadh)`}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-500"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">9-Digit IRD PAN / VAT Number</label>
              <input
                type="text"
                value={orgForm.panNumber}
                onChange={(e) => setOrgForm({ ...orgForm, panNumber: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Business Address</label>
              <input
                type="text"
                value={orgForm.address}
                onChange={(e) => setOrgForm({ ...orgForm, address: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Invoice Footer Print Note</label>
            <input
              type="text"
              value={orgForm.receiptFooterMessage}
              onChange={(e) => setOrgForm({ ...orgForm, receiptFooterMessage: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
          </div>
          <button type="submit" className="rounded-lg bg-brand-600 px-4 py-2 font-semibold text-white">
            Save Business Profile
          </button>
        </form>
      )}

      {tab === "BRANCHES" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-500">
              Pin each branch on OpenStreetMap so customers can locate your shop, check delivery coverage & order online.
            </p>
            <button
              onClick={() => {
                setEditingBranchId(null);
                setBranchForm({
                  code: "",
                  name: "",
                  city: org.city ?? "Bhadrapur",
                  address: "",
                  phone: org.phone ?? "",
                  latitude: 26.5444,
                  longitude: 88.0944,
                  deliveryRadiusKm: 10,
                  deliveryAvailable: true,
                  pickupAvailable: true,
                });
                setBranchModal(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" /> Add Branch / Godown on Map
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {org.branches.map((b) => (
              <div key={b.id} className="rounded-lg border border-slate-200 bg-white p-4 flex flex-col justify-between gap-3">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-brand-700">{b.code}</span>
                    {typeof b.latitude === "number" && typeof b.longitude === "number" ? (
                      <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 border border-emerald-200">
                        <MapPin className="h-2.5 w-2.5" /> OSM Pinned
                      </span>
                    ) : (
                      <span className="rounded bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                        No GPS Pin
                      </span>
                    )}
                  </div>
                  <h3 className="text-sm font-semibold text-slate-900 mt-1">{b.name}</h3>
                  <p className="text-xs text-slate-500">
                    {b.address ? `${b.address}, ` : ""}
                    {b.city ?? "Nepal"}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5 text-[10px]">
                    {(b.deliveryAvailable ?? true) && (
                      <span className="inline-flex items-center gap-1 rounded bg-sky-50 px-2 py-0.5 font-semibold text-sky-800">
                        <Truck className="h-2.5 w-2.5" /> Delivery ({b.deliveryRadiusKm ?? 10} km)
                      </span>
                    )}
                    {(b.pickupAvailable ?? true) && (
                      <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 font-semibold text-slate-700">
                        <Store className="h-2.5 w-2.5" /> Pickup Counter
                      </span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingBranchId(b.id);
                    setBranchForm({
                      code: b.code,
                      name: b.name,
                      city: b.city ?? "",
                      address: b.address ?? "",
                      phone: b.phone ?? "",
                      latitude: typeof b.latitude === "number" ? b.latitude : 26.5444,
                      longitude: typeof b.longitude === "number" ? b.longitude : 88.0944,
                      deliveryRadiusKm: b.deliveryRadiusKm ?? 10,
                      deliveryAvailable: b.deliveryAvailable ?? true,
                      pickupAvailable: b.pickupAvailable ?? true,
                    });
                    setBranchModal(true);
                  }}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 text-xs font-semibold text-slate-700 hover:border-brand-400 hover:bg-brand-50/40"
                >
                  Edit OpenStreetMap Pin & Delivery Zone
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "TEAM" && (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button
              onClick={() => setInviteModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" /> Add Staff Member
            </button>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5">Name</th>
                  <th className="px-4 py-2.5">Email / Phone</th>
                  <th className="px-4 py-2.5">RBAC Role</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(members ?? []).map((m) => (
                  <tr key={m.id}>
                    <td className="px-4 py-2.5 font-semibold text-slate-900">{m.user.fullName}</td>
                    <td className="px-4 py-2.5 text-slate-600">
                      {m.user.email} • {m.user.phone}
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={m.role} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "SECURITY" && (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <form onSubmit={changePassword} className="rounded-lg border border-slate-200 bg-white p-5 space-y-3 text-xs">
            <h3 className="text-sm font-semibold text-slate-900">Change Account Password</h3>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Current Password</label>
              <input
                type="password"
                required
                value={pwForm.currentPassword}
                onChange={(e) => setPwForm({ ...pwForm, currentPassword: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">New Password (min 8 chars)</label>
              <input
                type="password"
                required
                minLength={8}
                value={pwForm.newPassword}
                onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <button type="submit" className="rounded-lg bg-brand-600 px-4 py-1.5 font-semibold text-white">
              Update Password
            </button>
          </form>

          <div className="rounded-lg border border-slate-200 bg-white p-5 text-xs">
            <h3 className="text-sm font-semibold text-slate-900 mb-3">Active Logged-In Devices</h3>
            <div className="space-y-2">
              {(sessions ?? []).map((s) => (
                <div key={s.id} className="flex items-center justify-between rounded border border-slate-200 p-2.5">
                  <div>
                    <p className="font-medium text-slate-800">{s.deviceName ?? "Browser Session"}</p>
                    <p className="text-[11px] text-slate-400">
                      IP: {s.ipAddress ?? "local"} • {date(s.createdAt, true)}
                    </p>
                  </div>
                  <button
                    onClick={async () => {
                      await api.delete(`/auth/sessions/${s.id}`);
                      queryClient.invalidateQueries({ queryKey: ["auth-sessions"] });
                    }}
                    className="text-red-600 hover:underline"
                  >
                    Revoke
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === "PLAN" && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {Object.values(DEFAULT_SAAS_PLANS).map((plan) => {
            const active = activeTier === plan.tier;
            return (
              <div
                key={plan.tier}
                className={`rounded-lg border p-5 flex flex-col justify-between ${
                  active ? "border-brand-600 bg-brand-50/40" : "border-slate-200 bg-white"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-bold text-slate-900">{plan.nameEn}</h3>
                    {active && <StatusBadge status="ACTIVE" />}
                  </div>
                  <p className="mt-2 text-xl font-bold tabular-nums text-slate-900">
                    {money(plan.monthlyPricePaisa)} <span className="text-xs font-normal text-slate-500">/ month</span>
                  </p>
                  <ul className="mt-3 space-y-1.5 text-xs text-slate-600">
                    <li>• Up to {plan.maxBranches} Branches</li>
                    <li>• Up to {plan.maxUsers} Staff Members</li>
                    <li>• Up to {plan.maxProducts.toLocaleString()} SKUs</li>
                    <li>• Accounting & Offline Sync Included</li>
                  </ul>
                </div>
                <button
                  disabled={active}
                  onClick={() => switchPlan(plan.tier)}
                  className="mt-5 w-full rounded-lg bg-brand-600 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:bg-slate-200 disabled:text-slate-500"
                >
                  {active ? "Current Plan" : `Switch to ${plan.nameEn}`}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {tab === "EMAIL" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 text-xs">
          <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Mail className="h-4 w-4 text-brand-600" />
                  Live Gmail App Password OTP Delivery (`smtp.gmail.com:465`)
                </h3>
                <p className="mt-1 text-slate-500">
                  Connect your Gmail + 16-character Google App Password so Registration OTPs, Password Reset codes, Pickup Handover codes, and Customer Storefront sign-ins arrive directly in real Gmail inboxes.
                </p>
              </div>
              {emailConfig && (
                <StatusBadge
                  status={
                    emailConfig.deliveryMode === "email"
                      ? "LIVE_GMAIL_SMTP"
                      : "DEV_WEBMAIL_FALLBACK"
                  }
                />
              )}
            </div>

            {emailConfig && (
              <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div>
                  <span className="block text-[11px] text-slate-500">Active Provider</span>
                  <span className="font-semibold text-slate-900">{emailConfig.provider}</span>
                </div>
                <div>
                  <span className="block text-[11px] text-slate-500">Sender Account</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {emailConfig.senderEmailMasked ?? "Dev Ethereal Relay"}
                  </span>
                </div>
                <div>
                  <span className="block text-[11px] text-slate-500">Daily Quota (UTC)</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {emailConfig.quota.sentCount} / {emailConfig.quota.limit}
                  </span>
                </div>
              </div>
            )}

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setSavingEmail(true);
                try {
                  const res = await api.put<{ message: string }>("/integrations/email-config", gmailForm);
                  setGmailForm({ ...gmailForm, gmailAppPassword: "" });
                  setLastTestMailPreviewUrl(null);
                  await refetchEmailConfig();
                  addToast({
                    type: "success",
                    title: "Live Gmail SMTP Activated!",
                    message: res.message,
                  });
                } catch (err) {
                  addToast({
                    type: "error",
                    title: "Gmail SMTP Verification Failed",
                    message: err instanceof Error ? err.message : "Could not verify App Password",
                  });
                } finally {
                  setSavingEmail(false);
                }
              }}
              className="space-y-3 border-t border-slate-200 pt-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Sender Gmail Address *
                  </label>
                  <input
                    type="email"
                    required
                    value={gmailForm.gmailUser}
                    onChange={(e) => setGmailForm({ ...gmailForm, gmailUser: e.target.value })}
                    placeholder="yourstore@gmail.com"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    16-Character Google App Password *
                  </label>
                  <input
                    type="password"
                    required
                    value={gmailForm.gmailAppPassword}
                    onChange={(e) => setGmailForm({ ...gmailForm, gmailAppPassword: e.target.value })}
                    placeholder="abcd efgh ijkl mnop"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Sender Display Name</label>
                <input
                  type="text"
                  value={gmailForm.mailFromName}
                  onChange={(e) => setGmailForm({ ...gmailForm, mailFromName: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
              <button
                type="submit"
                disabled={savingEmail}
                className="rounded-lg bg-brand-600 px-4 py-2 font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {savingEmail
                  ? "Verifying TLS Handshake with smtp.gmail.com:465..."
                  : "Verify & Activate Live Gmail OTP Delivery"}
              </button>
            </form>
          </div>

          <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Send Live Test OTP Email</h3>
            <p className="text-slate-500">
              Dispatch a bilingual (English + नेपाली) 6-digit OTP email right now to verify end-to-end inbox delivery.
            </p>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Recipient Email Address</label>
              <input
                type="email"
                value={testRecipient}
                onChange={(e) => setTestRecipient(e.target.value)}
                placeholder="bishwadipadhikari2@gmail.com"
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <button
              type="button"
              disabled={sendingTestEmail}
              onClick={async () => {
                setSendingTestEmail(true);
                setLastTestMailPreviewUrl(null);
                try {
                  const res = await api.post<{
                    message: string;
                    devMailPreviewUrl?: string;
                  }>("/integrations/email-config/test", {
                    targetEmail: testRecipient.trim() || undefined,
                  });
                  if (res.devMailPreviewUrl) {
                    setLastTestMailPreviewUrl(res.devMailPreviewUrl);
                  }
                  await refetchEmailConfig();
                  addToast({ type: "success", title: "Test OTP Dispatched", message: res.message });
                } catch (err) {
                  addToast({
                    type: "error",
                    title: "Test Email Failed",
                    message: err instanceof Error ? err.message : "Failed",
                  });
                } finally {
                  setSendingTestEmail(false);
                }
              }}
              className="w-full rounded-lg bg-emerald-600 py-2 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {sendingTestEmail ? "Dispatching Test OTP..." : "Send Test Verification Email"}
            </button>

            {lastTestMailPreviewUrl && (
              <a
                href={lastTestMailPreviewUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 font-semibold text-emerald-900 hover:bg-emerald-100"
              >
                <span>Open Captured Verification Email (Webmail Preview)</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-[11px] text-slate-600 space-y-1">
              <p className="font-semibold text-slate-800">How to get a 16-char Google App Password:</p>
              <p>1. Open myaccount.google.com → Security → Turn ON 2-Step Verification.</p>
              <p>2. Search "App Passwords" → Create one named "VyaparOS Nepal".</p>
              <p>3. Paste the 16-character code above and click Verify & Activate.</p>
            </div>
          </div>
        </div>
      )}

      <Modal
        open={branchModal}
        onClose={() => {
          setBranchModal(false);
          setEditingBranchId(null);
        }}
        title={editingBranchId ? "Edit Branch OpenStreetMap Pin & Delivery Zone" : "Create New Branch on OpenStreetMap"}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={createBranch} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Branch Code *</label>
              <input
                type="text"
                required
                disabled={Boolean(editingBranchId)}
                placeholder="BR-BTM"
                value={branchForm.code}
                onChange={(e) => setBranchForm({ ...branchForm, code: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">City *</label>
              <input
                type="text"
                required
                placeholder="Birtamode"
                value={branchForm.city}
                onChange={(e) => setBranchForm({ ...branchForm, city: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Branch Name *</label>
              <input
                type="text"
                required
                placeholder="Birtamode Highway Outlet"
                value={branchForm.name}
                onChange={(e) => setBranchForm({ ...branchForm, name: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Street / Tole Address</label>
              <input
                type="text"
                placeholder="Mukti Chowk, Ward-4"
                value={branchForm.address}
                onChange={(e) => setBranchForm({ ...branchForm, address: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
          </div>

          <OpenStreetMapBranchPinEditor
            branchName={branchForm.name}
            latitude={branchForm.latitude}
            longitude={branchForm.longitude}
            deliveryRadiusKm={branchForm.deliveryRadiusKm}
            onChangeCoords={({ lat, lng }) =>
              setBranchForm((prev) => ({ ...prev, latitude: lat, longitude: lng }))
            }
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 items-center pt-1">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Delivery Radius (km)</label>
              <input
                type="number"
                min={1}
                max={100}
                value={branchForm.deliveryRadiusKm}
                onChange={(e) =>
                  setBranchForm({
                    ...branchForm,
                    deliveryRadiusKm: Math.max(1, Number(e.target.value) || 10),
                  })
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 tabular-nums"
              />
            </div>
            <label className="flex items-center gap-2 font-medium text-slate-700 pt-4">
              <input
                type="checkbox"
                checked={branchForm.deliveryAvailable}
                onChange={(e) => setBranchForm({ ...branchForm, deliveryAvailable: e.target.checked })}
              />
              Enable Home Delivery
            </label>
            <label className="flex items-center gap-2 font-medium text-slate-700 pt-4">
              <input
                type="checkbox"
                checked={branchForm.pickupAvailable}
                onChange={(e) => setBranchForm({ ...branchForm, pickupAvailable: e.target.checked })}
              />
              Enable Counter Pickup
            </label>
          </div>

          <div className="flex justify-end pt-2">
            <button type="submit" className="rounded-lg bg-brand-600 px-4 py-1.5 font-semibold text-white">
              {editingBranchId ? "Save Map Pin & Settings" : "Create Branch"}
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={inviteModal} onClose={() => setInviteModal(false)} title="Add Staff Member & Assign RBAC Role">
        <form onSubmit={inviteStaff} className="space-y-3 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Full Name *</label>
            <input
              type="text"
              required
              value={inviteForm.fullName}
              onChange={(e) => setInviteForm({ ...inviteForm, fullName: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Email *</label>
              <input
                type="email"
                required
                value={inviteForm.email}
                onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Phone *</label>
              <input
                type="text"
                required
                value={inviteForm.phone}
                onChange={(e) => setInviteForm({ ...inviteForm, phone: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Role *</label>
            <select
              value={inviteForm.role}
              onChange={(e) => setInviteForm({ ...inviteForm, role: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 bg-white"
            >
              {USER_ROLES.filter((r) => r !== "SUPER_ADMIN").map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end">
            <button type="submit" className="rounded-lg bg-brand-600 px-4 py-1.5 font-semibold text-white">
              Add Staff
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function SuperAdminPage() {
  const queryClient = useQueryClient();
  const addToast = useAppStore((s) => s.addToast);
  const { money, date } = useFormatters();

  const { data: overview, isLoading, error } = useQuery({
    queryKey: ["super-admin-overview"],
    queryFn: () =>
      api.get<{
        metrics: {
          organizationsCount: number;
          usersCount: number;
          totalPlatformInvoices: number;
          annualRecurringRevenuePaisa: number;
          systemStatus: string;
        };
        recentAudits: Array<{
          id: string;
          action: string;
          entityType: string;
          createdAt: string;
          user?: { fullName: string } | null;
          organization?: { name: string } | null;
        }>;
      }>("/admin/overview"),
  });

  const { data: tenants } = useQuery({
    queryKey: ["super-admin-orgs"],
    queryFn: () =>
      api.get<
        Array<{
          id: string;
          name: string;
          slug: string;
          businessType: string;
          isSuspended: boolean;
          city?: string | null;
          subscriptions: Array<{ tier: SubscriptionTier }>;
          _count: { branches: number; memberships: number; products: number; invoices: number };
        }>
      >("/admin/organizations"),
  });

  if (isLoading) return <LoadingState message="Loading Platform Super Admin Portal..." />;
  if (error || !overview) {
    return (
      <div className="rounded-lg border border-red-200 bg-red-50 p-6 text-xs text-red-800">
        <ShieldAlert className="h-5 w-5 mb-2 text-red-600" />
        Super Admin privilege required (`superadmin@vyaparos.com.np`).
      </div>
    );
  }

  async function toggleStatus(orgId: string, currentlySuspended: boolean) {
    await api.patch(`/admin/organizations/${orgId}/status`, { isSuspended: !currentlySuspended });
    queryClient.invalidateQueries({ queryKey: ["super-admin-orgs"] });
    queryClient.invalidateQueries({ queryKey: ["super-admin-overview"] });
    addToast({ type: "success", title: !currentlySuspended ? "Tenant Suspended" : "Tenant Reactivated" });
  }

  async function changeTenantPlan(orgId: string, tier: SubscriptionTier) {
    await api.patch(`/admin/organizations/${orgId}/plan`, { tier });
    queryClient.invalidateQueries({ queryKey: ["super-admin-orgs"] });
    queryClient.invalidateQueries({ queryKey: ["super-admin-overview"] });
    addToast({ type: "success", title: `Tenant Plan Updated to ${tier}` });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="VyaparOS Platform Governance & Tenant Operations"
        subtitle="Multi-tenant SaaS monitoring, plan overrides, tenant suspension & platform-wide audit trail"
      />

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <KpiCard
          label="Registered Nepali Businesses"
          value={String(overview.metrics.organizationsCount)}
          tone="brand"
        />
        <KpiCard
          label="Platform ARR"
          value={money(overview.metrics.annualRecurringRevenuePaisa)}
          tone="positive"
        />
        <KpiCard label="Platform Users" value={String(overview.metrics.usersCount)} />
        <KpiCard label="Total Invoices Processed" value={String(overview.metrics.totalPlatformInvoices)} />
      </div>

      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-4 py-3 text-sm font-semibold">
          Multi-Tenant Organizations Directory
        </div>
        <table className="w-full text-left text-xs tabular-nums">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr>
              <th className="px-4 py-2.5">Tenant Name</th>
              <th className="px-4 py-2.5">Type & City</th>
              <th className="px-4 py-2.5 text-center">Branches / Users / Invoices</th>
              <th className="px-4 py-2.5">SaaS Plan</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5 text-right">Governance</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(tenants ?? []).map((t) => {
              const tier = t.subscriptions?.[0]?.tier ?? "FREE";
              return (
                <tr key={t.id}>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900">{t.name}</div>
                    <div className="font-mono text-[11px] text-slate-400">{t.slug}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {t.businessType} • {t.city ?? "Nepal"}
                  </td>
                  <td className="px-4 py-3 text-center">
                    {t._count.branches} / {t._count.memberships} / {t._count.invoices}
                  </td>
                  <td className="px-4 py-3">
                    <select
                      value={tier}
                      onChange={(e) => changeTenantPlan(t.id, e.target.value as SubscriptionTier)}
                      className="rounded border border-slate-300 px-2 py-1 text-xs bg-white"
                    >
                      <option value="FREE">FREE</option>
                      <option value="STARTER">STARTER</option>
                      <option value="GROWTH">GROWTH</option>
                      <option value="PROFESSIONAL">PROFESSIONAL</option>
                      <option value="ENTERPRISE">ENTERPRISE</option>
                    </select>
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={t.isSuspended ? "SUSPENDED" : "ACTIVE"} />
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={() => toggleStatus(t.id, t.isSuspended)}
                      className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      {t.isSuspended ? "Activate" : "Suspend"}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-4 py-3 text-sm font-semibold">
          Platform Immutable Audit Log (Latest 40 Events)
        </div>
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr>
              <th className="px-4 py-2">Timestamp</th>
              <th className="px-4 py-2">Tenant</th>
              <th className="px-4 py-2">Actor</th>
              <th className="px-4 py-2">Action</th>
              <th className="px-4 py-2">Entity</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {overview.recentAudits.map((a) => (
              <tr key={a.id}>
                <td className="px-4 py-2 text-slate-500">{date(a.createdAt, true)}</td>
                <td className="px-4 py-2 font-medium">{a.organization?.name ?? "Platform"}</td>
                <td className="px-4 py-2 text-slate-600">{a.user?.fullName ?? "System"}</td>
                <td className="px-4 py-2 font-mono font-semibold text-brand-700">{a.action}</td>
                <td className="px-4 py-2 text-slate-600">{a.entityType}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
