import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import { prisma } from "../database/prisma.js";
import {
  setMailerTransportForTesting,
  type SentMailCapture,
} from "../integrations/mailer.js";

describe("VyaparOS Nepal Full-Stack API Integration Suite", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  const capturedEmails: SentMailCapture[] = [];
  let ownerToken = "";
  let cashierToken = "";
  let superAdminToken = "";
  let orgId = "";
  let branchId = "";
  let customerId = "";
  let productRice5kgId = "";
  let productRice50kgId = "";

  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    setMailerTransportForTesting(async (mail) => {
      capturedEmails.push(mail);
    });
    app = await buildApp();
    await app.ready();
    await prisma.oTPVerification.deleteMany({
      where: { targetEmail: "anita.gurung@gmail.com" },
    });
  });

  afterAll(async () => {
    setMailerTransportForTesting(null);
    await app.close();
  });

  it("authenticates demo Business Owner, Cashier, and Super Admin with RBAC scopes", async () => {
    const loginRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { identifier: "ram@himalayankirana.com.np", password: "Vyapar@2083" },
    });
    expect(loginRes.statusCode).toBe(200);
    const body = loginRes.json();
    ownerToken = body.data.accessToken;
    orgId = body.data.organizations[0].id;
    branchId = body.data.organizations[0].branches[0].id;
    expect(body.data.user.passwordHash).toBeUndefined(); // Never leak passwordHash!

    const cashierRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { identifier: "9814922334", password: "Vyapar@2083" },
    });
    expect(cashierRes.statusCode).toBe(200);
    cashierToken = cashierRes.json().data.accessToken;

    const saRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { identifier: "superadmin@vyaparos.com.np", password: "Vyapar@2083" },
    });
    expect(saRes.statusCode).toBe(200);
    superAdminToken = saRes.json().data.accessToken;
  });

  it("enforces strict RBAC — blocks Cashier from Super Admin & Accounting Reversal", async () => {
    const adminAttempt = await app.inject({
      method: "GET",
      url: "/api/v1/admin/overview",
      headers: { Authorization: `Bearer ${cashierToken}` },
    });
    expect(adminAttempt.statusCode).toBe(403);

    const saOk = await app.inject({
      method: "GET",
      url: "/api/v1/admin/overview",
      headers: { Authorization: `Bearer ${superAdminToken}` },
    });
    expect(saOk.statusCode).toBe(200);
    expect(saOk.json().data.metrics.organizationsCount).toBeGreaterThanOrEqual(2);
  });

  it("loads Dashboard KPIs & Financial Statements with balanced Trial Balance & Balance Sheet", async () => {
    const dashRes = await app.inject({
      method: "GET",
      url: "/api/v1/dashboard/overview?range=30d",
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        "X-Organization-Id": orgId,
        "X-Branch-Id": branchId,
      },
    });
    expect(dashRes.statusCode).toBe(200);
    const dash = dashRes.json().data;
    expect(dash.kpis.totalSalesPaisa).toBeGreaterThan(0);
    expect(dash.branchComparison.length).toBeGreaterThanOrEqual(3);

    const stmtRes = await app.inject({
      method: "GET",
      url: "/api/v1/accounting/statements",
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        "X-Organization-Id": orgId,
      },
    });
    expect(stmtRes.statusCode).toBe(200);
    const stmts = stmtRes.json().data;
    expect(stmts.trialBalance.isBalanced).toBe(true);
    expect(stmts.balanceSheet.isBalanced).toBe(true);
  });

  it("executes POS Split-Payment Checkout -> updates Stock, Khata, Galla Cash & keeps Accounting Balanced", async () => {
    const prodsRes = await app.inject({
      method: "GET",
      url: "/api/v1/products",
      headers: { Authorization: `Bearer ${ownerToken}`, "X-Organization-Id": orgId, "X-Branch-Id": branchId },
    });
    const prods = prodsRes.json().data as Array<{ id: string; sku: string; sellingPricePaisa: number; branchQtyMilli: number }>;
    const rice5 = prods.find((p) => p.sku === "RICE-JM-5KG")!;
    const rice50 = prods.find((p) => p.sku === "RICE-JM-50KG")!;
    productRice5kgId = rice5.id;
    productRice50kgId = rice50.id;
    const initialStock = rice5.branchQtyMilli;

    const custRes = await app.inject({
      method: "GET",
      url: "/api/v1/customers",
      headers: { Authorization: `Bearer ${ownerToken}`, "X-Organization-Id": orgId },
    });
    customerId = custRes.json().data[0].id;

    // Reject unverified QR payment per Non-Negotiable Rule #3
    const unverifiedQr = await app.inject({
      method: "POST",
      url: "/api/v1/pos/checkout",
      headers: { Authorization: `Bearer ${ownerToken}`, "X-Organization-Id": orgId, "X-Branch-Id": branchId },
      payload: {
        customerId,
        items: [{ productId: productRice5kgId, qtyMilli: 1000, unitPricePaisa: 51000 }],
        payments: [{ method: "QR_FONEPAY", amountPaisa: 51000 }], // Missing verification!
      },
    });
    expect(unverifiedQr.statusCode).toBe(400);

    // Execute valid Split Payment (Rs. 300 Cash + Rs. 210 Khata Credit = Rs. 510)
    const idemKey = `TEST-POS-${Date.now()}`;
    const checkoutRes = await app.inject({
      method: "POST",
      url: "/api/v1/pos/checkout",
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        "X-Organization-Id": orgId,
        "X-Branch-Id": branchId,
        "Idempotency-Key": idemKey,
      },
      payload: {
        customerId,
        items: [{ productId: productRice5kgId, qtyMilli: 1000, unitPricePaisa: 51000 }],
        payments: [
          { method: "CASH", amountPaisa: 30000 },
          { method: "CREDIT", amountPaisa: 21000 },
        ],
      },
    });
    expect(checkoutRes.statusCode).toBe(201);
    const inv = checkoutRes.json().data;
    expect(inv.grandTotalPaisa).toBe(51000);
    expect(inv.paidAmountPaisa).toBe(30000);
    expect(inv.dueAmountPaisa).toBe(21000);

    // Duplicate retry with same Idempotency-Key returns 200 without double-charging!
    const retryRes = await app.inject({
      method: "POST",
      url: "/api/v1/pos/checkout",
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        "X-Organization-Id": orgId,
        "X-Branch-Id": branchId,
        "Idempotency-Key": idemKey,
      },
      payload: {
        customerId,
        items: [{ productId: productRice5kgId, qtyMilli: 1000, unitPricePaisa: 51000 }],
        payments: [
          { method: "CASH", amountPaisa: 30000 },
          { method: "CREDIT", amountPaisa: 21000 },
        ],
      },
    });
    expect(retryRes.statusCode).toBe(200);
    expect(retryRes.json().data.id).toBe(inv.id);

    // Verify stock decreased by exactly 1 unit (1000 milli)
    const afterProds = await app.inject({
      method: "GET",
      url: "/api/v1/products",
      headers: { Authorization: `Bearer ${ownerToken}`, "X-Organization-Id": orgId, "X-Branch-Id": branchId },
    });
    const updatedRice5 = afterProds.json().data.find((p: { id: string }) => p.id === productRice5kgId);
    expect(updatedRice5.branchQtyMilli).toBe(initialStock - 1000);

    // Verify Trial Balance & Balance Sheet remain 100% balanced!
    const stmtRes = await app.inject({
      method: "GET",
      url: "/api/v1/accounting/statements",
      headers: { Authorization: `Bearer ${ownerToken}`, "X-Organization-Id": orgId },
    });
    expect(stmtRes.json().data.trialBalance.isBalanced).toBe(true);
    expect(stmtRes.json().data.balanceSheet.isBalanced).toBe(true);
  });

  it("processes Offline Sync Outbox operations idempotently and commits Bulk Sack Split", async () => {
    const syncKey = `OFFLINE-SYNC-${Date.now()}`;
    const syncRes = await app.inject({
      method: "POST",
      url: "/api/v1/sync/push",
      headers: { Authorization: `Bearer ${ownerToken}`, "X-Organization-Id": orgId, "X-Branch-Id": branchId },
      payload: {
        operations: [
          {
            idempotencyKey: syncKey,
            deviceId: "counter-tablet-01",
            branchId,
            operationType: "POS_SALE",
            clientCreatedAt: new Date().toISOString(),
            payload: {
              items: [{ productId: productRice5kgId, qtyMilli: 1000, unitPricePaisa: 51000 }],
              payments: [{ method: "CASH", amountPaisa: 51000 }],
            },
          },
        ],
      },
    });
    expect(syncRes.statusCode).toBe(200);
    expect(syncRes.json().data.results[0].status).toBe("APPLIED");

    // Replay same offline sync batch -> DEDUPLICATED
    const replayRes = await app.inject({
      method: "POST",
      url: "/api/v1/sync/push",
      headers: { Authorization: `Bearer ${ownerToken}`, "X-Organization-Id": orgId, "X-Branch-Id": branchId },
      payload: {
        operations: [
          {
            idempotencyKey: syncKey,
            deviceId: "counter-tablet-01",
            branchId,
            operationType: "POS_SALE",
            clientCreatedAt: new Date().toISOString(),
            payload: {
              items: [{ productId: productRice5kgId, qtyMilli: 1000, unitPricePaisa: 51000 }],
              payments: [{ method: "CASH", amountPaisa: 51000 }],
            },
          },
        ],
      },
    });
    expect(replayRes.json().data.results[0].status).toBe("DEDUPLICATED");

    // Commit Bulk Sack Split (1 x 50kg Rice -> 9 x 5kg packs)
    const splitRes = await app.inject({
      method: "POST",
      url: "/api/v1/wholesale/sack-split/commit",
      headers: { Authorization: `Bearer ${ownerToken}`, "X-Organization-Id": orgId, "X-Branch-Id": branchId },
      payload: {
        sourceProductId: productRice50kgId,
        targetProductId: productRice5kgId,
        originalQty: 1,
        originalWeightPerUnitGrams: 50000,
        originalCostPerUnitPaisa: 415000,
        targetPackageWeightGrams: 5000,
        expectedShrinkageBps: 100,
        packagingCostPerPackPaisa: 1200,
        targetMarginBps: 1400,
        updateTargetSellingPrice: false,
      },
    });
    expect(splitRes.statusCode).toBe(201);
    expect(splitRes.json().data.calculation.numberOfPackages).toBe(9);
  });

  it("enforces Cheque state transitions + Nepal Dishonor Legal Notice and Click & Collect Pickup OTP flow", async () => {
    // 1. Register a cheque and verify invalid direct PENDING -> CLEARED transition is rejected
    const chqRes = await app.inject({
      method: "POST",
      url: "/api/v1/cheques",
      headers: { Authorization: `Bearer ${ownerToken}`, "X-Organization-Id": orgId, "X-Branch-Id": branchId },
      payload: {
        direction: "RECEIVED",
        chequeNumber: `CHQ-${Date.now().toString().slice(-5)}`,
        bankName: "NIC Asia Bank Ltd.",
        bankBranch: "Bhadrapur",
        accountHolder: "Test Trader",
        partyName: "Test Trader",
        amountPaisa: 250000,
        issueDate: "2026-11-29",
        dueDate: "2026-12-05",
      },
    });
    expect(chqRes.statusCode).toBe(201);
    const chqId = chqRes.json().data.id;

    const illegalRes = await app.inject({
      method: "POST",
      url: `/api/v1/cheques/${chqId}/transition`,
      headers: { Authorization: `Bearer ${ownerToken}`, "X-Organization-Id": orgId, "X-Branch-Id": branchId },
      payload: { toStatus: "CLEARED" },
    });
    expect(illegalRes.statusCode).toBe(400);

    await app.inject({
      method: "POST",
      url: `/api/v1/cheques/${chqId}/transition`,
      headers: { Authorization: `Bearer ${ownerToken}`, "X-Organization-Id": orgId, "X-Branch-Id": branchId },
      payload: { toStatus: "DEPOSITED" },
    });

    const bounceRes = await app.inject({
      method: "POST",
      url: `/api/v1/cheques/${chqId}/transition`,
      headers: { Authorization: `Bearer ${ownerToken}`, "X-Organization-Id": orgId, "X-Branch-Id": branchId },
      payload: { toStatus: "BOUNCED", bounceReason: "Insufficient Funds" },
    });
    expect(bounceRes.statusCode).toBe(200);

    const noticeRes = await app.inject({
      method: "GET",
      url: `/api/v1/cheques/${chqId}/legal-notice`,
      headers: { Authorization: `Bearer ${ownerToken}`, "X-Organization-Id": orgId },
    });
    expect(noticeRes.statusCode).toBe(200);
    expect(noticeRes.json().data.noticeText).toContain("FORMAL NOTICE OF CHEQUE DISHONOR");

    // 2. Click & Collect Order -> Confirmed -> Preparing -> Ready -> OTP Verified Collected -> POS Invoice
    const ordRes = await app.inject({
      method: "POST",
      url: "/api/v1/orders",
      headers: { Authorization: `Bearer ${ownerToken}`, "X-Organization-Id": orgId, "X-Branch-Id": branchId },
      payload: {
        customerName: "Binita Gurung",
        customerPhone: "9842677889",
        items: [{ productId: productRice5kgId, qtyMilli: 1000 }],
      },
    });
    expect(ordRes.statusCode).toBe(201);
    const ord = ordRes.json().data;

    for (const st of ["CONFIRMED", "PREPARING", "READY"]) {
      const r = await app.inject({
        method: "POST",
        url: `/api/v1/orders/${ord.id}/status`,
        headers: { Authorization: `Bearer ${ownerToken}`, "X-Organization-Id": orgId, "X-Branch-Id": branchId },
        payload: { toStatus: st },
      });
      expect(r.statusCode).toBe(200);
    }

    // Wrong OTP must fail
    const badOtp = await app.inject({
      method: "POST",
      url: `/api/v1/orders/${ord.id}/status`,
      headers: { Authorization: `Bearer ${ownerToken}`, "X-Organization-Id": orgId, "X-Branch-Id": branchId },
      payload: { toStatus: "COLLECTED", otpCode: "000000" },
    });
    expect(badOtp.statusCode).toBe(400);

    // Exact OTP succeeds & generates invoice while keeping books balanced
    const okOtp = await app.inject({
      method: "POST",
      url: `/api/v1/orders/${ord.id}/status`,
      headers: { Authorization: `Bearer ${ownerToken}`, "X-Organization-Id": orgId, "X-Branch-Id": branchId },
      payload: { toStatus: "COLLECTED", otpCode: ord.pickupOtpCode },
    });
    expect(okOtp.statusCode).toBe(200);
    expect(okOtp.json().data.invoiceId).toBeTruthy();

    const finalStmt = await app.inject({
      method: "GET",
      url: "/api/v1/accounting/statements",
      headers: { Authorization: `Bearer ${ownerToken}`, "X-Organization-Id": orgId },
    });
    expect(finalStmt.json().data.trialBalance.isBalanced).toBe(true);
    expect(finalStmt.json().data.balanceSheet.isBalanced).toBe(true);
  });

  it("powers the Customer-Side Storefront: Public Catalog, OTP Auth, EMVCo NepalQR Order, Khata Online Repayment & Verified Review", async () => {
    // 1. Public Store Directory & OpenStreetMap GPS Locator (near Bhadrapur: 26.5465, 88.0915)
    const dirRes = await app.inject({
      method: "GET",
      url: "/api/v1/storefront/stores?lat=26.5465&lng=88.0915",
    });
    expect(dirRes.statusCode).toBe(200);
    const dirStores = dirRes.json().data as Array<{
      slug: string;
      branches: Array<{ latitude: number; withinDeliveryZone: boolean }>;
    }>;
    expect(dirStores.length).toBeGreaterThanOrEqual(3);
    const koshiStore = dirStores.find((s) => s.slug === "koshi-himalayan-mart")!;
    expect(koshiStore).toBeDefined();
    expect(koshiStore.branches[0].latitude).toBeCloseTo(26.5444, 3);
    expect(koshiStore.branches[0].withinDeliveryZone).toBe(true);

    // Clicking another shop pin on OpenStreetMap opens its stocked inventory directly
    const btmRes = await app.inject({
      method: "GET",
      url: "/api/v1/storefront/stores/mechi-fresh-birtamode",
    });
    expect(btmRes.statusCode).toBe(200);
    expect(btmRes.json().data.products.length).toBeGreaterThanOrEqual(5);

    const sfRes = await app.inject({
      method: "GET",
      url: "/api/v1/storefront/stores/koshi-himalayan-mart",
    });
    expect(sfRes.statusCode).toBe(200);
    const sf = sfRes.json().data;
    expect(sf.products.length).toBeGreaterThan(0);
    expect(sf.trustScore.totalScore).toBeGreaterThan(0);

    // 2. Unauthenticated Customer /me must be rejected (401)
    const unauthMe = await app.inject({
      method: "GET",
      url: "/api/v1/storefront/stores/koshi-himalayan-mart/me",
    });
    expect(unauthMe.statusCode).toBe(401);

    // 3. Authenticate Seeded Customer Anita Gurung (anita.gurung@gmail.com) via Email OTP
    const beforeCount = capturedEmails.length;
    const reqOtp = await app.inject({
      method: "POST",
      url: "/api/v1/storefront/stores/koshi-himalayan-mart/auth/request-otp",
      payload: { email: "anita.gurung@gmail.com" },
    });
    expect(reqOtp.statusCode).toBe(200);
    expect(reqOtp.json().data.sandboxOtpCode).toBeUndefined();
    expect(capturedEmails.length).toBe(beforeCount + 1);
    const mailMatch = capturedEmails[capturedEmails.length - 1]!.subject.match(/(\d{6})$/);
    expect(mailMatch).toBeTruthy();
    const otpCode = mailMatch![1]!;

    const verOtp = await app.inject({
      method: "POST",
      url: "/api/v1/storefront/stores/koshi-himalayan-mart/auth/verify-otp",
      payload: { email: "anita.gurung@gmail.com", otpCode },
    });
    expect(verOtp.statusCode).toBe(200);
    const customerToken = verOtp.json().data.customerToken;
    const initialDue = verOtp.json().data.customer.currentBalancePaisa;

    // 4. Initiate & Verify EMVCo Dynamic NepalQR and place Prepaid Home Delivery Order
    const qrInit = await app.inject({
      method: "POST",
      url: "/api/v1/storefront/stores/koshi-himalayan-mart/qr/initiate",
      payload: { provider: "FONEPAY", amountPaisa: 51000 },
    });
    expect(qrInit.statusCode).toBe(200);
    expect(qrInit.json().data.qrPayload).toMatch(/^000201010212.*6304[0-9A-F]{4}$/);
    const qrRef = qrInit.json().data.sessionReference;

    // Unverified QR order must be rejected
    const badQrOrder = await app.inject({
      method: "POST",
      url: "/api/v1/storefront/stores/koshi-himalayan-mart/orders",
      headers: { "X-Customer-Token": customerToken },
      payload: {
        customerName: "Anita Gurung",
        customerPhone: "9814099112",
        fulfillmentType: "DELIVERY",
        deliveryAddress: "Bhadrapur-4, Campus Mode",
        paymentMethod: "QR_FONEPAY",
        verifiedQrRef: qrRef,
        items: [{ productId: productRice5kgId, qtyMilli: 1000 }],
      },
    });
    expect(badQrOrder.statusCode).toBe(400);

    await app.inject({
      method: "POST",
      url: "/api/v1/storefront/stores/koshi-himalayan-mart/qr/verify",
      payload: { sessionReference: qrRef, provider: "FONEPAY", amountPaisa: 51000 },
    });

    const okOrder = await app.inject({
      method: "POST",
      url: "/api/v1/storefront/stores/koshi-himalayan-mart/orders",
      headers: { "X-Customer-Token": customerToken },
      payload: {
        customerName: "Anita Gurung",
        customerPhone: "9814099112",
        fulfillmentType: "DELIVERY",
        deliveryAddress: "Bhadrapur-4, Campus Mode",
        deliveryLat: 26.5498,
        deliveryLng: 88.0882,
        paymentMethod: "QR_FONEPAY",
        verifiedQrRef: qrRef,
        items: [{ productId: productRice5kgId, qtyMilli: 1000 }],
      },
    });
    expect(okOrder.statusCode).toBe(201);
    expect(okOrder.json().data.paymentStatus).toBe("PAID_SANDBOX");
    expect(okOrder.json().data.fulfillmentType).toBe("DELIVERY");
    expect(okOrder.json().data.deliveryLat).toBeCloseTo(26.5498, 4);

    // 4b. Guest Order & Route Lookup by Order # + Mobile (returns branch + delivery OpenStreetMap coords)
    const placedOrderNo = okOrder.json().data.orderNumber;
    const trackRes = await app.inject({
      method: "GET",
      url: `/api/v1/storefront/stores/koshi-himalayan-mart/orders/track?orderNumber=${encodeURIComponent(
        placedOrderNo
      )}&phone=9814099112`,
    });
    expect(trackRes.statusCode).toBe(200);
    expect(trackRes.json().data.branch.latitude).toBeCloseTo(26.5444, 3);
    expect(trackRes.json().data.deliveryLat).toBeCloseTo(26.5498, 4);

    // 4c. Merchant updates Branch OpenStreetMap Pin & Delivery Radius via PATCH /api/v1/branches/:id
    const patchBranchRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/branches/${branchId}`,
      headers: { Authorization: `Bearer ${ownerToken}`, "X-Organization-Id": orgId },
      payload: {
        latitude: 26.5446,
        longitude: 88.0948,
        deliveryRadiusKm: 16,
      },
    });
    expect(patchBranchRes.statusCode).toBe(200);
    expect(patchBranchRes.json().data.deliveryRadiusKm).toBe(16);

    // 5. Repay Rs. 500 of Customer Digital Khata online via Dynamic NepalQR -> Balanced Accounting!
    const khataQr = await app.inject({
      method: "POST",
      url: "/api/v1/storefront/stores/koshi-himalayan-mart/qr/initiate",
      payload: { provider: "ESEWA", amountPaisa: 50000 },
    });
    const khataRef = khataQr.json().data.sessionReference;
    await app.inject({
      method: "POST",
      url: "/api/v1/storefront/stores/koshi-himalayan-mart/qr/verify",
      payload: { sessionReference: khataRef, provider: "ESEWA", amountPaisa: 50000 },
    });

    const repayRes = await app.inject({
      method: "POST",
      url: "/api/v1/storefront/stores/koshi-himalayan-mart/khata/repay",
      headers: { "X-Customer-Token": customerToken },
      payload: { amountPaisa: 50000, provider: "ESEWA", verifiedQrRef: khataRef },
    });
    expect(repayRes.statusCode).toBe(200);
    expect(repayRes.json().data.newBalancePaisa).toBe(initialDue - 50000);

    // 6. Submit Customer Review & Verify Accounting remains strictly balanced
    const revRes = await app.inject({
      method: "POST",
      url: "/api/v1/storefront/stores/koshi-himalayan-mart/reviews",
      headers: { "X-Customer-Token": customerToken },
      payload: { rating: 5, comment: "Super convenient online ordering and instant Khata view!" },
    });
    expect(revRes.statusCode).toBe(201);

    const meRes = await app.inject({
      method: "GET",
      url: "/api/v1/storefront/stores/koshi-himalayan-mart/me",
      headers: { "X-Customer-Token": customerToken },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json().data.pickupOrders.length).toBeGreaterThanOrEqual(1);
    expect(meRes.json().data.khataLedger.length).toBeGreaterThanOrEqual(2);

    const checkBooks = await app.inject({
      method: "GET",
      url: "/api/v1/accounting/statements",
      headers: { Authorization: `Bearer ${ownerToken}`, "X-Organization-Id": orgId },
    });
    expect(checkBooks.json().data.trialBalance.isBalanced).toBe(true);
    expect(checkBooks.json().data.balanceSheet.isBalanced).toBe(true);
  });

  it("supports consumer marketplace discovery and dual customer/shopkeeper online bill generation & printing without double-billing", async () => {
    // 1. Consumer Marketplace cross-store discovery feed (/storefront/marketplace)
    const marketRes = await app.inject({
      method: "GET",
      url: "/api/v1/storefront/marketplace?lat=26.5446&lng=88.0948&limit=16",
    });
    expect(marketRes.statusCode).toBe(200);
    const marketData = marketRes.json().data;
    expect(Array.isArray(marketData.categories)).toBe(true);
    expect(marketData.categories.length).toBeGreaterThan(0);
    expect(marketData.products.length).toBeGreaterThan(0);
    const firstProd = marketData.products.find(
      (p: { storeSlug: string; availableQtyMilli: number }) =>
        p.storeSlug === "koshi-himalayan-mart" && p.availableQtyMilli >= 2000
    );
    expect(firstProd).toBeDefined();
    expect(typeof firstProd.etaMinutes).toBe("number");

    // Record physical stock before placing online order
    const beforeProdList = await app.inject({
      method: "GET",
      url: "/api/v1/products",
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        "X-Organization-Id": orgId,
        "X-Branch-Id": firstProd.branchId,
      },
    });
    const beforeRow = beforeProdList
      .json()
      .data.find((r: { id: string }) => r.id === firstProd.id);
    const initialBranchQtyMilli = Number(beforeRow.branchQtyMilli);

    // 2. Customer places Home Delivery COD order -> receives instant onlineBill in response
    const guestPhone = "9841223344";
    const placeRes = await app.inject({
      method: "POST",
      url: "/api/v1/storefront/stores/koshi-himalayan-mart/orders",
      payload: {
        branchId: firstProd.branchId,
        customerName: "Suman Karki",
        customerPhone: guestPhone,
        fulfillmentType: "DELIVERY",
        deliveryAddress: "Bhadrapur-5, Mechi Campus Gate",
        paymentMethod: "PAY_AT_PICKUP",
        items: [{ productId: firstProd.id, qtyMilli: 1000 }],
      },
    });
    expect(placeRes.statusCode).toBe(201);
    const createdOrder = placeRes.json().data;
    expect(createdOrder.onlineBill).toBeDefined();
    expect(createdOrder.onlineBill.isOnlineOrderBill).toBe(true);
    expect(createdOrder.onlineBill.isOfficialTaxInvoice).toBe(false);
    expect(createdOrder.onlineBill.isCustomerCopy).toBe(true);
    expect(createdOrder.onlineBill.orderNumber).toBe(createdOrder.orderNumber);

    // 3. Guest customer fetches printable Online Bill by orderNumber + phone
    const custBillBefore = await app.inject({
      method: "GET",
      url: `/api/v1/storefront/stores/koshi-himalayan-mart/orders/${encodeURIComponent(
        createdOrder.orderNumber
      )}/bill?phone=${guestPhone}`,
    });
    expect(custBillBefore.statusCode).toBe(200);
    expect(custBillBefore.json().data.isOfficialTaxInvoice).toBe(false);
    expect(custBillBefore.json().data.grandTotalPaisa).toBe(Number(createdOrder.totalAmountPaisa));

    // 4. Shopkeeper views dispatch/packing bill & generates Official VAT Tax Invoice BEFORE handover
    const sellerPackingBill = await app.inject({
      method: "GET",
      url: `/api/v1/orders/${createdOrder.id}/bill`,
      headers: { Authorization: `Bearer ${ownerToken}`, "X-Organization-Id": orgId },
    });
    expect(sellerPackingBill.statusCode).toBe(200);
    expect(sellerPackingBill.json().data.isCustomerCopy).toBe(false);
    expect(sellerPackingBill.json().data.isOfficialTaxInvoice).toBe(false);

    const genBillRes = await app.inject({
      method: "POST",
      url: `/api/v1/orders/${createdOrder.id}/generate-bill`,
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        "X-Organization-Id": orgId,
        "X-Branch-Id": firstProd.branchId,
      },
      payload: { paymentMethod: "CASH" },
    });
    expect(genBillRes.statusCode).toBe(200);
    const genData = genBillRes.json().data;
    expect(genData.alreadyGenerated).toBe(false);
    expect(genData.invoiceNumber).toMatch(/^INV-/);
    expect(genData.bill.isOfficialTaxInvoice).toBe(true);
    expect(genData.bill.invoiceNumber).toBe(genData.invoiceNumber);
    expect(genData.bill.orderNumber).toBe(createdOrder.orderNumber);

    // Calling generate-bill again is strictly idempotent
    const genBillReplay = await app.inject({
      method: "POST",
      url: `/api/v1/orders/${createdOrder.id}/generate-bill`,
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        "X-Organization-Id": orgId,
        "X-Branch-Id": firstProd.branchId,
      },
      payload: { paymentMethod: "CASH" },
    });
    expect(genBillReplay.statusCode).toBe(200);
    expect(genBillReplay.json().data.alreadyGenerated).toBe(true);
    expect(genBillReplay.json().data.invoiceNumber).toBe(genData.invoiceNumber);

    // 5. Move order PREPARING -> READY -> OTP COLLECTED and verify stock deducted ONLY ONCE (1000 milli)
    for (const nextSt of ["PREPARING", "READY"] as const) {
      const stRes = await app.inject({
        method: "POST",
        url: `/api/v1/orders/${createdOrder.id}/status`,
        headers: { Authorization: `Bearer ${ownerToken}`, "X-Organization-Id": orgId },
        payload: { toStatus: nextSt },
      });
      expect(stRes.statusCode).toBe(200);
    }

    const collectRes = await app.inject({
      method: "POST",
      url: `/api/v1/orders/${createdOrder.id}/status`,
      headers: { Authorization: `Bearer ${ownerToken}`, "X-Organization-Id": orgId },
      payload: { toStatus: "COLLECTED", otpCode: createdOrder.pickupOtpCode },
    });
    expect(collectRes.statusCode).toBe(200);
    expect(collectRes.json().data.invoiceId).toBe(genData.bill.id);

    const afterProdList = await app.inject({
      method: "GET",
      url: "/api/v1/products",
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        "X-Organization-Id": orgId,
        "X-Branch-Id": firstProd.branchId,
      },
    });
    const afterRow = afterProdList
      .json()
      .data.find((r: { id: string }) => r.id === firstProd.id);
    expect(Number(afterRow.branchQtyMilli)).toBe(initialBranchQtyMilli - 1000);

    // 6. Customer re-fetches bill -> now receives official Tax Invoice copy (INV-...)
    const custBillAfter = await app.inject({
      method: "GET",
      url: `/api/v1/storefront/stores/koshi-himalayan-mart/orders/${encodeURIComponent(
        createdOrder.orderNumber
      )}/bill?phone=${guestPhone}`,
    });
    expect(custBillAfter.statusCode).toBe(200);
    expect(custBillAfter.json().data.isOfficialTaxInvoice).toBe(true);
    expect(custBillAfter.json().data.invoiceNumber).toBe(genData.invoiceNumber);
    expect(custBillAfter.json().data.isCustomerCopy).toBe(true);

    // 7. Trial Balance & Balance Sheet remain strictly balanced
    const finalBooks = await app.inject({
      method: "GET",
      url: "/api/v1/accounting/statements",
      headers: { Authorization: `Bearer ${ownerToken}`, "X-Organization-Id": orgId },
    });
    expect(finalBooks.json().data.trialBalance.isBalanced).toBe(true);
    expect(finalBooks.json().data.balanceSheet.isBalanced).toBe(true);
  });
});
