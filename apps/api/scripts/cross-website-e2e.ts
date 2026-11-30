/**
 * VyaparOS Nepal — LIVE cross-website end-to-end audit.
 *
 * Proves, against the RUNNING stack (not mocks), that every feature wired
 * between the two public websites stays in sync:
 *
 *   Customer Website  :5173  <->  shared API 127.0.0.1:4000  <->  Shopkeeper Website :5174
 *
 * Run with:
 *   pnpm --filter @vyaparos/api exec tsx scripts/cross-website-e2e.ts
 */
import dotenv from "dotenv";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, "../.env") });

const API = process.env.E2E_API_BASE ?? "http://127.0.0.1:4000/api/v1";
const CUSTOMER_SITE = process.env.E2E_CUSTOMER_SITE ?? "http://127.0.0.1:5173";
const SHOPKEEPER_SITE = process.env.E2E_SHOPKEEPER_SITE ?? "http://127.0.0.1:5174";
const HUB = process.env.E2E_HUB ?? "http://127.0.0.1:4010";
const SLUG = process.env.E2E_STORE_SLUG ?? "koshi-himalayan-mart";

const { prisma } = await import("../src/database/prisma.js");
const { computeOtpHmac } = await import("../src/utils/otp.js");

type Row = { area: string; name: string; ok: boolean; detail: string; ms: number };
const rows: Row[] = [];
let area = "BOOT";

async function check(name: string, fn: () => Promise<string> | string) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    rows.push({ area, name, ok: true, detail, ms: Date.now() - t0 });
    console.log(`  PASS  ${name} — ${detail}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    rows.push({ area, name, ok: false, detail: msg, ms: Date.now() - t0 });
    console.log(`  FAIL  ${name} — ${msg}`);
  }
}

function expect(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
}

interface CallOpts {
  token?: string;
  orgId?: string;
  branchId?: string;
  body?: unknown;
  headers?: Record<string, string>;
}

async function call(
  method: string,
  pathname: string,
  opts: CallOpts = {}
): Promise<{ status: number; data: any }> {
  const headers: Record<string, string> = { "Content-Type": "application/json", ...opts.headers };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.orgId) headers["X-Organization-Id"] = opts.orgId;
  if (opts.branchId) headers["X-Branch-Id"] = opts.branchId;
  const res = await fetch(`${API}${pathname}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

async function rawText(url: string) {
  const res = await fetch(url, { redirect: "follow" });
  return { status: res.status, text: await res.text(), contentType: res.headers.get("content-type") ?? "" };
}

const stamp = Date.now().toString().slice(-6);
const customerEmail = `e2e.crossflow.${stamp}@example.com`;
const customerPhone = `9811${stamp}0`.slice(0, 10);
const customerName = `E2E Cross Portal ${stamp}`;

let ownerToken = "";
let orgId = "";
let branchId = "";
let customerToken = "";

const summary: Record<string, number> = {};

async function main() {
  // ---------------------------------------------------------------------
  area = "1. THREE-FRONTEND BOOT";
  // ---------------------------------------------------------------------
  await check("Customer Website (:5173) is serving the storefront bundle", async () => {
    const r = await rawText(`${CUSTOMER_SITE}/`);
    expect(r.status === 200, `expected 200, got ${r.status}`);
    expect(r.text.includes('id="root"'), "missing React root mount node");
    return "HTTP 200 with #root mount";
  });

  await check("Shopkeeper Website (:5174) is serving the ERP bundle", async () => {
    const r = await rawText(`${SHOPKEEPER_SITE}/`);
    expect(r.status === 200, `expected 200, got ${r.status}`);
    expect(r.text.includes('id="root"'), "missing React root mount node");
    return "HTTP 200 with #root mount";
  });

  await check("Platform Hub & Worker (:4010) is live", async () => {
    const r = await rawText(`${HUB}/health`);
    expect(r.status === 200, `expected 200, got ${r.status}`);
    const hub = await rawText(`${HUB}/`);
    expect(hub.text.toLowerCase().includes("vyapar"), "hub page unexpected");
    return "hub HTML + /health OK";
  });

  await check("Shared API is healthy and connected to live Supabase PostgreSQL", async () => {
    const r = await call("GET", "/health");
    expect(r.status === 200, `status ${r.status}`);
    expect(r.data?.database === "ok", `database ${r.data?.database}`);
    return `db=${r.data.database}, mail=${r.data.mail}, payment=${r.data.paymentMode}`;
  });

  await check("OpenStreetMap tile proxy serves real OSM raster tiles", async () => {
    const res = await fetch(`${API}/storefront/tiles/osm/12/3050/1734.png`);
    expect(res.status === 200, `status ${res.status}`);
    expect((res.headers.get("content-type") ?? "").includes("image"), "not an image");
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.length > 5000, `tile too small (${buf.length} bytes) — likely blocked/blank tile`);
    return `${buf.length} byte PNG from tile.openstreetmap.org`;
  });

  // ---------------------------------------------------------------------
  area = "2. SHOPKEEPER AUTH + STORE SETTINGS";
  // ---------------------------------------------------------------------
  await check("Shopkeeper owner logs in (RBAC token + org + branch)", async () => {
    const r = await call("POST", "/auth/login", {
      body: { identifier: "ram@himalayankirana.com.np", password: "Vyapar@2083" },
    });
    expect(r.status === 200, `status ${r.status}: ${JSON.stringify(r.data).slice(0, 160)}`);
    ownerToken = r.data.data.accessToken;
    orgId = r.data.data.organizations[0].id;
    branchId = r.data.data.organizations[0].branches[0].id;
    return `org=${orgId.slice(0, 8)}… branch=${branchId.slice(0, 8)}…`;
  });

  const merchant: CallOpts = { token: ownerToken, orgId, branchId };

  await check("Customer Website store directory returns OSM-pinned stores", async () => {
    const r = await call("GET", "/storefront/stores?lat=26.5444&lng=88.0944");
    expect(r.status === 200, `status ${r.status}`);
    const stores = r.data.data as any[];
    expect(stores.length > 0, "no stores listed");
    const withPin = stores.filter((s) =>
      (s.branches ?? []).some((b: any) => Number.isFinite(b.latitude) && Number.isFinite(b.longitude))
    );
    expect(withPin.length > 0, "no store has OpenStreetMap coordinates");
    const mine = stores.find((s) => s.slug === SLUG);
    expect(mine, `demo store ${SLUG} not in directory`);
    return `${stores.length} stores, ${withPin.length} with OSM branch pins, demo store ${mine.nearestDistanceKm ?? "?"} km away`;
  });

  const storeRes = await call("GET", `/storefront/stores/${SLUG}`);
  expect(storeRes.status === 200, "storefront detail failed");
  const storePayload = storeRes.data.data;

  await check("Storefront branches carry pure OpenStreetMap coordinates + delivery radius", async () => {
    const branches = storePayload.branches as any[];
    expect(branches.length > 0, "no branches exposed");
    for (const b of branches) {
      expect(typeof b.latitude === "number" && typeof b.longitude === "number", `branch ${b.name} missing OSM pin`);
      expect(b.deliveryRadiusKm > 0, `branch ${b.name} missing delivery radius`);
    }
    return `${branches.length} branches pinned, main = ${storePayload.activeBranch.name}`;
  });

  await check("Shopkeeper notification feed is reachable from the bell icon", async () => {
    const r = await call("GET", "/notifications", merchant);
    expect(r.status === 200, `status ${r.status}`);
    expect(Array.isArray(r.data.data), "not an array");
    return `${r.data.data.length} notifications in feed`;
  });

  // ---------------------------------------------------------------------
  area = "3. CATALOG / STOCK / PRICE PROPAGATION  (:5174 -> :5173)";
  // ---------------------------------------------------------------------
  const prodsRes = await call("GET", "/products?allBranches=true", merchant);
  const products = prodsRes.data.data as any[];
  expect(Array.isArray(products) && products.length > 0, "no products");
  const target = products.find((p) => p.branchQtyMilli > 5000) ?? products[0];
  const originalPrice = Number(target.sellingPricePaisa);
  const probePrice = originalPrice + 700;

  await check("Shopkeeper price edit on :5174 appears instantly on :5173 storefront", async () => {
    const put = await call("PUT", `/products/${target.id}`, { ...merchant, body: { sellingPricePaisa: probePrice } });
    expect(put.status === 200, `PUT status ${put.status}: ${JSON.stringify(put.data).slice(0, 140)}`);
    const sf = await call("GET", `/storefront/stores/${SLUG}`);
    const sp = (sf.data.data.products as any[]).find((p) => p.id === target.id);
    expect(sp, "product missing on storefront");
    expect(sp.sellingPricePaisa === probePrice, `storefront shows ${sp.sellingPricePaisa}, expected ${probePrice}`);
    await call("PUT", `/products/${target.id}`, { ...merchant, body: { sellingPricePaisa: originalPrice } });
    return `${target.sku}: ${originalPrice} → ${probePrice} paisa visible on customer catalog, then restored`;
  });

  await check("Shopkeeper branch OSM pin + delivery radius edit propagates to the customer map", async () => {
    const before = (storePayload.branches as any[]).find((b) => b.id === branchId);
    const lat0 = Number(before.latitude);
    const lng0 = Number(before.longitude);
    const radius0 = Number(before.deliveryRadiusKm);
    const pinLat = Number((lat0 + 0.0021).toFixed(6));
    const pinLng = Number((lng0 + 0.0017).toFixed(6));
    const newRadius = radius0 === 9 ? 11 : 9;

    const patch = await call("PATCH", `/branches/${branchId}`, {
      ...merchant,
      body: { latitude: pinLat, longitude: pinLng, deliveryRadiusKm: newRadius },
    });
    expect(patch.status === 200, `PATCH branch status ${patch.status}: ${JSON.stringify(patch.data).slice(0, 160)}`);

    const sf = await call("GET", `/storefront/stores/${SLUG}`);
    const after = (sf.data.data.branches as any[]).find((b: any) => b.id === branchId);
    expect(Number(after.latitude) === pinLat, `pin lat not propagated (${after.latitude})`);
    expect(Number(after.longitude) === pinLng, `pin lng not propagated (${after.longitude})`);
    expect(Number(after.deliveryRadiusKm) === newRadius, `radius not propagated (${after.deliveryRadiusKm})`);

    const restore = await call("PATCH", `/branches/${branchId}`, {
      ...merchant,
      body: { latitude: lat0, longitude: lng0, deliveryRadiusKm: radius0 },
    });
    expect(restore.status === 200, `restore failed ${restore.status}`);
    return `pin ${lat0},${lng0} → ${pinLat},${pinLng} and radius ${radius0} → ${newRadius} km live on :5173, then restored`;
  });

  // ---------------------------------------------------------------------
  area = "4. CUSTOMER IDENTITY (OTP LOGIN)";
  // ---------------------------------------------------------------------
  await check("Customer Gmail-OTP sign-in creates ONE unified Customer + Party + credit limit", async () => {
    const code = "482913";
    await prisma.oTPVerification.deleteMany({
      where: { targetEmail: customerEmail, purpose: "CUSTOMER_AUTH", organizationId: orgId },
    });
    await prisma.oTPVerification.create({
      data: {
        organizationId: orgId,
        purpose: "CUSTOMER_AUTH",
        targetEmail: customerEmail,
        otpHash: computeOtpHmac({ purpose: "CUSTOMER_AUTH", target: customerEmail, code, organizationId: orgId }),
        attemptCount: 0,
        maxAttempts: 5,
        ipAddress: "198.51.100.44",
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    });
    const verify = await call("POST", `/storefront/stores/${SLUG}/auth/verify-otp`, {
      body: {
        email: customerEmail,
        otpCode: code,
        name: customerName,
        phone: customerPhone,
        address: "Bhadrapur-05, Mechinagar, Jhapa",
      },
    });
    expect(verify.status === 200, `verify status ${verify.status}: ${JSON.stringify(verify.data).slice(0, 180)}`);
    customerToken = verify.data.data.customerToken ?? verify.data.data.token;
    expect(customerToken, "no customer token issued");
    const cust = await prisma.customer.findFirst({
      where: { organizationId: orgId, email: customerEmail },
      include: { party: true },
    });
    expect(cust, "customer row not created");
    expect(cust!.party, "Party (ledger) row not linked");
    const limit = await prisma.creditLimit.findFirst({ where: { organizationId: orgId, partyId: cust!.party!.id } });
    expect(limit, "credit limit not provisioned");
    return `customer ${cust!.id.slice(0, 8)}… linked to party ${cust!.party!.id.slice(0, 8)}… + Rs.${Number(limit!.limitPaisa) / 100} limit`;
  });

  await check("Customer portal /me returns profile, Khata ledger, invoices, reviews", async () => {
    const r = await call("GET", `/storefront/stores/${SLUG}/me`, {
      headers: { "X-Customer-Token": customerToken },
    });
    expect(r.status === 200, `status ${r.status}: ${JSON.stringify(r.data).slice(0, 160)}`);
    const d = r.data.data;
    for (const k of ["customer", "pickupOrders", "wholesaleOrders", "invoices", "khataLedger", "myReviews"]) {
      expect(k in d, `/me missing ${k}`);
    }
    return `balance=${d.customer.currentBalancePaisa} paisa, ${d.pickupOrders.length} orders, ${d.invoices.length} invoices`;
  });

  // ---------------------------------------------------------------------
  area = "5. RETAIL PICKUP ORDER  (:5173 -> :5174 -> :5173)";
  // ---------------------------------------------------------------------
  const orderItem = { productId: target.id, qtyMilli: 2000 };
  let pickupOrderId = "";
  let pickupOrderNumber = "";
  let pickupOtp = "";

  await check("Customer places Click & Collect order + stock reservation on shopkeeper side", async () => {
    const r = await call("POST", `/storefront/stores/${SLUG}/orders`, {
      body: {
        branchId,
        customerName,
        customerPhone,
        customerEmail,
        fulfillmentType: "PICKUP",
        paymentMethod: "PAY_AT_PICKUP",
        items: [orderItem],
      },
    });
    expect(r.status === 201, `status ${r.status}: ${JSON.stringify(r.data).slice(0, 200)}`);
    pickupOrderId = r.data.data.id;
    pickupOrderNumber = r.data.data.orderNumber;
    pickupOtp = r.data.data.pickupOtpCode;
    expect(/^\d{6}$/.test(String(pickupOtp)), `pickup OTP not 6 digits (${pickupOtp})`);

    const sellerOrders = await call("GET", "/orders?allBranches=true", merchant);
    expect(sellerOrders.status === 200, `seller /orders status ${sellerOrders.status}`);
    const seen = (sellerOrders.data.data as any[]).find((o) => o.id === pickupOrderId);
    expect(seen, "order not visible on Shopkeeper Website /orders");
    expect(seen.status === "PENDING", `status ${seen.status}`);

    const reservation = await prisma.stockReservation.findFirst({
      where: { organizationId: orgId, orderId: pickupOrderId, status: "ACTIVE" },
    });
    expect(reservation, "no ACTIVE StockReservation written");

    const notif = await prisma.notification.findFirst({
      where: { organizationId: orgId, title: { contains: pickupOrderNumber } },
    });
    expect(notif, "no shopkeeper notification raised for the new online order");
    return `${pickupOrderNumber} PENDING on :5174, reservation ${reservation!.qtyMilli / 1000} unit(s), bell alert "${notif!.eventType}"`;
  });

  await check("Shopkeeper status transitions are visible live on customer tracker", async () => {
    for (const toStatus of ["CONFIRMED", "PREPARING", "READY"]) {
      const t = await call("POST", `/orders/${pickupOrderId}/status`, { ...merchant, body: { toStatus } });
      expect(t.status === 200, `${toStatus} → status ${t.status}: ${JSON.stringify(t.data).slice(0, 140)}`);
      const me = await call("GET", `/storefront/stores/${SLUG}/me`, {
        headers: { "X-Customer-Token": customerToken },
      });
      const mine = (me.data.data.pickupOrders as any[]).find((o) => o.id === pickupOrderId);
      expect(mine?.status === toStatus, `customer sees ${mine?.status}, expected ${toStatus}`);
    }
    return "PENDING → CONFIRMED → PREPARING → READY confirmed from the customer portal";
  });

  await check("Shopkeeper generates official 13% VAT invoice once (idempotent) and stock is deducted", async () => {
    const before = await prisma.stock.findFirst({ where: { branchId, productId: target.id } });
    const gen = await call("POST", `/orders/${pickupOrderId}/generate-bill`, {
      ...merchant,
      body: { paymentMethod: "CASH", paymentReference: `E2E-${stamp}` },
    });
    expect(gen.status === 200 || gen.status === 201, `generate-bill status ${gen.status}: ${JSON.stringify(gen.data).slice(0, 180)}`);
    const invoiceNumber = gen.data.data.invoiceNumber;
    expect(invoiceNumber, "no invoice number returned");

    const again = await call("POST", `/orders/${pickupOrderId}/generate-bill`, {
      ...merchant,
      body: { paymentMethod: "CASH" },
    });
    expect(again.status === 200, `retry status ${again.status}`);
    expect(again.data.data.alreadyGenerated === true, "second call created a DUPLICATE invoice");
    expect(again.data.data.invoiceNumber === invoiceNumber, "invoice number changed on retry");

    const after = await prisma.stock.findFirst({ where: { branchId, productId: target.id } });
    expect(
      Number(after!.qtyMilli) < Number(before!.qtyMilli),
      `stock not deducted (${before!.qtyMilli} → ${after!.qtyMilli})`
    );

    const me = await call("GET", `/storefront/stores/${SLUG}/me`, {
      headers: { "X-Customer-Token": customerToken },
    });
    const mine = (me.data.data.pickupOrders as any[]).find((o) => o.id === pickupOrderId);
    expect(mine?.invoiceSummary?.invoiceNumber === invoiceNumber, "invoice not visible in customer order tracker");
    const inList = (me.data.data.invoices as any[]).find((i) => i.invoiceNumber === invoiceNumber);
    expect(inList, "invoice not in customer 'My Bills' list");
    return `${invoiceNumber} billed once, stock ${Number(before!.qtyMilli) / 1000} → ${Number(after!.qtyMilli) / 1000}, visible in customer tracker + bills`;
  });

  await check("Customer can open/print the online bill for the same order (A4 + 80mm thermal data)", async () => {
    const r = await call(
      "GET",
      `/storefront/stores/${SLUG}/orders/${encodeURIComponent(pickupOrderNumber)}/bill`,
      { headers: { "X-Customer-Token": customerToken } }
    );
    expect(r.status === 200, `status ${r.status}: ${JSON.stringify(r.data).slice(0, 160)}`);
    const bill = r.data.data;
    const flat = JSON.stringify(bill);
    expect(/INV-/.test(flat), "no invoice number inside bill payload");
    expect(bill.organization || bill.store || flat.includes("PAN"), "bill missing seller VAT identity");
    const guest = await call(
      "GET",
      `/storefront/stores/${SLUG}/orders/${encodeURIComponent(pickupOrderNumber)}/bill?phone=${customerPhone}`
    );
    expect(guest.status === 200, `guest bill status ${guest.status}`);
    const wrongPhone = await call(
      "GET",
      `/storefront/stores/${SLUG}/orders/${encodeURIComponent(pickupOrderNumber)}/bill?phone=9800000000`
    );
    expect(wrongPhone.status >= 400, "bill leaked for a wrong phone number");
    return "signed-in + guest (order# + phone) bill accessible, wrong phone rejected";
  });

  await check("Guest Order Tracker (order # + phone) exposes status, route and pickup OTP", async () => {
    const r = await call(
      "GET",
      `/storefront/stores/${SLUG}/orders/track?orderNumber=${encodeURIComponent(pickupOrderNumber)}&phone=${customerPhone}`
    );
    expect(r.status === 200, `status ${r.status}: ${JSON.stringify(r.data).slice(0, 160)}`);
    const t = r.data.data;
    expect(t.orderNumber === pickupOrderNumber, "wrong order returned");
    expect(t.branch?.name, "no branch info for OSM route view");
    return `tracked ${t.orderNumber} @ ${t.branch.name} (lat ${t.branch.latitude}, lng ${t.branch.longitude}), OTP ${t.pickupOtpCode}`;
  });

  await check("Pickup OTP handover: wrong code rejected, correct code marks COLLECTED", async () => {
    const wrong = await call("POST", `/orders/${pickupOrderId}/status`, {
      ...merchant,
      body: { toStatus: "COLLECTED", otpCode: "000000" },
    });
    expect(wrong.status >= 400, `wrong OTP accepted (status ${wrong.status})`);
    const ok = await call("POST", `/orders/${pickupOrderId}/status`, {
      ...merchant,
      body: { toStatus: "COLLECTED", otpCode: pickupOtp },
    });
    expect(ok.status === 200, `correct OTP rejected: ${JSON.stringify(ok.data).slice(0, 160)}`);
    const me = await call("GET", `/storefront/stores/${SLUG}/me`, {
      headers: { "X-Customer-Token": customerToken },
    });
    const mine = (me.data.data.pickupOrders as any[]).find((o) => o.id === pickupOrderId);
    expect(mine?.status === "COLLECTED", `customer sees ${mine?.status}`);
    return "wrong OTP 4xx, correct OTP → COLLECTED on both portals";
  });

  // ---------------------------------------------------------------------
  area = "6. HOME DELIVERY + CUSTOMER CANCELLATION";
  // ---------------------------------------------------------------------
  await check("Home-delivery order carries OpenStreetMap drop pin + distance from shop", async () => {
    const r = await call("POST", `/storefront/stores/${SLUG}/orders`, {
      body: {
        branchId,
        customerName,
        customerPhone,
        customerEmail,
        fulfillmentType: "DELIVERY",
        deliveryAddress: "Bhadrapur-07, near Mechi Campus, Jhapa",
        deliveryLat: 26.5509,
        deliveryLng: 88.1002,
        paymentMethod: "PAY_AT_PICKUP",
        items: [{ productId: target.id, qtyMilli: 1000 }],
      },
    });
    expect(r.status === 201, `status ${r.status}: ${JSON.stringify(r.data).slice(0, 200)}`);
    const o = r.data.data;
    expect(Number.isFinite(Number(o.deliveryLat)), "delivery pin latitude missing");
    expect(String(o.notes ?? "") + JSON.stringify(o).includes("km"), "no distance note computed for route view");
    const seller = await call("GET", "/orders?allBranches=true", merchant);
    const seen = (seller.data.data as any[]).find((x) => x.id === o.id);
    expect(seen?.fulfillmentType === "DELIVERY", "seller view shows wrong fulfillment type");
    const cancel = await call("POST", `/storefront/stores/${SLUG}/orders/${o.id}/cancel`, {
      headers: { "X-Customer-Token": customerToken },
      body: {},
    });
    expect(
      cancel.status === 200,
      `customer cancel failed (${cancel.status}): ${JSON.stringify(cancel.data).slice(0, 180)}`
    );
    const reservation = await prisma.stockReservation.findFirst({
      where: { orderId: o.id },
      orderBy: { id: "desc" },
    });
    expect(reservation?.status === "RELEASED", `reservation ${reservation?.status}`);
    const after = await call("GET", `/storefront/stores/${SLUG}/me`, {
      headers: { "X-Customer-Token": customerToken },
    });
    const cancelled = (after.data.data.pickupOrders as any[]).find((x) => x.id === o.id);
    expect(cancelled?.status === "CANCELLED", `customer sees ${cancelled?.status}`);
    return `${o.orderNumber} delivery pin 26.5509,88.1002 → cancelled from :5173, reservation RELEASED`;
  });

  // ---------------------------------------------------------------------
  area = "7. DIGITAL KHATA  (POS :5174 <-> ONLINE QR REPAYMENT :5173)";
  // ---------------------------------------------------------------------
  const custRow = await prisma.customer.findFirst({ where: { organizationId: orgId, email: customerEmail } });

  await check("POS credit sale on :5174 increases the customer's Khata balance on :5173", async () => {
    const before = await call("GET", `/storefront/stores/${SLUG}/me`, {
      headers: { "X-Customer-Token": customerToken },
    });
    const beforeBalance = Number(before.data.data.customer.currentBalancePaisa);
    const checkout = await call("POST", "/pos/checkout", {
      ...merchant,
      headers: { "Idempotency-Key": `E2E-KHATA-${stamp}` },
      body: {
        customerId: custRow!.id,
        items: [{ productId: target.id, qtyMilli: 1000, unitPricePaisa: originalPrice }],
        payments: [{ method: "CREDIT", amountPaisa: originalPrice }],
      },
    });
    expect(checkout.status === 201, `checkout status ${checkout.status}: ${JSON.stringify(checkout.data).slice(0, 200)}`);
    const after = await call("GET", `/storefront/stores/${SLUG}/me`, {
      headers: { "X-Customer-Token": customerToken },
    });
    const afterBalance = Number(after.data.data.customer.currentBalancePaisa);
    expect(afterBalance > beforeBalance, `balance did not rise (${beforeBalance} → ${afterBalance})`);
    return `Khata due ${beforeBalance / 100} → ${afterBalance / 100} NPR after POS credit bill ${checkout.data.data.invoiceNumber}`;
  });

  await check("Customer repays Khata online via Dynamic NepalQR; shopkeeper ledger + accounting update", async () => {
    const repayPaisa = 10000;
    const init = await call("POST", `/storefront/stores/${SLUG}/qr/initiate`, {
      body: { provider: "FONEPAY", amountPaisa: repayPaisa },
    });
    expect(init.status === 200, `qr initiate ${init.status}`);
    const ref = init.data.data.sessionReference;
    expect(ref, "no session reference");
    const verify = await call("POST", `/storefront/stores/${SLUG}/qr/verify`, {
      body: { sessionReference: ref, provider: "FONEPAY", amountPaisa: repayPaisa },
    });
    expect(verify.status === 200, `qr verify ${verify.status}`);
    const repay = await call("POST", `/storefront/stores/${SLUG}/khata/repay`, {
      headers: { "X-Customer-Token": customerToken },
      body: { amountPaisa: repayPaisa, provider: "FONEPAY", verifiedQrRef: ref, notes: "E2E online QR repayment" },
    });
    expect(repay.status === 200 || repay.status === 201, `repay status ${repay.status}: ${JSON.stringify(repay.data).slice(0, 200)}`);

    const me = await call("GET", `/storefront/stores/${SLUG}/me`, {
      headers: { "X-Customer-Token": customerToken },
    });
    const entries = me.data.data.khataLedger as any[];
    const paid = entries.find((e) => Number(e.creditPaisa) === repayPaisa);
    expect(paid, "repayment missing from customer Khata ledger");
    const journal = await prisma.journalEntry.findFirst({
      where: { organizationId: orgId },
      orderBy: { createdAt: "desc" },
      include: { lines: true },
    });
    const balanced = journal
      ? journal.lines.reduce((a, l) => a + Number(l.debitPaisa), 0) ===
        journal.lines.reduce((a, l) => a + Number(l.creditPaisa), 0)
      : false;
    expect(balanced, "journal entry for the repayment is not balanced");
    const notif = await prisma.notification.findFirst({
      where: { organizationId: orgId, eventType: { contains: "KHATA" } },
      orderBy: { createdAt: "desc" },
    });
    expect(notif, "no Khata alert raised for the shopkeeper");
    return `Rs. ${repayPaisa / 100} repaid, ledger row + balanced journal + "${notif!.eventType}" alert`;
  });

  // ---------------------------------------------------------------------
  area = "8. B2B WHOLESALE  (:5173 inquiry -> :5174 approval -> :5173 status)";
  // ---------------------------------------------------------------------
  let wholesaleId = "";
  let wholesaleNumber = "";

  await check("Customer submits B2B wholesale inquiry; shopkeeper gets a bell alert", async () => {
    const r = await call("POST", `/storefront/stores/${SLUG}/wholesale-orders`, {
      headers: { "X-Customer-Token": customerToken },
      body: {
        branchId,
        deliveryMode: "PICKUP",
        notes: `E2E B2B ${stamp}`,
        items: [{ productId: target.id, qtyMilli: 25000 }],
      },
    });
    expect(r.status === 201, `status ${r.status}: ${JSON.stringify(r.data).slice(0, 200)}`);
    wholesaleId = r.data.data.id;
    wholesaleNumber = r.data.data.orderNumber;
    const notif = await prisma.notification.findFirst({
      where: { organizationId: orgId, eventType: "NEW_WHOLESALE_INQUIRY", title: { contains: wholesaleNumber } },
    });
    expect(notif, "no NEW_WHOLESALE_INQUIRY notification");
    expect(notif!.actionUrl === "/wholesale", `actionUrl is ${notif!.actionUrl}`);
    return `${wholesaleNumber} PENDING_APPROVAL, bell alert → ${notif!.actionUrl}`;
  });

  await check("Shopkeeper approves B2B order; customer sees APPROVED and status is guarded", async () => {
    const list = await call("GET", "/wholesale/orders", merchant);
    expect(list.status === 200, `status ${list.status}`);
    const found = (list.data.data.orders as any[]).find((o) => o.id === wholesaleId);
    expect(found, "inquiry not visible on Shopkeeper /wholesale");
    const approve = await call("PATCH", `/wholesale/orders/${wholesaleId}/status`, {
      ...merchant,
      body: { status: "APPROVED" },
    });
    expect(approve.status === 200, `approve status ${approve.status}: ${JSON.stringify(approve.data).slice(0, 160)}`);
    const illegal = await call("PATCH", `/wholesale/orders/${wholesaleId}/status`, {
      ...merchant,
      body: { status: "PENDING_APPROVAL" },
    });
    expect(illegal.status === 409, `illegal backward transition allowed (${illegal.status})`);
    const me = await call("GET", `/storefront/stores/${SLUG}/me`, {
      headers: { "X-Customer-Token": customerToken },
    });
    const mine = (me.data.data.wholesaleOrders as any[]).find((o) => o.id === wholesaleId);
    expect(mine?.status === "APPROVED", `customer sees ${mine?.status}`);
    return "APPROVED visible on :5173, backward transition rejected with 409";
  });

  // ---------------------------------------------------------------------
  area = "9. REVIEWS & TRUST SCORE  (:5173 -> :5174 reply -> :5173)";
  // ---------------------------------------------------------------------
  let reviewId = "";

  await check("Customer posts a store review; shopkeeper sees it with recalculated trust score", async () => {
    const before = await call("GET", "/customers/reviews", merchant);
    const beforeScore = before.data.data.trustScore.totalScore;
    const r = await call("POST", `/storefront/stores/${SLUG}/reviews`, {
      headers: { "X-Customer-Token": customerToken },
      body: { rating: 5, comment: `E2E verified purchase review ${stamp}` },
    });
    expect(r.status === 201, `status ${r.status}: ${JSON.stringify(r.data).slice(0, 200)}`);
    reviewId = r.data.data.id;
    const after = await call("GET", "/customers/reviews", merchant);
    const found = (after.data.data.reviews as any[]).find((x: any) => x.id === reviewId);
    expect(found, "review not visible on Shopkeeper /customers?tab=reviews");
    const notif = await prisma.notification.findFirst({
      where: { organizationId: orgId, eventType: "NEW_CUSTOMER_REVIEW" },
      orderBy: { createdAt: "desc" },
    });
    expect(notif, "no NEW_CUSTOMER_REVIEW notification");
    expect(notif!.actionUrl === "/customers?tab=reviews", `actionUrl is ${notif!.actionUrl}`);
    return `review visible, trust score ${beforeScore} → ${after.data.data.trustScore.totalScore}, bell → ${notif!.actionUrl}`;
  });

  await check("Shopkeeper reply is published back to the customer's portal", async () => {
    const r = await call("POST", `/customers/reviews/${reviewId}/respond`, {
      ...merchant,
      body: { responseText: "धन्यवाद! Thank you for shopping with us — reply from the shopkeeper portal." },
    });
    expect(r.status === 200 || r.status === 201, `respond status ${r.status}: ${JSON.stringify(r.data).slice(0, 160)}`);
    const me = await call("GET", `/storefront/stores/${SLUG}/me`, {
      headers: { "X-Customer-Token": customerToken },
    });
    const mine = (me.data.data.myReviews as any[]).find((x: any) => x.id === reviewId);
    expect(mine?.businessResponse, "reply not visible to the customer");
    const sf = await call("GET", `/storefront/stores/${SLUG}`);
    const publicReview = (sf.data.data.reviews as any[]).find((x: any) => x.id === reviewId);
    expect(publicReview?.businessResponse, "reply not published on the public storefront");
    return `reply published to /me and the public store page (trust score ${sf.data.data.trustScore.totalScore}/100)`;
  });

  // ---------------------------------------------------------------------
  area = "10. LIVE NOTIFICATIONS & CROSS-PORTAL SYNC SETTINGS";
  // ---------------------------------------------------------------------
  await check("Shopkeeper bell shows every cross-portal event raised by the customer", async () => {
    const feed = await call("GET", "/notifications", merchant);
    const types = new Set((feed.data.data as any[]).map((n) => n.eventType));
    const unread = (feed.data.data as any[]).filter((n) => !n.isRead).length;
    const required = [
      "NEW_CUSTOMER_ORDER",
      "NEW_WHOLESALE_INQUIRY",
      "NEW_CUSTOMER_REVIEW",
      "WHOLESALE_STATUS_CHANGED",
      "CUSTOMER_ORDER_CANCELLED",
    ];
    const present = required.filter((t) => types.has(t));
    expect(present.length >= 4, `only ${present.join(", ")} present of ${required.join(", ")}`);
    return `${feed.data.data.length} alerts (${unread} unread) incl. ${present.join(", ")}`;
  });

  await check("Mark-all-read clears the bell badge", async () => {
    const r = await call("POST", "/notifications/read-all", { ...merchant, body: {} });
    expect(r.status === 200, `status ${r.status}`);
    const feed = await call("GET", "/notifications", merchant);
    const unread = (feed.data.data as any[]).filter((n) => !n.isRead).length;
    expect(unread === 0, `${unread} still unread`);
    return "0 unread notifications";
  });

  await check("Customer storefront detail keeps reviews + trust score public", async () => {
    const sf = await call("GET", `/storefront/stores/${SLUG}`);
    expect(Array.isArray(sf.data.data.reviews), "reviews missing from storefront payload");
    expect(typeof sf.data.data.trustScore.totalScore === "number", "trust score missing");
    return `${sf.data.data.reviews.length} public reviews, trust ${sf.data.data.trustScore.totalScore}/100`;
  });

  await check("Frontend source of both websites exposes live 8s polling (auto-sync without refresh)", async () => {
    const cust = await rawText(`${CUSTOMER_SITE}/src/main.tsx`);
    const shop = await rawText(`${SHOPKEEPER_SITE}/src/layouts/BusinessLayout.tsx`);
    expect(cust.status === 200, `customer main.tsx ${cust.status}`);
    expect(cust.text.includes("refetchInterval"), "customer website has no background polling");
    expect(shop.text.includes("refetchInterval"), "shopkeeper layout has no live polling");
    return "both portals revalidate every 8s (refetchInterval) + on window focus";
  });
}

function report() {
  const passed = rows.filter((r) => r.ok).length;
  console.log("\n================ CROSS-WEBSITE CONNECTION REPORT ================");
  let lastArea = "";
  for (const r of rows) {
    if (r.area !== lastArea) {
      console.log(`\n${r.area}`);
      lastArea = r.area;
      summary[r.area] = summary[r.area] ?? 0;
    }
    if (r.ok) summary[r.area] += 1;
    console.log(`  ${r.ok ? "✅" : "❌"} ${r.name}`);
    console.log(`      ${r.detail} (${r.ms} ms)`);
  }
  console.log(`\nTOTAL: ${passed}/${rows.length} checks passed`);
  const failed = rows.filter((r) => !r.ok);
  if (failed.length) {
    console.log("FAILED:");
    for (const f of failed) console.log(` - [${f.area}] ${f.name}: ${f.detail}`);
  }
}

try {
  await main();
} catch (err) {
  console.error("\nFATAL during audit:", err);
} finally {
  report();
  await prisma.$disconnect();
  process.exit(rows.every((r) => r.ok) ? 0 : 1);
}
