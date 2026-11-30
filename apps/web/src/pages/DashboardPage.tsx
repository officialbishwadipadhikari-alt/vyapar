import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { getCustomerWebsiteUrl } from "../config/portals";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertTriangle,
  ArrowUpRight,
  Banknote,
  Building2,
  Clock,
  CreditCard,
  Package,
  Printer,
  ShoppingBag,
  ShoppingCart,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { formatQtyMilli } from "@vyaparos/shared";
import { api } from "../services/api";
import { useFormatters } from "../lib/exportUtils";
import { useAppStore } from "../stores/appStore";
import { ErrorBanner, KpiCard, LoadingState, PageHeader, StatusBadge } from "../components/CommonUI";
import { InvoicePrintModal, type PrintableInvoiceData } from "../components/InvoicePrintModal";

interface DashboardOverviewResponse {
  period: { range: string; start: string; end: string };
  kpis: {
    totalSalesPaisa: number;
    totalPurchasesPaisa: number;
    grossProfitPaisa: number;
    netProfitPaisa: number;
    totalExpensesPaisa: number;
    cashInHandPaisa: number;
    bankBalancePaisa: number;
    digitalWalletBalancePaisa: number;
    customerReceivablePaisa: number;
    supplierPayablePaisa: number;
    inventoryValuationPaisa: number;
    invoicesCount: number;
    lowStockCount: number;
    expiringBatchesCount: number;
    pendingOrdersCount: number;
    unpaidChequesCount: number;
  };
  lowStockProducts: Array<{
    productId: string;
    name: string;
    sku: string;
    branchName: string;
    qtyMilli: number;
    minStockMilli: number;
  }>;
  expiringBatches: Array<{
    id: string;
    productName: string;
    batchNumber: string;
    qtyMilli: number;
    expiryDate: string;
  }>;
  unpaidCheques: Array<{
    id: string;
    chequeNumber: string;
    bankName: string;
    partyName: string;
    amountPaisa: number;
    status: string;
    dueDate: string;
  }>;
  recentInvoices: Array<{
    id: string;
    invoiceNumber: string;
    customerName: string;
    branchName: string;
    grandTotalPaisa: number;
    paidAmountPaisa: number;
    dueAmountPaisa: number;
    status: string;
    createdAt: string;
  }>;
  salesTrend: Array<{ date: string; salesPaisa: number; purchasesPaisa: number }>;
  topProducts: Array<{ productId: string; name: string; qtyMilli: number; revenuePaisa: number }>;
  categoryPerformance: Array<{ category: string; revenuePaisa: number }>;
  branchComparison: Array<{
    branchId: string;
    branchName: string;
    city: string;
    invoiceCount: number;
    revenuePaisa: number;
  }>;
}

const DATE_RANGES = [
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "7d", label: "Last 7 Days" },
  { id: "30d", label: "Last 30 Days" },
  { id: "this_month", label: "This Month" },
  { id: "custom", label: "Custom" },
];

export function DashboardPage() {
  const [range, setRange] = useState("30d");
  const [scope, setScope] = useState<"all" | "branch">("all");
  const [customFrom, setCustomFrom] = useState("2026-11-01");
  const [customTo, setCustomTo] = useState("2026-11-29");
  const [selectedInvoice, setSelectedInvoice] = useState<PrintableInvoiceData | null>(null);
  const [loadingStarterPack, setLoadingStarterPack] = useState(false);

  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { money, date, locale } = useFormatters();
  const activeOrgId = useAppStore((s) => s.activeOrganizationId);
  const activeBranchId = useAppStore((s) => s.activeBranchId);
  const organizations = useAppStore((s) => s.organizations);
  const activeOrg = organizations.find((o) => o.id === activeOrgId) ?? organizations[0];
  const addToast = useAppStore((s) => s.addToast);

  const queryUrl = `/dashboard/overview?range=${range}&scope=${scope}${
    range === "custom" ? `&from=${customFrom}&to=${customTo}` : ""
  }`;

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["dashboard", activeOrgId, activeBranchId, range, scope, customFrom, customTo],
    queryFn: () => api.get<DashboardOverviewResponse>(queryUrl),
  });

  async function openInvoicePreview(id: string) {
    const full = await api.get<PrintableInvoiceData>(`/invoices/${id}`);
    setSelectedInvoice(full);
  }

  return (
    <div>
      <PageHeader
        title={locale === "ne" ? "व्यवसाय ड्यासबोर्ड र सिंहावलोकन" : "Business Overview & Intelligence"}
        subtitle={
          locale === "ne"
            ? "बिक्री, नाफा, गल्ला नगद, डिजिटल खाता र गोदामको प्रत्यक्ष विवरण"
            : "Real-time database metrics across sales, accounting, inventory, Khata & branches"
        }
        actions={
          <>
            <select
              value={scope}
              onChange={(e) => setScope(e.target.value as "all" | "branch")}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
            >
              <option value="all">All Organization Branches</option>
              <option value="branch">Selected Branch Only</option>
            </select>

            <div className="inline-flex flex-wrap rounded-lg border border-slate-200 bg-white p-0.5">
              {DATE_RANGES.map((r) => (
                <button
                  key={r.id}
                  onClick={() => setRange(r.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                    range === r.id ? "bg-brand-600 text-white" : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>

            <button
              onClick={() => navigate("/pos")}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
            >
              <ShoppingCart className="h-3.5 w-3.5" />
              <span>Open POS Counter</span>
            </button>
          </>
        }
      />

      {range === "custom" && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white p-3 text-xs">
          <span className="font-medium text-slate-600">Custom Gregorian Range:</span>
          <input
            type="date"
            value={customFrom}
            onChange={(e) => setCustomFrom(e.target.value)}
            className="rounded border border-slate-300 px-2 py-1"
          />
          <span>to</span>
          <input
            type="date"
            value={customTo}
            onChange={(e) => setCustomTo(e.target.value)}
            className="rounded border border-slate-300 px-2 py-1"
          />
        </div>
      )}

      {isLoading && <LoadingState message="Calculating live business metrics & ledgers..." />}
      {error && (
        <ErrorBanner
          message={error instanceof Error ? error.message : "Failed to load dashboard"}
          onRetry={() => refetch()}
        />
      )}

      {data && (
        <div className="space-y-6">
          {/* New Pasal Quick-Launch Checklist (shown automatically for newly registered workspaces) */}
          {(data.kpis.invoicesCount === 0 || data.kpis.inventoryValuationPaisa === 0) && (
            <div className="rounded-xl border border-brand-200 bg-gradient-to-r from-brand-50 via-white to-emerald-50 p-5 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <span className="inline-flex items-center rounded-full bg-brand-100 px-2.5 py-0.5 text-[11px] font-bold text-brand-800">
                    New Pasal Quick-Launch Guide • नयाँ पसल सुरुवात
                  </span>
                  <h2 className="mt-1.5 text-base font-bold text-slate-900">
                    Welcome to {activeOrg?.name ?? "VyaparOS Nepal"}! Launch your counter & online store in 4 steps:
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Your Nepal Double-Entry Chart of Accounts (FY 2083/84) and OpenStreetMap branch pin are already provisioned.
                  </p>
                </div>

                {activeOrg?.slug && (
                  <a
                    href={getCustomerWebsiteUrl(`/store/${activeOrg.slug}`)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <ShoppingBag className="h-3.5 w-3.5" />
                    <span>Open Customer Website Storefront</span>
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>

              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
                <div className="rounded-lg border border-slate-200 bg-white p-3.5 flex flex-col justify-between gap-2">
                  <div>
                    <p className="font-bold text-slate-900">1. Stock Your Catalog</p>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      Add your own items or load a 10-item Nepal Kirana Starter Pack (with barcodes & balanced opening ledger).
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <button
                      type="button"
                      disabled={loadingStarterPack}
                      onClick={async () => {
                        setLoadingStarterPack(true);
                        try {
                          const res = await api.post<{ insertedCount: number }>(
                            "/products/starter-pack",
                            {}
                          );
                          queryClient.invalidateQueries({ queryKey: ["dashboard"] });
                          queryClient.invalidateQueries({ queryKey: ["products"] });
                          addToast({
                            type: "success",
                            title: `Loaded ${res.insertedCount} Nepal Kirana Products!`,
                            message: "Balanced Opening Inventory journal posted automatically.",
                          });
                        } catch (err) {
                          addToast({
                            type: "error",
                            title: "Starter Pack Failed",
                            message: err instanceof Error ? err.message : "Could not load starter pack",
                          });
                        } finally {
                          setLoadingStarterPack(false);
                        }
                      }}
                      className="rounded-md bg-brand-600 px-2.5 py-1.5 font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
                    >
                      {loadingStarterPack ? "Loading..." : "⚡ Load 10 Kirana Items"}
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate("/inventory")}
                      className="rounded-md border border-slate-300 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                    >
                      + Custom Item
                    </button>
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 bg-white p-3.5 flex flex-col justify-between gap-2">
                  <div>
                    <p className="font-bold text-slate-900">2. Open Galla Cash Shift</p>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      Record opening counter float (गल्ला सुरुवात) so daily cash sales & expenses reconcile automatically.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate("/cash")}
                    className="w-fit rounded-md border border-slate-300 px-2.5 py-1.5 font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    Open Galla Drawer →
                  </button>
                </div>

                <div className="rounded-lg border border-slate-200 bg-white p-3.5 flex flex-col justify-between gap-2">
                  <div>
                    <p className="font-bold text-slate-900">3. Ring First POS Invoice</p>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      Bill via Cash, NepalQR, Khata Udharo, or Split Payment with printable 80mm / A4 VAT Rule 17 invoice.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate("/pos")}
                    className="w-fit rounded-md bg-slate-900 px-2.5 py-1.5 font-semibold text-white hover:bg-slate-800"
                  >
                    Launch POS Counter →
                  </button>
                </div>

                <div className="rounded-lg border border-slate-200 bg-white p-3.5 flex flex-col justify-between gap-2">
                  <div>
                    <p className="font-bold text-slate-900">4. Connect Live Gmail OTP</p>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      Paste your 16-char Google App Password in Settings so customer & staff OTPs land in real Gmail inboxes.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate("/settings")}
                    className="w-fit rounded-md border border-brand-300 bg-brand-50 px-2.5 py-1.5 font-semibold text-brand-800 hover:bg-brand-100"
                  >
                    Configure Gmail OTP →
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Primary Financial KPIs */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard
              label="Period Sales"
              value={money(data.kpis.totalSalesPaisa)}
              subtext={`${data.kpis.invoicesCount} tax invoices issued`}
              icon={<TrendingUp className="h-4 w-4" />}
              tone="brand"
              onClick={() => navigate("/sales")}
            />
            <KpiCard
              label="Gross / Net Profit"
              value={money(data.kpis.netProfitPaisa)}
              subtext={`Gross: ${money(data.kpis.grossProfitPaisa)} • Exp: ${money(data.kpis.totalExpensesPaisa)}`}
              icon={<ArrowUpRight className="h-4 w-4" />}
              tone={data.kpis.netProfitPaisa >= 0 ? "positive" : "danger"}
              onClick={() => navigate("/accounting")}
            />
            <KpiCard
              label="Cash in Galla + Bank"
              value={money(data.kpis.cashInHandPaisa + data.kpis.bankBalancePaisa)}
              subtext={`Galla: ${money(data.kpis.cashInHandPaisa)} • Wallet: ${money(data.kpis.digitalWalletBalancePaisa)}`}
              icon={<Wallet className="h-4 w-4" />}
              onClick={() => navigate("/cash")}
            />
            <KpiCard
              label="Inventory Valuation"
              value={money(data.kpis.inventoryValuationPaisa)}
              subtext={`Purchases in period: ${money(data.kpis.totalPurchasesPaisa)}`}
              icon={<Package className="h-4 w-4" />}
              onClick={() => navigate("/inventory")}
            />
          </div>

          {/* Secondary Operational & Credit Drill-down KPIs */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <KpiCard
              label="Khata Receivable"
              value={money(data.kpis.customerReceivablePaisa, true)}
              subtext="Customer due"
              icon={<Banknote className="h-4 w-4" />}
              onClick={() => navigate("/khata")}
            />
            <KpiCard
              label="Supplier Payable"
              value={money(data.kpis.supplierPayablePaisa, true)}
              subtext="Owed to suppliers"
              icon={<CreditCard className="h-4 w-4" />}
              onClick={() => navigate("/suppliers")}
            />
            <KpiCard
              label="Low Stock Items"
              value={data.kpis.lowStockCount}
              subtext="Need reorder"
              tone={data.kpis.lowStockCount > 0 ? "warning" : "default"}
              icon={<AlertTriangle className="h-4 w-4" />}
              onClick={() => navigate("/inventory")}
            />
            <KpiCard
              label="Expiring Batches"
              value={data.kpis.expiringBatchesCount}
              subtext="Within 45 days"
              tone={data.kpis.expiringBatchesCount > 0 ? "warning" : "default"}
              icon={<Clock className="h-4 w-4" />}
              onClick={() => navigate("/inventory")}
            />
            <KpiCard
              label="Pending Orders"
              value={data.kpis.pendingOrdersCount}
              subtext="Click & Collect"
              icon={<ShoppingBag className="h-4 w-4" />}
              onClick={() => navigate("/orders")}
            />
            <KpiCard
              label="Open / Due Cheques"
              value={data.kpis.unpaidChequesCount}
              subtext="In Cheque Vault"
              tone={data.kpis.unpaidChequesCount > 0 ? "danger" : "default"}
              icon={<Building2 className="h-4 w-4" />}
              onClick={() => navigate("/cheques")}
            />
          </div>

          {/* Charts Row */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">Sales vs Purchases Trend (NPR)</h2>
                <span className="text-xs text-slate-500">Actual posted invoices</span>
              </div>
              <div className="h-64">
                {data.salesTrend.length === 0 ? (
                  <div className="flex h-full items-center justify-center text-xs text-slate-400">
                    No transactions recorded in selected date window.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={data.salesTrend.map((d) => ({
                        date: d.date.slice(5),
                        Sales: Math.round(d.salesPaisa / 100),
                        Purchases: Math.round(d.purchasesPaisa / 100),
                      }))}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip formatter={(val: number) => `Rs. ${val.toLocaleString("en-IN")}`} />
                      <Bar dataKey="Sales" fill="#0f4c81" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="Purchases" fill="#94a3b8" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white p-4 flex flex-col justify-between">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 mb-3">Multi-Branch Performance</h2>
                <div className="space-y-3">
                  {data.branchComparison.map((b) => {
                    const maxRev = Math.max(1, ...data.branchComparison.map((x) => x.revenuePaisa));
                    const pct = Math.round((b.revenuePaisa / maxRev) * 100);
                    return (
                      <div key={b.branchId}>
                        <div className="flex justify-between text-xs mb-1">
                          <span className="font-medium text-slate-800">
                            {b.branchName} <span className="text-slate-400">({b.invoiceCount} bills)</span>
                          </span>
                          <span className="font-semibold tabular-nums">{money(b.revenuePaisa)}</span>
                        </div>
                        <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div className="h-full rounded-full bg-brand-600" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="mt-5 border-t border-slate-200 pt-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                  Best-Performing Categories
                </h3>
                <div className="space-y-1.5">
                  {data.categoryPerformance.slice(0, 4).map((c) => (
                    <div key={c.category} className="flex justify-between text-xs">
                      <span className="text-slate-700 truncate">{c.category}</span>
                      <span className="font-medium tabular-nums text-slate-900">{money(c.revenuePaisa)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Bottom Tables: Recent Transactions + Top Products & Operational Radar */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                <h2 className="text-sm font-semibold text-slate-900">Recent Tax Invoices</h2>
                <button
                  onClick={() => navigate("/sales")}
                  className="text-xs font-medium text-brand-600 hover:underline"
                >
                  View all invoices →
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Invoice</th>
                      <th className="px-4 py-2.5 font-medium">Customer</th>
                      <th className="px-4 py-2.5 font-medium">Date</th>
                      <th className="px-4 py-2.5 font-medium text-right">Total</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                      <th className="px-4 py-2.5 font-medium text-right">Print</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.recentInvoices.map((inv) => (
                      <tr key={inv.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">
                          {inv.invoiceNumber}
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="font-medium text-slate-800">{inv.customerName}</div>
                          <div className="text-[11px] text-slate-400">{inv.branchName}</div>
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">{date(inv.createdAt)}</td>
                        <td className="px-4 py-2.5 text-right font-semibold">{money(inv.grandTotalPaisa)}</td>
                        <td className="px-4 py-2.5">
                          <StatusBadge status={inv.status} />
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            onClick={() => openInvoicePreview(inv.id)}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                          >
                            <Printer className="h-3 w-3" /> View
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="lg:col-span-5 space-y-4">
              <div className="rounded-lg border border-slate-200 bg-white p-4">
                <h2 className="text-sm font-semibold text-slate-900 mb-2.5">Top-Selling Products</h2>
                <div className="space-y-2">
                  {data.topProducts.map((p) => (
                    <div key={p.productId} className="flex items-center justify-between text-xs">
                      <div className="min-w-0 pr-2">
                        <p className="truncate font-medium text-slate-800">{p.name}</p>
                        <p className="text-[11px] text-slate-400">Sold: {formatQtyMilli(p.qtyMilli, "units")}</p>
                      </div>
                      <span className="font-semibold tabular-nums text-slate-900">{money(p.revenuePaisa)}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-4">
                <h2 className="text-xs font-bold uppercase tracking-wider text-amber-900 mb-2">
                  Stock & Cheque Attention Radar
                </h2>
                <div className="space-y-2 text-xs">
                  {data.lowStockProducts.slice(0, 3).map((ls) => (
                    <div key={`${ls.productId}-${ls.branchName}`} className="flex justify-between text-slate-800">
                      <span className="truncate pr-2">
                        Low Stock: <strong>{ls.name}</strong> ({ls.branchName})
                      </span>
                      <span className="font-mono text-amber-800 shrink-0">
                        {formatQtyMilli(ls.qtyMilli)} left
                      </span>
                    </div>
                  ))}
                  {data.unpaidCheques.slice(0, 2).map((ch) => (
                    <div key={ch.id} className="flex justify-between text-slate-800">
                      <span className="truncate pr-2">
                        Cheque {ch.chequeNumber} ({ch.status}): {ch.partyName}
                      </span>
                      <span className="font-semibold text-red-700 shrink-0">{money(ch.amountPaisa)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <InvoicePrintModal
        invoice={selectedInvoice}
        open={Boolean(selectedInvoice)}
        onClose={() => setSelectedInvoice(null)}
      />
    </div>
  );
}
