import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import { prisma } from "../database/prisma.js";
import {
  resetMailerQuotaForTesting,
  setMailerTransportForTesting,
  validateMailConfigAtBoot,
  type SentMailCapture,
} from "../integrations/mailer.js";
import {
  issueEmailOtpChallenge,
  resetOtpRateLimitsForTesting,
  verifyEmailOtpChallenge,
} from "../utils/otp.js";

function extractSixDigitCode(mail: SentMailCapture): string {
  const m = mail.subject.match(/(\d{6})$/) || mail.text.match(/(\d{6})/);
  if (!m?.[1]) throw new Error(`Could not extract 6-digit OTP from subject: ${mail.subject}`);
  return m[1];
}

describe("Phase 1 — Email OTP, HMAC Hashing, Rate Limits, Customer Email Auth & Password Reset", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  const outbox: SentMailCapture[] = [];

  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    setMailerTransportForTesting(async (mail) => {
      outbox.push(mail);
    });
    app = await buildApp();
    await app.ready();
    await prisma.oTPVerification.deleteMany({
      where: {
        OR: [
          { targetEmail: "hari@himalayankirana.com.np" },
          { ipAddress: { startsWith: "198.51.100." } },
          { ipAddress: { startsWith: "203.0.113." } },
          { ipAddress: { startsWith: "192.0.2." } },
        ],
      },
    });
  });

  beforeEach(() => {
    outbox.length = 0;
    resetOtpRateLimitsForTesting();
    resetMailerQuotaForTesting(0);
  });

  afterAll(async () => {
    setMailerTransportForTesting(null);
    await app.close();
  });

  it("refuses boot when NODE_ENV=production has OTP_DELIVERY=console or missing SMTP credentials", () => {
    expect(() =>
      validateMailConfigAtBoot({
        NODE_ENV: "production",
        OTP_DELIVERY: "console",
        GMAIL_USER: "ops@vyaparos.com.np",
        GMAIL_APP_PASSWORD: "abcd efgh ijkl mnop",
      })
    ).toThrow(/OTP_DELIVERY=console is forbidden/i);

    expect(() =>
      validateMailConfigAtBoot({
        NODE_ENV: "production",
        OTP_DELIVERY: "email",
      })
    ).toThrow(/requires GMAIL_USER and GMAIL_APP_PASSWORD/i);

    expect(() =>
      validateMailConfigAtBoot({
        NODE_ENV: "production",
        OTP_DELIVERY: "email",
        GMAIL_USER: "ops@vyaparos.com.np",
        GMAIL_APP_PASSWORD: "abcd efgh ijkl mnop",
      })
    ).not.toThrow();
  });

  it("hashes OTP with HMAC-SHA256 (never stores plaintext in DB), renders bilingual EN+नेपाली email, and enforces single-use", async () => {
    const email = `hmac-${Date.now()}@example.com.np`;
    const issued = await issueEmailOtpChallenge({
      email,
      purpose: "EMAIL_VERIFY",
      ipAddress: "203.0.113.10",
      storeName: "Koshi Himalayan Mart",
      storeNameNe: "कोशी हिमालयन मार्ट",
    });

    expect(outbox).toHaveLength(1);
    const mail = outbox[0]!;
    const otp = extractSixDigitCode(mail);
    expect(otp).toMatch(/^\d{6}$/);
    expect(mail.text).toContain("Valid for 10 minutes / १० मिनेटसम्म मान्य");
    expect(mail.text).toContain("Do not share this code / यो कोड कसैलाई नदिनुहोस्");
    expect(mail.html).toContain("कोशी हिमालयन मार्ट");

    const dbRow = await prisma.oTPVerification.findUniqueOrThrow({
      where: { id: issued.challengeId },
    });
    expect(dbRow.otpHash).toMatch(/^[0-9a-f]{64}$/);
    expect(dbRow.otpHash).not.toContain(otp);
    expect(JSON.stringify(dbRow)).not.toContain(otp);

    // First verify succeeds
    await verifyEmailOtpChallenge({ email, code: otp, purpose: "EMAIL_VERIFY" });

    // Replay of single-use OTP must fail
    await expect(
      verifyEmailOtpChallenge({ email, code: otp, purpose: "EMAIL_VERIFY" })
    ).rejects.toThrow(/Invalid or expired/i);
  });

  it("enforces 10-minute expiry and 5-wrong-attempt challenge lockout", async () => {
    const t0 = new Date("2026-11-29T10:00:00.000Z");
    const expEmail = `expiry-${Date.now()}@example.com.np`;
    await issueEmailOtpChallenge({
      email: expEmail,
      purpose: "EMAIL_VERIFY",
      ipAddress: "203.0.113.11",
      now: t0,
    });
    const expCode = extractSixDigitCode(outbox[0]!);

    // 10m + 1s later -> expired
    await expect(
      verifyEmailOtpChallenge({
        email: expEmail,
        code: expCode,
        purpose: "EMAIL_VERIFY",
        now: new Date(t0.getTime() + 10 * 60 * 1000 + 1000),
      })
    ).rejects.toThrow(/expired/i);

    // 5 wrong attempts lock the challenge even before expiry
    const lockEmail = `lock-${Date.now()}@example.com.np`;
    await issueEmailOtpChallenge({
      email: lockEmail,
      purpose: "EMAIL_VERIFY",
      ipAddress: "203.0.113.12",
      now: t0,
    });
    const rightCode = extractSixDigitCode(outbox[1]!);
    const wrongCode = rightCode === "111111" ? "222222" : "111111";

    for (let i = 1; i <= 4; i++) {
      await expect(
        verifyEmailOtpChallenge({
          email: lockEmail,
          code: wrongCode,
          purpose: "EMAIL_VERIFY",
          now: new Date(t0.getTime() + i * 1000),
        })
      ).rejects.toThrow(/Incorrect verification code/i);
    }

    // 5th wrong attempt locks the challenge (429 OTP_CHALLENGE_LOCKED)
    await expect(
      verifyEmailOtpChallenge({
        email: lockEmail,
        code: wrongCode,
        purpose: "EMAIL_VERIFY",
        now: new Date(t0.getTime() + 5000),
      })
    ).rejects.toThrow(/locked/i);

    // Even presenting the right code after lockout must fail
    await expect(
      verifyEmailOtpChallenge({
        email: lockEmail,
        code: rightCode,
        purpose: "EMAIL_VERIFY",
        now: new Date(t0.getTime() + 6000),
      })
    ).rejects.toThrow(/locked/i);
  });

  it("enforces 60s resend cooldown, max 5 OTPs/email/hour, max 10 OTPs/IP/hour, and daily Gmail quota 503", async () => {
    const base = new Date();
    const rateEmail = `rate-${Date.now()}@example.com.np`;
    const ip = `198.51.100.${Math.floor(Math.random() * 200) + 10}`;

    // Send #1 at t = -300s
    const tStart = new Date(base.getTime() - 300_000);
    await issueEmailOtpChallenge({
      email: rateEmail,
      purpose: "CUSTOMER_AUTH",
      ipAddress: ip,
      now: tStart,
    });

    // Immediate resend 15s later -> 429 OTP_RESEND_COOLDOWN
    await expect(
      issueEmailOtpChallenge({
        email: rateEmail,
        purpose: "CUSTOMER_AUTH",
        ipAddress: ip,
        now: new Date(tStart.getTime() + 15_000),
      })
    ).rejects.toThrow(/wait/i);

    // Sends #2..#5 spaced 65s apart succeed
    for (let n = 1; n <= 4; n++) {
      await issueEmailOtpChallenge({
        email: rateEmail,
        purpose: "CUSTOMER_AUTH",
        ipAddress: ip,
        now: new Date(tStart.getTime() + n * 65_000),
      });
    }

    // 6th send within the hour for the same email -> 429 OTP_EMAIL_RATE_LIMIT
    await expect(
      issueEmailOtpChallenge({
        email: rateEmail,
        purpose: "CUSTOMER_AUTH",
        ipAddress: ip,
        now: new Date(tStart.getTime() + 5 * 65_000),
      })
    ).rejects.toThrow(/Maximum 5 verification codes per hour/i);

    // Send 5 more from the same IP to distinct emails -> reaches 10/IP/hour
    for (let k = 1; k <= 5; k++) {
      await issueEmailOtpChallenge({
        email: `ipcap-${k}-${Date.now()}@example.com.np`,
        purpose: "CUSTOMER_AUTH",
        ipAddress: ip,
        now: base,
      });
    }

    // 11th request from same IP within the hour -> 429 OTP_IP_RATE_LIMIT
    await expect(
      issueEmailOtpChallenge({
        email: `ipcap-overflow-${Date.now()}@example.com.np`,
        purpose: "CUSTOMER_AUTH",
        ipAddress: ip,
        now: base,
      })
    ).rejects.toThrow(/Too many verification requests from this network/i);

    // Daily Gmail free-tier quota guard returns 503 EMAIL_QUOTA_REACHED
    resetMailerQuotaForTesting(450);
    await expect(
      issueEmailOtpChallenge({
        email: `quota-${Date.now()}@example.com.np`,
        purpose: "EMAIL_VERIFY",
        ipAddress: "192.0.2.99",
      })
    ).rejects.toThrow(/Daily email verification limit reached/i);
  });

  it("never leaks OTP in HTTP responses even when NODE_ENV=production, auto-creates & reuses Customer by email, and isolates X-Customer-Token across stores", async () => {
    const prevEnv = process.env.NODE_ENV;
    const prevDelivery = process.env.OTP_DELIVERY;
    const prevGmailUser = process.env.GMAIL_USER;
    const prevGmailPass = process.env.GMAIL_APP_PASSWORD;
    const prevHmacSecret = process.env.OTP_HMAC_SECRET;

    try {
      process.env.NODE_ENV = "production";
      process.env.OTP_DELIVERY = "email";
      process.env.GMAIL_USER = "noreply@vyaparos.com.np";
      process.env.GMAIL_APP_PASSWORD = "abcd efgh ijkl mnop";
      process.env.OTP_HMAC_SECRET = "prod-test-otp-hmac-secret-key-at-least-32-bytes-long";

      const newShopperEmail = `shopper.${Date.now()}@example.com.np`;
      const reqRes = await app.inject({
        method: "POST",
        url: "/api/v1/storefront/stores/koshi-himalayan-mart/auth/request-otp",
        remoteAddress: "198.51.100.201",
        payload: { email: newShopperEmail },
      });

      expect(reqRes.statusCode).toBe(200);
      expect(outbox).toHaveLength(1);
      const sentCode = extractSixDigitCode(outbox[0]!);
      // Assert OTP does NOT appear anywhere in the HTTP response body
      expect(reqRes.body).not.toContain(sentCode);
      expect(reqRes.json().data.sandboxOtpCode).toBeUndefined();

      // Verify creates new customer record
      const verRes1 = await app.inject({
        method: "POST",
        url: "/api/v1/storefront/stores/koshi-himalayan-mart/auth/verify-otp",
        remoteAddress: "198.51.100.201",
        payload: {
          email: newShopperEmail,
          otpCode: sentCode,
          name: "Sushमा Karki",
          phone: "9841223344",
        },
      });
      expect(verRes1.statusCode).toBe(200);
      const tokenStoreA = verRes1.json().data.customerToken as string;
      const createdCustomerId = verRes1.json().data.customer.id as string;

      // Cross-tenant isolation: Store A token presented against Store B must return 403
      const crossStoreRes = await app.inject({
        method: "GET",
        url: "/api/v1/storefront/stores/mechi-fresh-birtamode/me",
        headers: { "X-Customer-Token": tokenStoreA },
      });
      expect(crossStoreRes.statusCode).toBe(403);

      // Re-verify after cooldown window reuses exact same Customer ID
      const future = new Date(Date.now() + 65_000);
      await issueEmailOtpChallenge({
        email: newShopperEmail,
        purpose: "CUSTOMER_AUTH",
        ipAddress: "198.51.100.202",
        organizationId: (await prisma.organization.findUniqueOrThrow({ where: { slug: "koshi-himalayan-mart" } })).id,
        now: future,
      });
      const secondCode = extractSixDigitCode(outbox[1]!);
      const verRes2 = await app.inject({
        method: "POST",
        url: "/api/v1/storefront/stores/koshi-himalayan-mart/auth/verify-otp",
        remoteAddress: "198.51.100.202",
        payload: { email: newShopperEmail, otpCode: secondCode },
      });
      expect(verRes2.statusCode).toBe(200);
      expect(verRes2.json().data.customer.id).toBe(createdCustomerId);
    } finally {
      process.env.NODE_ENV = prevEnv;
      process.env.OTP_DELIVERY = prevDelivery;
      process.env.GMAIL_USER = prevGmailUser;
      process.env.GMAIL_APP_PASSWORD = prevGmailPass;
      if (prevHmacSecret === undefined) delete process.env.OTP_HMAC_SECRET;
      else process.env.OTP_HMAC_SECRET = prevHmacSecret;
    }
  });

  it("supports anti-enumeration forgot-password + reset-password and emails Pickup OTP on order placement", async () => {
    // Unknown email returns identical 200 anti-enumeration response without sending an email
    const unknownRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/forgot-password",
      remoteAddress: "198.51.100.210",
      payload: { email: "nobody-here-9999@example.com.np" },
    });
    expect(unknownRes.statusCode).toBe(200);
    expect(outbox).toHaveLength(0);

    // Known accountant email dispatches password reset OTP and returns identical message shape
    const knownRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/forgot-password",
      remoteAddress: "198.51.100.211",
      payload: { email: "hari@himalayankirana.com.np" },
    });
    expect(knownRes.statusCode).toBe(200);
    expect(knownRes.json().data.message).toBe(unknownRes.json().data.message);
    expect(outbox).toHaveLength(1);
    const resetOtp = extractSixDigitCode(outbox[0]!);

    const resetRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/reset-password",
      remoteAddress: "198.51.100.211",
      payload: {
        email: "hari@himalayankirana.com.np",
        otpCode: resetOtp,
        newPassword: "Vyapar@2083NewPass!",
      },
    });
    expect(resetRes.statusCode).toBe(200);

    // Login with new password works; restore original password right after via change-password
    const loginNew = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { identifier: "hari@himalayankirana.com.np", password: "Vyapar@2083NewPass!" },
    });
    expect(loginNew.statusCode).toBe(200);
    const hariToken = loginNew.json().data.accessToken as string;

    const restorePw = await app.inject({
      method: "POST",
      url: "/api/v1/auth/change-password",
      headers: { Authorization: `Bearer ${hariToken}` },
      payload: { currentPassword: "Vyapar@2083NewPass!", newPassword: "Vyapar@2083" },
    });
    expect(restorePw.statusCode).toBe(200);

    // Place a pickup order with customerEmail -> asynchronously emails PICKUP_ORDER_CODE
    outbox.length = 0;
    const sfRes = await app.inject({
      method: "GET",
      url: "/api/v1/storefront/stores/koshi-himalayan-mart",
    });
    const inStockProd = (sfRes.json().data.products as Array<{ id: string; availableQtyMilli: number }>).find(
      (p) => p.availableQtyMilli >= 1000
    )!;
    const firstProdId = inStockProd.id;

    const orderRes = await app.inject({
      method: "POST",
      url: "/api/v1/storefront/stores/koshi-himalayan-mart/orders",
      payload: {
        customerName: "Dipesh Rajbanshi",
        customerPhone: "9804955661",
        customerEmail: "dipesh.rajbanshi@example.com.np",
        fulfillmentType: "PICKUP",
        items: [{ productId: firstProdId, qtyMilli: 1000 }],
      },
    });
    expect(orderRes.statusCode).toBe(201);
    await new Promise((r) => setTimeout(r, 40));
    expect(outbox).toHaveLength(1);
    expect(outbox[0]!.purpose).toBe("PICKUP_ORDER_CODE");
    expect(outbox[0]!.text).toContain(orderRes.json().data.pickupOtpCode);
  });

  it("completes 2-step Gmail OTP registration, proxy-safe X-Access-Token auth, and balanced opening inventory product creation", async () => {
    outbox.length = 0;
    const uniq = Date.now().toString().slice(-6);
    const testGmail = `newowner.${uniq}@gmail.com`;
    const testPhone = `9861${uniq}`;

    // Step 1: Request registration OTP to Gmail
    const sendOtpRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register/send-otp",
      remoteAddress: "198.51.100.225",
      payload: {
        email: testGmail,
        phone: testPhone,
        businessName: "Pathibhara Fresh Mart",
        businessNameNe: "पाथीभरा फ्रेश मार्ट",
      },
    });
    expect(sendOtpRes.statusCode).toBe(200);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]!.to).toBe(testGmail);
    expect(outbox[0]!.purpose).toBe("EMAIL_VERIFY");
    const regOtp = extractSixDigitCode(outbox[0]!);

    // Wrong OTP is rejected before creating any User/Organization
    const wrongReg = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      remoteAddress: "198.51.100.225",
      payload: {
        fullName: "Bishwadip Adhikari",
        email: testGmail,
        phone: testPhone,
        password: "StrongPassword@2083",
        businessName: "Pathibhara Fresh Mart",
        city: "Bhadrapur",
        province: "Koshi Province",
        otpCode: regOtp === "123456" ? "654321" : "123456",
      },
    });
    expect(wrongReg.statusCode).toBe(400);

    // Step 2: Valid OTP completes registration with isEmailVerified=true & branch GPS
    const validReg = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      remoteAddress: "198.51.100.225",
      payload: {
        fullName: "Bishwadip Adhikari",
        email: testGmail,
        phone: testPhone,
        password: "StrongPassword@2083",
        businessName: "Pathibhara Fresh Mart",
        city: "Bhadrapur",
        province: "Koshi Province",
        otpCode: regOtp,
      },
    });
    expect(validReg.statusCode).toBe(201);
    const regBody = validReg.json().data;
    expect(regBody.user.isEmailVerified).toBe(true);
    const accessToken = regBody.accessToken as string;
    const newOrgId = regBody.organizations[0].id as string;
    const newBranchId = regBody.organizations[0].branches[0].id as string;

    try {
      // Authenticate via X-Access-Token ALONE (simulating proxy stripping Authorization header)
      const dashRes = await app.inject({
        method: "GET",
        url: "/api/v1/dashboard/overview",
        headers: {
          "X-Access-Token": accessToken,
          "X-Organization-Id": newOrgId,
          "X-Branch-Id": newBranchId,
        },
      });
      expect(dashRes.statusCode).toBe(200);

      // Create product WITHOUT explicit categoryId (auto-resolves) and WITH initial stock
      const prodRes = await app.inject({
        method: "POST",
        url: "/api/v1/products",
        headers: {
          "X-Access-Token": accessToken,
          "X-Organization-Id": newOrgId,
          "X-Branch-Id": newBranchId,
        },
        payload: {
          name: "Ilam Orthodox Green Tea 250g",
          sku: `TEA-${uniq}`,
          unitSymbol: "pkt",
          taxMode: "VAT_13_INCLUSIVE",
          purchasePricePaisa: 22000,
          sellingPricePaisa: 28000,
          wholesalePricePaisa: 25000,
          wholesaleMinQtyMilli: 5000,
          minStockMilli: 2000,
          initialStockMilli: 10000, // 10 packets @ Rs 220 = Rs 2,200 (220,000 paisa)
        },
      });
      expect(prodRes.statusCode).toBe(201);

      // Verify case-insensitive PostgreSQL search
      const searchRes = await app.inject({
        method: "GET",
        url: "/api/v1/products?search=orthodox%20green",
        headers: {
          "X-Access-Token": accessToken,
          "X-Organization-Id": newOrgId,
          "X-Branch-Id": newBranchId,
        },
      });
      expect(searchRes.statusCode).toBe(200);
      expect(searchRes.json().data).toHaveLength(1);

      // Verify Email Config Status & Test OTP Dispatch endpoint
      const cfgRes = await app.inject({
        method: "GET",
        url: "/api/v1/integrations/email-config",
        headers: {
          "X-Access-Token": accessToken,
          "X-Organization-Id": newOrgId,
          "X-Branch-Id": newBranchId,
        },
      });
      expect(cfgRes.statusCode).toBe(200);

      outbox.length = 0;
      const testMailRes = await app.inject({
        method: "POST",
        url: "/api/v1/integrations/email-config/test",
        headers: {
          "X-Access-Token": accessToken,
          "X-Organization-Id": newOrgId,
          "X-Branch-Id": newBranchId,
        },
        payload: { targetEmail: testGmail },
      });
      expect(testMailRes.statusCode).toBe(200);
      expect(outbox).toHaveLength(1);

      // Load 10-Item Nepal Kirana Starter Pack + Bulk CSV Import
      const starterRes = await app.inject({
        method: "POST",
        url: "/api/v1/products/starter-pack",
        headers: {
          "X-Access-Token": accessToken,
          "X-Organization-Id": newOrgId,
          "X-Branch-Id": newBranchId,
        },
        payload: {},
      });
      expect(starterRes.statusCode).toBe(201);
      expect(starterRes.json().data.insertedCount).toBe(10);

      const bulkRes = await app.inject({
        method: "POST",
        url: "/api/v1/products/bulk-import",
        headers: {
          "X-Access-Token": accessToken,
          "X-Organization-Id": newOrgId,
          "X-Branch-Id": newBranchId,
        },
        payload: {
          items: [
            {
              name: "Tokla Gold Tea 500g",
              sku: `TOK-${uniq}`,
              categoryName: "Tea, Dairy & Beverages",
              unitSymbol: "pkt",
              purchasePricePaisa: 31000,
              sellingPricePaisa: 36000,
              initialStockMilli: 5000,
            },
          ],
        },
      });
      expect(bulkRes.statusCode).toBe(201);
      expect(bulkRes.json().data.importedCount).toBe(1);

      // Verify Trial Balance & Balance Sheet remain 100% balanced across all Opening Inventory journals
      const stmtRes = await app.inject({
        method: "GET",
        url: "/api/v1/accounting/statements",
        headers: {
          "X-Access-Token": accessToken,
          "X-Organization-Id": newOrgId,
          "X-Branch-Id": newBranchId,
        },
      });
      expect(stmtRes.statusCode).toBe(200);
      const stmts = stmtRes.json().data;
      expect(stmts.trialBalance.isBalanced).toBe(true);
      expect(stmts.balanceSheet.isBalanced).toBe(true);
    } finally {
      await prisma.oTPVerification.deleteMany({ where: { targetEmail: testGmail } });
      await prisma.journalEntry.deleteMany({ where: { organizationId: newOrgId } });
      await prisma.auditLog.deleteMany({ where: { organizationId: newOrgId } });
      await prisma.organization.delete({ where: { id: newOrgId } }).catch(() => undefined);
      await prisma.user.delete({ where: { id: regBody.user.id } }).catch(() => undefined);
    }
  });
});
