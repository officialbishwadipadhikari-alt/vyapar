import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { calculateInvoiceTotals, calculateSackSplit, type TaxMode } from "@vyaparos/accounting";
import {
  DEFAULT_SAAS_PLANS,
  VALID_PICKUP_ORDER_TRANSITIONS,
  type PickupOrderStatus,
  type SubscriptionTier,
} from "@vyaparos/types";
import { posCheckoutSchema, sackSplitCommitSchema } from "@vyaparos/validation";
import { prisma } from "../database/prisma.js";
import { sendOrderStatusNotificationInBackground } from "../integrations/mailer.js";
import {
  clearAllAuthSessionCache,
  requirePermission,
  requireSuperAdmin,
} from "../middleware/auth.js";
import { AppError } from "../utils/errors.js";
import { buildOnlineBillPayload, detectPrepaidOnlineMethod } from "../utils/onlineBill.js";
import { writeAuditLog } from "../utils/audit.js";
import { computeOtpHmac } from "../utils/otp.js";
import { processPosCheckoutTransaction } from "./pos_sales.routes.js";

export async function advancedOpsRoutes(app: FastifyInstance) {
  // ==========================================================================
  // 1. WHOLESALE ORDERS & BULK SACK SPLITTER
  // ==========================================================================
  app.get("/wholesale/orders", { preHandler: [requirePermission("wholesale:read")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const [orders, splitHistory] = await Promise.all([
      prisma.wholesaleOrder.findMany({
        where: { organizationId },
        include: { items: true },
        orderBy: { createdAt: "desc" },
      }),
      prisma.sackSplitRecord.findMany({
        where: { organizationId },
        orderBy: { createdAt: "desc" },
        take: 25,
      }),
    ]);
    return { data: { orders, splitHistory } };
  });

  app.post("/wholesale/orders", { preHandler: [requirePermission("wholesale:write")] }, async (request, reply) => {
    const { organizationId, branchId, userId } = request.orgScope!;
    const body = request.body as {
      customerId: string;
      deliveryMode: "DELIVERY" | "PICKUP";
      deliveryAddress?: string;
      notes?: string;
      items: Array<{ productId: string; qtyMilli: number; unitPricePaisa: number }>;
    };

    if (!body.customerId || !body.items?.length) {
      throw new AppError(400, "INVALID_WHOLESALE_ORDER", "Wholesale customer and items required.");
    }

    const customer = await prisma.customer.findFirstOrThrow({
      where: { id: body.customerId, organizationId },
    });
    const products = await prisma.product.findMany({
      where: { id: { in: body.items.map((i) => i.productId) }, organizationId },
    });
    const prodMap = new Map(products.map((p) => [p.id, p]));

    let total = 0n;
    const itemCreates = body.items.map((it) => {
      const p = prodMap.get(it.productId);
      if (!p) throw new AppError(400, "PRODUCT_NOT_FOUND", "Invalid wholesale item.");
      const lineTotal = (BigInt(it.qtyMilli) * BigInt(it.unitPricePaisa)) / 1000n;
      total += lineTotal;
      return {
        productId: p.id,
        productName: p.name,
        qtyMilli: it.qtyMilli,
        unitPricePaisa: BigInt(it.unitPricePaisa),
        lineTotalPaisa: lineTotal,
      };
    });

    const order = await prisma.wholesaleOrder.create({
      data: {
        organizationId,
        branchId,
        orderNumber: `WHO-2083-${Date.now().toString().slice(-4)}`,
        customerId: customer.id,
        customerName: customer.name,
        deliveryMode: body.deliveryMode ?? "DELIVERY",
        deliveryAddress: body.deliveryAddress ?? customer.address ?? null,
        totalAmountPaisa: total,
        notes: body.notes ?? null,
        createdById: userId,
        items: { create: itemCreates },
      },
      include: { items: true },
    });

    return reply.code(201).send({ data: order });
  });

  app.patch(
    "/wholesale/orders/:id/status",
    { preHandler: [requirePermission("wholesale:write")] },
    async (request) => {
      const { organizationId, userId } = request.orgScope!;
      const { id } = request.params as { id: string };
      const { status } = request.body as { status: string };
      const existing = await prisma.wholesaleOrder.findFirst({ where: { id, organizationId } });
      if (!existing) throw new AppError(404, "NOT_FOUND", "Wholesale order not found.");

      // Guard the B2B approval workflow so an order can only move forward once.
      // Customer Website (:5173) polls /storefront/.../me and reflects this instantly.
      const allowedNext: Record<string, string[]> = {
        PENDING_APPROVAL: ["APPROVED", "CANCELLED"],
        APPROVED: ["FULFILLED", "DELIVERED", "CANCELLED"],
        FULFILLED: ["DELIVERED"],
        DELIVERED: [],
        CANCELLED: [],
      };
      if (status !== existing.status) {
        const next = allowedNext[existing.status] ?? [];
        if (!next.includes(status)) {
          throw new AppError(
            409,
            "INVALID_WHOLESALE_TRANSITION",
            `Cannot move wholesale order ${existing.orderNumber} from ${existing.status} to ${status}.`
          );
        }
      }

      const updated = await prisma.wholesaleOrder.update({
        where: { id },
        data: {
          status,
          ...(status === "APPROVED" ? { approvedById: userId } : {}),
        },
        include: { items: true },
      });

      if (status !== existing.status) {
        await prisma.notification.create({
          data: {
            organizationId,
            branchId: existing.branchId,
            severity: status === "CANCELLED" ? "WARNING" : "INFO",
            eventType: "WHOLESALE_STATUS_CHANGED",
            title: `B2B Order ${updated.orderNumber} → ${status.replaceAll("_", " ")}`,
            message: `${updated.customerName} will see this update on the Customer Website immediately.`,
            actionUrl: "/wholesale",
          },
        });
        await writeAuditLog(prisma, {
          organizationId,
          userId,
          action: `WHOLESALE_ORDER_${status}`,
          entityType: "WholesaleOrder",
          entityId: updated.id,
          details: { from: existing.status, to: status },
        });
      }

      return { data: updated };
    }
  );

  // POST /api/v1/wholesale/sack-split/preview
  app.post(
    "/wholesale/sack-split/preview",
    { preHandler: [requirePermission("wholesale:read")] },
    async (request) => {
      const body = request.body as Parameters<typeof calculateSackSplit>[0];
      const preview = calculateSackSplit(body);
      return { data: preview };
    }
  );

  // POST /api/v1/wholesale/sack-split/commit (Transactional Bulk Sack -> Retail Packet Stock Conversion)
  app.post(
    "/wholesale/sack-split/commit",
    { preHandler: [requirePermission("wholesale:write")] },
    async (request, reply) => {
      const { organizationId, branchId, userId } = request.orgScope!;
      const body = sackSplitCommitSchema.parse(request.body);
      const calc = calculateSackSplit(body);

      if (calc.numberOfPackages <= 0) {
        throw new AppError(400, "ZERO_PACKAGES", "Target package weight exceeds usable weight.");
      }

      const result = await prisma.$transaction(async (tx) => {
        const [sourceProd, targetProd] = await Promise.all([
          tx.product.findFirstOrThrow({ where: { id: body.sourceProductId, organizationId } }),
          tx.product.findFirstOrThrow({ where: { id: body.targetProductId, organizationId } }),
        ]);

        const sourceQtyMilli = body.originalQty * 1000;
        const sourceStock = await tx.stock.findUnique({
          where: { branchId_productId: { branchId, productId: sourceProd.id } },
        });
        if (!sourceStock || sourceStock.qtyMilli < sourceQtyMilli) {
          throw new AppError(
            400,
            "INSUFFICIENT_BULK_STOCK",
            `Insufficient stock of ${sourceProd.name} in current branch (available: ${(sourceStock?.qtyMilli ?? 0) / 1000}).`
          );
        }

        const nextSourceQty = sourceStock.qtyMilli - sourceQtyMilli;
        await tx.stock.update({
          where: { id: sourceStock.id },
          data: { qtyMilli: nextSourceQty },
        });

        const targetAddMilli = calc.numberOfPackages * 1000;
        const targetStock = await tx.stock.findUnique({
          where: { branchId_productId: { branchId, productId: targetProd.id } },
        });
        const nextTargetQty = (targetStock?.qtyMilli ?? 0) + targetAddMilli;

        await tx.stock.upsert({
          where: { branchId_productId: { branchId, productId: targetProd.id } },
          update: {
            qtyMilli: nextTargetQty,
            avgCostPaisa: BigInt(calc.effectiveUnitCostPaisa),
          },
          create: {
            organizationId,
            branchId,
            productId: targetProd.id,
            qtyMilli: nextTargetQty,
            avgCostPaisa: BigInt(calc.effectiveUnitCostPaisa),
          },
        });

        if (body.updateTargetSellingPrice) {
          await tx.product.update({
            where: { id: targetProd.id },
            data: {
              purchasePricePaisa: BigInt(calc.effectiveUnitCostPaisa),
              sellingPricePaisa: BigInt(calc.suggestedSellingPricePaisa),
            },
          });
        }

        const record = await tx.sackSplitRecord.create({
          data: {
            organizationId,
            branchId,
            sourceProductId: sourceProd.id,
            sourceProductName: sourceProd.name,
            targetProductId: targetProd.id,
            targetProductName: targetProd.name,
            originalQty: body.originalQty,
            totalOriginalWeightGrams: calc.totalOriginalWeightGrams,
            shrinkageWeightGrams: calc.shrinkageWeightGrams,
            numberOfPackages: calc.numberOfPackages,
            remainingWeightGrams: calc.remainingWeightGrams,
            effectiveUnitCostPaisa: BigInt(calc.effectiveUnitCostPaisa),
            suggestedSellingPricePaisa: BigInt(calc.suggestedSellingPricePaisa),
            packagingCostTotalPaisa: BigInt(calc.totalPackagingCostPaisa),
            createdById: userId,
          },
        });

        await tx.stockMovement.createMany({
          data: [
            {
              organizationId,
              branchId,
              productId: sourceProd.id,
              movementType: "SACK_SPLIT_OUT",
              qtyChangeMilli: -sourceQtyMilli,
              balanceAfterMilli: nextSourceQty,
              unitCostPaisa: BigInt(body.originalCostPerUnitPaisa),
              sourceType: "SACK_SPLIT",
              sourceId: record.id,
              reference: `SPLIT-${record.id.slice(-6).toUpperCase()}`,
              notes: `Split ${body.originalQty} bulk units into ${calc.numberOfPackages} packs of ${targetProd.name}`,
              createdById: userId,
            },
            {
              organizationId,
              branchId,
              productId: targetProd.id,
              movementType: "SACK_SPLIT_IN",
              qtyChangeMilli: targetAddMilli,
              balanceAfterMilli: nextTargetQty,
              unitCostPaisa: BigInt(calc.effectiveUnitCostPaisa),
              sourceType: "SACK_SPLIT",
              sourceId: record.id,
              reference: `SPLIT-${record.id.slice(-6).toUpperCase()}`,
              notes: `Created ${calc.numberOfPackages} retail packs (shrinkage: ${calc.shrinkageWeightGrams}g)`,
              createdById: userId,
            },
          ],
        });

        await writeAuditLog(tx, {
          organizationId,
          branchId,
          userId,
          action: "BULK_SACK_SPLIT_COMMITTED",
          entityType: "SackSplitRecord",
          entityId: record.id,
          details: calc,
        });

        return { record, calculation: calc };
      });

      return reply.code(201).send({ data: result });
    }
  );

  // ==========================================================================
  // 2. CLICK-AND-COLLECT ORDERS & OTP COLLECTION
  // ==========================================================================
  app.get("/orders", { preHandler: [requirePermission("orders:read")] }, async (request) => {
    const { organizationId, branchId } = request.orgScope!;
    const { allBranches } = request.query as { allBranches?: string };
    const orders = await prisma.pickupOrder.findMany({
      where: {
        organizationId,
        ...(allBranches === "true" ? {} : { branchId }),
      },
      include: {
        items: true,
        branch: { select: { name: true, city: true, address: true, latitude: true, longitude: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    const invoiceIds = orders
      .map((o) => o.invoiceId)
      .filter((id): id is string => Boolean(id));
    const invoices =
      invoiceIds.length > 0
        ? await prisma.invoice.findMany({
            where: { organizationId, id: { in: invoiceIds } },
            select: {
              id: true,
              invoiceNumber: true,
              status: true,
              grandTotalPaisa: true,
              paidAmountPaisa: true,
              dueAmountPaisa: true,
              printCount: true,
            },
          })
        : [];
    const invoiceMap = new Map(
      invoices.map((inv) => [
        inv.id,
        {
          id: inv.id,
          invoiceNumber: inv.invoiceNumber,
          status: inv.status,
          grandTotalPaisa: Number(inv.grandTotalPaisa),
          paidAmountPaisa: Number(inv.paidAmountPaisa),
          dueAmountPaisa: Number(inv.dueAmountPaisa),
          printCount: inv.printCount,
        },
      ])
    );

    return {
      data: orders.map((o) => ({
        ...o,
        invoice: o.invoiceId ? invoiceMap.get(o.invoiceId) ?? null : null,
      })),
    };
  });

  // Shopkeeper View & Print Online Order Bill / Tax Invoice (/api/v1/orders/:id/bill)
  app.get("/orders/:id/bill", { preHandler: [requirePermission("orders:read")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const { id } = request.params as { id: string };
    const bill = await buildOnlineBillPayload(prisma, {
      organizationId,
      orderId: id,
      isCustomerCopy: false,
    });
    return { data: bill };
  });

  // Shopkeeper Generate Official VAT Tax Invoice for Online Order (/api/v1/orders/:id/generate-bill)
  app.post(
    "/orders/:id/generate-bill",
    { preHandler: [requirePermission("orders:manage")] },
    async (request) => {
      const { organizationId, branchId, userId, role } = request.orgScope!;
      const { id } = request.params as { id: string };
      const body = (request.body ?? {}) as {
        paymentMethod?: "CASH" | "QR_FONEPAY" | "WALLET_ESEWA" | "WALLET_KHALTI" | "CREDIT";
        paymentReference?: string;
      };

      const txResult = await prisma.$transaction(
        async (tx) => {
          const order = await tx.pickupOrder.findFirst({
            where: { id, organizationId },
            include: { items: true },
          });
          if (!order) {
            throw new AppError(404, "ORDER_NOT_FOUND", "Order not found.");
          }
          if (order.status === "CANCELLED") {
            throw new AppError(
              400,
              "ORDER_CANCELLED",
              "Cannot generate an official tax invoice for a cancelled order."
            );
          }

          if (order.invoiceId) {
            const existingInv = await tx.invoice.findFirst({
              where: { id: order.invoiceId, organizationId },
              select: { invoiceNumber: true },
            });
            return {
              alreadyGenerated: true,
              invoiceNumber: existingInv?.invoiceNumber ?? order.invoiceId,
              order,
            };
          }

          // Release/fulfill active reservations for this order before checkout deducts physical stock
          const activeReservations = await tx.stockReservation.findMany({
            where: { organizationId, orderId: order.id, status: "ACTIVE" },
          });
          for (const r of activeReservations) {
            const st = await tx.stock.findUnique({
              where: { branchId_productId: { branchId: r.branchId, productId: r.productId } },
            });
            if (st) {
              await tx.stock.update({
                where: { id: st.id },
                data: { reservedQtyMilli: Math.max(0, st.reservedQtyMilli - r.qtyMilli) },
              });
            }
            await tx.stockReservation.update({
              where: { id: r.id },
              data: { status: "FULFILLED" },
            });
          }

          const prods = await tx.product.findMany({
            where: { id: { in: order.items.map((it) => it.productId) }, organizationId },
          });
          const prodMap = new Map(prods.map((p) => [p.id, p]));
          const totals = calculateInvoiceTotals(
            order.items.map((it) => ({
              productId: it.productId,
              qtyMilli: it.qtyMilli,
              unitPricePaisa: Number(it.unitPricePaisa),
              taxMode: (prodMap.get(it.productId)?.taxMode as TaxMode | undefined) ?? "VAT_13_INCLUSIVE",
            })),
            0
          );

          const isPrepaidOnline = order.paymentStatus === "PAID_SANDBOX";
          const effectiveMethod = isPrepaidOnline
            ? detectPrepaidOnlineMethod(order.notes)
            : body.paymentMethod ?? "CASH";

          if (effectiveMethod === "CREDIT" && !order.customerId) {
            throw new AppError(
              400,
              "CUSTOMER_REQUIRED_FOR_KHATA",
              "Link a customer profile before billing an online order to Digital Khata credit."
            );
          }

          const isDigitalMethod = ["QR_FONEPAY", "WALLET_ESEWA", "WALLET_KHALTI"].includes(
            effectiveMethod
          );

          const checkout = await processPosCheckoutTransaction(tx, {
            organizationId,
            branchId: order.branchId,
            userId,
            role,
            allowNegativeOfflineStock: true,
            input: {
              clientOperationId: `ONLINE-BILL-${order.id}`,
              customerId: order.customerId,
              isWholesale: false,
              invoiceDiscountPaisa: 0,
              notes: `Online Order ${order.orderNumber} (${order.fulfillmentType})`,
              items: order.items.map((it) => ({
                productId: it.productId,
                qtyMilli: it.qtyMilli,
                unitPricePaisa: Number(it.unitPricePaisa),
                discountPaisa: 0,
                discountBps: 0,
              })),
              payments: [
                {
                  method: effectiveMethod,
                  amountPaisa: totals.grandTotalPaisa,
                  reference: body.paymentReference?.trim() || order.orderNumber,
                  ...(isDigitalMethod ? { verifiedSandbox: true } : {}),
                },
              ],
            },
          });

          const nextPaymentStatus = effectiveMethod === "CREDIT" ? "BILLED_KHATA" : "PAID";
          const nextOrderStatus = order.status === "PENDING" ? "CONFIRMED" : order.status;

          const updatedOrder = await tx.pickupOrder.update({
            where: { id: order.id },
            data: {
              invoiceId: checkout.invoice.id,
              paymentStatus: nextPaymentStatus,
              status: nextOrderStatus,
            },
            include: { items: true },
          });

          await writeAuditLog(tx, {
            organizationId,
            branchId,
            userId,
            action: "ONLINE_ORDER_BILL_GENERATED",
            entityType: "PickupOrder",
            entityId: order.id,
            details: {
              orderNumber: order.orderNumber,
              invoiceNumber: checkout.invoice.invoiceNumber,
              paymentMethod: effectiveMethod,
              grandTotalPaisa: totals.grandTotalPaisa,
            },
          });

          return {
            alreadyGenerated: false,
            invoiceNumber: checkout.invoice.invoiceNumber,
            order: updatedOrder,
          };
        },
        { maxWait: 15000, timeout: 30000 }
      );

      const bill = await buildOnlineBillPayload(prisma, {
        organizationId,
        orderId: id,
        isCustomerCopy: false,
      });

      return {
        data: {
          alreadyGenerated: txResult.alreadyGenerated,
          invoiceNumber: txResult.invoiceNumber,
          order: txResult.order,
          bill,
        },
      };
    }
  );

  app.post("/orders", { preHandler: [requirePermission("orders:manage")] }, async (request, reply) => {
    const { organizationId, branchId } = request.orgScope!;
    const body = request.body as {
      customerName: string;
      customerPhone: string;
      scheduledPickupAt?: string;
      notes?: string;
      items: Array<{ productId: string; qtyMilli: number }>;
    };

    if (!body.customerName?.trim() || !body.customerPhone?.trim() || !body.items?.length) {
      throw new AppError(400, "INVALID_ORDER", "Customer name, phone, and items required.");
    }

    const prods = await prisma.product.findMany({
      where: { id: { in: body.items.map((i) => i.productId) }, organizationId },
    });
    const prodMap = new Map(prods.map((p) => [p.id, p]));

    let total = 0n;
    const itemData = body.items.map((it) => {
      const p = prodMap.get(it.productId);
      if (!p) throw new AppError(400, "PRODUCT_NOT_FOUND", "Invalid product.");
      const line = (BigInt(it.qtyMilli) * p.sellingPricePaisa) / 1000n;
      total += line;
      return {
        productId: p.id,
        productName: p.name,
        qtyMilli: it.qtyMilli,
        unitPricePaisa: p.sellingPricePaisa,
        lineTotalPaisa: line,
      };
    });

    const otpCode = String(crypto.randomInt(100000, 999999));
    const order = await prisma.pickupOrder.create({
      data: {
        organizationId,
        branchId,
        orderNumber: `ORD-2083-${Date.now().toString().slice(-4)}`,
        customerName: body.customerName.trim(),
        customerPhone: body.customerPhone.trim(),
        scheduledPickupAt: body.scheduledPickupAt
          ? new Date(body.scheduledPickupAt)
          : new Date(Date.now() + 2 * 3600_000),
        pickupOtpCode: otpCode,
        totalAmountPaisa: total,
        notes: body.notes ?? null,
        items: { create: itemData },
      },
      include: { items: true },
    });

    return reply.code(201).send({ data: order });
  });

  app.post("/orders/:id/status", { preHandler: [requirePermission("orders:manage")] }, async (request) => {
    const { organizationId, branchId, userId, role } = request.orgScope!;
    const { id } = request.params as { id: string };
    const { toStatus, otpCode } = request.body as { toStatus: PickupOrderStatus; otpCode?: string };

    const updated = await prisma.$transaction(async (tx) => {
      const order = await tx.pickupOrder.findFirst({
        where: { id, organizationId },
        include: { items: true },
      });
      if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found.");

      const cur = order.status as PickupOrderStatus;
      const allowed = VALID_PICKUP_ORDER_TRANSITIONS[cur] ?? [];
      if (!allowed.includes(toStatus)) {
        throw new AppError(400, "INVALID_TRANSITION", `Cannot move order from ${cur} to ${toStatus}.`);
      }

      if (toStatus === "CANCELLED" && order.invoiceId) {
        throw new AppError(
          400,
          "ORDER_ALREADY_BILLED",
          "Official Tax Invoice has already been generated for this order. Issue a Sales Return / Credit Note from Sales (/sales) instead of cancelling."
        );
      }

      if (toStatus === "COLLECTED" || toStatus === "CANCELLED") {
        const activeReservations = await tx.stockReservation.findMany({
          where: { organizationId, orderId: order.id, status: "ACTIVE" },
        });
        for (const r of activeReservations) {
          const st = await tx.stock.findUnique({
            where: { branchId_productId: { branchId: r.branchId, productId: r.productId } },
          });
          if (st) {
            await tx.stock.update({
              where: { id: st.id },
              data: { reservedQtyMilli: Math.max(0, st.reservedQtyMilli - r.qtyMilli) },
            });
          }
          await tx.stockReservation.update({
            where: { id: r.id },
            data: { status: toStatus === "COLLECTED" ? "FULFILLED" : "RELEASED" },
          });
        }
      }

      let invoiceId = order.invoiceId;
      if (toStatus === "COLLECTED") {
        if (!otpCode || otpCode.trim() !== order.pickupOtpCode) {
          throw new AppError(400, "INVALID_PICKUP_OTP", "Customer pickup OTP code does not match.");
        }
        await tx.oTPVerification.create({
          data: {
            organizationId,
            purpose: "PICKUP_COLLECTION",
            targetPhone: order.customerPhone,
            targetEmail: order.customerEmail,
            otpHash: computeOtpHmac({
              purpose: "PICKUP_COLLECTION",
              target: order.customerPhone,
              code: order.pickupOtpCode,
              organizationId,
            }),
            isVerified: true,
            pickupOrderId: order.id,
            expiresAt: new Date(Date.now() + 60_000),
            verifiedAt: new Date(),
          },
        });

        // Automatically convert collected order into a POS invoice & deduct stock if not already billed!
        if (!invoiceId) {
          const prods = await tx.product.findMany({
            where: { id: { in: order.items.map((it) => it.productId) }, organizationId },
          });
          const prodMap = new Map(prods.map((p) => [p.id, p]));
          const totals = calculateInvoiceTotals(
            order.items.map((it) => ({
              productId: it.productId,
              qtyMilli: it.qtyMilli,
              unitPricePaisa: Number(it.unitPricePaisa),
              taxMode: (prodMap.get(it.productId)?.taxMode as TaxMode | undefined) ?? "VAT_13_INCLUSIVE",
            })),
            0
          );
          const isPrepaidOnline = order.paymentStatus === "PAID_SANDBOX";
          const prepaidMethod = detectPrepaidOnlineMethod(order.notes);
          const checkout = await processPosCheckoutTransaction(tx, {
            organizationId,
            branchId: order.branchId,
            userId,
            role,
            allowNegativeOfflineStock: true,
            input: {
              clientOperationId: `PICKUP-${order.id}`,
              customerId: order.customerId,
              isWholesale: false,
              invoiceDiscountPaisa: 0,
              notes: `Online Order ${order.orderNumber} (${order.fulfillmentType})`,
              items: order.items.map((it) => ({
                productId: it.productId,
                qtyMilli: it.qtyMilli,
                unitPricePaisa: Number(it.unitPricePaisa),
                discountPaisa: 0,
                discountBps: 0,
              })),
              payments: [
                isPrepaidOnline
                  ? {
                      method: prepaidMethod,
                      amountPaisa: totals.grandTotalPaisa,
                      reference: order.orderNumber,
                      verifiedSandbox: true,
                    }
                  : {
                      method: "CASH",
                      amountPaisa: totals.grandTotalPaisa,
                      reference: order.orderNumber,
                    },
              ],
            },
          });
          invoiceId = checkout.invoice.id;
        }
      }

      const nextPaymentStatus =
        order.paymentStatus === "BILLED_KHATA" ? "BILLED_KHATA" : "PAID";

      const next = await tx.pickupOrder.update({
        where: { id },
        data: {
          status: toStatus,
          ...(toStatus === "COLLECTED"
            ? { otpVerifiedAt: new Date(), paymentStatus: nextPaymentStatus, invoiceId }
            : {}),
        },
        include: { items: true },
      });

      await writeAuditLog(tx, {
        organizationId,
        branchId,
        userId,
        action: "PICKUP_ORDER_TRANSITIONED",
        entityType: "PickupOrder",
        entityId: id,
        details: { orderNumber: order.orderNumber, from: cur, to: toStatus },
      });

      return next;
    }, { maxWait: 15000, timeout: 30000 });

    if (
      updated.customerEmail &&
      (toStatus === "READY" || toStatus === "COLLECTED" || toStatus === "CANCELLED")
    ) {
      const org = await prisma.organization.findUnique({
        where: { id: organizationId },
        select: { name: true },
      });
      sendOrderStatusNotificationInBackground({
        to: updated.customerEmail,
        customerName: updated.customerName,
        storeName: org?.name ?? "VyaparOS Store",
        orderNumber: updated.orderNumber,
        toStatus,
        pickupOtpCode: updated.pickupOtpCode,
      });
    }

    return { data: updated };
  });

  // ==========================================================================
  // 3. LICENSE & DOCUMENT RENEWAL RADAR
  // ==========================================================================
  app.get("/licenses", { preHandler: [requirePermission("licenses:read")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const licenses = await prisma.license.findMany({
      where: { organizationId },
      include: { documents: true },
      orderBy: { expiryDate: "asc" },
    });

    const now = Date.now();
    const enriched = licenses.map((l) => {
      const daysLeft = Math.ceil((l.expiryDate.getTime() - now) / 86_400_000);
      const computedStatus = daysLeft < 0 ? "EXPIRED" : daysLeft <= 30 ? "EXPIRING_SOON" : "ACTIVE";
      return { ...l, daysRemaining: daysLeft, computedStatus };
    });

    return { data: enriched };
  });

  app.post("/licenses", { preHandler: [requirePermission("licenses:write")] }, async (request, reply) => {
    const { organizationId, userId } = request.orgScope!;
    const body = request.body as {
      title: string;
      licenseType: string;
      licenseNumber: string;
      issuingAuthority: string;
      issueDate: string;
      expiryDate: string;
      responsiblePerson?: string;
      renewalNotes?: string;
    };

    if (!body.title || !body.licenseNumber || !body.expiryDate) {
      throw new AppError(400, "INVALID_LICENSE", "Title, license number, and expiry date are required.");
    }

    const lic = await prisma.license.create({
      data: {
        organizationId,
        title: body.title.trim(),
        licenseType: body.licenseType || "BUSINESS_PERMIT",
        licenseNumber: body.licenseNumber.trim(),
        issuingAuthority: body.issuingAuthority.trim(),
        issueDate: new Date(body.issueDate || new Date()),
        expiryDate: new Date(body.expiryDate),
        responsiblePerson: body.responsiblePerson?.trim() || null,
        renewalNotes: body.renewalNotes?.trim() || null,
      },
    });

    await writeAuditLog(prisma, {
      organizationId,
      userId,
      action: "LICENSE_ADDED",
      entityType: "License",
      entityId: lic.id,
      details: { title: lic.title, expiryDate: lic.expiryDate },
    });

    return reply.code(201).send({ data: lic });
  });

  app.patch("/licenses/:id", { preHandler: [requirePermission("licenses:write")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const { id } = request.params as { id: string };
    const body = request.body as { expiryDate?: string; status?: string; renewalNotes?: string };
    const existing = await prisma.license.findFirst({ where: { id, organizationId } });
    if (!existing) throw new AppError(404, "NOT_FOUND", "License not found.");

    const updated = await prisma.license.update({
      where: { id },
      data: {
        ...(body.expiryDate ? { expiryDate: new Date(body.expiryDate), status: "ACTIVE" } : {}),
        ...(body.status ? { status: body.status } : {}),
        ...(body.renewalNotes !== undefined ? { renewalNotes: body.renewalNotes } : {}),
      },
    });
    return { data: updated };
  });

  // ==========================================================================
  // 4. REPORTING & ANALYTICS CENTER
  // ==========================================================================
  app.get("/reports/summary", { preHandler: [requirePermission("reports:read")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const { branchId } = request.query as { branchId?: string };

    const [invoices, stocks, purchases, users] = await Promise.all([
      prisma.invoice.findMany({
        where: {
          organizationId,
          ...(branchId ? { branchId } : {}),
          status: { not: "REVERSED" },
        },
        include: { items: { include: { product: { include: { category: true } } } }, branch: true },
        orderBy: { createdAt: "desc" },
      }),
      prisma.stock.findMany({
        where: { organizationId, ...(branchId ? { branchId } : {}) },
        include: { product: { include: { category: true, unit: true } }, branch: true },
      }),
      prisma.purchaseInvoice.findMany({
        where: { organizationId, ...(branchId ? { branchId } : {}) },
        include: { supplier: true },
        orderBy: { createdAt: "desc" },
      }),
      prisma.user.findMany({
        where: { memberships: { some: { organizationId } } },
        select: { id: true, fullName: true },
      }),
    ]);

    const userMap = new Map(users.map((u) => [u.id, u.fullName]));

    const cashierSales = new Map<string, { cashierName: string; invoiceCount: number; totalSalesPaisa: number }>();
    const customerSales = new Map<string, { customerName: string; invoiceCount: number; totalSalesPaisa: number }>();
    const productSales = new Map<string, { sku: string; productName: string; qtyMilli: number; revenuePaisa: number }>();

    for (const inv of invoices) {
      const cName = inv.createdById ? userMap.get(inv.createdById) ?? "Staff" : "Counter";
      const cs = cashierSales.get(cName) ?? { cashierName: cName, invoiceCount: 0, totalSalesPaisa: 0 };
      cs.invoiceCount += 1;
      cs.totalSalesPaisa += Number(inv.grandTotalPaisa);
      cashierSales.set(cName, cs);

      const cust = customerSales.get(inv.customerName) ?? {
        customerName: inv.customerName,
        invoiceCount: 0,
        totalSalesPaisa: 0,
      };
      cust.invoiceCount += 1;
      cust.totalSalesPaisa += Number(inv.grandTotalPaisa);
      customerSales.set(inv.customerName, cust);

      for (const it of inv.items) {
        const ps = productSales.get(it.sku) ?? {
          sku: it.sku,
          productName: it.productName,
          qtyMilli: 0,
          revenuePaisa: 0,
        };
        ps.qtyMilli += it.qtyMilli;
        ps.revenuePaisa += Number(it.lineTotalPaisa);
        productSales.set(it.sku, ps);
      }
    }

    const stockValuationRows = stocks.map((s) => ({
      sku: s.product.sku,
      productName: s.product.name,
      category: s.product.category.name,
      branchName: s.branch.name,
      unit: s.product.unit.symbol,
      qtyMilli: s.qtyMilli,
      avgCostPaisa: Number(s.avgCostPaisa),
      valuationPaisa: Number((BigInt(s.qtyMilli) * s.avgCostPaisa) / 1000n),
      isLowStock: s.qtyMilli <= s.product.minStockMilli,
    }));

    return {
      data: {
        cashierSales: Array.from(cashierSales.values()),
        customerSales: Array.from(customerSales.values()).sort((a, b) => b.totalSalesPaisa - a.totalSalesPaisa),
        productSales: Array.from(productSales.values()).sort((a, b) => b.revenuePaisa - a.revenuePaisa),
        stockValuationRows,
        supplierPurchases: purchases.map((p) => ({
          purchaseNumber: p.purchaseNumber,
          supplierName: p.supplier.name,
          grandTotalPaisa: Number(p.grandTotalPaisa),
          paidAmountPaisa: Number(p.paidAmountPaisa),
          dueAmountPaisa: Number(p.dueAmountPaisa),
          status: p.status,
          createdAt: p.createdAt,
        })),
      },
    };
  });

  // ==========================================================================
  // 5. NOTIFICATIONS
  // ==========================================================================
  app.get("/notifications", { preHandler: [requirePermission("dashboard:read")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const notifications = await prisma.notification.findMany({
      where: { organizationId },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    return { data: notifications };
  });

  app.patch("/notifications/:id/read", { preHandler: [requirePermission("dashboard:read")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const { id } = request.params as { id: string };
    await prisma.notification.updateMany({
      where: { id, organizationId },
      data: { isRead: true },
    });
    return { data: { ok: true } };
  });

  app.post("/notifications/read-all", { preHandler: [requirePermission("dashboard:read")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    await prisma.notification.updateMany({
      where: { organizationId, isRead: false },
      data: { isRead: true },
    });
    return { data: { ok: true } };
  });

  // ==========================================================================
  // 6. OFFLINE SYNCHRONIZATION ENGINE (/api/v1/sync)
  // ==========================================================================
  app.get("/sync/operations", { preHandler: [requirePermission("dashboard:read")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const ops = await prisma.syncOperation.findMany({
      where: { organizationId },
      orderBy: { processedAt: "desc" },
      take: 50,
    });
    return { data: ops };
  });

  app.post("/sync/push", { preHandler: [requirePermission("pos:operate")] }, async (request) => {
    const scope = request.orgScope!;
    const body = request.body as {
      operations: Array<{
        idempotencyKey: string;
        deviceId: string;
        branchId?: string;
        operationType: "POS_SALE";
        payload: unknown;
        clientCreatedAt: string;
      }>;
    };

    if (!Array.isArray(body.operations)) {
      throw new AppError(400, "INVALID_SYNC_BATCH", "operations array is required.");
    }

    const results: Array<{
      idempotencyKey: string;
      status: "APPLIED" | "DEDUPLICATED" | "CONFLICT" | "FAILED";
      invoiceNumber?: string;
      conflictReason?: string;
    }> = [];

    // Preload valid branches for this organization so client-supplied branchIds cannot cross tenants
    const validOrgBranches = await prisma.branch.findMany({
      where: { organizationId: scope.organizationId, isActive: true },
      select: { id: true },
    });
    const validBranchIds = new Set(validOrgBranches.map((b) => b.id));

    for (const op of body.operations) {
      const resolvedBranchId =
        op.branchId && validBranchIds.has(op.branchId) ? op.branchId : scope.branchId;

      // Check idempotency strictly within tenant scope
      const existingOp = await prisma.syncOperation.findUnique({
        where: {
          organizationId_idempotencyKey: {
            organizationId: scope.organizationId,
            idempotencyKey: op.idempotencyKey,
          },
        },
      });
      if (existingOp && existingOp.status === "APPLIED") {
        const parsedRes = existingOp.resultJson ? JSON.parse(existingOp.resultJson) : {};
        results.push({
          idempotencyKey: op.idempotencyKey,
          status: "DEDUPLICATED",
          invoiceNumber: parsedRes.invoiceNumber,
        });
        continue;
      }

      try {
        if (op.operationType === "POS_SALE") {
          const parsedSale = posCheckoutSchema.parse(op.payload);
          const txRes = await prisma.$transaction((tx) =>
            processPosCheckoutTransaction(tx, {
              organizationId: scope.organizationId,
              branchId: resolvedBranchId,
              userId: scope.userId,
              role: scope.role,
              allowNegativeOfflineStock: false, // Detect stock conflict if stock went negative while offline!
              input: { ...parsedSale, clientOperationId: op.idempotencyKey },
            })
          );

          await prisma.syncOperation.upsert({
            where: {
              organizationId_idempotencyKey: {
                organizationId: scope.organizationId,
                idempotencyKey: op.idempotencyKey,
              },
            },
            update: {
              status: "APPLIED",
              conflictReason: null,
              resultJson: JSON.stringify({
                invoiceId: txRes.invoice.id,
                invoiceNumber: txRes.invoice.invoiceNumber,
              }),
            },
            create: {
              organizationId: scope.organizationId,
              branchId: resolvedBranchId,
              deviceId: op.deviceId || "web-pos",
              idempotencyKey: op.idempotencyKey,
              operationType: op.operationType,
              payloadJson: JSON.stringify(op.payload),
              status: "APPLIED",
              resultJson: JSON.stringify({
                invoiceId: txRes.invoice.id,
                invoiceNumber: txRes.invoice.invoiceNumber,
              }),
              clientCreatedAt: new Date(op.clientCreatedAt || Date.now()),
            },
          });

          results.push({
            idempotencyKey: op.idempotencyKey,
            status: txRes.deduplicated ? "DEDUPLICATED" : "APPLIED",
            invoiceNumber: txRes.invoice.invoiceNumber,
          });
        }
      } catch (err) {
        const reason = err instanceof Error ? err.message : "Sync processing conflict";
        await prisma.syncOperation.upsert({
          where: {
            organizationId_idempotencyKey: {
              organizationId: scope.organizationId,
              idempotencyKey: op.idempotencyKey,
            },
          },
          update: {
            status: "CONFLICT",
            conflictReason: reason,
            retryCount: { increment: 1 },
          },
          create: {
            organizationId: scope.organizationId,
            branchId: resolvedBranchId,
            deviceId: op.deviceId || "web-pos",
            idempotencyKey: op.idempotencyKey,
            operationType: op.operationType,
            payloadJson: JSON.stringify(op.payload),
            status: "CONFLICT",
            conflictReason: reason,
            retryCount: 1,
            clientCreatedAt: new Date(op.clientCreatedAt || Date.now()),
          },
        });

        results.push({
          idempotencyKey: op.idempotencyKey,
          status: "CONFLICT",
          conflictReason: reason,
        });
      }
    }

    return { data: { results } };
  });

  // POST /api/v1/sync/operations/:id/resolve (Manual conflict resolution — force commit with audit or discard)
  app.post("/sync/operations/:id/resolve", { preHandler: [requirePermission("pos:operate")] }, async (request) => {
    const scope = request.orgScope!;
    const { id } = request.params as { id: string };
    const { action, note } = request.body as { action: "FORCE_ACCEPT_STOCK_VARIANCE" | "DISCARD"; note?: string };

    const op = await prisma.syncOperation.findFirst({ where: { id, organizationId: scope.organizationId } });
    if (!op) throw new AppError(404, "SYNC_OP_NOT_FOUND", "Sync operation not found.");

    if (action === "DISCARD") {
      const updated = await prisma.syncOperation.update({
        where: { id },
        data: { status: "FAILED", resolutionNote: note || "Manually discarded by authorized staff" },
      });
      return { data: updated };
    }

    const parsedSale = posCheckoutSchema.parse(JSON.parse(op.payloadJson));
    const txRes = await prisma.$transaction((tx) =>
      processPosCheckoutTransaction(tx, {
        organizationId: scope.organizationId,
        branchId: op.branchId,
        userId: scope.userId,
        role: scope.role,
        allowNegativeOfflineStock: true,
        input: { ...parsedSale, clientOperationId: op.idempotencyKey },
      })
    );

    const updated = await prisma.syncOperation.update({
      where: { id },
      data: {
        status: "APPLIED",
        resolutionNote: note || "Force-applied with stock reconciliation note",
        resultJson: JSON.stringify({ invoiceId: txRes.invoice.id, invoiceNumber: txRes.invoice.invoiceNumber }),
      },
    });

    return { data: updated };
  });

  // ==========================================================================
  // 7. PLATFORM SUPER ADMIN PORTAL (/api/v1/admin)
  // ==========================================================================
  app.get("/admin/overview", { preHandler: [requireSuperAdmin] }, async () => {
    const [orgsCount, usersCount, invoicesCount, activeSubs, recentAudits] = await Promise.all([
      prisma.organization.count(),
      prisma.user.count(),
      prisma.invoice.count(),
      prisma.subscription.findMany({ where: { status: "ACTIVE" } }),
      prisma.auditLog.findMany({
        include: {
          organization: { select: { name: true } },
          user: { select: { fullName: true, email: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 40,
      }),
    ]);

    const arrPaisa = activeSubs.reduce((acc, s) => acc + Number(s.amountPaidPaisa), 0);
    return {
      data: {
        metrics: {
          organizationsCount: orgsCount,
          usersCount,
          totalPlatformInvoices: invoicesCount,
          annualRecurringRevenuePaisa: arrPaisa,
          systemStatus: "HEALTHY",
          uptimeSeconds: Math.round(process.uptime()),
        },
        plans: Object.values(DEFAULT_SAAS_PLANS),
        recentAudits,
      },
    };
  });

  app.get("/admin/organizations", { preHandler: [requireSuperAdmin] }, async () => {
    const orgs = await prisma.organization.findMany({
      include: {
        subscriptions: { where: { status: "ACTIVE" }, take: 1, orderBy: { createdAt: "desc" } },
        _count: {
          select: { branches: true, memberships: true, products: true, invoices: true },
        },
      },
      orderBy: { createdAt: "desc" },
    });
    return { data: orgs };
  });

  app.patch("/admin/organizations/:id/status", { preHandler: [requireSuperAdmin] }, async (request) => {
    const { id } = request.params as { id: string };
    const { isSuspended } = request.body as { isSuspended: boolean };
    const updated = await prisma.organization.update({
      where: { id },
      data: { isSuspended: Boolean(isSuspended) },
    });

    await writeAuditLog(prisma, {
      organizationId: id,
      userId: request.authContext!.userId,
      action: isSuspended ? "TENANT_SUSPENDED" : "TENANT_REACTIVATED",
      entityType: "Organization",
      entityId: id,
    });

    return { data: updated };
  });

  app.patch("/admin/organizations/:id/plan", { preHandler: [requireSuperAdmin] }, async (request) => {
    const { id } = request.params as { id: string };
    const { tier } = request.body as { tier: SubscriptionTier };
    const plan = DEFAULT_SAAS_PLANS[tier];
    if (!plan) throw new AppError(400, "INVALID_PLAN", "Invalid tier.");

    await prisma.subscription.updateMany({
      where: { organizationId: id, status: "ACTIVE" },
      data: { status: "SUPERSEDED" },
    });

    const sub = await prisma.subscription.create({
      data: {
        organizationId: id,
        tier: plan.tier,
        status: "ACTIVE",
        billingCycle: "ANNUAL",
        maxUsers: plan.maxUsers,
        maxBranches: plan.maxBranches,
        maxProducts: plan.maxProducts,
        maxMonthlyInvoices: plan.maxMonthlyInvoices,
        storageMb: plan.storageMb,
        advancedReporting: plan.advancedReporting,
        apiAccess: plan.apiAccess,
        amountPaidPaisa: BigInt(plan.annualPricePaisa),
        endDate: new Date(Date.now() + 365 * 86_400_000),
      },
    });

    await writeAuditLog(prisma, {
      organizationId: id,
      userId: request.authContext!.userId,
      action: "SUPER_ADMIN_PLAN_OVERRIDE",
      entityType: "Subscription",
      entityId: sub.id,
      details: { tier },
    });

    return { data: sub };
  });
}
