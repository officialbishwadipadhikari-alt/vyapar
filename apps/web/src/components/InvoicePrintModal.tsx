import React, { useEffect, useState } from "react";
import { Printer, Share2, FileText, Receipt, Truck, Store } from "lucide-react";
import { formatBsDate } from "@vyaparos/bs-calendar";
import { formatNPR, formatNprInWords, formatQtyMilli } from "@vyaparos/shared";
import { Modal } from "./CommonUI";
import { api } from "../services/api";
import { useAppStore } from "../stores/appStore";

export interface PrintableInvoiceData {
  id?: string;
  invoiceNumber: string;
  fiscalYearCode?: string;
  customerName: string;
  customerPan?: string | null;
  customerPhone?: string | null;
  customerEmail?: string | null;
  createdAt: string | Date;
  grossSubtotalPaisa: number;
  discountTotalPaisa: number;
  taxableAmountPaisa: number;
  exemptAmountPaisa: number;
  vatAmountPaisa: number;
  grandTotalPaisa: number;
  paidAmountPaisa: number;
  dueAmountPaisa: number;
  printCount?: number;
  isOfflineProvisional?: boolean;
  isCustomerCopy?: boolean;
  isOnlineOrderBill?: boolean;
  isOfficialTaxInvoice?: boolean;
  orderId?: string | null;
  orderNumber?: string | null;
  orderStatus?: string | null;
  paymentStatus?: string | null;
  fulfillmentType?: string | null;
  deliveryAddress?: string | null;
  organization?: {
    name: string;
    nameNe?: string | null;
    panNumber?: string | null;
    vatRegistered?: boolean;
    province?: string | null;
    address?: string | null;
    phone?: string | null;
    receiptFooterMessage?: string | null;
  } | null;
  branch?: {
    name: string;
    city?: string | null;
    address?: string | null;
    phone?: string | null;
  } | null;
  items: Array<{
    productName: string;
    sku?: string;
    unitSymbol?: string;
    qtyMilli: number;
    unitPricePaisa: number;
    discountPaisa?: number;
    lineTotalPaisa: number;
    taxMode?: string;
  }>;
  payments?: Array<{
    method: string;
    amountPaisa: number;
    reference?: string | null;
  }>;
}

export function InvoicePrintModal({
  invoice,
  open,
  onClose,
  defaultFormat = "A4",
}: {
  invoice: PrintableInvoiceData | null;
  open: boolean;
  onClose: () => void;
  defaultFormat?: "A4" | "THERMAL";
}) {
  const [format, setFormat] = useState<"A4" | "THERMAL">(defaultFormat);
  const [printCount, setPrintCount] = useState(invoice?.printCount ?? 0);
  const organizations = useAppStore((s) => s.organizations);
  const activeOrgId = useAppStore((s) => s.activeOrganizationId);
  const activeBranchId = useAppStore((s) => s.activeBranchId);
  const storeOrg = organizations.find((o) => o.id === activeOrgId);
  const storeBranch =
    storeOrg?.branches.find((b) => b.id === activeBranchId) ?? storeOrg?.branches[0];

  useEffect(() => {
    setFormat(defaultFormat);
  }, [defaultFormat, open]);

  useEffect(() => {
    if (open && invoice) {
      document.body.classList.add("printing-invoice-modal");
      return () => {
        document.body.classList.remove("printing-invoice-modal");
      };
    }
    document.body.classList.remove("printing-invoice-modal");
    return undefined;
  }, [open, invoice]);

  useEffect(() => {
    setPrintCount(invoice?.printCount ?? 0);
  }, [invoice?.id, invoice?.invoiceNumber, invoice?.printCount]);

  if (!invoice || !open) return null;

  const sellerName = invoice.organization?.name ?? storeOrg?.name ?? "VyaparOS Nepal";
  const sellerNameNe = invoice.organization?.nameNe ?? storeOrg?.nameNe;
  const sellerPan = invoice.organization?.panNumber ?? storeOrg?.panNumber ?? "609845213";
  const sellerPhone = invoice.branch?.phone ?? invoice.organization?.phone ?? null;
  const branchName = invoice.branch?.name ?? storeBranch?.name ?? "Main Counter";
  const branchCity = invoice.branch?.city ?? storeBranch?.city ?? "Nepal";
  const sellerProvince = invoice.organization?.province ?? storeOrg?.province ?? "";

  const effectiveCount = printCount || invoice.printCount || 0;
  const isPendingOnlineOrderBill =
    Boolean(invoice.isOnlineOrderBill) && invoice.isOfficialTaxInvoice === false;

  const irdHeader = invoice.isOfflineProvisional
    ? "PROVISIONAL OFFLINE RECEIPT (PENDING SYNC)"
    : isPendingOnlineOrderBill
    ? invoice.isCustomerCopy
      ? "ONLINE ORDER BILL (अनलाइन अर्डर बिल)"
      : "ONLINE ORDER PACKING / DISPATCH BILL"
    : invoice.isCustomerCopy
    ? "CUSTOMER DIGITAL TAX INVOICE COPY"
    : effectiveCount <= 1
    ? "TAX INVOICE (कर बीजक)"
    : `COPY OF ORIGINAL (#${effectiveCount - 1})`;

  const bsDate = formatBsDate(invoice.createdAt, {
    locale: "en",
    format: "iso",
    nepaliDigits: false,
  });
  const adDate = new Date(invoice.createdAt).toISOString().slice(0, 10);

  async function handlePrint() {
    if (
      invoice?.id &&
      !invoice.isOfflineProvisional &&
      !invoice.isCustomerCopy &&
      invoice.isOfficialTaxInvoice !== false
    ) {
      try {
        const res = await api.post<{ printCount: number }>(`/invoices/${invoice.id}/print`);
        setPrintCount(res.printCount);
      } catch {
        // Offline or non-fatal
      }
    }
    setTimeout(() => window.print(), 100);
  }

  function handleWhatsAppShare() {
    if (!invoice) return;
    const msg = [
      `*${sellerName}*`,
      `${isPendingOnlineOrderBill ? "Online Order Bill" : "Tax Invoice"}: ${invoice.invoiceNumber} (${bsDate} BS)`,
      ...(invoice.orderNumber && invoice.orderNumber !== invoice.invoiceNumber
        ? [`Order Ref: ${invoice.orderNumber}`]
        : []),
      `Customer: ${invoice.customerName}${invoice.customerPhone ? ` (${invoice.customerPhone})` : ""}`,
      `Grand Total: ${formatNPR(invoice.grandTotalPaisa)}`,
      `Paid: ${formatNPR(invoice.paidAmountPaisa)} | Due: ${formatNPR(invoice.dueAmountPaisa)}`,
      `Thank you for shopping with us! धन्यवाद!`,
    ].join("\n");
    window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, "_blank", "noopener,noreferrer");
  }

  const footerMessage =
    invoice.organization?.receiptFooterMessage ??
    storeOrg?.settings?.receiptFooterMessage ??
    "धन्यवाद! फेरि आउनुहोला — Thank you for shopping with us!";

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        isPendingOnlineOrderBill
          ? `Online Order Bill — ${invoice.invoiceNumber}`
          : `Tax Invoice — ${invoice.invoiceNumber}`
      }
      maxWidth="max-w-3xl"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 no-print">
        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5">
          <button
            type="button"
            onClick={() => setFormat("A4")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
              format === "A4" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
            }`}
          >
            <FileText className="h-3.5 w-3.5" /> A4 Bill / Tax Invoice
          </button>
          <button
            type="button"
            onClick={() => setFormat("THERMAL")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
              format === "THERMAL" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
            }`}
          >
            <Receipt className="h-3.5 w-3.5" /> 80mm Thermal Slip
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleWhatsAppShare}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
          >
            <Share2 className="h-3.5 w-3.5" /> Share via WhatsApp
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
          >
            <Printer className="h-3.5 w-3.5" /> Print / Save PDF
          </button>
        </div>
      </div>

      <div id="vyaparos-printable-bill">
      {format === "A4" ? (
        <div className="rounded-lg border border-slate-300 bg-white p-6 text-xs text-slate-800">
          <div className="flex items-start justify-between border-b border-slate-300 pb-4">
            <div>
              <h3 className="text-lg font-bold text-slate-900">{sellerName}</h3>
              {sellerNameNe && <p className="text-xs font-medium text-slate-600">{sellerNameNe}</p>}
              <p className="mt-1 text-slate-600">
                {branchName} • {branchCity}
                {sellerProvince ? `, ${sellerProvince}` : ""}
              </p>
              {sellerPhone && <p className="text-slate-600">Contact: {sellerPhone}</p>}
              <p className="font-semibold text-slate-800 mt-1">
                Seller PAN / VAT No: <span className="font-mono">{sellerPan}</span>
              </p>
            </div>
            <div className="text-right">
              <span className="inline-block rounded border border-slate-800 px-2.5 py-1 text-xs font-bold tracking-wide text-slate-900">
                {irdHeader}
              </span>
              <p className="mt-2 font-semibold">
                {isPendingOnlineOrderBill ? "Order Bill No:" : "Invoice No:"}{" "}
                <span className="font-mono">{invoice.invoiceNumber}</span>
              </p>
              {invoice.orderNumber && invoice.orderNumber !== invoice.invoiceNumber && (
                <p className="font-medium text-slate-700">
                  Online Order Ref: <span className="font-mono">{invoice.orderNumber}</span>
                </p>
              )}
              <p>Miti (BS): {bsDate}</p>
              <p>Date (AD): {adDate}</p>
              <p>Fiscal Year: {invoice.fiscalYearCode ?? storeOrg?.fiscalYearCode ?? "2083/84"}</p>
            </div>
          </div>

          <div className="my-3 grid grid-cols-1 sm:grid-cols-2 gap-3 rounded bg-slate-50 p-3 border border-slate-200">
            <div className="space-y-0.5">
              <div>
                <span className="text-slate-500">Buyer Name:</span>{" "}
                <strong className="text-slate-900">{invoice.customerName}</strong>
              </div>
              {invoice.customerPhone && (
                <div>
                  <span className="text-slate-500">Mobile:</span>{" "}
                  <span className="font-mono font-medium text-slate-800">{invoice.customerPhone}</span>
                </div>
              )}
              <div>
                <span className="text-slate-500">Buyer PAN/VAT:</span>{" "}
                <strong className="font-mono text-slate-900">{invoice.customerPan || "—"}</strong>
              </div>
            </div>

            {invoice.isOnlineOrderBill && (
              <div className="space-y-0.5 sm:text-right">
                <div className="inline-flex items-center gap-1 rounded bg-white px-2 py-0.5 border border-slate-200 font-bold text-slate-800">
                  {invoice.fulfillmentType === "DELIVERY" ? (
                    <>
                      <Truck className="h-3 w-3 text-sky-600" /> HOME DELIVERY
                    </>
                  ) : (
                    <>
                      <Store className="h-3 w-3 text-emerald-600" /> STORE CLICK & COLLECT
                    </>
                  )}
                </div>
                {invoice.deliveryAddress && (
                  <div className="text-slate-700">
                    <span className="text-slate-500">Deliver To:</span>{" "}
                    <strong>{invoice.deliveryAddress}</strong>
                  </div>
                )}
                {invoice.orderStatus && (
                  <div>
                    <span className="text-slate-500">Order Status:</span>{" "}
                    <span className="font-semibold text-slate-800">{invoice.orderStatus}</span>
                  </div>
                )}
              </div>
            )}
          </div>

          <table className="w-full border-collapse border border-slate-300 text-left tabular-nums">
            <thead className="bg-slate-100">
              <tr>
                <th className="border border-slate-300 px-2.5 py-1.5">#</th>
                <th className="border border-slate-300 px-2.5 py-1.5">Item Particulars</th>
                <th className="border border-slate-300 px-2.5 py-1.5 text-right">Qty</th>
                <th className="border border-slate-300 px-2.5 py-1.5 text-right">Rate</th>
                <th className="border border-slate-300 px-2.5 py-1.5 text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {invoice.items.map((it, idx) => (
                <tr key={idx}>
                  <td className="border border-slate-300 px-2.5 py-1.5">{idx + 1}</td>
                  <td className="border border-slate-300 px-2.5 py-1.5 font-medium">
                    {it.productName}
                    {it.sku ? <span className="ml-1.5 font-mono text-[10px] text-slate-400">({it.sku})</span> : null}
                  </td>
                  <td className="border border-slate-300 px-2.5 py-1.5 text-right">
                    {formatQtyMilli(it.qtyMilli, it.unitSymbol)}
                  </td>
                  <td className="border border-slate-300 px-2.5 py-1.5 text-right">
                    {formatNPR(it.unitPricePaisa)}
                  </td>
                  <td className="border border-slate-300 px-2.5 py-1.5 text-right font-medium">
                    {formatNPR(it.lineTotalPaisa)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="mt-4 flex flex-col sm:flex-row justify-between gap-4">
            <div className="text-slate-600 space-y-1">
              <p className="font-semibold text-slate-800">Payment Mode & Status:</p>
              {(invoice.payments ?? []).map((p, i) => (
                <p key={i}>
                  • {p.method.replace(/_/g, " ")}:{" "}
                  {p.amountPaisa > 0 ? formatNPR(p.amountPaisa) : formatNPR(invoice.grandTotalPaisa)}{" "}
                  {p.reference ? `(Ref: ${p.reference})` : ""}
                </p>
              ))}
              {invoice.dueAmountPaisa > 0 && (
                <p className="text-amber-700 font-semibold">
                  • {isPendingOnlineOrderBill ? "Payable on Delivery / Pickup:" : "Digital Khata / Balance Due:"}{" "}
                  {formatNPR(invoice.dueAmountPaisa)}
                </p>
              )}
            </div>

            <div className="w-full sm:w-64 space-y-1 tabular-nums">
              <div className="flex justify-between">
                <span className="text-slate-500">Discount:</span>
                <span>{formatNPR(invoice.discountTotalPaisa)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">VAT-Exempt Amount:</span>
                <span>{formatNPR(invoice.exemptAmountPaisa)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Taxable Amount:</span>
                <span>{formatNPR(invoice.taxableAmountPaisa)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">13% VAT:</span>
                <span>{formatNPR(invoice.vatAmountPaisa)}</span>
              </div>
              <div className="flex justify-between border-t border-slate-300 pt-1.5 text-sm font-bold text-slate-900">
                <span>Grand Total:</span>
                <span>{formatNPR(invoice.grandTotalPaisa)}</span>
              </div>
              <div className="flex justify-between text-emerald-700">
                <span>Paid Amount:</span>
                <span>{formatNPR(invoice.paidAmountPaisa)}</span>
              </div>
              <div className="flex justify-between font-semibold text-red-700">
                <span>{isPendingOnlineOrderBill ? "Payable on Handover:" : "Balance Due:"}</span>
                <span>{formatNPR(invoice.dueAmountPaisa)}</span>
              </div>
            </div>
          </div>

          <div className="mt-4 rounded bg-slate-50 px-3 py-2 border border-slate-200 text-[11px] text-slate-700 space-y-0.5">
            <p className="font-semibold text-slate-900">
              In Words (Rule 17): {formatNprInWords(invoice.grandTotalPaisa, "en")}
            </p>
            <p className="text-slate-600">{formatNprInWords(invoice.grandTotalPaisa, "ne")}</p>
          </div>

          <div className="mt-4 border-t border-dashed border-slate-300 pt-3 text-center text-slate-500">
            {footerMessage}
          </div>
        </div>
      ) : (
        <div className="mx-auto w-80 rounded border border-slate-300 bg-white p-4 font-mono text-xs text-slate-900 tabular-nums">
          <div className="text-center border-b border-dashed border-slate-400 pb-2">
            <p className="font-bold text-sm">{sellerName}</p>
            <p>{branchName} • {branchCity}</p>
            <p>PAN/VAT: {sellerPan}</p>
            <p className="mt-1 font-bold">{irdHeader}</p>
          </div>
          <div className="py-2 border-b border-dashed border-slate-400 space-y-0.5">
            <p>
              {isPendingOnlineOrderBill ? "Order:" : "Bill:"} {invoice.invoiceNumber}
            </p>
            {invoice.orderNumber && invoice.orderNumber !== invoice.invoiceNumber && (
              <p>Ref: {invoice.orderNumber}</p>
            )}
            <p>Miti: {bsDate} BS</p>
            <p>Cust: {invoice.customerName}</p>
            {invoice.customerPhone && <p>Mob: {invoice.customerPhone}</p>}
            {invoice.isOnlineOrderBill && (
              <p>
                Mode: {invoice.fulfillmentType === "DELIVERY" ? "HOME DELIVERY" : "STORE PICKUP"}
              </p>
            )}
            {invoice.deliveryAddress && <p>Addr: {invoice.deliveryAddress}</p>}
          </div>
          <div className="py-2 border-b border-dashed border-slate-400 space-y-1">
            {invoice.items.map((it, idx) => (
              <div key={idx}>
                <p className="truncate font-semibold">{it.productName}</p>
                <div className="flex justify-between text-[11px]">
                  <span>
                    {formatQtyMilli(it.qtyMilli, it.unitSymbol)} x {formatNPR(it.unitPricePaisa)}
                  </span>
                  <span>{formatNPR(it.lineTotalPaisa)}</span>
                </div>
              </div>
            ))}
          </div>
          <div className="py-2 space-y-0.5">
            {invoice.exemptAmountPaisa > 0 && (
              <div className="flex justify-between">
                <span>Exempt:</span>
                <span>{formatNPR(invoice.exemptAmountPaisa)}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span>Taxable:</span>
              <span>{formatNPR(invoice.taxableAmountPaisa)}</span>
            </div>
            <div className="flex justify-between">
              <span>VAT 13%:</span>
              <span>{formatNPR(invoice.vatAmountPaisa)}</span>
            </div>
            <div className="flex justify-between font-bold text-sm pt-1 border-t border-dashed border-slate-400">
              <span>TOTAL:</span>
              <span>{formatNPR(invoice.grandTotalPaisa)}</span>
            </div>
            <div className="flex justify-between">
              <span>Paid:</span>
              <span>{formatNPR(invoice.paidAmountPaisa)}</span>
            </div>
            {invoice.dueAmountPaisa > 0 && (
              <div className="flex justify-between font-bold">
                <span>{isPendingOnlineOrderBill ? "COD/Pickup Due:" : "Khata Due:"}</span>
                <span>{formatNPR(invoice.dueAmountPaisa)}</span>
              </div>
            )}
          </div>
          <p className="mt-2 text-center text-[11px] border-t border-dashed border-slate-400 pt-2">
            {footerMessage}
          </p>
        </div>
      )}
      </div>
    </Modal>
  );
}
