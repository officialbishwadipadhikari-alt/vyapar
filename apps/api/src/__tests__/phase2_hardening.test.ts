import bcrypt from "bcryptjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { calculateInvoiceTotals, validateBalancedJournal, type TaxMode } from "@vyaparos/accounting";
import { buildApp } from "../app.js";
import { validateEnvAtBoot } from "../config/env.js";
import { prisma } from "../database/prisma.js";
import { setMailerTransportForTesting } from "../integrations/mailer.js";

describe("Phase 2 — API Production Hardening, Multi-Tenancy, Money Invariants & Concurrency", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let orgAToken = "";
  let orgAId = "";
  let orgABranchId = "";

  let orgBToken = "";
  let orgBId = "";
  let orgBBranchId = "";
  let orgBCustomerId = "";
  let orgBInvoiceId = "";

  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    setMailerTransportForTesting(async () => undefined);
    app = await buildApp();
    await app.ready();

    // Authenticate Org A Owner (Koshi Himalayan Kirana)
    const loginA = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { identifier: "ram@himalayankirana.com.np", password: "Vyapar@2083" },
    });
    expect(loginA.statusCode).toBe(200);
    orgAToken = loginA.json().data.accessToken;
    orgAId = loginA.json().data.organizations[0].id;
    orgABranchId = loginA.json().data.organizations[0].branches[0].id;

    // Register an independent Tenant Org B to test strict cross-tenant isolation
    const uniq = Date.now().toString().slice(-6);
    const regB = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: {
        fullName: "Prakash Thapa",
        email: `tenantb.${uniq}@pokharamart.com.np`,
        phone: `986${uniq.padStart(7, "2").slice(0, 7)}`,
        password: "TenantB@2083Strong!",
        businessName: `Pokhara Valley Mart ${uniq}`,
        businessType: "RETAIL_KIRANA",
        vatRegistered: true,
        panNumber: "612345678",
        city: "Pokhara",
        province: "Gandaki Province",
        branchName: "Lakeside Counter",
      },
    });
    expect(regB.statusCode).toBe(201);
    orgBToken = regB.json().data.accessToken;
    orgBId = regB.json().data.organizations[0].id;
    orgBBranchId = regB.json().data.organizations[0].branches[0].id;

    // Create a customer, product, stock, and invoice inside Org B
    const custB = await app.inject({
      method: "POST",
      url: "/api/v1/customers",
      headers: { Authorization: `Bearer ${orgBToken}`, "X-Organization-Id": orgBId },
      payload: {
        name: "Org B Private Customer",
        phone: "9801122334",
        email: `custb.${uniq}@example.com.np`,
      },
    });
    expect(custB.statusCode).toBe(201);
    orgBCustomerId = custB.json().data.id;

    const unitsRes = await prisma.unit.findFirstOrThrow({ where: { organizationId: orgBId } });
    const catB = await prisma.category.create({
      data: { organizationId: orgBId, name: "OrgB Groceries" },
    });
    const prodB = await prisma.product.create({
      data: {
        organizationId: orgBId,
        categoryId: catB.id,
        unitId: unitsRes.id,
        name: "OrgB Tea Pack",
        sku: `ORGB-TEA-${uniq}`,
        purchasePricePaisa: 15000n,
        sellingPricePaisa: 20000n,
        wholesalePricePaisa: 18000n,
        taxMode: "VAT_13_INCLUSIVE",
      },
    });
    await prisma.stock.create({
      data: {
        organizationId: orgBId,
        branchId: orgBBranchId,
        productId: prodB.id,
        qtyMilli: 10000,
        avgCostPaisa: 15000n,
      },
    });

    const invBRes = await app.inject({
      method: "POST",
      url: "/api/v1/pos/checkout",
      headers: {
        Authorization: `Bearer ${orgBToken}`,
        "X-Organization-Id": orgBId,
        "X-Branch-Id": orgBBranchId,
      },
      payload: {
        customerId: orgBCustomerId,
        items: [{ productId: prodB.id, qtyMilli: 1000, unitPricePaisa: 20000 }],
        payments: [{ method: "CASH", amountPaisa: 20000 }],
      },
    });
    expect(invBRes.statusCode).toBe(201);
    orgBInvoiceId = invBRes.json().data.id;
  });

  afterAll(async () => {
    setMailerTransportForTesting(null);
    await app.close();
  });

  it("validates startup production secrets & rejects weak, placeholder, or SQLite configs", () => {
    const validProdBase = {
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://postgres.ref:pass@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres?pgbouncer=true",
      JWT_ACCESS_SECRET: "a9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a1f0",
      JWT_REFRESH_SECRET: "11223344556677889900aabbccddeeff00112233",
      JWT_ACCESS_EXPIRES_IN: "15m",
      OTP_HMAC_SECRET: "99887766554433221100ffeeddccbbaa99887766",
      CORS_ORIGINS: "https://vyaparos.com.np,https://pos.vyaparos.com.np",
      OTP_DELIVERY: "email",
      GMAIL_USER: "noreply@vyaparos.com.np",
      GMAIL_APP_PASSWORD: "abcd efgh ijkl mnop",
    };

    expect(() => validateEnvAtBoot(validProdBase)).not.toThrow();

    // Reject SQLite in production
    expect(() =>
      validateEnvAtBoot({ ...validProdBase, DATABASE_URL: "file:./vyaparos.db" })
    ).toThrow(/PostgreSQL/i);

    // Reject short or placeholder JWT secret
    expect(() =>
      validateEnvAtBoot({ ...validProdBase, JWT_ACCESS_SECRET: "short-secret" })
    ).toThrow(/at least 32 bytes/i);

    expect(() =>
      validateEnvAtBoot({
        ...validProdBase,
        JWT_ACCESS_SECRET: "vyaparos-nepal-dev-access-secret-key-2083-bs-secure",
      })
    ).toThrow(/placeholder/i);

    // Reject > 15m access token TTL in production
    expect(() =>
      validateEnvAtBoot({ ...validProdBase, JWT_ACCESS_EXPIRES_IN: "8h" })
    ).toThrow(/<= 15m/i);

    // Reject wildcard CORS in production
    expect(() => validateEnvAtBoot({ ...validProdBase, CORS_ORIGINS: "*" })).toThrow(
      /CORS_ORIGINS/i
    );
  });

  it("exposes /api/v1/health & /api/v1/ready, sets security headers + X-Request-Id, and rejects oversized bodies", async () => {
    const readyRes = await app.inject({ method: "GET", url: "/api/v1/ready" });
    expect(readyRes.statusCode).toBe(200);
    expect(readyRes.json().ready).toBe(true);
    expect(readyRes.json().checks.database).toBe("ok");
    expect(readyRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(readyRes.headers["x-request-id"]).toBeTruthy();

    // > 1 MiB body must be rejected with 413 PAYLOAD_TOO_LARGE
    const hugeBody = JSON.stringify({ notes: "x".repeat(1_200_000) });
    const payloadRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { "Content-Type": "application/json" },
      payload: hugeBody,
    });
    expect(payloadRes.statusCode).toBe(413);
  });

  it("enforces login brute-force lockout, refresh-token family reuse revocation, and mustChangePassword", async () => {
    const uniq = Date.now();
    const pwHash = await bcrypt.hash("Initial#2083Pass", 12);
    const tempUser = await prisma.user.create({
      data: {
        email: `sec.${uniq}@vyaparos.com.np`,
        phone: `981${String(uniq).slice(-7)}`,
        passwordHash: pwHash,
        fullName: "Security Test User",
        isEmailVerified: true,
        mustChangePassword: true,
      },
    });

    // 1. 5 wrong login attempts trigger temporary lockout (429)
    for (let i = 0; i < 5; i++) {
      const bad = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        payload: { identifier: tempUser.email, password: "WrongPassword!" },
      });
      expect(bad.statusCode).toBe(401);
    }

    const lockedAttempt = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { identifier: tempUser.email, password: "Initial#2083Pass" },
    });
    expect(lockedAttempt.statusCode).toBe(429);
    expect(lockedAttempt.json().error.code).toBe("ACCOUNT_TEMPORARILY_LOCKED");

    // Clear lockout to test mustChangePassword & refresh token reuse
    await prisma.user.update({
      where: { id: tempUser.id },
      data: { failedLoginAttempts: 0, lockedUntil: null },
    });

    const okLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { identifier: tempUser.email, password: "Initial#2083Pass" },
    });
    expect(okLogin.statusCode).toBe(200);
    const token1 = okLogin.json().data.accessToken as string;
    const refresh1 = okLogin.json().data.refreshToken as string;

    // 2. mustChangePassword blocks operational endpoints until password is changed
    const blockedSessions = await app.inject({
      method: "GET",
      url: "/api/v1/auth/sessions",
      headers: { Authorization: `Bearer ${token1}` },
    });
    expect(blockedSessions.statusCode).toBe(403);
    expect(blockedSessions.json().error.code).toBe("PASSWORD_CHANGE_REQUIRED");

    const pwChanged = await app.inject({
      method: "POST",
      url: "/api/v1/auth/change-password",
      headers: { Authorization: `Bearer ${token1}` },
      payload: { currentPassword: "Initial#2083Pass", newPassword: "Rotated#2083Password!" },
    });
    expect(pwChanged.statusCode).toBe(200);

    // 3. Rotate refresh1 -> refresh2, then replay refresh1 -> revokes entire family (refresh2 also invalidated!)
    const rot1 = await app.inject({
      method: "POST",
      url: "/api/v1/auth/refresh",
      payload: { refreshToken: refresh1 },
    });
    expect(rot1.statusCode).toBe(200);
    const refresh2 = rot1.json().data.refreshToken as string;

    const reuseAttempt = await app.inject({
      method: "POST",
      url: "/api/v1/auth/refresh",
      payload: { refreshToken: refresh1 },
    });
    expect(reuseAttempt.statusCode).toBe(401);
    expect(reuseAttempt.json().error.code).toBe("REFRESH_TOKEN_REUSE");

    // Child token refresh2 in the same session family must ALSO now be rejected!
    const childAfterReuse = await app.inject({
      method: "POST",
      url: "/api/v1/auth/refresh",
      payload: { refreshToken: refresh2 },
    });
    expect(childAfterReuse.statusCode).toBe(401);
  });

  it("blocks every cross-tenant read/write vector between Org A and Org B (403 / 404)", async () => {
    // 1. Org A user passing X-Organization-Id: Org B -> 403 ORG_ACCESS_DENIED
    const headerSpoof = await app.inject({
      method: "GET",
      url: "/api/v1/invoices",
      headers: { Authorization: `Bearer ${orgAToken}`, "X-Organization-Id": orgBId },
    });
    expect(headerSpoof.statusCode).toBe(403);

    // 2. Org A reading Org B's invoice by ID -> 404 INVOICE_NOT_FOUND
    const readOtherInv = await app.inject({
      method: "GET",
      url: `/api/v1/invoices/${orgBInvoiceId}`,
      headers: { Authorization: `Bearer ${orgAToken}`, "X-Organization-Id": orgAId },
    });
    expect(readOtherInv.statusCode).toBe(404);

    // 3. Org A updating Org B's customer by ID -> 404 NOT_FOUND
    const patchOtherCust = await app.inject({
      method: "PATCH",
      url: `/api/v1/customers/${orgBCustomerId}`,
      headers: { Authorization: `Bearer ${orgAToken}`, "X-Organization-Id": orgAId },
      payload: { name: "Hijacked Name" },
    });
    expect(patchOtherCust.statusCode).toBe(404);

    // 4. Org A passing Org B's branchId or customerId into POS checkout -> 403 / 404
    const prodsA = await app.inject({
      method: "GET",
      url: "/api/v1/products",
      headers: {
        Authorization: `Bearer ${orgAToken}`,
        "X-Organization-Id": orgAId,
        "X-Branch-Id": orgABranchId,
      },
    });
    const prodA =
      (prodsA.json().data as Array<{ id: string; sellingPricePaisa: number; branchQtyMilli: number }>).find(
        (p) => p.branchQtyMilli >= 1000
      ) ?? prodsA.json().data[0];

    const crossBranchSale = await app.inject({
      method: "POST",
      url: "/api/v1/pos/checkout",
      headers: { Authorization: `Bearer ${orgAToken}`, "X-Organization-Id": orgAId },
      payload: {
        branchId: orgBBranchId,
        items: [{ productId: prodA.id, qtyMilli: 1000, unitPricePaisa: prodA.sellingPricePaisa }],
        payments: [{ method: "CASH", amountPaisa: prodA.sellingPricePaisa }],
      },
    });
    expect(crossBranchSale.statusCode).toBe(403);

    const crossCustomerSale = await app.inject({
      method: "POST",
      url: "/api/v1/pos/checkout",
      headers: {
        Authorization: `Bearer ${orgAToken}`,
        "X-Organization-Id": orgAId,
        "X-Branch-Id": orgABranchId,
      },
      payload: {
        customerId: orgBCustomerId,
        items: [{ productId: prodA.id, qtyMilli: 1000, unitPricePaisa: prodA.sellingPricePaisa }],
        payments: [{ method: "CASH", amountPaisa: prodA.sellingPricePaisa }],
      },
    });
    expect(crossCustomerSale.statusCode).toBe(404);
  });

  it("satisfies integer paisa VAT & double-entry balance invariants across 60 randomized carts", () => {
    const taxModes: TaxMode[] = ["VAT_13_INCLUSIVE", "VAT_13_EXCLUSIVE", "VAT_EXEMPT"];
    let seed = 20831129;
    const nextRand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed;
    };

    for (let cartIdx = 0; cartIdx < 60; cartIdx++) {
      const lineCount = (nextRand() % 5) + 1;
      const lines = Array.from({ length: lineCount }, (_, idx) => {
        const qtyMilli = ((nextRand() % 20) + 1) * 250; // 0.25 .. 5.00 units
        const unitPricePaisa = ((nextRand() % 5000) + 500) * 5; // Rs. 25.00 .. Rs. 252.50
        const costPricePaisa = Math.floor(unitPricePaisa * 0.72);
        const discountBps = nextRand() % 3 === 0 ? (nextRand() % 10) * 100 : 0;
        const taxMode = taxModes[nextRand() % taxModes.length]!;
        return {
          productId: `P-${idx}`,
          qtyMilli,
          unitPricePaisa,
          costPricePaisa,
          discountBps,
          taxMode,
        };
      });

      const invDiscount = nextRand() % 4 === 0 ? 500 : 0;
      const totals = calculateInvoiceTotals(lines, invDiscount);

      expect(Number.isSafeInteger(totals.grandTotalPaisa)).toBe(true);
      expect(Number.isSafeInteger(totals.vatTotalPaisa)).toBe(true);
      expect(totals.grandTotalPaisa).toBe(
        totals.taxableSubtotalPaisa + totals.exemptSubtotalPaisa + totals.vatTotalPaisa
      );

      // Construct corresponding double-entry journal lines and verify exact balance
      const jLines = [
        { accountId: "1000", debitPaisa: totals.grandTotalPaisa, creditPaisa: 0 },
        ...(totals.taxableSubtotalPaisa + totals.exemptSubtotalPaisa > 0
          ? [
              {
                accountId: "4000",
                debitPaisa: 0,
                creditPaisa: totals.taxableSubtotalPaisa + totals.exemptSubtotalPaisa,
              },
            ]
          : []),
        ...(totals.vatTotalPaisa > 0
          ? [{ accountId: "2100", debitPaisa: 0, creditPaisa: totals.vatTotalPaisa }]
          : []),
        ...(totals.totalCogsPaisa > 0
          ? [
              { accountId: "5000", debitPaisa: totals.totalCogsPaisa, creditPaisa: 0 },
              { accountId: "1200", debitPaisa: 0, creditPaisa: totals.totalCogsPaisa },
            ]
          : []),
      ];

      const check = validateBalancedJournal(jLines);
      expect(check.valid).toBe(true);
      expect(check.totalDebitPaisa).toBe(check.totalCreditPaisa);
    }
  });

  it("prevents overselling when two parallel checkouts race on the exact last unit of stock", async () => {
    const unit = await prisma.unit.findFirstOrThrow({ where: { organizationId: orgAId } });
    const cat = await prisma.category.findFirstOrThrow({ where: { organizationId: orgAId } });
    const raceProd = await prisma.product.create({
      data: {
        organizationId: orgAId,
        categoryId: cat.id,
        unitId: unit.id,
        name: "Limited Edition Dashain Gift Hamper",
        sku: `RACE-LAST-UNIT-${Date.now()}`,
        purchasePricePaisa: 80000n,
        sellingPricePaisa: 113000n,
        wholesalePricePaisa: 105000n,
        taxMode: "VAT_13_INCLUSIVE",
      },
    });
    await prisma.stock.create({
      data: {
        organizationId: orgAId,
        branchId: orgABranchId,
        productId: raceProd.id,
        qtyMilli: 1000, // Strictly 1 single unit available!
        reservedQtyMilli: 0,
        avgCostPaisa: 80000n,
      },
    });

    const makeCheckout = (tag: string) =>
      app.inject({
        method: "POST",
        url: "/api/v1/pos/checkout",
        headers: {
          Authorization: `Bearer ${orgAToken}`,
          "X-Organization-Id": orgAId,
          "X-Branch-Id": orgABranchId,
          "Idempotency-Key": `RACE-${tag}-${Date.now()}`,
        },
        payload: {
          items: [{ productId: raceProd.id, qtyMilli: 1000, unitPricePaisa: 113000 }],
          payments: [{ method: "CASH", amountPaisa: 113000 }],
        },
      });

    const [res1, res2] = await Promise.all([makeCheckout("A"), makeCheckout("B")]);
    const statuses = [res1.statusCode, res2.statusCode].sort((a, b) => a - b);

    // Strictly ONE succeeds (201) and ONE fails cleanly (409 INSUFFICIENT_STOCK)
    expect(statuses).toEqual([201, 409]);

    const finalStock = await prisma.stock.findUniqueOrThrow({
      where: { branchId_productId: { branchId: orgABranchId, productId: raceProd.id } },
    });
    expect(finalStock.qtyMilli).toBe(0);

    // Verify Trial Balance & Balance Sheet remain 100% balanced after concurrent race
    const stmt = await app.inject({
      method: "GET",
      url: "/api/v1/accounting/statements",
      headers: { Authorization: `Bearer ${orgAToken}`, "X-Organization-Id": orgAId },
    });
    expect(stmt.json().data.trialBalance.isBalanced).toBe(true);
    expect(stmt.json().data.balanceSheet.isBalanced).toBe(true);
  });

  it("blocks simulated digital gateway verification when PAYMENT_MODE=live without LIVE integration credentials", async () => {
    const prevMode = process.env.PAYMENT_MODE;
    try {
      process.env.PAYMENT_MODE = "live";

      const initRes = await app.inject({
        method: "POST",
        url: "/api/v1/payments/qr/initiate",
        headers: {
          Authorization: `Bearer ${orgAToken}`,
          "X-Organization-Id": orgAId,
          "X-Branch-Id": orgABranchId,
        },
        payload: { provider: "FONEPAY", amountPaisa: 25000 },
      });
      expect(initRes.statusCode).toBe(403);
      expect(initRes.json().error.code).toBe("GATEWAY_NOT_LIVE");

      const sfVerify = await app.inject({
        method: "POST",
        url: "/api/v1/storefront/stores/koshi-himalayan-mart/qr/verify",
        payload: { sessionReference: "FAKE-REF", provider: "ESEWA", amountPaisa: 25000 },
      });
      expect(sfVerify.statusCode).toBe(403);
      expect(sfVerify.json().error.code).toBe("GATEWAY_NOT_LIVE");
    } finally {
      if (prevMode === undefined) delete process.env.PAYMENT_MODE;
      else process.env.PAYMENT_MODE = prevMode;
    }
  });
});
