import type { FastifyInstance } from "fastify";
import {
  calculateExpectedCashClosing,
  computeFinancialStatements,
  validateBalancedJournal,
} from "@vyaparos/accounting";
import { VALID_CHEQUE_TRANSITIONS, type AccountType, type ChequeStatus } from "@vyaparos/types";
import { formatBsDate } from "@vyaparos/bs-calendar";
import { formatNPR } from "@vyaparos/shared";
import { journalEntryInputSchema } from "@vyaparos/validation";
import { prisma } from "../database/prisma.js";
import { requirePermission } from "../middleware/auth.js";
import { AppError } from "../utils/errors.js";
import { writeAuditLog } from "../utils/audit.js";

const EXPENSE_CATEGORY_TO_ACCOUNT_CODE: Record<string, string> = {
  RENT: "5100",
  SALARIES: "5200",
  ELECTRICITY: "5300",
  TRANSPORT: "5400",
  PACKAGING: "5500",
  HOSPITALITY: "5600",
  MAINTENANCE: "5600",
  OTHER: "5600",
};

export async function financeOpsRoutes(app: FastifyInstance) {
  // ==========================================================================
  // 1. NEPAL DOUBLE-ENTRY ACCOUNTING & VAT REGISTER
  // ==========================================================================
  app.get("/accounting/accounts", { preHandler: [requirePermission("accounting:read")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const accounts = await prisma.account.findMany({
      where: { organizationId, isActive: true },
      include: {
        journalLines: {
          where: { journalEntry: { status: "POSTED" } },
          select: { debitPaisa: true, creditPaisa: true },
        },
      },
      orderBy: { code: "asc" },
    });

    const data = accounts.map((a) => {
      let debit = 0n;
      let credit = 0n;
      for (const l of a.journalLines) {
        debit += l.debitPaisa;
        credit += l.creditPaisa;
      }
      const isDebitNormal = a.type === "ASSET" || a.type === "EXPENSE";
      const balancePaisa = isDebitNormal ? Number(debit - credit) : Number(credit - debit);
      return {
        id: a.id,
        code: a.code,
        name: a.name,
        nameNe: a.nameNe,
        type: a.type,
        subType: a.subType,
        isSystem: a.isSystem,
        debitTotalPaisa: Number(debit),
        creditTotalPaisa: Number(credit),
        balancePaisa,
      };
    });

    return { data };
  });

  app.post("/accounting/accounts", { preHandler: [requirePermission("accounting:post")] }, async (request, reply) => {
    const { organizationId } = request.orgScope!;
    const body = request.body as { code: string; name: string; nameNe?: string; type: AccountType; subType?: string };
    if (!body.code?.trim() || !body.name?.trim() || !body.type) {
      throw new AppError(400, "INVALID_ACCOUNT", "Account code, name, and type are required.");
    }
    const account = await prisma.account.create({
      data: {
        organizationId,
        code: body.code.trim(),
        name: body.name.trim(),
        nameNe: body.nameNe?.trim() || null,
        type: body.type,
        subType: body.subType ?? "CUSTOM",
        isSystem: false,
      },
    });
    return reply.code(201).send({ data: account });
  });

  app.get("/accounting/journals", { preHandler: [requirePermission("accounting:read")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const entries = await prisma.journalEntry.findMany({
      where: { organizationId },
      include: {
        lines: { include: { account: { select: { code: true, name: true, type: true } } } },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    return { data: entries };
  });

  // POST /api/v1/accounting/journals (Manual Balanced Journal Entry)
  app.post("/accounting/journals", { preHandler: [requirePermission("accounting:post")] }, async (request, reply) => {
    const { organizationId, branchId, userId } = request.orgScope!;
    const body = journalEntryInputSchema.parse(request.body);

    const validation = validateBalancedJournal(body.lines);
    if (!validation.valid) {
      throw new AppError(400, "UNBALANCED_JOURNAL", validation.errors.join(" "));
    }

    const created = await prisma.$transaction(async (tx) => {
      const settings = await tx.businessSetting.findUniqueOrThrow({ where: { organizationId } });
      await tx.businessSetting.update({
        where: { organizationId },
        data: { nextJournalSeq: settings.nextJournalSeq + 1 },
      });

      const entry = await tx.journalEntry.create({
        data: {
          organizationId,
          branchId,
          entryNumber: `JV-2083-${settings.nextJournalSeq}`,
          entryDate: body.date ? new Date(body.date) : new Date(),
          sourceType: "MANUAL",
          reference: body.reference ?? null,
          narration: body.narration,
          totalDebitPaisa: BigInt(validation.totalDebitPaisa),
          totalCreditPaisa: BigInt(validation.totalCreditPaisa),
          createdById: userId,
          lines: {
            create: body.lines.map((l) => ({
              accountId: l.accountId,
              debitPaisa: BigInt(l.debitPaisa),
              creditPaisa: BigInt(l.creditPaisa),
              description: l.description ?? null,
            })),
          },
        },
        include: { lines: { include: { account: true } } },
      });

      await writeAuditLog(tx, {
        organizationId,
        branchId,
        userId,
        action: "JOURNAL_POSTED",
        entityType: "JournalEntry",
        entityId: entry.id,
        details: { entryNumber: entry.entryNumber, totalPaisa: validation.totalDebitPaisa },
      });

      return entry;
    });

    return reply.code(201).send({ data: created });
  });

  // POST /api/v1/accounting/journals/:id/reverse (Immutable Reversal Entry — never deletes!)
  app.post(
    "/accounting/journals/:id/reverse",
    { preHandler: [requirePermission("accounting:reverse")] },
    async (request, reply) => {
      const { organizationId, branchId, userId } = request.orgScope!;
      const { id } = request.params as { id: string };
      const { reason } = request.body as { reason?: string };

      const reversal = await prisma.$transaction(async (tx) => {
        const orig = await tx.journalEntry.findFirst({
          where: { id, organizationId },
          include: { lines: true },
        });
        if (!orig) throw new AppError(404, "NOT_FOUND", "Journal entry not found.");
        if (orig.reversedByEntryId) {
          throw new AppError(400, "ALREADY_REVERSED", "This journal entry has already been reversed.");
        }

        const settings = await tx.businessSetting.findUniqueOrThrow({ where: { organizationId } });
        await tx.businessSetting.update({
          where: { organizationId },
          data: { nextJournalSeq: settings.nextJournalSeq + 1 },
        });

        const rev = await tx.journalEntry.create({
          data: {
            organizationId,
            branchId,
            entryNumber: `JV-2083-${settings.nextJournalSeq}`,
            sourceType: "REVERSAL",
            reference: orig.entryNumber,
            narration: `Reversal of ${orig.entryNumber}: ${reason?.trim() || "Accounting correction"}`,
            totalDebitPaisa: orig.totalCreditPaisa,
            totalCreditPaisa: orig.totalDebitPaisa,
            reversedEntryId: orig.id,
            createdById: userId,
            lines: {
              create: orig.lines.map((l) => ({
                accountId: l.accountId,
                debitPaisa: l.creditPaisa,
                creditPaisa: l.debitPaisa,
                description: `Reversal of ${orig.entryNumber}`,
              })),
            },
          },
          include: { lines: { include: { account: true } } },
        });

        await tx.journalEntry.update({
          where: { id: orig.id },
          data: { reversedByEntryId: rev.id },
        });

        await writeAuditLog(tx, {
          organizationId,
          branchId,
          userId,
          action: "JOURNAL_REVERSED",
          entityType: "JournalEntry",
          entityId: orig.id,
          details: { reversedBy: rev.entryNumber, reason },
        });

        return rev;
      });

      return reply.code(201).send({ data: reversal });
    }
  );

  // GET /api/v1/accounting/statements (Trial Balance, P&L, Balance Sheet, Nepal VAT Register)
  app.get("/accounting/statements", { preHandler: [requirePermission("accounting:read")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const [accounts, salesInvoices, purchaseInvoices] = await Promise.all([
      prisma.account.findMany({
        where: { organizationId, isActive: true },
        include: {
          journalLines: {
            where: { journalEntry: { status: "POSTED" } },
            select: { debitPaisa: true, creditPaisa: true },
          },
        },
        orderBy: { code: "asc" },
      }),
      prisma.invoice.findMany({
        where: { organizationId, status: { not: "REVERSED" } },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      prisma.purchaseInvoice.findMany({
        where: { organizationId },
        include: { supplier: true },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
    ]);

    const summaries = accounts.map((a) => {
      let debit = 0n;
      let credit = 0n;
      for (const l of a.journalLines) {
        debit += l.debitPaisa;
        credit += l.creditPaisa;
      }
      return {
        accountId: a.id,
        code: a.code,
        name: a.name,
        nameNe: a.nameNe,
        type: a.type as AccountType,
        subType: a.subType,
        debitTotalPaisa: Number(debit),
        creditTotalPaisa: Number(credit),
      };
    });

    const statements = computeFinancialStatements(summaries);

    let outputVatPaisa = 0n;
    let taxableSalesPaisa = 0n;
    let exemptSalesPaisa = 0n;
    for (const inv of salesInvoices) {
      outputVatPaisa += inv.vatAmountPaisa;
      taxableSalesPaisa += inv.taxableAmountPaisa;
      exemptSalesPaisa += inv.exemptAmountPaisa;
    }

    let inputVatPaisa = 0n;
    let totalPurchasesPaisa = 0n;
    for (const pur of purchaseInvoices) {
      inputVatPaisa += pur.vatAmountPaisa;
      totalPurchasesPaisa += pur.subtotalPaisa;
    }

    return {
      data: {
        ...statements,
        vatSummary: {
          fiscalYear: "2083/84",
          taxableSalesPaisa: Number(taxableSalesPaisa),
          exemptSalesPaisa: Number(exemptSalesPaisa),
          outputVatPaisa: Number(outputVatPaisa),
          totalPurchasesPaisa: Number(totalPurchasesPaisa),
          inputVatPaisa: Number(inputVatPaisa),
          netVatPayablePaisa: Number(outputVatPaisa - inputVatPaisa),
          salesVatRegister: salesInvoices.slice(0, 30),
          purchaseVatRegister: purchaseInvoices.slice(0, 30),
        },
      },
    };
  });

  // ==========================================================================
  // 2. EXPENSE MANAGEMENT
  // ==========================================================================
  app.get("/expenses", { preHandler: [requirePermission("expenses:read")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const expenses = await prisma.expense.findMany({
      where: { organizationId },
      include: { branch: { select: { name: true } } },
      orderBy: { expenseDate: "desc" },
    });
    return { data: expenses };
  });

  app.post("/expenses", { preHandler: [requirePermission("expenses:write")] }, async (request, reply) => {
    const { organizationId, branchId, userId } = request.orgScope!;
    const body = request.body as {
      category: string;
      vendorName?: string;
      paymentMethod: "CASH" | "BANK_TRANSFER" | "WALLET_ESEWA";
      amountPaisa: number;
      isRecurring?: boolean;
      notes?: string;
    };

    if (!body.category || !body.amountPaisa || body.amountPaisa <= 0) {
      throw new AppError(400, "INVALID_EXPENSE", "Expense category and positive amount required.");
    }

    const created = await prisma.$transaction(async (tx) => {
      const amount = BigInt(Math.trunc(body.amountPaisa));
      const expAccCode = EXPENSE_CATEGORY_TO_ACCOUNT_CODE[body.category] ?? "5600";
      const payAccCode = body.paymentMethod === "CASH" ? "1000" : body.paymentMethod === "BANK_TRANSFER" ? "1010" : "1020";

      const [expAcc, payAcc, settings] = await Promise.all([
        tx.account.findFirstOrThrow({ where: { organizationId, code: expAccCode } }),
        tx.account.findFirstOrThrow({ where: { organizationId, code: payAccCode } }),
        tx.businessSetting.findUniqueOrThrow({ where: { organizationId } }),
      ]);

      await tx.businessSetting.update({
        where: { organizationId },
        data: { nextJournalSeq: settings.nextJournalSeq + 1 },
      });

      const expNum = `EXP-2083-${Date.now().toString().slice(-4)}`;
      const je = await tx.journalEntry.create({
        data: {
          organizationId,
          branchId,
          entryNumber: `JV-2083-${settings.nextJournalSeq}`,
          sourceType: "EXPENSE",
          reference: expNum,
          narration: `Expense (${body.category}): ${body.notes || body.vendorName || expNum}`,
          totalDebitPaisa: amount,
          totalCreditPaisa: amount,
          createdById: userId,
          lines: {
            create: [
              { accountId: expAcc.id, debitPaisa: amount, creditPaisa: 0n, description: body.category },
              { accountId: payAcc.id, debitPaisa: 0n, creditPaisa: amount, description: `Paid via ${body.paymentMethod}` },
            ],
          },
        },
      });

      const expense = await tx.expense.create({
        data: {
          organizationId,
          branchId,
          expenseNumber: expNum,
          category: body.category,
          vendorName: body.vendorName?.trim() || null,
          paymentMethod: body.paymentMethod,
          amountPaisa: amount,
          status: "APPROVED",
          isRecurring: Boolean(body.isRecurring),
          notes: body.notes?.trim() || null,
          journalEntryId: je.id,
          approvedById: userId,
          createdById: userId,
        },
      });

      if (body.paymentMethod === "CASH") {
        const openSession = await tx.cashSession.findFirst({
          where: { organizationId, branchId, status: "OPEN" },
          orderBy: { openedAt: "desc" },
        });
        if (openSession) {
          const nextExp = openSession.cashExpensesPaisa + amount;
          const expected =
            openSession.openingCashPaisa +
            openSession.cashSalesPaisa +
            openSession.cashInPaisa -
            nextExp -
            openSession.cashOutPaisa;

          await tx.cashSession.update({
            where: { id: openSession.id },
            data: { cashExpensesPaisa: nextExp, expectedClosingPaisa: expected },
          });
          await tx.cashMovement.create({
            data: {
              cashSessionId: openSession.id,
              organizationId,
              branchId,
              movementType: "EXPENSE_OUT",
              amountPaisa: amount,
              reference: expNum,
              narration: `${body.category}: ${body.notes || body.vendorName || "Cash expense"}`,
              createdById: userId,
            },
          });
        }
      }

      return expense;
    });

    return reply.code(201).send({ data: created });
  });

  // ==========================================================================
  // 3. GALLA & CASH MANAGEMENT
  // ==========================================================================
  app.get("/cash/sessions", { preHandler: [requirePermission("cash:read")] }, async (request) => {
    const { organizationId, branchId } = request.orgScope!;
    const sessions = await prisma.cashSession.findMany({
      where: { organizationId, branchId },
      include: {
        branch: { select: { name: true } },
        movements: { orderBy: { createdAt: "desc" } },
        reconciliation: true,
      },
      orderBy: { openedAt: "desc" },
      take: 20,
    });
    return { data: sessions };
  });

  app.post("/cash/sessions/open", { preHandler: [requirePermission("cash:operate")] }, async (request, reply) => {
    const { organizationId, branchId, userId } = request.orgScope!;
    const { openingCashPaisa, notes } = request.body as { openingCashPaisa: number; notes?: string };

    const existingOpen = await prisma.cashSession.findFirst({
      where: { organizationId, branchId, status: "OPEN" },
    });
    if (existingOpen) {
      throw new AppError(400, "SESSION_ALREADY_OPEN", "An active Galla cash session is already open for this branch.");
    }

    const opening = BigInt(Math.max(0, Math.trunc(openingCashPaisa ?? 0)));
    const session = await prisma.cashSession.create({
      data: {
        organizationId,
        branchId,
        openedById: userId,
        status: "OPEN",
        openingCashPaisa: opening,
        expectedClosingPaisa: opening,
        notes: notes ?? null,
        movements: {
          create: {
            organizationId,
            branchId,
            movementType: "OPENING",
            amountPaisa: opening,
            narration: "Opening cash float in Galla",
            createdById: userId,
          },
        },
      },
      include: { movements: true },
    });
    return reply.code(201).send({ data: session });
  });

  app.post(
    "/cash/sessions/:id/movement",
    { preHandler: [requirePermission("cash:operate")] },
    async (request, reply) => {
      const { organizationId, branchId, userId } = request.orgScope!;
      const { id } = request.params as { id: string };
      const body = request.body as {
        movementType: "CASH_IN" | "DEPOSIT_TO_BANK" | "PETTY_CASH";
        amountPaisa: number;
        narration: string;
      };

      if (!body.amountPaisa || body.amountPaisa <= 0 || !body.narration?.trim()) {
        throw new AppError(400, "INVALID_CASH_MOVEMENT", "Positive amount and narration required.");
      }

      const updated = await prisma.$transaction(async (tx) => {
        const session = await tx.cashSession.findFirst({ where: { id, organizationId, status: "OPEN" } });
        if (!session) throw new AppError(404, "SESSION_NOT_OPEN", "Open Galla session not found.");

        const amount = BigInt(Math.trunc(body.amountPaisa));
        const isIn = body.movementType === "CASH_IN";
        const nextCashIn = Number(session.cashInPaisa) + (isIn ? Number(amount) : 0);
        const nextCashOut = Number(session.cashOutPaisa) + (!isIn ? Number(amount) : 0);

        const expected = calculateExpectedCashClosing({
          openingCashPaisa: Number(session.openingCashPaisa),
          cashSalesPaisa: Number(session.cashSalesPaisa),
          cashInPaisa: nextCashIn,
          cashExpensesPaisa: Number(session.cashExpensesPaisa),
          cashOutPaisa: nextCashOut,
        });

        await tx.cashMovement.create({
          data: {
            cashSessionId: session.id,
            organizationId,
            branchId,
            movementType: body.movementType,
            amountPaisa: amount,
            narration: body.narration.trim(),
            createdById: userId,
          },
        });

        // If Deposit to Bank, post Cash -> Bank transfer journal entry
        if (body.movementType === "DEPOSIT_TO_BANK") {
          const [cashAcc, bankAcc, settings] = await Promise.all([
            tx.account.findFirstOrThrow({ where: { organizationId, code: "1000" } }),
            tx.account.findFirstOrThrow({ where: { organizationId, code: "1010" } }),
            tx.businessSetting.findUniqueOrThrow({ where: { organizationId } }),
          ]);
          await tx.businessSetting.update({
            where: { organizationId },
            data: { nextJournalSeq: settings.nextJournalSeq + 1 },
          });
          await tx.journalEntry.create({
            data: {
              organizationId,
              branchId,
              entryNumber: `JV-2083-${settings.nextJournalSeq}`,
              sourceType: "CASH_DEPOSIT",
              narration: `Galla cash deposited to Bank: ${body.narration}`,
              totalDebitPaisa: amount,
              totalCreditPaisa: amount,
              createdById: userId,
              lines: {
                create: [
                  { accountId: bankAcc.id, debitPaisa: amount, creditPaisa: 0n, description: "Bank deposit" },
                  { accountId: cashAcc.id, debitPaisa: 0n, creditPaisa: amount, description: "Cash out from Galla" },
                ],
              },
            },
          });
        }

        return tx.cashSession.update({
          where: { id: session.id },
          data: {
            cashInPaisa: BigInt(nextCashIn),
            cashOutPaisa: BigInt(nextCashOut),
            expectedClosingPaisa: BigInt(expected),
          },
          include: { movements: { orderBy: { createdAt: "desc" } } },
        });
      });

      return reply.code(201).send({ data: updated });
    }
  );

  app.post("/cash/sessions/:id/close", { preHandler: [requirePermission("cash:operate")] }, async (request) => {
    const { organizationId, userId } = request.orgScope!;
    const { id } = request.params as { id: string };
    const { actualClosingPaisa, notes } = request.body as { actualClosingPaisa: number; notes?: string };

    const closed = await prisma.$transaction(async (tx) => {
      const session = await tx.cashSession.findFirst({ where: { id, organizationId, status: "OPEN" } });
      if (!session) throw new AppError(404, "SESSION_NOT_OPEN", "Open Galla session not found.");

      const actual = BigInt(Math.max(0, Math.trunc(actualClosingPaisa)));
      const discrepancy = actual - session.expectedClosingPaisa;

      await tx.cashReconciliation.create({
        data: {
          cashSessionId: session.id,
          expectedClosingPaisa: session.expectedClosingPaisa,
          actualClosingPaisa: actual,
          discrepancyPaisa: discrepancy,
          notes: notes ?? null,
          reconciledById: userId,
        },
      });

      const updated = await tx.cashSession.update({
        where: { id: session.id },
        data: {
          status: "CLOSED",
          closedById: userId,
          closedAt: new Date(),
          actualClosingPaisa: actual,
          discrepancyPaisa: discrepancy,
          notes: notes ?? session.notes,
        },
        include: { reconciliation: true, movements: true },
      });

      await writeAuditLog(tx, {
        organizationId,
        branchId: session.branchId,
        userId,
        action: "GALLA_SHIFT_RECONCILED",
        entityType: "CashSession",
        entityId: session.id,
        details: {
          expectedPaisa: Number(session.expectedClosingPaisa),
          actualPaisa: Number(actual),
          discrepancyPaisa: Number(discrepancy),
        },
      });

      return updated;
    });

    return { data: closed };
  });

  // ==========================================================================
  // 4. CHEQUE VAULT & LEGAL DISHONOR NOTICE
  // ==========================================================================
  app.get("/cheques", { preHandler: [requirePermission("cheques:read")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const cheques = await prisma.cheque.findMany({
      where: { organizationId },
      include: { events: { orderBy: { createdAt: "desc" } } },
      orderBy: { dueDate: "asc" },
    });
    return { data: cheques };
  });

  app.post("/cheques", { preHandler: [requirePermission("cheques:write")] }, async (request, reply) => {
    const { organizationId, branchId, userId } = request.orgScope!;
    const body = request.body as {
      direction: "RECEIVED" | "ISSUED";
      chequeNumber: string;
      bankName: string;
      bankBranch?: string;
      accountHolder: string;
      amountPaisa: number;
      issueDate: string;
      dueDate: string;
      partyName: string;
      notes?: string;
    };

    if (!body.chequeNumber || !body.bankName || !body.amountPaisa || body.amountPaisa <= 0) {
      throw new AppError(400, "INVALID_CHEQUE", "Cheque number, bank name, and positive amount required.");
    }

    const cheque = await prisma.cheque.create({
      data: {
        organizationId,
        branchId,
        direction: body.direction,
        chequeNumber: body.chequeNumber.trim(),
        bankName: body.bankName.trim(),
        bankBranch: body.bankBranch?.trim() || null,
        accountHolder: body.accountHolder.trim(),
        amountPaisa: BigInt(Math.trunc(body.amountPaisa)),
        issueDate: new Date(body.issueDate),
        dueDate: new Date(body.dueDate),
        status: "PENDING",
        partyName: body.partyName.trim(),
        notes: body.notes ?? null,
        createdById: userId,
        events: {
          create: {
            toStatus: "PENDING",
            notes: "Cheque logged in Cheque Vault",
            createdById: userId,
          },
        },
      },
      include: { events: true },
    });
    return reply.code(201).send({ data: cheque });
  });

  app.post("/cheques/:id/transition", { preHandler: [requirePermission("cheques:write")] }, async (request) => {
    const { organizationId, branchId, userId } = request.orgScope!;
    const { id } = request.params as { id: string };
    const { toStatus, notes, bounceReason } = request.body as {
      toStatus: ChequeStatus;
      notes?: string;
      bounceReason?: string;
    };

    const result = await prisma.$transaction(async (tx) => {
      const cheque = await tx.cheque.findFirst({ where: { id, organizationId } });
      if (!cheque) throw new AppError(404, "CHEQUE_NOT_FOUND", "Cheque not found.");

      const currentStatus = cheque.status as ChequeStatus;
      const allowed = VALID_CHEQUE_TRANSITIONS[currentStatus] ?? [];
      if (!allowed.includes(toStatus)) {
        throw new AppError(
          400,
          "INVALID_STATUS_TRANSITION",
          `Cannot transition cheque from ${currentStatus} to ${toStatus}. Allowed: ${allowed.join(", ") || "none"}.`
        );
      }

      let journalEntryId = cheque.journalEntryId;
      if (toStatus === "CLEARED") {
        const [bankAcc, arAcc, apAcc, settings] = await Promise.all([
          tx.account.findFirstOrThrow({ where: { organizationId, code: "1010" } }),
          tx.account.findFirstOrThrow({ where: { organizationId, code: "1100" } }),
          tx.account.findFirstOrThrow({ where: { organizationId, code: "2000" } }),
          tx.businessSetting.findUniqueOrThrow({ where: { organizationId } }),
        ]);
        await tx.businessSetting.update({
          where: { organizationId },
          data: { nextJournalSeq: settings.nextJournalSeq + 1 },
        });
        const lines =
          cheque.direction === "RECEIVED"
            ? [
                { accountId: bankAcc.id, debitPaisa: cheque.amountPaisa, creditPaisa: 0n, description: `Cheque ${cheque.chequeNumber} cleared` },
                { accountId: arAcc.id, debitPaisa: 0n, creditPaisa: cheque.amountPaisa, description: `Receivable settled (${cheque.partyName})` },
              ]
            : [
                { accountId: apAcc.id, debitPaisa: cheque.amountPaisa, creditPaisa: 0n, description: `Payable settled (${cheque.partyName})` },
                { accountId: bankAcc.id, debitPaisa: 0n, creditPaisa: cheque.amountPaisa, description: `Cheque ${cheque.chequeNumber} cleared` },
              ];

        const je = await tx.journalEntry.create({
          data: {
            organizationId,
            branchId,
            entryNumber: `JV-2083-${settings.nextJournalSeq}`,
            sourceType: "CHEQUE",
            reference: cheque.chequeNumber,
            narration: `Cheque ${cheque.chequeNumber} (${cheque.bankName}) cleared`,
            totalDebitPaisa: cheque.amountPaisa,
            totalCreditPaisa: cheque.amountPaisa,
            createdById: userId,
            lines: { create: lines },
          },
        });
        journalEntryId = je.id;
      }

      const updated = await tx.cheque.update({
        where: { id },
        data: {
          status: toStatus,
          bounceReason: toStatus === "BOUNCED" ? bounceReason || "Insufficient Funds" : cheque.bounceReason,
          journalEntryId,
          events: {
            create: {
              fromStatus: currentStatus,
              toStatus,
              notes: notes || bounceReason || `Transitioned to ${toStatus}`,
              createdById: userId,
            },
          },
        },
        include: { events: { orderBy: { createdAt: "desc" } } },
      });

      await writeAuditLog(tx, {
        organizationId,
        branchId,
        userId,
        action: "CHEQUE_STATUS_UPDATED",
        entityType: "Cheque",
        entityId: id,
        details: { chequeNumber: cheque.chequeNumber, fromStatus: currentStatus, toStatus },
      });

      return updated;
    });

    return { data: result };
  });

  // GET /api/v1/cheques/:id/legal-notice (Draft Cheque Dishonor Notice Template for Nepal)
  app.get("/cheques/:id/legal-notice", { preHandler: [requirePermission("cheques:read")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const { id } = request.params as { id: string };
    const cheque = await prisma.cheque.findFirst({
      where: { id, organizationId },
      include: { organization: true },
    });
    if (!cheque) throw new AppError(404, "CHEQUE_NOT_FOUND", "Cheque not found.");

    const todayBs = formatBsDate(new Date(), { locale: "en", format: "long", nepaliDigits: false });
    const dueBs = formatBsDate(cheque.dueDate, { locale: "en", format: "long", nepaliDigits: false });
    const amountFormatted = formatNPR(cheque.amountPaisa, { locale: "en" });

    const noticeText = `FORMAL NOTICE OF CHEQUE DISHONOR (चेक बाउन्स सम्बन्धी कानूनी पूर्व-सूचना)
Date: ${todayBs}

To: ${cheque.partyName} (Account Holder: ${cheque.accountHolder})
From: ${cheque.organization.name} (PAN/VAT: ${cheque.organization.panNumber ?? "N/A"}), ${cheque.organization.city}, ${cheque.organization.province}

Subject: Demand for Settlement of Dishonored Cheque No. ${cheque.chequeNumber}

Dear Sir/Madam,
Cheque No. ${cheque.chequeNumber} drawn on ${cheque.bankName} (${cheque.bankBranch ?? "Branch"}) dated ${dueBs} for ${amountFormatted} issued in favor of ${cheque.organization.name} was presented for clearing and returned unpaid with reason: "${cheque.bounceReason ?? "Insufficient Funds"}".

You are hereby requested to settle the full amount of ${amountFormatted} within 7 (seven) days of receipt of this notice via cash or verified bank transfer, failing which appropriate Cheque Blacklisting (Credit Information Bureau Nepal) and legal recovery proceedings under prevailing Negotiable Instruments & Banking Offence laws of Nepal may be initiated.

Authorized Signatory,
${cheque.organization.name}`;

    return { data: { cheque, noticeText } };
  });
}
