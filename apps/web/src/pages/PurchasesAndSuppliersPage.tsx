import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { BookOpen, Plus, Truck } from "lucide-react";
import { formatQtyMilli, rupeesToPaisa, toQtyMilli } from "@vyaparos/shared";
import { api } from "../services/api";
import { useFormatters } from "../lib/exportUtils";
import { useAppStore } from "../stores/appStore";
import { EmptyState, LoadingState, Modal, PageHeader, StatusBadge } from "../components/CommonUI";

interface SupplierItem {
  id: string;
  name: string;
  nameNe?: string | null;
  contactPerson?: string | null;
  phone: string;
  panNumber?: string | null;
  category: string;
  address?: string | null;
  currentPayablePaisa: number;
  party?: { id: string } | null;
}

export function SuppliersPage() {
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({
    name: "",
    contactPerson: "",
    phone: "",
    panNumber: "",
    category: "FMCG_DISTRIBUTOR",
    address: "",
    openingPayableRupees: "",
  });

  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { money } = useFormatters();
  const activeOrgId = useAppStore((s) => s.activeOrganizationId);
  const addToast = useAppStore((s) => s.addToast);

  const { data: suppliers, isLoading } = useQuery({
    queryKey: ["suppliers", activeOrgId],
    queryFn: () => api.get<SupplierItem[]>("/suppliers"),
  });

  async function handleCreateSupplier(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.post("/suppliers", {
        ...form,
        openingPayablePaisa: rupeesToPaisa(form.openingPayableRupees || "0"),
      });
      addToast({ type: "success", title: "Supplier Registered", message: form.name });
      setModalOpen(false);
      setForm({
        name: "",
        contactPerson: "",
        phone: "",
        panNumber: "",
        category: "FMCG_DISTRIBUTOR",
        address: "",
        openingPayableRupees: "",
      });
      queryClient.invalidateQueries({ queryKey: ["suppliers"] });
      queryClient.invalidateQueries({ queryKey: ["khata"] });
    } catch (err) {
      addToast({
        type: "error",
        title: "Error",
        message: err instanceof Error ? err.message : "Could not create supplier",
      });
    }
  }

  return (
    <div>
      <PageHeader
        title="Suppliers & Distributors (साहु तथा आपूर्तिकर्ता)"
        subtitle="Manage grain mills, FMCG distributors, PAN/VAT records, and payable balances"
        actions={
          <button
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
          >
            <Plus className="h-3.5 w-3.5" /> Add Supplier
          </button>
        }
      />

      {isLoading && <LoadingState />}

      {suppliers && suppliers.length === 0 && (
        <EmptyState title="No suppliers registered" description="Add your wholesale suppliers and mills." />
      )}

      {suppliers && suppliers.length > 0 && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {suppliers.map((s) => (
            <div key={s.id} className="rounded-lg border border-slate-200 bg-white p-4 flex flex-col justify-between">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">{s.name}</h3>
                    <p className="text-xs text-slate-500">
                      {s.contactPerson ? `${s.contactPerson} • ` : ""}
                      {s.phone} {s.panNumber ? `• PAN: ${s.panNumber}` : ""}
                    </p>
                  </div>
                  <StatusBadge status={s.category} />
                </div>
                {s.address && <p className="mt-1.5 text-xs text-slate-600">{s.address}</p>}
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
                <div>
                  <span className="text-[11px] text-slate-500 block">Outstanding Payable:</span>
                  <span className="text-sm font-bold text-red-700 tabular-nums">
                    {money(s.currentPayablePaisa)}
                  </span>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => navigate("/khata")}
                    className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <BookOpen className="h-3.5 w-3.5" /> Supplier Khata
                  </button>
                  <button
                    onClick={() => navigate("/purchases")}
                    className="inline-flex items-center gap-1 rounded bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-100"
                  >
                    <Truck className="h-3.5 w-3.5" /> New Purchase
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Register Supplier / Distributor">
        <form onSubmit={handleCreateSupplier} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Company / Supplier Name *</label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Contact Person</label>
              <input
                type="text"
                value={form.contactPerson}
                onChange={(e) => setForm({ ...form, contactPerson: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Phone Number *</label>
              <input
                type="text"
                required
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">PAN / VAT Number</label>
              <input
                type="text"
                value={form.panNumber}
                onChange={(e) => setForm({ ...form, panNumber: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Address</label>
              <input
                type="text"
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Opening Payable (NPR)</label>
              <input
                type="number"
                min="0"
                value={form.openingPayableRupees}
                onChange={(e) => setForm({ ...form, openingPayableRupees: e.target.value })}
                placeholder="0"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="rounded-lg border border-slate-300 px-4 py-1.5"
            >
              Cancel
            </button>
            <button type="submit" className="rounded-lg bg-brand-600 px-4 py-1.5 font-semibold text-white">
              Save Supplier
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function PurchasesPage() {
  const [modalOpen, setModalOpen] = useState(false);
  const [supplierId, setSupplierId] = useState("");
  const [supplierInvNo, setSupplierInvNo] = useState("");
  const [productId, setProductId] = useState("");
  const [qty, setQty] = useState("10");
  const [unitCostRupees, setUnitCostRupees] = useState("4150");
  const [applyVat13, setApplyVat13] = useState(false);
  const [paidRupees, setPaidRupees] = useState("0");
  const [batchNumber, setBatchNumber] = useState("GRN-LOT-83");

  const queryClient = useQueryClient();
  const { money, date } = useFormatters();
  const activeOrgId = useAppStore((s) => s.activeOrganizationId);
  const addToast = useAppStore((s) => s.addToast);

  const { data: purchases, isLoading } = useQuery({
    queryKey: ["purchases", activeOrgId],
    queryFn: () =>
      api.get<
        Array<{
          id: string;
          purchaseNumber: string;
          supplierInvoiceNumber?: string | null;
          status: string;
          subtotalPaisa: number;
          vatAmountPaisa: number;
          grandTotalPaisa: number;
          paidAmountPaisa: number;
          dueAmountPaisa: number;
          createdAt: string;
          supplier: { name: string };
          items: Array<{ id: string; productName: string; qtyMilli: number; unitCostPaisa: number }>;
        }>
      >("/purchases/invoices"),
  });

  const { data: suppliers } = useQuery({
    queryKey: ["suppliers", activeOrgId],
    queryFn: () => api.get<SupplierItem[]>("/suppliers"),
  });

  const { data: products } = useQuery({
    queryKey: ["products", activeOrgId],
    queryFn: () => api.get<Array<{ id: string; name: string; purchasePricePaisa: number }>>("/products"),
  });

  function openNewPurchase() {
    setSupplierId(suppliers?.[0]?.id ?? "");
    const firstProd = products?.[0];
    setProductId(firstProd?.id ?? "");
    setUnitCostRupees(firstProd ? String(Number(firstProd.purchasePricePaisa) / 100) : "500");
    setModalOpen(true);
  }

  async function handleCreatePurchase(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.post("/purchases/invoices", {
        supplierId,
        supplierInvoiceNumber: supplierInvNo || undefined,
        paidAmountPaisa: rupeesToPaisa(paidRupees || "0"),
        paymentMethod: "BANK_TRANSFER",
        items: [
          {
            productId,
            qtyMilli: toQtyMilli(qty),
            unitCostPaisa: rupeesToPaisa(unitCostRupees),
            applyVat13,
            batchNumber,
          },
        ],
      });
      addToast({
        type: "success",
        title: "Goods Received & Purchase Posted",
        message: "Stock inward, Supplier Khata & Accounting updated atomically.",
      });
      setModalOpen(false);
      queryClient.invalidateQueries({ queryKey: ["purchases"] });
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: ["suppliers"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    } catch (err) {
      addToast({
        type: "error",
        title: "Purchase Failed",
        message: err instanceof Error ? err.message : "Could not record purchase",
      });
    }
  }

  return (
    <div>
      <PageHeader
        title="Purchases & Goods Received (खरिद तथा सामान आम्दानी)"
        subtitle="Record supplier invoices + GRN -> automatically updates Weighted Average Stock, Input VAT & Supplier Khata"
        actions={
          <button
            onClick={openNewPurchase}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
          >
            <Plus className="h-3.5 w-3.5" /> Record Goods Receipt & Purchase
          </button>
        }
      />

      {isLoading && <LoadingState />}

      {purchases && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-semibold">Purchase #</th>
                <th className="px-4 py-3 font-semibold">Date</th>
                <th className="px-4 py-3 font-semibold">Supplier</th>
                <th className="px-4 py-3 font-semibold">Items Received</th>
                <th className="px-4 py-3 font-semibold text-right">Grand Total</th>
                <th className="px-4 py-3 font-semibold text-right">Due Payable</th>
                <th className="px-4 py-3 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {purchases.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-mono font-semibold text-slate-900">
                    {p.purchaseNumber}
                    {p.supplierInvoiceNumber && (
                      <span className="block text-[10px] text-slate-400">Bill: {p.supplierInvoiceNumber}</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-600">{date(p.createdAt)}</td>
                  <td className="px-4 py-3 font-medium text-slate-900">{p.supplier.name}</td>
                  <td className="px-4 py-3 text-slate-600">
                    {p.items.map((i) => `${i.productName} (${formatQtyMilli(i.qtyMilli)})`).join(", ")}
                  </td>
                  <td className="px-4 py-3 text-right font-semibold">{money(p.grandTotalPaisa)}</td>
                  <td className="px-4 py-3 text-right font-medium text-red-700">
                    {p.dueAmountPaisa > 0 ? money(p.dueAmountPaisa) : "—"}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={p.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Record Goods Receipt (GRN) & Purchase Invoice"
      >
        <form onSubmit={handleCreatePurchase} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Supplier *</label>
              <select
                required
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-2 bg-white"
              >
                {(suppliers ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Supplier Bill Number</label>
              <input
                type="text"
                value={supplierInvNo}
                onChange={(e) => setSupplierInvNo(e.target.value)}
                placeholder="e.g. SUP-83-402"
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Product Received *</label>
            <select
              required
              value={productId}
              onChange={(e) => {
                setProductId(e.target.value);
                const found = products?.find((p) => p.id === e.target.value);
                if (found) setUnitCostRupees(String(Number(found.purchasePricePaisa) / 100));
              }}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-2 bg-white"
            >
              {(products ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Received Qty *</label>
              <input
                type="number"
                min="1"
                required
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Unit Cost (NPR) *</label>
              <input
                type="number"
                step="0.01"
                required
                value={unitCostRupees}
                onChange={(e) => setUnitCostRupees(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Batch Number</label>
              <input
                type="text"
                value={batchNumber}
                onChange={(e) => setBatchNumber(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 items-center pt-1">
            <label className="inline-flex items-center gap-2 font-medium text-slate-700">
              <input
                type="checkbox"
                checked={applyVat13}
                onChange={(e) => setApplyVat13(e.target.checked)}
              />
              Add 13% Input VAT Receivable
            </label>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Immediate Payment (NPR, 0 = Credit)</label>
              <input
                type="number"
                min="0"
                value={paidRupees}
                onChange={(e) => setPaidRupees(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="rounded-lg border border-slate-300 px-4 py-1.5"
            >
              Cancel
            </button>
            <button type="submit" className="rounded-lg bg-brand-600 px-4 py-1.5 font-semibold text-white">
              Post Purchase & Inward Stock
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
