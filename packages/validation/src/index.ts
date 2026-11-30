import { z } from "zod";
import { USER_ROLES } from "@vyaparos/types";

export const nepaliPhoneSchema = z
  .string()
  .trim()
  .regex(/^(\+?977[-\s]?)?(9[678]\d{8}|0\d{7,8})$/, "Enter a valid Nepali phone number (e.g. 9841234567)");

export const loginSchema = z.object({
  identifier: z.string().trim().min(3, "Email or phone number is required"),
  password: z.string().min(6, "Password must be at least 6 characters"),
  deviceName: z.string().optional(),
});

export const registerSendOtpSchema = z.object({
  email: z.string().trim().email("Valid email address is required"),
  phone: nepaliPhoneSchema,
  businessName: z.string().trim().min(2, "Business name is required"),
  businessNameNe: z.string().trim().optional(),
});

export const registerSchema = z.object({
  fullName: z.string().trim().min(2, "Full name is required"),
  email: z.string().trim().email("Valid email required"),
  phone: nepaliPhoneSchema,
  password: z.string().min(6, "Password must be at least 6 characters"),
  businessName: z.string().trim().min(2, "Business name is required"),
  businessNameNe: z.string().trim().optional(),
  businessType: z.string().default("KIRANA_RETAIL"),
  panNumber: z.string().trim().optional(),
  vatRegistered: z.boolean().default(true),
  city: z.string().trim().default("Bhadrapur"),
  province: z.string().trim().default("Koshi Province"),
  branchName: z.string().trim().default("Main Pasal Branch"),
  otpCode: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Enter the 6-digit verification code sent to your email")
    .optional(),
});

export const productInputSchema = z.object({
  name: z.string().trim().min(2, "Product name is required"),
  nameNe: z.string().trim().optional(),
  sku: z.string().trim().min(2, "SKU is required"),
  barcode: z.string().trim().optional(),
  categoryId: z.string().optional().default(""),
  brandName: z.string().trim().optional(),
  unitSymbol: z.string().trim().default("pcs"),
  purchasePricePaisa: z.number().int().nonnegative(),
  sellingPricePaisa: z.number().int().nonnegative(),
  wholesalePricePaisa: z.number().int().nonnegative().optional(),
  wholesaleMinQtyMilli: z.number().int().positive().default(5000),
  minStockMilli: z.number().int().nonnegative().default(5000),
  maxStockMilli: z.number().int().nonnegative().default(500000),
  weightGrams: z.number().int().positive().default(1000),
  taxMode: z.enum(["VAT_13_EXCLUSIVE", "VAT_13_INCLUSIVE", "VAT_EXEMPT"]).default("VAT_13_INCLUSIVE"),
  isFavorite: z.boolean().default(false),
  initialStockMilli: z.number().int().nonnegative().default(0),
  batchNumber: z.string().trim().optional(),
  expiryDate: z.string().optional(),
});

export const posPaymentLegSchema = z.object({
  method: z.enum([
    "CASH",
    "BANK_TRANSFER",
    "QR_FONEPAY",
    "WALLET_ESEWA",
    "WALLET_KHALTI",
    "CONNECT_IPS",
    "CHEQUE",
    "CREDIT",
  ]),
  amountPaisa: z.number().int().positive(),
  reference: z.string().trim().optional(),
  verifiedSandbox: z.boolean().optional(),
});

export const posCheckoutSchema = z.object({
  clientOperationId: z.string().optional(),
  branchId: z.string().optional(),
  customerId: z.string().nullable().optional(),
  isWholesale: z.boolean().default(false),
  invoiceDiscountPaisa: z.number().int().nonnegative().default(0),
  notes: z.string().optional(),
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        qtyMilli: z.number().int().positive(),
        unitPricePaisa: z.number().int().nonnegative(),
        discountPaisa: z.number().int().nonnegative().default(0),
        discountBps: z.number().int().nonnegative().default(0),
      })
    )
    .min(1, "At least one product is required"),
  payments: z.array(posPaymentLegSchema).min(1, "At least one payment leg is required"),
});

export const journalEntryInputSchema = z.object({
  date: z.string().optional(),
  reference: z.string().trim().optional(),
  narration: z.string().trim().min(3, "Narration is required"),
  lines: z
    .array(
      z.object({
        accountId: z.string().min(1),
        debitPaisa: z.number().int().nonnegative(),
        creditPaisa: z.number().int().nonnegative(),
        description: z.string().optional(),
      })
    )
    .min(2, "At least 2 journal lines are required"),
});

export const sackSplitCommitSchema = z.object({
  sourceProductId: z.string().min(1),
  targetProductId: z.string().min(1),
  originalQty: z.number().int().positive(),
  originalWeightPerUnitGrams: z.number().int().positive(),
  originalCostPerUnitPaisa: z.number().int().nonnegative(),
  targetPackageWeightGrams: z.number().int().positive(),
  expectedShrinkageBps: z.number().int().min(0).max(5000),
  packagingCostPerPackPaisa: z.number().int().nonnegative(),
  targetMarginBps: z.number().int().min(0).max(9000).default(1500),
  overrideSellingPricePaisa: z.number().int().nonnegative().optional(),
  updateTargetSellingPrice: z.boolean().default(true),
});

export const inviteMemberSchema = z.object({
  fullName: z.string().trim().min(2),
  email: z.string().trim().email(),
  phone: z.string().trim().min(7),
  password: z.string().min(6),
  role: z.enum(USER_ROLES),
  branchId: z.string().optional().nullable(),
});
