import React, { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { Award, MessageSquare, Plus, Printer, Send, ShieldCheck, Star } from "lucide-react";
import { formatNPR, rupeesToPaisa } from "@vyaparos/shared";
import { api } from "../services/api";
import { useFormatters } from "../lib/exportUtils";
import { useAppStore } from "../stores/appStore";
import { LoadingState, Modal, PageHeader, StatusBadge } from "../components/CommonUI";

interface KhataParty {
  id: string;
  partyType: "CUSTOMER" | "SUPPLIER";
  name: string;
  phone?: string | null;
  currentBalancePaisa: number;
  creditLimit?: { limitPaisa: number } | null;
}

interface PartyLedgerDetail extends KhataParty {
  ledgerEntries: Array<{
    id: string;
    entryType: string;
    debitPaisa: number;
    creditPaisa: number;
    runningBalancePaisa: number;
    referenceNumber?: string | null;
    narration: string;
    createdAt: string;
  }>;
}

export function KhataPage() {
  const [partyType, setPartyType] = useState<"CUSTOMER" | "SUPPLIER">("CUSTOMER");
  const [selectedPartyId, setSelectedPartyId] = useState<string>("");
  const [txModalOpen, setTxModalOpen] = useState(false);
  const [txForm, setTxForm] = useState({
    entryType: "PAYMENT_RECEIVED" as "PAYMENT_RECEIVED" | "PAYMENT_SENT" | "DEBIT_NOTE" | "CREDIT_NOTE",
    amountRupees: "",
    paymentMethod: "CASH" as "CASH" | "BANK_TRANSFER" | "QR_FONEPAY",
    narration: "",
  });

  const queryClient = useQueryClient();
  const { money, date } = useFormatters();
  const activeOrgId = useAppStore((s) => s.activeOrganizationId);
  const organizations = useAppStore((s) => s.organizations);
  const orgName = organizations.find((o) => o.id === activeOrgId)?.name ?? "VyaparOS Store";
  const addToast = useAppStore((s) => s.addToast);

  const { data: parties, isLoading } = useQuery({
    queryKey: ["khata", activeOrgId, partyType],
    queryFn: () => api.get<KhataParty[]>(`/khata/parties?type=${partyType}`),
  });

  useEffect(() => {
    if (parties?.length && !parties.some((p) => p.id === selectedPartyId)) {
      setSelectedPartyId(parties[0]!.id);
    }
  }, [parties, selectedPartyId]);

  const { data: ledgerDetail } = useQuery({
    queryKey: ["khata-ledger", activeOrgId, selectedPartyId],
    queryFn: () => api.get<PartyLedgerDetail>(`/khata/parties/${selectedPartyId}/ledger`),
    enabled: Boolean(selectedPartyId),
  });

  async function handlePostKhataTx(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedPartyId) return;
    try {
      await api.post("/khata/transactions", {
        partyId: selectedPartyId,
        entryType: txForm.entryType,
        amountPaisa: rupeesToPaisa(txForm.amountRupees),
        paymentMethod: txForm.paymentMethod,
        narration: txForm.narration,
      });
      addToast({
        type: "success",
        title: "Khata Ledger Updated",
        message: "Posted to party running ledger & double-entry accounting.",
      });
      setTxModalOpen(false);
      setTxForm({ ...txForm, amountRupees: "", narration: "" });
      queryClient.invalidateQueries({ queryKey: ["khata"] });
      queryClient.invalidateQueries({ queryKey: ["khata-ledger"] });
      queryClient.invalidateQueries({ queryKey: ["customers"] });
      queryClient.invalidateQueries({ queryKey: ["suppliers"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    } catch (err) {
      addToast({
        type: "error",
        title: "Transaction Failed",
        message: err instanceof Error ? err.message : "Could not record Khata entry",
      });
    }
  }

  function sendWhatsAppReminder(party: PartyLedgerDetail) {
    const cleanPhone = (party.phone ?? "").replace(/\D/g, "");
    const intlPhone = cleanPhone.startsWith("977") ? cleanPhone : `977${cleanPhone}`;
    const msg = `नमस्कार ${party.name} जी,\n*${orgName}* मा यहाँको डिजिटल उधारो खाता बाँकी रकम *${formatNPR(
      party.currentBalancePaisa
    )}* रहेको छ। कृपया समयमै भुक्तानी गरिदिनुहुन अनुरोध छ। धन्यवाद!`;
    window.open(`https://wa.me/${intlPhone}?text=${encodeURIComponent(msg)}`, "_blank", "noopener,noreferrer");
  }

  const totalDue = (parties ?? []).reduce((acc, p) => acc + Number(p.currentBalancePaisa), 0);

  return (
    <div>
      <PageHeader
        title="Digital Khata Ledger (डिजिटल उधारो तथा साहु खाता)"
        subtitle="Real-time running statements linked to Double-Entry Accounting, Credit Limits & WhatsApp reminders"
        actions={
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
            <button
              onClick={() => setPartyType("CUSTOMER")}
              className={`rounded-md px-3 py-1.5 font-semibold ${
                partyType === "CUSTOMER" ? "bg-brand-600 text-white" : "text-slate-600"
              }`}
            >
              Customer Receivables (आसामी लेना)
            </button>
            <button
              onClick={() => setPartyType("SUPPLIER")}
              className={`rounded-md px-3 py-1.5 font-semibold ${
                partyType === "SUPPLIER" ? "bg-brand-600 text-white" : "text-slate-600"
              }`}
            >
              Supplier Payables (साहु देना)
            </button>
          </div>
        }
      />

      {isLoading && <LoadingState />}

      {parties && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Party List */}
          <div className="lg:col-span-4 rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 bg-slate-50 px-4 py-3 flex justify-between items-center text-xs">
              <span className="font-semibold text-slate-700">
                Total {partyType === "CUSTOMER" ? "Receivable" : "Payable"}:
              </span>
              <span className="font-bold text-sm text-brand-700 tabular-nums">{money(totalDue)}</span>
            </div>
            <div className="divide-y divide-slate-100 max-h-[600px] overflow-y-auto">
              {parties.map((p) => (
                <button
                  key={p.id}
                  onClick={() => setSelectedPartyId(p.id)}
                  className={`w-full px-4 py-3 text-left flex items-center justify-between transition-colors ${
                    selectedPartyId === p.id ? "bg-brand-50" : "hover:bg-slate-50"
                  }`}
                >
                  <div className="min-w-0 pr-2">
                    <p className="truncate text-xs font-semibold text-slate-900">{p.name}</p>
                    <p className="text-[11px] text-slate-500">{p.phone || "No phone"}</p>
                  </div>
                  <div className="text-right tabular-nums">
                    <p
                      className={`text-xs font-bold ${
                        p.currentBalancePaisa > 0 ? "text-red-700" : "text-emerald-700"
                      }`}
                    >
                      {money(p.currentBalancePaisa)}
                    </p>
                    {p.creditLimit && (
                      <p className="text-[10px] text-slate-400">
                        Limit: {money(p.creditLimit.limitPaisa, true)}
                      </p>
                    )}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Running Ledger Statement */}
          <div className="lg:col-span-8 rounded-lg border border-slate-200 bg-white overflow-hidden">
            {ledgerDetail ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">{ledgerDetail.name}</h2>
                    <p className="text-xs text-slate-500">
                      Current Running Balance:{" "}
                      <strong className="text-red-700 tabular-nums">
                        {money(ledgerDetail.currentBalancePaisa)}
                      </strong>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 no-print">
                    {partyType === "CUSTOMER" && ledgerDetail.currentBalancePaisa > 0 && (
                      <button
                        onClick={() => sendWhatsAppReminder(ledgerDetail)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
                      >
                        <Send className="h-3.5 w-3.5" /> WhatsApp Reminder
                      </button>
                    )}
                    <button
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Printer className="h-3.5 w-3.5" /> Print Statement
                    </button>
                    <button
                      onClick={() => {
                        setTxForm({
                          entryType: partyType === "CUSTOMER" ? "PAYMENT_RECEIVED" : "PAYMENT_SENT",
                          amountRupees: "",
                          paymentMethod: "CASH",
                          narration:
                            partyType === "CUSTOMER"
                              ? "Khata payment received at counter"
                              : "Supplier settlement paid",
                        });
                        setTxModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
                    >
                      <Plus className="h-3.5 w-3.5" />{" "}
                      {partyType === "CUSTOMER" ? "Receive Payment / Note" : "Pay Supplier / Note"}
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs tabular-nums">
                    <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <tr>
                        <th className="px-4 py-2.5 font-semibold">Date</th>
                        <th className="px-4 py-2.5 font-semibold">Particulars / Ref</th>
                        <th className="px-4 py-2.5 font-semibold text-right">Debit (Dr)</th>
                        <th className="px-4 py-2.5 font-semibold text-right">Credit (Cr)</th>
                        <th className="px-4 py-2.5 font-semibold text-right">Running Balance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {ledgerDetail.ledgerEntries.map((e) => (
                        <tr key={e.id} className="hover:bg-slate-50">
                          <td className="px-4 py-2.5 text-slate-600">{date(e.createdAt)}</td>
                          <td className="px-4 py-2.5">
                            <div className="font-medium text-slate-900">{e.narration}</div>
                            <div className="font-mono text-[10px] text-slate-400">
                              {e.entryType} {e.referenceNumber ? `• ${e.referenceNumber}` : ""}
                            </div>
                          </td>
                          <td className="px-4 py-2.5 text-right text-slate-800">
                            {e.debitPaisa > 0 ? money(e.debitPaisa) : "—"}
                          </td>
                          <td className="px-4 py-2.5 text-right text-emerald-700">
                            {e.creditPaisa > 0 ? money(e.creditPaisa) : "—"}
                          </td>
                          <td className="px-4 py-2.5 text-right font-bold text-slate-900">
                            {money(e.runningBalancePaisa)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <div className="p-10 text-center text-xs text-slate-500">
                Select an account on the left to inspect running Khata ledger.
              </div>
            )}
          </div>
        </div>
      )}

      <Modal
        open={txModalOpen}
        onClose={() => setTxModalOpen(false)}
        title={`Record Khata Entry — ${ledgerDetail?.name ?? ""}`}
      >
        <form onSubmit={handlePostKhataTx} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Entry Type</label>
              <select
                value={txForm.entryType}
                onChange={(e) => setTxForm({ ...txForm, entryType: e.target.value as typeof txForm.entryType })}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-2 bg-white"
              >
                {partyType === "CUSTOMER" ? (
                  <>
                    <option value="PAYMENT_RECEIVED">Payment Received from Customer</option>
                    <option value="CREDIT_NOTE">Credit Note (Reduce Due)</option>
                    <option value="DEBIT_NOTE">Debit Note (Increase Due)</option>
                  </>
                ) : (
                  <>
                    <option value="PAYMENT_SENT">Payment Sent to Supplier</option>
                    <option value="DEBIT_NOTE">Debit Note (Reduce Payable)</option>
                    <option value="CREDIT_NOTE">Credit Note (Increase Payable)</option>
                  </>
                )}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Payment Channel</label>
              <select
                value={txForm.paymentMethod}
                onChange={(e) => setTxForm({ ...txForm, paymentMethod: e.target.value as typeof txForm.paymentMethod })}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-2 bg-white"
              >
                <option value="CASH">Cash (Galla Drawer)</option>
                <option value="BANK_TRANSFER">Bank Transfer</option>
                <option value="QR_FONEPAY">Digital Wallet / Fonepay</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Amount (NPR) *</label>
            <input
              type="number"
              step="0.01"
              min="1"
              required
              value={txForm.amountRupees}
              onChange={(e) => setTxForm({ ...txForm, amountRupees: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Narration / Receipt Remarks *</label>
            <input
              type="text"
              required
              value={txForm.narration}
              onChange={(e) => setTxForm({ ...txForm, narration: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setTxModalOpen(false)}
              className="rounded-lg border border-slate-300 px-4 py-1.5"
            >
              Cancel
            </button>
            <button type="submit" className="rounded-lg bg-brand-600 px-4 py-1.5 font-semibold text-white">
              Post Khata Entry
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function CustomersPage() {
  // Deep-link support: the Shopkeeper notification bell links customer reviews to
  // /customers?tab=reviews so a reply can be posted the moment it arrives.
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTabState] = useState<"directory" | "reviews">(
    searchParams.get("tab") === "reviews" ? "reviews" : "directory"
  );
  const setTab = (next: "directory" | "reviews") => {
    setTabState(next);
    const params = new URLSearchParams(searchParams);
    if (next === "reviews") params.set("tab", "reviews");
    else params.delete("tab");
    setSearchParams(params, { replace: true });
  };

  useEffect(() => {
    const requested = searchParams.get("tab");
    if (requested === "reviews") setTabState("reviews");
  }, [searchParams]);
  const [modalOpen, setModalOpen] = useState(false);
  const [reviewModalOpen, setReviewModalOpen] = useState(false);
  const [replyTargetId, setReplyTargetId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState("");

  const [form, setForm] = useState({
    name: "",
    phone: "",
    panNumber: "",
    address: "",
    customerGroup: "RETAIL",
    creditLimitRupees: "50000",
    openingBalanceRupees: "0",
  });

  const [revForm, setRevForm] = useState({
    reviewerName: "",
    rating: "5",
    invoiceNumber: "INV-2083-1004",
    comment: "",
  });

  const queryClient = useQueryClient();
  const { money, date } = useFormatters();
  const activeOrgId = useAppStore((s) => s.activeOrganizationId);
  const addToast = useAppStore((s) => s.addToast);

  const { data: customers, isLoading } = useQuery({
    queryKey: ["customers", activeOrgId],
    queryFn: () =>
      api.get<
        Array<{
          id: string;
          name: string;
          phone: string;
          panNumber?: string | null;
          address?: string | null;
          customerGroup: string;
          creditLimitPaisa: number;
          currentBalancePaisa: number;
          loyaltyPoints: number;
        }>
      >("/customers"),
  });

  const { data: reviewsData } = useQuery({
    queryKey: ["reviews", activeOrgId],
    queryFn: () =>
      api.get<{
        reviews: Array<{
          id: string;
          reviewerName: string;
          rating: number;
          comment: string;
          verifiedPurchase: boolean;
          invoiceNumber?: string | null;
          businessResponse?: string | null;
          createdAt: string;
        }>;
        trustScore: {
          totalScore: number;
          averageRating: number;
          breakdown: {
            ratingComponent: number;
            verifiedComponent: number;
            complianceComponent: number;
            responseComponent: number;
          };
        };
      }>("/customers/reviews"),
  });

  async function handleAddCustomer(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.post("/customers", {
        name: form.name,
        phone: form.phone,
        panNumber: form.panNumber || undefined,
        address: form.address || undefined,
        customerGroup: form.customerGroup,
        creditLimitPaisa: rupeesToPaisa(form.creditLimitRupees || "50000"),
        openingBalancePaisa: rupeesToPaisa(form.openingBalanceRupees || "0"),
      });
      addToast({ type: "success", title: "Customer Added", message: form.name });
      setModalOpen(false);
      queryClient.invalidateQueries({ queryKey: ["customers"] });
      queryClient.invalidateQueries({ queryKey: ["khata"] });
    } catch (err) {
      addToast({
        type: "error",
        title: "Error",
        message: err instanceof Error ? err.message : "Could not add customer",
      });
    }
  }

  async function handleSubmitReview(e: React.FormEvent) {
    e.preventDefault();
    await api.post("/customers/reviews", {
      reviewerName: revForm.reviewerName,
      rating: Number(revForm.rating),
      comment: revForm.comment,
      invoiceNumber: revForm.invoiceNumber || undefined,
    });
    setReviewModalOpen(false);
    queryClient.invalidateQueries({ queryKey: ["reviews"] });
    addToast({ type: "success", title: "Review Submitted", message: "Trust score recalculated transparently." });
  }

  async function handleReplySubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!replyTargetId) return;
    await api.post(`/customers/reviews/${replyTargetId}/respond`, { responseText: replyText });
    setReplyTargetId(null);
    setReplyText("");
    queryClient.invalidateQueries({ queryKey: ["reviews"] });
  }

  return (
    <div>
      <PageHeader
        title="Customers, Loyalty & Business Trust Score (ग्राहक र विश्वास सूचकाङ्क)"
        subtitle="Manage retail & wholesale buyer profiles, credit limits, loyalty points, and verified store reviews"
        actions={
          <div className="flex gap-2">
            <button
              onClick={() => setReviewModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <MessageSquare className="h-3.5 w-3.5" /> Log Customer Review
            </button>
            <button
              onClick={() => setModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
            >
              <Plus className="h-3.5 w-3.5" /> Add Customer
            </button>
          </div>
        }
      />

      <div className="mb-4 inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
        <button
          onClick={() => setTab("directory")}
          className={`rounded-md px-3 py-1.5 font-medium ${
            tab === "directory" ? "bg-brand-600 text-white" : "text-slate-600"
          }`}
        >
          Customer CRM Directory ({customers?.length ?? 0})
        </button>
        <button
          onClick={() => setTab("reviews")}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${
            tab === "reviews" ? "bg-brand-600 text-white" : "text-slate-600"
          }`}
        >
          <ShieldCheck className="h-3.5 w-3.5" /> Reviews & Trust Score ({reviewsData?.trustScore.totalScore ?? "—"}/100)
        </button>
      </div>

      {tab === "directory" ? (
        <>
          {isLoading && <LoadingState />}
          {customers && (
            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Customer Name</th>
                    <th className="px-4 py-3 font-semibold">Phone & Address</th>
                    <th className="px-4 py-3 font-semibold">Segment</th>
                    <th className="px-4 py-3 font-semibold text-right">Loyalty Pts</th>
                    <th className="px-4 py-3 font-semibold text-right">Credit Limit</th>
                    <th className="px-4 py-3 font-semibold text-right">Khata Due</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {customers.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{c.name}</div>
                        {c.panNumber && <div className="font-mono text-[10px] text-slate-400">PAN: {c.panNumber}</div>}
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        <div>{c.phone}</div>
                        <div className="text-[11px] text-slate-400">{c.address || "—"}</div>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={c.customerGroup} />
                      </td>
                      <td className="px-4 py-3 text-right font-medium text-amber-700">
                        <span className="inline-flex items-center gap-1">
                          <Award className="h-3.5 w-3.5" /> {c.loyaltyPoints}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right text-slate-600">{money(c.creditLimitPaisa)}</td>
                      <td className="px-4 py-3 text-right font-bold text-red-700">
                        {c.currentBalancePaisa > 0 ? money(c.currentBalancePaisa) : "Rs. 0.00"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : (
        reviewsData && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Transparent Business Trust Score</h3>
                  <p className="text-xs text-slate-500">Unmanipulable algorithmic calculation</p>
                </div>
                <div className="text-3xl font-bold text-brand-700 tabular-nums">
                  {reviewsData.trustScore.totalScore}
                  <span className="text-sm text-slate-400">/100</span>
                </div>
              </div>

              <div className="space-y-2 text-xs border-t border-slate-100 pt-3 tabular-nums">
                <div className="flex justify-between">
                  <span className="text-slate-600">Bayesian Customer Rating (max 50 pts):</span>
                  <span className="font-semibold">{reviewsData.trustScore.breakdown.ratingComponent} pts</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Verified Invoice Purchase Ratio (max 20 pts):</span>
                  <span className="font-semibold">{reviewsData.trustScore.breakdown.verifiedComponent} pts</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Active Tax & Regulatory Licenses (max 20 pts):</span>
                  <span className="font-semibold">{reviewsData.trustScore.breakdown.complianceComponent} pts</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Merchant Reply Rate (max 10 pts):</span>
                  <span className="font-semibold">{reviewsData.trustScore.breakdown.responseComponent} pts</span>
                </div>
              </div>
            </div>

            <div className="lg:col-span-7 space-y-3">
              {reviewsData.reviews.map((r) => (
                <div key={r.id} className="rounded-lg border border-slate-200 bg-white p-4 text-xs">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-900">{r.reviewerName}</span>
                      {r.verifiedPurchase && (
                        <StatusBadge status="ACTIVE" label={`Verified (${r.invoiceNumber})`} />
                      )}
                    </div>
                    <div className="flex items-center gap-0.5 text-amber-500">
                      {Array.from({ length: r.rating }).map((_, i) => (
                        <Star key={i} className="h-3.5 w-3.5 fill-current" />
                      ))}
                    </div>
                  </div>
                  <p className="mt-2 text-slate-700">{r.comment}</p>
                  <p className="mt-1 text-[11px] text-slate-400">{date(r.createdAt)}</p>

                  {r.businessResponse ? (
                    <div className="mt-2.5 rounded bg-slate-50 p-2.5 border-l-2 border-brand-600 text-slate-700">
                      <strong>Store Response:</strong> {r.businessResponse}
                    </div>
                  ) : (
                    <button
                      onClick={() => setReplyTargetId(r.id)}
                      className="mt-2 text-brand-600 font-medium hover:underline"
                    >
                      Reply as Business Owner
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )
      )}

      {/* Add Customer Modal */}
      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Register Customer">
        <form onSubmit={handleAddCustomer} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Full Name *</label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Mobile Number *</label>
              <input
                type="text"
                required
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Customer Group</label>
              <select
                value={form.customerGroup}
                onChange={(e) => setForm({ ...form, customerGroup: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 bg-white"
              >
                <option value="RETAIL">Retail</option>
                <option value="WHOLESALE">Wholesale B2B</option>
                <option value="VIP">VIP Regular</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">PAN Number (Optional)</label>
              <input
                type="text"
                value={form.panNumber}
                onChange={(e) => setForm({ ...form, panNumber: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Credit Limit (NPR)</label>
              <input
                type="number"
                value={form.creditLimitRupees}
                onChange={(e) => setForm({ ...form, creditLimitRupees: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Opening Khata Balance (NPR)</label>
              <input
                type="number"
                value={form.openingBalanceRupees}
                onChange={(e) => setForm({ ...form, openingBalanceRupees: e.target.value })}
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
              Save Customer
            </button>
          </div>
        </form>
      </Modal>

      {/* Review Modal */}
      <Modal open={reviewModalOpen} onClose={() => setReviewModalOpen(false)} title="Submit Customer Feedback">
        <form onSubmit={handleSubmitReview} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Customer Name *</label>
              <input
                type="text"
                required
                value={revForm.reviewerName}
                onChange={(e) => setRevForm({ ...revForm, reviewerName: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Invoice # (Verifies Purchase)</label>
              <input
                type="text"
                value={revForm.invoiceNumber}
                onChange={(e) => setRevForm({ ...revForm, invoiceNumber: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono"
              />
            </div>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Rating (1–5)</label>
            <select
              value={revForm.rating}
              onChange={(e) => setRevForm({ ...revForm, rating: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 bg-white"
            >
              <option value="5">5 Stars — Excellent</option>
              <option value="4">4 Stars — Good</option>
              <option value="3">3 Stars — Average</option>
              <option value="2">2 Stars — Fair</option>
              <option value="1">1 Star — Needs Improvement</option>
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Feedback *</label>
            <textarea
              required
              rows={3}
              value={revForm.comment}
              onChange={(e) => setRevForm({ ...revForm, comment: e.target.value })}
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="submit" className="rounded-lg bg-brand-600 px-4 py-1.5 font-semibold text-white">
              Publish Feedback
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(replyTargetId)} onClose={() => setReplyTargetId(null)} title="Respond to Customer Review">
        <form onSubmit={handleReplySubmit} className="space-y-3 text-xs">
          <textarea
            required
            rows={3}
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
            placeholder="Write an official response from your store..."
            className="w-full rounded-lg border border-slate-300 p-2.5"
          />
          <div className="flex justify-end gap-2">
            <button type="submit" className="rounded-lg bg-brand-600 px-4 py-1.5 font-semibold text-white">
              Post Response
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
