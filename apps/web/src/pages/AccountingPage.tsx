import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Plus, Printer, RotateCcw } from "lucide-react";
import { rupeesToPaisa } from "@vyaparos/shared";
import { api } from "../services/api";
import { useFormatters } from "../lib/exportUtils";
import { useAppStore } from "../stores/appStore";
import { LoadingState, Modal, PageHeader, StatusBadge } from "../components/CommonUI";

export function AccountingPage() {
  const [tab, setTab] = useState<"statements" | "journals" | "coa" | "vat">("statements");
  const [journalModalOpen, setJournalModalOpen] = useState(false);
  const [narration, setNarration] = useState("");
  const [lines, setLines] = useState([
    { accountId: "", side: "DEBIT" as "DEBIT" | "CREDIT", amountRupees: "" },
    { accountId: "", side: "CREDIT" as "DEBIT" | "CREDIT", amountRupees: "" },
  ]);

  const queryClient = useQueryClient();
  const { money, date } = useFormatters();
  const activeOrgId = useAppStore((s) => s.activeOrganizationId);
  const addToast = useAppStore((s) => s.addToast);
  const canPost = useAppStore((s) => s.can("accounting:post"));
  const canReverse = useAppStore((s) => s.can("accounting:reverse"));

  const { data: accounts } = useQuery({
    queryKey: ["accounts", activeOrgId],
    queryFn: () =>
      api.get<
        Array<{
          id: string;
          code: string;
          name: string;
          nameNe?: string | null;
          type: string;
          debitTotalPaisa: number;
          creditTotalPaisa: number;
          balancePaisa: number;
        }>
      >("/accounting/accounts"),
  });

  const { data: statements, isLoading } = useQuery({
    queryKey: ["statements", activeOrgId],
    queryFn: () =>
      api.get<{
        trialBalance: {
          rows: Array<{
            accountId: string;
            code: string;
            name: string;
            type: string;
            debitBalancePaisa: number;
            creditBalancePaisa: number;
          }>;
          totalDebitBalancePaisa: number;
          totalCreditBalancePaisa: number;
          isBalanced: boolean;
        };
        profitAndLoss: {
          revenueAccounts: Array<{ code: string; name: string; amountPaisa: number }>;
          cogsAccounts: Array<{ code: string; name: string; amountPaisa: number }>;
          operatingExpenseAccounts: Array<{ code: string; name: string; amountPaisa: number }>;
          totalRevenuePaisa: number;
          totalCogsPaisa: number;
          grossProfitPaisa: number;
          totalOperatingExpensesPaisa: number;
          netProfitPaisa: number;
        };
        balanceSheet: {
          assets: Array<{ code: string; name: string; amountPaisa: number }>;
          liabilities: Array<{ code: string; name: string; amountPaisa: number }>;
          equity: Array<{ code: string; name: string; amountPaisa: number }>;
          currentPeriodNetProfitPaisa: number;
          totalAssetsPaisa: number;
          totalLiabilitiesAndEquityPaisa: number;
          isBalanced: boolean;
        };
        vatSummary: {
          fiscalYear: string;
          taxableSalesPaisa: number;
          exemptSalesPaisa: number;
          outputVatPaisa: number;
          totalPurchasesPaisa: number;
          inputVatPaisa: number;
          netVatPayablePaisa: number;
        };
      }>("/accounting/statements"),
  });

  const { data: journals } = useQuery({
    queryKey: ["journals", activeOrgId],
    queryFn: () =>
      api.get<
        Array<{
          id: string;
          entryNumber: string;
          entryDate: string;
          sourceType: string;
          narration: string;
          totalDebitPaisa: number;
          totalCreditPaisa: number;
          reversedByEntryId?: string | null;
          lines: Array<{
            id: string;
            debitPaisa: number;
            creditPaisa: number;
            account: { code: string; name: string };
          }>;
        }>
      >("/accounting/journals"),
    enabled: tab === "journals",
  });

  const totalDraftDebit = lines
    .filter((l) => l.side === "DEBIT")
    .reduce((acc, l) => acc + (l.amountRupees ? rupeesToPaisa(l.amountRupees) : 0), 0);
  const totalDraftCredit = lines
    .filter((l) => l.side === "CREDIT")
    .reduce((acc, l) => acc + (l.amountRupees ? rupeesToPaisa(l.amountRupees) : 0), 0);

  async function handlePostJournal(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.post("/accounting/journals", {
        narration,
        lines: lines.map((l) => {
          const p = rupeesToPaisa(l.amountRupees || "0");
          return {
            accountId: l.accountId,
            debitPaisa: l.side === "DEBIT" ? p : 0,
            creditPaisa: l.side === "CREDIT" ? p : 0,
          };
        }),
      });
      addToast({ type: "success", title: "Journal Entry Posted", message: "Double-entry ledger updated." });
      setJournalModalOpen(false);
      setNarration("");
      queryClient.invalidateQueries({ queryKey: ["statements"] });
      queryClient.invalidateQueries({ queryKey: ["journals"] });
      queryClient.invalidateQueries({ queryKey: ["accounts"] });
    } catch (err) {
      addToast({
        type: "error",
        title: "Unbalanced or Invalid Journal",
        message: err instanceof Error ? err.message : "Could not post journal",
      });
    }
  }

  async function handleReverseJournal(id: string, entryNumber: string) {
    const reason = window.prompt(`Enter reversal reason for ${entryNumber}:`, "Accounting adjustment");
    if (!reason) return;
    try {
      await api.post(`/accounting/journals/${id}/reverse`, { reason });
      addToast({
        type: "success",
        title: "Reversal Entry Posted",
        message: `Created immutable reversing entry for ${entryNumber}.`,
      });
      queryClient.invalidateQueries({ queryKey: ["journals"] });
      queryClient.invalidateQueries({ queryKey: ["statements"] });
      queryClient.invalidateQueries({ queryKey: ["accounts"] });
    } catch (err) {
      addToast({
        type: "error",
        title: "Reversal Failed",
        message: err instanceof Error ? err.message : "Unable to reverse entry",
      });
    }
  }

  return (
    <div>
      <PageHeader
        title="Nepal Double-Entry Accounting & VAT (दोहोरो लेखा प्रणाली तथा भ्याट)"
        subtitle="Exact integer-paisa ledger — Trial Balance, P&L, Balance Sheet, Immutable Journals & IRD 13% VAT Register"
        actions={
          <div className="flex gap-2">
            <button
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Printer className="h-3.5 w-3.5" /> Print Statements
            </button>
            {canPost && (
              <button
                onClick={() => {
                  setLines([
                    { accountId: accounts?.[0]?.id ?? "", side: "DEBIT", amountRupees: "" },
                    { accountId: accounts?.[1]?.id ?? "", side: "CREDIT", amountRupees: "" },
                  ]);
                  setJournalModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
              >
                <Plus className="h-3.5 w-3.5" /> Manual Journal Voucher
              </button>
            )}
          </div>
        }
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
        <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
          {(
            [
              { id: "statements", label: "Trial Balance, P&L & Balance Sheet" },
              { id: "journals", label: "Journal Vouchers (JV)" },
              { id: "coa", label: "Chart of Accounts" },
              { id: "vat", label: "Nepal 13% VAT Register (FY 2083/84)" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`rounded-md px-3 py-1.5 font-medium ${
                tab === t.id ? "bg-brand-600 text-white" : "text-slate-600"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {statements?.trialBalance.isBalanced && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-semibold text-emerald-800">
            <CheckCircle2 className="h-3.5 w-3.5" /> Trial Balance & Balance Sheet Verified (0 Paisa Variance)
          </span>
        )}
      </div>

      {isLoading && <LoadingState />}

      {tab === "statements" && statements && (
        <div className="space-y-6">
          {/* P&L and Balance Sheet side by side */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Profit & Loss */}
            <div className="rounded-lg border border-slate-200 bg-white p-5 text-xs tabular-nums">
              <h2 className="text-sm font-bold text-slate-900 border-b border-slate-200 pb-2 mb-3">
                Profit & Loss Statement (नाफा नोक्सान हिसाब — FY 2083/84)
              </h2>
              <div className="space-y-1.5">
                <p className="font-semibold text-slate-700">Income / Revenue</p>
                {statements.profitAndLoss.revenueAccounts.map((r) => (
                  <div key={r.code} className="flex justify-between pl-3 text-slate-600">
                    <span>
                      {r.code} — {r.name}
                    </span>
                    <span>{money(r.amountPaisa)}</span>
                  </div>
                ))}
                <div className="flex justify-between font-semibold border-t border-slate-100 pt-1">
                  <span>Total Revenue (Excl. VAT)</span>
                  <span>{money(statements.profitAndLoss.totalRevenuePaisa)}</span>
                </div>

                <p className="font-semibold text-slate-700 pt-2">Less: Cost of Goods Sold</p>
                {statements.profitAndLoss.cogsAccounts.map((r) => (
                  <div key={r.code} className="flex justify-between pl-3 text-slate-600">
                    <span>
                      {r.code} — {r.name}
                    </span>
                    <span>({money(r.amountPaisa)})</span>
                  </div>
                ))}
                <div className="flex justify-between font-bold text-slate-900 border-t border-slate-200 pt-1.5">
                  <span>Gross Profit</span>
                  <span>{money(statements.profitAndLoss.grossProfitPaisa)}</span>
                </div>

                <p className="font-semibold text-slate-700 pt-2">Less: Operating Expenses</p>
                {statements.profitAndLoss.operatingExpenseAccounts.map((r) => (
                  <div key={r.code} className="flex justify-between pl-3 text-slate-600">
                    <span>
                      {r.code} — {r.name}
                    </span>
                    <span>({money(r.amountPaisa)})</span>
                  </div>
                ))}

                <div className="flex justify-between border-t-2 border-slate-900 pt-2 text-sm font-bold text-emerald-700">
                  <span>Net Profit</span>
                  <span>{money(statements.profitAndLoss.netProfitPaisa)}</span>
                </div>
              </div>
            </div>

            {/* Balance Sheet */}
            <div className="rounded-lg border border-slate-200 bg-white p-5 text-xs tabular-nums">
              <h2 className="text-sm font-bold text-slate-900 border-b border-slate-200 pb-2 mb-3">
                Balance Sheet (वासलात — FY 2083/84)
              </h2>
              <div className="space-y-1.5">
                <p className="font-semibold text-slate-700">Assets (सम्पत्ति)</p>
                {statements.balanceSheet.assets.map((a) => (
                  <div key={a.code} className="flex justify-between pl-3 text-slate-600">
                    <span>
                      {a.code} — {a.name}
                    </span>
                    <span>{money(a.amountPaisa)}</span>
                  </div>
                ))}
                <div className="flex justify-between font-bold text-slate-900 border-t border-slate-200 pt-1.5">
                  <span>Total Assets</span>
                  <span>{money(statements.balanceSheet.totalAssetsPaisa)}</span>
                </div>

                <p className="font-semibold text-slate-700 pt-3">Liabilities & Owner Equity (दायित्व तथा पूँजी)</p>
                {statements.balanceSheet.liabilities.map((l) => (
                  <div key={l.code} className="flex justify-between pl-3 text-slate-600">
                    <span>
                      {l.code} — {l.name}
                    </span>
                    <span>{money(l.amountPaisa)}</span>
                  </div>
                ))}
                {statements.balanceSheet.equity.map((eq) => (
                  <div key={eq.code} className="flex justify-between pl-3 text-slate-600">
                    <span>
                      {eq.code} — {eq.name}
                    </span>
                    <span>{money(eq.amountPaisa)}</span>
                  </div>
                ))}
                <div className="flex justify-between pl-3 text-emerald-700 font-medium">
                  <span>Current Period Net Profit</span>
                  <span>{money(statements.balanceSheet.currentPeriodNetProfitPaisa)}</span>
                </div>
                <div className="flex justify-between border-t-2 border-slate-900 pt-2 text-sm font-bold text-slate-900">
                  <span>Total Liabilities & Equity</span>
                  <span>{money(statements.balanceSheet.totalLiabilitiesAndEquityPaisa)}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Trial Balance */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-4 py-3 flex justify-between items-center">
              <h2 className="text-sm font-bold text-slate-900">Trial Balance (सन्तुलन परीक्षण)</h2>
              <StatusBadge status={statements.trialBalance.isBalanced ? "BALANCED" : "CONFLICT"} />
            </div>
            <table className="w-full text-left text-xs tabular-nums">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5">Code</th>
                  <th className="px-4 py-2.5">Account Head</th>
                  <th className="px-4 py-2.5">Type</th>
                  <th className="px-4 py-2.5 text-right">Debit (Dr)</th>
                  <th className="px-4 py-2.5 text-right">Credit (Cr)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {statements.trialBalance.rows
                  .filter((r) => r.debitBalancePaisa > 0 || r.creditBalancePaisa > 0)
                  .map((r) => (
                    <tr key={r.accountId}>
                      <td className="px-4 py-2 font-mono text-slate-500">{r.code}</td>
                      <td className="px-4 py-2 font-medium text-slate-900">{r.name}</td>
                      <td className="px-4 py-2 text-slate-500">{r.type}</td>
                      <td className="px-4 py-2 text-right">
                        {r.debitBalancePaisa > 0 ? money(r.debitBalancePaisa) : "—"}
                      </td>
                      <td className="px-4 py-2 text-right">
                        {r.creditBalancePaisa > 0 ? money(r.creditBalancePaisa) : "—"}
                      </td>
                    </tr>
                  ))}
              </tbody>
              <tfoot className="border-t-2 border-slate-300 bg-slate-50 font-bold text-slate-900">
                <tr>
                  <td colSpan={3} className="px-4 py-2.5">
                    Total Trial Balance
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {money(statements.trialBalance.totalDebitBalancePaisa)}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {money(statements.trialBalance.totalCreditBalancePaisa)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {tab === "journals" && (
        <div className="space-y-3">
          {(journals ?? []).map((j) => (
            <div key={j.id} className="rounded-lg border border-slate-200 bg-white p-4 text-xs tabular-nums">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2 mb-2">
                <div>
                  <span className="font-mono font-bold text-slate-900">{j.entryNumber}</span>{" "}
                  <span className="text-slate-500">• {date(j.entryDate, true)}</span>{" "}
                  <StatusBadge status={j.sourceType} />
                </div>
                <div className="flex items-center gap-2">
                  {j.reversedByEntryId ? (
                    <StatusBadge status="REVERSED" label="REVERSED" />
                  ) : (
                    canReverse &&
                    j.sourceType !== "REVERSAL" && (
                      <button
                        onClick={() => handleReverseJournal(j.id, j.entryNumber)}
                        className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-100"
                      >
                        <RotateCcw className="h-3 w-3" /> Reverse Entry
                      </button>
                    )
                  )}
                </div>
              </div>
              <p className="text-slate-700 font-medium mb-2">{j.narration}</p>
              <div className="grid grid-cols-12 text-[11px] text-slate-600 bg-slate-50 rounded p-2 gap-y-1">
                {j.lines.map((l) => (
                  <React.Fragment key={l.id}>
                    <div className="col-span-6 font-medium text-slate-800">
                      {l.account.code} — {l.account.name}
                    </div>
                    <div className="col-span-3 text-right">
                      {l.debitPaisa > 0 ? `Dr ${money(l.debitPaisa)}` : ""}
                    </div>
                    <div className="col-span-3 text-right">
                      {l.creditPaisa > 0 ? `Cr ${money(l.creditPaisa)}` : ""}
                    </div>
                  </React.Fragment>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === "coa" && accounts && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-3">Code</th>
                <th className="px-4 py-3">Account Name (EN / नेपाली)</th>
                <th className="px-4 py-3">Category</th>
                <th className="px-4 py-3 text-right">Normal Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {accounts.map((a) => (
                <tr key={a.id}>
                  <td className="px-4 py-2.5 font-mono font-semibold">{a.code}</td>
                  <td className="px-4 py-2.5">
                    <span className="font-medium text-slate-900">{a.name}</span>
                    {a.nameNe && <span className="ml-2 text-slate-500">({a.nameNe})</span>}
                  </td>
                  <td className="px-4 py-2.5">
                    <StatusBadge status={a.type} />
                  </td>
                  <td className="px-4 py-2.5 text-right font-semibold">{money(a.balancePaisa)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === "vat" && statements && (
        <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4 text-xs tabular-nums">
          <h2 className="text-sm font-bold text-slate-900">
            Nepal Value Added Tax (13% VAT) Summary — Fiscal Year {statements.vatSummary.fiscalYear}
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="rounded-lg border border-slate-200 p-4">
              <span className="text-slate-500">Output VAT Collected on Sales (13%):</span>
              <p className="mt-1 text-lg font-bold text-slate-900">{money(statements.vatSummary.outputVatPaisa)}</p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Taxable Sales: {money(statements.vatSummary.taxableSalesPaisa)} • Exempt:{" "}
                {money(statements.vatSummary.exemptSalesPaisa)}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 p-4">
              <span className="text-slate-500">Input VAT Credit on Purchases (13%):</span>
              <p className="mt-1 text-lg font-bold text-emerald-700">{money(statements.vatSummary.inputVatPaisa)}</p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Purchases: {money(statements.vatSummary.totalPurchasesPaisa)}
              </p>
            </div>
            <div className="rounded-lg border border-brand-200 bg-brand-50/40 p-4">
              <span className="text-slate-700 font-medium">Net IRD VAT Payable / (Credit):</span>
              <p className="mt-1 text-lg font-bold text-brand-700">
                {money(statements.vatSummary.netVatPayablePaisa)}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">Due by 25th of following BS month</p>
            </div>
          </div>
        </div>
      )}

      {/* Manual Journal Voucher Modal */}
      <Modal
        open={journalModalOpen}
        onClose={() => setJournalModalOpen(false)}
        title="Post Balanced Double-Entry Journal Voucher"
      >
        <form onSubmit={handlePostJournal} className="space-y-3 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Narration / Voucher Explanation *</label>
            <input
              type="text"
              required
              value={narration}
              onChange={(e) => setNarration(e.target.value)}
              placeholder="e.g. Owner capital injection deposited to NIC Asia Bank"
              className="w-full rounded-lg border border-slate-300 px-3 py-2"
            />
          </div>

          <div className="space-y-2">
            {lines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2">
                <select
                  value={line.accountId}
                  onChange={(e) => {
                    const next = [...lines];
                    next[idx] = { ...line, accountId: e.target.value };
                    setLines(next);
                  }}
                  className="col-span-6 rounded border border-slate-300 px-2 py-1.5 bg-white"
                >
                  {(accounts ?? []).map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} — {a.name}
                    </option>
                  ))}
                </select>
                <select
                  value={line.side}
                  onChange={(e) => {
                    const next = [...lines];
                    next[idx] = { ...line, side: e.target.value as "DEBIT" | "CREDIT" };
                    setLines(next);
                  }}
                  className="col-span-3 rounded border border-slate-300 px-2 py-1.5 bg-white"
                >
                  <option value="DEBIT">Debit (Dr)</option>
                  <option value="CREDIT">Credit (Cr)</option>
                </select>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={line.amountRupees}
                  onChange={(e) => {
                    const next = [...lines];
                    next[idx] = { ...line, amountRupees: e.target.value };
                    setLines(next);
                  }}
                  placeholder="NPR"
                  className="col-span-3 rounded border border-slate-300 px-2 py-1.5 text-right tabular-nums"
                />
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={() =>
              setLines([...lines, { accountId: accounts?.[0]?.id ?? "", side: "CREDIT", amountRupees: "" }])
            }
            className="text-brand-600 font-medium hover:underline"
          >
            + Add Journal Line
          </button>

          <div className="flex items-center justify-between rounded-lg bg-slate-50 p-3 border border-slate-200 tabular-nums">
            <span>
              Dr: <strong>{money(totalDraftDebit)}</strong> | Cr: <strong>{money(totalDraftCredit)}</strong>
            </span>
            <StatusBadge
              status={totalDraftDebit > 0 && totalDraftDebit === totalDraftCredit ? "BALANCED" : "CONFLICT"}
              label={
                totalDraftDebit > 0 && totalDraftDebit === totalDraftCredit
                  ? "Balanced"
                  : "Debit must equal Credit"
              }
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setJournalModalOpen(false)}
              className="rounded-lg border border-slate-300 px-4 py-1.5"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={totalDraftDebit === 0 || totalDraftDebit !== totalDraftCredit}
              className="rounded-lg bg-brand-600 px-4 py-1.5 font-semibold text-white disabled:opacity-40"
            >
              Post Journal Entry
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
