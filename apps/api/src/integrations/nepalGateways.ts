import crypto from "node:crypto";
import { formatBsDate } from "@vyaparos/bs-calendar";
import { buildEmvCoNepalQrString, paisaToDecimalString } from "@vyaparos/shared";
import { prisma } from "../database/prisma.js";
import { AppError } from "../utils/errors.js";

/**
 * Nepal Digital Payment & Tax Export Adapter Layer
 * - Strictly separates SANDBOX simulation from verified LIVE merchant credentials.
 * - NEVER marks a QR/wallet payment as paid merely because a QR code was displayed.
 * - NEVER simulates digital payment callbacks for live production tenants unless
 *   explicitly enabled for sandbox testing or backed by a LIVE Integration config.
 * - NEVER claims official IRD CBMS certification unless certified by IRD Nepal.
 */

export type NepalDigitalGatewayProvider = "FONEPAY" | "ESEWA" | "KHALTI" | "CONNECT_IPS";

export interface QrInitiationResult {
  provider: NepalDigitalGatewayProvider;
  mode: "SANDBOX" | "PRODUCTION";
  sessionReference: string;
  amountPaisa: number;
  amountNpr: string;
  qrPayload: string;
  expiresAt: string;
  status: "PENDING_VERIFICATION";
  warningBanner: string;
}

export function isSandboxPaymentSimulationAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  const paymentMode = (env.PAYMENT_MODE || "sandbox").trim().toLowerCase();
  if (paymentMode === "live" || paymentMode === "production") {
    return false;
  }
  if (env.NODE_ENV === "production") {
    return env.ALLOW_SANDBOX_PAYMENTS === "true";
  }
  return true;
}

export async function assertDigitalGatewayAllowed(params: {
  organizationId: string;
  provider: string;
  allowSimulationCallback?: boolean;
}): Promise<{ mode: "SANDBOX" | "LIVE" }> {
  const normalizedProvider = params.provider.trim().toUpperCase();
  const liveIntegration = await prisma.integration.findFirst({
    where: {
      organizationId: params.organizationId,
      provider: normalizedProvider,
      mode: "LIVE",
      isEnabled: true,
    },
  });

  if (liveIntegration) {
    if (params.allowSimulationCallback) {
      throw new AppError(
        403,
        "SANDBOX_VERIFY_DISABLED_IN_LIVE_MODE",
        "Simulated QR verification callbacks are disabled when gateway is in LIVE mode. Payment must be verified via signed gateway webhook/API."
      );
    }
    return { mode: "LIVE" };
  }

  if (!isSandboxPaymentSimulationAllowed()) {
    throw new AppError(
      403,
      "GATEWAY_NOT_LIVE",
      `Digital payment gateway (${normalizedProvider}) does not have verified LIVE merchant credentials configured for this store. Use Cash or Khata Credit, or configure live gateway credentials.`
    );
  }

  return { mode: "SANDBOX" };
}

export function initiateNepalQrSession(params: {
  provider: NepalDigitalGatewayProvider;
  organizationName: string;
  merchantCity?: string | null;
  panNumber?: string | null;
  amountPaisa: number;
  mode?: "SANDBOX" | "LIVE";
}): QrInitiationResult {
  const isLive = params.mode === "LIVE";
  const prefix = isLive ? "LIVE" : "SBX";
  const ref = `${params.provider.slice(0, 3)}-${prefix}-${Date.now().toString(36).toUpperCase()}-${crypto
    .randomBytes(2)
    .toString("hex")
    .toUpperCase()}`;
  const amountNpr = paisaToDecimalString(params.amountPaisa);

  const qrPayload = buildEmvCoNepalQrString({
    merchantId: params.panNumber || "SBX999999",
    merchantName: params.organizationName,
    merchantCity: params.merchantCity ?? "BHADRAPUR",
    amountPaisa: params.amountPaisa,
    billReference: ref,
    provider: params.provider,
  });

  return {
    provider: params.provider,
    mode: isLive ? "PRODUCTION" : "SANDBOX",
    sessionReference: ref,
    amountPaisa: params.amountPaisa,
    amountNpr,
    qrPayload,
    expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    status: "PENDING_VERIFICATION",
    warningBanner: isLive
      ? "Awaiting signed bank/wallet settlement confirmation."
      : "SANDBOX SIMULATION ONLY — Not connected to live bank settlement. Do not release high-value goods on simulated callbacks in production.",
  };
}

export function buildIrdCbmsPayload(params: {
  sellerPan: string;
  buyerPan?: string | null;
  buyerName: string;
  fiscalYearCode: string;
  invoiceNumber: string;
  invoiceDate: Date;
  grandTotalPaisa: number;
  taxableSalesPaisa: number;
  vatPaisa: number;
}) {
  const bsIso = formatBsDate(params.invoiceDate, { format: "iso", nepaliDigits: false }).replace(
    /-/g,
    "."
  );
  const isLiveCertified = process.env.IRD_CBMS_CERTIFIED === "true";
  return {
    mode: isLiveCertified && process.env.IRD_CBMS_MODE === "production" ? "PRODUCTION" : "SANDBOX",
    certifiedWithIrd: isLiveCertified,
    complianceNotice: isLiveCertified
      ? "Configured for IRD CBMS real-time sync."
      : "NOT IRD-CBMS CERTIFIED — Internal VAT accounting & audit export structure only.",
    endpoint: process.env.IRD_CBMS_ENDPOINT ?? "https://cbms.ird.gov.np/api/bill",
    payload: {
      seller_pan: params.sellerPan || "000000000",
      buyer_pan: params.buyerPan || "",
      buyer_name: params.buyerName,
      fiscal_year: params.fiscalYearCode,
      invoice_number: params.invoiceNumber,
      invoice_date: bsIso,
      total_sales: Number(paisaToDecimalString(params.grandTotalPaisa)),
      taxable_sales_vat: Number(paisaToDecimalString(params.taxableSalesPaisa)),
      vat: Number(paisaToDecimalString(params.vatPaisa)),
      excisable_amount: 0,
      excise: 0,
      taxable_sales_hst: 0,
      hst: 0,
      amount_for_esf: 0,
      esf: 0,
      export_sales: 0,
      tax_exempted_sales: 0,
      isrealtime: isLiveCertified,
      datetimeclient: new Date().toISOString(),
    },
  };
}
