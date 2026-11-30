import type { PrismaClient, Prisma } from "@prisma/client";
import { calculateInvoiceTotals, type TaxMode } from "@vyaparos/accounting";
import { AppError } from "./errors.js";

type DbClient = PrismaClient | Prisma.TransactionClient;

export interface OnlineBillResponse {
  id?: string;
  invoiceNumber: string;
  fiscalYearCode: string;
  customerName: string;
  customerPan: string | null;
  customerPhone: string;
  customerEmail: string | null;
  createdAt: Date | string;
  grossSubtotalPaisa: number;
  discountTotalPaisa: number;
  taxableAmountPaisa: number;
  exemptAmountPaisa: number;
  vatAmountPaisa: number;
  grandTotalPaisa: number;
  paidAmountPaisa: number;
  dueAmountPaisa: number;
  printCount: number;
  isCustomerCopy: boolean;
  isOnlineOrderBill: boolean;
  isOfficialTaxInvoice: boolean;
  orderId: string;
  orderNumber: string;
  orderStatus: string;
  paymentStatus: string;
  fulfillmentType: string;
  deliveryAddress: string | null;
  organization: {
    name: string;
    nameNe: string | null;
    panNumber: string | null;
    vatRegistered: boolean;
    province: string | null;
    address: string | null;
    phone: string | null;
    receiptFooterMessage: string | null;
  };
  branch: {
    name: string;
    city: string | null;
    address: string | null;
    phone: string | null;
  };
  items: Array<{
    productName: string;
    sku: string;
    unitSymbol: string;
    qtyMilli: number;
    unitPricePaisa: number;
    discountPaisa: number;
    lineTotalPaisa: number;
    taxMode: string;
  }>;
  payments: Array<{
    method: string;
    amountPaisa: number;
    reference: string | null;
  }>;
}

export function detectPrepaidOnlineMethod(notes?: string | null): "QR_FONEPAY" | "WALLET_ESEWA" | "WALLET_KHALTI" {
  if (!notes) return "QR_FONEPAY";
  if (notes.includes("WALLET_ESEWA")) return "WALLET_ESEWA";
  if (notes.includes("WALLET_KHALTI")) return "WALLET_KHALTI";
  return "QR_FONEPAY";
}

export async function buildOnlineBillPayload(
  db: DbClient,
  params: {
    organizationId: string;
    orderId?: string;
    orderNumber?: string;
    isCustomerCopy: boolean;
  }
): Promise<OnlineBillResponse> {
  const { organizationId, orderId, orderNumber, isCustomerCopy } = params;

  const order = await db.pickupOrder.findFirst({
    where: {
      organizationId,
      ...(orderId ? { id: orderId } : {}),
      ...(orderNumber ? { orderNumber } : {}),
    },
    include: {
      items: true,
      branch: {
        select: {
          id: true,
          name: true,
          city: true,
          address: true,
          phone: true,
        },
      },
      organization: {
        select: {
          id: true,
          name: true,
          nameNe: true,
          panNumber: true,
          vatRegistered: true,
          province: true,
          address: true,
          phone: true,
          settings: {
            select: {
              receiptFooterMessage: true,
            },
          },
        },
      },
    },
  });

  if (!order) {
    throw new AppError(404, "ORDER_NOT_FOUND", "Online order not found.");
  }

  let customerPan: string | null = null;
  if (order.customerId) {
    const cust = await db.customer.findFirst({
      where: { id: order.customerId, organizationId },
      select: { panNumber: true },
    });
    customerPan = cust?.panNumber ?? null;
  }

  const orgPayload = {
    name: order.organization.name,
    nameNe: order.organization.nameNe,
    panNumber: order.organization.panNumber,
    vatRegistered: order.organization.vatRegistered,
    province: order.organization.province,
    address: order.organization.address,
    phone: order.organization.phone,
    receiptFooterMessage: order.organization.settings?.receiptFooterMessage ?? null,
  };

  const branchPayload = {
    name: order.branch.name,
    city: order.branch.city,
    address: order.branch.address,
    phone: order.branch.phone,
  };

  // Case 1: Official IRD/VAT Tax Invoice has already been generated for this online order
  if (order.invoiceId) {
    const inv = await db.invoice.findFirst({
      where: { id: order.invoiceId, organizationId },
      include: {
        items: true,
        payments: true,
      },
    });

    if (inv) {
      const mappedPayments = inv.payments.map((p) => ({
        method: p.method,
        amountPaisa: Number(p.amountPaisa),
        reference: p.reference,
      }));
      if (mappedPayments.length === 0 && Number(inv.dueAmountPaisa) > 0) {
        mappedPayments.push({
          method: "DIGITAL_KHATA_CREDIT",
          amountPaisa: Number(inv.dueAmountPaisa),
          reference: order.orderNumber,
        });
      }

      return {
        id: inv.id,
        invoiceNumber: inv.invoiceNumber,
        fiscalYearCode: inv.fiscalYearCode,
        customerName: inv.customerName || order.customerName,
        customerPan: inv.customerPan ?? customerPan,
        customerPhone: order.customerPhone,
        customerEmail: order.customerEmail,
        createdAt: inv.createdAt,
        grossSubtotalPaisa: Number(inv.grossSubtotalPaisa),
        discountTotalPaisa: Number(inv.discountTotalPaisa),
        taxableAmountPaisa: Number(inv.taxableAmountPaisa),
        exemptAmountPaisa: Number(inv.exemptAmountPaisa),
        vatAmountPaisa: Number(inv.vatAmountPaisa),
        grandTotalPaisa: Number(inv.grandTotalPaisa),
        paidAmountPaisa: Number(inv.paidAmountPaisa),
        dueAmountPaisa: Number(inv.dueAmountPaisa),
        printCount: inv.printCount,
        isCustomerCopy,
        isOnlineOrderBill: true,
        isOfficialTaxInvoice: true,
        orderId: order.id,
        orderNumber: order.orderNumber,
        orderStatus: order.status,
        paymentStatus: order.paymentStatus,
        fulfillmentType: order.fulfillmentType,
        deliveryAddress: order.deliveryAddress,
        organization: orgPayload,
        branch: branchPayload,
        items: inv.items.map((it) => ({
          productName: it.productName,
          sku: it.sku,
          unitSymbol: it.unitSymbol,
          qtyMilli: it.qtyMilli,
          unitPricePaisa: Number(it.unitPricePaisa),
          discountPaisa: Number(it.discountPaisa),
          lineTotalPaisa: Number(it.lineTotalPaisa),
          taxMode: it.taxMode,
        })),
        payments: mappedPayments,
      };
    }
  }

  // Case 2: Instant Online Order Bill (before official Tax Invoice generation)
  const productIds = order.items.map((i) => i.productId);
  const products = await db.product.findMany({
    where: { id: { in: productIds }, organizationId },
    include: { unit: { select: { symbol: true } } },
  });
  const prodMap = new Map(products.map((p) => [p.id, p]));

  const calcInputs = order.items.map((it) => {
    const prod = prodMap.get(it.productId);
    const taxMode: TaxMode =
      (prod?.taxMode as TaxMode | undefined) ??
      (order.organization.vatRegistered ? "VAT_13_INCLUSIVE" : "VAT_EXEMPT");
    return {
      productId: it.productId,
      qtyMilli: it.qtyMilli,
      unitPricePaisa: Number(it.unitPricePaisa),
      taxMode,
    };
  });

  const totals = calculateInvoiceTotals(calcInputs, 0);
  const isPrepaid = order.paymentStatus === "PAID_SANDBOX" || order.paymentStatus === "PAID";
  const paidAmountPaisa = isPrepaid ? totals.grandTotalPaisa : 0;
  const dueAmountPaisa = Math.max(0, totals.grandTotalPaisa - paidAmountPaisa);
  const prepaidMethod = detectPrepaidOnlineMethod(order.notes);

  return {
    invoiceNumber: order.orderNumber,
    fiscalYearCode: "2083/84",
    customerName: order.customerName,
    customerPan,
    customerPhone: order.customerPhone,
    customerEmail: order.customerEmail,
    createdAt: order.createdAt,
    grossSubtotalPaisa: totals.grossSubtotalPaisa,
    discountTotalPaisa: totals.lineDiscountTotalPaisa + totals.invoiceDiscountPaisa,
    taxableAmountPaisa: totals.taxableSubtotalPaisa,
    exemptAmountPaisa: totals.exemptSubtotalPaisa,
    vatAmountPaisa: totals.vatTotalPaisa,
    grandTotalPaisa: totals.grandTotalPaisa,
    paidAmountPaisa,
    dueAmountPaisa,
    printCount: 0,
    isCustomerCopy,
    isOnlineOrderBill: true,
    isOfficialTaxInvoice: false,
    orderId: order.id,
    orderNumber: order.orderNumber,
    orderStatus: order.status,
    paymentStatus: order.paymentStatus,
    fulfillmentType: order.fulfillmentType,
    deliveryAddress: order.deliveryAddress,
    organization: orgPayload,
    branch: branchPayload,
    items: totals.lines.map((line, idx) => {
      const rawItem = order.items[idx]!;
      const prod = prodMap.get(line.productId);
      return {
        productName: rawItem.productName,
        sku: prod?.sku ?? "ITEM",
        unitSymbol: prod?.unit.symbol ?? "pcs",
        qtyMilli: line.qtyMilli,
        unitPricePaisa: line.unitPricePaisa,
        discountPaisa: line.lineDiscountPaisa,
        lineTotalPaisa: line.lineTotalPaisa,
        taxMode: prod?.taxMode ?? "VAT_13_INCLUSIVE",
      };
    }),
    payments: isPrepaid
      ? [
          {
            method: prepaidMethod,
            amountPaisa: totals.grandTotalPaisa,
            reference: order.orderNumber,
          },
        ]
      : [
          {
            method: order.fulfillmentType === "DELIVERY" ? "CASH_ON_DELIVERY" : "PAY_AT_PICKUP",
            amountPaisa: 0,
            reference: "Pending Collection",
          },
        ],
  };
}
