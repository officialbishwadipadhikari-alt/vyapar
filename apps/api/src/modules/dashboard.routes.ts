import type { FastifyInstance } from "fastify";
import { prisma } from "../database/prisma.js";
import { requirePermission } from "../middleware/auth.js";

function resolveDateRange(range = "30d", fromStr?: string, toStr?: string): { start: Date; end: Date } {
  // Reference current business clock in Asia/Kathmandu
  const now = new Date();
  const ktmOffsetMs = (5 * 60 + 45) * 60_000;
  const ktmNow = new Date(now.getTime() + ktmOffsetMs);
  const yyyy = ktmNow.getUTCFullYear();
  const mm = ktmNow.getUTCMonth();
  const dd = ktmNow.getUTCDate();

  // Start of today in Kathmandu expressed as UTC Date
  const todayStartUtc = new Date(Date.UTC(yyyy, mm, dd) - ktmOffsetMs);
  const todayEndUtc = new Date(todayStartUtc.getTime() + 86_400_000 - 1);

  if (range === "custom" && fromStr && toStr) {
    return {
      start: new Date(`${fromStr}T00:00:00.000Z`),
      end: new Date(`${toStr}T23:59:59.999Z`),
    };
  }
  if (range === "today") {
    return { start: todayStartUtc, end: todayEndUtc };
  }
  if (range === "yesterday") {
    return {
      start: new Date(todayStartUtc.getTime() - 86_400_000),
      end: new Date(todayStartUtc.getTime() - 1),
    };
  }
  if (range === "7d") {
    return {
      start: new Date(todayStartUtc.getTime() - 6 * 86_400_000),
      end: todayEndUtc,
    };
  }
  if (range === "this_month") {
    return {
      start: new Date(Date.UTC(yyyy, mm, 1) - ktmOffsetMs),
      end: todayEndUtc,
    };
  }
  if (range === "prev_month") {
    const prevMonthStart = new Date(Date.UTC(yyyy, mm - 1, 1) - ktmOffsetMs);
    const thisMonthStart = new Date(Date.UTC(yyyy, mm, 1) - ktmOffsetMs);
    return {
      start: prevMonthStart,
      end: new Date(thisMonthStart.getTime() - 1),
    };
  }
  // Default 30d
  return {
    start: new Date(todayStartUtc.getTime() - 29 * 86_400_000),
    end: todayEndUtc,
  };
}

export async function dashboardRoutes(app: FastifyInstance) {
  app.get("/dashboard/overview", { preHandler: [requirePermission("dashboard:read")] }, async (request) => {
    const { organizationId, branchId } = request.orgScope!;
    const query = request.query as {
      range?: string;
      from?: string;
      to?: string;
      scope?: "branch" | "all";
    };

    const { start, end } = resolveDateRange(query.range ?? "30d", query.from, query.to);
    const filterByBranch = query.scope === "branch" && branchId ? { branchId } : {};

    const [
      invoices,
      purchases,
      expenses,
      customers,
      suppliers,
      stocks,
      batches,
      pendingOrdersCount,
      unpaidCheques,
      accounts,
      branches,
      allOrgInvoices,
    ] = await Promise.all([
      prisma.invoice.findMany({
        where: {
          organizationId,
          ...filterByBranch,
          status: { not: "REVERSED" },
          createdAt: { gte: start, lte: end },
        },
        include: {
          items: { include: { product: { include: { category: true } } } },
          branch: true,
        },
        orderBy: { createdAt: "desc" },
      }),
      prisma.purchaseInvoice.findMany({
        where: {
          organizationId,
          ...filterByBranch,
          createdAt: { gte: start, lte: end },
        },
        orderBy: { createdAt: "desc" },
      }),
      prisma.expense.findMany({
        where: {
          organizationId,
          ...filterByBranch,
          status: "APPROVED",
          expenseDate: { gte: start, lte: end },
        },
      }),
      prisma.customer.findMany({ where: { organizationId, isActive: true } }),
      prisma.supplier.findMany({ where: { organizationId, isActive: true } }),
      prisma.stock.findMany({
        where: { organizationId, ...filterByBranch },
        include: { product: true, branch: true },
      }),
      prisma.stockBatch.findMany({
        where: {
          organizationId,
          ...filterByBranch,
          qtyMilli: { gt: 0 },
          expiryDate: { lte: new Date(Date.now() + 45 * 86_400_000) },
        },
        include: { product: true },
        orderBy: { expiryDate: "asc" },
      }),
      prisma.pickupOrder.count({
        where: {
          organizationId,
          ...filterByBranch,
          status: { in: ["PENDING", "CONFIRMED", "PREPARING", "READY"] },
        },
      }),
      prisma.cheque.findMany({
        where: {
          organizationId,
          status: { in: ["PENDING", "DEPOSITED", "BOUNCED"] },
        },
        orderBy: { dueDate: "asc" },
      }),
      prisma.account.findMany({
        where: { organizationId, code: { in: ["1000", "1010", "1020"] } },
        include: {
          journalLines: {
            where: { journalEntry: { status: "POSTED" } },
          },
        },
      }),
      prisma.branch.findMany({ where: { organizationId, isActive: true } }),
      prisma.invoice.findMany({
        where: {
          organizationId,
          status: { not: "REVERSED" },
          createdAt: { gte: start, lte: end },
        },
      }),
    ]);

    // Period KPI sums in exact BigInt paisa
    let totalSalesPaisa = 0n;
    let totalCogsPaisa = 0n;
    let totalVatCollectedPaisa = 0n;
    for (const inv of invoices) {
      totalSalesPaisa += inv.grandTotalPaisa;
      totalCogsPaisa += inv.cogsTotalPaisa;
      totalVatCollectedPaisa += inv.vatAmountPaisa;
    }

    const netSalesExclVat = totalSalesPaisa - totalVatCollectedPaisa;
    const grossProfitPaisa = netSalesExclVat - totalCogsPaisa;

    let totalPurchasesPaisa = 0n;
    for (const pur of purchases) totalPurchasesPaisa += pur.grandTotalPaisa;

    let totalExpensesPaisa = 0n;
    for (const exp of expenses) totalExpensesPaisa += exp.amountPaisa;

    const netProfitPaisa = grossProfitPaisa - totalExpensesPaisa;

    // Account balances (Cash 1000, Bank 1010, Digital Wallet 1020)
    const getAccBal = (code: string) => {
      const acc = accounts.find((a) => a.code === code);
      if (!acc) return 0;
      let bal = 0n;
      for (const l of acc.journalLines) bal += l.debitPaisa - l.creditPaisa;
      return Number(bal);
    };

    const cashInHandPaisa = getAccBal("1000");
    const bankBalancePaisa = getAccBal("1010");
    const digitalWalletBalancePaisa = getAccBal("1020");

    let customerReceivablePaisa = 0n;
    for (const c of customers) customerReceivablePaisa += c.currentBalancePaisa;

    let supplierPayablePaisa = 0n;
    for (const s of suppliers) supplierPayablePaisa += s.currentPayablePaisa;

    let inventoryValuationPaisa = 0n;
    const lowStockProducts: Array<{
      productId: string;
      name: string;
      sku: string;
      branchName: string;
      qtyMilli: number;
      minStockMilli: number;
    }> = [];

    for (const st of stocks) {
      inventoryValuationPaisa += (BigInt(st.qtyMilli) * st.avgCostPaisa) / 1000n;
      if (st.qtyMilli <= st.product.minStockMilli) {
        lowStockProducts.push({
          productId: st.productId,
          name: st.product.name,
          sku: st.product.sku,
          branchName: st.branch.name,
          qtyMilli: st.qtyMilli,
          minStockMilli: st.product.minStockMilli,
        });
      }
    }

    // Daily sales vs purchase trend
    const trendMap = new Map<string, { date: string; salesPaisa: number; purchasesPaisa: number }>();
    for (const inv of invoices) {
      const d = inv.createdAt.toISOString().slice(0, 10);
      const curr = trendMap.get(d) ?? { date: d, salesPaisa: 0, purchasesPaisa: 0 };
      curr.salesPaisa += Number(inv.grandTotalPaisa);
      trendMap.set(d, curr);
    }
    for (const pur of purchases) {
      const d = pur.createdAt.toISOString().slice(0, 10);
      const curr = trendMap.get(d) ?? { date: d, salesPaisa: 0, purchasesPaisa: 0 };
      curr.purchasesPaisa += Number(pur.grandTotalPaisa);
      trendMap.set(d, curr);
    }
    const salesTrend = Array.from(trendMap.values()).sort((a, b) => a.date.localeCompare(b.date));

    // Top-selling products & best-performing categories
    const prodAgg = new Map<string, { productId: string; name: string; qtyMilli: number; revenuePaisa: number }>();
    const catAgg = new Map<string, { category: string; revenuePaisa: number }>();

    for (const inv of invoices) {
      for (const item of inv.items) {
        const pCurr = prodAgg.get(item.productId) ?? {
          productId: item.productId,
          name: item.productName,
          qtyMilli: 0,
          revenuePaisa: 0,
        };
        pCurr.qtyMilli += item.qtyMilli;
        pCurr.revenuePaisa += Number(item.lineTotalPaisa);
        prodAgg.set(item.productId, pCurr);

        const catName = item.product.category?.name ?? "General";
        const cCurr = catAgg.get(catName) ?? { category: catName, revenuePaisa: 0 };
        cCurr.revenuePaisa += Number(item.lineTotalPaisa);
        catAgg.set(catName, cCurr);
      }
    }

    const topProducts = Array.from(prodAgg.values())
      .sort((a, b) => b.revenuePaisa - a.revenuePaisa)
      .slice(0, 6);
    const categoryPerformance = Array.from(catAgg.values()).sort((a, b) => b.revenuePaisa - a.revenuePaisa);

    // Branch comparison
    const branchComparison = branches.map((b) => {
      const bInvoices = allOrgInvoices.filter((i) => i.branchId === b.id);
      const revenue = bInvoices.reduce((acc, i) => acc + Number(i.grandTotalPaisa), 0);
      return {
        branchId: b.id,
        branchName: b.name,
        city: b.city,
        invoiceCount: bInvoices.length,
        revenuePaisa: revenue,
      };
    });

    return {
      data: {
        period: { range: query.range ?? "30d", start: start.toISOString(), end: end.toISOString() },
        kpis: {
          totalSalesPaisa: Number(totalSalesPaisa),
          totalPurchasesPaisa: Number(totalPurchasesPaisa),
          grossProfitPaisa: Number(grossProfitPaisa),
          netProfitPaisa: Number(netProfitPaisa),
          totalExpensesPaisa: Number(totalExpensesPaisa),
          cashInHandPaisa,
          bankBalancePaisa,
          digitalWalletBalancePaisa,
          customerReceivablePaisa: Number(customerReceivablePaisa),
          supplierPayablePaisa: Number(supplierPayablePaisa),
          inventoryValuationPaisa: Number(inventoryValuationPaisa),
          invoicesCount: invoices.length,
          lowStockCount: lowStockProducts.length,
          expiringBatchesCount: batches.length,
          pendingOrdersCount,
          unpaidChequesCount: unpaidCheques.length,
        },
        lowStockProducts,
        expiringBatches: batches.map((b) => ({
          id: b.id,
          productName: b.product.name,
          batchNumber: b.batchNumber,
          qtyMilli: b.qtyMilli,
          expiryDate: b.expiryDate,
        })),
        unpaidCheques: unpaidCheques.slice(0, 5),
        recentInvoices: invoices.slice(0, 8).map((inv) => ({
          id: inv.id,
          invoiceNumber: inv.invoiceNumber,
          customerName: inv.customerName,
          branchName: inv.branch.name,
          grandTotalPaisa: Number(inv.grandTotalPaisa),
          paidAmountPaisa: Number(inv.paidAmountPaisa),
          dueAmountPaisa: Number(inv.dueAmountPaisa),
          status: inv.status,
          createdAt: inv.createdAt,
        })),
        salesTrend,
        topProducts,
        categoryPerformance,
        branchComparison,
      },
    };
  });
}
