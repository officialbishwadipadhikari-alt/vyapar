import type { AccountType } from "@vyaparos/types";

/**
 * @vyaparos/accounting
 * Zero-floating-point financial, Nepal 13% VAT, Double-Entry Ledger, Sack Splitter,
 * Cash Drawer Reconciliation, and Business Trust Score engine.
 */

export interface JournalLineInput {
  accountId: string;
  debitPaisa: number;
  creditPaisa: number;
  description?: string;
  partyId?: string;
}

export interface JournalValidationResult {
  valid: boolean;
  totalDebitPaisa: number;
  totalCreditPaisa: number;
  errors: string[];
}

function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) throw new RangeError("Denominator must be positive");
  if (numerator >= 0n) {
    return (numerator + denominator / 2n) / denominator;
  }
  return -((-numerator + denominator / 2n) / denominator);
}

export function validateBalancedJournal(lines: readonly JournalLineInput[]): JournalValidationResult {
  const errors: string[] = [];
  if (!lines || lines.length < 2) {
    errors.push("A journal entry must contain at least two lines.");
  }

  let totalDebit = 0n;
  let totalCredit = 0n;

  lines.forEach((line, index) => {
    if (!line.accountId) {
      errors.push(`Line ${index + 1}: accountId is required.`);
    }
    if (!Number.isInteger(line.debitPaisa) || line.debitPaisa < 0) {
      errors.push(`Line ${index + 1}: debitPaisa must be a non-negative integer.`);
    }
    if (!Number.isInteger(line.creditPaisa) || line.creditPaisa < 0) {
      errors.push(`Line ${index + 1}: creditPaisa must be a non-negative integer.`);
    }
    if (line.debitPaisa > 0 && line.creditPaisa > 0) {
      errors.push(`Line ${index + 1}: cannot specify both debit and credit on the same line.`);
    }
    if (line.debitPaisa === 0 && line.creditPaisa === 0) {
      errors.push(`Line ${index + 1}: either debit or credit must be greater than zero.`);
    }
    totalDebit += BigInt(Math.max(0, Math.trunc(line.debitPaisa)));
    totalCredit += BigInt(Math.max(0, Math.trunc(line.creditPaisa)));
  });

  if (totalDebit <= 0n) {
    errors.push("Journal entry total must be greater than zero.");
  }
  if (totalDebit !== totalCredit) {
    errors.push(
      `Unbalanced journal entry: debit (${totalDebit.toString()} paisa) !== credit (${totalCredit.toString()} paisa).`
    );
  }

  return {
    valid: errors.length === 0,
    totalDebitPaisa: Number(totalDebit),
    totalCreditPaisa: Number(totalCredit),
    errors,
  };
}

export type TaxMode = "VAT_13_EXCLUSIVE" | "VAT_13_INCLUSIVE" | "VAT_EXEMPT";

export interface InvoiceLineCalcInput {
  productId: string;
  qtyMilli: number;         // 1000 = 1 unit
  unitPricePaisa: number;   // price per 1 full unit (1000 milli)
  costPricePaisa?: number;  // cost per 1 full unit (for COGS)
  discountPaisa?: number;   // fixed line discount in paisa
  discountBps?: number;     // percentage discount in basis points (100 = 1%)
  taxMode: TaxMode;
}

export interface CalculatedInvoiceLine {
  productId: string;
  qtyMilli: number;
  unitPricePaisa: number;
  grossLinePaisa: number;
  lineDiscountPaisa: number;
  allocatedInvoiceDiscountPaisa: number;
  taxableAmountPaisa: number;
  exemptAmountPaisa: number;
  vatAmountPaisa: number;
  lineTotalPaisa: number;
  cogsPaisa: number;
  taxMode: TaxMode;
}

export interface CalculatedInvoiceTotals {
  lines: CalculatedInvoiceLine[];
  grossSubtotalPaisa: number;
  lineDiscountTotalPaisa: number;
  invoiceDiscountPaisa: number;
  totalDiscountPaisa: number;
  taxableSubtotalPaisa: number;
  exemptSubtotalPaisa: number;
  vatTotalPaisa: number;
  grandTotalPaisa: number;
  totalCogsPaisa: number;
}

export function calculateInvoiceTotals(
  rawLines: readonly InvoiceLineCalcInput[],
  invoiceDiscountPaisa = 0
): CalculatedInvoiceTotals {
  if (rawLines.length === 0) {
    return {
      lines: [],
      grossSubtotalPaisa: 0,
      lineDiscountTotalPaisa: 0,
      invoiceDiscountPaisa: 0,
      totalDiscountPaisa: 0,
      taxableSubtotalPaisa: 0,
      exemptSubtotalPaisa: 0,
      vatTotalPaisa: 0,
      grandTotalPaisa: 0,
      totalCogsPaisa: 0,
    };
  }

  // Step 1: Compute gross and line-level discounts in exact integer paisa
  const prelim = rawLines.map((item) => {
    const qty = BigInt(Math.max(0, Math.trunc(item.qtyMilli)));
    const unitPrice = BigInt(Math.max(0, Math.trunc(item.unitPricePaisa)));
    const costPrice = BigInt(Math.max(0, Math.trunc(item.costPricePaisa ?? 0)));

    const gross = divRoundHalfUp(qty * unitPrice, 1000n);
    const cogs = divRoundHalfUp(qty * costPrice, 1000n);

    let lineDisc = BigInt(Math.max(0, Math.trunc(item.discountPaisa ?? 0)));
    if (item.discountBps && item.discountBps > 0) {
      lineDisc += divRoundHalfUp(gross * BigInt(Math.trunc(item.discountBps)), 10000n);
    }
    if (lineDisc > gross) lineDisc = gross;

    const afterLineDisc = gross - lineDisc;
    return {
      item,
      gross,
      lineDisc,
      afterLineDisc,
      cogs,
    };
  });

  const sumAfterLineDisc = prelim.reduce((acc, l) => acc + l.afterLineDisc, 0n);
  const cappedInvoiceDisc =
    BigInt(Math.max(0, Math.trunc(invoiceDiscountPaisa))) > sumAfterLineDisc
      ? sumAfterLineDisc
      : BigInt(Math.max(0, Math.trunc(invoiceDiscountPaisa)));

  // Step 2: Allocate invoice-level discount proportionally across lines
  const allocations: bigint[] = prelim.map((l) =>
    sumAfterLineDisc > 0n ? (cappedInvoiceDisc * l.afterLineDisc) / sumAfterLineDisc : 0n
  );
  let allocatedSum = allocations.reduce((a, b) => a + b, 0n);
  let remainder = cappedInvoiceDisc - allocatedSum;
  if (remainder > 0n && prelim.length > 0) {
    // Assign rounding remainder paisa to the line with the largest net value
    let maxIdx = 0;
    for (let i = 1; i < prelim.length; i++) {
      if (prelim[i]!.afterLineDisc > prelim[maxIdx]!.afterLineDisc) maxIdx = i;
    }
    allocations[maxIdx] = allocations[maxIdx]! + remainder;
  }

  // Step 3: Calculate Nepal 13% VAT per line
  let grossSubtotal = 0n;
  let lineDiscountTotal = 0n;
  let taxableSubtotal = 0n;
  let exemptSubtotal = 0n;
  let vatTotal = 0n;
  let grandTotal = 0n;
  let totalCogs = 0n;

  const lines: CalculatedInvoiceLine[] = prelim.map((p, idx) => {
    const invDisc = allocations[idx]!;
    const netBeforeTaxRule = p.afterLineDisc - invDisc;

    let taxable = 0n;
    let exempt = 0n;
    let vat = 0n;
    let lineTotal = 0n;

    if (p.item.taxMode === "VAT_EXEMPT") {
      exempt = netBeforeTaxRule;
      vat = 0n;
      lineTotal = exempt;
    } else if (p.item.taxMode === "VAT_13_INCLUSIVE") {
      // Price already includes 13% VAT: vat = net * 13 / 113
      vat = divRoundHalfUp(netBeforeTaxRule * 1300n, 11300n);
      taxable = netBeforeTaxRule - vat;
      lineTotal = netBeforeTaxRule;
    } else {
      // VAT_13_EXCLUSIVE
      taxable = netBeforeTaxRule;
      vat = divRoundHalfUp(taxable * 1300n, 10000n);
      lineTotal = taxable + vat;
    }

    grossSubtotal += p.gross;
    lineDiscountTotal += p.lineDisc;
    taxableSubtotal += taxable;
    exemptSubtotal += exempt;
    vatTotal += vat;
    grandTotal += lineTotal;
    totalCogs += p.cogs;

    return {
      productId: p.item.productId,
      qtyMilli: p.item.qtyMilli,
      unitPricePaisa: p.item.unitPricePaisa,
      grossLinePaisa: Number(p.gross),
      lineDiscountPaisa: Number(p.lineDisc),
      allocatedInvoiceDiscountPaisa: Number(invDisc),
      taxableAmountPaisa: Number(taxable),
      exemptAmountPaisa: Number(exempt),
      vatAmountPaisa: Number(vat),
      lineTotalPaisa: Number(lineTotal),
      cogsPaisa: Number(p.cogs),
      taxMode: p.item.taxMode,
    };
  });

  return {
    lines,
    grossSubtotalPaisa: Number(grossSubtotal),
    lineDiscountTotalPaisa: Number(lineDiscountTotal),
    invoiceDiscountPaisa: Number(cappedInvoiceDisc),
    totalDiscountPaisa: Number(lineDiscountTotal + cappedInvoiceDisc),
    taxableSubtotalPaisa: Number(taxableSubtotal),
    exemptSubtotalPaisa: Number(exemptSubtotal),
    vatTotalPaisa: Number(vatTotal),
    grandTotalPaisa: Number(grandTotal),
    totalCogsPaisa: Number(totalCogs),
  };
}

export interface AccountLedgerSummary {
  accountId: string;
  code: string;
  name: string;
  nameNe?: string | null;
  type: AccountType;
  subType?: string | null;
  debitTotalPaisa: number;
  creditTotalPaisa: number;
}

export interface FinancialStatementsResult {
  trialBalance: {
    rows: Array<
      AccountLedgerSummary & {
        debitBalancePaisa: number;
        creditBalancePaisa: number;
        normalBalancePaisa: number;
      }
    >;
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
}

export function computeFinancialStatements(
  accounts: readonly AccountLedgerSummary[]
): FinancialStatementsResult {
  let tbTotalDebit = 0n;
  let tbTotalCredit = 0n;

  const tbRows = accounts.map((acc) => {
    const d = BigInt(Math.trunc(acc.debitTotalPaisa));
    const c = BigInt(Math.trunc(acc.creditTotalPaisa));
    const netDebit = d > c ? d - c : 0n;
    const netCredit = c > d ? c - d : 0n;
    tbTotalDebit += netDebit;
    tbTotalCredit += netCredit;

    const isDebitNormal = acc.type === "ASSET" || acc.type === "EXPENSE";
    const normalBalance = isDebitNormal ? d - c : c - d;

    return {
      ...acc,
      debitBalancePaisa: Number(netDebit),
      creditBalancePaisa: Number(netCredit),
      normalBalancePaisa: Number(normalBalance),
    };
  });

  const revenueAccounts = tbRows
    .filter((r) => r.type === "INCOME" && r.normalBalancePaisa !== 0)
    .map((r) => ({ code: r.code, name: r.name, amountPaisa: r.normalBalancePaisa }));

  const cogsAccounts = tbRows
    .filter((r) => r.type === "EXPENSE" && r.subType === "COGS" && r.normalBalancePaisa !== 0)
    .map((r) => ({ code: r.code, name: r.name, amountPaisa: r.normalBalancePaisa }));

  const operatingExpenseAccounts = tbRows
    .filter((r) => r.type === "EXPENSE" && r.subType !== "COGS" && r.normalBalancePaisa !== 0)
    .map((r) => ({ code: r.code, name: r.name, amountPaisa: r.normalBalancePaisa }));

  const totalRevenue = revenueAccounts.reduce((s, r) => s + BigInt(r.amountPaisa), 0n);
  const totalCogs = cogsAccounts.reduce((s, r) => s + BigInt(r.amountPaisa), 0n);
  const grossProfit = totalRevenue - totalCogs;
  const totalOpEx = operatingExpenseAccounts.reduce((s, r) => s + BigInt(r.amountPaisa), 0n);
  const netProfit = grossProfit - totalOpEx;

  const assets = tbRows
    .filter((r) => r.type === "ASSET" && r.normalBalancePaisa !== 0)
    .map((r) => ({ code: r.code, name: r.name, amountPaisa: r.normalBalancePaisa }));
  const liabilities = tbRows
    .filter((r) => r.type === "LIABILITY" && r.normalBalancePaisa !== 0)
    .map((r) => ({ code: r.code, name: r.name, amountPaisa: r.normalBalancePaisa }));
  const equity = tbRows
    .filter((r) => r.type === "EQUITY" && r.normalBalancePaisa !== 0)
    .map((r) => ({ code: r.code, name: r.name, amountPaisa: r.normalBalancePaisa }));

  const totalAssets = assets.reduce((s, r) => s + BigInt(r.amountPaisa), 0n);
  const totalLiabilities = liabilities.reduce((s, r) => s + BigInt(r.amountPaisa), 0n);
  const totalEquity = equity.reduce((s, r) => s + BigInt(r.amountPaisa), 0n);
  const totalLiabAndEq = totalLiabilities + totalEquity + netProfit;

  return {
    trialBalance: {
      rows: tbRows,
      totalDebitBalancePaisa: Number(tbTotalDebit),
      totalCreditBalancePaisa: Number(tbTotalCredit),
      isBalanced: tbTotalDebit === tbTotalCredit,
    },
    profitAndLoss: {
      revenueAccounts,
      cogsAccounts,
      operatingExpenseAccounts,
      totalRevenuePaisa: Number(totalRevenue),
      totalCogsPaisa: Number(totalCogs),
      grossProfitPaisa: Number(grossProfit),
      totalOperatingExpensesPaisa: Number(totalOpEx),
      netProfitPaisa: Number(netProfit),
    },
    balanceSheet: {
      assets,
      liabilities,
      equity,
      currentPeriodNetProfitPaisa: Number(netProfit),
      totalAssetsPaisa: Number(totalAssets),
      totalLiabilitiesAndEquityPaisa: Number(totalLiabAndEq),
      isBalanced: totalAssets === totalLiabAndEq,
    },
  };
}

export interface SackSplitInput {
  originalQty: number;                  // e.g. 2 sacks
  originalWeightPerUnitGrams: number;   // e.g. 50000 (50 kg)
  originalCostPerUnitPaisa: number;     // e.g. 420000 (Rs. 4,200 per 50 kg sack)
  targetPackageWeightGrams: number;     // e.g. 5000 (5 kg packet)
  expectedShrinkageBps: number;         // e.g. 100 (1.00% cleaning/moisture loss)
  packagingCostPerPackPaisa: number;    // e.g. 1500 (Rs. 15 per pouch)
  targetMarginBps?: number;             // e.g. 1500 (15.00% gross margin)
  overrideSellingPricePaisa?: number;   // optional custom retail price per packet
}

export interface SackSplitResult {
  totalOriginalWeightGrams: number;
  shrinkageWeightGrams: number;
  usableWeightGrams: number;
  numberOfPackages: number;
  allocatedWeightGrams: number;
  remainingWeightGrams: number;
  totalBulkCostPaisa: number;
  allocatedBulkCostPaisa: number;
  remainingBulkValuePaisa: number;
  totalPackagingCostPaisa: number;
  effectiveUnitCostPaisa: number;
  suggestedSellingPricePaisa: number;
  projectedRevenuePaisa: number;
  projectedGrossProfitPaisa: number;
  grossMarginBps: number;
}

export function calculateSackSplit(input: SackSplitInput): SackSplitResult {
  const qty = BigInt(Math.max(1, Math.trunc(input.originalQty)));
  const unitWeight = BigInt(Math.max(1, Math.trunc(input.originalWeightPerUnitGrams)));
  const unitCost = BigInt(Math.max(0, Math.trunc(input.originalCostPerUnitPaisa)));
  const targetWeight = BigInt(Math.max(1, Math.trunc(input.targetPackageWeightGrams)));
  const shrinkBps = BigInt(Math.min(5000, Math.max(0, Math.trunc(input.expectedShrinkageBps))));
  const packCost = BigInt(Math.max(0, Math.trunc(input.packagingCostPerPackPaisa)));
  const marginBps = BigInt(Math.min(9000, Math.max(0, Math.trunc(input.targetMarginBps ?? 1500))));

  const totalWeight = qty * unitWeight;
  const shrinkage = divRoundHalfUp(totalWeight * shrinkBps, 10000n);
  const usableWeight = totalWeight - shrinkage;

  const numPacks = usableWeight / targetWeight;
  const allocatedWeight = numPacks * targetWeight;
  const remainingWeight = usableWeight - allocatedWeight;

  const totalBulkCost = qty * unitCost;
  // Shrinkage loss is absorbed across usable weight so inventory cost stays conservative & truthful
  const allocatedBulkCost =
    usableWeight > 0n ? divRoundHalfUp(totalBulkCost * allocatedWeight, usableWeight) : 0n;
  const remainingBulkValue = totalBulkCost - allocatedBulkCost;

  const totalPackCost = numPacks * packCost;
  const totalPackagedCost = allocatedBulkCost + totalPackCost;
  const effectiveUnitCost = numPacks > 0n ? divRoundHalfUp(totalPackagedCost, numPacks) : 0n;

  let sellingPrice: bigint;
  if (input.overrideSellingPricePaisa && input.overrideSellingPricePaisa > 0) {
    sellingPrice = BigInt(Math.trunc(input.overrideSellingPricePaisa));
  } else {
    // SellingPrice = Cost / (1 - Margin) => Cost * 10000 / (10000 - marginBps), rounded up to nearest Rs. 1 (100 paisa)
    const rawPrice = divRoundHalfUp(effectiveUnitCost * 10000n, 10000n - marginBps);
    sellingPrice = ((rawPrice + 99n) / 100n) * 100n;
  }

  const projectedRevenue = numPacks * sellingPrice;
  const projectedProfit = projectedRevenue - totalPackagedCost;
  const actualMarginBps =
    projectedRevenue > 0n ? divRoundHalfUp(projectedProfit * 10000n, projectedRevenue) : 0n;

  return {
    totalOriginalWeightGrams: Number(totalWeight),
    shrinkageWeightGrams: Number(shrinkage),
    usableWeightGrams: Number(usableWeight),
    numberOfPackages: Number(numPacks),
    allocatedWeightGrams: Number(allocatedWeight),
    remainingWeightGrams: Number(remainingWeight),
    totalBulkCostPaisa: Number(totalBulkCost),
    allocatedBulkCostPaisa: Number(allocatedBulkCost),
    remainingBulkValuePaisa: Number(remainingBulkValue),
    totalPackagingCostPaisa: Number(totalPackCost),
    effectiveUnitCostPaisa: Number(effectiveUnitCost),
    suggestedSellingPricePaisa: Number(sellingPrice),
    projectedRevenuePaisa: Number(projectedRevenue),
    projectedGrossProfitPaisa: Number(projectedProfit),
    grossMarginBps: Number(actualMarginBps),
  };
}

export function calculateExpectedCashClosing(params: {
  openingCashPaisa: number;
  cashSalesPaisa: number;
  cashInPaisa: number;
  cashExpensesPaisa: number;
  cashOutPaisa: number;
}): number {
  const total =
    BigInt(Math.trunc(params.openingCashPaisa)) +
    BigInt(Math.trunc(params.cashSalesPaisa)) +
    BigInt(Math.trunc(params.cashInPaisa)) -
    BigInt(Math.trunc(params.cashExpensesPaisa)) -
    BigInt(Math.trunc(params.cashOutPaisa));
  return Number(total);
}

/**
 * Transparent, documented VyaparOS Business Trust Score (0–100):
 * - 50 pts: Bayesian-smoothed customer rating ((count * avg + 5 * 4.0) / (count + 5)) / 5 * 50
 * - 20 pts: Verified purchase review ratio (verifiedReviews / totalReviews * 20)
 * - 20 pts: Regulatory & Tax License compliance ratio (activeValidLicenses / totalTrackedLicenses * 20)
 * - 10 pts: Merchant responsiveness ratio (respondedReviews / totalReviews * 10)
 */
export function calculateBusinessTrustScore(params: {
  ratings: readonly number[];
  verifiedCount: number;
  respondedCount: number;
  activeLicensesCount: number;
  totalLicensesCount: number;
}): {
  totalScore: number;
  averageRating: number;
  breakdown: {
    ratingComponent: number;
    verifiedComponent: number;
    complianceComponent: number;
    responseComponent: number;
  };
} {
  const count = params.ratings.length;
  const sumRatings = params.ratings.reduce((a, b) => a + b, 0);
  const averageRating = count > 0 ? Number((sumRatings / count).toFixed(2)) : 0;

  const bayesianAvg = (sumRatings + 5 * 4.0) / (count + 5);
  const ratingComponent = Math.round((bayesianAvg / 5) * 50);
  const verifiedComponent =
    count > 0 ? Math.round((Math.min(params.verifiedCount, count) / count) * 20) : 10;
  const complianceComponent =
    params.totalLicensesCount > 0
      ? Math.round(
          (Math.min(params.activeLicensesCount, params.totalLicensesCount) /
            params.totalLicensesCount) *
            20
        )
      : 10;
  const responseComponent =
    count > 0 ? Math.round((Math.min(params.respondedCount, count) / count) * 10) : 5;

  const totalScore = Math.min(
    100,
    Math.max(0, ratingComponent + verifiedComponent + complianceComponent + responseComponent)
  );

  return {
    totalScore,
    averageRating,
    breakdown: {
      ratingComponent,
      verifiedComponent,
      complianceComponent,
      responseComponent,
    },
  };
}
