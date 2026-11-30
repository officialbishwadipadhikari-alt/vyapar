import type { FastifyInstance } from "fastify";
import type { Prisma } from "@prisma/client";
import { calculateInvoiceTotals, validateBalancedJournal } from "@vyaparos/accounting";
import { hasPermission, type UserRole } from "@vyaparos/types";
import { posCheckoutSchema } from "@vyaparos/validation";
import type { z } from "zod";
import { prisma } from "../database/prisma.js";
import {
  assertDigitalGatewayAllowed,
  buildIrdCbmsPayload,
  initiateNepalQrSession,
  isSandboxPaymentSimulationAllowed,
} from "../integrations/nepalGateways.js";
import { requirePermission } from "../middleware/auth.js";
import { AppError } from "../utils/errors.js";
import { writeAuditLog } from "../utils/audit.js";

export type PosCheckoutInput = z.infer<typeof posCheckoutSchema>;

export async function processPosCheckoutTransaction(
  tx: Prisma.TransactionClient,
  params: {
    organizationId: string;
    branchId: string;
    userId: string;
    role: UserRole;
    input: PosCheckoutInput;
    allowNegativeOfflineStock?: boolean;
  }
) {
  const { organizationId, branchId, userId, role, input } = params;

  // 0. Verify target branch strictly belongs to this organization
  const targetBranch = await tx.branch.findFirst({
    where: { id: branchId, organizationId, isActive: true },
    select: { id: true },
  });
  if (!targetBranch) {
    throw new AppError(403, "INVALID_ORG_BRANCH", "Target branch does not belong to this organization.");
  }

  // 1. Idempotency check (prevents duplicate billing on network retry or offline sync replay)
  if (input.clientOperationId) {
    const existingInv = await tx.invoice.findFirst({
      where: { organizationId, clientOperationId: input.clientOperationId },
      include: { items: true, payments: true, branch: true },
    });
    if (existingInv) {
      return { invoice: existingInv, deduplicated: true };
    }
  }

  // 2. Load products & validate prices / stock
  const productIds = input.items.map((i) => i.productId);
  const products = await tx.product.findMany({
    where: { id: { in: productIds }, organizationId, isActive: true },
    include: { unit: true, stocks: { where: { branchId } } },
  });

  if (products.length !== new Set(productIds).size) {
    throw new AppError(400, "PRODUCT_UNAVAILABLE", "One or more products are inactive or missing.");
  }
  const prodMap = new Map(products.map((p) => [p.id, p]));

  const calcLines = input.items.map((line) => {
    const prod = prodMap.get(line.productId)!;
    const catalogPrice = Number(input.isWholesale ? prod.wholesalePricePaisa : prod.sellingPricePaisa);
    if (
      line.unitPricePaisa !== catalogPrice &&
      line.unitPricePaisa !== Number(prod.sellingPricePaisa) &&
      line.unitPricePaisa !== Number(prod.wholesalePricePaisa) &&
      !hasPermission(role, "pos:price_override")
    ) {
      throw new AppError(
        403,
        "PRICE_OVERRIDE_FORBIDDEN",
        `Role ${role} is not permitted to manually override catalog price for ${prod.name}.`
      );
    }

    const availBranchQty = Math.max(
      0,
      (prod.stocks[0]?.qtyMilli ?? 0) - (prod.stocks[0]?.reservedQtyMilli ?? 0)
    );
    if (!params.allowNegativeOfflineStock && availBranchQty < line.qtyMilli) {
      throw new AppError(
        409,
        "INSUFFICIENT_STOCK",
        `Insufficient available stock for ${prod.name} (available: ${availBranchQty / 1000}, requested: ${line.qtyMilli / 1000}).`
      );
    }

    return {
      productId: prod.id,
      qtyMilli: line.qtyMilli,
      unitPricePaisa: line.unitPricePaisa,
      costPricePaisa: Number(prod.purchasePricePaisa),
      discountPaisa: line.discountPaisa,
      discountBps: line.discountBps,
      taxMode: prod.taxMode as "VAT_13_INCLUSIVE" | "VAT_13_EXCLUSIVE" | "VAT_EXEMPT",
    };
  });

  const totals = calculateInvoiceTotals(calcLines, input.invoiceDiscountPaisa);

  // 3. Validate Payment Legs & External Gateway Verification Rule
  const paymentSumPaisa = input.payments.reduce((acc, p) => acc + p.amountPaisa, 0);
  if (paymentSumPaisa !== totals.grandTotalPaisa) {
    throw new AppError(
      400,
      "PAYMENT_MISMATCH",
      `Payment legs total (${paymentSumPaisa} paisa) must equal invoice grand total (${totals.grandTotalPaisa} paisa).`
    );
  }

  let cashTotalPaisa = 0;
  let bankTotalPaisa = 0;
  let walletTotalPaisa = 0;
  let creditTotalPaisa = 0;

  for (const leg of input.payments) {
    if (["QR_FONEPAY", "WALLET_ESEWA", "WALLET_KHALTI", "CONNECT_IPS"].includes(leg.method)) {
      if (!leg.reference && !leg.verifiedSandbox) {
        throw new AppError(
          400,
          "EXTERNAL_PAYMENT_UNVERIFIED",
          `Digital payment (${leg.method}) requires verified reference or sandbox verification before completing sale.`
        );
      }
      if (leg.verifiedSandbox && !isSandboxPaymentSimulationAllowed()) {
        throw new AppError(
          403,
          "SANDBOX_PAYMENT_FORBIDDEN_IN_LIVE_MODE",
          `Simulated payment verification (${leg.method}) is disabled in live production mode.`
        );
      }
      walletTotalPaisa += leg.amountPaisa;
    } else if (leg.method === "CASH") {
      cashTotalPaisa += leg.amountPaisa;
    } else if (leg.method === "BANK_TRANSFER" || leg.method === "CHEQUE") {
      bankTotalPaisa += leg.amountPaisa;
    } else if (leg.method === "CREDIT") {
      creditTotalPaisa += leg.amountPaisa;
    }
  }

  // 4. Validate Customer & Khata Credit Limit if credit leg > 0
  let customer = null;
  if (input.customerId) {
    customer = await tx.customer.findFirst({ where: { id: input.customerId, organizationId } });
    if (!customer) {
      throw new AppError(404, "CUSTOMER_NOT_FOUND", "Customer not found in this organization.");
    }
  }
  if (creditTotalPaisa > 0) {
    if (!customer) {
      throw new AppError(400, "CUSTOMER_REQUIRED_FOR_CREDIT", "Select a registered customer to sell on Khata credit.");
    }
    const projectedBalance = customer.currentBalancePaisa + BigInt(creditTotalPaisa);
    if (projectedBalance > customer.creditLimitPaisa) {
      throw new AppError(
        400,
        "CREDIT_LIMIT_EXCEEDED",
        `Credit limit exceeded for ${customer.name} (Limit: Rs. ${Number(customer.creditLimitPaisa) / 100}, Projected Due: Rs. ${Number(projectedBalance) / 100}).`
      );
    }
  }

  // 4b. Atomic Concurrency-Safe Stock Deduction (sorted by productId to avoid deadlocks)
  const neededByProduct = new Map<string, number>();
  for (const line of totals.lines) {
    neededByProduct.set(line.productId, (neededByProduct.get(line.productId) ?? 0) + line.qtyMilli);
  }
  const sortedProductIds = [...neededByProduct.keys()].sort();
  const postSaleBalanceByProduct = new Map<string, number>();

  for (const productId of sortedProductIds) {
    const neededQty = neededByProduct.get(productId)!;
    const prod = prodMap.get(productId)!;

    if (!params.allowNegativeOfflineStock) {
      const affected = await tx.$executeRaw`
        UPDATE "Stock"
        SET "qtyMilli" = "qtyMilli" - ${neededQty},
            "updatedAt" = CURRENT_TIMESTAMP
        WHERE "organizationId" = ${organizationId}
          AND "branchId" = ${branchId}
          AND "productId" = ${productId}
          AND ("qtyMilli" - "reservedQtyMilli") >= ${neededQty}
      `;
      if (Number(affected) !== 1) {
        throw new AppError(
          409,
          "INSUFFICIENT_STOCK",
          `Insufficient available stock for ${prod.name} (another concurrent checkout or order reserved remaining stock).`
        );
      }
      const updatedStock = await tx.stock.findUniqueOrThrow({
        where: { branchId_productId: { branchId, productId } },
      });
      postSaleBalanceByProduct.set(productId, updatedStock.qtyMilli);
    } else {
      const updated = await tx.stock.upsert({
        where: { branchId_productId: { branchId, productId } },
        update: { qtyMilli: { decrement: neededQty } },
        create: {
          organizationId,
          branchId,
          productId,
          qtyMilli: -neededQty,
          avgCostPaisa: prod.purchasePricePaisa,
        },
      });
      postSaleBalanceByProduct.set(productId, updated.qtyMilli);
    }
  }

  // 5. Generate Sequential Invoice & Journal Numbers
  const org = await tx.organization.findUniqueOrThrow({
    where: { id: organizationId },
    include: { settings: true },
  });
  const settings = org.settings!;
  const invoiceNumber = `${settings.invoicePrefix}-${settings.nextInvoiceSeq}`;
  const journalNumber = `JV-2083-${settings.nextJournalSeq}`;

  await tx.businessSetting.update({
    where: { organizationId },
    data: {
      nextInvoiceSeq: settings.nextInvoiceSeq + 1,
      nextJournalSeq: settings.nextJournalSeq + 1,
    },
  });

  // 6. Post Balanced Double-Entry Journal Entry
  const accounts = await tx.account.findMany({
    where: { organizationId, code: { in: ["1000", "1010", "1020", "1100", "1200", "2100", "4000", "5000"] } },
  });
  const accMap = Object.fromEntries(accounts.map((a) => [a.code, a.id]));

  const jLines: Array<{ accountId: string; debitPaisa: number; creditPaisa: number; description: string }> = [];
  if (cashTotalPaisa > 0) {
    jLines.push({ accountId: accMap["1000"]!, debitPaisa: cashTotalPaisa, creditPaisa: 0, description: `${invoiceNumber} Galla cash` });
  }
  if (bankTotalPaisa > 0) {
    jLines.push({ accountId: accMap["1010"]!, debitPaisa: bankTotalPaisa, creditPaisa: 0, description: `${invoiceNumber} Bank/Cheque` });
  }
  if (walletTotalPaisa > 0) {
    jLines.push({ accountId: accMap["1020"]!, debitPaisa: walletTotalPaisa, creditPaisa: 0, description: `${invoiceNumber} Digital QR/Wallet` });
  }
  if (creditTotalPaisa > 0) {
    jLines.push({ accountId: accMap["1100"]!, debitPaisa: creditTotalPaisa, creditPaisa: 0, description: `${invoiceNumber} Khata receivable` });
  }

  const netSalesRevenue = totals.taxableSubtotalPaisa + totals.exemptSubtotalPaisa;
  if (netSalesRevenue > 0) {
    jLines.push({ accountId: accMap["4000"]!, debitPaisa: 0, creditPaisa: netSalesRevenue, description: `${invoiceNumber} Sales revenue` });
  }
  if (totals.vatTotalPaisa > 0) {
    jLines.push({ accountId: accMap["2100"]!, debitPaisa: 0, creditPaisa: totals.vatTotalPaisa, description: `${invoiceNumber} 13% VAT payable` });
  }
  if (totals.totalCogsPaisa > 0) {
    jLines.push({ accountId: accMap["5000"]!, debitPaisa: totals.totalCogsPaisa, creditPaisa: 0, description: `${invoiceNumber} COGS` });
    jLines.push({ accountId: accMap["1200"]!, debitPaisa: 0, creditPaisa: totals.totalCogsPaisa, description: `${invoiceNumber} Inventory out` });
  }

  const balanceCheck = validateBalancedJournal(jLines);
  if (!balanceCheck.valid) {
    throw new AppError(500, "ACCOUNTING_IMBALANCE", balanceCheck.errors.join("; "));
  }

  const journalEntry = await tx.journalEntry.create({
    data: {
      organizationId,
      branchId,
      entryNumber: journalNumber,
      fiscalYearCode: org.fiscalYearCode,
      sourceType: "SALE",
      reference: invoiceNumber,
      narration: `Sales Invoice ${invoiceNumber} — ${customer?.name ?? "Walk-in Customer"}`,
      totalDebitPaisa: BigInt(balanceCheck.totalDebitPaisa),
      totalCreditPaisa: BigInt(balanceCheck.totalCreditPaisa),
      createdById: userId,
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

  const paidAmountPaisa = totals.grandTotalPaisa - creditTotalPaisa;
  const status =
    creditTotalPaisa === 0 ? "PAID" : paidAmountPaisa > 0 ? "PARTIAL" : "CREDIT";

  // 7. Create Invoice, Items, Tax & Payments
  const invoice = await tx.invoice.create({
    data: {
      organizationId,
      branchId,
      invoiceNumber,
      fiscalYearCode: org.fiscalYearCode,
      customerId: customer?.id ?? null,
      customerName: customer?.name ?? "Walk-in Customer",
      customerPan: customer?.panNumber ?? null,
      isWholesale: input.isWholesale,
      status,
      grossSubtotalPaisa: BigInt(totals.grossSubtotalPaisa),
      discountTotalPaisa: BigInt(totals.totalDiscountPaisa),
      taxableAmountPaisa: BigInt(totals.taxableSubtotalPaisa),
      exemptAmountPaisa: BigInt(totals.exemptSubtotalPaisa),
      vatAmountPaisa: BigInt(totals.vatTotalPaisa),
      grandTotalPaisa: BigInt(totals.grandTotalPaisa),
      paidAmountPaisa: BigInt(paidAmountPaisa),
      dueAmountPaisa: BigInt(creditTotalPaisa),
      cogsTotalPaisa: BigInt(totals.totalCogsPaisa),
      printCount: 0,
      notes: input.notes ?? null,
      clientOperationId: input.clientOperationId ?? null,
      journalEntryId: journalEntry.id,
      createdById: userId,
      items: {
        create: totals.lines.map((line) => {
          const prod = prodMap.get(line.productId)!;
          return {
            productId: prod.id,
            productName: prod.name,
            sku: prod.sku,
            unitSymbol: prod.unit.symbol,
            qtyMilli: line.qtyMilli,
            unitPricePaisa: BigInt(line.unitPricePaisa),
            discountPaisa: BigInt(line.lineDiscountPaisa + line.allocatedInvoiceDiscountPaisa),
            taxMode: line.taxMode,
            taxableAmountPaisa: BigInt(line.taxableAmountPaisa),
            vatAmountPaisa: BigInt(line.vatAmountPaisa),
            lineTotalPaisa: BigInt(line.lineTotalPaisa),
            cogsPaisa: BigInt(line.cogsPaisa),
          };
        }),
      },
      payments: {
        create: input.payments
          .filter((p) => p.method !== "CREDIT")
          .map((p) => ({
            organizationId,
            branchId,
            direction: "INBOUND",
            method: p.method,
            provider: p.method.startsWith("QR_") || p.method.startsWith("WALLET_") ? p.method : null,
            status: "COMPLETED",
            isSandbox: p.verifiedSandbox ?? false,
            amountPaisa: BigInt(p.amountPaisa),
            reference: p.reference ?? invoiceNumber,
            createdById: userId,
          })),
      },
    },
    include: { items: true, payments: true, branch: true },
  });

  if (totals.vatTotalPaisa > 0) {
    await tx.invoiceTax.create({
      data: {
        invoiceId: invoice.id,
        taxName: "Nepal VAT 13%",
        rateBps: 1300,
        taxablePaisa: BigInt(totals.taxableSubtotalPaisa),
        taxAmountPaisa: BigInt(totals.vatTotalPaisa),
      },
    });
  }

  // 8. Record Traceable StockMovements (Stock already atomically decremented in step 4b)
  for (const line of totals.lines) {
    const prod = prodMap.get(line.productId)!;
    const balanceAfter = postSaleBalanceByProduct.get(prod.id) ?? 0;

    await tx.stockMovement.create({
      data: {
        organizationId,
        branchId,
        productId: prod.id,
        movementType: "SALE",
        qtyChangeMilli: -line.qtyMilli,
        balanceAfterMilli: balanceAfter,
        unitCostPaisa: prod.purchasePricePaisa,
        sourceType: "INVOICE",
        sourceId: invoice.id,
        reference: invoiceNumber,
        createdById: userId,
      },
    });
  }

  // 9. Update Customer Khata Ledger & Loyalty Points
  if (customer) {
    const pointsEarned = Math.floor(totals.grandTotalPaisa / 10000) * settings.loyaltyPointsPerHundredRupees;
    const newCustBalance = customer.currentBalancePaisa + BigInt(creditTotalPaisa);
    await tx.customer.update({
      where: { id: customer.id },
      data: {
        currentBalancePaisa: newCustBalance,
        loyaltyPoints: customer.loyaltyPoints + pointsEarned,
      },
    });

    if (creditTotalPaisa > 0) {
      let party = await tx.party.findUnique({ where: { customerId: customer.id } });
      if (!party) {
        party = await tx.party.create({
          data: {
            organizationId,
            partyType: "CUSTOMER",
            customerId: customer.id,
            name: customer.name,
            phone: customer.phone,
            currentBalancePaisa: 0n,
          },
        });
      }
      const nextPartyBal = party.currentBalancePaisa + BigInt(creditTotalPaisa);
      await tx.party.update({
        where: { id: party.id },
        data: { currentBalancePaisa: nextPartyBal },
      });
      await tx.ledgerEntry.create({
        data: {
          organizationId,
          branchId,
          partyId: party.id,
          entryType: "CREDIT_SALE",
          debitPaisa: BigInt(creditTotalPaisa),
          creditPaisa: 0n,
          runningBalancePaisa: nextPartyBal,
          dueDate: new Date(Date.now() + 30 * 86_400_000),
          referenceType: "INVOICE",
          referenceId: invoice.id,
          referenceNumber: invoiceNumber,
          narration: `Credit sale on ${invoiceNumber}`,
          journalEntryId: journalEntry.id,
          createdById: userId,
        },
      });
    }
  }

  // 10. Update Active Galla Cash Drawer Session if Cash received
  if (cashTotalPaisa > 0) {
    const openSession = await tx.cashSession.findFirst({
      where: { organizationId, branchId, status: "OPEN" },
      orderBy: { openedAt: "desc" },
    });
    if (openSession) {
      const nextCashSales = openSession.cashSalesPaisa + BigInt(cashTotalPaisa);
      const nextExpected =
        openSession.openingCashPaisa +
        nextCashSales +
        openSession.cashInPaisa -
        openSession.cashExpensesPaisa -
        openSession.cashOutPaisa;

      await tx.cashSession.update({
        where: { id: openSession.id },
        data: {
          cashSalesPaisa: nextCashSales,
          expectedClosingPaisa: nextExpected,
        },
      });
      await tx.cashMovement.create({
        data: {
          cashSessionId: openSession.id,
          organizationId,
          branchId,
          movementType: "CASH_SALE",
          amountPaisa: BigInt(cashTotalPaisa),
          reference: invoiceNumber,
          narration: `POS Cash Sale ${invoiceNumber}`,
          createdById: userId,
        },
      });
    }
  }

  await writeAuditLog(tx, {
    organizationId,
    branchId,
    userId,
    action: "POS_INVOICE_CREATED",
    entityType: "Invoice",
    entityId: invoice.id,
    details: { invoiceNumber, grandTotalPaisa: totals.grandTotalPaisa, status },
  });

  return { invoice, deduplicated: false };
}

export async function posAndSalesRoutes(app: FastifyInstance) {
  // POST /api/v1/pos/checkout
  app.post("/pos/checkout", { preHandler: [requirePermission("pos:operate")] }, async (request, reply) => {
    const scope = request.orgScope!;
    const body = posCheckoutSchema.parse(request.body);
    const idempotencyKey = (request.headers["idempotency-key"] as string | undefined) ?? body.clientOperationId;

    const result = await prisma.$transaction((tx) =>
      processPosCheckoutTransaction(tx, {
        organizationId: scope.organizationId,
        branchId: body.branchId || scope.branchId,
        userId: scope.userId,
        role: scope.role,
        input: { ...body, clientOperationId: idempotencyKey },
      })
    );

    return reply.code(result.deduplicated ? 200 : 201).send({ data: result.invoice });
  });

  // POST /api/v1/payments/qr/initiate (NepalQR / Fonepay / eSewa / Khalti)
  app.post("/payments/qr/initiate", { preHandler: [requirePermission("pos:operate")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const { provider, amountPaisa } = request.body as {
      provider: "FONEPAY" | "ESEWA" | "KHALTI" | "CONNECT_IPS";
      amountPaisa: number;
    };
    if (!amountPaisa || amountPaisa <= 0) {
      throw new AppError(400, "INVALID_AMOUNT", "Amount must be greater than zero.");
    }
    const targetProvider = provider || "FONEPAY";
    const gatewayCheck = await assertDigitalGatewayAllowed({
      organizationId,
      provider: targetProvider,
    });
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: organizationId } });
    const session = initiateNepalQrSession({
      provider: targetProvider,
      organizationName: org.name,
      panNumber: org.panNumber,
      amountPaisa,
      mode: gatewayCheck.mode,
    });
    return { data: session };
  });

  // POST /api/v1/payments/qr/verify (Explicit Sandbox Verification — blocked when gateway is LIVE or PAYMENT_MODE=live)
  app.post("/payments/qr/verify", { preHandler: [requirePermission("pos:operate")] }, async (request) => {
    const { organizationId, userId } = request.orgScope!;
    const { sessionReference, provider, amountPaisa } = request.body as {
      sessionReference: string;
      provider: string;
      amountPaisa: number;
    };
    if (!sessionReference) {
      throw new AppError(400, "REFERENCE_REQUIRED", "QR session reference is required for verification.");
    }
    await assertDigitalGatewayAllowed({
      organizationId,
      provider: provider || "FONEPAY",
      allowSimulationCallback: true,
    });
    await writeAuditLog(prisma, {
      organizationId,
      userId,
      action: "POS_SANDBOX_QR_VERIFIED",
      entityType: "Payment",
      entityId: sessionReference,
      ipAddress: request.ip,
      details: { provider, amountPaisa },
    });
    return {
      data: {
        verified: true,
        isSandbox: true,
        provider,
        amountPaisa,
        reference: sessionReference,
        verifiedAt: new Date().toISOString(),
        notice: "SANDBOX VERIFIED — Confirmed via VyaparOS Sandbox Payment Gateway Adapter.",
      },
    };
  });

  // GET /api/v1/invoices
  app.get("/invoices", { preHandler: [requirePermission("sales:read")] }, async (request) => {
    const { organizationId, branchId } = request.orgScope!;
    const query = request.query as {
      search?: string;
      status?: string;
      allBranches?: string;
    };

    const invoices = await prisma.invoice.findMany({
      where: {
        organizationId,
        ...(query.allBranches === "true" ? {} : { branchId }),
        ...(query.status ? { status: query.status } : {}),
        ...(query.search
          ? {
              OR: [
                { invoiceNumber: { contains: query.search, mode: "insensitive" } },
                { customerName: { contains: query.search, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      include: {
        items: true,
        payments: true,
        branch: { select: { id: true, name: true, city: true } },
        returns: true,
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });

    return { data: invoices };
  });

  // GET /api/v1/invoices/:id
  app.get("/invoices/:id", { preHandler: [requirePermission("sales:read")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const { id } = request.params as { id: string };
    const inv = await prisma.invoice.findFirst({
      where: { id, organizationId },
      include: {
        items: true,
        taxes: true,
        payments: true,
        branch: true,
        organization: true,
        returns: { include: { items: true } },
      },
    });
    if (!inv) throw new AppError(404, "INVOICE_NOT_FOUND", "Invoice not found.");

    const irdPreview = buildIrdCbmsPayload({
      sellerPan: inv.organization.panNumber ?? "",
      buyerPan: inv.customerPan,
      buyerName: inv.customerName,
      fiscalYearCode: inv.fiscalYearCode,
      invoiceNumber: inv.invoiceNumber,
      invoiceDate: inv.createdAt,
      grandTotalPaisa: Number(inv.grandTotalPaisa),
      taxableSalesPaisa: Number(inv.taxableAmountPaisa),
      vatPaisa: Number(inv.vatAmountPaisa),
    });

    return { data: { ...inv, irdPreview } };
  });

  // POST /api/v1/invoices/:id/print (Tracks printCount for IRD TAX INVOICE vs COPY OF ORIGINAL)
  app.post("/invoices/:id/print", { preHandler: [requirePermission("sales:read")] }, async (request) => {
    const { organizationId, userId } = request.orgScope!;
    const { id } = request.params as { id: string };
    const existing = await prisma.invoice.findFirst({ where: { id, organizationId } });
    if (!existing) throw new AppError(404, "INVOICE_NOT_FOUND", "Invoice not found.");

    const updated = await prisma.invoice.update({
      where: { id },
      data: { printCount: existing.printCount + 1 },
    });

    await writeAuditLog(prisma, {
      organizationId,
      userId,
      action: "INVOICE_PRINTED",
      entityType: "Invoice",
      entityId: id,
      details: { printCount: updated.printCount },
    });

    return {
      data: {
        printCount: updated.printCount,
        irdHeaderLabel: updated.printCount <= 1 ? "TAX INVOICE" : `COPY OF ORIGINAL (#${updated.printCount - 1})`,
      },
    };
  });

  // POST /api/v1/invoices/:id/return (Credit Note / Full Invoice Reversal per Nepal IRD rules)
  app.post("/invoices/:id/return", { preHandler: [requirePermission("sales:return")] }, async (request) => {
    const { organizationId, branchId, userId } = request.orgScope!;
    const { id } = request.params as { id: string };
    const { reason } = request.body as { reason?: string };

    if (!reason?.trim()) {
      throw new AppError(400, "REASON_REQUIRED", "Credit note reason is required by Nepal IRD guidelines.");
    }

    const result = await prisma.$transaction(async (tx) => {
      const inv = await tx.invoice.findFirst({
        where: { id, organizationId },
        include: { items: true },
      });
      if (!inv) throw new AppError(404, "INVOICE_NOT_FOUND", "Invoice not found.");
      if (inv.status === "REVERSED") {
        throw new AppError(400, "ALREADY_REVERSED", "This invoice has already been reversed via Credit Note.");
      }

      const creditNoteNumber = `CN-${inv.invoiceNumber}`;
      const settings = await tx.businessSetting.findUniqueOrThrow({ where: { organizationId } });
      await tx.businessSetting.update({
        where: { organizationId },
        data: { nextJournalSeq: settings.nextJournalSeq + 1 },
      });

      const accounts = await tx.account.findMany({
        where: { organizationId, code: { in: ["1000", "1100", "1200", "2100", "4000", "5000"] } },
      });
      const accMap = Object.fromEntries(accounts.map((a) => [a.code, a.id]));

      const netSales = Number(inv.taxableAmountPaisa + inv.exemptAmountPaisa);
      const vatAmt = Number(inv.vatAmountPaisa);
      const paidAmt = Number(inv.paidAmountPaisa);
      const dueAmt = Number(inv.dueAmountPaisa);
      const cogsAmt = Number(inv.cogsTotalPaisa);

      const revLines: Array<{ accountId: string; debitPaisa: number; creditPaisa: number; description: string }> = [
        { accountId: accMap["4000"]!, debitPaisa: netSales, creditPaisa: 0, description: `${creditNoteNumber} Sales return` },
      ];
      if (vatAmt > 0) {
        revLines.push({ accountId: accMap["2100"]!, debitPaisa: vatAmt, creditPaisa: 0, description: `${creditNoteNumber} VAT reversal` });
      }
      if (paidAmt > 0) {
        revLines.push({ accountId: accMap["1000"]!, debitPaisa: 0, creditPaisa: paidAmt, description: `${creditNoteNumber} Cash refund` });
      }
      if (dueAmt > 0) {
        revLines.push({ accountId: accMap["1100"]!, debitPaisa: 0, creditPaisa: dueAmt, description: `${creditNoteNumber} Khata due reversal` });
      }
      if (cogsAmt > 0) {
        revLines.push({ accountId: accMap["1200"]!, debitPaisa: cogsAmt, creditPaisa: 0, description: `${creditNoteNumber} Stock restored` });
        revLines.push({ accountId: accMap["5000"]!, debitPaisa: 0, creditPaisa: cogsAmt, description: `${creditNoteNumber} COGS reversed` });
      }

      const check = validateBalancedJournal(revLines);
      if (!check.valid) throw new AppError(500, "IMBALANCED_RETURN", check.errors.join("; "));

      const je = await tx.journalEntry.create({
        data: {
          organizationId,
          branchId: inv.branchId,
          entryNumber: `JV-2083-${settings.nextJournalSeq}`,
          sourceType: "SALES_RETURN",
          reference: creditNoteNumber,
          narration: `Sales Return Credit Note ${creditNoteNumber}: ${reason}`,
          totalDebitPaisa: BigInt(check.totalDebitPaisa),
          totalCreditPaisa: BigInt(check.totalCreditPaisa),
          createdById: userId,
          lines: {
            create: revLines.map((l) => ({
              accountId: l.accountId,
              debitPaisa: BigInt(l.debitPaisa),
              creditPaisa: BigInt(l.creditPaisa),
              description: l.description,
            })),
          },
        },
      });

      const salesReturn = await tx.salesReturn.create({
        data: {
          organizationId,
          branchId: inv.branchId,
          creditNoteNumber,
          invoiceId: inv.id,
          reason: reason.trim(),
          subtotalPaisa: inv.taxableAmountPaisa + inv.exemptAmountPaisa,
          vatAmountPaisa: inv.vatAmountPaisa,
          totalRefundPaisa: inv.grandTotalPaisa,
          journalEntryId: je.id,
          createdById: userId,
          items: {
            create: inv.items.map((it) => ({
              productId: it.productId,
              productName: it.productName,
              qtyMilli: it.qtyMilli,
              refundLinePaisa: it.lineTotalPaisa,
            })),
          },
        },
      });

      await tx.invoice.update({ where: { id: inv.id }, data: { status: "REVERSED", dueAmountPaisa: 0n } });

      // Restore stock
      for (const it of inv.items) {
        const st = await tx.stock.findUnique({
          where: { branchId_productId: { branchId: inv.branchId, productId: it.productId } },
        });
        const nextQty = (st?.qtyMilli ?? 0) + it.qtyMilli;
        await tx.stock.upsert({
          where: { branchId_productId: { branchId: inv.branchId, productId: it.productId } },
          update: { qtyMilli: nextQty },
          create: { organizationId, branchId: inv.branchId, productId: it.productId, qtyMilli: nextQty },
        });
        await tx.stockMovement.create({
          data: {
            organizationId,
            branchId: inv.branchId,
            productId: it.productId,
            movementType: "RETURN",
            qtyChangeMilli: it.qtyMilli,
            balanceAfterMilli: nextQty,
            sourceType: "SALES_RETURN",
            sourceId: salesReturn.id,
            reference: creditNoteNumber,
            createdById: userId,
          },
        });
      }

      // Reduce customer Khata balance if invoice had unpaid credit
      if (dueAmt > 0 && inv.customerId) {
        const cust = await tx.customer.findUnique({ where: { id: inv.customerId } });
        const party = await tx.party.findUnique({ where: { customerId: inv.customerId } });
        if (cust && party) {
          const nextBal = party.currentBalancePaisa - BigInt(dueAmt);
          await tx.customer.update({ where: { id: cust.id }, data: { currentBalancePaisa: nextBal } });
          await tx.party.update({ where: { id: party.id }, data: { currentBalancePaisa: nextBal } });
          await tx.ledgerEntry.create({
            data: {
              organizationId,
              branchId,
              partyId: party.id,
              entryType: "CREDIT_NOTE",
              debitPaisa: 0n,
              creditPaisa: BigInt(dueAmt),
              runningBalancePaisa: nextBal,
              referenceType: "SALES_RETURN",
              referenceId: salesReturn.id,
              referenceNumber: creditNoteNumber,
              narration: `Credit note ${creditNoteNumber} against ${inv.invoiceNumber}`,
              journalEntryId: je.id,
              createdById: userId,
            },
          });
        }
      }

      await writeAuditLog(tx, {
        organizationId,
        branchId,
        userId,
        action: "CREDIT_NOTE_ISSUED",
        entityType: "SalesReturn",
        entityId: salesReturn.id,
        details: { creditNoteNumber, invoiceNumber: inv.invoiceNumber },
      });

      return salesReturn;
    });

    return { data: result };
  });
}
