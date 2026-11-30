import bcrypt from "bcryptjs";
import { prisma, initDatabase } from "../src/database/prisma.js";
import { provisionOrganizationDefaults } from "../src/database/provisionOrganization.js";
import { calculateInvoiceTotals, validateBalancedJournal } from "@vyaparos/accounting";
import { PERMISSIONS } from "@vyaparos/types";

async function main() {
  await initDatabase();
  console.log("Seeding VyaparOS Nepal database (2083 Mangsir 13 / 2026-11-29)...");

  // Ensure canonical permissions exist in DB via single batch insert
  await prisma.permission.createMany({
    skipDuplicates: true,
    data: PERMISSIONS.map((permCode) => {
      const [mod] = permCode.split(":");
      return {
        code: permCode,
        module: mod ?? "general",
        description: `Permission for ${permCode}`,
      };
    }),
  });

  // Production guard: NEVER seed demo passwords or demo organizations in production unless ALLOW_DEMO_SEED=true
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_DEMO_SEED !== "true") {
    const adminEmail = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
    const adminInitialPassword = process.env.SUPER_ADMIN_INITIAL_PASSWORD?.trim();
    const adminPhone = (process.env.SUPER_ADMIN_PHONE?.trim() || "9851000001").replace(/^\+?977[-\s]?/, "");

    if (!adminEmail || !adminInitialPassword || adminInitialPassword.length < 10) {
      throw new Error(
        "[db:seed] REFUSED: Running db:seed in NODE_ENV=production without ALLOW_DEMO_SEED=true requires SUPER_ADMIN_EMAIL and SUPER_ADMIN_INITIAL_PASSWORD (min 10 chars) to bootstrap the platform administrator safely."
      );
    }

    const adminHash = await bcrypt.hash(adminInitialPassword, 12);
    await prisma.user.upsert({
      where: { email: adminEmail },
      update: {},
      create: {
        email: adminEmail,
        phone: adminPhone,
        passwordHash: adminHash,
        fullName: process.env.SUPER_ADMIN_FULL_NAME?.trim() || "Platform Super Admin",
        isSuperAdmin: true,
        isEmailVerified: true,
        mustChangePassword: true,
        preferredLocale: "en",
      },
    });
    console.log(
      `[db:seed] Production bootstrap complete: permissions synced and Super Admin (${adminEmail}) ensured with mustChangePassword=true.`
    );
    return;
  }

  // Check idempotency — skip if already seeded
  const existingOrg = await prisma.organization.findUnique({
    where: { slug: "koshi-himalayan-mart" },
  });
  if (existingOrg) {
    console.log("Demo organization already seeded. Skipping duplicate seed.");
    return;
  }

  const passwordHash = await bcrypt.hash("Vyapar@2083", 12);

  // 1. Users: Super Admin + Owner + Cashier + Accountant
  const superAdmin = await prisma.user.create({
    data: {
      email: "superadmin@vyaparos.com.np",
      phone: "9851000001",
      passwordHash,
      fullName: "Aarav Adhikari (Platform Admin)",
      isSuperAdmin: true,
      isEmailVerified: true,
      preferredLocale: "en",
    },
  });

  const owner = await prisma.user.create({
    data: {
      email: "ram@himalayankirana.com.np",
      phone: "9842611223",
      passwordHash,
      fullName: "Ram Prasad Sharma",
      isEmailVerified: true,
      preferredLocale: "en",
    },
  });

  const cashier = await prisma.user.create({
    data: {
      email: "sita@himalayankirana.com.np",
      phone: "9814922334",
      passwordHash,
      fullName: "Sita Rai (Counter Cashier)",
      isEmailVerified: true,
      preferredLocale: "ne",
    },
  });

  const accountant = await prisma.user.create({
    data: {
      email: "hari@himalayankirana.com.np",
      phone: "9841556677",
      passwordHash,
      fullName: "Hari Krishna Poudel (CA)",
      isEmailVerified: true,
      preferredLocale: "en",
    },
  });

  // 2. Primary Demo Organization: Koshi Himalayan Kirana & Wholesale Pvt. Ltd.
  const org = await prisma.organization.create({
    data: {
      name: "Koshi Himalayan Kirana & Wholesale",
      nameNe: "कोशी हिमालयन किराना तथा थोक भण्डार",
      slug: "koshi-himalayan-mart",
      businessType: "KIRANA_WHOLESALE_SUPERMARKET",
      panNumber: "609845213",
      vatNumber: "609845213",
      vatRegistered: true,
      irdCbmsEnabled: false,
      phone: "023-455128",
      email: "info@himalayankirana.com.np",
      address: "Bhadrapur-5, Mechi Highway Chowk",
      city: "Bhadrapur",
      province: "Koshi Province",
      fiscalYearCode: "2083/84",
    },
  });

  const bhadrapurBranch = await prisma.branch.create({
    data: {
      organizationId: org.id,
      name: "Bhadrapur Main Pasal (Jhapa)",
      nameNe: "भद्रपुर मुख्य पसल (झापा)",
      code: "BR-BDP",
      city: "Bhadrapur",
      address: "Mechi Chowk, Bhadrapur-5, Koshi",
      phone: "023-455128",
      latitude: 26.5444,
      longitude: 88.0944,
      deliveryRadiusKm: 15,
      deliveryAvailable: true,
      pickupAvailable: true,
      isMain: true,
    },
  });

  const ktmBranch = await prisma.branch.create({
    data: {
      organizationId: org.id,
      name: "Kathmandu New Road Wholesale",
      nameNe: "काठमाडौँ न्यूरोड थोक डिपो",
      code: "BR-KTM",
      city: "Kathmandu",
      address: "Makhan Tole, New Road, Kathmandu",
      phone: "01-4228910",
      latitude: 27.7041,
      longitude: 85.3076,
      deliveryRadiusKm: 12,
      deliveryAvailable: true,
      pickupAvailable: true,
      isMain: false,
    },
  });

  const pokharaBranch = await prisma.branch.create({
    data: {
      organizationId: org.id,
      name: "Pokhara Lakeside Mart",
      nameNe: "पोखरा लेकसाइड मार्ट",
      code: "BR-PKR",
      city: "Pokhara",
      address: "Baidam-6, Lakeside, Pokhara",
      phone: "061-462310",
      latitude: 28.2096,
      longitude: 83.9595,
      deliveryRadiusKm: 10,
      deliveryAvailable: true,
      pickupAvailable: true,
      isMain: false,
    },
  });

  await prisma.$transaction(async (tx) => {
    await provisionOrganizationDefaults(tx, {
      organizationId: org.id,
      mainBranchId: bhadrapurBranch.id,
      tier: "PROFESSIONAL",
    });
  });

  await prisma.membership.createMany({
    data: [
      { userId: owner.id, organizationId: org.id, branchId: bhadrapurBranch.id, role: "BUSINESS_OWNER" },
      { userId: cashier.id, organizationId: org.id, branchId: bhadrapurBranch.id, role: "CASHIER" },
      { userId: accountant.id, organizationId: org.id, branchId: null, role: "ACCOUNTANT" },
      { userId: superAdmin.id, organizationId: org.id, branchId: bhadrapurBranch.id, role: "SUPER_ADMIN" },
    ],
  });

  // Secondary Organization for Super Admin Multi-Tenant Visibility
  const org2 = await prisma.organization.create({
    data: {
      name: "Everest Medico & Daily Needs",
      nameNe: "एभरेष्ट मेडिको एण्ड डेली निड्स",
      slug: "everest-medico-biratnagar",
      businessType: "PHARMACY_AND_RETAIL",
      panNumber: "610239871",
      vatNumber: "610239871",
      vatRegistered: true,
      phone: "021-524890",
      email: "care@everestmedico.com.np",
      address: "Traffic Chowk, Biratnagar-9",
      city: "Biratnagar",
      province: "Koshi Province",
      fiscalYearCode: "2083/84",
    },
  });
  const org2Branch = await prisma.branch.create({
    data: {
      organizationId: org2.id,
      name: "Biratnagar Traffic Chowk Store",
      nameNe: "विराटनगर ट्राफिक चोक स्टोर",
      code: "BR-BRT",
      city: "Biratnagar",
      address: "Traffic Chowk, Biratnagar-9, Morang",
      phone: "021-524890",
      latitude: 26.4551,
      longitude: 87.2797,
      deliveryRadiusKm: 12,
      deliveryAvailable: true,
      pickupAvailable: true,
      isMain: true,
    },
  });
  await prisma.$transaction(async (tx) => {
    await provisionOrganizationDefaults(tx, {
      organizationId: org2.id,
      mainBranchId: org2Branch.id,
      tier: "STARTER",
    });
  });

  // Fetch accounts, categories, units for org 1
  const accounts = await prisma.account.findMany({ where: { organizationId: org.id } });
  const accByCode = Object.fromEntries(accounts.map((a) => [a.code, a]));
  const categories = await prisma.category.findMany({ where: { organizationId: org.id } });
  const catByName = Object.fromEntries(categories.map((c) => [c.name, c]));
  const units = await prisma.unit.findMany({ where: { organizationId: org.id } });
  const unitBySym = Object.fromEntries(units.map((u) => [u.symbol, u]));

  // Brands
  const brandNames = ["Thakali Agro", "CG Foods (Wai Wai)", "DDC Nepal", "Dhara / KL Dugar", "Ilam Gold Tea", "Unilever Nepal"];
  const brands: Record<string, string> = {};
  for (const bName of brandNames) {
    const b = await prisma.brand.create({ data: { organizationId: org.id, name: bName } });
    brands[bName] = b.id;
  }

  // Products (12 authentic Nepali retail & wholesale items, including bulk 50kg sack + 5kg retail pack for Sack Splitter!)
  const productSeeds = [
    {
      name: "Jira Masino Rice (50kg Bulk Sack)",
      nameNe: "जिरा मसिनो चामल (५० केजी बोरा)",
      sku: "RICE-JM-50KG",
      barcode: "8904001000018",
      cat: "Rice, Grains & Pulses",
      brand: "Thakali Agro",
      unit: "sack",
      purchase: 415000,
      selling: 465000,
      wholesale: 445000,
      weightGrams: 50000,
      minStockMilli: 8000,
      stockBdp: 24000,
      stockKtm: 40000,
      taxMode: "VAT_EXEMPT" as const,
      isFavorite: true,
      batch: "LOT-2083-A1",
      expiry: "2027-09-15",
    },
    {
      name: "Jira Masino Rice (5kg Family Pack)",
      nameNe: "जिरा मसिनो चामल (५ केजी प्याक)",
      sku: "RICE-JM-5KG",
      barcode: "8904001000025",
      cat: "Rice, Grains & Pulses",
      brand: "Thakali Agro",
      unit: "pkt",
      purchase: 43500,
      selling: 51000,
      wholesale: 48000,
      weightGrams: 5000,
      minStockMilli: 15000,
      stockBdp: 42000,
      stockKtm: 65000,
      taxMode: "VAT_EXEMPT" as const,
      isFavorite: true,
      batch: "LOT-2083-A2",
      expiry: "2027-09-15",
    },
    {
      name: "Mustang Rahar Dal (1kg)",
      nameNe: "मुस्ताङ रहर दाल (१ केजी)",
      sku: "DAL-RAHAR-1KG",
      barcode: "8904001000032",
      cat: "Rice, Grains & Pulses",
      brand: "Thakali Agro",
      unit: "kg",
      purchase: 19500,
      selling: 23500,
      wholesale: 21500,
      weightGrams: 1000,
      minStockMilli: 20000,
      stockBdp: 55000,
      stockKtm: 80000,
      taxMode: "VAT_EXEMPT" as const,
      isFavorite: true,
      batch: "LOT-2083-D4",
      expiry: "2027-06-20",
    },
    {
      name: "Dhara Pure Mustard Oil (1 Liter Pouch)",
      nameNe: "धारा शुद्ध तोरीको तेल (१ लिटर)",
      sku: "OIL-MUST-1L",
      barcode: "8904001000049",
      cat: "Cooking Oil, Ghee & Spices",
      brand: "Dhara / KL Dugar",
      unit: "ltr",
      purchase: 25500,
      selling: 29500,
      wholesale: 27800,
      weightGrams: 1000,
      minStockMilli: 25000,
      stockBdp: 72000,
      stockKtm: 120000,
      taxMode: "VAT_13_INCLUSIVE" as const,
      isFavorite: true,
      batch: "OIL-83-11",
      expiry: "2027-04-10",
    },
    {
      name: "DDC Pure Cow Ghee (1 Liter Jar)",
      nameNe: "डिडिसी शुद्ध गाईको घिउ (१ लिटर)",
      sku: "DDC-GHEE-1L",
      barcode: "8904001000056",
      cat: "Cooking Oil, Ghee & Spices",
      brand: "DDC Nepal",
      unit: "ltr",
      purchase: 108000,
      selling: 125000,
      wholesale: 118000,
      weightGrams: 1000,
      minStockMilli: 10000,
      stockBdp: 6000, // Low stock alert trigger!
      stockKtm: 18000,
      taxMode: "VAT_EXEMPT" as const,
      isFavorite: true,
      batch: "DDC-EXP-SOON",
      expiry: "2026-12-14", // Expiring within 15 days!
    },
    {
      name: "Wai Wai Chicken Instant Noodles (30 Pcs Carton)",
      nameNe: "वाइवाइ चाउचाउ (३० पिस कार्टुन)",
      sku: "WAI-CTN-30",
      barcode: "8904001000063",
      cat: "Noodles, Snacks & Biscuits",
      brand: "CG Foods (Wai Wai)",
      unit: "ctn",
      purchase: 58500,
      selling: 66000,
      wholesale: 62500,
      weightGrams: 2250,
      minStockMilli: 15000,
      stockBdp: 48000,
      stockKtm: 110000,
      taxMode: "VAT_13_INCLUSIVE" as const,
      isFavorite: true,
      batch: "WW-2083-09",
      expiry: "2027-05-01",
    },
    {
      name: "Wai Wai Quick Masala (Single Pack)",
      nameNe: "वाइवाइ क्विक मसला (१ प्याकेट)",
      sku: "WAI-SNGL-75G",
      barcode: "8904001000070",
      cat: "Noodles, Snacks & Biscuits",
      brand: "CG Foods (Wai Wai)",
      unit: "pkt",
      purchase: 1950,
      selling: 2500,
      wholesale: 2200,
      weightGrams: 75,
      minStockMilli: 50000,
      stockBdp: 180000,
      stockKtm: 250000,
      taxMode: "VAT_13_INCLUSIVE" as const,
      isFavorite: true,
      batch: "WW-2083-10",
      expiry: "2027-05-18",
    },
    {
      name: "Ilam Orthodox Gold CTC Tea (500g)",
      nameNe: "इलाम अर्थोडक्स गोल्ड चिया (५०० ग्राम)",
      sku: "TEA-ILAM-500G",
      barcode: "8904001000087",
      cat: "Dairy, Tea & Beverages",
      brand: "Ilam Gold Tea",
      unit: "pkt",
      purchase: 26000,
      selling: 34000,
      wholesale: 30500,
      weightGrams: 500,
      minStockMilli: 12000,
      stockBdp: 8000, // Low stock!
      stockKtm: 35000,
      taxMode: "VAT_13_INCLUSIVE" as const,
      isFavorite: true,
      batch: "ILM-83-K2",
      expiry: "2027-11-30",
    },
    {
      name: "Surf Excel Easy Wash Detergent (1kg)",
      nameNe: "सर्फ एक्सेल डिटर्जेन्ट पाउडर (१ केजी)",
      sku: "SURF-1KG",
      barcode: "8904001000094",
      cat: "Household & Personal Care",
      brand: "Unilever Nepal",
      unit: "pkt",
      purchase: 21000,
      selling: 25500,
      wholesale: 23500,
      weightGrams: 1000,
      minStockMilli: 15000,
      stockBdp: 34000,
      stockKtm: 50000,
      taxMode: "VAT_13_INCLUSIVE" as const,
      isFavorite: false,
      batch: "UL-2083-S4",
      expiry: "2028-02-01",
    },
    {
      name: "Lifebuoy Total Soap (4x100g Combo)",
      nameNe: "लाइफबोय साबुन (४ पिस प्याक)",
      sku: "SOAP-LB-4PK",
      barcode: "8904001000100",
      cat: "Household & Personal Care",
      brand: "Unilever Nepal",
      unit: "pkt",
      purchase: 14500,
      selling: 18000,
      wholesale: 16200,
      weightGrams: 400,
      minStockMilli: 15000,
      stockBdp: 11000, // Low stock!
      stockKtm: 40000,
      taxMode: "VAT_13_INCLUSIVE" as const,
      isFavorite: false,
      batch: "UL-2083-L2",
      expiry: "2028-01-15",
    },
    {
      name: "Emergency Rechargeable LED Bulb 12W",
      nameNe: "चार्जेबल इमर्जेन्सी एलइडी बल्ब १२ वाट",
      sku: "ELEC-LED-12W",
      barcode: "8904001000117",
      cat: "Electronics & Accessories",
      brand: "CG Foods (Wai Wai)",
      unit: "pcs",
      purchase: 42000,
      selling: 59000,
      wholesale: 51000,
      weightGrams: 220,
      minStockMilli: 10000,
      stockBdp: 22000,
      stockKtm: 30000,
      taxMode: "VAT_13_INCLUSIVE" as const,
      isFavorite: false,
      batch: "LED-2083-B1",
      expiry: "2029-12-31",
    },
  ];

  const createdProducts: Record<string, Awaited<ReturnType<typeof prisma.product.create>>> = {};
  let totalOpeningInventoryValuePaisa = 0n;

  for (const p of productSeeds) {
    const prod = await prisma.product.create({
      data: {
        organizationId: org.id,
        categoryId: catByName[p.cat]!.id,
        brandId: brands[p.brand],
        unitId: unitBySym[p.unit]!.id,
        name: p.name,
        nameNe: p.nameNe,
        sku: p.sku,
        barcode: p.barcode,
        purchasePricePaisa: BigInt(p.purchase),
        sellingPricePaisa: BigInt(p.selling),
        wholesalePricePaisa: BigInt(p.wholesale),
        wholesaleMinQtyMilli: 5000,
        minStockMilli: p.minStockMilli,
        weightGrams: p.weightGrams,
        taxMode: p.taxMode,
        isFavorite: p.isFavorite,
      },
    });
    createdProducts[p.sku] = prod;

    await prisma.barcode.create({
      data: {
        organizationId: org.id,
        productId: prod.id,
        code: p.barcode,
        isPrimary: true,
      },
    });

    // Stock in Bhadrapur & Kathmandu & Pokhara
    const stockBranches = [
      { branchId: bhadrapurBranch.id, qtyMilli: p.stockBdp },
      { branchId: ktmBranch.id, qtyMilli: p.stockKtm },
      { branchId: pokharaBranch.id, qtyMilli: Math.round(p.stockBdp / 2) },
    ];

    for (const sb of stockBranches) {
      await prisma.stock.create({
        data: {
          organizationId: org.id,
          branchId: sb.branchId,
          productId: prod.id,
          qtyMilli: sb.qtyMilli,
          avgCostPaisa: BigInt(p.purchase),
        },
      });
      await prisma.stockBatch.create({
        data: {
          organizationId: org.id,
          branchId: sb.branchId,
          productId: prod.id,
          batchNumber: p.batch,
          expiryDate: new Date(`${p.expiry}T00:00:00.000Z`),
          qtyMilli: sb.qtyMilli,
          costPricePaisa: BigInt(p.purchase),
        },
      });
      await prisma.stockMovement.create({
        data: {
          organizationId: org.id,
          branchId: sb.branchId,
          productId: prod.id,
          movementType: "OPENING",
          qtyChangeMilli: sb.qtyMilli,
          balanceAfterMilli: sb.qtyMilli,
          unitCostPaisa: BigInt(p.purchase),
          sourceType: "OPENING_BALANCE",
          reference: "OB-2083",
          notes: "Opening stock FY 2083/84",
          createdById: owner.id,
        },
      });

      totalOpeningInventoryValuePaisa += (BigInt(sb.qtyMilli) * BigInt(p.purchase)) / 1000n;
    }
  }

  // Customers & Digital Khata Parties
  const customerSeeds = [
    {
      name: "Bishal General Store (Wholesale Buyer)",
      nameNe: "विशाल जनरल स्टोर",
      phone: "9842677881",
      email: "bishal@store.com.np",
      panNumber: "604312980",
      address: "Chandragadhi-8, Jhapa",
      customerGroup: "WHOLESALE",
      creditLimitPaisa: 25000000n, // Rs. 2,50,000
      openingBalancePaisa: 4250000n, // Rs. 42,500 receivable
      loyaltyPoints: 480,
    },
    {
      name: "Anita Gurung",
      nameNe: "अनिता गुरुङ",
      phone: "9814099112",
      email: "anita.gurung@gmail.com",
      address: "Bhadrapur-4, Campus Mode",
      customerGroup: "VIP",
      creditLimitPaisa: 3000000n, // Rs. 30,000
      openingBalancePaisa: 685000n, // Rs. 6,850 receivable
      loyaltyPoints: 195,
    },
    {
      name: "Pathibhara Hotel & Lodge",
      nameNe: "पाथीभरा होटल एण्ड लज",
      phone: "9852633445",
      email: "accounts@pathibharahotel.com.np",
      panNumber: "607881234",
      address: "Birtamode-2, Mukti Chowk",
      customerGroup: "WHOLESALE",
      creditLimitPaisa: 15000000n, // Rs. 1,50,000
      openingBalancePaisa: 1840000n, // Rs. 18,400 receivable
      loyaltyPoints: 320,
    },
    {
      name: "Dipesh Rajbanshi",
      nameNe: "दिपेश राजवंशी",
      phone: "9804955661",
      email: "dipesh.rajbanshi@example.com.np",
      address: "Haldibari-2, Jhapa",
      customerGroup: "RETAIL",
      creditLimitPaisa: 1500000n,
      openingBalancePaisa: 0n,
      loyaltyPoints: 65,
    },
  ];

  const createdCustomers: Awaited<ReturnType<typeof prisma.customer.create>>[] = [];
  let totalOpeningArPaisa = 0n;

  for (const c of customerSeeds) {
    const cust = await prisma.customer.create({
      data: {
        organizationId: org.id,
        branchId: bhadrapurBranch.id,
        name: c.name,
        nameNe: c.nameNe,
        phone: c.phone,
        email: c.email,
        panNumber: c.panNumber,
        address: c.address,
        customerGroup: c.customerGroup,
        creditLimitPaisa: c.creditLimitPaisa,
        currentBalancePaisa: c.openingBalancePaisa,
        loyaltyPoints: c.loyaltyPoints,
      },
    });
    createdCustomers.push(cust);
    totalOpeningArPaisa += c.openingBalancePaisa;

    const party = await prisma.party.create({
      data: {
        organizationId: org.id,
        partyType: "CUSTOMER",
        customerId: cust.id,
        name: cust.name,
        phone: cust.phone,
        openingBalancePaisa: c.openingBalancePaisa,
        currentBalancePaisa: c.openingBalancePaisa,
      },
    });
    await prisma.creditLimit.create({
      data: {
        organizationId: org.id,
        partyId: party.id,
        limitPaisa: c.creditLimitPaisa,
        dueDays: 30,
      },
    });
    if (c.openingBalancePaisa > 0n) {
      await prisma.ledgerEntry.create({
        data: {
          organizationId: org.id,
          branchId: bhadrapurBranch.id,
          partyId: party.id,
          entryType: "OPENING",
          debitPaisa: c.openingBalancePaisa,
          creditPaisa: 0n,
          runningBalancePaisa: c.openingBalancePaisa,
          dueDate: new Date("2026-12-10T00:00:00.000Z"),
          referenceNumber: "OB-2083",
          narration: "Opening Khata receivable balance FY 2083/84",
          createdById: accountant.id,
          createdAt: new Date("2026-11-01T08:00:00.000Z"),
        },
      });
    }
  }

  // Suppliers & Supplier Khata
  const supplierSeeds = [
    {
      name: "Mechi Agro & Rice Mills Pvt. Ltd.",
      nameNe: "मेची एग्रो एण्ड राइस मिल्स",
      contactPerson: "Mohan Agrawal",
      phone: "9852670011",
      panNumber: "301994821",
      category: "GRAIN_MILL",
      address: "Duhabi Industrial Corridor, Sunsari",
      openingPayablePaisa: 8500000n, // Rs. 85,000 payable
    },
    {
      name: "Eastern FMCG Distributors Nepal",
      nameNe: "इस्टर्न एफएमसिजी डिस्ट्रिब्युटर्स",
      contactPerson: "Suresh Koirala",
      phone: "9852044123",
      panNumber: "304558129",
      category: "FMCG_DISTRIBUTOR",
      address: "Itahari-4, Koshi Highway",
      openingPayablePaisa: 4200000n, // Rs. 42,000 payable
    },
  ];

  const createdSuppliers: Awaited<ReturnType<typeof prisma.supplier.create>>[] = [];
  let totalOpeningApPaisa = 0n;

  for (const s of supplierSeeds) {
    const sup = await prisma.supplier.create({
      data: {
        organizationId: org.id,
        name: s.name,
        nameNe: s.nameNe,
        contactPerson: s.contactPerson,
        phone: s.phone,
        panNumber: s.panNumber,
        category: s.category,
        address: s.address,
        currentPayablePaisa: s.openingPayablePaisa,
      },
    });
    createdSuppliers.push(sup);
    totalOpeningApPaisa += s.openingPayablePaisa;

    const party = await prisma.party.create({
      data: {
        organizationId: org.id,
        partyType: "SUPPLIER",
        supplierId: sup.id,
        name: sup.name,
        phone: sup.phone,
        openingBalancePaisa: s.openingPayablePaisa,
        currentBalancePaisa: s.openingPayablePaisa,
      },
    });
    if (s.openingPayablePaisa > 0n) {
      await prisma.ledgerEntry.create({
        data: {
          organizationId: org.id,
          branchId: bhadrapurBranch.id,
          partyId: party.id,
          entryType: "OPENING",
          debitPaisa: 0n,
          creditPaisa: s.openingPayablePaisa,
          runningBalancePaisa: s.openingPayablePaisa,
          dueDate: new Date("2026-12-05T00:00:00.000Z"),
          referenceNumber: "OB-SUP-2083",
          narration: "Opening Supplier payable balance FY 2083/84",
          createdById: accountant.id,
          createdAt: new Date("2026-11-01T08:00:00.000Z"),
        },
      });
    }
  }

  // Post Balanced Opening Journal Entry (JV-2083-2001)
  const openingCashPaisa = 4500000n;   // Rs. 45,000 in Galla
  const openingBankPaisa = 68500000n;  // Rs. 6,85,000 in NIC Asia Bank
  const openingWalletPaisa = 8450000n; // Rs. 84,500 in eSewa/Fonepay merchant settlement
  const totalOpeningDebit =
    openingCashPaisa + openingBankPaisa + openingWalletPaisa + totalOpeningArPaisa + totalOpeningInventoryValuePaisa;
  const ownerCapitalPaisa = totalOpeningDebit - totalOpeningApPaisa;

  const openingLines = [
    { accountId: accByCode["1000"]!.id, debitPaisa: Number(openingCashPaisa), creditPaisa: 0, description: "Opening Galla Cash" },
    { accountId: accByCode["1010"]!.id, debitPaisa: Number(openingBankPaisa), creditPaisa: 0, description: "Opening NIC Asia Bank Balance" },
    { accountId: accByCode["1020"]!.id, debitPaisa: Number(openingWalletPaisa), creditPaisa: 0, description: "Opening Fonepay/eSewa Balance" },
    { accountId: accByCode["1100"]!.id, debitPaisa: Number(totalOpeningArPaisa), creditPaisa: 0, description: "Opening Customer Khata Receivables" },
    { accountId: accByCode["1200"]!.id, debitPaisa: Number(totalOpeningInventoryValuePaisa), creditPaisa: 0, description: "Opening Merchandise Inventory" },
    { accountId: accByCode["2000"]!.id, debitPaisa: 0, creditPaisa: Number(totalOpeningApPaisa), description: "Opening Supplier Payables" },
    { accountId: accByCode["3000"]!.id, debitPaisa: 0, creditPaisa: Number(ownerCapitalPaisa), description: "Owner Capital FY 2083/84" },
  ];

  const openingCheck = validateBalancedJournal(openingLines);
  if (!openingCheck.valid) {
    throw new Error(`Opening journal unbalanced: ${openingCheck.errors.join(", ")}`);
  }

  await prisma.journalEntry.create({
    data: {
      organizationId: org.id,
      branchId: bhadrapurBranch.id,
      entryNumber: "JV-2083-2001",
      fiscalYearCode: "2083/84",
      entryDate: new Date("2026-11-01T08:00:00.000Z"),
      sourceType: "OPENING",
      reference: "OB-2083",
      narration: "Opening Balances for Fiscal Year 2083/84 (Bhadrapur, Kathmandu & Pokhara)",
      totalDebitPaisa: BigInt(openingCheck.totalDebitPaisa),
      totalCreditPaisa: BigInt(openingCheck.totalCreditPaisa),
      createdById: accountant.id,
      lines: {
        create: openingLines.map((l) => ({
          accountId: l.accountId,
          debitPaisa: BigInt(l.debitPaisa),
          creditPaisa: BigInt(l.creditPaisa),
          description: l.description,
        })),
      },
    },
  });

  // Open Active Galla Cash Session for Today (2026-11-29 / 2083 Mangsir 13)
  let cashSalesTodayPaisa = 0n;
  const gallaSession = await prisma.cashSession.create({
    data: {
      organizationId: org.id,
      branchId: bhadrapurBranch.id,
      openedById: cashier.id,
      status: "OPEN",
      openingCashPaisa,
      expectedClosingPaisa: openingCashPaisa,
      notes: "Morning shift opened at 7:00 AM Mangsir 13, 2083",
      openedAt: new Date("2026-11-29T01:15:00.000Z"),
      movements: {
        create: {
          organizationId: org.id,
          branchId: bhadrapurBranch.id,
          movementType: "OPENING",
          amountPaisa: openingCashPaisa,
          reference: "SHIFT-2083-08-13",
          narration: "Opening cash float in Galla drawer",
          createdById: cashier.id,
          createdAt: new Date("2026-11-29T01:15:00.000Z"),
        },
      },
    },
  });

  // Seed 6 Realistic Sales Invoices across Past 6 Days + TODAY (2026-11-29) with balanced JournalEntries!
  const saleTemplates = [
    {
      seq: 1001,
      date: "2026-11-24T05:30:00.000Z",
      branch: bhadrapurBranch,
      customer: createdCustomers[0]!,
      isWholesale: true,
      method: "BANK_TRANSFER",
      items: [
        { sku: "RICE-JM-50KG", qtyMilli: 4000, price: 445000 },
        { sku: "WAI-CTN-30", qtyMilli: 5000, price: 62500 },
      ],
    },
    {
      seq: 1002,
      date: "2026-11-26T07:15:00.000Z",
      branch: ktmBranch,
      customer: null,
      isWholesale: false,
      method: "QR_FONEPAY",
      items: [
        { sku: "RICE-JM-5KG", qtyMilli: 3000, price: 51000 },
        { sku: "OIL-MUST-1L", qtyMilli: 4000, price: 29500 },
        { sku: "TEA-ILAM-500G", qtyMilli: 2000, price: 34000 },
      ],
    },
    {
      seq: 1003,
      date: "2026-11-28T09:40:00.000Z",
      branch: pokharaBranch,
      customer: createdCustomers[1]!,
      isWholesale: false,
      method: "WALLET_ESEWA",
      items: [
        { sku: "DDC-GHEE-1L", qtyMilli: 2000, price: 125000 },
        { sku: "DAL-RAHAR-1KG", qtyMilli: 3000, price: 23500 },
        { sku: "SURF-1KG", qtyMilli: 2000, price: 25500 },
      ],
    },
    {
      seq: 1004,
      date: "2026-11-29T03:20:00.000Z", // TODAY morning!
      branch: bhadrapurBranch,
      customer: null,
      isWholesale: false,
      method: "CASH",
      items: [
        { sku: "RICE-JM-5KG", qtyMilli: 2000, price: 51000 },
        { sku: "OIL-MUST-1L", qtyMilli: 2000, price: 29500 },
        { sku: "WAI-SNGL-75G", qtyMilli: 10000, price: 2500 },
      ],
    },
    {
      seq: 1005,
      date: "2026-11-29T05:50:00.000Z", // TODAY mid-day split / QR!
      branch: bhadrapurBranch,
      customer: createdCustomers[2]!,
      isWholesale: true,
      method: "SPLIT_CASH_CREDIT",
      items: [
        { sku: "RICE-JM-50KG", qtyMilli: 2000, price: 445000 },
        { sku: "OIL-MUST-1L", qtyMilli: 10000, price: 27800 },
        { sku: "ELEC-LED-12W", qtyMilli: 4000, price: 51000 },
      ],
    },
  ];

  let jvSeq = 2002;
  for (const s of saleTemplates) {
    const calcInput = s.items.map((it) => {
      const prod = createdProducts[it.sku]!;
      return {
        productId: prod.id,
        qtyMilli: it.qtyMilli,
        unitPricePaisa: it.price,
        costPricePaisa: Number(prod.purchasePricePaisa),
        taxMode: prod.taxMode as "VAT_13_INCLUSIVE" | "VAT_13_EXCLUSIVE" | "VAT_EXEMPT",
      };
    });
    const totals = calculateInvoiceTotals(calcInput, 0);
    const invNumber = `INV-2083-${s.seq}`;

    const isSplitCredit = s.method === "SPLIT_CASH_CREDIT";
    const cashPartPaisa = isSplitCredit ? 800000 : s.method === "CASH" ? totals.grandTotalPaisa : 0;
    const creditPartPaisa = isSplitCredit ? totals.grandTotalPaisa - 800000 : 0;
    const paidPaisa = totals.grandTotalPaisa - creditPartPaisa;

    // Build balanced accounting lines for the sale + COGS
    const jLines: Array<{ accountId: string; debitPaisa: number; creditPaisa: number; description: string }> = [];
    if (cashPartPaisa > 0) {
      jLines.push({ accountId: accByCode["1000"]!.id, debitPaisa: cashPartPaisa, creditPaisa: 0, description: `${invNumber} Cash received` });
    }
    if (s.method === "BANK_TRANSFER") {
      jLines.push({ accountId: accByCode["1010"]!.id, debitPaisa: totals.grandTotalPaisa, creditPaisa: 0, description: `${invNumber} Bank receipt` });
    }
    if (s.method === "QR_FONEPAY" || s.method === "WALLET_ESEWA") {
      jLines.push({ accountId: accByCode["1020"]!.id, debitPaisa: totals.grandTotalPaisa, creditPaisa: 0, description: `${invNumber} Digital QR receipt` });
    }
    if (creditPartPaisa > 0) {
      jLines.push({ accountId: accByCode["1100"]!.id, debitPaisa: creditPartPaisa, creditPaisa: 0, description: `${invNumber} Khata credit receivable` });
    }

    const netSalesRevenue = totals.taxableSubtotalPaisa + totals.exemptSubtotalPaisa;
    jLines.push({ accountId: accByCode["4000"]!.id, debitPaisa: 0, creditPaisa: netSalesRevenue, description: `${invNumber} Sales revenue` });
    if (totals.vatTotalPaisa > 0) {
      jLines.push({ accountId: accByCode["2100"]!.id, debitPaisa: 0, creditPaisa: totals.vatTotalPaisa, description: `${invNumber} 13% VAT payable` });
    }
    if (totals.totalCogsPaisa > 0) {
      jLines.push({ accountId: accByCode["5000"]!.id, debitPaisa: totals.totalCogsPaisa, creditPaisa: 0, description: `${invNumber} Cost of goods sold` });
      jLines.push({ accountId: accByCode["1200"]!.id, debitPaisa: 0, creditPaisa: totals.totalCogsPaisa, description: `${invNumber} Inventory relief` });
    }

    const check = validateBalancedJournal(jLines);
    if (!check.valid) throw new Error(`Seed sale journal invalid: ${check.errors.join(", ")}`);

    const je = await prisma.journalEntry.create({
      data: {
        organizationId: org.id,
        branchId: s.branch.id,
        entryNumber: `JV-2083-${jvSeq++}`,
        fiscalYearCode: "2083/84",
        entryDate: new Date(s.date),
        sourceType: "SALE",
        reference: invNumber,
        narration: `POS Tax Invoice ${invNumber} (${s.customer?.name ?? "Walk-in Customer"})`,
        totalDebitPaisa: BigInt(check.totalDebitPaisa),
        totalCreditPaisa: BigInt(check.totalCreditPaisa),
        createdById: cashier.id,
        createdAt: new Date(s.date),
        lines: {
          create: jLines.map((l) => ({
            accountId: l.accountId,
            debitPaisa: BigInt(l.debitPaisa),
            creditPaisa: BigInt(l.creditPaisa),
            description: l.description,
          })),
        },
      },
    });

    const inv = await prisma.invoice.create({
      data: {
        organizationId: org.id,
        branchId: s.branch.id,
        invoiceNumber: invNumber,
        fiscalYearCode: "2083/84",
        customerId: s.customer?.id ?? null,
        customerName: s.customer?.name ?? "Walk-in Customer",
        customerPan: s.customer?.panNumber ?? null,
        isWholesale: s.isWholesale,
        status: creditPartPaisa > 0 ? "PARTIAL" : "PAID",
        grossSubtotalPaisa: BigInt(totals.grossSubtotalPaisa),
        discountTotalPaisa: BigInt(totals.totalDiscountPaisa),
        taxableAmountPaisa: BigInt(totals.taxableSubtotalPaisa),
        exemptAmountPaisa: BigInt(totals.exemptSubtotalPaisa),
        vatAmountPaisa: BigInt(totals.vatTotalPaisa),
        grandTotalPaisa: BigInt(totals.grandTotalPaisa),
        paidAmountPaisa: BigInt(paidPaisa),
        dueAmountPaisa: BigInt(creditPartPaisa),
        cogsTotalPaisa: BigInt(totals.totalCogsPaisa),
        printCount: 1,
        journalEntryId: je.id,
        createdById: cashier.id,
        createdAt: new Date(s.date),
        items: {
          create: totals.lines.map((line, idx) => {
            const prod = createdProducts[s.items[idx]!.sku]!;
            return {
              productId: prod.id,
              productName: prod.name,
              sku: prod.sku,
              unitSymbol: unitBySym[productSeeds.find((ps) => ps.sku === prod.sku)!.unit]!.symbol,
              qtyMilli: line.qtyMilli,
              unitPricePaisa: BigInt(line.unitPricePaisa),
              discountPaisa: BigInt(line.lineDiscountPaisa),
              taxMode: line.taxMode,
              taxableAmountPaisa: BigInt(line.taxableAmountPaisa),
              vatAmountPaisa: BigInt(line.vatAmountPaisa),
              lineTotalPaisa: BigInt(line.lineTotalPaisa),
              cogsPaisa: BigInt(line.cogsPaisa),
            };
          }),
        },
      },
    });

    if (totals.vatTotalPaisa > 0) {
      await prisma.invoiceTax.create({
        data: {
          invoiceId: inv.id,
          taxName: "Nepal VAT 13%",
          rateBps: 1300,
          taxablePaisa: BigInt(totals.taxableSubtotalPaisa),
          taxAmountPaisa: BigInt(totals.vatTotalPaisa),
        },
      });
    }

    if (cashPartPaisa > 0) {
      await prisma.payment.create({
        data: {
          organizationId: org.id,
          branchId: s.branch.id,
          direction: "INBOUND",
          method: "CASH",
          status: "COMPLETED",
          amountPaisa: BigInt(cashPartPaisa),
          invoiceId: inv.id,
          reference: `CASH-${invNumber}`,
          createdById: cashier.id,
          createdAt: new Date(s.date),
        },
      });
      if (s.date.startsWith("2026-11-29") && s.branch.id === bhadrapurBranch.id) {
        cashSalesTodayPaisa += BigInt(cashPartPaisa);
        await prisma.cashMovement.create({
          data: {
            cashSessionId: gallaSession.id,
            organizationId: org.id,
            branchId: bhadrapurBranch.id,
            movementType: "CASH_SALE",
            amountPaisa: BigInt(cashPartPaisa),
            reference: invNumber,
            narration: `POS Cash Sale ${invNumber}`,
            createdById: cashier.id,
            createdAt: new Date(s.date),
          },
        });
      }
    } else {
      await prisma.payment.create({
        data: {
          organizationId: org.id,
          branchId: s.branch.id,
          direction: "INBOUND",
          method: s.method,
          provider: s.method === "QR_FONEPAY" ? "FONEPAY" : s.method === "WALLET_ESEWA" ? "ESEWA" : "BANK",
          status: "COMPLETED",
          isSandbox: true,
          amountPaisa: BigInt(paidPaisa),
          invoiceId: inv.id,
          reference: `REF-${s.seq}`,
          createdById: cashier.id,
          createdAt: new Date(s.date),
        },
      });
    }

    if (creditPartPaisa > 0 && s.customer) {
      const party = await prisma.party.findUnique({ where: { customerId: s.customer.id } });
      if (party) {
        const newBal = party.currentBalancePaisa + BigInt(creditPartPaisa);
        await prisma.party.update({ where: { id: party.id }, data: { currentBalancePaisa: newBal } });
        await prisma.customer.update({ where: { id: s.customer.id }, data: { currentBalancePaisa: newBal } });
        await prisma.ledgerEntry.create({
          data: {
            organizationId: org.id,
            branchId: s.branch.id,
            partyId: party.id,
            entryType: "CREDIT_SALE",
            debitPaisa: BigInt(creditPartPaisa),
            creditPaisa: 0n,
            runningBalancePaisa: newBal,
            referenceType: "INVOICE",
            referenceId: inv.id,
            referenceNumber: invNumber,
            narration: `Split credit balance on ${invNumber}`,
            journalEntryId: je.id,
            createdById: cashier.id,
            createdAt: new Date(s.date),
          },
        });
      }
    }
  }

  // Seed Today's Purchase Invoice (PUR-2083-501) + Balanced Journal
  const sup1 = createdSuppliers[0]!;
  const riceProd = createdProducts["RICE-JM-50KG"]!;
  const purTotalPaisa = 5 * 415000; // 5 sacks * Rs 4,150 = Rs 20,750 (VAT Exempt grain)
  const purJe = await prisma.journalEntry.create({
    data: {
      organizationId: org.id,
      branchId: bhadrapurBranch.id,
      entryNumber: `JV-2083-${jvSeq++}`,
      fiscalYearCode: "2083/84",
      entryDate: new Date("2026-11-29T02:30:00.000Z"),
      sourceType: "PURCHASE",
      reference: "PUR-2083-501",
      narration: "Purchase 5 sacks Jira Masino 50kg from Mechi Agro Mills",
      totalDebitPaisa: BigInt(purTotalPaisa),
      totalCreditPaisa: BigInt(purTotalPaisa),
      createdById: owner.id,
      createdAt: new Date("2026-11-29T02:30:00.000Z"),
      lines: {
        create: [
          { accountId: accByCode["1200"]!.id, debitPaisa: BigInt(purTotalPaisa), creditPaisa: 0n, description: "Inventory inward PUR-2083-501" },
          { accountId: accByCode["2000"]!.id, debitPaisa: 0n, creditPaisa: BigInt(purTotalPaisa), description: "Payable to Mechi Agro Mills" },
        ],
      },
    },
  });

  await prisma.purchaseInvoice.create({
    data: {
      organizationId: org.id,
      branchId: bhadrapurBranch.id,
      purchaseNumber: "PUR-2083-501",
      supplierInvoiceNumber: "MAM-83-992",
      supplierId: sup1.id,
      status: "PARTIAL",
      subtotalPaisa: BigInt(purTotalPaisa),
      vatAmountPaisa: 0n,
      grandTotalPaisa: BigInt(purTotalPaisa),
      paidAmountPaisa: 0n,
      dueAmountPaisa: BigInt(purTotalPaisa),
      journalEntryId: purJe.id,
      notes: "Morning rice delivery via Mechi carrier",
      createdById: owner.id,
      createdAt: new Date("2026-11-29T02:30:00.000Z"),
      items: {
        create: [
          {
            productId: riceProd.id,
            productName: riceProd.name,
            qtyMilli: 5000,
            unitCostPaisa: 415000n,
            vatAmountPaisa: 0n,
            lineTotalPaisa: BigInt(purTotalPaisa),
            batchNumber: "LOT-2083-M13",
          },
        ],
      },
    },
  });

  const sup1Party = await prisma.party.findUnique({ where: { supplierId: sup1.id } });
  if (sup1Party) {
    const updatedPayable = sup1Party.currentBalancePaisa + BigInt(purTotalPaisa);
    await prisma.party.update({ where: { id: sup1Party.id }, data: { currentBalancePaisa: updatedPayable } });
    await prisma.supplier.update({ where: { id: sup1.id }, data: { currentPayablePaisa: updatedPayable } });
    await prisma.ledgerEntry.create({
      data: {
        organizationId: org.id,
        branchId: bhadrapurBranch.id,
        partyId: sup1Party.id,
        entryType: "CREDIT_PURCHASE",
        debitPaisa: 0n,
        creditPaisa: BigInt(purTotalPaisa),
        runningBalancePaisa: updatedPayable,
        referenceType: "PURCHASE_INVOICE",
        referenceNumber: "PUR-2083-501",
        narration: "Credit purchase 5 sacks Jira Masino Rice",
        journalEntryId: purJe.id,
        createdById: owner.id,
        createdAt: new Date("2026-11-29T02:30:00.000Z"),
      },
    });
  }

  // Seed Today's Expense (Electricity + Delivery) & Update Galla Cash Session
  const cashExpPaisa = 185000n; // Rs. 1,850 delivery rickshaw/van cash expense
  const expJe = await prisma.journalEntry.create({
    data: {
      organizationId: org.id,
      branchId: bhadrapurBranch.id,
      entryNumber: `JV-2083-${jvSeq++}`,
      fiscalYearCode: "2083/84",
      entryDate: new Date("2026-11-29T04:10:00.000Z"),
      sourceType: "EXPENSE",
      reference: "EXP-2083-101",
      narration: "Local tempo transport & unloading charge",
      totalDebitPaisa: cashExpPaisa,
      totalCreditPaisa: cashExpPaisa,
      createdById: cashier.id,
      createdAt: new Date("2026-11-29T04:10:00.000Z"),
      lines: {
        create: [
          { accountId: accByCode["5400"]!.id, debitPaisa: cashExpPaisa, creditPaisa: 0n, description: "Local transport expense" },
          { accountId: accByCode["1000"]!.id, debitPaisa: 0n, creditPaisa: cashExpPaisa, description: "Paid from Galla drawer" },
        ],
      },
    },
  });

  await prisma.expense.create({
    data: {
      organizationId: org.id,
      branchId: bhadrapurBranch.id,
      expenseNumber: "EXP-2083-101",
      category: "TRANSPORT",
      vendorName: "Bhadrapur Auto Tempo Union",
      paymentMethod: "CASH",
      amountPaisa: cashExpPaisa,
      status: "APPROVED",
      notes: "Godown unloading & local market delivery",
      journalEntryId: expJe.id,
      approvedById: owner.id,
      createdById: cashier.id,
      expenseDate: new Date("2026-11-29T04:10:00.000Z"),
    },
  });

  await prisma.cashMovement.create({
    data: {
      cashSessionId: gallaSession.id,
      organizationId: org.id,
      branchId: bhadrapurBranch.id,
      movementType: "EXPENSE_OUT",
      amountPaisa: cashExpPaisa,
      reference: "EXP-2083-101",
      narration: "Paid local transport tempo from Galla",
      createdById: cashier.id,
      createdAt: new Date("2026-11-29T04:10:00.000Z"),
    },
  });

  const expectedClosing = openingCashPaisa + cashSalesTodayPaisa - cashExpPaisa;
  await prisma.cashSession.update({
    where: { id: gallaSession.id },
    data: {
      cashSalesPaisa: cashSalesTodayPaisa,
      cashExpensesPaisa: cashExpPaisa,
      expectedClosingPaisa: expectedClosing,
    },
  });

  // Update next sequences
  await prisma.businessSetting.update({
    where: { organizationId: org.id },
    data: {
      nextInvoiceSeq: 1006,
      nextPurchaseSeq: 502,
      nextJournalSeq: jvSeq,
    },
  });

  // Cheques in Cheque Vault
  await prisma.cheque.create({
    data: {
      organizationId: org.id,
      branchId: bhadrapurBranch.id,
      direction: "RECEIVED",
      chequeNumber: "NICA-00984122",
      bankName: "NIC Asia Bank Ltd.",
      bankBranch: "Bhadrapur Branch",
      accountHolder: "Bishal General Store",
      amountPaisa: 2500000n, // Rs. 25,000
      issueDate: new Date("2026-11-25T00:00:00.000Z"),
      dueDate: new Date("2026-12-02T00:00:00.000Z"),
      status: "PENDING",
      partyName: "Bishal General Store (Wholesale Buyer)",
      notes: "Post-dated cheque against Khata due",
      createdById: accountant.id,
      events: {
        create: { toStatus: "PENDING", notes: "Cheque received and stored in vault", createdById: accountant.id },
      },
    },
  });

  await prisma.cheque.create({
    data: {
      organizationId: org.id,
      branchId: bhadrapurBranch.id,
      direction: "RECEIVED",
      chequeNumber: "NBL-7741209",
      bankName: "Nabil Bank Ltd.",
      bankBranch: "Birtamode Branch",
      accountHolder: "Pathibhara Hotel & Lodge",
      amountPaisa: 1800000n, // Rs. 18,000
      issueDate: new Date("2026-11-18T00:00:00.000Z"),
      dueDate: new Date("2026-11-27T00:00:00.000Z"),
      status: "BOUNCED",
      partyName: "Pathibhara Hotel & Lodge",
      bounceReason: "Insufficient Funds (ECC Return Code 01)",
      notes: "Eligible for 35-day cheque dishonor notice generation",
      createdById: accountant.id,
      events: {
        create: [
          { toStatus: "PENDING", notes: "Received from customer", createdById: accountant.id },
          { fromStatus: "PENDING", toStatus: "DEPOSITED", notes: "Presented via ECC clearing", createdById: accountant.id },
          { fromStatus: "DEPOSITED", toStatus: "BOUNCED", notes: "Returned unpaid: Insufficient funds", createdById: accountant.id },
        ],
      },
    },
  });

  // Click-and-Collect Orders
  const oilProd = createdProducts["OIL-MUST-1L"]!;
  const rice5kg = createdProducts["RICE-JM-5KG"]!;
  await prisma.pickupOrder.create({
    data: {
      organizationId: org.id,
      branchId: bhadrapurBranch.id,
      orderNumber: "ORD-2083-301",
      customerId: createdCustomers[1]!.id,
      customerName: "Anita Gurung",
      customerPhone: "9814099112",
      customerEmail: "anita.gurung@gmail.com",
      status: "READY",
      paymentStatus: "PAY_AT_PICKUP",
      scheduledPickupAt: new Date("2026-11-29T11:30:00.000Z"),
      pickupOtpCode: "482910",
      totalAmountPaisa: 110000n, // Rs. 1,100
      notes: "Please pack in cloth carry bag — arriving after 5 PM",
      items: {
        create: [
          { productId: rice5kg.id, productName: rice5kg.name, qtyMilli: 1000, unitPricePaisa: 51000n, lineTotalPaisa: 51000n },
          { productId: oilProd.id, productName: oilProd.name, qtyMilli: 2000, unitPricePaisa: 29500n, lineTotalPaisa: 59000n },
        ],
      },
    },
  });

  await prisma.pickupOrder.create({
    data: {
      organizationId: org.id,
      branchId: bhadrapurBranch.id,
      orderNumber: "ORD-2083-302",
      customerName: "Roshan Karki",
      customerPhone: "9842698765",
      status: "PENDING",
      paymentStatus: "PAY_AT_PICKUP",
      scheduledPickupAt: new Date("2026-11-30T05:00:00.000Z"),
      pickupOtpCode: "739104",
      totalAmountPaisa: 66000n,
      notes: "1 carton Wai Wai for school hostel canteen",
      items: {
        create: [
          {
            productId: createdProducts["WAI-CTN-30"]!.id,
            productName: createdProducts["WAI-CTN-30"]!.name,
            qtyMilli: 1000,
            unitPricePaisa: 66000n,
            lineTotalPaisa: 66000n,
          },
        ],
      },
    },
  });

  // Wholesale Order
  await prisma.wholesaleOrder.create({
    data: {
      organizationId: org.id,
      branchId: bhadrapurBranch.id,
      orderNumber: "WHO-2083-01",
      customerId: createdCustomers[0]!.id,
      customerName: createdCustomers[0]!.name,
      status: "PENDING_APPROVAL",
      deliveryMode: "DELIVERY",
      deliveryAddress: "Chandragadhi-8, Jhapa",
      totalAmountPaisa: 2850000n,
      notes: "Weekly wholesale restock order",
      createdById: owner.id,
      items: {
        create: [
          {
            productId: riceProd.id,
            productName: riceProd.name,
            qtyMilli: 5000,
            unitPricePaisa: 445000n,
            lineTotalPaisa: 2225000n,
          },
          {
            productId: createdProducts["WAI-CTN-30"]!.id,
            productName: createdProducts["WAI-CTN-30"]!.name,
            qtyMilli: 10000,
            unitPricePaisa: 62500n,
            lineTotalPaisa: 625000n,
          },
        ],
      },
    },
  });

  // Compliance Licenses & Renewal Radar
  await prisma.license.createMany({
    data: [
      {
        organizationId: org.id,
        title: "IRD Value Added Tax (VAT) & PAN Certificate",
        licenseType: "PAN_VAT",
        licenseNumber: "609845213",
        issuingAuthority: "Inland Revenue Office, Bhadrapur",
        issueDate: new Date("2021-07-20T00:00:00.000Z"),
        expiryDate: new Date("2027-07-16T00:00:00.000Z"),
        status: "ACTIVE",
        responsiblePerson: "Hari Krishna Poudel (CA)",
      },
      {
        organizationId: org.id,
        title: "Bhadrapur Municipality Ward-5 Business Registration",
        licenseType: "WARD_PERMIT",
        licenseNumber: "BDP-W5-2080-442",
        issuingAuthority: "Bhadrapur Municipality Ward No. 5 Office",
        issueDate: new Date("2025-12-15T00:00:00.000Z"),
        expiryDate: new Date("2026-12-18T00:00:00.000Z"), // Expiring in 19 days!
        status: "EXPIRING_SOON",
        responsiblePerson: "Ram Prasad Sharma",
        renewalNotes: "Bring tax clearance & house rent agreement copy before Poush 3",
      },
      {
        organizationId: org.id,
        title: "DFTQC Food & Grain Storage Quality Permit",
        licenseType: "FOOD_TECH",
        licenseNumber: "DFTQC-KOSHI-8812",
        issuingAuthority: "Dept. of Food Technology & Quality Control, Biratnagar",
        issueDate: new Date("2026-04-15T00:00:00.000Z"),
        expiryDate: new Date("2027-04-14T00:00:00.000Z"),
        status: "ACTIVE",
        responsiblePerson: "Ram Prasad Sharma",
      },
    ],
  });

  // Verified Customer Reviews for Trust Score
  await prisma.review.createMany({
    data: [
      {
        organizationId: org.id,
        customerId: createdCustomers[0]!.id,
        reviewerName: "Bishal General Store",
        rating: 5,
        comment: "Accurate weight on 50kg rice sacks, transparent VAT billing, and easy Digital Khata statements!",
        verifiedPurchase: true,
        invoiceNumber: "INV-2083-1001",
        moderationStatus: "PUBLISHED",
        businessResponse: "धन्यवाद विशाल जी! Thank you for your continued wholesale partnership.",
        respondedAt: new Date("2026-11-25T10:00:00.000Z"),
      },
      {
        organizationId: org.id,
        customerId: createdCustomers[1]!.id,
        reviewerName: "Anita Gurung",
        rating: 5,
        comment: "Click-and-collect order was packed and ready right on time. Fresh DDC ghee and clean packaging.",
        verifiedPurchase: true,
        invoiceNumber: "INV-2083-1003",
        moderationStatus: "PUBLISHED",
        businessResponse: "Thank you Anita ji! Happy to serve your family.",
        respondedAt: new Date("2026-11-28T14:00:00.000Z"),
      },
      {
        organizationId: org.id,
        customerId: createdCustomers[2]!.id,
        reviewerName: "Pathibhara Hotel & Lodge",
        rating: 4,
        comment: "Reliable wholesale rates in Jhapa. Delivery arrived 20 minutes late during market hour, otherwise top service.",
        verifiedPurchase: true,
        invoiceNumber: "INV-2083-1005",
        moderationStatus: "PUBLISHED",
      },
    ],
  });

  // Seed Actionable Notifications
  await prisma.notification.createMany({
    data: [
      {
        organizationId: org.id,
        branchId: bhadrapurBranch.id,
        severity: "WARNING",
        eventType: "LOW_STOCK",
        title: "Low Stock Alert: DDC Pure Cow Ghee (6 Ltr left)",
        message: "Stock in Bhadrapur Main Pasal is below minimum threshold (10 Ltr). Batch DDC-EXP-SOON also expires on 2083 Mangsir 28.",
        actionUrl: "/inventory",
      },
      {
        organizationId: org.id,
        branchId: bhadrapurBranch.id,
        severity: "CRITICAL",
        eventType: "CHEQUE_BOUNCED",
        title: "Cheque Dishonored: NBL-7741209 (Rs. 18,000)",
        message: "Cheque from Pathibhara Hotel & Lodge bounced in ECC clearing. Generate legal notice or follow up.",
        actionUrl: "/cheques",
      },
      {
        organizationId: org.id,
        severity: "WARNING",
        eventType: "LICENSE_EXPIRY",
        title: "Ward-5 Business Permit Expiring in 19 Days",
        message: "Bhadrapur Municipality Ward-5 permit expires on 2083 Poush 3 (2026-12-18).",
        actionUrl: "/licenses",
      },
      {
        organizationId: org.id,
        branchId: bhadrapurBranch.id,
        severity: "INFO",
        eventType: "NEW_ORDER",
        title: "Click & Collect Ready: ORD-2083-301 (Anita Gurung)",
        message: "Order packed and awaiting customer OTP verification at pickup counter.",
        actionUrl: "/orders",
      },
    ],
  });

  await prisma.auditLog.create({
    data: {
      organizationId: org.id,
      branchId: bhadrapurBranch.id,
      userId: owner.id,
      action: "SYSTEM_SEED_INITIALIZED",
      entityType: "Organization",
      entityId: org.id,
      detailsJson: JSON.stringify({ fiscalYear: "2083/84", branches: 3, products: productSeeds.length }),
    },
  });

  // Seed stocked inventory & verified trust data for org2 (Everest Medico Biratnagar)
  const org2Units = await prisma.unit.findMany({ where: { organizationId: org2.id } });
  const org2PcsUnit = org2Units.find((u) => u.symbol === "pcs") ?? org2Units[0]!;
  const org2Categories = await prisma.category.findMany({ where: { organizationId: org2.id } });
  const org2HealthCat = await prisma.category.create({
    data: { organizationId: org2.id, name: "Wellness, First-Aid & Daily Care", nameNe: "स्वास्थ्य र दैनिक हेरचाह" },
  });

  const org2Items = [
    { name: "Digital Clinical Thermometer", nameNe: "डिजिटल थर्मोमिटर", sku: "MED-THERM-01", selling: 32000, wholesale: 27500, purchase: 21000, taxMode: "VAT_EXEMPT" as const, qty: 45000 },
    { name: "ORS Jeevan Jal Electrolyte (Pack of 10)", nameNe: "जीवनजल इलेक्ट्रोलाइट (१० प्याकेट)", sku: "MED-ORS-10", selling: 15000, wholesale: 13000, purchase: 10500, taxMode: "VAT_EXEMPT" as const, qty: 120000 },
    { name: "Surgical Face Mask 3-Ply (Box of 50)", nameNe: "सर्जिकल मास्क ५० पिस बक्स", sku: "MED-MASK-50", selling: 28000, wholesale: 23000, purchase: 18000, taxMode: "VAT_13_INCLUSIVE" as const, qty: 65000 },
    { name: "Dettol Antiseptic Liquid (250ml)", nameNe: "डेटोल एन्टिसेप्टिक (२५० एमएल)", sku: "MED-DET-250", selling: 24500, wholesale: 21500, purchase: 18500, taxMode: "VAT_13_INCLUSIVE" as const, qty: 50000 },
    { name: "First-Aid Sterile Bandage & Cotton Kit", nameNe: "प्राथमिक उपचार ब्यान्डेज किट", sku: "MED-KIT-01", selling: 45000, wholesale: 39000, purchase: 31000, taxMode: "VAT_EXEMPT" as const, qty: 30000 },
  ];

  for (const item of org2Items) {
    const p = await prisma.product.create({
      data: {
        organizationId: org2.id,
        categoryId: org2HealthCat.id || org2Categories[0]?.id,
        unitId: org2PcsUnit.id,
        name: item.name,
        nameNe: item.nameNe,
        sku: item.sku,
        purchasePricePaisa: BigInt(item.purchase),
        sellingPricePaisa: BigInt(item.selling),
        wholesalePricePaisa: BigInt(item.wholesale),
        wholesaleMinQtyMilli: 5000,
        minStockMilli: 5000,
        taxMode: item.taxMode,
        isFavorite: true,
      },
    });
    await prisma.stock.create({
      data: {
        organizationId: org2.id,
        branchId: org2Branch.id,
        productId: p.id,
        qtyMilli: item.qty,
        avgCostPaisa: BigInt(item.purchase),
      },
    });
  }

  await prisma.license.create({
    data: {
      organizationId: org2.id,
      licenseType: "DDA_PHARMACY_PERMIT",
      title: "Department of Drug Administration Retail Registration",
      licenseNumber: "DDA-KOSHI-2081-442",
      issuingAuthority: "DDA Biratnagar Office",
      issueDate: new Date("2025-07-17T00:00:00Z"),
      expiryDate: new Date("2027-07-16T00:00:00Z"),
      status: "ACTIVE",
    },
  });

  await prisma.review.create({
    data: {
      organizationId: org2.id,
      reviewerName: "Suman Adhikari",
      rating: 5,
      comment: "Genuine wellness & surgical supplies right at Traffic Chowk with quick home delivery.",
      verifiedPurchase: true,
      businessResponse: "Dhanyabad Suman ji! Stay healthy.",
      moderationStatus: "PUBLISHED",
    },
  });

  // Third Organization near Bhadrapur (Birtamode, Jhapa) for rich Koshi OpenStreetMap discovery
  const org3 = await prisma.organization.create({
    data: {
      name: "Mechi Fresh Agro & Tea House",
      nameNe: "मेची फ्रेश एग्रो एण्ड चिया घर",
      slug: "mechi-fresh-birtamode",
      businessType: "AGRO_ORGANIC_MART",
      panNumber: "611498320",
      vatNumber: "611498320",
      vatRegistered: true,
      phone: "023-542190",
      email: "hello@mechifresh.com.np",
      address: "Mukti Chowk, Birtamode-4, Jhapa",
      city: "Birtamode",
      province: "Koshi Province",
      fiscalYearCode: "2083/84",
    },
  });
  const org3Branch = await prisma.branch.create({
    data: {
      organizationId: org3.id,
      name: "Birtamode Mukti Chowk Outlet",
      nameNe: "बिर्तामोड मुक्ति चोक शाखा",
      code: "BR-BTM",
      city: "Birtamode",
      address: "Mukti Chowk, Mahendra Highway, Birtamode-4, Jhapa",
      phone: "023-542190",
      latitude: 26.6432,
      longitude: 87.9912,
      deliveryRadiusKm: 14,
      deliveryAvailable: true,
      pickupAvailable: true,
      isMain: true,
    },
  });
  await prisma.$transaction(async (tx) => {
    await provisionOrganizationDefaults(tx, {
      organizationId: org3.id,
      mainBranchId: org3Branch.id,
      tier: "STARTER",
    });
  });

  const org3Units = await prisma.unit.findMany({ where: { organizationId: org3.id } });
  const org3KgUnit = org3Units.find((u) => u.symbol === "kg") ?? org3Units[0]!;
  const org3PktUnit = org3Units.find((u) => u.symbol === "pkt") ?? org3Units[0]!;
  const org3AgroCat = await prisma.category.create({
    data: { organizationId: org3.id, name: "Eastern Hills Tea, Honey & Organics", nameNe: "इलाम चिया, मह र अर्गानिक उत्पादन" },
  });

  const org3Items = [
    { name: "Ilam First-Flush White Peony Tea (250g)", nameNe: "इलाम फर्स्ट-फ्लस ह्वाइट चिया (२५० ग्राम)", sku: "MCH-TEA-250", unitId: org3PktUnit.id, selling: 68000, wholesale: 59000, purchase: 46000, taxMode: "VAT_13_INCLUSIVE" as const, qty: 28000 },
    { name: "Taplejung Wild Cliff Honey / Bhir Maha (500g)", nameNe: "ताप्लेजुङ अर्गानिक मह (५०० ग्राम)", sku: "MCH-HNY-500", unitId: org3PktUnit.id, selling: 95000, wholesale: 84000, purchase: 70000, taxMode: "VAT_EXEMPT" as const, qty: 22000 },
    { name: "Jhapa Organic Black Dal / Kalo Maas (1kg)", nameNe: "झापा अर्गानिक कालो मासको दाल (१ केजी)", sku: "MCH-DAL-1KG", unitId: org3KgUnit.id, selling: 26500, wholesale: 23500, purchase: 19500, taxMode: "VAT_EXEMPT" as const, qty: 75000 },
    { name: "Panchthar Churpi & Smoked Cheese Pack (200g)", nameNe: "पाँचथर छुर्पी प्याक (२०० ग्राम)", sku: "MCH-CHR-200", unitId: org3PktUnit.id, selling: 31000, wholesale: 27000, purchase: 21500, taxMode: "VAT_EXEMPT" as const, qty: 40000 },
    { name: "Fermented Leafy Gundruk — Ilam Home Style (250g)", nameNe: "इलामेली अर्गानिक गुन्द्रुक (२५० ग्राम)", sku: "MCH-GND-250", unitId: org3PktUnit.id, selling: 19000, wholesale: 16000, purchase: 12000, taxMode: "VAT_EXEMPT" as const, qty: 55000 },
  ];

  for (const item of org3Items) {
    const p = await prisma.product.create({
      data: {
        organizationId: org3.id,
        categoryId: org3AgroCat.id,
        unitId: item.unitId,
        name: item.name,
        nameNe: item.nameNe,
        sku: item.sku,
        purchasePricePaisa: BigInt(item.purchase),
        sellingPricePaisa: BigInt(item.selling),
        wholesalePricePaisa: BigInt(item.wholesale),
        wholesaleMinQtyMilli: 5000,
        minStockMilli: 5000,
        taxMode: item.taxMode,
        isFavorite: true,
      },
    });
    await prisma.stock.create({
      data: {
        organizationId: org3.id,
        branchId: org3Branch.id,
        productId: p.id,
        qtyMilli: item.qty,
        avgCostPaisa: BigInt(item.purchase),
      },
    });
  }

  await prisma.license.create({
    data: {
      organizationId: org3.id,
      licenseType: "DFTQC_FOOD_QUALITY",
      title: "DFTQC Organic Agro Processing & Retail Permit",
      licenseNumber: "DFTQC-JHAPA-2082-119",
      issuingAuthority: "DFTQC Regional Office Biratnagar",
      issueDate: new Date("2025-09-01T00:00:00Z"),
      expiryDate: new Date("2027-08-31T00:00:00Z"),
      status: "ACTIVE",
    },
  });

  await prisma.review.create({
    data: {
      organizationId: org3.id,
      reviewerName: "Prativa Limbu",
      rating: 5,
      comment: "Authentic Ilam tea and Jhapa black dal! Ordered from the map and picked up in 15 mins.",
      verifiedPurchase: true,
      businessResponse: "Sewa ko mauka dinubhayeko ma dhanyabad!",
      moderationStatus: "PUBLISHED",
    },
  });

  console.log("VyaparOS Nepal seed completed successfully!");
}

main()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
