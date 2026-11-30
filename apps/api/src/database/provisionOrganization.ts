import type { Prisma } from "@prisma/client";
import { getNepalFiscalYear } from "@vyaparos/bs-calendar";
import { DEFAULT_SAAS_PLANS, type SubscriptionTier } from "@vyaparos/types";

export const DEFAULT_NEPAL_CHART_OF_ACCOUNTS = [
  { code: "1000", name: "Cash in Hand (Galla)", nameNe: "गल्ला नगद मौज्दात", type: "ASSET", subType: "CASH" },
  { code: "1010", name: "Bank Accounts (NRB Licensed)", nameNe: "बैंक खाता मौज्दात", type: "ASSET", subType: "BANK" },
  { code: "1020", name: "Digital Wallets (eSewa/Khalti/Fonepay)", nameNe: "डिजिटल वालेट मौज्दात", type: "ASSET", subType: "WALLET" },
  { code: "1100", name: "Accounts Receivable (Customer Khata)", nameNe: "आसामी उधारो लेना", type: "ASSET", subType: "AR" },
  { code: "1200", name: "Merchandise Inventory", nameNe: "गोदाम सामान मौज्दात", type: "ASSET", subType: "INVENTORY" },
  { code: "1300", name: "VAT Input Receivable (13%)", nameNe: "खरिद भ्याट प्राप्य", type: "ASSET", subType: "VAT_RECEIVABLE" },
  { code: "1500", name: "Store Fixtures & Equipment", nameNe: "पसल फर्निचर तथा उपकरण", type: "ASSET", subType: "FIXED_ASSET" },
  { code: "2000", name: "Accounts Payable (Supplier Khata)", nameNe: "साहु भुक्तानी तिर्नुपर्ने", type: "LIABILITY", subType: "AP" },
  { code: "2100", name: "VAT Payable (13% IRD)", nameNe: "बिक्री भ्याट तिर्नुपर्ने", type: "LIABILITY", subType: "VAT_PAYABLE" },
  { code: "2200", name: "Business Loans & Overdraft", nameNe: "व्यवसायिक कर्जा", type: "LIABILITY", subType: "LOAN" },
  { code: "3000", name: "Owner Capital", nameNe: "धनीको पूँजी", type: "EQUITY", subType: "CAPITAL" },
  { code: "3100", name: "Retained Earnings", nameNe: "सञ्चित मुनाफा", type: "EQUITY", subType: "RETAINED_EARNINGS" },
  { code: "4000", name: "Sales Revenue", nameNe: "बिक्री आम्दानी", type: "INCOME", subType: "SALES" },
  { code: "4100", name: "Other Business Income", nameNe: "अन्य आम्दानी", type: "INCOME", subType: "OTHER_INCOME" },
  { code: "5000", name: "Cost of Goods Sold (Purchases)", nameNe: "बिक्री सामानको लागत", type: "EXPENSE", subType: "COGS" },
  { code: "5100", name: "Shop & Godown Rent", nameNe: "पसल तथा गोदाम भाडा", type: "EXPENSE", subType: "RENT" },
  { code: "5200", name: "Staff Salaries & Allowances", nameNe: "कर्मचारी तलब भत्ता", type: "EXPENSE", subType: "SALARIES" },
  { code: "5300", name: "NEA Electricity & Internet", nameNe: "बिजुली तथा इन्टरनेट", type: "EXPENSE", subType: "ELECTRICITY" },
  { code: "5400", name: "Transportation & Delivery", nameNe: "ढुवानी खर्च", type: "EXPENSE", subType: "TRANSPORT" },
  { code: "5500", name: "Packaging & Sack Splitting", nameNe: "प्याकेजिङ खर्च", type: "EXPENSE", subType: "PACKAGING" },
  { code: "5600", name: "Tea, Hospitality & General Operating", nameNe: "चिया खाजा तथा विविध खर्च", type: "EXPENSE", subType: "OPEX" },
] as const;

export const DEFAULT_UNITS = [
  { name: "Piece", symbol: "pcs", baseMultiplierMilli: 1000 },
  { name: "Kilogram", symbol: "kg", baseMultiplierMilli: 1000 },
  { name: "Packet", symbol: "pkt", baseMultiplierMilli: 1000 },
  { name: "Liter", symbol: "ltr", baseMultiplierMilli: 1000 },
  { name: "Carton", symbol: "ctn", baseMultiplierMilli: 1000 },
  { name: "50kg Sack", symbol: "sack", baseMultiplierMilli: 50000 },
] as const;

export const DEFAULT_CATEGORIES = [
  { name: "Rice, Grains & Pulses", nameNe: "चामल, दाल तथा खाद्यान्न", description: "Staple grains, pulses, beaten rice & flour" },
  { name: "Cooking Oil, Ghee & Spices", nameNe: "तेल, घिउ र मसला", description: "Mustard oil, sunflower oil, dairy ghee & masala" },
  { name: "Noodles, Snacks & Biscuits", nameNe: "चाउचाउ, बिस्कुट र खाजा", description: "Packaged FMCG snacks and beverages" },
  { name: "Dairy, Tea & Beverages", nameNe: "दुग्ध, चिया तथा पेय", description: "Ilam tea, milk powder, juices & cold drinks" },
  { name: "Household & Personal Care", nameNe: "घरायसी तथा सरसफाइ", description: "Soap, detergent, toothpaste & daily essentials" },
  { name: "Electronics & Accessories", nameNe: "इलेक्ट्रोनिक्स र सामग्री", description: "LED bulbs, chargers, torches & appliances" },
] as const;

export async function provisionOrganizationDefaults(
  tx: Prisma.TransactionClient,
  params: {
    organizationId: string;
    mainBranchId: string;
    tier?: SubscriptionTier;
  }
) {
  const fy = getNepalFiscalYear(new Date("2026-11-29T00:00:00.000Z"));
  const tier = params.tier ?? "GROWTH";
  const plan = DEFAULT_SAAS_PLANS[tier];

  await tx.businessSetting.upsert({
    where: { organizationId: params.organizationId },
    update: {},
    create: {
      organizationId: params.organizationId,
      invoicePrefix: `INV-${fy.code.slice(0, 4)}`,
      purchasePrefix: `PUR-${fy.code.slice(0, 4)}`,
    },
  });

  await tx.warehouse.upsert({
    where: { organizationId_code: { organizationId: params.organizationId, code: "WH-MAIN" } },
    update: {},
    create: {
      organizationId: params.organizationId,
      branchId: params.mainBranchId,
      name: "Main Store Godown",
      code: "WH-MAIN",
      isDefault: true,
    },
  });

  await tx.fiscalYear.upsert({
    where: { organizationId_code: { organizationId: params.organizationId, code: fy.code } },
    update: {},
    create: {
      organizationId: params.organizationId,
      code: fy.code,
      startDate: fy.startAd,
      endDate: fy.endAd,
      isClosed: false,
    },
  });

  await tx.account.createMany({
    skipDuplicates: true,
    data: DEFAULT_NEPAL_CHART_OF_ACCOUNTS.map((acc) => ({
      organizationId: params.organizationId,
      code: acc.code,
      name: acc.name,
      nameNe: acc.nameNe,
      type: acc.type,
      subType: acc.subType,
      isSystem: true,
    })),
  });

  await tx.unit.createMany({
    skipDuplicates: true,
    data: DEFAULT_UNITS.map((unit) => ({
      organizationId: params.organizationId,
      ...unit,
    })),
  });

  await tx.category.createMany({
    skipDuplicates: true,
    data: DEFAULT_CATEGORIES.map((cat) => ({
      organizationId: params.organizationId,
      ...cat,
    })),
  });

  const integrations = [
    { provider: "FONEPAY", category: "PAYMENT", mode: "SANDBOX", isEnabled: true },
    { provider: "ESEWA", category: "PAYMENT", mode: "SANDBOX", isEnabled: true },
    { provider: "KHALTI", category: "PAYMENT", mode: "SANDBOX", isEnabled: true },
    { provider: "CONNECT_IPS", category: "PAYMENT", mode: "SANDBOX", isEnabled: true },
    { provider: "IRD_CBMS", category: "TAX", mode: "SANDBOX", isEnabled: true },
    { provider: "GMAIL_SMTP", category: "NOTIFICATION", mode: "LIVE", isEnabled: true },
  ];

  await tx.integration.createMany({
    skipDuplicates: true,
    data: integrations.map((intg) => ({
      organizationId: params.organizationId,
      ...intg,
      configJson: JSON.stringify({
        note: "Configure verified merchant credentials before enabling LIVE digital settlements.",
      }),
    })),
  });

  const existingSub = await tx.subscription.findFirst({
    where: { organizationId: params.organizationId, status: "ACTIVE" },
  });
  if (!existingSub) {
    await tx.subscription.create({
      data: {
        organizationId: params.organizationId,
        tier: plan.tier,
        status: "ACTIVE",
        billingCycle: "ANNUAL",
        maxUsers: plan.maxUsers,
        maxBranches: plan.maxBranches,
        maxProducts: plan.maxProducts,
        maxMonthlyInvoices: plan.maxMonthlyInvoices,
        storageMb: plan.storageMb,
        advancedReporting: plan.advancedReporting,
        apiAccess: plan.apiAccess,
        amountPaidPaisa: BigInt(plan.annualPricePaisa),
        startDate: new Date("2026-07-17T00:00:00.000Z"),
        endDate: new Date("2027-07-16T23:59:59.000Z"),
      },
    });
  }
}
