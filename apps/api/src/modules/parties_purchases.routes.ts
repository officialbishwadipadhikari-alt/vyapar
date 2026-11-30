import type { FastifyInstance } from "fastify";
import { calculateBusinessTrustScore } from "@vyaparos/accounting";
import { prisma } from "../database/prisma.js";
import { requirePermission } from "../middleware/auth.js";
import { AppError } from "../utils/errors.js";
import { writeAuditLog } from "../utils/audit.js";

export async function partiesAndPurchasesRoutes(app: FastifyInstance) {
  // ==========================================================================
  // CUSTOMERS & REVIEWS / TRUST SCORE
  // ==========================================================================
  app.get("/customers", { preHandler: [requirePermission("customers:read")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const { search, group } = request.query as { search?: string; group?: string };
    const customers = await prisma.customer.findMany({
      where: {
        organizationId,
        isActive: true,
        ...(group ? { customerGroup: group } : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: "insensitive" } },
                { nameNe: { contains: search, mode: "insensitive" } },
                { phone: { contains: search, mode: "insensitive" } },
                { panNumber: { contains: search, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      include: { party: { select: { id: true } } },
      orderBy: { createdAt: "desc" },
    });
    return { data: customers };
  });

  app.post("/customers", { preHandler: [requirePermission("customers:write")] }, async (request, reply) => {
    const { organizationId, branchId, userId } = request.orgScope!;
    const body = request.body as {
      name: string;
      nameNe?: string;
      phone: string;
      email?: string;
      panNumber?: string;
      address?: string;
      customerGroup?: string;
      creditLimitPaisa?: number;
      openingBalancePaisa?: number;
      notes?: string;
    };

    if (!body.name?.trim() || !body.phone?.trim()) {
      throw new AppError(400, "INVALID_CUSTOMER", "Customer name and phone number are required.");
    }

    const created = await prisma.$transaction(async (tx) => {
      const openingPaisa = BigInt(Math.max(0, Math.trunc(body.openingBalancePaisa ?? 0)));
      const limitPaisa = BigInt(Math.max(0, Math.trunc(body.creditLimitPaisa ?? 5000000)));

      const customer = await tx.customer.create({
        data: {
          organizationId,
          branchId,
          name: body.name.trim(),
          nameNe: body.nameNe?.trim() || null,
          phone: body.phone.trim(),
          email: body.email?.trim() || null,
          panNumber: body.panNumber?.trim() || null,
          address: body.address?.trim() || null,
          customerGroup: body.customerGroup ?? "RETAIL",
          creditLimitPaisa: limitPaisa,
          currentBalancePaisa: openingPaisa,
          notes: body.notes?.trim() || null,
        },
      });

      const party = await tx.party.create({
        data: {
          organizationId,
          partyType: "CUSTOMER",
          customerId: customer.id,
          name: customer.name,
          phone: customer.phone,
          openingBalancePaisa: openingPaisa,
          currentBalancePaisa: openingPaisa,
        },
      });

      await tx.creditLimit.create({
        data: {
          organizationId,
          partyId: party.id,
          limitPaisa,
          dueDays: 30,
        },
      });

      if (openingPaisa > 0n) {
        // Post balanced Opening AR <-> Capital journal entry
        const [arAcc, capAcc, settings] = await Promise.all([
          tx.account.findFirstOrThrow({ where: { organizationId, code: "1100" } }),
          tx.account.findFirstOrThrow({ where: { organizationId, code: "3000" } }),
          tx.businessSetting.findUniqueOrThrow({ where: { organizationId } }),
        ]);
        await tx.businessSetting.update({
          where: { organizationId },
          data: { nextJournalSeq: settings.nextJournalSeq + 1 },
        });
        const je = await tx.journalEntry.create({
          data: {
            organizationId,
            branchId,
            entryNumber: `JV-2083-${settings.nextJournalSeq}`,
            sourceType: "OPENING",
            narration: `Opening Khata balance for customer ${customer.name}`,
            totalDebitPaisa: openingPaisa,
            totalCreditPaisa: openingPaisa,
            createdById: userId,
            lines: {
              create: [
                { accountId: arAcc.id, debitPaisa: openingPaisa, creditPaisa: 0n, description: "Opening AR" },
                { accountId: capAcc.id, debitPaisa: 0n, creditPaisa: openingPaisa, description: "Opening Equity adjustment" },
              ],
            },
          },
        });

        await tx.ledgerEntry.create({
          data: {
            organizationId,
            branchId,
            partyId: party.id,
            entryType: "OPENING",
            debitPaisa: openingPaisa,
            creditPaisa: 0n,
            runningBalancePaisa: openingPaisa,
            narration: "Opening Khata due balance",
            journalEntryId: je.id,
            createdById: userId,
          },
        });
      }

      return customer;
    });

    return reply.code(201).send({ data: created });
  });

  app.put("/customers/:id", { preHandler: [requirePermission("customers:write")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const { id } = request.params as { id: string };
    const body = request.body as Partial<{
      name: string;
      nameNe: string;
      phone: string;
      email: string;
      panNumber: string;
      address: string;
      customerGroup: string;
      creditLimitPaisa: number;
      notes: string;
    }>;

    const existing = await prisma.customer.findFirst({ where: { id, organizationId } });
    if (!existing) throw new AppError(404, "NOT_FOUND", "Customer not found.");

    const updated = await prisma.customer.update({
      where: { id },
      data: {
        ...(body.name ? { name: body.name } : {}),
        ...(body.nameNe !== undefined ? { nameNe: body.nameNe } : {}),
        ...(body.phone ? { phone: body.phone } : {}),
        ...(body.email !== undefined ? { email: body.email } : {}),
        ...(body.panNumber !== undefined ? { panNumber: body.panNumber } : {}),
        ...(body.address !== undefined ? { address: body.address } : {}),
        ...(body.customerGroup ? { customerGroup: body.customerGroup } : {}),
        ...(body.creditLimitPaisa !== undefined ? { creditLimitPaisa: BigInt(body.creditLimitPaisa) } : {}),
        ...(body.notes !== undefined ? { notes: body.notes } : {}),
      },
    });
    return { data: updated };
  });

  // Reviews & Business Trust Score
  app.get("/customers/reviews", { preHandler: [requirePermission("customers:read")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const [reviews, licenses] = await Promise.all([
      prisma.review.findMany({
        where: { organizationId },
        orderBy: { createdAt: "desc" },
      }),
      prisma.license.findMany({ where: { organizationId } }),
    ]);

    const published = reviews.filter((r) => r.moderationStatus === "PUBLISHED");
    const activeLicenses = licenses.filter((l) => l.expiryDate > new Date()).length;
    const trust = calculateBusinessTrustScore({
      ratings: published.map((r) => r.rating),
      verifiedCount: published.filter((r) => r.verifiedPurchase).length,
      respondedCount: published.filter((r) => Boolean(r.businessResponse)).length,
      activeLicensesCount: activeLicenses,
      totalLicensesCount: licenses.length,
    });

    return { data: { reviews, trustScore: trust } };
  });

  app.post("/customers/reviews", { preHandler: [requirePermission("customers:write")] }, async (request, reply) => {
    const { organizationId } = request.orgScope!;
    const body = request.body as {
      customerId?: string;
      reviewerName: string;
      rating: number;
      comment: string;
      invoiceNumber?: string;
    };
    if (!body.reviewerName || !body.comment || body.rating < 1 || body.rating > 5) {
      throw new AppError(400, "INVALID_REVIEW", "Reviewer name, comment, and 1-5 rating required.");
    }

    let verifiedPurchase = false;
    if (body.invoiceNumber) {
      const inv = await prisma.invoice.findFirst({
        where: { organizationId, invoiceNumber: body.invoiceNumber.trim() },
      });
      verifiedPurchase = Boolean(inv);
    }

    let verifiedCustomerId: string | null = null;
    if (body.customerId) {
      const custInOrg = await prisma.customer.findFirst({
        where: { id: body.customerId, organizationId },
        select: { id: true },
      });
      if (!custInOrg) {
        throw new AppError(404, "CUSTOMER_NOT_FOUND", "Customer not found in this organization.");
      }
      verifiedCustomerId = custInOrg.id;
    }

    const review = await prisma.review.create({
      data: {
        organizationId,
        customerId: verifiedCustomerId,
        reviewerName: body.reviewerName.trim(),
        rating: Math.round(body.rating),
        comment: body.comment.trim(),
        verifiedPurchase,
        invoiceNumber: body.invoiceNumber?.trim() || null,
      },
    });
    return reply.code(201).send({ data: review });
  });

  app.post("/customers/reviews/:id/respond", { preHandler: [requirePermission("customers:write")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const { id } = request.params as { id: string };
    const { responseText } = request.body as { responseText: string };
    const existing = await prisma.review.findFirst({ where: { id, organizationId } });
    if (!existing) throw new AppError(404, "NOT_FOUND", "Review not found.");

    const updated = await prisma.review.update({
      where: { id },
      data: { businessResponse: responseText.trim(), respondedAt: new Date() },
    });
    return { data: updated };
  });

  // ==========================================================================
  // SUPPLIERS
  // ==========================================================================
  app.get("/suppliers", { preHandler: [requirePermission("suppliers:read")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const suppliers = await prisma.supplier.findMany({
      where: { organizationId, isActive: true },
      include: { party: { select: { id: true } } },
      orderBy: { createdAt: "desc" },
    });
    return { data: suppliers };
  });

  app.post("/suppliers", { preHandler: [requirePermission("suppliers:write")] }, async (request, reply) => {
    const { organizationId, branchId, userId } = request.orgScope!;
    const body = request.body as {
      name: string;
      nameNe?: string;
      contactPerson?: string;
      phone: string;
      email?: string;
      panNumber?: string;
      category?: string;
      address?: string;
      openingPayablePaisa?: number;
    };

    if (!body.name?.trim() || !body.phone?.trim()) {
      throw new AppError(400, "INVALID_SUPPLIER", "Supplier name and phone are required.");
    }

    const created = await prisma.$transaction(async (tx) => {
      const openingPaisa = BigInt(Math.max(0, Math.trunc(body.openingPayablePaisa ?? 0)));
      const supplier = await tx.supplier.create({
        data: {
          organizationId,
          name: body.name.trim(),
          nameNe: body.nameNe?.trim() || null,
          contactPerson: body.contactPerson?.trim() || null,
          phone: body.phone.trim(),
          email: body.email?.trim() || null,
          panNumber: body.panNumber?.trim() || null,
          category: body.category ?? "FMCG_DISTRIBUTOR",
          address: body.address?.trim() || null,
          currentPayablePaisa: openingPaisa,
        },
      });

      const party = await tx.party.create({
        data: {
          organizationId,
          partyType: "SUPPLIER",
          supplierId: supplier.id,
          name: supplier.name,
          phone: supplier.phone,
          openingBalancePaisa: openingPaisa,
          currentBalancePaisa: openingPaisa,
        },
      });

      if (openingPaisa > 0n) {
        const [apAcc, capAcc, settings] = await Promise.all([
          tx.account.findFirstOrThrow({ where: { organizationId, code: "2000" } }),
          tx.account.findFirstOrThrow({ where: { organizationId, code: "3000" } }),
          tx.businessSetting.findUniqueOrThrow({ where: { organizationId } }),
        ]);
        await tx.businessSetting.update({
          where: { organizationId },
          data: { nextJournalSeq: settings.nextJournalSeq + 1 },
        });
        const je = await tx.journalEntry.create({
          data: {
            organizationId,
            branchId,
            entryNumber: `JV-2083-${settings.nextJournalSeq}`,
            sourceType: "OPENING",
            narration: `Opening payable to supplier ${supplier.name}`,
            totalDebitPaisa: openingPaisa,
            totalCreditPaisa: openingPaisa,
            createdById: userId,
            lines: {
              create: [
                { accountId: capAcc.id, debitPaisa: openingPaisa, creditPaisa: 0n, description: "Opening Equity adjustment" },
                { accountId: apAcc.id, debitPaisa: 0n, creditPaisa: openingPaisa, description: "Opening AP" },
              ],
            },
          },
        });

        await tx.ledgerEntry.create({
          data: {
            organizationId,
            branchId,
            partyId: party.id,
            entryType: "OPENING",
            debitPaisa: 0n,
            creditPaisa: openingPaisa,
            runningBalancePaisa: openingPaisa,
            narration: "Opening supplier payable",
            journalEntryId: je.id,
            createdById: userId,
          },
        });
      }

      return supplier;
    });

    return reply.code(201).send({ data: created });
  });

  // ==========================================================================
  // DIGITAL KHATA (CUSTOMER & SUPPLIER LEDGER)
  // ==========================================================================
  app.get("/khata/parties", { preHandler: [requirePermission("khata:read")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const { type } = request.query as { type?: "CUSTOMER" | "SUPPLIER" };
    const parties = await prisma.party.findMany({
      where: {
        organizationId,
        ...(type ? { partyType: type } : {}),
      },
      include: {
        customer: true,
        supplier: true,
        creditLimit: true,
      },
      orderBy: { currentBalancePaisa: "desc" },
    });
    return { data: parties };
  });

  app.get("/khata/parties/:id/ledger", { preHandler: [requirePermission("khata:read")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const { id } = request.params as { id: string };
    const party = await prisma.party.findFirst({
      where: { id, organizationId },
      include: {
        customer: true,
        supplier: true,
        creditLimit: true,
        ledgerEntries: { orderBy: { createdAt: "asc" } },
      },
    });
    if (!party) throw new AppError(404, "PARTY_NOT_FOUND", "Khata party account not found.");
    return { data: party };
  });

  // POST /api/v1/khata/transactions (Receive Customer Payment, Pay Supplier, Debit/Credit Note)
  app.post("/khata/transactions", { preHandler: [requirePermission("khata:write")] }, async (request, reply) => {
    const { organizationId, branchId, userId } = request.orgScope!;
    const body = request.body as {
      partyId: string;
      entryType: "PAYMENT_RECEIVED" | "PAYMENT_SENT" | "DEBIT_NOTE" | "CREDIT_NOTE";
      amountPaisa: number;
      paymentMethod?: "CASH" | "BANK_TRANSFER" | "QR_FONEPAY" | "WALLET_ESEWA";
      reference?: string;
      narration: string;
    };

    if (!body.partyId || !body.amountPaisa || body.amountPaisa <= 0 || !body.narration?.trim()) {
      throw new AppError(400, "INVALID_KHATA_TX", "Party, positive amount, and narration are required.");
    }

    const result = await prisma.$transaction(async (tx) => {
      const party = await tx.party.findFirst({
        where: { id: body.partyId, organizationId },
      });
      if (!party) throw new AppError(404, "PARTY_NOT_FOUND", "Party not found.");

      const amount = BigInt(Math.trunc(body.amountPaisa));
      const method = body.paymentMethod ?? "CASH";
      const cashOrBankCode = method === "CASH" ? "1000" : method === "BANK_TRANSFER" ? "1010" : "1020";

      const accounts = await tx.account.findMany({
        where: { organizationId, code: { in: ["1000", "1010", "1020", "1100", "2000", "4100", "5600"] } },
      });
      const accMap = Object.fromEntries(accounts.map((a) => [a.code, a.id]));
      const settings = await tx.businessSetting.findUniqueOrThrow({ where: { organizationId } });
      await tx.businessSetting.update({
        where: { organizationId },
        data: { nextJournalSeq: settings.nextJournalSeq + 1 },
      });

      let nextBalance = party.currentBalancePaisa;
      let debitPaisa = 0n;
      let creditPaisa = 0n;
      let jLines: Array<{ accountId: string; debitPaisa: bigint; creditPaisa: bigint; description: string }> = [];

      if (party.partyType === "CUSTOMER") {
        // Customer Receivable: PAYMENT_RECEIVED or CREDIT_NOTE reduces customer due
        if (body.entryType === "PAYMENT_RECEIVED" || body.entryType === "CREDIT_NOTE") {
          creditPaisa = amount;
          nextBalance = party.currentBalancePaisa - amount;
          const debitAcc = body.entryType === "PAYMENT_RECEIVED" ? accMap[cashOrBankCode]! : accMap["5600"]!;
          jLines = [
            { accountId: debitAcc, debitPaisa: amount, creditPaisa: 0n, description: body.narration },
            { accountId: accMap["1100"]!, debitPaisa: 0n, creditPaisa: amount, description: `Customer Khata ${party.name}` },
          ];
        } else {
          debitPaisa = amount;
          nextBalance = party.currentBalancePaisa + amount;
          jLines = [
            { accountId: accMap["1100"]!, debitPaisa: amount, creditPaisa: 0n, description: `Customer Khata ${party.name}` },
            { accountId: accMap["4100"]!, debitPaisa: 0n, creditPaisa: amount, description: body.narration },
          ];
        }
        if (party.customerId) {
          await tx.customer.update({ where: { id: party.customerId }, data: { currentBalancePaisa: nextBalance } });
        }
      } else {
        // Supplier Payable: PAYMENT_SENT or DEBIT_NOTE reduces payable owed to supplier
        if (body.entryType === "PAYMENT_SENT" || body.entryType === "DEBIT_NOTE") {
          debitPaisa = amount;
          nextBalance = party.currentBalancePaisa - amount;
          const creditAcc = body.entryType === "PAYMENT_SENT" ? accMap[cashOrBankCode]! : accMap["4100"]!;
          jLines = [
            { accountId: accMap["2000"]!, debitPaisa: amount, creditPaisa: 0n, description: `Supplier Khata ${party.name}` },
            { accountId: creditAcc, debitPaisa: 0n, creditPaisa: amount, description: body.narration },
          ];
        } else {
          creditPaisa = amount;
          nextBalance = party.currentBalancePaisa + amount;
          jLines = [
            { accountId: accMap["5600"]!, debitPaisa: amount, creditPaisa: 0n, description: body.narration },
            { accountId: accMap["2000"]!, debitPaisa: 0n, creditPaisa: amount, description: `Supplier Khata ${party.name}` },
          ];
        }
        if (party.supplierId) {
          await tx.supplier.update({ where: { id: party.supplierId }, data: { currentPayablePaisa: nextBalance } });
        }
      }

      const je = await tx.journalEntry.create({
        data: {
          organizationId,
          branchId,
          entryNumber: `JV-2083-${settings.nextJournalSeq}`,
          sourceType: "KHATA_PAYMENT",
          reference: body.reference ?? null,
          narration: `Khata (${party.name}): ${body.narration}`,
          totalDebitPaisa: amount,
          totalCreditPaisa: amount,
          createdById: userId,
          lines: { create: jLines },
        },
      });

      await tx.party.update({
        where: { id: party.id },
        data: { currentBalancePaisa: nextBalance },
      });

      const entry = await tx.ledgerEntry.create({
        data: {
          organizationId,
          branchId,
          partyId: party.id,
          entryType: body.entryType,
          debitPaisa,
          creditPaisa,
          runningBalancePaisa: nextBalance,
          referenceNumber: body.reference ?? je.entryNumber,
          narration: body.narration.trim(),
          journalEntryId: je.id,
          createdById: userId,
        },
      });

      // Update Galla Cash Session if physical cash received/paid
      if (method === "CASH" && (body.entryType === "PAYMENT_RECEIVED" || body.entryType === "PAYMENT_SENT")) {
        const openSession = await tx.cashSession.findFirst({
          where: { organizationId, branchId, status: "OPEN" },
          orderBy: { openedAt: "desc" },
        });
        if (openSession) {
          const isIn = body.entryType === "PAYMENT_RECEIVED";
          const nextCashIn = openSession.cashInPaisa + (isIn ? amount : 0n);
          const nextCashOut = openSession.cashOutPaisa + (!isIn ? amount : 0n);
          const nextExp =
            openSession.openingCashPaisa +
            openSession.cashSalesPaisa +
            nextCashIn -
            openSession.cashExpensesPaisa -
            nextCashOut;

          await tx.cashSession.update({
            where: { id: openSession.id },
            data: {
              cashInPaisa: nextCashIn,
              cashOutPaisa: nextCashOut,
              expectedClosingPaisa: nextExp,
            },
          });
          await tx.cashMovement.create({
            data: {
              cashSessionId: openSession.id,
              organizationId,
              branchId,
              movementType: isIn ? "KHATA_IN" : "CASH_OUT",
              amountPaisa: amount,
              reference: je.entryNumber,
              narration: `${isIn ? "Khata received" : "Supplier paid"}: ${party.name}`,
              createdById: userId,
            },
          });
        }
      }

      return entry;
    });

    return reply.code(201).send({ data: result });
  });

  // ==========================================================================
  // PURCHASES (PO + GRN + PURCHASE INVOICE + STOCK + KHATA + ACCOUNTING)
  // ==========================================================================
  app.get("/purchases/orders", { preHandler: [requirePermission("purchases:read")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const orders = await prisma.purchaseOrder.findMany({
      where: { organizationId },
      include: { supplier: true, items: true },
      orderBy: { createdAt: "desc" },
    });
    return { data: orders };
  });

  app.post("/purchases/orders", { preHandler: [requirePermission("purchases:write")] }, async (request, reply) => {
    const { organizationId, branchId, userId } = request.orgScope!;
    const body = request.body as {
      supplierId: string;
      expectedDate?: string;
      notes?: string;
      items: Array<{ productId: string; qtyMilli: number; unitCostPaisa: number }>;
    };

    if (!body.supplierId || !body.items?.length) {
      throw new AppError(400, "INVALID_PO", "Supplier and at least one item required.");
    }

    const prods = await prisma.product.findMany({
      where: { id: { in: body.items.map((i) => i.productId) }, organizationId },
    });
    const prodMap = new Map(prods.map((p) => [p.id, p]));

    let total = 0n;
    const itemsData = body.items.map((it) => {
      const p = prodMap.get(it.productId);
      if (!p) throw new AppError(400, "PRODUCT_NOT_FOUND", "Invalid product in PO.");
      const lineTotal = (BigInt(it.qtyMilli) * BigInt(it.unitCostPaisa)) / 1000n;
      total += lineTotal;
      return {
        productId: p.id,
        productName: p.name,
        orderedQtyMilli: it.qtyMilli,
        unitCostPaisa: BigInt(it.unitCostPaisa),
        lineTotalPaisa: lineTotal,
      };
    });

    const poNumber = `PO-2083-${Date.now().toString().slice(-4)}`;
    const po = await prisma.purchaseOrder.create({
      data: {
        organizationId,
        branchId,
        poNumber,
        supplierId: body.supplierId,
        expectedDate: body.expectedDate ? new Date(body.expectedDate) : null,
        totalAmountPaisa: total,
        notes: body.notes ?? null,
        createdById: userId,
        items: { create: itemsData },
      },
      include: { supplier: true, items: true },
    });
    return reply.code(201).send({ data: po });
  });

  app.get("/purchases/invoices", { preHandler: [requirePermission("purchases:read")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const invoices = await prisma.purchaseInvoice.findMany({
      where: { organizationId },
      include: { supplier: true, items: true, goodsReceipts: true },
      orderBy: { createdAt: "desc" },
    });
    return { data: invoices };
  });

  // POST /api/v1/purchases/invoices (Goods Received + Purchase Invoice + Stock Inward + Accounting + Supplier Khata)
  app.post("/purchases/invoices", { preHandler: [requirePermission("purchases:write")] }, async (request, reply) => {
    const { organizationId, branchId, userId } = request.orgScope!;
    const body = request.body as {
      supplierId: string;
      supplierInvoiceNumber?: string;
      purchaseOrderId?: string;
      paidAmountPaisa?: number;
      paymentMethod?: "CASH" | "BANK_TRANSFER";
      notes?: string;
      items: Array<{
        productId: string;
        qtyMilli: number;
        unitCostPaisa: number;
        applyVat13?: boolean;
        batchNumber?: string;
        expiryDate?: string;
      }>;
    };

    if (!body.supplierId || !body.items?.length) {
      throw new AppError(400, "INVALID_PURCHASE", "Supplier and purchase items are required.");
    }

    const created = await prisma.$transaction(async (tx) => {
      const supplier = await tx.supplier.findFirstOrThrow({ where: { id: body.supplierId, organizationId } });
      const settings = await tx.businessSetting.findUniqueOrThrow({ where: { organizationId } });
      const purchaseNumber = `${settings.purchasePrefix}-${settings.nextPurchaseSeq}`;
      const journalNumber = `JV-2083-${settings.nextJournalSeq}`;

      await tx.businessSetting.update({
        where: { organizationId },
        data: {
          nextPurchaseSeq: settings.nextPurchaseSeq + 1,
          nextJournalSeq: settings.nextJournalSeq + 1,
        },
      });

      let subtotal = 0n;
      let vatTotal = 0n;
      const itemCreates: Array<{
        productId: string;
        productName: string;
        qtyMilli: number;
        unitCostPaisa: bigint;
        vatAmountPaisa: bigint;
        lineTotalPaisa: bigint;
        batchNumber: string | null;
        expiryDate: Date | null;
      }> = [];

      for (const it of body.items) {
        const prod = await tx.product.findFirstOrThrow({ where: { id: it.productId, organizationId } });
        const net = (BigInt(it.qtyMilli) * BigInt(it.unitCostPaisa)) / 1000n;
        const vat = it.applyVat13 ? (net * 1300n + 5000n) / 10000n : 0n;
        subtotal += net;
        vatTotal += vat;

        itemCreates.push({
          productId: prod.id,
          productName: prod.name,
          qtyMilli: it.qtyMilli,
          unitCostPaisa: BigInt(it.unitCostPaisa),
          vatAmountPaisa: vat,
          lineTotalPaisa: net + vat,
          batchNumber: it.batchNumber || `GRN-${purchaseNumber}`,
          expiryDate: it.expiryDate ? new Date(it.expiryDate) : null,
        });

        // Weighted Average Cost & Stock Inward
        const curStock = await tx.stock.findUnique({
          where: { branchId_productId: { branchId, productId: prod.id } },
        });
        const oldQty = curStock?.qtyMilli ?? 0;
        const newQty = oldQty + it.qtyMilli;
        const oldVal = (BigInt(Math.max(0, oldQty)) * (curStock?.avgCostPaisa ?? prod.purchasePricePaisa)) / 1000n;
        const newAvgCost = newQty > 0 ? ((oldVal + net) * 1000n) / BigInt(newQty) : BigInt(it.unitCostPaisa);

        await tx.stock.upsert({
          where: { branchId_productId: { branchId, productId: prod.id } },
          update: { qtyMilli: newQty, avgCostPaisa: newAvgCost },
          create: {
            organizationId,
            branchId,
            productId: prod.id,
            qtyMilli: newQty,
            avgCostPaisa: newAvgCost,
          },
        });

        await tx.product.update({
          where: { id: prod.id },
          data: { purchasePricePaisa: BigInt(it.unitCostPaisa) },
        });

        await tx.stockBatch.create({
          data: {
            organizationId,
            branchId,
            productId: prod.id,
            batchNumber: it.batchNumber || `GRN-${purchaseNumber}`,
            expiryDate: it.expiryDate ? new Date(it.expiryDate) : null,
            qtyMilli: it.qtyMilli,
            costPricePaisa: BigInt(it.unitCostPaisa),
          },
        });

        await tx.stockMovement.create({
          data: {
            organizationId,
            branchId,
            productId: prod.id,
            movementType: "PURCHASE",
            qtyChangeMilli: it.qtyMilli,
            balanceAfterMilli: newQty,
            unitCostPaisa: BigInt(it.unitCostPaisa),
            sourceType: "PURCHASE_INVOICE",
            reference: purchaseNumber,
            createdById: userId,
          },
        });
      }

      const grandTotal = subtotal + vatTotal;
      const paidPaisa = BigInt(Math.min(Number(grandTotal), Math.max(0, Math.trunc(body.paidAmountPaisa ?? 0))));
      const duePaisa = grandTotal - paidPaisa;
      const status = duePaisa === 0n ? "PAID" : paidPaisa > 0n ? "PARTIAL" : "UNPAID";

      const accounts = await tx.account.findMany({
        where: { organizationId, code: { in: ["1000", "1010", "1200", "1300", "2000"] } },
      });
      const accMap = Object.fromEntries(accounts.map((a) => [a.code, a.id]));
      const payAccCode = body.paymentMethod === "CASH" ? "1000" : "1010";

      const jLines: Array<{ accountId: string; debitPaisa: bigint; creditPaisa: bigint; description: string }> = [
        { accountId: accMap["1200"]!, debitPaisa: subtotal, creditPaisa: 0n, description: `${purchaseNumber} Inventory inward` },
      ];
      if (vatTotal > 0n) {
        jLines.push({ accountId: accMap["1300"]!, debitPaisa: vatTotal, creditPaisa: 0n, description: `${purchaseNumber} 13% VAT input` });
      }
      if (paidPaisa > 0n) {
        jLines.push({ accountId: accMap[payAccCode]!, debitPaisa: 0n, creditPaisa: paidPaisa, description: `${purchaseNumber} Immediate payment` });
      }
      if (duePaisa > 0n) {
        jLines.push({ accountId: accMap["2000"]!, debitPaisa: 0n, creditPaisa: duePaisa, description: `${purchaseNumber} Payable to ${supplier.name}` });
      }

      const je = await tx.journalEntry.create({
        data: {
          organizationId,
          branchId,
          entryNumber: journalNumber,
          sourceType: "PURCHASE",
          reference: purchaseNumber,
          narration: `Purchase ${purchaseNumber} from ${supplier.name}`,
          totalDebitPaisa: grandTotal,
          totalCreditPaisa: grandTotal,
          createdById: userId,
          lines: { create: jLines },
        },
      });

      const purchaseInv = await tx.purchaseInvoice.create({
        data: {
          organizationId,
          branchId,
          purchaseNumber,
          supplierInvoiceNumber: body.supplierInvoiceNumber ?? null,
          supplierId: supplier.id,
          status,
          subtotalPaisa: subtotal,
          vatAmountPaisa: vatTotal,
          grandTotalPaisa: grandTotal,
          paidAmountPaisa: paidPaisa,
          dueAmountPaisa: duePaisa,
          journalEntryId: je.id,
          notes: body.notes ?? null,
          createdById: userId,
          items: { create: itemCreates },
        },
        include: { supplier: true, items: true },
      });

      await tx.goodsReceipt.create({
        data: {
          organizationId,
          branchId,
          grnNumber: `GRN-${purchaseNumber}`,
          purchaseOrderId: body.purchaseOrderId ?? null,
          purchaseInvoiceId: purchaseInv.id,
          receivedById: userId,
          notes: "Goods received and verified into branch stock",
        },
      });

      if (body.purchaseOrderId) {
        const poUpdated = await tx.purchaseOrder.updateMany({
          where: { id: body.purchaseOrderId, organizationId },
          data: { status: "RECEIVED" },
        });
        if (poUpdated.count !== 1) {
          throw new AppError(404, "PURCHASE_ORDER_NOT_FOUND", "Purchase order not found in this organization.");
        }
      }

      if (duePaisa > 0n) {
        const nextPayable = supplier.currentPayablePaisa + duePaisa;
        await tx.supplier.update({
          where: { id: supplier.id },
          data: { currentPayablePaisa: nextPayable },
        });
        const party = await tx.party.findUnique({ where: { supplierId: supplier.id } });
        if (party) {
          await tx.party.update({ where: { id: party.id }, data: { currentBalancePaisa: nextPayable } });
          await tx.ledgerEntry.create({
            data: {
              organizationId,
              branchId,
              partyId: party.id,
              entryType: "CREDIT_PURCHASE",
              debitPaisa: 0n,
              creditPaisa: duePaisa,
              runningBalancePaisa: nextPayable,
              referenceType: "PURCHASE_INVOICE",
              referenceId: purchaseInv.id,
              referenceNumber: purchaseNumber,
              narration: `Purchase invoice ${purchaseNumber}`,
              journalEntryId: je.id,
              createdById: userId,
            },
          });
        }
      }

      return purchaseInv;
    });

    return reply.code(201).send({ data: created });
  });
}
