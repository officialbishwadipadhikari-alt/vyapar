import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import {
  ArrowLeftRight,
  Download,
  Edit3,
  History,
  Plus,
  Printer,
  Search,
  SlidersHorizontal,
  Star,
  Trash2,
  Upload,
} from "lucide-react";
import { formatQtyMilli, paisaToDecimalString, rupeesToPaisa, toQtyMilli } from "@vyaparos/shared";
import { api } from "../services/api";
import { downloadCsv, useFormatters } from "../lib/exportUtils";
import { useAppStore } from "../stores/appStore";
import { EmptyState, ErrorBanner, LoadingState, Modal, PageHeader, StatusBadge } from "../components/CommonUI";

interface ProductRecord {
  id: string;
  name: string;
  nameNe?: string | null;
  sku: string;
  barcode?: string | null;
  categoryId: string;
  category: { id: string; name: string };
  brand?: { id: string; name: string } | null;
  unit: { id: string; symbol: string };
  purchasePricePaisa: number;
  sellingPricePaisa: number;
  wholesalePricePaisa: number;
  minStockMilli: number;
  weightGrams: number;
  taxMode: "VAT_13_INCLUSIVE" | "VAT_13_EXCLUSIVE" | "VAT_EXEMPT";
  isFavorite: boolean;
  branchQtyMilli: number;
  totalOrgQtyMilli: number;
  isLowStock: boolean;
  batches: Array<{ id: string; batchNumber: string; expiryDate?: string | null; qtyMilli: number }>;
}

export function InventoryPage() {
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState<"catalog" | "movements">("catalog");
  const [search, setSearch] = useState(searchParams.get("q") ?? "");
  const [lowStockOnly, setLowStockOnly] = useState(false);

  // Modals
  const [prodModalOpen, setProdModalOpen] = useState(false);
  const [editingProd, setEditingProd] = useState<ProductRecord | null>(null);
  const [adjustTarget, setAdjustTarget] = useState<ProductRecord | null>(null);
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [barcodeSheetOpen, setBarcodeSheetOpen] = useState(false);
  const [csvText, setCsvText] = useState(
    "name,sku,barcode,category,unit,purchase_npr,selling_npr,wholesale_npr,initial_stock\n Wai Wai Quick Pizza 75g,WW-PIZZA-75G,8908009988112,Snacks & Instant Foods,pkt,18,22,20,120\n Druk Tomato Ketchup 500g,DRUK-KET-500,8908009988129,Cooking Oil & Spices,pcs,155,185,170,36"
  );
  const [newCategoryName, setNewCategoryName] = useState("");
  const [addingCategory, setAddingCategory] = useState(false);
  const [loadingStarter, setLoadingStarter] = useState(false);

  // Product Form
  const [prodForm, setProdForm] = useState({
    name: "",
    nameNe: "",
    sku: "",
    barcode: "",
    categoryId: "",
    brandName: "",
    unitSymbol: "pcs",
    purchaseRupees: "",
    sellingRupees: "",
    wholesaleRupees: "",
    minStock: "10",
    weightGrams: "1000",
    taxMode: "VAT_13_INCLUSIVE" as ProductRecord["taxMode"],
    initialStock: "20",
    batchNumber: "",
    expiryDate: "",
  });

  // Adjustment Form
  const [adjForm, setAdjForm] = useState({
    direction: "ADD" as "ADD" | "REMOVE",
    qty: "5",
    reason: "STOCK_INWARD" as "STOCK_INWARD" | "COUNT_CORRECTION" | "DAMAGED" | "EXPIRED",
    batchNumber: "",
    expiryDate: "",
    notes: "",
  });

  // Transfer Form
  const [trfForm, setTrfForm] = useState({
    productId: "",
    fromBranchId: "",
    toBranchId: "",
    qty: "5",
    notes: "",
  });

  const queryClient = useQueryClient();
  const { money, date } = useFormatters();
  const activeOrgId = useAppStore((s) => s.activeOrganizationId);
  const activeBranchId = useAppStore((s) => s.activeBranchId) ?? "";
  const organizations = useAppStore((s) => s.organizations);
  const branches = organizations.find((o) => o.id === activeOrgId)?.branches ?? [];
  const addToast = useAppStore((s) => s.addToast);
  const canWrite = useAppStore((s) => s.can("inventory:write"));
  const canAdjust = useAppStore((s) => s.can("inventory:adjust"));

  const { data: meta } = useQuery({
    queryKey: ["product-meta", activeOrgId],
    queryFn: () =>
      api.get<{
        categories: Array<{ id: string; name: string }>;
        units: Array<{ id: string; symbol: string }>;
      }>("/products/meta"),
  });

  const { data: products, isLoading, error, refetch } = useQuery({
    queryKey: ["products", activeOrgId, activeBranchId, search, lowStockOnly],
    queryFn: () =>
      api.get<ProductRecord[]>(
        `/products?search=${encodeURIComponent(search)}&lowStockOnly=${lowStockOnly}`
      ),
  });

  const { data: movements } = useQuery({
    queryKey: ["stock-movements", activeOrgId, activeBranchId],
    queryFn: () =>
      api.get<
        Array<{
          id: string;
          movementType: string;
          qtyChangeMilli: number;
          balanceAfterMilli: number;
          reference?: string;
          notes?: string;
          createdAt: string;
          product: { name: string; sku: string; unit: { symbol: string } };
        }>
      >("/inventory/movements?allBranches=true"),
    enabled: tab === "movements",
  });

  function openCreateModal() {
    setEditingProd(null);
    setProdForm({
      name: "",
      nameNe: "",
      sku: `SKU-${Math.floor(1000 + Math.random() * 9000)}`,
      barcode: `8904001${Math.floor(100000 + Math.random() * 899999)}`,
      categoryId: meta?.categories[0]?.id ?? "",
      brandName: "",
      unitSymbol: "pcs",
      purchaseRupees: "",
      sellingRupees: "",
      wholesaleRupees: "",
      minStock: "10",
      weightGrams: "1000",
      taxMode: "VAT_13_INCLUSIVE",
      initialStock: "25",
      batchNumber: `LOT-2083-${Math.floor(10 + Math.random() * 89)}`,
      expiryDate: "2027-11-30",
    });
    setProdModalOpen(true);
  }

  function openEditModal(p: ProductRecord) {
    setEditingProd(p);
    setProdForm({
      name: p.name,
      nameNe: p.nameNe ?? "",
      sku: p.sku,
      barcode: p.barcode ?? "",
      categoryId: p.categoryId,
      brandName: p.brand?.name ?? "",
      unitSymbol: p.unit.symbol,
      purchaseRupees: paisaToDecimalString(p.purchasePricePaisa),
      sellingRupees: paisaToDecimalString(p.sellingPricePaisa),
      wholesaleRupees: paisaToDecimalString(p.wholesalePricePaisa),
      minStock: String(p.minStockMilli / 1000),
      weightGrams: String(p.weightGrams),
      taxMode: p.taxMode,
      initialStock: "0",
      batchNumber: "",
      expiryDate: "",
    });
    setProdModalOpen(true);
  }

  async function handleSaveProduct(e: React.FormEvent) {
    e.preventDefault();
    try {
      const payload = {
        name: prodForm.name,
        nameNe: prodForm.nameNe || undefined,
        sku: prodForm.sku,
        barcode: prodForm.barcode || undefined,
        categoryId: prodForm.categoryId || meta?.categories[0]?.id,
        brandName: prodForm.brandName || undefined,
        unitSymbol: prodForm.unitSymbol,
        purchasePricePaisa: rupeesToPaisa(prodForm.purchaseRupees || "0"),
        sellingPricePaisa: rupeesToPaisa(prodForm.sellingRupees || "0"),
        wholesalePricePaisa: rupeesToPaisa(prodForm.wholesaleRupees || prodForm.sellingRupees || "0"),
        minStockMilli: toQtyMilli(prodForm.minStock || "5"),
        weightGrams: Number(prodForm.weightGrams || 1000),
        taxMode: prodForm.taxMode,
        initialStockMilli: toQtyMilli(prodForm.initialStock || "0"),
        batchNumber: prodForm.batchNumber || undefined,
        expiryDate: prodForm.expiryDate || undefined,
      };

      if (editingProd) {
        await api.put(`/products/${editingProd.id}`, payload);
        addToast({ type: "success", title: "Product Updated", message: prodForm.name });
      } else {
        await api.post("/products", payload);
        addToast({ type: "success", title: "Product Created", message: `${prodForm.name} added to catalog` });
      }
      setProdModalOpen(false);
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    } catch (err) {
      addToast({
        type: "error",
        title: "Save Failed",
        message: err instanceof Error ? err.message : "Could not save product",
      });
    }
  }

  async function handleToggleFavorite(id: string) {
    await api.patch(`/products/${id}/favorite`);
    queryClient.invalidateQueries({ queryKey: ["products"] });
  }

  async function handleArchiveProduct(p: ProductRecord) {
    if (!window.confirm(`Archive product "${p.name}"? Past invoices remain intact.`)) return;
    await api.delete(`/products/${p.id}`);
    addToast({ type: "info", title: "Product Archived", message: p.name });
    queryClient.invalidateQueries({ queryKey: ["products"] });
  }

  async function handleStockAdjustment(e: React.FormEvent) {
    e.preventDefault();
    if (!adjustTarget) return;
    try {
      const absMilli = toQtyMilli(adjForm.qty);
      const signedMilli =
        adjForm.reason === "DAMAGED" || adjForm.reason === "EXPIRED" || adjForm.direction === "REMOVE"
          ? -Math.abs(absMilli)
          : Math.abs(absMilli);

      await api.post("/inventory/adjust", {
        productId: adjustTarget.id,
        qtyChangeMilli: signedMilli,
        reason: adjForm.reason,
        batchNumber: adjForm.batchNumber || undefined,
        expiryDate: adjForm.expiryDate || undefined,
        notes: adjForm.notes || undefined,
      });

      addToast({
        type: "success",
        title: "Stock Adjusted",
        message: `Updated ${adjustTarget.name} stock & movement log.`,
      });
      setAdjustTarget(null);
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: ["stock-movements"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    } catch (err) {
      addToast({
        type: "error",
        title: "Adjustment Failed",
        message: err instanceof Error ? err.message : "Failed to adjust stock",
      });
    }
  }

  async function handleStockTransfer(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.post("/inventory/transfer", {
        productId: trfForm.productId,
        fromBranchId: trfForm.fromBranchId,
        toBranchId: trfForm.toBranchId,
        qtyMilli: toQtyMilli(trfForm.qty),
        notes: trfForm.notes,
      });
      addToast({ type: "success", title: "Branch Transfer Completed", message: "Stock moved atomically." });
      setTransferModalOpen(false);
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: ["stock-movements"] });
    } catch (err) {
      addToast({
        type: "error",
        title: "Transfer Failed",
        message: err instanceof Error ? err.message : "Could not transfer stock",
      });
    }
  }

  return (
    <div>
      <PageHeader
        title="Inventory & Godown Management (गोदाम र सामान मौज्दात)"
        subtitle="Multi-branch stock levels, batch & expiry tracking, damaged/expired write-offs, and inter-branch transfers"
        actions={
          <>
            {canAdjust && branches.length > 1 && (
              <button
                onClick={() => {
                  setTrfForm({
                    productId: products?.[0]?.id ?? "",
                    fromBranchId: activeBranchId || branches[0]?.id || "",
                    toBranchId: branches.find((b) => b.id !== activeBranchId)?.id ?? branches[1]?.id ?? "",
                    qty: "5",
                    notes: "Branch restock transfer",
                  });
                  setTransferModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <ArrowLeftRight className="h-3.5 w-3.5" /> Branch Transfer
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (!products?.length) return;
                downloadCsv(
                  "vyaparos-catalog-export.csv",
                  ["Name", "SKU", "Barcode", "Category", "Unit", "Purchase_NPR", "Retail_NPR", "Wholesale_NPR", "Branch_Stock"],
                  products.map((p) => [
                    p.name,
                    p.sku,
                    p.barcode ?? "",
                    p.category.name,
                    p.unit.symbol,
                    paisaToDecimalString(p.purchasePricePaisa),
                    paisaToDecimalString(p.sellingPricePaisa),
                    paisaToDecimalString(p.wholesalePricePaisa),
                    String(p.branchQtyMilli / 1000),
                  ])
                );
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" /> Export CSV
            </button>
            <button
              type="button"
              onClick={() => setBarcodeSheetOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Printer className="h-3.5 w-3.5" /> Barcode Labels
            </button>
            {canWrite && (
              <button
                type="button"
                onClick={() => setImportModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Upload className="h-3.5 w-3.5" /> Import CSV
              </button>
            )}
            {canWrite && (products?.length ?? 0) === 0 && (
              <button
                type="button"
                disabled={loadingStarter}
                onClick={async () => {
                  setLoadingStarter(true);
                  try {
                    const res = await api.post<{ insertedCount: number }>("/products/starter-pack", {});
                    queryClient.invalidateQueries({ queryKey: ["products"] });
                    queryClient.invalidateQueries({ queryKey: ["product-meta"] });
                    queryClient.invalidateQueries({ queryKey: ["dashboard"] });
                    addToast({
                      type: "success",
                      title: `Loaded ${res.insertedCount} Nepal Kirana Starter Items!`,
                    });
                  } catch (err) {
                    addToast({
                      type: "error",
                      title: "Starter Pack Failed",
                      message: err instanceof Error ? err.message : "Failed",
                    });
                  } finally {
                    setLoadingStarter(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                ⚡ {loadingStarter ? "Loading..." : "Load 10 Kirana Items"}
              </button>
            )}
            {canWrite && (
              <button
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
              >
                <Plus className="h-3.5 w-3.5" /> Add New Product
              </button>
            )}
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
        <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
          <button
            onClick={() => setTab("catalog")}
            className={`rounded-md px-3 py-1.5 font-medium ${
              tab === "catalog" ? "bg-brand-600 text-white" : "text-slate-600"
            }`}
          >
            Product Catalog & Stock
          </button>
          <button
            onClick={() => setTab("movements")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${
              tab === "movements" ? "bg-brand-600 text-white" : "text-slate-600"
            }`}
          >
            <History className="h-3.5 w-3.5" /> Traceable Stock Movements
          </button>
        </div>

        {tab === "catalog" && (
          <div className="flex items-center gap-2.5">
            <div className="relative w-64">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, SKU, barcode..."
                className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-1.5 text-xs"
              />
            </div>
            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={lowStockOnly}
                onChange={(e) => setLowStockOnly(e.target.checked)}
              />
              Low-stock only
            </label>
          </div>
        )}
      </div>

      {tab === "catalog" ? (
        <>
          {isLoading && <LoadingState />}
          {error && <ErrorBanner message="Failed to load inventory" onRetry={() => refetch()} />}
          {products && products.length === 0 && (
            <EmptyState
              title="No products found"
              description="Add products with retail, wholesale, purchase prices and opening stock."
            />
          )}
          {products && products.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Product / SKU</th>
                    <th className="px-4 py-3 font-semibold">Category</th>
                    <th className="px-4 py-3 font-semibold text-right">Purchase</th>
                    <th className="px-4 py-3 font-semibold text-right">Retail / Wholesale</th>
                    <th className="px-4 py-3 font-semibold text-right">Branch Stock</th>
                    <th className="px-4 py-3 font-semibold">Next Expiry</th>
                    <th className="px-4 py-3 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {products.map((p) => {
                    const earliestBatch = p.batches[0];
                    return (
                      <tr key={p.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => handleToggleFavorite(p.id)}
                              className={p.isFavorite ? "text-amber-500" : "text-slate-300 hover:text-amber-400"}
                            >
                              <Star className="h-3.5 w-3.5 fill-current" />
                            </button>
                            <div>
                              <div className="font-semibold text-slate-900">{p.name}</div>
                              <div className="text-[11px] text-slate-500 font-mono">
                                {p.sku} {p.barcode ? `• ${p.barcode}` : ""}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-slate-600">
                          <div>{p.category.name}</div>
                          <div className="text-[10px] text-slate-400">{p.taxMode.replace(/_/g, " ")}</div>
                        </td>
                        <td className="px-4 py-3 text-right text-slate-700">{money(p.purchasePricePaisa)}</td>
                        <td className="px-4 py-3 text-right">
                          <div className="font-semibold text-slate-900">{money(p.sellingPricePaisa)}</div>
                          <div className="text-[11px] text-brand-700">W: {money(p.wholesalePricePaisa)}</div>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="font-bold text-slate-900">
                            {formatQtyMilli(p.branchQtyMilli, p.unit.symbol)}
                          </div>
                          {p.isLowStock ? (
                            <StatusBadge status="EXPIRING_SOON" label="LOW STOCK" />
                          ) : (
                            <span className="text-[11px] text-slate-400">
                              All branches: {formatQtyMilli(p.totalOrgQtyMilli, p.unit.symbol)}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-slate-600">
                          {earliestBatch?.expiryDate ? (
                            <div>
                              <div>{date(earliestBatch.expiryDate)}</div>
                              <div className="font-mono text-[10px] text-slate-400">
                                {earliestBatch.batchNumber}
                              </div>
                            </div>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {canAdjust && (
                              <button
                                onClick={() => setAdjustTarget(p)}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                              >
                                <SlidersHorizontal className="h-3 w-3" /> Adjust
                              </button>
                            )}
                            {canWrite && (
                              <>
                                <button
                                  onClick={() => openEditModal(p)}
                                  className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-100"
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  onClick={() => handleArchiveProduct(p)}
                                  className="rounded border border-red-200 p-1 text-red-600 hover:bg-red-50"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-semibold">Timestamp</th>
                <th className="px-4 py-3 font-semibold">Product</th>
                <th className="px-4 py-3 font-semibold">Type</th>
                <th className="px-4 py-3 font-semibold text-right">Qty Change</th>
                <th className="px-4 py-3 font-semibold text-right">Balance After</th>
                <th className="px-4 py-3 font-semibold">Reference / Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(movements ?? []).map((m) => (
                <tr key={m.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5 text-slate-600">{date(m.createdAt, true)}</td>
                  <td className="px-4 py-2.5 font-medium text-slate-900">
                    {m.product.name} <span className="font-mono text-slate-400">({m.product.sku})</span>
                  </td>
                  <td className="px-4 py-2.5">
                    <StatusBadge status={m.movementType} />
                  </td>
                  <td
                    className={`px-4 py-2.5 text-right font-semibold ${
                      m.qtyChangeMilli >= 0 ? "text-emerald-700" : "text-red-700"
                    }`}
                  >
                    {m.qtyChangeMilli >= 0 ? "+" : ""}
                    {formatQtyMilli(m.qtyChangeMilli, m.product.unit.symbol)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-medium">
                    {formatQtyMilli(m.balanceAfterMilli, m.product.unit.symbol)}
                  </td>
                  <td className="px-4 py-2.5 text-slate-600">
                    {m.reference || ""} {m.notes ? `— ${m.notes}` : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Create / Edit Product Modal */}
      <Modal
        open={prodModalOpen}
        onClose={() => setProdModalOpen(false)}
        title={editingProd ? `Edit ${editingProd.name}` : "Add New Product to Catalog"}
      >
        <form onSubmit={handleSaveProduct} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Product Name (English) *</label>
              <input
                type="text"
                required
                value={prodForm.name}
                onChange={(e) => setProdForm({ ...prodForm, name: e.target.value })}
                placeholder="e.g. Tokla Gold Tea 500g"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">नेपाली नाम (Optional)</label>
              <input
                type="text"
                value={prodForm.nameNe}
                onChange={(e) => setProdForm({ ...prodForm, nameNe: e.target.value })}
                placeholder="तोकला गोल्ड चिया ५०० ग्राम"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">SKU *</label>
              <input
                type="text"
                required
                disabled={Boolean(editingProd)}
                value={prodForm.sku}
                onChange={(e) => setProdForm({ ...prodForm, sku: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Barcode</label>
              <input
                type="text"
                value={prodForm.barcode}
                onChange={(e) => setProdForm({ ...prodForm, barcode: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Unit</label>
              <select
                value={prodForm.unitSymbol}
                onChange={(e) => setProdForm({ ...prodForm, unitSymbol: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 bg-white"
              >
                <option value="pcs">pcs</option>
                <option value="pkt">pkt</option>
                <option value="kg">kg</option>
                <option value="ltr">ltr</option>
                <option value="ctn">ctn</option>
                <option value="sack">50kg sack</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block font-medium text-slate-700">Category *</label>
                <button
                  type="button"
                  onClick={() => setAddingCategory((v) => !v)}
                  className="text-[11px] font-semibold text-brand-600 hover:text-brand-700"
                >
                  {addingCategory ? "Cancel" : "+ New Category"}
                </button>
              </div>
              {addingCategory ? (
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={newCategoryName}
                    onChange={(e) => setNewCategoryName(e.target.value)}
                    placeholder="e.g. Cosmetics & Care"
                    className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      if (!newCategoryName.trim()) return;
                      const created = await api.post<{ id: string; name: string }>("/products/categories", {
                        name: newCategoryName.trim(),
                      });
                      await queryClient.invalidateQueries({ queryKey: ["product-meta"] });
                      setProdForm({ ...prodForm, categoryId: created.id });
                      setNewCategoryName("");
                      setAddingCategory(false);
                    }}
                    className="rounded-lg bg-slate-900 px-2.5 py-1.5 font-semibold text-white"
                  >
                    Add
                  </button>
                </div>
              ) : (
                <select
                  value={prodForm.categoryId}
                  onChange={(e) => setProdForm({ ...prodForm, categoryId: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 bg-white"
                >
                  {(meta?.categories ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Nepal Tax Category</label>
              <select
                value={prodForm.taxMode}
                onChange={(e) => setProdForm({ ...prodForm, taxMode: e.target.value as ProductRecord["taxMode"] })}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 bg-white"
              >
                <option value="VAT_13_INCLUSIVE">13% VAT Inclusive (MRP)</option>
                <option value="VAT_13_EXCLUSIVE">13% VAT Exclusive (+13%)</option>
                <option value="VAT_EXEMPT">VAT Exempt (Agricultural / Basic)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Purchase Cost (NPR) *</label>
              <input
                type="number"
                step="0.01"
                required
                value={prodForm.purchaseRupees}
                onChange={(e) => setProdForm({ ...prodForm, purchaseRupees: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Retail Price (NPR) *</label>
              <input
                type="number"
                step="0.01"
                required
                value={prodForm.sellingRupees}
                onChange={(e) => setProdForm({ ...prodForm, sellingRupees: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Wholesale Price (NPR)</label>
              <input
                type="number"
                step="0.01"
                value={prodForm.wholesaleRupees}
                onChange={(e) => setProdForm({ ...prodForm, wholesaleRupees: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              />
            </div>
          </div>

          {!editingProd && (
            <div className="grid grid-cols-3 gap-3 rounded-lg bg-slate-50 p-3 border border-slate-200">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Opening Stock</label>
                <input
                  type="number"
                  value={prodForm.initialStock}
                  onChange={(e) => setProdForm({ ...prodForm, initialStock: e.target.value })}
                  className="w-full rounded border border-slate-300 px-2 py-1"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Batch / Lot #</label>
                <input
                  type="text"
                  value={prodForm.batchNumber}
                  onChange={(e) => setProdForm({ ...prodForm, batchNumber: e.target.value })}
                  className="w-full rounded border border-slate-300 px-2 py-1"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Expiry Date</label>
                <input
                  type="date"
                  value={prodForm.expiryDate}
                  onChange={(e) => setProdForm({ ...prodForm, expiryDate: e.target.value })}
                  className="w-full rounded border border-slate-300 px-2 py-1"
                />
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setProdModalOpen(false)}
              className="rounded-lg border border-slate-300 px-4 py-1.5"
            >
              Cancel
            </button>
            <button type="submit" className="rounded-lg bg-brand-600 px-4 py-1.5 font-semibold text-white">
              {editingProd ? "Update Product" : "Create Product"}
            </button>
          </div>
        </form>
      </Modal>

      {/* Stock Adjustment Modal */}
      <Modal
        open={Boolean(adjustTarget)}
        onClose={() => setAdjustTarget(null)}
        title={`Stock Adjustment — ${adjustTarget?.name ?? ""}`}
      >
        <form onSubmit={handleStockAdjustment} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Adjustment Reason</label>
              <select
                value={adjForm.reason}
                onChange={(e) =>
                  setAdjForm({
                    ...adjForm,
                    reason: e.target.value as typeof adjForm.reason,
                    direction:
                      e.target.value === "DAMAGED" || e.target.value === "EXPIRED" ? "REMOVE" : adjForm.direction,
                  })
                }
                className="w-full rounded-lg border border-slate-300 px-2.5 py-2 bg-white"
              >
                <option value="STOCK_INWARD">Stock Inward (Add Stock)</option>
                <option value="COUNT_CORRECTION">Physical Audit Count Correction</option>
                <option value="DAMAGED">Damaged Inventory Write-Off (Posts Loss)</option>
                <option value="EXPIRED">Expired Inventory Write-Off (Posts Loss)</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Quantity ({adjustTarget?.unit.symbol}) *</label>
              <div className="flex gap-1.5">
                {adjForm.reason === "COUNT_CORRECTION" && (
                  <select
                    value={adjForm.direction}
                    onChange={(e) => setAdjForm({ ...adjForm, direction: e.target.value as "ADD" | "REMOVE" })}
                    className="rounded-lg border border-slate-300 px-2 bg-white"
                  >
                    <option value="ADD">+</option>
                    <option value="REMOVE">-</option>
                  </select>
                )}
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  required
                  value={adjForm.qty}
                  onChange={(e) => setAdjForm({ ...adjForm, qty: e.target.value })}
                  className="flex-1 rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Audit Notes</label>
            <input
              type="text"
              value={adjForm.notes}
              onChange={(e) => setAdjForm({ ...adjForm, notes: e.target.value })}
              placeholder="Source document or physical inspection remark..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setAdjustTarget(null)}
              className="rounded-lg border border-slate-300 px-3 py-1.5"
            >
              Cancel
            </button>
            <button type="submit" className="rounded-lg bg-brand-600 px-4 py-1.5 font-semibold text-white">
              Commit Adjustment
            </button>
          </div>
        </form>
      </Modal>

      {/* Branch Stock Transfer Modal */}
      <Modal
        open={transferModalOpen}
        onClose={() => setTransferModalOpen(false)}
        title="Inter-Branch Stock Transfer"
      >
        <form onSubmit={handleStockTransfer} className="space-y-3 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Product</label>
            <select
              value={trfForm.productId}
              onChange={(e) => setTrfForm({ ...trfForm, productId: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 bg-white"
            >
              {(products ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} (Current branch: {formatQtyMilli(p.branchQtyMilli, p.unit.symbol)})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">From Source Branch</label>
              <select
                value={trfForm.fromBranchId}
                onChange={(e) => setTrfForm({ ...trfForm, fromBranchId: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 bg-white"
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">To Destination Branch</label>
              <select
                value={trfForm.toBranchId}
                onChange={(e) => setTrfForm({ ...trfForm, toBranchId: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 bg-white"
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Quantity to Transfer *</label>
              <input
                type="number"
                min="1"
                required
                value={trfForm.qty}
                onChange={(e) => setTrfForm({ ...trfForm, qty: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Vehicle / Challan Note</label>
              <input
                type="text"
                value={trfForm.notes}
                onChange={(e) => setTrfForm({ ...trfForm, notes: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setTransferModalOpen(false)}
              className="rounded-lg border border-slate-300 px-3 py-1.5"
            >
              Cancel
            </button>
            <button type="submit" className="rounded-lg bg-brand-600 px-4 py-1.5 font-semibold text-white">
              Execute Transfer
            </button>
          </div>
        </form>
      </Modal>

      {/* Bulk CSV Import Modal */}
      <Modal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        title="Bulk CSV Catalog Import (Balanced Opening Inventory)"
        maxWidth="max-w-2xl"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const lines = csvText
                .split(/\r?\n/)
                .map((l) => l.trim())
                .filter(Boolean);
              if (lines.length < 2) {
                addToast({ type: "error", title: "Paste header + at least 1 product row" });
                return;
              }
              const dataLines = lines[0]!.toLowerCase().includes("sku") ? lines.slice(1) : lines;
              const items = dataLines.map((line) => {
                const cols = line.split(",").map((c) => c.trim());
                return {
                  name: cols[0] || "",
                  sku: cols[1] || "",
                  barcode: cols[2] || undefined,
                  categoryName: cols[3] || "General Merchandise",
                  unitSymbol: cols[4] || "pcs",
                  purchasePricePaisa: rupeesToPaisa(cols[5] || "0"),
                  sellingPricePaisa: rupeesToPaisa(cols[6] || "0"),
                  wholesalePricePaisa: rupeesToPaisa(cols[7] || cols[6] || "0"),
                  initialStockMilli: toQtyMilli(cols[8] || "0"),
                };
              });

              const res = await api.post<{ importedCount: number; skippedCount: number }>(
                "/products/bulk-import",
                { items }
              );
              setImportModalOpen(false);
              queryClient.invalidateQueries({ queryKey: ["products"] });
              queryClient.invalidateQueries({ queryKey: ["product-meta"] });
              queryClient.invalidateQueries({ queryKey: ["dashboard"] });
              addToast({
                type: "success",
                title: `Imported ${res.importedCount} Products`,
                message: res.skippedCount > 0 ? `${res.skippedCount} duplicate SKUs skipped.` : undefined,
              });
            } catch (err) {
              addToast({
                type: "error",
                title: "CSV Import Failed",
                message: err instanceof Error ? err.message : "Invalid CSV format",
              });
            }
          }}
          className="space-y-3 text-xs"
        >
          <p className="text-slate-600">
            Columns: <code className="rounded bg-slate-100 px-1.5 py-0.5">name,sku,barcode,category,unit,purchase_npr,selling_npr,wholesale_npr,initial_stock</code>
          </p>
          <textarea
            rows={7}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            className="w-full rounded-lg border border-slate-300 p-2.5 font-mono text-[11px]"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setImportModalOpen(false)}
              className="rounded-lg border border-slate-300 px-3 py-1.5"
            >
              Cancel
            </button>
            <button type="submit" className="rounded-lg bg-brand-600 px-4 py-1.5 font-semibold text-white">
              Import Products & Post Opening Stock
            </button>
          </div>
        </form>
      </Modal>

      {/* Printable Shelf & Packet Barcode Stickers Modal */}
      <Modal
        open={barcodeSheetOpen}
        onClose={() => setBarcodeSheetOpen(false)}
        title="Printable Shelf & Packet Barcode Labels"
        maxWidth="max-w-3xl"
      >
        <div className="space-y-3 text-xs">
          <div className="flex items-center justify-between no-print">
            <p className="text-slate-600">
              Ready for A4 sticker sheets or thermal label printers ({products?.length ?? 0} active items).
            </p>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 font-semibold text-white hover:bg-slate-800"
            >
              <Printer className="h-3.5 w-3.5" /> Print Labels
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-[60vh] overflow-y-auto p-1">
            {(products ?? []).slice(0, 24).map((p) => {
              const codeText = p.barcode || p.sku;
              return (
                <div
                  key={p.id}
                  className="rounded-lg border border-slate-300 bg-white p-2.5 text-center space-y-1"
                >
                  <p className="truncate text-[10px] font-bold uppercase text-slate-500">
                    {organizations.find((o) => o.id === activeOrgId)?.name ?? "VyaparOS Pasal"}
                  </p>
                  <p className="truncate text-xs font-bold text-slate-900">{p.name}</p>
                  <svg viewBox="0 0 180 38" className="mx-auto h-9 w-full max-w-[165px]">
                    {Array.from({ length: 34 }).map((_, idx) => {
                      const ch = codeText.charCodeAt(idx % codeText.length) + idx * 7;
                      const w = (ch % 3) + 1.4;
                      return (
                        <rect
                          key={idx}
                          x={6 + idx * 5}
                          y={2}
                          width={w}
                          height={24}
                          fill="#0f172a"
                        />
                      );
                    })}
                    <text
                      x="90"
                      y="35"
                      textAnchor="middle"
                      fontSize="8.5"
                      fontFamily="monospace"
                      fill="#334155"
                    >
                      {codeText}
                    </text>
                  </svg>
                  <p className="text-xs font-extrabold text-emerald-800">
                    MRP: {money(p.sellingPricePaisa)} / {p.unit.symbol}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </Modal>
    </div>
  );
}
