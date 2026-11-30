import React, { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLiveQuery } from "dexie-react-hooks";
import {
  Barcode,
  CheckCircle2,
  Mic,
  Minus,
  PauseCircle,
  PlayCircle,
  Plus,
  QrCode,
  Search,
  Star,
  Trash2,
  UserPlus,
} from "lucide-react";
import { calculateInvoiceTotals, type TaxMode } from "@vyaparos/accounting";
import { buildEmvCoNepalQrString, formatQtyMilli, paisaToDecimalString, rupeesToPaisa } from "@vyaparos/shared";
import { NepalQrCode } from "../components/NepalQrCode";
import { api } from "../services/api";
import {
  cacheCatalogLocally,
  cacheCustomersLocally,
  offlineDb,
  type CachedCustomer,
  type CachedProduct,
} from "../offline/db";
import { playPaymentSoundbox, startVoiceSearch } from "../lib/hardware";
import { useFormatters } from "../lib/exportUtils";
import { useAppStore } from "../stores/appStore";
import { Modal, StatusBadge } from "../components/CommonUI";
import { BarcodeScannerModal } from "../components/BarcodeScannerModal";
import { InvoicePrintModal, type PrintableInvoiceData } from "../components/InvoicePrintModal";

interface CartItem {
  productId: string;
  name: string;
  sku: string;
  unitSymbol: string;
  qtyMilli: number;
  unitPricePaisa: number;
  costPricePaisa: number;
  discountPaisa: number;
  taxMode: TaxMode;
}

interface PaymentLeg {
  method: "CASH" | "QR_FONEPAY" | "WALLET_ESEWA" | "WALLET_KHALTI" | "BANK_TRANSFER" | "CREDIT";
  amountRupees: string;
  reference: string;
  verifiedSandbox: boolean;
}

export function PosPage() {
  const [search, setSearch] = useState("");
  const [selectedCat, setSelectedCat] = useState<string>("ALL");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [isWholesale, setIsWholesale] = useState(false);
  const [listeningVoice, setListeningVoice] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);

  // Cart state
  const [cart, setCart] = useState<CartItem[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>("");
  const [invoiceDiscountRupees, setInvoiceDiscountRupees] = useState("");
  const [notes, setNotes] = useState("");

  // Modals
  const [heldModalOpen, setHeldModalOpen] = useState(false);
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [quickCustModalOpen, setQuickCustModalOpen] = useState(false);
  const [completedInvoice, setCompletedInvoice] = useState<PrintableInvoiceData | null>(null);

  // Payment state
  const [paymentMode, setPaymentMode] = useState<"SINGLE" | "SPLIT">("SINGLE");
  const [singleMethod, setSingleMethod] = useState<PaymentLeg["method"]>("CASH");
  const [cashTenderedRupees, setCashTenderedRupees] = useState("");
  const [qrSession, setQrSession] = useState<{
    provider: string;
    sessionReference: string;
    qrPayload: string;
    warningBanner: string;
    verified: boolean;
  } | null>(null);
  const [splitLegs, setSplitLegs] = useState<PaymentLeg[]>([]);
  const [submittingSale, setSubmittingSale] = useState(false);

  // Quick customer state
  const [newCustName, setNewCustName] = useState("");
  const [newCustPhone, setNewCustPhone] = useState("");

  const queryClient = useQueryClient();
  const { money, locale } = useFormatters();
  const activeOrgId = useAppStore((s) => s.activeOrganizationId) ?? "";
  const activeBranchId = useAppStore((s) => s.activeBranchId) ?? "";
  const deviceId = useAppStore((s) => s.deviceId);
  const simulatedOffline = useAppStore((s) => s.simulatedOffline);
  const soundboxEnabled = useAppStore((s) => s.soundboxEnabled);
  const addToast = useAppStore((s) => s.addToast);
  const canOverridePrice = useAppStore((s) => s.can("pos:price_override"));

  // Online queries + Dexie cache hydration
  const { data: onlineProducts } = useQuery({
    queryKey: ["products", activeOrgId, activeBranchId],
    queryFn: async () => {
      const list = await api.get<Array<Record<string, unknown>>>("/products");
      if (activeOrgId) await cacheCatalogLocally(activeOrgId, list);
      return list;
    },
    enabled: Boolean(activeOrgId) && !simulatedOffline,
  });

  const { data: onlineCustomers } = useQuery({
    queryKey: ["customers", activeOrgId],
    queryFn: async () => {
      const list = await api.get<Array<Record<string, unknown>>>("/customers");
      if (activeOrgId) await cacheCustomersLocally(activeOrgId, list);
      return list;
    },
    enabled: Boolean(activeOrgId) && !simulatedOffline,
  });

  const cachedProducts =
    useLiveQuery(
      () => offlineDb.products.where("organizationId").equals(activeOrgId).toArray(),
      [activeOrgId]
    ) ?? [];

  const cachedCustomers =
    useLiveQuery(
      () => offlineDb.customers.where("organizationId").equals(activeOrgId).toArray(),
      [activeOrgId]
    ) ?? [];

  const heldCarts =
    useLiveQuery(
      () =>
        offlineDb.heldCarts
          .where("organizationId")
          .equals(activeOrgId)
          .reverse()
          .toArray(),
      [activeOrgId]
    ) ?? [];

  const products: CachedProduct[] = useMemo(() => {
    if (!simulatedOffline && onlineProducts) {
      return onlineProducts.map((p) => ({
        id: String(p.id),
        organizationId: activeOrgId,
        name: String(p.name),
        nameNe: p.nameNe ? String(p.nameNe) : null,
        sku: String(p.sku),
        barcode: p.barcode ? String(p.barcode) : null,
        categoryId: String(p.categoryId),
        categoryName: (p.category as { name?: string } | undefined)?.name ?? "General",
        unitSymbol: (p.unit as { symbol?: string } | undefined)?.symbol ?? "pcs",
        purchasePricePaisa: Number(p.purchasePricePaisa ?? 0),
        sellingPricePaisa: Number(p.sellingPricePaisa ?? 0),
        wholesalePricePaisa: Number(p.wholesalePricePaisa ?? p.sellingPricePaisa ?? 0),
        branchQtyMilli: Number(p.branchQtyMilli ?? 0),
        minStockMilli: Number(p.minStockMilli ?? 0),
        taxMode: (p.taxMode as TaxMode) ?? "VAT_13_INCLUSIVE",
        isFavorite: Boolean(p.isFavorite),
        updatedAt: "",
      }));
    }
    return cachedProducts;
  }, [simulatedOffline, onlineProducts, cachedProducts, activeOrgId]);

  const customers: CachedCustomer[] = useMemo(() => {
    if (!simulatedOffline && onlineCustomers) {
      return onlineCustomers.map((c) => ({
        id: String(c.id),
        organizationId: activeOrgId,
        name: String(c.name),
        phone: String(c.phone),
        panNumber: c.panNumber ? String(c.panNumber) : null,
        customerGroup: String(c.customerGroup ?? "RETAIL"),
        creditLimitPaisa: Number(c.creditLimitPaisa ?? 0),
        currentBalancePaisa: Number(c.currentBalancePaisa ?? 0),
      }));
    }
    return cachedCustomers;
  }, [simulatedOffline, onlineCustomers, cachedCustomers, activeOrgId]);

  const categories = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of products) map.set(p.categoryId, p.categoryName);
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (selectedCat !== "ALL" && p.categoryId !== selectedCat) return false;
      if (favoritesOnly && !p.isFavorite) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.nameNe && p.nameNe.toLowerCase().includes(q)) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode && p.barcode.includes(q))
      );
    });
  }, [products, selectedCat, favoritesOnly, search]);

  // Recalculate prices if Wholesale toggle changes
  useEffect(() => {
    setCart((prev) =>
      prev.map((item) => {
        const prod = products.find((p) => p.id === item.productId);
        if (!prod) return item;
        return {
          ...item,
          unitPricePaisa: isWholesale ? prod.wholesalePricePaisa : prod.sellingPricePaisa,
        };
      })
    );
  }, [isWholesale, products]);

  const invoiceDiscountPaisa = useMemo(() => {
    try {
      return rupeesToPaisa(invoiceDiscountRupees || "0");
    } catch {
      return 0;
    }
  }, [invoiceDiscountRupees]);

  const totals = useMemo(() => {
    return calculateInvoiceTotals(
      cart.map((c) => ({
        productId: c.productId,
        qtyMilli: c.qtyMilli,
        unitPricePaisa: c.unitPricePaisa,
        costPricePaisa: c.costPricePaisa,
        discountPaisa: c.discountPaisa,
        taxMode: c.taxMode,
      })),
      invoiceDiscountPaisa
    );
  }, [cart, invoiceDiscountPaisa]);

  const selectedCustomer = customers.find((c) => c.id === selectedCustomerId) ?? null;

  function addProductToCart(prod: CachedProduct) {
    const price = isWholesale ? prod.wholesalePricePaisa : prod.sellingPricePaisa;
    setCart((prev) => {
      const idx = prev.findIndex((i) => i.productId === prod.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = { ...copy[idx]!, qtyMilli: copy[idx]!.qtyMilli + 1000 };
        return copy;
      }
      return [
        ...prev,
        {
          productId: prod.id,
          name: prod.name,
          sku: prod.sku,
          unitSymbol: prod.unitSymbol,
          qtyMilli: 1000,
          unitPricePaisa: price,
          costPricePaisa: prod.purchasePricePaisa,
          discountPaisa: 0,
          taxMode: prod.taxMode,
        },
      ];
    });
  }

  function handleBarcodeScan(code: string) {
    const match = products.find((p) => p.barcode === code || p.sku.toLowerCase() === code.toLowerCase());
    if (match) {
      addProductToCart(match);
      addToast({ type: "success", title: "Scanned!", message: `Added ${match.name}` });
    } else {
      addToast({ type: "error", title: "Barcode Not Found", message: `No product matched code ${code}` });
    }
  }

  function handleVoiceLookup() {
    setListeningVoice(true);
    startVoiceSearch({
      locale,
      onResult: (text) => {
        setSearch(text);
        setListeningVoice(false);
      },
      onError: (msg) => {
        addToast({ type: "info", title: "Voice Search", message: msg });
        setListeningVoice(false);
      },
      onEnd: () => setListeningVoice(false),
    });
  }

  async function handleHoldCart() {
    if (cart.length === 0) return;
    await offlineDb.heldCarts.add({
      organizationId: activeOrgId,
      branchId: activeBranchId,
      label: `Held Bill (${cart.length} items)`,
      customerName: selectedCustomer?.name ?? "Walk-in Customer",
      customerId: selectedCustomerId || null,
      isWholesale,
      invoiceDiscountPaisa,
      itemsJson: JSON.stringify(cart),
      createdAt: new Date().toISOString(),
    });
    setCart([]);
    setInvoiceDiscountRupees("");
    addToast({ type: "info", title: "Bill Held", message: "Saved to counter Held Bills queue." });
  }

  async function resumeHeldCart(recordId: number) {
    const rec = await offlineDb.heldCarts.get(recordId);
    if (!rec) return;
    setCart(JSON.parse(rec.itemsJson));
    setSelectedCustomerId(rec.customerId ?? "");
    setIsWholesale(rec.isWholesale);
    setInvoiceDiscountRupees(rec.invoiceDiscountPaisa > 0 ? paisaToDecimalString(rec.invoiceDiscountPaisa) : "");
    await offlineDb.heldCarts.delete(recordId);
    setHeldModalOpen(false);
  }

  function openPaymentDialog() {
    if (cart.length === 0) return;
    setQrSession(null);
    setPaymentMode("SINGLE");
    setSingleMethod("CASH");
    setCashTenderedRupees(paisaToDecimalString(totals.grandTotalPaisa));
    setSplitLegs([
      {
        method: "CASH",
        amountRupees: paisaToDecimalString(Math.round(totals.grandTotalPaisa / 2)),
        reference: "",
        verifiedSandbox: false,
      },
      {
        method: selectedCustomer ? "CREDIT" : "WALLET_ESEWA",
        amountRupees: paisaToDecimalString(totals.grandTotalPaisa - Math.round(totals.grandTotalPaisa / 2)),
        reference: "SBX-SPLIT-REF",
        verifiedSandbox: true,
      },
    ]);
    setPaymentModalOpen(true);
  }

  async function initiateSandboxQr(provider: "FONEPAY" | "ESEWA" | "KHALTI") {
    if (simulatedOffline) {
      const ref = `OFFLINE-QR-${Date.now().toString(36).toUpperCase()}`;
      setQrSession({
        provider,
        sessionReference: ref,
        qrPayload: buildEmvCoNepalQrString({
          merchantId: "SBX999999",
          merchantName: "VyaparOS POS",
          amountPaisa: totals.grandTotalPaisa,
          billReference: ref,
          provider,
        }),
        warningBanner: "OFFLINE MODE: Record merchant Soundbox / SMS transaction ID manually before confirming.",
        verified: false,
      });
      return;
    }
    const res = await api.post<{
      provider: string;
      sessionReference: string;
      qrPayload: string;
      warningBanner: string;
    }>("/payments/qr/initiate", {
      provider,
      amountPaisa: totals.grandTotalPaisa,
    });
    setQrSession({ ...res, verified: false });
  }

  async function verifySandboxQr() {
    if (!qrSession) return;
    if (!simulatedOffline) {
      await api.post("/payments/qr/verify", {
        sessionReference: qrSession.sessionReference,
        provider: qrSession.provider,
        amountPaisa: totals.grandTotalPaisa,
      });
    }
    setQrSession({ ...qrSession, verified: true });
    addToast({
      type: "success",
      title: "Sandbox Payment Verified",
      message: `Ref ${qrSession.sessionReference} confirmed.`,
    });
  }

  async function submitCheckout() {
    setSubmittingSale(true);
    try {
      const clientOperationId = `POS-${deviceId}-${Date.now()}`;
      let paymentPayload: Array<{
        method: PaymentLeg["method"];
        amountPaisa: number;
        reference?: string;
        verifiedSandbox?: boolean;
      }> = [];

      if (paymentMode === "SINGLE") {
        const isDigital =
          singleMethod === "QR_FONEPAY" || singleMethod === "WALLET_ESEWA" || singleMethod === "WALLET_KHALTI";
        if (isDigital && !qrSession?.verified) {
          addToast({
            type: "error",
            title: "QR Payment Not Verified",
            message: "Click 'Verify Sandbox Callback' after generating QR — external payments cannot be assumed paid.",
          });
          setSubmittingSale(false);
          return;
        }
        if (singleMethod === "CREDIT" && !selectedCustomerId) {
          addToast({
            type: "error",
            title: "Customer Required",
            message: "Select a customer to record a Digital Khata credit sale.",
          });
          setSubmittingSale(false);
          return;
        }
        paymentPayload = [
          {
            method: singleMethod,
            amountPaisa: totals.grandTotalPaisa,
            reference: qrSession?.sessionReference || undefined,
            verifiedSandbox: Boolean(qrSession?.verified),
          },
        ];
      } else {
        paymentPayload = splitLegs.map((leg) => ({
          method: leg.method,
          amountPaisa: rupeesToPaisa(leg.amountRupees || "0"),
          reference: leg.reference || "SPLIT-REF",
          verifiedSandbox: true,
        }));
        const sumSplit = paymentPayload.reduce((a, b) => a + b.amountPaisa, 0);
        if (sumSplit !== totals.grandTotalPaisa) {
          addToast({
            type: "error",
            title: "Split Total Mismatch",
            message: `Split payments (${money(sumSplit)}) must equal Grand Total (${money(totals.grandTotalPaisa)}).`,
          });
          setSubmittingSale(false);
          return;
        }
      }

      const checkoutBody = {
        clientOperationId,
        branchId: activeBranchId,
        customerId: selectedCustomerId || null,
        isWholesale,
        invoiceDiscountPaisa,
        notes: notes || undefined,
        items: cart.map((c) => ({
          productId: c.productId,
          qtyMilli: c.qtyMilli,
          unitPricePaisa: c.unitPricePaisa,
          discountPaisa: c.discountPaisa,
          discountBps: 0,
        })),
        payments: paymentPayload,
      };

      if (simulatedOffline || !navigator.onLine) {
        // Queue in Dexie Outbox & deduct local cached stock!
        await offlineDb.outbox.add({
          idempotencyKey: clientOperationId,
          organizationId: activeOrgId,
          branchId: activeBranchId,
          deviceId,
          operationType: "POS_SALE",
          payloadJson: JSON.stringify(checkoutBody),
          summaryText: `${cart.length} items • ${selectedCustomer?.name ?? "Walk-in"}`,
          amountPaisa: totals.grandTotalPaisa,
          status: "PENDING",
          retryCount: 0,
          clientCreatedAt: new Date().toISOString(),
        });

        for (const c of cart) {
          const existing = await offlineDb.products.get(c.productId);
          if (existing) {
            await offlineDb.products.update(c.productId, {
              branchQtyMilli: Math.max(0, existing.branchQtyMilli - c.qtyMilli),
            });
          }
        }

        const creditPart = paymentPayload
          .filter((p) => p.method === "CREDIT")
          .reduce((a, b) => a + b.amountPaisa, 0);

        const provisional: PrintableInvoiceData = {
          invoiceNumber: `OFFLINE-${clientOperationId.slice(-6)}`,
          customerName: selectedCustomer?.name ?? "Walk-in Customer",
          customerPan: selectedCustomer?.panNumber,
          createdAt: new Date().toISOString(),
          grossSubtotalPaisa: totals.grossSubtotalPaisa,
          discountTotalPaisa: totals.totalDiscountPaisa,
          taxableAmountPaisa: totals.taxableSubtotalPaisa,
          exemptAmountPaisa: totals.exemptSubtotalPaisa,
          vatAmountPaisa: totals.vatTotalPaisa,
          grandTotalPaisa: totals.grandTotalPaisa,
          paidAmountPaisa: totals.grandTotalPaisa - creditPart,
          dueAmountPaisa: creditPart,
          isOfflineProvisional: true,
          items: totals.lines.map((l, i) => ({
            productName: cart[i]!.name,
            unitSymbol: cart[i]!.unitSymbol,
            qtyMilli: l.qtyMilli,
            unitPricePaisa: l.unitPricePaisa,
            lineTotalPaisa: l.lineTotalPaisa,
          })),
          payments: paymentPayload,
        };

        if (soundboxEnabled) playPaymentSoundbox(totals.grandTotalPaisa / 100, locale);
        setPaymentModalOpen(false);
        setCart([]);
        setInvoiceDiscountRupees("");
        setNotes("");
        setCompletedInvoice(provisional);
        addToast({
          type: "warning",
          title: "Saved to Offline Outbox!",
          message: "Bill queued locally in IndexedDB and will sync automatically when online.",
        });
        return;
      }

      const created = await api.post<PrintableInvoiceData>(
        "/pos/checkout",
        checkoutBody,
        clientOperationId
      );

      if (soundboxEnabled) playPaymentSoundbox(totals.grandTotalPaisa / 100, locale);
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["invoices"] });

      setPaymentModalOpen(false);
      setCart([]);
      setInvoiceDiscountRupees("");
      setNotes("");
      setCompletedInvoice(created);
      addToast({
        type: "success",
        title: `Invoice ${created.invoiceNumber} Created`,
        message: `Total ${money(created.grandTotalPaisa)} posted to stock & ledger.`,
      });
    } catch (err) {
      addToast({
        type: "error",
        title: "Checkout Failed",
        message: err instanceof Error ? err.message : "Unable to complete sale",
      });
    } finally {
      setSubmittingSale(false);
    }
  }

  async function handleQuickCustomerCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!newCustName.trim() || !newCustPhone.trim()) return;
    try {
      const created = await api.post<{ id: string; name: string }>("/customers", {
        name: newCustName.trim(),
        phone: newCustPhone.trim(),
      });
      await queryClient.invalidateQueries({ queryKey: ["customers"] });
      setSelectedCustomerId(created.id);
      setNewCustName("");
      setNewCustPhone("");
      setQuickCustModalOpen(false);
      addToast({ type: "success", title: "Customer Added", message: created.name });
    } catch (err) {
      addToast({
        type: "error",
        title: "Error",
        message: err instanceof Error ? err.message : "Could not add customer",
      });
    }
  }

  const cashChangePaisa = useMemo(() => {
    try {
      const tendered = rupeesToPaisa(cashTenderedRupees || "0");
      return Math.max(0, tendered - totals.grandTotalPaisa);
    } catch {
      return 0;
    }
  }, [cashTenderedRupees, totals.grandTotalPaisa]);

  return (
    <div className="grid h-full grid-cols-1 lg:grid-cols-12 overflow-hidden">
      {/* Left 7 Cols: Product Selection Grid */}
      <div className="lg:col-span-7 flex flex-col border-r border-slate-200 bg-slate-50 overflow-hidden">
        {/* Search, Barcode, Voice & Pricing Mode Controls */}
        <div className="border-b border-slate-200 bg-white p-3 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && search.trim()) {
                    const exactBarcode = products.find((p) => p.barcode === search.trim());
                    if (exactBarcode) {
                      addProductToCart(exactBarcode);
                      setSearch("");
                    }
                  }
                }}
                placeholder="Search item name, नेपाली नाम, SKU, or scan barcode..."
                className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-1.5 text-sm focus:border-brand-600 focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Barcode className="h-4 w-4 text-brand-600" />
              <span>Scan</span>
            </button>

            <button
              type="button"
              onClick={handleVoiceLookup}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium ${
                listeningVoice
                  ? "border-red-400 bg-red-50 text-red-700"
                  : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              <Mic className="h-4 w-4" />
              <span>{listeningVoice ? "Listening..." : "Voice"}</span>
            </button>

            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setIsWholesale(false)}
                className={`rounded-md px-2.5 py-1 font-medium ${
                  !isWholesale ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
                }`}
              >
                Retail
              </button>
              <button
                type="button"
                onClick={() => setIsWholesale(true)}
                className={`rounded-md px-2.5 py-1 font-medium ${
                  isWholesale ? "bg-brand-600 text-white shadow-sm" : "text-slate-600"
                }`}
              >
                Wholesale
              </button>
            </div>
          </div>

          {/* Category Filter Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            <button
              onClick={() => setSelectedCat("ALL")}
              className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium ${
                selectedCat === "ALL"
                  ? "bg-slate-900 text-white"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
            >
              All Items ({products.length})
            </button>
            <button
              onClick={() => setFavoritesOnly(!favoritesOnly)}
              className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1 text-xs font-medium ${
                favoritesOnly
                  ? "bg-amber-500 text-white"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
            >
              <Star className="h-3 w-3" /> Favorites
            </button>
            {categories.map((cat) => (
              <button
                key={cat.id}
                onClick={() => setSelectedCat(cat.id)}
                className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium ${
                  selectedCat === cat.id
                    ? "bg-brand-600 text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                {cat.name}
              </button>
            ))}
          </div>
        </div>

        {/* Product Cards Grid */}
        <div className="flex-1 overflow-y-auto p-3">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
            {filteredProducts.map((p) => {
              const displayPrice = isWholesale ? p.wholesalePricePaisa : p.sellingPricePaisa;
              const lowStock = p.branchQtyMilli <= p.minStockMilli;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => addProductToCart(p)}
                  className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-3 text-left transition-all hover:border-brand-500 hover:shadow-sm active:scale-[0.99]"
                >
                  <div>
                    <div className="flex items-start justify-between gap-1">
                      <span className="font-mono text-[10px] text-slate-400">{p.sku}</span>
                      {p.taxMode === "VAT_EXEMPT" ? (
                        <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                          0% VAT
                        </span>
                      ) : (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                          13% VAT
                        </span>
                      )}
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs font-semibold text-slate-900">
                      {locale === "ne" && p.nameNe ? p.nameNe : p.name}
                    </p>
                  </div>

                  <div className="mt-3 pt-2 border-t border-slate-100 flex items-end justify-between">
                    <div>
                      <div className="text-sm font-bold text-brand-700 tabular-nums">
                        {money(displayPrice)}
                      </div>
                      <div
                        className={`text-[10px] tabular-nums ${
                          lowStock ? "text-amber-700 font-semibold" : "text-slate-400"
                        }`}
                      >
                        Stock: {formatQtyMilli(p.branchQtyMilli, p.unitSymbol)}
                      </div>
                    </div>
                    <span className="rounded-md bg-brand-50 p-1 text-brand-700">
                      <Plus className="h-3.5 w-3.5" />
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Right 5 Cols: Active Cart & Payment Summary */}
      <div className="lg:col-span-5 flex flex-col bg-white overflow-hidden">
        {/* Customer & Held Bills Bar */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 p-3">
          <div className="flex flex-1 items-center gap-1.5">
            <select
              value={selectedCustomerId}
              onChange={(e) => setSelectedCustomerId(e.target.value)}
              className="flex-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800"
            >
              <option value="">Walk-in Customer (नगद ग्राहक)</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.phone}) — Due: {money(c.currentBalancePaisa)}
                </option>
              ))}
            </select>
            {!simulatedOffline && (
              <button
                type="button"
                onClick={() => setQuickCustModalOpen(true)}
                title="Quick Add Customer"
                className="rounded-lg border border-slate-300 p-1.5 text-slate-700 hover:bg-slate-100"
              >
                <UserPlus className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleHoldCart}
              disabled={cart.length === 0}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              <PauseCircle className="h-3.5 w-3.5" /> Hold
            </button>
            <button
              type="button"
              onClick={() => setHeldModalOpen(true)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <PlayCircle className="h-3.5 w-3.5 text-brand-600" /> Held ({heldCarts.length})
            </button>
          </div>
        </div>

        {/* Cart Lines */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 p-3">
          {cart.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center text-slate-400 py-10">
              <Barcode className="h-8 w-8 mb-2 text-slate-300" />
              <p className="text-sm font-medium text-slate-600">Cart is empty</p>
              <p className="text-xs mt-0.5 max-w-xs">
                Tap any product on the left, scan a barcode, or use Voice Search to start billing.
              </p>
            </div>
          ) : (
            cart.map((item, idx) => {
              const calcLine = totals.lines[idx];
              return (
                <div key={item.productId} className="py-2.5 first:pt-0">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">{item.name}</p>
                      <p className="text-[11px] text-slate-500">
                        {money(item.unitPricePaisa)} / {item.unitSymbol}
                      </p>
                    </div>
                    <div className="text-right tabular-nums">
                      <p className="text-xs font-bold text-slate-900">
                        {money(calcLine?.lineTotalPaisa ?? 0)}
                      </p>
                      <button
                        type="button"
                        onClick={() => setCart((prev) => prev.filter((x) => x.productId !== item.productId))}
                        className="text-[11px] text-red-600 hover:underline inline-flex items-center gap-0.5"
                      >
                        <Trash2 className="h-3 w-3" /> Remove
                      </button>
                    </div>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex items-center rounded-md border border-slate-300">
                      <button
                        type="button"
                        onClick={() =>
                          setCart((prev) =>
                            prev.map((c) =>
                              c.productId === item.productId
                                ? { ...c, qtyMilli: Math.max(500, c.qtyMilli - 1000) }
                                : c
                            )
                          )
                        }
                        className="px-2 py-1 text-slate-600 hover:bg-slate-100"
                      >
                        <Minus className="h-3 w-3" />
                      </button>
                      <input
                        type="number"
                        step="0.5"
                        min="0.1"
                        value={item.qtyMilli / 1000}
                        onChange={(e) => {
                          const val = Math.max(100, Math.round(Number(e.target.value || 0) * 1000));
                          setCart((prev) =>
                            prev.map((c) => (c.productId === item.productId ? { ...c, qtyMilli: val } : c))
                          );
                        }}
                        className="w-14 text-center text-xs font-semibold tabular-nums focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setCart((prev) =>
                            prev.map((c) =>
                              c.productId === item.productId ? { ...c, qtyMilli: c.qtyMilli + 1000 } : c
                            )
                          )
                        }
                        className="px-2 py-1 text-slate-600 hover:bg-slate-100"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2 text-[11px]">
                      {canOverridePrice && (
                        <label className="flex items-center gap-1 text-slate-500">
                          Rate Rs:
                          <input
                            type="number"
                            value={Math.round(item.unitPricePaisa / 100)}
                            onChange={(e) => {
                              const nextPaisa = rupeesToPaisa(e.target.value || "0");
                              setCart((prev) =>
                                prev.map((c) =>
                                  c.productId === item.productId ? { ...c, unitPricePaisa: nextPaisa } : c
                                )
                              );
                            }}
                            className="w-16 rounded border border-slate-200 px-1.5 py-0.5 text-right tabular-nums"
                          />
                        </label>
                      )}
                      <label className="flex items-center gap-1 text-slate-500">
                        Disc Rs:
                        <input
                          type="number"
                          min="0"
                          value={item.discountPaisa ? item.discountPaisa / 100 : ""}
                          placeholder="0"
                          onChange={(e) => {
                            const discPaisa = rupeesToPaisa(e.target.value || "0");
                            setCart((prev) =>
                              prev.map((c) =>
                                c.productId === item.productId ? { ...c, discountPaisa: discPaisa } : c
                              )
                            );
                          }}
                          className="w-14 rounded border border-slate-200 px-1.5 py-0.5 text-right tabular-nums"
                        />
                      </label>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Totals & Checkout Footer */}
        <div className="border-t border-slate-200 bg-slate-50 p-3.5 space-y-2 tabular-nums">
          <div className="grid grid-cols-2 gap-2">
            <input
              type="number"
              min="0"
              value={invoiceDiscountRupees}
              onChange={(e) => setInvoiceDiscountRupees(e.target.value)}
              placeholder="Bill Discount (NPR)"
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
            />
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Invoice note / remarks..."
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
            />
          </div>

          <div className="space-y-1 text-xs pt-1">
            <div className="flex justify-between text-slate-600">
              <span>VAT-Exempt Subtotal:</span>
              <span>{money(totals.exemptSubtotalPaisa)}</span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Taxable Subtotal + 13% VAT:</span>
              <span>
                {money(totals.taxableSubtotalPaisa)} + {money(totals.vatTotalPaisa)}
              </span>
            </div>
            {totals.totalDiscountPaisa > 0 && (
              <div className="flex justify-between text-emerald-700">
                <span>Total Discount Applied:</span>
                <span>-{money(totals.totalDiscountPaisa)}</span>
              </div>
            )}
            <div className="flex justify-between border-t border-slate-200 pt-1.5 text-base font-bold text-slate-900">
              <span>Grand Total:</span>
              <span>{money(totals.grandTotalPaisa)}</span>
            </div>
          </div>

          <div className="flex gap-2 pt-1">
            <button
              type="button"
              disabled={cart.length === 0}
              onClick={() => {
                setCart([]);
                setInvoiceDiscountRupees("");
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
            >
              Clear
            </button>
            <button
              type="button"
              disabled={cart.length === 0}
              onClick={openPaymentDialog}
              className="flex-1 rounded-lg bg-brand-600 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-40"
            >
              Collect {money(totals.grandTotalPaisa)} & Issue Bill
            </button>
          </div>
        </div>
      </div>

      {/* Payment Modal */}
      <Modal
        open={paymentModalOpen}
        onClose={() => setPaymentModalOpen(false)}
        title={`Collect Payment — ${money(totals.grandTotalPaisa)}`}
        maxWidth="max-w-xl"
      >
        <div className="space-y-4">
          <div className="flex rounded-lg border border-slate-200 bg-slate-100 p-1 text-xs">
            <button
              type="button"
              onClick={() => setPaymentMode("SINGLE")}
              className={`flex-1 rounded-md py-1.5 font-semibold ${
                paymentMode === "SINGLE" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
              }`}
            >
              Single Payment Method
            </button>
            <button
              type="button"
              onClick={() => setPaymentMode("SPLIT")}
              className={`flex-1 rounded-md py-1.5 font-semibold ${
                paymentMode === "SPLIT" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
              }`}
            >
              Split / Partial Payment (नगद + QR + उधारो)
            </button>
          </div>

          {paymentMode === "SINGLE" ? (
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-2 text-xs">
                {(
                  [
                    { id: "CASH", label: "Cash (गल्ला नगद)" },
                    { id: "QR_FONEPAY", label: "Fonepay QR" },
                    { id: "WALLET_ESEWA", label: "eSewa Wallet" },
                    { id: "WALLET_KHALTI", label: "Khalti Wallet" },
                    { id: "BANK_TRANSFER", label: "Bank Transfer" },
                    { id: "CREDIT", label: "Khata Credit (उधारो)" },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setSingleMethod(m.id);
                      setQrSession(null);
                    }}
                    className={`rounded-lg border p-2.5 font-medium text-center ${
                      singleMethod === m.id
                        ? "border-brand-600 bg-brand-50 text-brand-800 font-semibold"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {singleMethod === "CASH" && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <label className="font-medium text-slate-700">Cash Tendered by Customer (NPR):</label>
                    <input
                      type="number"
                      value={cashTenderedRupees}
                      onChange={(e) => setCashTenderedRupees(e.target.value)}
                      className="w-36 rounded border border-slate-300 bg-white px-2.5 py-1 text-right text-sm font-semibold tabular-nums"
                    />
                  </div>
                  <div className="flex items-center justify-between text-sm font-bold text-emerald-700 pt-1 border-t border-slate-200">
                    <span>Change to Return (फिर्ता रकम):</span>
                    <span>{money(cashChangePaisa)}</span>
                  </div>
                </div>
              )}

              {(singleMethod === "QR_FONEPAY" ||
                singleMethod === "WALLET_ESEWA" ||
                singleMethod === "WALLET_KHALTI") && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-800">
                      Nepal Digital Payment Adapter ({singleMethod.replace("QR_", "").replace("WALLET_", "")})
                    </span>
                    <StatusBadge status="SANDBOX" label="SANDBOX GATEWAY" />
                  </div>

                  {!qrSession ? (
                    <button
                      type="button"
                      onClick={() =>
                        initiateSandboxQr(
                          singleMethod === "QR_FONEPAY"
                            ? "FONEPAY"
                            : singleMethod === "WALLET_ESEWA"
                            ? "ESEWA"
                            : "KHALTI"
                        )
                      }
                      className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                    >
                      <QrCode className="h-4 w-4" /> Generate Dynamic Merchant QR ({money(totals.grandTotalPaisa)})
                    </button>
                  ) : (
                    <div className="space-y-2.5 text-xs">
                      <p className="rounded border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-900">
                        {qrSession.warningBanner}
                      </p>
                      <NepalQrCode
                        payload={qrSession.qrPayload}
                        providerLabel={qrSession.provider}
                        amountFormatted={money(totals.grandTotalPaisa)}
                        reference={qrSession.sessionReference}
                      />
                      {qrSession.verified ? (
                        <div className="flex items-center gap-1.5 text-emerald-700 font-semibold">
                          <CheckCircle2 className="h-4 w-4" /> Sandbox Payment Verified ({qrSession.sessionReference})
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={verifySandboxQr}
                          className="w-full rounded-lg bg-emerald-600 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                        >
                          Verify Sandbox Callback & Confirm Receipt
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {singleMethod === "CREDIT" && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs space-y-1">
                  {selectedCustomer ? (
                    <>
                      <p className="font-semibold text-slate-900">Customer: {selectedCustomer.name}</p>
                      <p className="text-slate-700">
                        Current Khata Due: <strong>{money(selectedCustomer.currentBalancePaisa)}</strong> • Credit
                        Limit: <strong>{money(selectedCustomer.creditLimitPaisa)}</strong>
                      </p>
                    </>
                  ) : (
                    <p className="text-red-700 font-medium">
                      Please close this dialog and select a customer to issue a Digital Khata credit invoice.
                    </p>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {splitLegs.map((leg, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center text-xs">
                  <select
                    value={leg.method}
                    onChange={(e) => {
                      const next = [...splitLegs];
                      next[idx] = { ...leg, method: e.target.value as PaymentLeg["method"] };
                      setSplitLegs(next);
                    }}
                    className="col-span-5 rounded border border-slate-300 px-2 py-1.5 bg-white"
                  >
                    <option value="CASH">Cash (नगद)</option>
                    <option value="WALLET_ESEWA">eSewa (Sandbox Verified)</option>
                    <option value="QR_FONEPAY">Fonepay QR (Sandbox Verified)</option>
                    <option value="BANK_TRANSFER">Bank Transfer</option>
                    <option value="CREDIT">Khata Credit (उधारो)</option>
                  </select>
                  <input
                    type="number"
                    step="0.01"
                    value={leg.amountRupees}
                    onChange={(e) => {
                      const next = [...splitLegs];
                      next[idx] = { ...leg, amountRupees: e.target.value };
                      setSplitLegs(next);
                    }}
                    placeholder="Amount NPR"
                    className="col-span-4 rounded border border-slate-300 px-2 py-1.5 text-right tabular-nums"
                  />
                  <input
                    type="text"
                    value={leg.reference}
                    onChange={(e) => {
                      const next = [...splitLegs];
                      next[idx] = { ...leg, reference: e.target.value };
                      setSplitLegs(next);
                    }}
                    placeholder="Ref #"
                    className="col-span-3 rounded border border-slate-300 px-2 py-1.5"
                  />
                </div>
              ))}
              <button
                type="button"
                onClick={() =>
                  setSplitLegs([
                    ...splitLegs,
                    { method: "CASH", amountRupees: "0", reference: "", verifiedSandbox: true },
                  ])
                }
                className="text-xs font-medium text-brand-600 hover:underline"
              >
                + Add another payment leg
              </button>
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
            <button
              type="button"
              onClick={() => setPaymentModalOpen(false)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={submittingSale}
              onClick={submitCheckout}
              className="rounded-lg bg-brand-600 px-5 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
            >
              {submittingSale ? "Posting Transaction..." : `Confirm & Issue Invoice (${money(totals.grandTotalPaisa)})`}
            </button>
          </div>
        </div>
      </Modal>

      {/* Held Bills Modal */}
      <Modal open={heldModalOpen} onClose={() => setHeldModalOpen(false)} title="Held Counter Bills">
        {heldCarts.length === 0 ? (
          <p className="text-xs text-slate-500 py-6 text-center">No held bills in local queue.</p>
        ) : (
          <div className="space-y-2">
            {heldCarts.map((hc) => (
              <div
                key={hc.id}
                className="flex items-center justify-between rounded-lg border border-slate-200 p-3 text-xs"
              >
                <div>
                  <p className="font-semibold text-slate-900">{hc.label}</p>
                  <p className="text-slate-500">{hc.customerName}</p>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => hc.id && resumeHeldCart(hc.id)}
                    className="rounded bg-brand-600 px-3 py-1 font-medium text-white"
                  >
                    Resume
                  </button>
                  <button
                    onClick={() => hc.id && offlineDb.heldCarts.delete(hc.id)}
                    className="rounded border border-slate-300 px-2.5 py-1 text-red-600"
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Modal>

      {/* Quick Add Customer Modal */}
      <Modal open={quickCustModalOpen} onClose={() => setQuickCustModalOpen(false)} title="Quick Register Customer">
        <form onSubmit={handleQuickCustomerCreate} className="space-y-3 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Customer Full Name *</label>
            <input
              type="text"
              required
              value={newCustName}
              onChange={(e) => setNewCustName(e.target.value)}
              placeholder="e.g. Suman Adhikari"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Mobile Number *</label>
            <input
              type="text"
              required
              value={newCustPhone}
              onChange={(e) => setNewCustPhone(e.target.value)}
              placeholder="9841000000"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setQuickCustModalOpen(false)}
              className="rounded-lg border border-slate-300 px-3 py-1.5"
            >
              Cancel
            </button>
            <button type="submit" className="rounded-lg bg-brand-600 px-4 py-1.5 font-semibold text-white">
              Save & Select
            </button>
          </div>
        </form>
      </Modal>

      <BarcodeScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={handleBarcodeScan}
      />

      <InvoicePrintModal
        invoice={completedInvoice}
        open={Boolean(completedInvoice)}
        onClose={() => setCompletedInvoice(null)}
      />
    </div>
  );
}
