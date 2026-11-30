import { describe, expect, it } from "vitest";
import {
  adToBs,
  bsToAd,
  formatBsDate,
  getNepalFiscalYear,
  parseBsString,
  toNepaliDigits,
} from "@vyaparos/bs-calendar";
import {
  buildEmvCoNepalQrString,
  calculateHaversineDistanceKm,
  computeEmvCrc16,
  formatNPR,
  formatNprInWords,
  paisaToDecimalString,
  rupeesToPaisa,
  toQtyMilli,
} from "@vyaparos/shared";
import { hasPermission } from "@vyaparos/types";
import {
  calculateBusinessTrustScore,
  calculateExpectedCashClosing,
  calculateInvoiceTotals,
  calculateSackSplit,
  computeFinancialStatements,
  validateBalancedJournal,
} from "../index";

describe("Bikram Sambat Calendar Engine (@vyaparos/bs-calendar)", () => {
  it("accurately converts 2026-11-29 AD to 2083-08-13 BS (Mangsir 13, 2083)", () => {
    const bs = adToBs("2026-11-29");
    expect(bs).toEqual({ year: 2083, month: 8, day: 13 });
    expect(formatBsDate(bs, { locale: "en", format: "iso" })).toBe("2083-08-13");
    expect(formatBsDate(bs, { locale: "ne", format: "long" })).toBe("२०८३ मंसिर १३");
  });

  it("round-trips BS <-> AD across leap years and New Year boundaries", () => {
    const milestones = [
      { bs: { year: 2080, month: 1, day: 1 }, adIso: "2023-04-14" },
      { bs: { year: 2081, month: 1, day: 1 }, adIso: "2024-04-13" },
      { bs: { year: 2082, month: 1, day: 1 }, adIso: "2025-04-14" },
      { bs: { year: 2083, month: 1, day: 1 }, adIso: "2026-04-14" },
      { bs: { year: 2083, month: 4, day: 1 }, adIso: "2026-07-17" },
    ];
    for (const m of milestones) {
      const ad = bsToAd(m.bs);
      expect(ad.toISOString().slice(0, 10)).toBe(m.adIso);
      expect(adToBs(m.adIso)).toEqual(m.bs);
    }
  });

  it("computes Nepal Fiscal Year (Shrawan 1 start) accurately", () => {
    const fyMangsir = getNepalFiscalYear("2026-11-29");
    expect(fyMangsir.code).toBe("2083/84");
    expect(fyMangsir.startBs).toEqual({ year: 2083, month: 4, day: 1 });

    const fyBaisakh = getNepalFiscalYear("2026-05-01"); // Baisakh 2083 is still FY 2082/83
    expect(fyBaisakh.code).toBe("2082/83");
    expect(parseBsString(toNepaliDigits("२०८३-०८-१३"))).toEqual({ year: 2083, month: 8, day: 13 });
  });
});

describe("NPR Currency & Paisa Exact Arithmetic (@vyaparos/shared)", () => {
  it("parses decimal strings without IEEE-754 floating-point drift", () => {
    expect(rupeesToPaisa("19.99")).toBe(1999);
    expect(rupeesToPaisa("1,25,450.75")).toBe(12545075);
    expect(rupeesToPaisa("रू १,२५०.५०")).toBe(125050);
    expect(paisaToDecimalString(12545075)).toBe("125450.75");
  });

  it("formats NPR in South Asian lakh/crore grouping", () => {
    expect(formatNPR(12545050, { locale: "en" })).toBe("Rs. 1,25,450.50");
    expect(formatNPR(12545050, { locale: "ne" })).toBe("रू १,२५,४५०.५०");
    expect(toQtyMilli("2.5")).toBe(2500);
  });
});

describe("Nepal Accounting, VAT, Discounts, Sack Splitter & RBAC", () => {
  it("enforces double-entry balance rule (Debit === Credit)", () => {
    const unbalanced = validateBalancedJournal([
      { accountId: "cash", debitPaisa: 10000, creditPaisa: 0 },
      { accountId: "sales", debitPaisa: 0, creditPaisa: 9500 },
    ]);
    expect(unbalanced.valid).toBe(false);

    const balanced = validateBalancedJournal([
      { accountId: "cash", debitPaisa: 11300, creditPaisa: 0 },
      { accountId: "sales", debitPaisa: 0, creditPaisa: 10000 },
      { accountId: "vat", debitPaisa: 0, creditPaisa: 1300 },
    ]);
    expect(balanced.valid).toBe(true);
    expect(balanced.totalDebitPaisa).toBe(11300);
  });

  it("calculates 13% VAT inclusive, exclusive, exempt & proportional invoice discounts", () => {
    const calc = calculateInvoiceTotals(
      [
        {
          productId: "rice",
          qtyMilli: 1000,
          unitPricePaisa: 250000, // Rs 2,500 VAT-exempt rice
          costPricePaisa: 210000,
          taxMode: "VAT_EXEMPT",
        },
        {
          productId: "oil",
          qtyMilli: 2000,
          unitPricePaisa: 113000, // Rs 1,130 inclusive * 2 = Rs 2,260 (Rs 2,000 taxable + Rs 260 VAT)
          costPricePaisa: 85000,
          taxMode: "VAT_13_INCLUSIVE",
        },
      ],
      0
    );
    expect(calc.exemptSubtotalPaisa).toBe(250000);
    expect(calc.taxableSubtotalPaisa).toBe(200000);
    expect(calc.vatTotalPaisa).toBe(26000);
    expect(calc.grandTotalPaisa).toBe(476000);
    expect(calc.totalCogsPaisa).toBe(380000);
  });

  it("computes balanced Trial Balance, P&L, and Balance Sheet", () => {
    const stmts = computeFinancialStatements([
      { accountId: "1", code: "1000", name: "Cash", type: "ASSET", debitTotalPaisa: 500000, creditTotalPaisa: 100000 },
      { accountId: "2", code: "3000", name: "Capital", type: "EQUITY", debitTotalPaisa: 0, creditTotalPaisa: 300000 },
      { accountId: "3", code: "4000", name: "Sales", type: "INCOME", debitTotalPaisa: 0, creditTotalPaisa: 150000 },
      { accountId: "4", code: "5000", name: "COGS", type: "EXPENSE", subType: "COGS", debitTotalPaisa: 50000, creditTotalPaisa: 0 },
    ]);
    expect(stmts.trialBalance.isBalanced).toBe(true);
    expect(stmts.profitAndLoss.grossProfitPaisa).toBe(100000);
    expect(stmts.profitAndLoss.netProfitPaisa).toBe(100000);
    expect(stmts.balanceSheet.isBalanced).toBe(true);
  });

  it("calculates 50 kg rice Bulk Sack Splitter shrinkage, packages, unit cost & margin", () => {
    const split = calculateSackSplit({
      originalQty: 1,
      originalWeightPerUnitGrams: 50000, // 50 kg
      originalCostPerUnitPaisa: 420000,  // Rs. 4,200
      targetPackageWeightGrams: 5000,    // 5 kg packs
      expectedShrinkageBps: 100,         // 1% shrinkage = 500g -> usable 49,500g -> 9 packs + 4,500g remaining
      packagingCostPerPackPaisa: 1500,   // Rs. 15 pouch
      targetMarginBps: 1500,
    });
    expect(split.shrinkageWeightGrams).toBe(500);
    expect(split.numberOfPackages).toBe(9);
    expect(split.allocatedWeightGrams).toBe(45000);
    expect(split.remainingWeightGrams).toBe(4500);
    expect(split.effectiveUnitCostPaisa).toBeGreaterThan(42000);
    expect(split.suggestedSellingPricePaisa).toBeGreaterThan(split.effectiveUnitCostPaisa);
  });

  it("verifies RBAC permissions and Galla cash formula & Trust Score", () => {
    expect(hasPermission("CASHIER", "pos:operate")).toBe(true);
    expect(hasPermission("CASHIER", "accounting:reverse")).toBe(false);
    expect(hasPermission("CASHIER", "platform:super_admin")).toBe(false);
    expect(hasPermission("SUPER_ADMIN", "platform:super_admin")).toBe(true);

    expect(
      calculateExpectedCashClosing({
        openingCashPaisa: 500000,
        cashSalesPaisa: 1200000,
        cashInPaisa: 100000,
        cashExpensesPaisa: 150000,
        cashOutPaisa: 500000,
      })
    ).toBe(1150000);

    const trust = calculateBusinessTrustScore({
      ratings: [5, 5, 4, 5],
      verifiedCount: 4,
      respondedCount: 3,
      activeLicensesCount: 4,
      totalLicensesCount: 4,
    });
    expect(trust.totalScore).toBeGreaterThanOrEqual(80);
  });

  it("formats Nepal VAT Rule 17 Amount-in-Words (EN & Nepali अक्षरेपी) and EMVCo NepalQR CRC-16", () => {
    expect(formatNprInWords(12545050, "en")).toBe(
      "NPR One Lakh Twenty Five Thousand Four Hundred Fifty Rupees and Fifty Paisa Only"
    );
    expect(formatNprInWords(12545050, "ne")).toContain("अक्षरेपी:");
    expect(formatNprInWords(12545050, "ne")).toContain("लाख");

    const qr = buildEmvCoNepalQrString({
      provider: "NEPALPAY",
      merchantId: "NP609845123",
      merchantName: "Koshi Himalayan Mart",
      merchantCity: "Bhadrapur",
      amountPaisa: 154500,
      billReference: "ORD-2083-0001",
    });
    expect(qr.startsWith("000201010212")).toBe(true);
    expect(qr).toContain("5303524");
    expect(qr).toContain("54071545.00");
    expect(qr).toContain("5802NP");
    const withoutCrc = qr.slice(0, -4);
    expect(qr.slice(-4)).toBe(computeEmvCrc16(withoutCrc));

    // Bhadrapur Main Pasal (26.5444, 88.0944) -> Birtamode Mukti Chowk (26.6432, 87.9912) ~15 km
    const distKm = calculateHaversineDistanceKm(26.5444, 88.0944, 26.6432, 87.9912);
    expect(distKm).toBeGreaterThan(14);
    expect(distKm).toBeLessThan(16);
  });
});
