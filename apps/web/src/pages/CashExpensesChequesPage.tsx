import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileWarning, Lock, Plus, Printer, Unlock, Wallet } from "lucide-react";
import { rupeesToPaisa } from "@vyaparos/shared";
import { VALID_CHEQUE_TRANSITIONS, type ChequeStatus } from "@vyaparos/types";
import { api } from "../services/api";
import { useFormatters } from "../lib/exportUtils";
import { useAppStore } from "../stores/appStore";
import { KpiCard, LoadingState, Modal, PageHeader, StatusBadge } from "../components/CommonUI";

export function CashPage() {
  const [openShiftModal, setOpenShiftModal] = useState(false);
  const [openingRupees, setOpeningRupees] = useState("15000");
  const [movementModal, setMovementModal] = useState(false);
  const [mvType, setMvType] = useState<"CASH_IN" | "DEPOSIT_TO_BANK" | "PETTY_CASH">("DEPOSIT_TO_BANK");
  const [mvRupees, setMvRupees] = useState("");
  const [mvNarration, setMvNarration] = useState("");
  const [closeModal, setCloseModal] = useState(false);
  const [actualClosingRupees, setActualClosingRupees] = useState("");
  const [closeNotes, setCloseNotes] = useState("");

  const queryClient = useQueryClient();
  const { money, date } = useFormatters();
  const activeOrgId = useAppStore((s) => s.activeOrganizationId);
  const activeBranchId = useAppStore((s) => s.activeBranchId);
  const addToast = useAppStore((s) => s.addToast);

  const { data: sessions, isLoading } = useQuery({
    queryKey: ["cash-sessions", activeOrgId, activeBranchId],
    queryFn: () =>
      api.get<
        Array<{
          id: string;
          status: "OPEN" | "CLOSED";
          openingCashPaisa: number;
          cashSalesPaisa: number;
          cashInPaisa: number;
          cashExpensesPaisa: number;
          cashOutPaisa: number;
          expectedClosingPaisa: number;
          actualClosingPaisa?: number | null;
          discrepancyPaisa?: number | null;
          openedAt: string;
          closedAt?: string | null;
          movements: Array<{
            id: string;
            movementType: string;
            amountPaisa: number;
            narration: string;
            createdAt: string;
          }>;
        }>
      >("/cash/sessions"),
  });

  const activeSession = sessions?.find((s) => s.status === "OPEN") ?? null;

  async function handleOpenShift(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.post("/cash/sessions/open", {
        openingCashPaisa: rupeesToPaisa(openingRupees || "0"),
        notes: "Opened counter Galla shift",
      });
      setOpenShiftModal(false);
      queryClient.invalidateQueries({ queryKey: ["cash-sessions"] });
      addToast({ type: "success", title: "Galla Shift Opened" });
    } catch (err) {
      addToast({
        type: "error",
        title: "Error",
        message: err instanceof Error ? err.message : "Could not open shift",
      });
    }
  }

  async function handleMovement(e: React.FormEvent) {
    e.preventDefault();
    if (!activeSession) return;
    try {
      await api.post(`/cash/sessions/${activeSession.id}/movement`, {
        movementType: mvType,
        amountPaisa: rupeesToPaisa(mvRupees),
        narration: mvNarration,
      });
      setMovementModal(false);
      setMvRupees("");
      setMvNarration("");
      queryClient.invalidateQueries({ queryKey: ["cash-sessions"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      addToast({ type: "success", title: "Cash Movement Recorded" });
    } catch (err) {
      addToast({
        type: "error",
        title: "Error",
        message: err instanceof Error ? err.message : "Failed to record movement",
      });
    }
  }

  async function handleCloseShift(e: React.FormEvent) {
    e.preventDefault();
    if (!activeSession) return;
    try {
      await api.post(`/cash/sessions/${activeSession.id}/close`, {
        actualClosingPaisa: rupeesToPaisa(actualClosingRupees || "0"),
        notes: closeNotes,
      });
      setCloseModal(false);
      queryClient.invalidateQueries({ queryKey: ["cash-sessions"] });
      addToast({ type: "success", title: "Shift Reconciled & Closed" });
    } catch (err) {
      addToast({
        type: "error",
        title: "Error",
        message: err instanceof Error ? err.message : "Could not close shift",
      });
    }
  }

  return (
    <div>
      <PageHeader
        title="Galla & Cash Drawer Management (गल्ला तथा नगद हिसाब)"
        subtitle="Expected Closing Cash = Opening Cash + Cash Sales + Cash In − Cash Expenses − Cash Out"
        actions={
          activeSession ? (
            <div className="flex gap-2">
              <button
                onClick={() => setMovementModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Plus className="h-3.5 w-3.5" /> Cash In / Bank Deposit
              </button>
              <button
                onClick={() => {
                  setActualClosingRupees(String(Number(activeSession.expectedClosingPaisa) / 100));
                  setCloseModal(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
              >
                <Lock className="h-3.5 w-3.5" /> Reconcile & Close Galla
              </button>
            </div>
          ) : (
            <button
              onClick={() => setOpenShiftModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
            >
              <Unlock className="h-3.5 w-3.5" /> Open New Galla Shift
            </button>
          )
        }
      />

      {isLoading && <LoadingState />}

      {activeSession && (
        <div className="mb-6 space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <KpiCard label="Opening Float" value={money(activeSession.openingCashPaisa)} />
            <KpiCard
              label="+ Cash Sales"
              value={money(activeSession.cashSalesPaisa)}
              tone="positive"
            />
            <KpiCard label="+ Other Cash In" value={money(activeSession.cashInPaisa)} />
            <KpiCard
              label="− Expenses & Deposits"
              value={money(activeSession.cashExpensesPaisa + activeSession.cashOutPaisa)}
              tone="warning"
            />
            <KpiCard
              label="Expected in Galla"
              value={money(activeSession.expectedClosingPaisa)}
              tone="brand"
              icon={<Wallet className="h-4 w-4" />}
            />
          </div>

          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-4 py-3 text-sm font-semibold">
              Active Shift Drawer Movements
            </div>
            <table className="w-full text-left text-xs tabular-nums">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5">Time</th>
                  <th className="px-4 py-2.5">Type</th>
                  <th className="px-4 py-2.5">Narration</th>
                  <th className="px-4 py-2.5 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activeSession.movements.map((m) => (
                  <tr key={m.id}>
                    <td className="px-4 py-2 text-slate-600">{date(m.createdAt, true)}</td>
                    <td className="px-4 py-2">
                      <StatusBadge status={m.movementType} />
                    </td>
                    <td className="px-4 py-2 text-slate-800">{m.narration}</td>
                    <td className="px-4 py-2 text-right font-semibold">{money(m.amountPaisa)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {sessions && sessions.filter((s) => s.status === "CLOSED").length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 px-4 py-3 text-sm font-semibold">
            Past Reconciled Galla Shifts
          </div>
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-2.5">Closed Date</th>
                <th className="px-4 py-2.5 text-right">Expected</th>
                <th className="px-4 py-2.5 text-right">Physical Count</th>
                <th className="px-4 py-2.5 text-right">Discrepancy</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sessions
                .filter((s) => s.status === "CLOSED")
                .map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-2.5">{date(s.closedAt, true)}</td>
                    <td className="px-4 py-2.5 text-right">{money(s.expectedClosingPaisa)}</td>
                    <td className="px-4 py-2.5 text-right font-semibold">{money(s.actualClosingPaisa)}</td>
                    <td
                      className={`px-4 py-2.5 text-right font-bold ${
                        (s.discrepancyPaisa ?? 0) === 0
                          ? "text-emerald-700"
                          : "text-red-700"
                      }`}
                    >
                      {money(s.discrepancyPaisa)}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={openShiftModal} onClose={() => setOpenShiftModal(false)} title="Open Galla Cash Drawer">
        <form onSubmit={handleOpenShift} className="space-y-3 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Opening Cash Float in Drawer (NPR) *</label>
            <input
              type="number"
              required
              value={openingRupees}
              onChange={(e) => setOpeningRupees(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="submit" className="rounded-lg bg-brand-600 px-4 py-2 font-semibold text-white">
              Open Shift
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={movementModal} onClose={() => setMovementModal(false)} title="Record Cash Drawer Movement">
        <form onSubmit={handleMovement} className="space-y-3 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Movement Type</label>
            <select
              value={mvType}
              onChange={(e) => setMvType(e.target.value as typeof mvType)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 bg-white"
            >
              <option value="DEPOSIT_TO_BANK">Cash Deposit to Bank (Posts Accounting JV)</option>
              <option value="PETTY_CASH">Petty Cash Withdrawal</option>
              <option value="CASH_IN">Cash Float Top-Up (Cash In)</option>
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Amount (NPR) *</label>
            <input
              type="number"
              required
              min="1"
              value={mvRupees}
              onChange={(e) => setMvRupees(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Narration *</label>
            <input
              type="text"
              required
              value={mvNarration}
              onChange={(e) => setMvNarration(e.target.value)}
              placeholder="e.g. Deposited cash at NIC Asia Bhadrapur counter"
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="submit" className="rounded-lg bg-brand-600 px-4 py-1.5 font-semibold text-white">
              Save Movement
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={closeModal} onClose={() => setCloseModal(false)} title="Shift Cash Count & Reconciliation">
        <form onSubmit={handleCloseShift} className="space-y-3 text-xs">
          <div className="rounded-lg bg-slate-50 p-3 border border-slate-200">
            Expected Closing Cash: <strong>{money(activeSession?.expectedClosingPaisa)}</strong>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Physical Counted Cash in Galla (NPR) *</label>
            <input
              type="number"
              step="0.01"
              required
              value={actualClosingRupees}
              onChange={(e) => setActualClosingRupees(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-bold"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Shift Handover Notes</label>
            <input
              type="text"
              value={closeNotes}
              onChange={(e) => setCloseNotes(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="submit" className="rounded-lg bg-red-600 px-4 py-1.5 font-semibold text-white">
              Close & Reconcile Shift
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function ExpensesPage() {
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({
    category: "ELECTRICITY",
    vendorName: "",
    paymentMethod: "CASH" as "CASH" | "BANK_TRANSFER" | "WALLET_ESEWA",
    amountRupees: "",
    isRecurring: false,
    notes: "",
  });

  const queryClient = useQueryClient();
  const { money, date } = useFormatters();
  const activeOrgId = useAppStore((s) => s.activeOrganizationId);
  const addToast = useAppStore((s) => s.addToast);

  const { data: expenses, isLoading } = useQuery({
    queryKey: ["expenses", activeOrgId],
    queryFn: () =>
      api.get<
        Array<{
          id: string;
          expenseNumber: string;
          category: string;
          vendorName?: string | null;
          paymentMethod: string;
          amountPaisa: number;
          status: string;
          notes?: string | null;
          expenseDate: string;
          branch: { name: string };
        }>
      >("/expenses"),
  });

  async function handleAddExpense(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.post("/expenses", {
        ...form,
        amountPaisa: rupeesToPaisa(form.amountRupees),
      });
      addToast({
        type: "success",
        title: "Expense Posted",
        message: "Integrated automatically with Accounting & Galla.",
      });
      setModalOpen(false);
      setForm({ ...form, vendorName: "", amountRupees: "", notes: "" });
      queryClient.invalidateQueries({ queryKey: ["expenses"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["statements"] });
    } catch (err) {
      addToast({
        type: "error",
        title: "Error",
        message: err instanceof Error ? err.message : "Could not record expense",
      });
    }
  }

  return (
    <div>
      <PageHeader
        title="Expense Management (दैनिक तथा मासिक खर्च विवरण)"
        subtitle="Track shop rent, NEA electricity, staff salaries, transport & tea hospitality — synced to P&L & Galla"
        actions={
          <button
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
          >
            <Plus className="h-3.5 w-3.5" /> Record Expense
          </button>
        }
      />

      {isLoading && <LoadingState />}

      {expenses && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-3">Voucher #</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Category & Vendor</th>
                <th className="px-4 py-3">Paid Via</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {expenses.map((ex) => (
                <tr key={ex.id}>
                  <td className="px-4 py-3 font-mono font-semibold">{ex.expenseNumber}</td>
                  <td className="px-4 py-3 text-slate-600">{date(ex.expenseDate)}</td>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900">{ex.category}</div>
                    <div className="text-[11px] text-slate-500">
                      {ex.vendorName || ""} {ex.notes ? `— ${ex.notes}` : ""}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-slate-600">{ex.paymentMethod}</td>
                  <td className="px-4 py-3 text-right font-bold text-slate-900">{money(ex.amountPaisa)}</td>
                  <td className="px-4 py-3">
                    <StatusBadge status={ex.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Record Business Expense">
        <form onSubmit={handleAddExpense} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Expense Head</label>
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-2 bg-white"
              >
                <option value="RENT">Shop / Godown Rent (भाडा)</option>
                <option value="SALARIES">Staff Salaries (तलब)</option>
                <option value="ELECTRICITY">NEA Electricity & Internet (बिजुली)</option>
                <option value="TRANSPORT">Local Transport / Rickshaw (ढुवानी)</option>
                <option value="PACKAGING">Packaging & Polybags</option>
                <option value="HOSPITALITY">Tea & Hospitality (चिया खाजा)</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Paid From</label>
              <select
                value={form.paymentMethod}
                onChange={(e) => setForm({ ...form, paymentMethod: e.target.value as typeof form.paymentMethod })}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-2 bg-white"
              >
                <option value="CASH">Cash (Deducts Galla Drawer)</option>
                <option value="BANK_TRANSFER">Bank Account</option>
                <option value="WALLET_ESEWA">Digital Wallet (eSewa)</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Vendor / Payee</label>
              <input
                type="text"
                value={form.vendorName}
                onChange={(e) => setForm({ ...form, vendorName: e.target.value })}
                placeholder="e.g. Nepal Electricity Authority"
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Amount (NPR) *</label>
              <input
                type="number"
                step="0.01"
                required
                value={form.amountRupees}
                onChange={(e) => setForm({ ...form, amountRupees: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-semibold"
              />
            </div>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Notes</label>
            <input
              type="text"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="submit" className="rounded-lg bg-brand-600 px-4 py-1.5 font-semibold text-white">
              Post Expense
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function ChequesPage() {
  const [modalOpen, setModalOpen] = useState(false);
  const [legalNotice, setLegalNotice] = useState<string | null>(null);
  const [form, setForm] = useState({
    direction: "RECEIVED" as "RECEIVED" | "ISSUED",
    chequeNumber: "",
    bankName: "NIC Asia Bank Ltd.",
    bankBranch: "Bhadrapur Branch",
    accountHolder: "",
    partyName: "",
    amountRupees: "",
    issueDate: "2026-11-29",
    dueDate: "2026-12-10",
  });

  const queryClient = useQueryClient();
  const { money, date } = useFormatters();
  const activeOrgId = useAppStore((s) => s.activeOrganizationId);
  const addToast = useAppStore((s) => s.addToast);

  const { data: cheques, isLoading } = useQuery({
    queryKey: ["cheques", activeOrgId],
    queryFn: () =>
      api.get<
        Array<{
          id: string;
          direction: string;
          chequeNumber: string;
          bankName: string;
          accountHolder: string;
          partyName: string;
          amountPaisa: number;
          dueDate: string;
          status: ChequeStatus;
          bounceReason?: string | null;
        }>
      >("/cheques"),
  });

  async function handleAddCheque(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.post("/cheques", {
        ...form,
        amountPaisa: rupeesToPaisa(form.amountRupees),
      });
      setModalOpen(false);
      queryClient.invalidateQueries({ queryKey: ["cheques"] });
      addToast({ type: "success", title: "Cheque Logged in Vault" });
    } catch (err) {
      addToast({
        type: "error",
        title: "Error",
        message: err instanceof Error ? err.message : "Could not save cheque",
      });
    }
  }

  async function handleTransition(id: string, toStatus: ChequeStatus) {
    const bounceReason =
      toStatus === "BOUNCED"
        ? window.prompt("Enter ECC Cheque Return / Bounce Reason:", "Insufficient Funds") ?? "Insufficient Funds"
        : undefined;
    await api.post(`/cheques/${id}/transition`, { toStatus, bounceReason });
    queryClient.invalidateQueries({ queryKey: ["cheques"] });
    queryClient.invalidateQueries({ queryKey: ["statements"] });
    addToast({ type: "success", title: `Cheque Marked ${toStatus}` });
  }

  async function openLegalNotice(id: string) {
    const res = await api.get<{ noticeText: string }>(`/cheques/${id}/legal-notice`);
    setLegalNotice(res.noticeText);
  }

  return (
    <div>
      <PageHeader
        title="Cheque Vault & ECC Clearing Tracker (चेक भल्ट)"
        subtitle="Track post-dated cheques, clearing status transitions, and Nepal Cheque Dishonor legal notices"
        actions={
          <button
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
          >
            <Plus className="h-3.5 w-3.5" /> Register Cheque
          </button>
        }
      />

      {isLoading && <LoadingState />}

      {cheques && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-3">Cheque # & Bank</th>
                <th className="px-4 py-3">Direction / Party</th>
                <th className="px-4 py-3">Maturity Date</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Validated Transitions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {cheques.map((ch) => {
                const nextOptions = VALID_CHEQUE_TRANSITIONS[ch.status] ?? [];
                return (
                  <tr key={ch.id}>
                    <td className="px-4 py-3">
                      <div className="font-mono font-bold text-slate-900">{ch.chequeNumber}</div>
                      <div className="text-[11px] text-slate-500">{ch.bankName}</div>
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-semibold text-slate-800">{ch.partyName}</span>
                      <span className="block text-[10px] text-slate-400">{ch.direction}</span>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{date(ch.dueDate)}</td>
                    <td className="px-4 py-3 text-right font-bold">{money(ch.amountPaisa)}</td>
                    <td className="px-4 py-3">
                      <StatusBadge status={ch.status} />
                      {ch.bounceReason && (
                        <div className="mt-0.5 text-[10px] text-red-600">{ch.bounceReason}</div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        {nextOptions.map((st) => (
                          <button
                            key={st}
                            onClick={() => handleTransition(ch.id, st)}
                            className="rounded border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                          >
                            → {st}
                          </button>
                        ))}
                        {ch.status === "BOUNCED" && (
                          <button
                            onClick={() => openLegalNotice(ch.id)}
                            className="inline-flex items-center gap-1 rounded border border-red-300 bg-red-50 px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-100"
                          >
                            <FileWarning className="h-3 w-3" /> Legal Notice
                          </button>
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

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Add Cheque to Vault">
        <form onSubmit={handleAddCheque} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Type</label>
              <select
                value={form.direction}
                onChange={(e) => setForm({ ...form, direction: e.target.value as "RECEIVED" | "ISSUED" })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 bg-white"
              >
                <option value="RECEIVED">Received from Customer</option>
                <option value="ISSUED">Issued to Supplier</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Cheque Number *</label>
              <input
                type="text"
                required
                value={form.chequeNumber}
                onChange={(e) => setForm({ ...form, chequeNumber: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Nepal Bank Name *</label>
              <input
                type="text"
                required
                value={form.bankName}
                onChange={(e) => setForm({ ...form, bankName: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Party / Customer Name *</label>
              <input
                type="text"
                required
                value={form.partyName}
                onChange={(e) => setForm({ ...form, partyName: e.target.value, accountHolder: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Amount (NPR) *</label>
              <input
                type="number"
                required
                min="1"
                value={form.amountRupees}
                onChange={(e) => setForm({ ...form, amountRupees: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Cheque Due Date *</label>
              <input
                type="date"
                required
                value={form.dueDate}
                onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="submit" className="rounded-lg bg-brand-600 px-4 py-1.5 font-semibold text-white">
              Save Cheque
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(legalNotice)}
        onClose={() => setLegalNotice(null)}
        title="Nepal Cheque Dishonor Legal Notice Draft"
        maxWidth="max-w-2xl"
      >
        <div className="space-y-3">
          <pre className="whitespace-pre-wrap rounded-lg border border-slate-300 bg-slate-50 p-4 font-sans text-xs leading-relaxed text-slate-800">
            {legalNotice}
          </pre>
          <div className="flex justify-end no-print">
            <button
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-4 py-2 text-xs font-semibold text-white"
            >
              <Printer className="h-3.5 w-3.5" /> Print Formal Notice
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
