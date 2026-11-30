import React, { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  ExternalLink,
  FileText,
  KeyRound,
  MapPin,
  Plus,
  Printer,
  Receipt,
  Scale,
  Search,
  Store,
  Truck,
} from "lucide-react";
import { calculateSackSplit } from "@vyaparos/accounting";
import { formatQtyMilli, rupeesToPaisa } from "@vyaparos/shared";
import { VALID_PICKUP_ORDER_TRANSITIONS, type PickupOrderStatus } from "@vyaparos/types";
import { api } from "../services/api";
import { useFormatters } from "../lib/exportUtils";
import { useAppStore } from "../stores/appStore";
import { EmptyState, KpiCard, LoadingState, Modal, PageHeader, StatusBadge } from "../components/CommonUI";
import { InvoicePrintModal, type PrintableInvoiceData } from "../components/InvoicePrintModal";
import { OpenStreetMapOrderRouteView } from "../components/OpenStreetMapShops";

export function WholesalePage() {
  const [sourceProductId, setSourceProductId] = useState("");
  const [targetProductId, setTargetProductId] = useState("");
  const [originalQty, setOriginalQty] = useState("1");
  const [originalWeightGrams, setOriginalWeightGrams] = useState("50000");
  const [originalCostRupees, setOriginalCostRupees] = useState("4150");
  const [targetWeightGrams, setTargetWeightGrams] = useState("5000");
  const [shrinkagePct, setShrinkagePct] = useState("1.0");
  const [packagingCostRupees, setPackagingCostRupees] = useState("15");
  const [targetMarginPct, setTargetMarginPct] = useState("15");
  const [committing, setCommitting] = useState(false);

  const queryClient = useQueryClient();
  const { money, date } = useFormatters();
  const activeOrgId = useAppStore((s) => s.activeOrganizationId);
  const addToast = useAppStore((s) => s.addToast);

  const { data: products } = useQuery({
    queryKey: ["products", activeOrgId],
    queryFn: () =>
      api.get<
        Array<{
          id: string;
          sku: string;
          name: string;
          weightGrams: number;
          purchasePricePaisa: number;
          branchQtyMilli: number;
          unit: { symbol: string };
        }>
      >("/products"),
  });

  const { data: wholesaleData, isLoading } = useQuery({
    queryKey: ["wholesale", activeOrgId],
    queryFn: () =>
      api.get<{
        orders: Array<{
          id: string;
          orderNumber: string;
          customerName: string;
          status: string;
          deliveryMode: string;
          totalAmountPaisa: number;
          createdAt: string;
        }>;
        splitHistory: Array<{
          id: string;
          sourceProductName: string;
          targetProductName: string;
          originalQty: number;
          numberOfPackages: number;
          shrinkageWeightGrams: number;
          remainingWeightGrams: number;
          effectiveUnitCostPaisa: number;
          suggestedSellingPricePaisa: number;
          createdAt: string;
        }>;
      }>("/wholesale/orders"),
  });

  useEffect(() => {
    if (products?.length && !sourceProductId) {
      const rice50 = products.find((p) => p.sku === "RICE-JM-50KG") ?? products[0]!;
      const rice5 = products.find((p) => p.sku === "RICE-JM-5KG") ?? products[1] ?? products[0]!;
      setSourceProductId(rice50.id);
      setTargetProductId(rice5.id);
    }
  }, [products, sourceProductId]);

  const preview = useMemo(() => {
    return calculateSackSplit({
      originalQty: Math.max(1, Number(originalQty || 1)),
      originalWeightPerUnitGrams: Math.max(100, Number(originalWeightGrams || 50000)),
      originalCostPerUnitPaisa: rupeesToPaisa(originalCostRupees || "0"),
      targetPackageWeightGrams: Math.max(50, Number(targetWeightGrams || 5000)),
      expectedShrinkageBps: Math.round(Number(shrinkagePct || 0) * 100),
      packagingCostPerPackPaisa: rupeesToPaisa(packagingCostRupees || "0"),
      targetMarginBps: Math.round(Number(targetMarginPct || 15) * 100),
    });
  }, [
    originalQty,
    originalWeightGrams,
    originalCostRupees,
    targetWeightGrams,
    shrinkagePct,
    packagingCostRupees,
    targetMarginPct,
  ]);

  async function handleCommitSplit() {
    if (!sourceProductId || !targetProductId || sourceProductId === targetProductId) {
      addToast({ type: "error", title: "Select Distinct Source & Target SKUs" });
      return;
    }
    setCommitting(true);
    try {
      await api.post("/wholesale/sack-split/commit", {
        sourceProductId,
        targetProductId,
        originalQty: Number(originalQty),
        originalWeightPerUnitGrams: Number(originalWeightGrams),
        originalCostPerUnitPaisa: rupeesToPaisa(originalCostRupees),
        targetPackageWeightGrams: Number(targetWeightGrams),
        expectedShrinkageBps: Math.round(Number(shrinkagePct) * 100),
        packagingCostPerPackPaisa: rupeesToPaisa(packagingCostRupees),
        targetMarginBps: Math.round(Number(targetMarginPct) * 100),
        updateTargetSellingPrice: true,
      });
      addToast({
        type: "success",
        title: "Bulk Sack Split Committed!",
        message: `Created ${preview.numberOfPackages} retail packs & adjusted branch stock atomically.`,
      });
      queryClient.invalidateQueries({ queryKey: ["wholesale"] });
      queryClient.invalidateQueries({ queryKey: ["products"] });
    } catch (err) {
      addToast({
        type: "error",
        title: "Sack Split Failed",
        message: err instanceof Error ? err.message : "Could not commit sack split",
      });
    } finally {
      setCommitting(false);
    }
  }

  async function updateOrderStatus(id: string, status: string) {
    await api.patch(`/wholesale/orders/${id}/status`, { status });
    queryClient.invalidateQueries({ queryKey: ["wholesale"] });
    addToast({ type: "success", title: `Wholesale Order ${status}` });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Wholesale B2B & Bulk Sack Splitter (थोक व्यापार तथा बोरा फोर्ने)"
        subtitle="Break 50 kg bulk sacks into retail pouches with exact shrinkage, packaging cost & margin calculation"
      />

      {/* Bulk Sack Splitter Utility */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white p-5 space-y-3 text-xs">
          <div className="flex items-center gap-2 border-b border-slate-200 pb-2.5">
            <Scale className="h-4 w-4 text-brand-600" />
            <h2 className="text-sm font-bold text-slate-900">Bulk Sack Splitter Calculator & Stock Converter</h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Source Bulk Sack SKU</label>
              <select
                value={sourceProductId}
                onChange={(e) => setSourceProductId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-2 bg-white"
              >
                {(products ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({formatQtyMilli(p.branchQtyMilli, p.unit.symbol)} avail)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Target Retail Packet SKU</label>
              <select
                value={targetProductId}
                onChange={(e) => setTargetProductId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-2 bg-white"
              >
                {(products ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Number of Sacks</label>
              <input
                type="number"
                min="1"
                value={originalQty}
                onChange={(e) => setOriginalQty(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Sack Weight (grams)</label>
              <input
                type="number"
                value={originalWeightGrams}
                onChange={(e) => setOriginalWeightGrams(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Cost per Sack (NPR)</label>
              <input
                type="number"
                value={originalCostRupees}
                onChange={(e) => setOriginalCostRupees(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
              />
            </div>
          </div>

          <div className="grid grid-cols-4 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Target Pack (g)</label>
              <input
                type="number"
                value={targetWeightGrams}
                onChange={(e) => setTargetWeightGrams(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Shrinkage (%)</label>
              <input
                type="number"
                step="0.1"
                value={shrinkagePct}
                onChange={(e) => setShrinkagePct(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Pouch Cost (Rs)</label>
              <input
                type="number"
                value={packagingCostRupees}
                onChange={(e) => setPackagingCostRupees(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Target Margin %</label>
              <input
                type="number"
                value={targetMarginPct}
                onChange={(e) => setTargetMarginPct(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              />
            </div>
          </div>
        </div>

        {/* Live Preview & Commit Card */}
        <div className="lg:col-span-5 rounded-lg border border-brand-200 bg-brand-50/40 p-5 flex flex-col justify-between text-xs tabular-nums">
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-slate-900">Pre-Commit Yield & Cost Preview</h3>
            <div className="flex justify-between pt-1">
              <span className="text-slate-600">Original Total Weight:</span>
              <span className="font-semibold">{(preview.totalOriginalWeightGrams / 1000).toFixed(2)} kg</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Shrinkage / Cleaning Loss:</span>
              <span className="text-amber-800 font-medium">{preview.shrinkageWeightGrams} g</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Full Retail Packages Yielded:</span>
              <span className="text-base font-bold text-brand-700">{preview.numberOfPackages} packets</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Unallocated Loose Remainder:</span>
              <span>{(preview.remainingWeightGrams / 1000).toFixed(2)} kg</span>
            </div>
            <div className="flex justify-between border-t border-slate-200 pt-2">
              <span className="text-slate-600">Effective Unit Cost (incl. pouch):</span>
              <span className="font-semibold">{money(preview.effectiveUnitCostPaisa)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Suggested Retail Selling Price:</span>
              <span className="font-bold text-emerald-700 text-sm">
                {money(preview.suggestedSellingPricePaisa)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Projected Gross Profit ({(preview.grossMarginBps / 100).toFixed(1)}%):</span>
              <span className="font-semibold text-emerald-700">
                {money(preview.projectedGrossProfitPaisa)}
              </span>
            </div>
          </div>

          <button
            onClick={handleCommitSplit}
            disabled={committing || preview.numberOfPackages <= 0}
            className="mt-4 w-full rounded-lg bg-brand-600 py-2.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
          >
            {committing
              ? "Updating Inventory..."
              : `Commit Split: Deduct ${originalQty} Bulk & Add ${preview.numberOfPackages} Retail Packs`}
          </button>
        </div>
      </div>

      {/* Wholesale Orders Table */}
      {isLoading ? (
        <LoadingState />
      ) : (
        wholesaleData && (
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-4 py-3 text-sm font-semibold">
              B2B Wholesale Orders & Approvals
            </div>
            <table className="w-full text-left text-xs tabular-nums">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5">Order #</th>
                  <th className="px-4 py-2.5">Wholesale Buyer</th>
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5 text-right">Total</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Workflow</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {wholesaleData.orders.map((o) => (
                  <tr key={o.id}>
                    <td className="px-4 py-2.5 font-mono font-semibold">{o.orderNumber}</td>
                    <td className="px-4 py-2.5 font-medium">{o.customerName}</td>
                    <td className="px-4 py-2.5 text-slate-600">{date(o.createdAt)}</td>
                    <td className="px-4 py-2.5 text-right font-bold">{money(o.totalAmountPaisa)}</td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={o.status} />
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {o.status === "PENDING_APPROVAL" && (
                        <button
                          onClick={() => updateOrderStatus(o.id, "APPROVED")}
                          className="rounded bg-brand-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                        >
                          Approve B2B Order
                        </button>
                      )}
                      {o.status === "APPROVED" && (
                        <button
                          onClick={() => updateOrderStatus(o.id, "FULFILLED")}
                          className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                        >
                          Mark Dispatched
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </div>
  );
}

interface SellerOrderRow {
  id: string;
  orderNumber: string;
  customerId?: string | null;
  customerName: string;
  customerPhone: string;
  customerEmail?: string | null;
  fulfillmentType?: "PICKUP" | "DELIVERY";
  deliveryAddress?: string | null;
  deliveryLat?: number | null;
  deliveryLng?: number | null;
  paymentStatus?: string;
  status: PickupOrderStatus;
  pickupOtpCode: string;
  scheduledPickupAt: string;
  totalAmountPaisa: number;
  invoiceId?: string | null;
  invoice?: {
    id: string;
    invoiceNumber: string;
    status: string;
    grandTotalPaisa: number;
    paidAmountPaisa: number;
    dueAmountPaisa: number;
    printCount: number;
  } | null;
  branch?: {
    name: string;
    city?: string | null;
    address?: string | null;
    latitude?: number | null;
    longitude?: number | null;
  };
  items: Array<{ id: string; productName: string; qtyMilli: number; unitPricePaisa?: number; lineTotalPaisa?: number }>;
}

export function OrdersPage() {
  const [createModal, setCreateModal] = useState(false);
  const [statusFilter, setStatusFilter] = useState<"ALL" | PickupOrderStatus>("ALL");
  const [searchTerm, setSearchTerm] = useState("");
  const [routeModalOrder, setRouteModalOrder] = useState<SellerOrderRow | null>(null);
  const [otpModalOrder, setOtpModalOrder] = useState<SellerOrderRow | null>(null);
  const [enteredOtp, setEnteredOtp] = useState("");

  // Online Billing & Print Bill state
  const [printingInvoice, setPrintingInvoice] = useState<PrintableInvoiceData | null>(null);
  const [printFormat, setPrintFormat] = useState<"A4" | "THERMAL">("A4");
  const [loadingBillOrderId, setLoadingBillOrderId] = useState<string | null>(null);
  const [generateBillModalOrder, setGenerateBillModalOrder] = useState<SellerOrderRow | null>(null);
  const [billPaymentMethod, setBillPaymentMethod] = useState<
    "CASH" | "QR_FONEPAY" | "WALLET_ESEWA" | "WALLET_KHALTI" | "CREDIT"
  >("CASH");
  const [billPaymentRef, setBillPaymentRef] = useState("");
  const [generatingBill, setGeneratingBill] = useState(false);

  const [form, setForm] = useState({
    customerName: "",
    customerPhone: "",
    productId: "",
    qty: "2",
    notes: "",
  });

  const queryClient = useQueryClient();
  const { money, date } = useFormatters();
  const activeOrgId = useAppStore((s) => s.activeOrganizationId);
  const addToast = useAppStore((s) => s.addToast);

  const { data: orders, isLoading } = useQuery({
    queryKey: ["pickup-orders", activeOrgId],
    queryFn: () => api.get<SellerOrderRow[]>("/orders?allBranches=true"),
  });

  const { data: products } = useQuery({
    queryKey: ["products", activeOrgId],
    queryFn: () => api.get<Array<{ id: string; name: string }>>("/products"),
  });

  const filteredOrders = useMemo(() => {
    const list = orders ?? [];
    const q = searchTerm.trim().toLowerCase();
    return list.filter((o) => {
      if (statusFilter !== "ALL" && o.status !== statusFilter) return false;
      if (!q) return true;
      return (
        o.orderNumber.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        o.customerPhone.toLowerCase().includes(q) ||
        (o.invoice?.invoiceNumber && o.invoice.invoiceNumber.toLowerCase().includes(q))
      );
    });
  }, [orders, statusFilter, searchTerm]);

  const metrics = useMemo(() => {
    const list = orders ?? [];
    return {
      pendingCount: list.filter((o) => o.status === "PENDING").length,
      inProgressCount: list.filter((o) =>
        ["CONFIRMED", "PREPARING", "READY"].includes(o.status)
      ).length,
      billedCount: list.filter((o) => Boolean(o.invoiceId)).length,
      activeRevenuePaisa: list
        .filter((o) => o.status !== "CANCELLED")
        .reduce((acc, o) => acc + Number(o.totalAmountPaisa), 0),
    };
  }, [orders]);

  async function handleCreateOrder(e: React.FormEvent) {
    e.preventDefault();
    await api.post("/orders", {
      customerName: form.customerName,
      customerPhone: form.customerPhone,
      notes: form.notes,
      items: [{ productId: form.productId || products?.[0]?.id, qtyMilli: Number(form.qty) * 1000 }],
    });
    setCreateModal(false);
    queryClient.invalidateQueries({ queryKey: ["pickup-orders"] });
    addToast({ type: "success", title: "Click & Collect Order Placed" });
  }

  async function openOrderBillPrint(orderId: string, preferredFormat: "A4" | "THERMAL" = "A4") {
    setLoadingBillOrderId(orderId);
    try {
      const bill = await api.get<PrintableInvoiceData>(`/orders/${orderId}/bill`);
      setPrintFormat(preferredFormat);
      setPrintingInvoice(bill);
    } catch (err) {
      addToast({
        type: "error",
        title: "Could Not Load Bill",
        message: err instanceof Error ? err.message : "Failed to fetch printable bill",
      });
    } finally {
      setLoadingBillOrderId(null);
    }
  }

  async function handleGenerateOfficialBill(e: React.FormEvent) {
    e.preventDefault();
    if (!generateBillModalOrder) return;
    setGeneratingBill(true);
    try {
      const res = await api.post<{
        alreadyGenerated: boolean;
        invoiceNumber: string;
        bill: PrintableInvoiceData;
      }>(`/orders/${generateBillModalOrder.id}/generate-bill`, {
        paymentMethod: billPaymentMethod,
        paymentReference: billPaymentRef.trim() || undefined,
      });

      setGenerateBillModalOrder(null);
      setBillPaymentRef("");
      queryClient.invalidateQueries({ queryKey: ["pickup-orders"] });
      queryClient.invalidateQueries({ queryKey: ["invoices"] });
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });

      addToast({
        type: "success",
        title: res.alreadyGenerated
          ? `Tax Invoice ${res.invoiceNumber} Ready`
          : `Official Tax Invoice ${res.invoiceNumber} Generated!`,
        message: "Select A4 Tax Invoice or 80mm Thermal Slip to print.",
      });
      setPrintFormat("A4");
      setPrintingInvoice(res.bill);
    } catch (err) {
      addToast({
        type: "error",
        title: "Billing Failed",
        message: err instanceof Error ? err.message : "Could not generate official tax invoice",
      });
    } finally {
      setGeneratingBill(false);
    }
  }

  async function transitionOrder(id: string, toStatus: PickupOrderStatus, otpCode?: string) {
    try {
      await api.post(`/orders/${id}/status`, { toStatus, otpCode });
      setOtpModalOrder(null);
      setEnteredOtp("");
      queryClient.invalidateQueries({ queryKey: ["pickup-orders"] });
      queryClient.invalidateQueries({ queryKey: ["invoices"] });
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      addToast({
        type: "success",
        title: `Order → ${toStatus}`,
        message:
          toStatus === "COLLECTED"
            ? "OTP verified & Official Tax Invoice ready to print!"
            : undefined,
      });
      if (toStatus === "COLLECTED") {
        void openOrderBillPrint(id, "THERMAL");
      }
    } catch (err) {
      addToast({
        type: "error",
        title: "Transition Failed",
        message: err instanceof Error ? err.message : "Failed to update order",
      });
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Seller Online Orders & Billing Desk (अनलाइन अर्डर र बिल प्रिन्ट)"
        subtitle="Manage Home Delivery & Click-and-Collect orders, generate official 13% VAT Tax Invoices, and print A4 or 80mm thermal bills"
        actions={
          <button
            onClick={() => {
              setForm({ ...form, productId: products?.[0]?.id ?? "" });
              setCreateModal(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-700"
          >
            <Plus className="h-3.5 w-3.5" /> New Phone / Walk-in Order
          </button>
        }
      />

      {/* Seller Order & Billing KPIs */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          label="New / Pending Orders"
          value={String(metrics.pendingCount)}
          tone={metrics.pendingCount > 0 ? "warning" : "default"}
        />
        <KpiCard
          label="Packing / Ready for Handover"
          value={String(metrics.inProgressCount)}
          tone="brand"
        />
        <KpiCard
          label="Official Tax Bills Issued"
          value={String(metrics.billedCount)}
          tone="positive"
        />
        <KpiCard
          label="Active Online Order Value"
          value={money(metrics.activeRevenuePaisa)}
        />
      </div>

      {/* Filter Tabs + Search */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-1">
          {(
            [
              "ALL",
              "PENDING",
              "CONFIRMED",
              "PREPARING",
              "READY",
              "COLLECTED",
              "CANCELLED",
            ] as const
          ).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                statusFilter === st
                  ? "bg-slate-900 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              {st}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search Order #, Invoice #, Customer, Phone..."
            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs focus:border-brand-600 focus:bg-white focus:outline-none"
          />
        </div>
      </div>

      {isLoading && <LoadingState />}

      {!isLoading && filteredOrders.length === 0 && (
        <EmptyState
          title="No matching online orders"
          description="New customer orders from the Consumer Marketplace appear here automatically."
        />
      )}

      {filteredOrders.length > 0 && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {filteredOrders.map((o) => {
            const allowed = VALID_PICKUP_ORDER_TRANSITIONS[o.status] ?? [];
            const isPrepaidOnline = o.paymentStatus === "PAID_SANDBOX" || o.paymentStatus === "PAID";
            return (
              <div
                key={o.id}
                className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col justify-between shadow-sm"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-xs font-bold text-slate-900">
                        {o.orderNumber}
                      </span>
                      {o.fulfillmentType === "DELIVERY" ? (
                        <span className="inline-flex items-center gap-1 rounded bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-800">
                          <Truck className="h-3 w-3" /> HOME DELIVERY
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                          <Store className="h-3 w-3" /> STORE PICKUP
                        </span>
                      )}
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                          isPrepaidOnline
                            ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                            : o.paymentStatus === "BILLED_KHATA"
                            ? "bg-amber-50 text-amber-800 border border-amber-200"
                            : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {o.paymentStatus === "PAID_SANDBOX"
                          ? "PAID ONLINE QR"
                          : o.paymentStatus === "PAID"
                          ? "PAID"
                          : o.paymentStatus === "BILLED_KHATA"
                          ? "KHATA CREDIT"
                          : o.fulfillmentType === "DELIVERY"
                          ? "CASH ON DELIVERY"
                          : "PAY AT COUNTER"}
                      </span>
                    </div>
                    <StatusBadge status={o.status} />
                  </div>

                  {/* Customer & Official Invoice Badge Row */}
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-slate-900">
                      {o.customerName}{" "}
                      <span className="font-mono text-xs font-normal text-slate-500">
                        ({o.customerPhone})
                      </span>
                    </p>
                    {o.invoice ? (
                      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-900">
                        <FileText className="h-3 w-3 text-emerald-700" />
                        Tax Bill: {o.invoice.invoiceNumber}
                      </span>
                    ) : (
                      <span className="rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                        Online Bill (Tax Invoice Pending)
                      </span>
                    )}
                  </div>

                  {o.fulfillmentType === "DELIVERY" && o.deliveryAddress ? (
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3.5 w-3.5 text-brand-600" />
                        {o.deliveryAddress}
                      </span>
                      {typeof o.deliveryLat === "number" && typeof o.deliveryLng === "number" && (
                        <a
                          href={`https://www.openstreetmap.org/?mlat=${o.deliveryLat}&mlon=${o.deliveryLng}#map=17/${o.deliveryLat}/${o.deliveryLng}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded border border-brand-200 bg-brand-50 px-2 py-0.5 text-[10px] font-semibold text-brand-700 hover:bg-brand-100"
                        >
                          OSM Pin <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                      )}
                    </div>
                  ) : (
                    <p className="mt-1 text-xs text-slate-500">
                      Branch: {o.branch?.name ?? "Main"} • Scheduled: {date(o.scheduledPickupAt, true)}
                    </p>
                  )}

                  <div className="mt-2.5 rounded-lg bg-slate-50 p-2.5 text-xs text-slate-700 space-y-1">
                    {o.items.map((it) => (
                      <div key={it.id} className="flex justify-between tabular-nums">
                        <span>
                          {it.productName} × {formatQtyMilli(it.qtyMilli)}
                        </span>
                        {typeof it.lineTotalPaisa === "number" && (
                          <span className="font-medium text-slate-800">
                            {money(Number(it.lineTotalPaisa))}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Shopkeeper Billing & Print Bar */}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2">
                  <div>
                    <span className="text-sm font-extrabold tabular-nums text-slate-900">
                      {money(o.totalAmountPaisa)}
                    </span>
                    {import.meta.env.VITE_DEMO_MODE === "true" && (
                      <span className="block text-[10px] font-mono text-slate-500">
                        Demo OTP: {o.pickupOtpCode}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {!o.invoiceId && o.status !== "CANCELLED" && (
                      <button
                        type="button"
                        onClick={() => {
                          setBillPaymentMethod(
                            o.paymentStatus === "PAID_SANDBOX" ? "QR_FONEPAY" : "CASH"
                          );
                          setBillPaymentRef("");
                          setGenerateBillModalOrder(o);
                        }}
                        className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        <FileText className="h-3.5 w-3.5" /> Generate Official Bill
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={loadingBillOrderId === o.id}
                      onClick={() => openOrderBillPrint(o.id, "A4")}
                      title="View & Print A4 Tax Invoice / Online Bill"
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
                    >
                      <Printer className="h-3.5 w-3.5 text-brand-600" />
                      {o.invoice ? "Print A4 Bill" : "Print Order Bill"}
                    </button>

                    <button
                      type="button"
                      disabled={loadingBillOrderId === o.id}
                      onClick={() => openOrderBillPrint(o.id, "THERMAL")}
                      title="Print 80mm Thermal POS Slip"
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
                    >
                      <Receipt className="h-3.5 w-3.5 text-slate-700" /> 80mm Slip
                    </button>
                  </div>
                </div>

                {/* Order Status Workflow & Route Map */}
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setRouteModalOrder(o)}
                    className="inline-flex items-center gap-1 rounded border border-brand-200 bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-100"
                  >
                    <MapPin className="h-3 w-3" /> Route Map
                  </button>

                  <div className="flex flex-wrap gap-1.5">
                    {allowed.map((next) => {
                      if (next === "CANCELLED" && o.invoiceId) return null;
                      return next === "COLLECTED" ? (
                        <button
                          key={next}
                          onClick={() => {
                            setEnteredOtp(
                              import.meta.env.VITE_DEMO_MODE === "true" ? o.pickupOtpCode : ""
                            );
                            setOtpModalOrder(o);
                          }}
                          className="inline-flex items-center gap-1 rounded bg-slate-900 px-3 py-1 text-xs font-semibold text-white hover:bg-slate-800"
                        >
                          <KeyRound className="h-3 w-3" /> Verify OTP & Handover
                        </button>
                      ) : (
                        <button
                          key={next}
                          onClick={() => transitionOrder(o.id, next)}
                          className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          → {next}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Shopkeeper Generate Official VAT Tax Invoice Modal */}
      <Modal
        open={Boolean(generateBillModalOrder)}
        onClose={() => setGenerateBillModalOrder(null)}
        title={`Generate Official Tax Bill — ${generateBillModalOrder?.orderNumber ?? ""}`}
      >
        {generateBillModalOrder && (
          <form onSubmit={handleGenerateOfficialBill} className="space-y-4 text-xs">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1">
              <div className="flex justify-between">
                <span className="text-slate-500">Customer:</span>
                <strong className="text-slate-900">
                  {generateBillModalOrder.customerName} ({generateBillModalOrder.customerPhone})
                </strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Fulfillment:</span>
                <span className="font-semibold">
                  {generateBillModalOrder.fulfillmentType === "DELIVERY"
                    ? "Home Delivery"
                    : "Store Click & Collect"}
                </span>
              </div>
              <div className="flex justify-between border-t border-slate-200 pt-1.5 text-sm font-bold text-slate-900">
                <span>Bill Total (incl. 13% VAT where applicable):</span>
                <span>{money(generateBillModalOrder.totalAmountPaisa)}</span>
              </div>
            </div>

            {generateBillModalOrder.paymentStatus === "PAID_SANDBOX" ? (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-900">
                <p className="font-bold">Online QR Payment Already Verified</p>
                <p className="mt-0.5 text-[11px] text-emerald-800">
                  This order was prepaid online by the customer. Generating the bill will issue a PAID Nepal VAT Tax Invoice, deduct reserved stock, and open the print preview.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    Select Settlement Mode for Official Tax Invoice
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        { id: "CASH", label: "Cash / COD Collected" },
                        { id: "QR_FONEPAY", label: "Fonepay QR" },
                        { id: "WALLET_ESEWA", label: "eSewa / Khalti QR" },
                        ...(generateBillModalOrder.customerId
                          ? [{ id: "CREDIT" as const, label: "Bill to Customer Khata" }]
                          : []),
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setBillPaymentMethod(opt.id)}
                        className={`rounded-lg border p-2.5 text-left font-semibold ${
                          billPaymentMethod === opt.id
                            ? "border-brand-600 bg-brand-50 text-brand-900"
                            : "border-slate-200 bg-white text-slate-700"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {billPaymentMethod !== "CASH" && billPaymentMethod !== "CREDIT" && (
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Payment Reference (Optional)
                    </label>
                    <input
                      type="text"
                      value={billPaymentRef}
                      onChange={(e) => setBillPaymentRef(e.target.value)}
                      placeholder={`Defaults to ${generateBillModalOrder.orderNumber}`}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                    />
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setGenerateBillModalOrder(null)}
                className="rounded-lg border border-slate-300 px-3.5 py-2 font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={generatingBill}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                <Printer className="h-4 w-4" />
                {generatingBill
                  ? "Generating Tax Invoice..."
                  : "Generate Official Bill & Print"}
              </button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={createModal} onClose={() => setCreateModal(false)} title="Create Click & Collect Order">
        <form onSubmit={handleCreateOrder} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Customer Name *</label>
              <input
                type="text"
                required
                value={form.customerName}
                onChange={(e) => setForm({ ...form, customerName: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Phone Number *</label>
              <input
                type="text"
                required
                value={form.customerPhone}
                onChange={(e) => setForm({ ...form, customerPhone: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="block font-medium text-slate-700 mb-1">Product</label>
              <select
                value={form.productId}
                onChange={(e) => setForm({ ...form, productId: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 bg-white"
              >
                {(products ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Qty</label>
              <input
                type="number"
                min="1"
                value={form.qty}
                onChange={(e) => setForm({ ...form, qty: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="submit" className="rounded-lg bg-brand-600 px-4 py-1.5 font-semibold text-white">
              Create Order
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(routeModalOrder)}
        onClose={() => setRouteModalOrder(null)}
        title={`Order OpenStreetMap Route — ${routeModalOrder?.orderNumber ?? ""}`}
        maxWidth="max-w-xl"
      >
        {routeModalOrder && (
          <div className="space-y-3 text-xs">
            <p className="text-slate-600">
              Customer: <strong>{routeModalOrder.customerName}</strong> •{" "}
              {routeModalOrder.fulfillmentType === "DELIVERY" ? "Home Delivery" : "Counter Pickup"}
            </p>
            <OpenStreetMapOrderRouteView
              branchName={routeModalOrder.branch?.name ?? "Shop Branch"}
              branchAddress={routeModalOrder.branch?.address}
              branchLat={routeModalOrder.branch?.latitude}
              branchLng={routeModalOrder.branch?.longitude}
              fulfillmentType={routeModalOrder.fulfillmentType}
              deliveryAddress={routeModalOrder.deliveryAddress}
              deliveryLat={routeModalOrder.deliveryLat}
              deliveryLng={routeModalOrder.deliveryLng}
            />
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(otpModalOrder)}
        onClose={() => setOtpModalOrder(null)}
        title={`Verify Pickup OTP — ${otpModalOrder?.orderNumber ?? ""}`}
      >
        <div className="space-y-3 text-xs">
          <p className="text-slate-600">
            Enter the 6-digit handover OTP presented by <strong>{otpModalOrder?.customerName}</strong> to confirm
            collection and open the printable Tax Invoice.
          </p>
          <input
            type="text"
            value={enteredOtp}
            onChange={(e) => setEnteredOtp(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-base text-center tracking-widest"
          />
          <div className="flex justify-end gap-2">
            <button
              onClick={() => otpModalOrder && transitionOrder(otpModalOrder.id, "COLLECTED", enteredOtp)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white"
            >
              <CheckCircle2 className="h-4 w-4" /> Verify & Complete Handover
            </button>
          </div>
        </div>
      </Modal>

      {/* Shared A4 / 80mm Thermal Invoice & Online Bill Printer */}
      <InvoicePrintModal
        invoice={printingInvoice}
        open={Boolean(printingInvoice)}
        onClose={() => setPrintingInvoice(null)}
        defaultFormat={printFormat}
      />
    </div>
  );
}

export function LicensesPage() {
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({
    title: "",
    licenseType: "WARD_PERMIT",
    licenseNumber: "",
    issuingAuthority: "",
    issueDate: "2026-07-17",
    expiryDate: "2027-07-16",
    responsiblePerson: "",
  });

  const queryClient = useQueryClient();
  const { date } = useFormatters();
  const activeOrgId = useAppStore((s) => s.activeOrganizationId);
  const addToast = useAppStore((s) => s.addToast);

  const { data: licenses, isLoading } = useQuery({
    queryKey: ["licenses", activeOrgId],
    queryFn: () =>
      api.get<
        Array<{
          id: string;
          title: string;
          licenseType: string;
          licenseNumber: string;
          issuingAuthority: string;
          expiryDate: string;
          daysRemaining: number;
          computedStatus: string;
          responsiblePerson?: string | null;
        }>
      >("/licenses"),
  });

  async function handleAddLicense(e: React.FormEvent) {
    e.preventDefault();
    await api.post("/licenses", form);
    setModalOpen(false);
    queryClient.invalidateQueries({ queryKey: ["licenses"] });
    queryClient.invalidateQueries({ queryKey: ["reviews"] });
    addToast({ type: "success", title: "Compliance Document Tracked" });
  }

  async function markRenewedNextYear(id: string, currentExpiry: string) {
    const next = new Date(currentExpiry);
    next.setFullYear(next.getFullYear() + 1);
    await api.patch(`/licenses/${id}`, { expiryDate: next.toISOString(), status: "ACTIVE" });
    queryClient.invalidateQueries({ queryKey: ["licenses"] });
    addToast({ type: "success", title: "License Renewed for +1 Year" });
  }

  return (
    <div>
      <PageHeader
        title="License & Compliance Renewal Radar (व्यवसाय दर्ता तथा नवीकरण राडार)"
        subtitle="Track IRD PAN/VAT, Municipality Ward Registration, DFTQC Food Permits & Pharmacy DDA renewals"
        actions={
          <button
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
          >
            <Plus className="h-3.5 w-3.5" /> Add License / Permit
          </button>
        }
      />

      {isLoading && <LoadingState />}

      {licenses && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {licenses.map((lic) => (
            <div key={lic.id} className="rounded-lg border border-slate-200 bg-white p-4 flex flex-col justify-between">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">{lic.title}</h3>
                    <p className="text-xs text-slate-500">
                      No: <span className="font-mono">{lic.licenseNumber}</span> • {lic.issuingAuthority}
                    </p>
                  </div>
                  <StatusBadge status={lic.computedStatus} />
                </div>
                <p className="mt-2 text-xs text-slate-600">
                  Expires: <strong>{date(lic.expiryDate)}</strong> ({lic.daysRemaining} days remaining)
                </p>
                {lic.responsiblePerson && (
                  <p className="mt-1 text-xs text-slate-500">Responsible: {lic.responsiblePerson}</p>
                )}
              </div>

              <div className="mt-4 flex justify-end border-t border-slate-100 pt-2.5">
                <button
                  onClick={() => markRenewedNextYear(lic.id, lic.expiryDate)}
                  className="rounded border border-slate-300 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Log +1 Year Renewal
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Track Business License / Permit">
        <form onSubmit={handleAddLicense} className="space-y-3 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Permit / Certificate Title *</label>
            <input
              type="text"
              required
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="e.g. Municipality Signboard & Business Tax"
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Registration Number *</label>
              <input
                type="text"
                required
                value={form.licenseNumber}
                onChange={(e) => setForm({ ...form, licenseNumber: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Issuing Authority *</label>
              <input
                type="text"
                required
                value={form.issuingAuthority}
                onChange={(e) => setForm({ ...form, issuingAuthority: e.target.value })}
                placeholder="e.g. Ward Office / IRD"
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Expiry Date *</label>
              <input
                type="date"
                required
                value={form.expiryDate}
                onChange={(e) => setForm({ ...form, expiryDate: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Responsible Staff</label>
              <input
                type="text"
                value={form.responsiblePerson}
                onChange={(e) => setForm({ ...form, responsiblePerson: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="submit" className="rounded-lg bg-brand-600 px-4 py-1.5 font-semibold text-white">
              Save License
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
