import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Code2, Download, Printer, RotateCcw, Search, ShoppingCart } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { paisaToDecimalString } from "@vyaparos/shared";
import { api } from "../services/api";
import { downloadCsv, useFormatters } from "../lib/exportUtils";
import { useAppStore } from "../stores/appStore";
import { EmptyState, ErrorBanner, LoadingState, Modal, PageHeader, StatusBadge } from "../components/CommonUI";
import { InvoicePrintModal, type PrintableInvoiceData } from "../components/InvoicePrintModal";

interface InvoiceRow extends PrintableInvoiceData {
  id: string;
  status: string;
  branch: { id: string; name: string; city: string };
  irdPreview?: unknown;
}

export function SalesPage() {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [allBranches, setAllBranches] = useState(true);
  const [selectedInvoice, setSelectedInvoice] = useState<InvoiceRow | null>(null);
  const [irdModalInvoice, setIrdModalInvoice] = useState<InvoiceRow | null>(null);
  const [returnTarget, setReturnTarget] = useState<InvoiceRow | null>(null);
  const [returnReason, setReturnReason] = useState("");
  const [submittingReturn, setSubmittingReturn] = useState(false);

  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { money, date } = useFormatters();
  const activeOrgId = useAppStore((s) => s.activeOrganizationId);
  const activeBranchId = useAppStore((s) => s.activeBranchId);
  const addToast = useAppStore((s) => s.addToast);
  const canReturn = useAppStore((s) => s.can("sales:return"));

  const { data: invoices, isLoading, error, refetch } = useQuery({
    queryKey: ["invoices", activeOrgId, activeBranchId, search, statusFilter, allBranches],
    queryFn: () =>
      api.get<InvoiceRow[]>(
        `/invoices?allBranches=${allBranches}&status=${statusFilter}&search=${encodeURIComponent(search)}`
      ),
  });

  async function openPrintModal(id: string) {
    const detail = await api.get<InvoiceRow>(`/invoices/${id}`);
    setSelectedInvoice(detail);
  }

  async function openIrdPayload(id: string) {
    const detail = await api.get<InvoiceRow>(`/invoices/${id}`);
    setIrdModalInvoice(detail);
  }

  async function handleIssueCreditNote(e: React.FormEvent) {
    e.preventDefault();
    if (!returnTarget || !returnReason.trim()) return;
    setSubmittingReturn(true);
    try {
      await api.post(`/invoices/${returnTarget.id}/return`, { reason: returnReason.trim() });
      addToast({
        type: "success",
        title: "Credit Note Issued",
        message: `Reversed ${returnTarget.invoiceNumber} and restored stock & ledger.`,
      });
      setReturnTarget(null);
      setReturnReason("");
      queryClient.invalidateQueries({ queryKey: ["invoices"] });
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    } catch (err) {
      addToast({
        type: "error",
        title: "Return Failed",
        message: err instanceof Error ? err.message : "Failed to reverse invoice",
      });
    } finally {
      setSubmittingReturn(false);
    }
  }

  function handleExportCsv() {
    if (!invoices?.length) return;
    downloadCsv(
      "vyaparos-sales-invoices.csv",
      ["Invoice No", "Date", "Branch", "Customer", "Taxable NPR", "VAT 13% NPR", "Grand Total NPR", "Paid NPR", "Due NPR", "Status"],
      invoices.map((i) => [
        i.invoiceNumber,
        new Date(i.createdAt).toISOString().slice(0, 10),
        i.branch.name,
        i.customerName,
        paisaToDecimalString(i.taxableAmountPaisa),
        paisaToDecimalString(i.vatAmountPaisa),
        paisaToDecimalString(i.grandTotalPaisa),
        paisaToDecimalString(i.paidAmountPaisa),
        paisaToDecimalString(i.dueAmountPaisa),
        i.status,
      ])
    );
  }

  return (
    <div>
      <PageHeader
        title="Sales & Tax Invoices (बिक्री तथा कर बीजक)"
        subtitle="Sequential Nepal VAT invoices, A4/80mm thermal receipts, IRD CBMS payloads & Credit Note reversals"
        actions={
          <>
            <button
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" /> Export CSV
            </button>
            <button
              onClick={() => navigate("/pos")}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
            >
              <ShoppingCart className="h-3.5 w-3.5" /> New POS Sale
            </button>
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2.5 rounded-lg border border-slate-200 bg-white p-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by invoice number or customer name..."
            className="w-full rounded-md border border-slate-300 pl-9 pr-3 py-1.5 text-xs"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
        >
          <option value="">All Statuses</option>
          <option value="PAID">Paid</option>
          <option value="PARTIAL">Partial / Split</option>
          <option value="CREDIT">Khata Credit</option>
          <option value="REVERSED">Reversed (Credit Note)</option>
        </select>
        <label className="inline-flex items-center gap-1.5 text-xs text-slate-700">
          <input
            type="checkbox"
            checked={allBranches}
            onChange={(e) => setAllBranches(e.target.checked)}
            className="rounded border-slate-300"
          />
          Show all branches
        </label>
      </div>

      {isLoading && <LoadingState />}
      {error && <ErrorBanner message="Failed to load sales invoices" onRetry={() => refetch()} />}

      {invoices && invoices.length === 0 && (
        <EmptyState
          title="No invoices matched your filter"
          description="Create a counter sale in POS Billing to generate sequential Nepal VAT invoices."
          action={
            <button
              onClick={() => navigate("/pos")}
              className="rounded-lg bg-brand-600 px-4 py-2 text-xs font-semibold text-white"
            >
              Go to POS Counter
            </button>
          }
        />
      )}

      {invoices && invoices.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-semibold">Invoice #</th>
                <th className="px-4 py-3 font-semibold">Date (BS/AD)</th>
                <th className="px-4 py-3 font-semibold">Customer & Branch</th>
                <th className="px-4 py-3 font-semibold text-right">VAT 13%</th>
                <th className="px-4 py-3 font-semibold text-right">Grand Total</th>
                <th className="px-4 py-3 font-semibold text-right">Due</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {invoices.map((inv) => (
                <tr key={inv.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-mono font-semibold text-slate-900">{inv.invoiceNumber}</td>
                  <td className="px-4 py-3 text-slate-600">{date(inv.createdAt, true)}</td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-900">{inv.customerName}</div>
                    <div className="text-[11px] text-slate-500">{inv.branch.name}</div>
                  </td>
                  <td className="px-4 py-3 text-right text-slate-600">{money(inv.vatAmountPaisa)}</td>
                  <td className="px-4 py-3 text-right font-semibold text-slate-900">
                    {money(inv.grandTotalPaisa)}
                  </td>
                  <td className="px-4 py-3 text-right font-medium text-red-700">
                    {inv.dueAmountPaisa > 0 ? money(inv.dueAmountPaisa) : "—"}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={inv.status} />
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        onClick={() => openPrintModal(inv.id)}
                        className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                      >
                        <Printer className="h-3 w-3" /> Print
                      </button>
                      <button
                        onClick={() => openIrdPayload(inv.id)}
                        title="Inspect IRD CBMS Payload"
                        className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                      >
                        <Code2 className="h-3 w-3" /> IRD
                      </button>
                      {canReturn && inv.status !== "REVERSED" && (
                        <button
                          onClick={() => setReturnTarget(inv)}
                          title="Issue Credit Note Reversal"
                          className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-100"
                        >
                          <RotateCcw className="h-3 w-3" /> Return
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Sales Return / Credit Note Modal */}
      <Modal
        open={Boolean(returnTarget)}
        onClose={() => setReturnTarget(null)}
        title={`Issue Credit Note for ${returnTarget?.invoiceNumber ?? ""}`}
      >
        <form onSubmit={handleIssueCreditNote} className="space-y-3 text-xs">
          <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
            Per Nepal IRD & double-entry accounting rules, posted tax invoices are never deleted. Issuing a Credit Note
            will create <strong>CN-{returnTarget?.invoiceNumber}</strong>, restore stock to the branch godown, reverse
            13% VAT & COGS journals, and adjust the customer Khata balance.
          </p>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Reason for Sales Return / Credit Note *</label>
            <input
              type="text"
              required
              value={returnReason}
              onChange={(e) => setReturnReason(e.target.value)}
              placeholder="e.g. Customer returned unopened packet / billing quantity correction"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setReturnTarget(null)}
              className="rounded-lg border border-slate-300 px-3 py-1.5"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submittingReturn}
              className="rounded-lg bg-red-600 px-4 py-1.5 font-semibold text-white hover:bg-red-700"
            >
              {submittingReturn ? "Reversing..." : "Confirm Credit Note"}
            </button>
          </div>
        </form>
      </Modal>

      {/* IRD CBMS Payload Inspector Modal */}
      <Modal
        open={Boolean(irdModalInvoice)}
        onClose={() => setIrdModalInvoice(null)}
        title={`Nepal IRD CBMS Adapter Payload — ${irdModalInvoice?.invoiceNumber ?? ""}`}
      >
        <div className="space-y-3 text-xs">
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
            <strong>Sandbox Mode Separation:</strong> Real-time IRD CBMS transmission requires official Inland Revenue
            Department authorization & merchant credentials. Below is the structured CBMS specification payload derived
            from this invoice.
          </div>
          <pre className="overflow-x-auto rounded-lg bg-slate-900 p-4 text-[11px] text-emerald-300 font-mono">
            {JSON.stringify(irdModalInvoice?.irdPreview, null, 2)}
          </pre>
        </div>
      </Modal>

      <InvoicePrintModal
        invoice={selectedInvoice}
        open={Boolean(selectedInvoice)}
        onClose={() => setSelectedInvoice(null)}
      />
    </div>
  );
}
