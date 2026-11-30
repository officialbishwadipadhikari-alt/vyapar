import type { FastifyInstance } from "fastify";
import { productInputSchema } from "@vyaparos/validation";
import { prisma } from "../database/prisma.js";
import { requirePermission } from "../middleware/auth.js";
import { AppError } from "../utils/errors.js";
import { writeAuditLog } from "../utils/audit.js";

export async function catalogRoutes(app: FastifyInstance) {
  // GET /api/v1/products/meta
  app.get("/products/meta", { preHandler: [requirePermission("inventory:read")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const [categories, brands, units] = await Promise.all([
      prisma.category.findMany({ where: { organizationId }, orderBy: { name: "asc" } }),
      prisma.brand.findMany({ where: { organizationId }, orderBy: { name: "asc" } }),
      prisma.unit.findMany({ where: { organizationId }, orderBy: { name: "asc" } }),
    ]);
    return { data: { categories, brands, units } };
  });

  // POST /api/v1/products/categories
  app.post("/products/categories", { preHandler: [requirePermission("inventory:write")] }, async (request, reply) => {
    const { organizationId } = request.orgScope!;
    const { name, nameNe, description } = request.body as { name: string; nameNe?: string; description?: string };
    if (!name?.trim()) throw new AppError(400, "NAME_REQUIRED", "Category name required.");

    const category = await prisma.category.upsert({
      where: { organizationId_name: { organizationId, name: name.trim() } },
      update: { nameNe: nameNe || null, description: description || null },
      create: { organizationId, name: name.trim(), nameNe: nameNe || null, description: description || null },
    });
    return reply.code(201).send({ data: category });
  });

  // GET /api/v1/products
  app.get("/products", { preHandler: [requirePermission("inventory:read")] }, async (request) => {
    const { organizationId, branchId } = request.orgScope!;
    const query = request.query as {
      search?: string;
      categoryId?: string;
      favoritesOnly?: string;
      lowStockOnly?: string;
    };

    const search = query.search?.trim();
    const products = await prisma.product.findMany({
      where: {
        organizationId,
        isActive: true,
        ...(query.categoryId ? { categoryId: query.categoryId } : {}),
        ...(query.favoritesOnly === "true" ? { isFavorite: true } : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: "insensitive" } },
                { nameNe: { contains: search, mode: "insensitive" } },
                { sku: { contains: search, mode: "insensitive" } },
                { barcode: { contains: search, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      include: {
        category: true,
        brand: true,
        unit: true,
        stocks: true,
        batches: { where: { qtyMilli: { gt: 0 } }, orderBy: { expiryDate: "asc" } },
      },
      orderBy: [{ isFavorite: "desc" }, { name: "asc" }],
    });

    const mapped = products.map((p) => {
      const branchStock = p.stocks.find((s) => s.branchId === branchId);
      const totalOrgQtyMilli = p.stocks.reduce((acc, s) => acc + s.qtyMilli, 0);
      const branchQtyMilli = branchStock?.qtyMilli ?? 0;
      return {
        ...p,
        branchQtyMilli,
        totalOrgQtyMilli,
        isLowStock: branchQtyMilli <= p.minStockMilli,
      };
    });

    return {
      data: query.lowStockOnly === "true" ? mapped.filter((p) => p.isLowStock) : mapped,
    };
  });

  // POST /api/v1/products
  app.post("/products", { preHandler: [requirePermission("inventory:write")] }, async (request, reply) => {
    const { organizationId, branchId, userId } = request.orgScope!;
    const body = productInputSchema.parse(request.body);
    const normalizedSku = body.sku.trim().toUpperCase();

    // Check SaaS product quota & SKU uniqueness
    const [sub, count, existingSku] = await Promise.all([
      prisma.subscription.findFirst({ where: { organizationId, status: "ACTIVE" } }),
      prisma.product.count({ where: { organizationId, isActive: true } }),
      prisma.product.findFirst({ where: { organizationId, sku: normalizedSku } }),
    ]);
    if (sub && count >= sub.maxProducts) {
      throw new AppError(403, "PLAN_LIMIT_REACHED", `Product limit (${sub.maxProducts}) reached for ${sub.tier} plan.`);
    }
    if (existingSku) {
      throw new AppError(
        409,
        "SKU_ALREADY_EXISTS",
        `A product with SKU "${normalizedSku}" already exists in your catalog.`
      );
    }

    const created = await prisma.$transaction(async (tx) => {
      let resolvedCategoryId = body.categoryId?.trim() || "";
      if (resolvedCategoryId) {
        const cat = await tx.category.findFirst({
          where: { id: resolvedCategoryId, organizationId },
          select: { id: true },
        });
        if (!cat) {
          throw new AppError(404, "CATEGORY_NOT_FOUND", "Selected product category does not belong to this organization.");
        }
      } else {
        const fallbackCat =
          (await tx.category.findFirst({
            where: { organizationId },
            orderBy: { name: "asc" },
            select: { id: true },
          })) ??
          (await tx.category.create({
            data: { organizationId, name: "General Merchandise", nameNe: "सामान्य सामान" },
            select: { id: true },
          }));
        resolvedCategoryId = fallbackCat.id;
      }

      let brandId: string | null = null;
      if (body.brandName?.trim()) {
        const brand = await tx.brand.upsert({
          where: { organizationId_name: { organizationId, name: body.brandName.trim() } },
          update: {},
          create: { organizationId, name: body.brandName.trim() },
        });
        brandId = brand.id;
      }

      const unit = await tx.unit.upsert({
        where: { organizationId_symbol: { organizationId, symbol: body.unitSymbol } },
        update: {},
        create: { organizationId, name: body.unitSymbol, symbol: body.unitSymbol },
      });

      const prod = await tx.product.create({
        data: {
          organizationId,
          categoryId: resolvedCategoryId,
          brandId,
          unitId: unit.id,
          name: body.name,
          nameNe: body.nameNe || null,
          sku: normalizedSku,
          barcode: body.barcode || null,
          purchasePricePaisa: BigInt(body.purchasePricePaisa),
          sellingPricePaisa: BigInt(body.sellingPricePaisa),
          wholesalePricePaisa: BigInt(body.wholesalePricePaisa ?? body.sellingPricePaisa),
          wholesaleMinQtyMilli: body.wholesaleMinQtyMilli,
          minStockMilli: body.minStockMilli,
          maxStockMilli: body.maxStockMilli,
          weightGrams: body.weightGrams,
          taxMode: body.taxMode,
          isFavorite: body.isFavorite,
        },
        include: { category: true, unit: true, brand: true },
      });

      if (body.barcode) {
        await tx.barcode.create({
          data: { organizationId, productId: prod.id, code: body.barcode, isPrimary: true },
        });
      }

      await tx.stock.create({
        data: {
          organizationId,
          branchId,
          productId: prod.id,
          qtyMilli: body.initialStockMilli,
          avgCostPaisa: BigInt(body.purchasePricePaisa),
        },
      });

      if (body.initialStockMilli > 0) {
        await tx.stockBatch.create({
          data: {
            organizationId,
            branchId,
            productId: prod.id,
            batchNumber: body.batchNumber || `OB-${prod.sku}`,
            expiryDate: body.expiryDate ? new Date(body.expiryDate) : null,
            qtyMilli: body.initialStockMilli,
            costPricePaisa: BigInt(body.purchasePricePaisa),
          },
        });

        await tx.stockMovement.create({
          data: {
            organizationId,
            branchId,
            productId: prod.id,
            movementType: "OPENING",
            qtyChangeMilli: body.initialStockMilli,
            balanceAfterMilli: body.initialStockMilli,
            unitCostPaisa: BigInt(body.purchasePricePaisa),
            sourceType: "PRODUCT_CREATE",
            sourceId: prod.id,
            notes: "Initial stock upon product creation",
            createdById: userId,
          },
        });

        // Post balanced Opening Inventory Journal (Debit 1200 Inventory / Credit 3000 Owner Capital)
        const openingValuePaisa = BigInt(
          Math.round((body.initialStockMilli * body.purchasePricePaisa) / 1000)
        );
        if (openingValuePaisa > 0n) {
          const [invAcct, capAcct] = await Promise.all([
            tx.account.findFirst({ where: { organizationId, code: "1200" }, select: { id: true } }),
            tx.account.findFirst({ where: { organizationId, code: "3000" }, select: { id: true } }),
          ]);
          if (invAcct && capAcct) {
            await tx.journalEntry.create({
              data: {
                organizationId,
                branchId,
                entryNumber: `JE-OB-${prod.id.slice(-8).toUpperCase()}`,
                sourceType: "OPENING",
                sourceId: prod.id,
                reference: prod.sku,
                narration: `Opening stock valuation for ${prod.name} (${prod.sku})`,
                totalDebitPaisa: openingValuePaisa,
                totalCreditPaisa: openingValuePaisa,
                createdById: userId,
                lines: {
                  create: [
                    {
                      accountId: invAcct.id,
                      debitPaisa: openingValuePaisa,
                      creditPaisa: 0n,
                      description: `Opening Merchandise Inventory — ${prod.name}`,
                    },
                    {
                      accountId: capAcct.id,
                      debitPaisa: 0n,
                      creditPaisa: openingValuePaisa,
                      description: `Owner Capital Opening Stock — ${prod.name}`,
                    },
                  ],
                },
              },
            });
          }
        }
      }

      await writeAuditLog(tx, {
        organizationId,
        branchId,
        userId,
        action: "PRODUCT_CREATED",
        entityType: "Product",
        entityId: prod.id,
        details: { sku: prod.sku, name: prod.name },
      });

      return prod;
    });

    return reply.code(201).send({ data: created });
  });

  // PUT /api/v1/products/:id
  app.put("/products/:id", { preHandler: [requirePermission("inventory:write")] }, async (request) => {
    const { organizationId, userId } = request.orgScope!;
    const { id } = request.params as { id: string };
    const body = request.body as Partial<{
      name: string;
      nameNe: string;
      barcode: string;
      categoryId: string;
      purchasePricePaisa: number;
      sellingPricePaisa: number;
      wholesalePricePaisa: number;
      minStockMilli: number;
      weightGrams: number;
      taxMode: string;
      isFavorite: boolean;
    }>;

    const existing = await prisma.product.findFirst({ where: { id, organizationId } });
    if (!existing) throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found.");

    if (body.categoryId) {
      const cat = await prisma.category.findFirst({
        where: { id: body.categoryId, organizationId },
        select: { id: true },
      });
      if (!cat) {
        throw new AppError(
          404,
          "CATEGORY_NOT_FOUND",
          "Selected product category does not belong to this organization."
        );
      }
    }

    const updated = await prisma.product.update({
      where: { id },
      data: {
        ...(body.name ? { name: body.name } : {}),
        ...(body.nameNe !== undefined ? { nameNe: body.nameNe } : {}),
        ...(body.barcode !== undefined ? { barcode: body.barcode } : {}),
        ...(body.categoryId ? { categoryId: body.categoryId } : {}),
        ...(body.purchasePricePaisa !== undefined ? { purchasePricePaisa: BigInt(body.purchasePricePaisa) } : {}),
        ...(body.sellingPricePaisa !== undefined ? { sellingPricePaisa: BigInt(body.sellingPricePaisa) } : {}),
        ...(body.wholesalePricePaisa !== undefined ? { wholesalePricePaisa: BigInt(body.wholesalePricePaisa) } : {}),
        ...(body.minStockMilli !== undefined ? { minStockMilli: body.minStockMilli } : {}),
        ...(body.weightGrams !== undefined ? { weightGrams: body.weightGrams } : {}),
        ...(body.taxMode ? { taxMode: body.taxMode } : {}),
        ...(body.isFavorite !== undefined ? { isFavorite: body.isFavorite } : {}),
      },
      include: { category: true, unit: true, brand: true },
    });

    await writeAuditLog(prisma, {
      organizationId,
      userId,
      action: "PRODUCT_UPDATED",
      entityType: "Product",
      entityId: id,
    });

    return { data: updated };
  });

  // PATCH /api/v1/products/:id/favorite
  app.patch("/products/:id/favorite", { preHandler: [requirePermission("inventory:read")] }, async (request) => {
    const { organizationId } = request.orgScope!;
    const { id } = request.params as { id: string };
    const prod = await prisma.product.findFirst({ where: { id, organizationId } });
    if (!prod) throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found.");
    const updated = await prisma.product.update({
      where: { id },
      data: { isFavorite: !prod.isFavorite },
    });
    return { data: updated };
  });

  // DELETE /api/v1/products/:id (Soft archive to preserve historical invoice integrity)
  app.delete("/products/:id", { preHandler: [requirePermission("inventory:write")] }, async (request) => {
    const { organizationId, userId } = request.orgScope!;
    const { id } = request.params as { id: string };
    const prod = await prisma.product.findFirst({ where: { id, organizationId } });
    if (!prod) throw new AppError(404, "PRODUCT_NOT_FOUND", "Product not found.");

    await prisma.product.update({ where: { id }, data: { isActive: false } });
    await writeAuditLog(prisma, {
      organizationId,
      userId,
      action: "PRODUCT_ARCHIVED",
      entityType: "Product",
      entityId: id,
    });
    return { data: { archived: true } };
  });

  // GET /api/v1/inventory/movements
  app.get("/inventory/movements", { preHandler: [requirePermission("inventory:read")] }, async (request) => {
    const { organizationId, branchId } = request.orgScope!;
    const query = request.query as { productId?: string; allBranches?: string };
    const movements = await prisma.stockMovement.findMany({
      where: {
        organizationId,
        ...(query.allBranches === "true" ? {} : { branchId }),
        ...(query.productId ? { productId: query.productId } : {}),
      },
      include: { product: { select: { name: true, sku: true, unit: { select: { symbol: true } } } } },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    return { data: movements };
  });

  // POST /api/v1/inventory/adjust (Inward, Count Correction, Damaged, Expired)
  app.post("/inventory/adjust", { preHandler: [requirePermission("inventory:adjust")] }, async (request) => {
    const { organizationId, branchId, userId } = request.orgScope!;
    const body = request.body as {
      productId: string;
      qtyChangeMilli: number; // positive = add stock, negative = remove/damage/expiry
      reason: "STOCK_INWARD" | "COUNT_CORRECTION" | "DAMAGED" | "EXPIRED";
      notes?: string;
      batchNumber?: string;
      expiryDate?: string;
    };

    if (!body.productId || !body.qtyChangeMilli) {
      throw new AppError(400, "INVALID_ADJUSTMENT", "Product and non-zero quantity change are required.");
    }

    const result = await prisma.$transaction(async (tx) => {
      const prod = await tx.product.findFirstOrThrow({ where: { id: body.productId, organizationId } });
      const current = await tx.stock.findUnique({
        where: { branchId_productId: { branchId, productId: prod.id } },
      });
      const prevQty = current?.qtyMilli ?? 0;
      const nextQty = prevQty + body.qtyChangeMilli;
      if (nextQty < 0) {
        throw new AppError(400, "INSUFFICIENT_STOCK", `Cannot reduce stock below zero (current: ${prevQty / 1000}).`);
      }

      const stock = await tx.stock.upsert({
        where: { branchId_productId: { branchId, productId: prod.id } },
        update: { qtyMilli: nextQty },
        create: {
          organizationId,
          branchId,
          productId: prod.id,
          qtyMilli: nextQty,
          avgCostPaisa: prod.purchasePricePaisa,
        },
      });

      if (body.qtyChangeMilli > 0 && body.batchNumber) {
        await tx.stockBatch.create({
          data: {
            organizationId,
            branchId,
            productId: prod.id,
            batchNumber: body.batchNumber,
            expiryDate: body.expiryDate ? new Date(body.expiryDate) : null,
            qtyMilli: body.qtyChangeMilli,
            costPricePaisa: prod.purchasePricePaisa,
          },
        });
      }

      const absValuePaisa = (BigInt(Math.abs(body.qtyChangeMilli)) * prod.purchasePricePaisa) / 1000n;

      await tx.stockAdjustment.create({
        data: {
          organizationId,
          branchId,
          productId: prod.id,
          reason: body.reason,
          qtyChangeMilli: body.qtyChangeMilli,
          lossValuePaisa: body.qtyChangeMilli < 0 ? absValuePaisa : 0n,
          notes: body.notes ?? null,
          createdById: userId,
        },
      });

      await tx.stockMovement.create({
        data: {
          organizationId,
          branchId,
          productId: prod.id,
          movementType: body.reason === "DAMAGED" ? "DAMAGE" : body.reason === "EXPIRED" ? "EXPIRY" : "ADJUSTMENT",
          qtyChangeMilli: body.qtyChangeMilli,
          balanceAfterMilli: nextQty,
          unitCostPaisa: prod.purchasePricePaisa,
          sourceType: "STOCK_ADJUSTMENT",
          notes: body.notes ?? body.reason,
          createdById: userId,
        },
      });

      // Post accounting entry for damaged or expired stock write-off
      if ((body.reason === "DAMAGED" || body.reason === "EXPIRED") && absValuePaisa > 0n) {
        const [invAcc, opexAcc, settings] = await Promise.all([
          tx.account.findFirst({ where: { organizationId, code: "1200" } }),
          tx.account.findFirst({ where: { organizationId, code: "5600" } }),
          tx.businessSetting.findUnique({ where: { organizationId } }),
        ]);
        if (invAcc && opexAcc && settings) {
          const seq = settings.nextJournalSeq;
          await tx.businessSetting.update({
            where: { organizationId },
            data: { nextJournalSeq: seq + 1 },
          });
          await tx.journalEntry.create({
            data: {
              organizationId,
              branchId,
              entryNumber: `JV-2083-${seq}`,
              sourceType: "ADJUSTMENT",
              narration: `${body.reason} inventory write-off: ${prod.name}`,
              totalDebitPaisa: absValuePaisa,
              totalCreditPaisa: absValuePaisa,
              createdById: userId,
              lines: {
                create: [
                  { accountId: opexAcc.id, debitPaisa: absValuePaisa, creditPaisa: 0n, description: `${body.reason} loss` },
                  { accountId: invAcc.id, debitPaisa: 0n, creditPaisa: absValuePaisa, description: "Inventory reduction" },
                ],
              },
            },
          });
        }
      }

      return stock;
    });

    return { data: result };
  });

  // POST /api/v1/inventory/transfer (Inter-branch stock transfer)
  app.post("/inventory/transfer", { preHandler: [requirePermission("inventory:adjust")] }, async (request) => {
    const { organizationId, userId } = request.orgScope!;
    const body = request.body as {
      fromBranchId: string;
      toBranchId: string;
      productId: string;
      qtyMilli: number;
      notes?: string;
    };

    if (!body.fromBranchId || !body.toBranchId || body.fromBranchId === body.toBranchId || body.qtyMilli <= 0) {
      throw new AppError(400, "INVALID_TRANSFER", "Distinct source/destination branches and positive quantity required.");
    }

    const transfer = await prisma.$transaction(async (tx) => {
      const prod = await tx.product.findFirstOrThrow({ where: { id: body.productId, organizationId } });
      const srcStock = await tx.stock.findUnique({
        where: { branchId_productId: { branchId: body.fromBranchId, productId: prod.id } },
      });
      if (!srcStock || srcStock.qtyMilli < body.qtyMilli) {
        throw new AppError(400, "INSUFFICIENT_SOURCE_STOCK", "Insufficient stock in source branch for transfer.");
      }

      const nextSrcQty = srcStock.qtyMilli - body.qtyMilli;
      await tx.stock.update({
        where: { id: srcStock.id },
        data: { qtyMilli: nextSrcQty },
      });

      const dstStock = await tx.stock.findUnique({
        where: { branchId_productId: { branchId: body.toBranchId, productId: prod.id } },
      });
      const nextDstQty = (dstStock?.qtyMilli ?? 0) + body.qtyMilli;
      await tx.stock.upsert({
        where: { branchId_productId: { branchId: body.toBranchId, productId: prod.id } },
        update: { qtyMilli: nextDstQty },
        create: {
          organizationId,
          branchId: body.toBranchId,
          productId: prod.id,
          qtyMilli: nextDstQty,
          avgCostPaisa: srcStock.avgCostPaisa,
        },
      });

      const ref = `TRF-${Date.now().toString(36).toUpperCase()}`;
      const trf = await tx.stockTransfer.create({
        data: {
          organizationId,
          fromBranchId: body.fromBranchId,
          toBranchId: body.toBranchId,
          productId: prod.id,
          qtyMilli: body.qtyMilli,
          reference: ref,
          notes: body.notes ?? null,
          createdById: userId,
        },
      });

      await tx.stockMovement.createMany({
        data: [
          {
            organizationId,
            branchId: body.fromBranchId,
            productId: prod.id,
            movementType: "TRANSFER_OUT",
            qtyChangeMilli: -body.qtyMilli,
            balanceAfterMilli: nextSrcQty,
            unitCostPaisa: srcStock.avgCostPaisa,
            sourceType: "STOCK_TRANSFER",
            sourceId: trf.id,
            reference: ref,
            createdById: userId,
          },
          {
            organizationId,
            branchId: body.toBranchId,
            productId: prod.id,
            movementType: "TRANSFER_IN",
            qtyChangeMilli: body.qtyMilli,
            balanceAfterMilli: nextDstQty,
            unitCostPaisa: srcStock.avgCostPaisa,
            sourceType: "STOCK_TRANSFER",
            sourceId: trf.id,
            reference: ref,
            createdById: userId,
          },
        ],
      });

      return trf;
    });

    return { data: transfer };
  });

  // ==========================================================================
  // STARTER KIRANA PACK & BULK CSV CATALOG IMPORT
  // ==========================================================================
  app.post(
    "/products/starter-pack",
    { preHandler: [requirePermission("inventory:write")] },
    async (request, reply) => {
      const { organizationId, branchId, userId } = request.orgScope!;

      const starterItems = [
        {
          name: "Jeera Masino Rice 25kg Sack",
          nameNe: "जिरा मसिनो चामल २५ केजी बोरा",
          sku: "STR-RICE-25KG",
          barcode: "8908001100018",
          categoryName: "Rice, Grains & Pulses",
          unitSymbol: "sack",
          purchasePricePaisa: 215000,
          sellingPricePaisa: 245000,
          wholesalePricePaisa: 230000,
          weightGrams: 25000,
          taxMode: "VAT_EXEMPT",
          isFavorite: true,
          initialStockMilli: 12000,
        },
        {
          name: "Jeera Masino Rice 1kg Pouch",
          nameNe: "जिरा मसिनो चामल १ केजी",
          sku: "STR-RICE-1KG",
          barcode: "8908001100025",
          categoryName: "Rice, Grains & Pulses",
          unitSymbol: "kg",
          purchasePricePaisa: 9000,
          sellingPricePaisa: 11000,
          wholesalePricePaisa: 10000,
          weightGrams: 1000,
          taxMode: "VAT_EXEMPT",
          isFavorite: true,
          initialStockMilli: 50000,
        },
        {
          name: "Red Musuro Dal 1kg",
          nameNe: "मुसुरो दाल १ केजी",
          sku: "STR-DAL-1KG",
          barcode: "8908001100032",
          categoryName: "Rice, Grains & Pulses",
          unitSymbol: "kg",
          purchasePricePaisa: 14500,
          sellingPricePaisa: 17500,
          wholesalePricePaisa: 16200,
          weightGrams: 1000,
          taxMode: "VAT_EXEMPT",
          isFavorite: true,
          initialStockMilli: 40000,
        },
        {
          name: "Sunflower Cooking Oil 1L Pouch",
          nameNe: "सनफ्लावर खाने तेल १ लिटर",
          sku: "STR-OIL-1L",
          barcode: "8908001100049",
          categoryName: "Cooking Oil & Spices",
          unitSymbol: "ltr",
          purchasePricePaisa: 20500,
          sellingPricePaisa: 23500,
          wholesalePricePaisa: 22000,
          weightGrams: 920,
          taxMode: "VAT_13_INCLUSIVE",
          isFavorite: true,
          initialStockMilli: 60000,
        },
        {
          name: "Wai Wai Chicken Noodles (Pack of 1)",
          nameNe: "वाइवाइ चाउचाउ",
          sku: "STR-WAIWAI-1P",
          barcode: "8908001100056",
          categoryName: "Snacks & Instant Foods",
          unitSymbol: "pkt",
          purchasePricePaisa: 1750,
          sellingPricePaisa: 2000,
          wholesalePricePaisa: 1850,
          weightGrams: 75,
          taxMode: "VAT_13_INCLUSIVE",
          isFavorite: true,
          initialStockMilli: 240000,
        },
        {
          name: "Wai Wai Chicken Noodles (30-Pack Carton)",
          nameNe: "वाइवाइ चाउचाउ कार्टुन (३० प्याकेट)",
          sku: "STR-WAIWAI-CTN",
          barcode: "8908001100063",
          categoryName: "Snacks & Instant Foods",
          unitSymbol: "ctn",
          purchasePricePaisa: 51000,
          sellingPricePaisa: 57000,
          wholesalePricePaisa: 54500,
          weightGrams: 2250,
          taxMode: "VAT_13_INCLUSIVE",
          isFavorite: false,
          initialStockMilli: 20000,
        },
        {
          name: "Ilam Orthodox Leaf Tea 250g",
          nameNe: "इलाम अर्थोडक्स चिया २५० ग्राम",
          sku: "STR-TEA-250G",
          barcode: "8908001100070",
          categoryName: "Tea, Dairy & Beverages",
          unitSymbol: "pkt",
          purchasePricePaisa: 18000,
          sellingPricePaisa: 23000,
          wholesalePricePaisa: 20500,
          weightGrams: 250,
          taxMode: "VAT_13_INCLUSIVE",
          isFavorite: true,
          initialStockMilli: 35000,
        },
        {
          name: "DDC Pure Cow Ghee 500ml Jar",
          nameNe: "डिडिसी शुद्ध घिउ ५०० मिलि",
          sku: "STR-GHEE-500M",
          barcode: "8908001100087",
          categoryName: "Tea, Dairy & Beverages",
          unitSymbol: "jar",
          purchasePricePaisa: 56000,
          sellingPricePaisa: 65000,
          wholesalePricePaisa: 61500,
          weightGrams: 500,
          taxMode: "VAT_EXEMPT",
          isFavorite: false,
          initialStockMilli: 18000,
        },
        {
          name: "Aayo Iodized Salt 1kg",
          nameNe: "आयो नुन १ केजी",
          sku: "STR-SALT-1KG",
          barcode: "8908001100094",
          categoryName: "Cooking Oil & Spices",
          unitSymbol: "pkt",
          purchasePricePaisa: 2200,
          sellingPricePaisa: 2600,
          wholesalePricePaisa: 2400,
          weightGrams: 1000,
          taxMode: "VAT_EXEMPT",
          isFavorite: false,
          initialStockMilli: 100000,
        },
        {
          name: "Digestive Biscuits Family Pack",
          nameNe: "डाइजेस्टिभ बिस्कुट फ्यामिली प्याक",
          sku: "STR-BISC-FAM",
          barcode: "8908001100100",
          categoryName: "Snacks & Instant Foods",
          unitSymbol: "pkt",
          purchasePricePaisa: 8500,
          sellingPricePaisa: 10000,
          wholesalePricePaisa: 9200,
          weightGrams: 400,
          taxMode: "VAT_13_INCLUSIVE",
          isFavorite: false,
          initialStockMilli: 45000,
        },
      ];

      const result = await prisma.$transaction(
        async (tx) => {
          const [existingProds, existingCats, existingUnits] = await Promise.all([
            tx.product.findMany({ where: { organizationId }, select: { sku: true } }),
            tx.category.findMany({ where: { organizationId }, select: { id: true, name: true } }),
            tx.unit.findMany({ where: { organizationId }, select: { id: true, symbol: true } }),
          ]);

          const existingSkus = new Set(existingProds.map((p) => p.sku.toUpperCase()));
          const catMap = new Map(existingCats.map((c) => [c.name, c.id]));
          const unitMap = new Map(existingUnits.map((u) => [u.symbol, u.id]));

          const missingCats = [...new Set(starterItems.map((i) => i.categoryName))].filter(
            (n) => !catMap.has(n)
          );
          if (missingCats.length > 0) {
            await tx.category.createMany({
              data: missingCats.map((name) => ({ organizationId, name })),
              skipDuplicates: true,
            });
            const allCats = await tx.category.findMany({
              where: { organizationId },
              select: { id: true, name: true },
            });
            for (const c of allCats) catMap.set(c.name, c.id);
          }

          const missingUnits = [...new Set(starterItems.map((i) => i.unitSymbol))].filter(
            (s) => !unitMap.has(s)
          );
          if (missingUnits.length > 0) {
            await tx.unit.createMany({
              data: missingUnits.map((symbol) => ({ organizationId, name: symbol, symbol })),
              skipDuplicates: true,
            });
            const allUnits = await tx.unit.findMany({
              where: { organizationId },
              select: { id: true, symbol: true },
            });
            for (const u of allUnits) unitMap.set(u.symbol, u.id);
          }

          const toInsert = starterItems.filter((i) => !existingSkus.has(i.sku));
          if (toInsert.length > 0) {
            await tx.product.createMany({
              data: toInsert.map((item) => ({
                organizationId,
                categoryId: catMap.get(item.categoryName)!,
                unitId: unitMap.get(item.unitSymbol)!,
                name: item.name,
                nameNe: item.nameNe,
                sku: item.sku,
                barcode: item.barcode,
                purchasePricePaisa: BigInt(item.purchasePricePaisa),
                sellingPricePaisa: BigInt(item.sellingPricePaisa),
                wholesalePricePaisa: BigInt(item.wholesalePricePaisa),
                wholesaleMinQtyMilli: 5000,
                minStockMilli: 5000,
                maxStockMilli: 500000,
                weightGrams: item.weightGrams,
                taxMode: item.taxMode,
                isFavorite: item.isFavorite,
              })),
            });

            const createdProds = await tx.product.findMany({
              where: { organizationId, sku: { in: toInsert.map((i) => i.sku) } },
              select: { id: true, sku: true },
            });
            const skuToId = new Map(createdProds.map((p) => [p.sku.toUpperCase(), p.id]));

            await Promise.all([
              tx.barcode.createMany({
                data: toInsert.map((item) => ({
                  organizationId,
                  productId: skuToId.get(item.sku)!,
                  code: item.barcode,
                  isPrimary: true,
                })),
                skipDuplicates: true,
              }),
              tx.stock.createMany({
                data: toInsert.map((item) => ({
                  organizationId,
                  branchId,
                  productId: skuToId.get(item.sku)!,
                  qtyMilli: item.initialStockMilli,
                  avgCostPaisa: BigInt(item.purchasePricePaisa),
                })),
                skipDuplicates: true,
              }),
              tx.stockMovement.createMany({
                data: toInsert.map((item) => ({
                  organizationId,
                  branchId,
                  productId: skuToId.get(item.sku)!,
                  movementType: "OPENING",
                  qtyChangeMilli: item.initialStockMilli,
                  balanceAfterMilli: item.initialStockMilli,
                  unitCostPaisa: BigInt(item.purchasePricePaisa),
                  sourceType: "STARTER_PACK",
                  sourceId: skuToId.get(item.sku)!,
                  notes: "Nepal Kirana Starter Pack initial stock",
                  createdById: userId,
                })),
              }),
            ]);
          }

          const insertedCount = toInsert.length;
          const totalOpeningValuePaisa = toInsert.reduce(
            (acc, item) => acc + BigInt(Math.round((item.initialStockMilli * item.purchasePricePaisa) / 1000)),
            0n
          );

        if (totalOpeningValuePaisa > 0n) {
          const [invAcct, capAcct] = await Promise.all([
            tx.account.findFirst({ where: { organizationId, code: "1200" }, select: { id: true } }),
            tx.account.findFirst({ where: { organizationId, code: "3000" }, select: { id: true } }),
          ]);
          if (invAcct && capAcct) {
            await tx.journalEntry.create({
              data: {
                organizationId,
                branchId,
                entryNumber: `JE-STR-${Date.now().toString().slice(-6)}`,
                sourceType: "OPENING",
                reference: "STARTER-PACK",
                narration: `Opening stock valuation for ${insertedCount} Nepal Kirana Starter Pack products`,
                totalDebitPaisa: totalOpeningValuePaisa,
                totalCreditPaisa: totalOpeningValuePaisa,
                createdById: userId,
                lines: {
                  create: [
                    {
                      accountId: invAcct.id,
                      debitPaisa: totalOpeningValuePaisa,
                      creditPaisa: 0n,
                      description: "Opening Merchandise Inventory — Starter Kirana Pack",
                    },
                    {
                      accountId: capAcct.id,
                      debitPaisa: 0n,
                      creditPaisa: totalOpeningValuePaisa,
                      description: "Owner Capital Opening Stock — Starter Kirana Pack",
                    },
                  ],
                },
              },
            });
          }
        }

        await writeAuditLog(tx, {
          organizationId,
          branchId,
          userId,
          action: "STARTER_PACK_LOADED",
          entityType: "Organization",
          entityId: organizationId,
          details: { insertedCount, totalOpeningValuePaisa: Number(totalOpeningValuePaisa) },
        });

        return { insertedCount, skippedCount: starterItems.length - insertedCount };
      }, { maxWait: 15000, timeout: 30000 });

      return reply.code(201).send({ data: result });
    }
  );

  app.post(
    "/products/bulk-import",
    { preHandler: [requirePermission("inventory:write")] },
    async (request, reply) => {
      const { organizationId, branchId, userId } = request.orgScope!;
      const { items } = (request.body ?? {}) as {
        items?: Array<{
          name: string;
          nameNe?: string;
          sku: string;
          barcode?: string;
          categoryName?: string;
          unitSymbol?: string;
          purchasePricePaisa: number;
          sellingPricePaisa: number;
          wholesalePricePaisa?: number;
          taxMode?: "VAT_13_INCLUSIVE" | "VAT_13_EXCLUSIVE" | "VAT_EXEMPT";
          initialStockMilli?: number;
        }>;
      };

      if (!Array.isArray(items) || items.length === 0 || items.length > 200) {
        throw new AppError(400, "INVALID_IMPORT_BATCH", "Provide between 1 and 200 product rows to import.");
      }

      const [sub, currentCount] = await Promise.all([
        prisma.subscription.findFirst({ where: { organizationId, status: "ACTIVE" } }),
        prisma.product.count({ where: { organizationId, isActive: true } }),
      ]);
      if (sub && currentCount + items.length > sub.maxProducts) {
        throw new AppError(
          403,
          "PLAN_LIMIT_REACHED",
          `Bulk import exceeds your ${sub.tier} plan limit (${sub.maxProducts} max products).`
        );
      }

      const result = await prisma.$transaction(async (tx) => {
        const existingSkus = new Set(
          (await tx.product.findMany({ where: { organizationId }, select: { sku: true } })).map((p) =>
            p.sku.toUpperCase()
          )
        );

        let importedCount = 0;
        let skippedCount = 0;
        let totalOpeningValuePaisa = 0n;

        for (const row of items) {
          const cleanName = (row.name || "").trim();
          const cleanSku = (row.sku || "").trim().toUpperCase();
          if (cleanName.length < 2 || cleanSku.length < 2 || existingSkus.has(cleanSku)) {
            skippedCount += 1;
            continue;
          }
          existingSkus.add(cleanSku);

          const catName = (row.categoryName || "General Merchandise").trim();
          const cat =
            (await tx.category.findFirst({ where: { organizationId, name: catName } })) ??
            (await tx.category.create({ data: { organizationId, name: catName } }));

          const sym = (row.unitSymbol || "pcs").trim();
          const unit = await tx.unit.upsert({
            where: { organizationId_symbol: { organizationId, symbol: sym } },
            update: {},
            create: { organizationId, name: sym, symbol: sym },
          });

          const pp = Math.max(0, Math.round(Number(row.purchasePricePaisa) || 0));
          const sp = Math.max(0, Math.round(Number(row.sellingPricePaisa) || 0));
          const wp = Math.max(0, Math.round(Number(row.wholesalePricePaisa ?? sp) || sp));
          const initMilli = Math.max(0, Math.round(Number(row.initialStockMilli) || 0));

          const prod = await tx.product.create({
            data: {
              organizationId,
              categoryId: cat.id,
              unitId: unit.id,
              name: cleanName,
              nameNe: row.nameNe?.trim() || null,
              sku: cleanSku,
              barcode: row.barcode?.trim() || null,
              purchasePricePaisa: BigInt(pp),
              sellingPricePaisa: BigInt(sp),
              wholesalePricePaisa: BigInt(wp),
              taxMode: row.taxMode || "VAT_13_INCLUSIVE",
            },
          });

          await tx.stock.create({
            data: {
              organizationId,
              branchId,
              productId: prod.id,
              qtyMilli: initMilli,
              avgCostPaisa: BigInt(pp),
            },
          });

          if (initMilli > 0) {
            await tx.stockMovement.create({
              data: {
                organizationId,
                branchId,
                productId: prod.id,
                movementType: "OPENING",
                qtyChangeMilli: initMilli,
                balanceAfterMilli: initMilli,
                unitCostPaisa: BigInt(pp),
                sourceType: "CSV_IMPORT",
                sourceId: prod.id,
                notes: "Bulk CSV catalog import",
                createdById: userId,
              },
            });
            totalOpeningValuePaisa += BigInt(Math.round((initMilli * pp) / 1000));
          }

          importedCount += 1;
        }

        if (totalOpeningValuePaisa > 0n) {
          const [invAcct, capAcct] = await Promise.all([
            tx.account.findFirst({ where: { organizationId, code: "1200" }, select: { id: true } }),
            tx.account.findFirst({ where: { organizationId, code: "3000" }, select: { id: true } }),
          ]);
          if (invAcct && capAcct) {
            await tx.journalEntry.create({
              data: {
                organizationId,
                branchId,
                entryNumber: `JE-IMP-${Date.now().toString().slice(-6)}`,
                sourceType: "OPENING",
                reference: "CSV-IMPORT",
                narration: `Opening stock valuation for ${importedCount} CSV-imported products`,
                totalDebitPaisa: totalOpeningValuePaisa,
                totalCreditPaisa: totalOpeningValuePaisa,
                createdById: userId,
                lines: {
                  create: [
                    {
                      accountId: invAcct.id,
                      debitPaisa: totalOpeningValuePaisa,
                      creditPaisa: 0n,
                      description: "Opening Merchandise Inventory — Bulk CSV Import",
                    },
                    {
                      accountId: capAcct.id,
                      debitPaisa: 0n,
                      creditPaisa: totalOpeningValuePaisa,
                      description: "Owner Capital Opening Stock — Bulk CSV Import",
                    },
                  ],
                },
              },
            });
          }
        }

        await writeAuditLog(tx, {
          organizationId,
          branchId,
          userId,
          action: "CATALOG_BULK_IMPORTED",
          entityType: "Organization",
          entityId: organizationId,
          details: { importedCount, skippedCount },
        });

        return { importedCount, skippedCount };
      }, { maxWait: 15000, timeout: 30000 });

      return reply.code(201).send({ data: result });
    }
  );
}
