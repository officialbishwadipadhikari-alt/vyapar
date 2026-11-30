import React, { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Award,
  Barcode,
  BookOpen,
  Building2,
  CheckCircle2,
  Clock,
  FileText,
  KeyRound,
  MapPin,
  Mic,
  Minus,
  Package,
  Phone,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Scale,
  Search,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Star,
  Store,
  Trash2,
  Truck,
  UserCheck,
  Wallet,
  XCircle,
  Zap,
} from "lucide-react";
import { calculateInvoiceTotals, type TaxMode } from "@vyaparos/accounting";
import {
  formatNprInWords,
  formatQtyMilli,
  paisaToDecimalString,
  rupeesToPaisa,
} from "@vyaparos/shared";
import { useAppStore } from "../stores/appStore";
import { getPortalMode, getSellerWebsiteUrl } from "../config/portals";
import { useFormatters } from "../lib/exportUtils";
import { startVoiceSearch } from "../lib/hardware";
import { BarcodeScannerModal } from "../components/BarcodeScannerModal";
import {
  EmptyState,
  KpiCard,
  LoadingState,
  Modal,
  StatusBadge,
} from "../components/CommonUI";
import {
  InvoicePrintModal,
  type PrintableInvoiceData,
} from "../components/InvoicePrintModal";
import { NepalQrCode } from "../components/NepalQrCode";
import {
  OpenStreetMapFulfillmentPicker,
  OpenStreetMapOrderRouteView,
  OpenStreetMapStoreLocator,
  type ShopMapPin,
} from "../components/OpenStreetMapShops";

class StorefrontApiError extends Error {
  details?: Record<string, unknown>;
  constructor(message: string, details?: Record<string, unknown>) {
    super(message);
    this.details = details;
  }
}

async function storefrontFetch<T>(
  path: string,
  options: {
    method?: "GET" | "POST";
    body?: unknown;
    customerToken?: string | null;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (options.customerToken) {
    headers["X-Customer-Token"] = options.customerToken;
  }

  const res = await fetch(`/api/v1${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new StorefrontApiError(
      json?.error?.message || `Request failed (${res.status})`,
      json?.error?.details
    );
  }
  return json.data as T;
}

interface StoreSummary {
  id: string;
  slug: string;
  name: string;
  nameNe?: string | null;
  businessType: string;
  panNumber?: string | null;
  vatRegistered: boolean;
  city?: string | null;
  province?: string | null;
  address?: string | null;
  phone?: string | null;
  productCount: number;
  branchCount: number;
  nearestDistanceKm?: number | null;
  featuredProducts?: Array<{
    id: string;
    name: string;
    nameNe?: string | null;
    sellingPricePaisa: number;
  }>;
  branches: Array<{
    id: string;
    code: string;
    name: string;
    nameNe?: string | null;
    city?: string | null;
    address?: string | null;
    phone?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    deliveryRadiusKm?: number;
    deliveryAvailable?: boolean;
    pickupAvailable?: boolean;
    distanceKm?: number | null;
    withinDeliveryZone?: boolean | null;
    isMain?: boolean;
  }>;
  reviewCount: number;
  trustScore: {
    totalScore: number;
    averageRating: number;
  };
}

interface MarketplaceFeedResponse {
  categories: Array<{
    name: string;
    nameNe: string | null;
    count: number;
  }>;
  products: Array<{
    id: string;
    sku: string;
    name: string;
    nameNe: string | null;
    brandName: string | null;
    categoryName: string;
    categoryNameNe: string | null;
    unitSymbol: string;
    weightGrams: number;
    sellingPricePaisa: number;
    wholesalePricePaisa: number;
    wholesaleMinQtyMilli: number;
    taxMode: string;
    isFavorite: boolean;
    availableQtyMilli: number;
    storeSlug: string;
    storeName: string;
    storeNameNe: string | null;
    vatRegistered: boolean;
    trustScore: number;
    branchId: string;
    branchName: string;
    city: string | null;
    distanceKm: number | null;
    etaMinutes: number;
    withinDeliveryZone: boolean;
    deliveryAvailable: boolean;
    pickupAvailable: boolean;
  }>;
  totalAvailableProducts: number;
}

// ============================================================================
// 1. CONSUMER MARKETPLACE & QUICK-COMMERCE HOME (/ and /store — Daraz & Blinkit Style)
// ============================================================================
export function StoreDirectoryPage() {
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("ALL");
  const [viewMode, setViewMode] = useState<"ALL" | "PRODUCTS" | "STORES">("ALL");
  const [customerCoords, setCustomerCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locatingGps, setLocatingGps] = useState(false);
  const navigate = useNavigate();
  const { money } = useFormatters();
  const locale = useAppStore((s) => s.locale);
  const setLocale = useAppStore((s) => s.setLocale);
  const calendarMode = useAppStore((s) => s.calendarMode);
  const toggleCalendarMode = useAppStore((s) => s.toggleCalendarMode);
  const addToast = useAppStore((s) => s.addToast);
  const merchantToken = useAppStore((s) => s.accessToken);

  const { data: stores, isLoading } = useQuery({
    queryKey: ["storefront-directory", customerCoords?.lat, customerCoords?.lng],
    queryFn: () =>
      storefrontFetch<StoreSummary[]>(
        `/storefront/stores${
          customerCoords ? `?lat=${customerCoords.lat}&lng=${customerCoords.lng}` : ""
        }`
      ),
  });

  const { data: marketplace, isLoading: marketplaceLoading } = useQuery({
    queryKey: [
      "storefront-marketplace",
      search.trim(),
      selectedCategory,
      customerCoords?.lat,
      customerCoords?.lng,
    ],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set("q", search.trim());
      if (selectedCategory !== "ALL") qs.set("category", selectedCategory);
      if (customerCoords) {
        qs.set("lat", String(customerCoords.lat));
        qs.set("lng", String(customerCoords.lng));
      }
      qs.set("limit", "24");
      return storefrontFetch<MarketplaceFeedResponse>(`/storefront/marketplace?${qs.toString()}`);
    },
  });

  function detectUserLocation() {
    if (!navigator.geolocation) {
      addToast({ type: "warning", title: "GPS Not Supported in Browser" });
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCustomerCoords({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        });
        setLocatingGps(false);
        addToast({
          type: "success",
          title: "Location Updated",
          message: "Showing nearest stores & local quick-delivery ETAs.",
        });
      },
      () => {
        setLocatingGps(false);
        addToast({
          type: "info",
          title: "Could Not Read GPS",
          message: "You can also click directly on the OpenStreetMap to pin your location.",
        });
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return stores ?? [];
    return (stores ?? []).filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (s.nameNe && s.nameNe.toLowerCase().includes(q)) ||
        (s.city && s.city.toLowerCase().includes(q)) ||
        (s.featuredProducts ?? []).some((fp) => fp.name.toLowerCase().includes(q)) ||
        s.branches.some(
          (b) =>
            b.name.toLowerCase().includes(q) ||
            (b.city && b.city.toLowerCase().includes(q)) ||
            (b.address && b.address.toLowerCase().includes(q))
        ) ||
        s.businessType.toLowerCase().includes(q)
    );
  }, [stores, search]);

  const mapPins = useMemo<ShopMapPin[]>(() => {
    const pins: ShopMapPin[] = [];
    for (const store of filtered) {
      for (const b of store.branches) {
        if (typeof b.latitude === "number" && typeof b.longitude === "number") {
          pins.push({
            storeId: store.id,
            slug: store.slug,
            storeName: store.name,
            storeNameNe: store.nameNe,
            branchId: b.id,
            branchCode: b.code,
            branchName: b.name,
            branchNameNe: b.nameNe,
            city: b.city ?? store.city ?? "Nepal",
            address: b.address ?? store.address,
            phone: b.phone ?? store.phone,
            latitude: b.latitude,
            longitude: b.longitude,
            deliveryRadiusKm: b.deliveryRadiusKm ?? 10,
            deliveryAvailable: b.deliveryAvailable ?? true,
            pickupAvailable: b.pickupAvailable ?? true,
            productCount: store.productCount,
            trustScore: store.trustScore.totalScore,
          });
        }
      }
    }
    return pins;
  }, [filtered]);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Consumer Utility Bar (Daraz / Blinkit Style — Clean Separation from Seller Center) */}
      <div className="bg-slate-900 text-[11px] text-slate-200">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-1.5">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1 font-semibold text-amber-300">
              <Zap className="h-3 w-3" /> 15–30 Min Local Quick Delivery
            </span>
            <span className="hidden sm:inline text-slate-500">•</span>
            <span className="hidden sm:inline">Instant Printable Online VAT Bills</span>
            <span className="hidden md:inline text-slate-500">•</span>
            <span className="hidden md:inline">Verified Nepali Kiranas, Marts & Wholesalers</span>
          </div>

          <div className="flex items-center gap-3">
            {getPortalMode() === "customer" ? (
              <span className="font-semibold text-emerald-300">
                {locale === "ne"
                  ? "ग्राहक सपिङ वेबसाइट (Customer Portal)"
                  : "Official Customer Shopping Portal"}
              </span>
            ) : (
              <>
                <a
                  href={getSellerWebsiteUrl("/register")}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-slate-300 hover:text-white underline-offset-2 hover:underline"
                >
                  {locale === "ne" ? "पसल दर्ता गर्नुहोस् ↗" : "Sell on VyaparOS ↗"}
                </a>
                <span className="text-slate-600">|</span>
                <a
                  href={getSellerWebsiteUrl(merchantToken ? "/dashboard" : "/login")}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-amber-300 hover:text-amber-200"
                >
                  {locale === "ne" ? "बिक्रेता वेबसाइट (Seller Center) ↗" : "Seller Center ↗"}
                </a>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Main Consumer Marketplace Navbar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white shadow-sm">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <Link to="/" className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-600 text-sm font-extrabold text-white">
              V
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <h1 className="text-base font-extrabold tracking-tight text-slate-900">
                  {locale === "ne" ? "व्यापार बजार" : "VyaparMart Nepal"}
                </h1>
                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                  Quick & Local
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                {locale === "ne"
                  ? "तपाईंको नजिकको पसलबाट तुरुन्तै अर्डर र अनलाइन बिल"
                  : "Shop groceries & essentials from verified neighbourhood stores"}
              </p>
            </div>
          </Link>

          {/* Unified Product & Store Search Bar */}
          <div className="order-3 w-full md:order-2 md:flex-1 md:max-w-xl">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  locale === "ne"
                    ? "सामान, ब्रान्ड, पसल वा शहर खोज्नुहोस् (चामल, तेल, भद्रपुर...)"
                    : "Search products, brands, stores or city (Jira Masino Rice, Sunflower Oil, Bhadrapur...)"
                }
                className="w-full rounded-xl border border-slate-300 bg-slate-50 py-2 pl-10 pr-4 text-xs font-medium text-slate-900 focus:border-brand-600 focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <div className="order-2 flex items-center gap-2 text-xs md:order-3">
            <button
              type="button"
              onClick={detectUserLocation}
              disabled={locatingGps}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 font-semibold ${
                customerCoords
                  ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              <MapPin className="h-3.5 w-3.5 text-brand-600" />
              <span>
                {locatingGps
                  ? "Locating..."
                  : customerCoords
                  ? "GPS Active"
                  : locale === "ne"
                  ? "मेरो स्थान"
                  : "Near Me"}
              </span>
            </button>
            <button
              type="button"
              onClick={toggleCalendarMode}
              className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
            >
              {calendarMode === "BS" ? "वि.सं." : "AD"}
            </button>
            <button
              type="button"
              onClick={() => setLocale(locale === "en" ? "ne" : "en")}
              className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
            >
              {locale === "en" ? "नेपाली" : "EN"}
            </button>
          </div>
        </div>

        {/* Category Pills + View Mode Strip */}
        <div className="border-t border-slate-100 bg-slate-50/70">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-2">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setSelectedCategory("ALL")}
                className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition ${
                  selectedCategory === "ALL"
                    ? "bg-brand-600 text-white"
                    : "bg-white border border-slate-200 text-slate-700 hover:border-brand-300"
                }`}
              >
                {locale === "ne" ? "सबै सामान" : "All Categories"}
              </button>
              {(marketplace?.categories ?? []).slice(0, 8).map((cat) => {
                const active = selectedCategory.toLowerCase() === cat.name.toLowerCase();
                return (
                  <button
                    key={cat.name}
                    type="button"
                    onClick={() => setSelectedCategory(active ? "ALL" : cat.name)}
                    className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition ${
                      active
                        ? "bg-brand-600 text-white"
                        : "bg-white border border-slate-200 text-slate-700 hover:border-brand-300"
                    }`}
                  >
                    {locale === "ne" && cat.nameNe ? cat.nameNe : cat.name}{" "}
                    <span className="opacity-70">({cat.count})</span>
                  </button>
                );
              })}
            </div>

            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-[11px]">
              {(
                [
                  { id: "ALL", label: "All" },
                  { id: "PRODUCTS", label: "Quick Products" },
                  { id: "STORES", label: "Stores & Map" },
                ] as const
              ).map((vm) => (
                <button
                  key={vm.id}
                  type="button"
                  onClick={() => setViewMode(vm.id)}
                  className={`rounded-md px-2.5 py-1 font-semibold ${
                    viewMode === vm.id ? "bg-slate-900 text-white" : "text-slate-600"
                  }`}
                >
                  {vm.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 space-y-8">
        {/* ================================================================ */}
        {/* SECTION A: LIVE NEPAL STREET MAP SHOP & DELIVERY LOCATOR         */}
        {/* ================================================================ */}
        {viewMode !== "PRODUCTS" && !isLoading && mapPins.length > 0 && (
          <section className="space-y-2.5">
            <OpenStreetMapStoreLocator
              pins={mapPins}
              locale={locale}
              customerCoords={customerCoords}
              onCustomerCoordsChange={(coords) => setCustomerCoords(coords)}
              onSelectShop={(pin) => navigate(`/store/${pin.slug}?branchId=${pin.branchId}`)}
              heightClass="h-[380px]"
            />
          </section>
        )}

        {/* ================================================================ */}
        {/* SECTION B: BLINKIT / DARAZ QUICK-COMMERCE PRODUCT DISCOVERY      */}
        {/* ================================================================ */}
        {viewMode !== "STORES" && (
          <section className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">
                  <Zap className="h-3 w-3" /> Express Neighbourhood Catalog
                </div>
                <h2 className="mt-1 text-lg font-extrabold text-slate-900">
                  {locale === "ne"
                    ? "तुरुन्तै किन्न सकिने दैनिक उपभोग्य सामानहरू"
                    : "Order Essentials Ready for Instant Delivery or Counter Pickup"}
                </h2>
              </div>
              <p className="text-xs text-slate-500">
                {marketplace?.totalAvailableProducts ?? 0} in-stock items with live branch pricing & instant online VAT billing
              </p>
            </div>

            {marketplaceLoading ? (
              <LoadingState message="Loading live in-stock products across local stores..." />
            ) : (marketplace?.products.length ?? 0) === 0 ? (
              <EmptyState
                title="No matching in-stock products"
                description="Try clearing the category or search filter."
              />
            ) : (
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                {marketplace!.products.map((p) => (
                  <div
                    key={`${p.branchId}-${p.id}`}
                    className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm transition hover:border-brand-400"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800 border border-emerald-200">
                          <Zap className="h-2.5 w-2.5" /> ~{p.etaMinutes} mins
                          {p.distanceKm !== null ? ` • ${p.distanceKm}km` : ""}
                        </span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                          {locale === "ne" && p.categoryNameNe ? p.categoryNameNe : p.categoryName}
                        </span>
                      </div>

                      <h3 className="mt-2 line-clamp-2 text-sm font-bold text-slate-900">
                        {locale === "ne" && p.nameNe ? p.nameNe : p.name}
                      </h3>
                      {p.brandName && (
                        <p className="text-[11px] text-slate-500">{p.brandName}</p>
                      )}

                      <button
                        type="button"
                        onClick={() => navigate(`/store/${p.storeSlug}?branchId=${p.branchId}`)}
                        className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-brand-700 hover:underline"
                      >
                        <Store className="h-3 w-3" />
                        <span className="truncate max-w-[170px]">
                          {locale === "ne" && p.storeNameNe ? p.storeNameNe : p.storeName}
                        </span>
                        <span className="text-slate-400">({p.city ?? "Nepal"})</span>
                      </button>
                    </div>

                    <div className="mt-3 flex items-end justify-between gap-2 border-t border-slate-100 pt-2.5">
                      <div>
                        <div className="text-base font-extrabold tabular-nums text-slate-900">
                          {money(p.sellingPricePaisa)}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          per {p.unitSymbol} •{" "}
                          {p.taxMode === "VAT_EXEMPT" ? "VAT Exempt" : "13% VAT"}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          navigate(
                            `/store/${p.storeSlug}?branchId=${encodeURIComponent(
                              p.branchId
                            )}&add=${encodeURIComponent(p.id)}`
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-brand-700"
                      >
                        <Plus className="h-3.5 w-3.5" /> ADD
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* ================================================================ */}
        {/* SECTION C: VERIFIED LOCAL SHOPS DIRECTORY                        */}
        {/* ================================================================ */}
        {viewMode !== "PRODUCTS" && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 className="text-lg font-extrabold text-slate-900">
                  {locale === "ne"
                    ? "प्रमाणित स्थानीय पसलहरू (Verified Stores)"
                    : "Shop Directly from Verified Neighbourhood Stores"}
                </h2>
                <p className="text-xs text-slate-500">
                  Click any shop pin on the street map above or open a store card below for full catalog, B2B wholesale pricing & Digital Khata.
                </p>
              </div>
            </div>

            {isLoading ? (
              <LoadingState message="Loading active Nepali storefronts & street map pins..." />
            ) : filtered.length === 0 ? (
              <EmptyState
                title="No matching stores found"
                description="Try searching a different city or store name."
              />
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {filtered.map((store) => (
                    <div
                      key={store.id}
                      className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 transition hover:border-brand-400"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="inline-block rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                                {store.businessType.replace(/_/g, " ")}
                          </span>
                          {typeof store.nearestDistanceKm === "number" && (
                            <span className="inline-block rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                              📍 {store.nearestDistanceKm} km away
                            </span>
                          )}
                        </div>
                        <h3 className="mt-1.5 text-base font-bold text-slate-900">
                          {locale === "ne" && store.nameNe ? store.nameNe : store.name}
                        </h3>
                        {store.nameNe && locale === "en" && (
                          <p className="text-xs text-slate-500">{store.nameNe}</p>
                        )}
                      </div>

                      <div className="shrink-0 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-right">
                        <div className="flex items-center justify-end gap-1 text-xs font-bold text-emerald-800">
                          <ShieldCheck className="h-3.5 w-3.5" />
                          <span>{store.trustScore.totalScore}/100</span>
                        </div>
                        <div className="text-[10px] text-emerald-700">
                          {store.trustScore.averageRating > 0
                            ? `★ ${store.trustScore.averageRating} (${store.reviewCount})`
                            : "Verified Store"}
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 space-y-1 text-xs text-slate-600">
                      <p className="flex items-center gap-1.5">
                        <MapPin className="h-3.5 w-3.5 text-slate-400" />
                        <span>
                          {store.address ? `${store.address}, ` : ""}
                          {store.city ?? "Nepal"}
                          {store.province ? ` (${store.province})` : ""}
                        </span>
                      </p>
                      <p className="flex items-center gap-1.5">
                        <Building2 className="h-3.5 w-3.5 text-slate-400" />
                        <span>
                          {store.branchCount} Branch{store.branchCount > 1 ? "es" : ""} •{" "}
                          {store.productCount} Products •{" "}
                          {store.vatRegistered ? `PAN/VAT ${store.panNumber}` : "PAN Registered"}
                        </span>
                      </p>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        <span className="inline-flex items-center gap-1 rounded bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-800 border border-sky-200">
                          <Truck className="h-3 w-3" /> Home Delivery Available
                        </span>
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 border border-emerald-200">
                          <Store className="h-3 w-3" /> Counter Pickup (OTP)
                        </span>
                      </div>
                    </div>

                    {store.featuredProducts && store.featuredProducts.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {store.featuredProducts.slice(0, 3).map((fp) => (
                          <span
                            key={fp.id}
                            className="rounded-md bg-slate-50 border border-slate-200 px-2 py-0.5 text-[10px] text-slate-600"
                          >
                            {locale === "ne" && fp.nameNe ? fp.nameNe : fp.name} ·{" "}
                            <strong className="text-slate-800">{money(fp.sellingPricePaisa)}</strong>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3.5">
                    <div className="flex flex-wrap gap-1">
                      {store.branches.map((b) => (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => navigate(`/store/${store.slug}?branchId=${b.id}`)}
                          title={`Open ${b.name} inventory`}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-700 hover:border-brand-400 hover:bg-brand-50"
                        >
                          <MapPin className="h-2.5 w-2.5 text-brand-600" />
                          <span>{b.city || b.name}</span>
                          {typeof b.distanceKm === "number" && (
                            <span className="text-emerald-700">({b.distanceKm}km)</span>
                          )}
                        </button>
                      ))}
                    </div>
                    <button
                      onClick={() => navigate(`/store/${store.slug}`)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700"
                    >
                      <ShoppingBag className="h-3.5 w-3.5" />
                      {locale === "ne" ? "पसल खोल्नुहोस्" : "Open Store & Order"}
                    </button>
                  </div>
                </div>
              ))}
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}

// ============================================================================
// 2. INDIVIDUAL STOREFRONT & CUSTOMER PORTAL (/store/:slug)
// ============================================================================
interface StorefrontProduct {
  id: string;
  sku: string;
  barcode?: string | null;
  name: string;
  nameNe?: string | null;
  categoryId: string;
  categoryName: string;
  categoryNameNe?: string | null;
  brandName?: string | null;
  unitSymbol: string;
  sellingPricePaisa: number;
  wholesalePricePaisa: number;
  wholesaleMinQtyMilli: number;
  weightGrams: number;
  taxMode: TaxMode;
  isFavorite: boolean;
  availableQtyMilli: number;
}

interface StorefrontPayload {
  store: {
    id: string;
    slug: string;
    name: string;
    nameNe?: string | null;
    businessType: string;
    panNumber?: string | null;
    vatRegistered: boolean;
    phone?: string | null;
    address?: string | null;
    city?: string | null;
    province?: string | null;
    footerNote?: string | null;
  };
  activeBranch: {
    id: string;
    code: string;
    name: string;
    nameNe?: string | null;
    city?: string | null;
    address?: string | null;
    phone?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    deliveryRadiusKm?: number;
    deliveryAvailable?: boolean;
    pickupAvailable?: boolean;
  };
  branches: Array<{
    id: string;
    code: string;
    name: string;
    nameNe?: string | null;
    city?: string | null;
    address?: string | null;
    phone?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    deliveryRadiusKm?: number;
    deliveryAvailable?: boolean;
    pickupAvailable?: boolean;
    isMain: boolean;
  }>;
  categories: Array<{ id: string; name: string; nameNe?: string | null }>;
  products: StorefrontProduct[];
  reviews: Array<{
    id: string;
    reviewerName: string;
    rating: number;
    comment: string;
    verifiedPurchase: boolean;
    invoiceNumber?: string | null;
    businessResponse?: string | null;
    createdAt: string;
  }>;
  trustScore: {
    totalScore: number;
    averageRating: number;
    breakdown: {
      ratingComponent: number;
      verifiedComponent: number;
      complianceComponent: number;
      responseComponent: number;
    };
  };
  demoCustomers: Array<{
    name: string;
    nameNe?: string | null;
    email?: string | null;
    phone: string;
    customerGroup: string;
  }>;
}

interface CustomerProfileResponse {
  customer: {
    id: string;
    name: string;
    nameNe?: string | null;
    phone: string;
    address?: string | null;
    customerGroup: string;
    loyaltyPoints: number;
    creditLimitPaisa: number;
    currentBalancePaisa: number;
  };
  pickupOrders: Array<{
    id: string;
    orderNumber: string;
    fulfillmentType?: "PICKUP" | "DELIVERY";
    deliveryAddress?: string | null;
    deliveryLat?: number | null;
    deliveryLng?: number | null;
    status: string;
    paymentStatus: string;
    scheduledPickupAt: string;
    pickupOtpCode: string;
    totalAmountPaisa: number;
    invoiceId?: string | null;
    invoiceSummary?: {
      id: string;
      invoiceNumber: string;
      status: string;
      grandTotalPaisa: number;
    } | null;
    notes?: string | null;
    createdAt: string;
    branch: {
      name: string;
      city?: string | null;
      address?: string | null;
      latitude?: number | null;
      longitude?: number | null;
    };
    items: Array<{ id: string; productName: string; qtyMilli: number; unitPricePaisa: number; lineTotalPaisa: number }>;
  }>;
  wholesaleOrders: Array<{
    id: string;
    orderNumber: string;
    status: string;
    deliveryMode: string;
    totalAmountPaisa: number;
    createdAt: string;
    items: Array<{ id: string; productName: string; qtyMilli: number; lineTotalPaisa: number }>;
  }>;
  invoices: Array<PrintableInvoiceData & { status: string }>;
  khataLedger: Array<{
    id: string;
    entryType: string;
    debitPaisa: number;
    creditPaisa: number;
    runningBalancePaisa: number;
    referenceNumber?: string | null;
    narration: string;
    createdAt: string;
  }>;
}

const ORDER_STEPS = ["PENDING", "CONFIRMED", "PREPARING", "READY", "COLLECTED"] as const;

export function CustomerStorefrontPage() {
  const { slug = "koshi-himalayan-mart" } = useParams<{ slug: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { money, date } = useFormatters();
  const locale = useAppStore((s) => s.locale);
  const setLocale = useAppStore((s) => s.setLocale);
  const calendarMode = useAppStore((s) => s.calendarMode);
  const toggleCalendarMode = useAppStore((s) => s.toggleCalendarMode);
  const addToast = useAppStore((s) => s.addToast);

  const storageKey = `vyaparos_customer_jwt_${slug}`;
  const [customerToken, setCustomerToken] = useState<string | null>(() =>
    localStorage.getItem(storageKey)
  );

  const branchParam = searchParams.get("branchId") ?? "";
  const [selectedBranchId, setSelectedBranchId] = useState<string>(branchParam);
  const [showStoreMap, setShowStoreMap] = useState<boolean>(false);
  const [customerMapCoords, setCustomerMapCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [deliveryPin, setDeliveryPin] = useState<{ lat: number; lng: number } | null>(null);

  useEffect(() => {
    if (branchParam && branchParam !== selectedBranchId) {
      setSelectedBranchId(branchParam);
    }
  }, [branchParam]);
  const [activeTab, setActiveTab] = useState<
    "SHOP" | "ORDERS" | "KHATA" | "WHOLESALE" | "REVIEWS"
  >("SHOP");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategoryId, setSelectedCategoryId] = useState("ALL");
  const [scannerOpen, setScannerOpen] = useState(false);

  // Shopping Cart: productId -> qtyMilli
  const [cart, setCart] = useState<Record<string, number>>({});
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [fulfillmentType, setFulfillmentType] = useState<"PICKUP" | "DELIVERY">("PICKUP");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [orderNotes, setOrderNotes] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<
    "PAY_AT_PICKUP" | "QR_FONEPAY" | "WALLET_ESEWA" | "WALLET_KHALTI"
  >("PAY_AT_PICKUP");
  const [checkoutQr, setCheckoutQr] = useState<{
    provider: string;
    sessionReference: string;
    qrPayload: string;
    warningBanner: string;
    verified: boolean;
  } | null>(null);
  const [placingOrder, setPlacingOrder] = useState(false);
  const [loadingOrderBill, setLoadingOrderBill] = useState<string | null>(null);
  const [confirmedOrderModal, setConfirmedOrderModal] = useState<{
    orderNumber: string;
    pickupOtpCode: string;
    totalAmountPaisa: number;
    branchName: string;
    scheduledPickupAt: string;
    customerPhone: string;
    onlineBill?: PrintableInvoiceData;
  } | null>(null);

  // Customer Email OTP Auth Modal / Inline State
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authEmail, setAuthEmail] = useState("");
  const [authPhone, setAuthPhone] = useState("");
  const [authName, setAuthName] = useState("");
  const [otpStep, setOtpStep] = useState<"EMAIL" | "OTP">("EMAIL");
  const [enteredOtp, setEnteredOtp] = useState("");
  const [existingCustFlag, setExistingCustFlag] = useState(true);
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [attemptsRemaining, setAttemptsRemaining] = useState<number | null>(null);
  const [otpErrorMsg, setOtpErrorMsg] = useState<string | null>(null);
  const [devMailPreviewUrl, setDevMailPreviewUrl] = useState<string | null>(null);
  const [otpSubmitting, setOtpSubmitting] = useState(false);

  useEffect(() => {
    if (otpCooldown <= 0) return;
    const t = setInterval(() => {
      setOtpCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(t);
  }, [otpCooldown]);

  // Cancel Order Confirm & Guest Order Tracking
  const [cancelTargetId, setCancelTargetId] = useState<string | null>(null);
  const [guestTrackOrderNo, setGuestTrackOrderNo] = useState("");
  const [guestTrackPhone, setGuestTrackPhone] = useState("");
  const [guestTrackedOrder, setGuestTrackedOrder] = useState<
    CustomerProfileResponse["pickupOrders"][number] | null
  >(null);
  const [expandedMapOrderId, setExpandedMapOrderId] = useState<string | null>(null);

  // Invoice Print Modal
  const [viewingInvoice, setViewingInvoice] = useState<PrintableInvoiceData | null>(null);

  // Khata Online Repayment Modal
  const [repayModalOpen, setRepayModalOpen] = useState(false);
  const [repayRupees, setRepayRupees] = useState("");
  const [repayProvider, setRepayProvider] = useState<"FONEPAY" | "ESEWA" | "KHALTI">("FONEPAY");
  const [repayQr, setRepayQr] = useState<{
    sessionReference: string;
    qrPayload: string;
    warningBanner: string;
    verified: boolean;
  } | null>(null);

  // Wholesale Quick-Order Quantities: productId -> whole packs
  const [wholesaleDraft, setWholesaleDraft] = useState<Record<string, number>>({});
  const [wholesaleAddress, setWholesaleAddress] = useState("");
  const [wholesaleNotes, setWholesaleNotes] = useState("");

  // Review Form
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState("");
  const [reviewInvoiceNo, setReviewInvoiceNo] = useState("");

  useEffect(() => {
    setCustomerToken(localStorage.getItem(storageKey));
  }, [storageKey]);

  const { data: storefront, isLoading } = useQuery({
    queryKey: ["storefront-detail", slug, selectedBranchId],
    queryFn: () =>
      storefrontFetch<StorefrontPayload>(
        `/storefront/stores/${slug}${selectedBranchId ? `?branchId=${selectedBranchId}` : ""}`
      ),
  });

  const { data: directoryStores } = useQuery({
    queryKey: ["storefront-directory", customerMapCoords?.lat, customerMapCoords?.lng],
    queryFn: () =>
      storefrontFetch<StoreSummary[]>(
        `/storefront/stores${
          customerMapCoords ? `?lat=${customerMapCoords.lat}&lng=${customerMapCoords.lng}` : ""
        }`
      ),
    enabled: showStoreMap,
  });

  const inStoreMapPins = useMemo<ShopMapPin[]>(() => {
    if (directoryStores && directoryStores.length > 0) {
      const pins: ShopMapPin[] = [];
      for (const st of directoryStores) {
        for (const b of st.branches) {
          if (typeof b.latitude === "number" && typeof b.longitude === "number") {
            pins.push({
              storeId: st.id,
              slug: st.slug,
              storeName: st.name,
              storeNameNe: st.nameNe,
              branchId: b.id,
              branchCode: b.code,
              branchName: b.name,
              branchNameNe: b.nameNe,
              city: b.city ?? st.city ?? "Nepal",
              address: b.address ?? st.address,
              phone: b.phone ?? st.phone,
              latitude: b.latitude,
              longitude: b.longitude,
              deliveryRadiusKm: b.deliveryRadiusKm ?? 10,
              deliveryAvailable: b.deliveryAvailable ?? true,
              pickupAvailable: b.pickupAvailable ?? true,
              productCount: st.productCount,
              trustScore: st.trustScore.totalScore,
            });
          }
        }
      }
      return pins;
    }
    if (!storefront) return [];
    return storefront.branches
      .filter((b) => typeof b.latitude === "number" && typeof b.longitude === "number")
      .map((b) => ({
        storeId: storefront.store.id,
        slug: storefront.store.slug,
        storeName: storefront.store.name,
        storeNameNe: storefront.store.nameNe,
        branchId: b.id,
        branchCode: b.code,
        branchName: b.name,
        branchNameNe: b.nameNe,
        city: b.city ?? storefront.store.city ?? "Nepal",
        address: b.address ?? storefront.store.address,
        phone: b.phone ?? storefront.store.phone,
        latitude: b.latitude!,
        longitude: b.longitude!,
        deliveryRadiusKm: b.deliveryRadiusKm ?? 10,
        deliveryAvailable: b.deliveryAvailable ?? true,
        pickupAvailable: b.pickupAvailable ?? true,
        productCount: storefront.products.length,
        trustScore: storefront.trustScore.totalScore,
      }));
  }, [directoryStores, storefront]);

  useEffect(() => {
    if (storefront && !selectedBranchId) {
      setSelectedBranchId(storefront.activeBranch.id);
    }
  }, [storefront, selectedBranchId]);

  const {
    data: meData,
    isLoading: meLoading,
    refetch: refetchMe,
  } = useQuery({
    queryKey: ["storefront-me", slug, customerToken],
    queryFn: () =>
      storefrontFetch<CustomerProfileResponse>(`/storefront/stores/${slug}/me`, {
        customerToken,
      }),
    enabled: Boolean(customerToken),
    retry: false,
  });

  useEffect(() => {
    if (meData?.customer) {
      setCustomerName((prev) => prev || meData.customer.name);
      setCustomerPhone((prev) => prev || meData.customer.phone);
      setDeliveryAddress((prev) => prev || meData.customer.address || "");
      setWholesaleAddress((prev) => prev || meData.customer.address || "");
    }
  }, [meData]);

  const productMap = useMemo(() => {
    const m = new Map<string, StorefrontProduct>();
    for (const p of storefront?.products ?? []) m.set(p.id, p);
    return m;
  }, [storefront?.products]);

  // Support quick "+ ADD" jump from Consumer Marketplace Home (?add=<productId>)
  useEffect(() => {
    const addProductId = searchParams.get("add");
    if (!addProductId || !storefront) return;
    const prod = productMap.get(addProductId);
    if (prod && prod.availableQtyMilli >= 1000) {
      setCart((prev) => ({
        ...prev,
        [prod.id]: Math.min(prod.availableQtyMilli, (prev[prod.id] ?? 0) + 1000),
      }));
      addToast({
        type: "success",
        title: `Added ${prod.name} to Basket`,
        message: "Proceed to checkout or add more items from this store.",
      });
      setCheckoutOpen(true);
    }
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete("add");
    setSearchParams(nextParams, { replace: true });
  }, [storefront, productMap, searchParams, setSearchParams, addToast]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (storefront?.products ?? []).filter((p) => {
      if (selectedCategoryId !== "ALL" && p.categoryId !== selectedCategoryId) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.nameNe && p.nameNe.toLowerCase().includes(q)) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode && p.barcode.includes(q))
      );
    });
  }, [storefront?.products, selectedCategoryId, searchQuery]);

  const cartEntries = useMemo(() => {
    return Object.entries(cart)
      .filter(([, qtyMilli]) => qtyMilli > 0)
      .map(([productId, qtyMilli]) => {
        const product = productMap.get(productId);
        return product ? { product, qtyMilli } : null;
      })
      .filter((x): x is { product: StorefrontProduct; qtyMilli: number } => Boolean(x));
  }, [cart, productMap]);

  const cartTotals = useMemo(() => {
    return calculateInvoiceTotals(
      cartEntries.map((e) => ({
        productId: e.product.id,
        qtyMilli: e.qtyMilli,
        unitPricePaisa: e.product.sellingPricePaisa,
        taxMode: e.product.taxMode,
      })),
      0
    );
  }, [cartEntries]);

  function updateCartQty(product: StorefrontProduct, nextMilli: number) {
    setCheckoutQr(null);
    if (nextMilli <= 0) {
      setCart((prev) => {
        const copy = { ...prev };
        delete copy[product.id];
        return copy;
      });
      return;
    }
    if (nextMilli > product.availableQtyMilli) {
      addToast({
        type: "warning",
        title: "Branch Stock Limit Reached",
        message: `Only ${formatQtyMilli(product.availableQtyMilli, product.unitSymbol)} available at this branch.`,
      });
      return;
    }
    setCart((prev) => ({ ...prev, [product.id]: nextMilli }));
  }

  function handleBarcodeDetected(code: string) {
    const match = (storefront?.products ?? []).find(
      (p) => p.barcode === code || p.sku.toLowerCase() === code.toLowerCase()
    );
    if (match) {
      updateCartQty(match, (cart[match.id] ?? 0) + 1000);
      addToast({ type: "success", title: `Added ${match.name}` });
    } else {
      setSearchQuery(code);
      addToast({ type: "info", title: "Searched Scanned Code", message: code });
    }
  }

  async function requestCustomerOtp(targetEmail?: string) {
    const em = (targetEmail ?? authEmail).trim().toLowerCase();
    setOtpErrorMsg(null);
    setAttemptsRemaining(null);
    setDevMailPreviewUrl(null);
    setOtpSubmitting(true);
    try {
      const res = await storefrontFetch<{
        email: string;
        isExistingCustomer?: boolean;
        existingName?: string | null;
        resendCooldownSeconds?: number;
        devMailPreviewUrl?: string;
      }>(`/storefront/stores/${slug}/auth/request-otp`, {
        method: "POST",
        body: { email: em },
      });
      setAuthEmail(res.email);
      setExistingCustFlag(Boolean(res.isExistingCustomer));
      if (res.existingName) setAuthName(res.existingName);
      if (res.devMailPreviewUrl) setDevMailPreviewUrl(res.devMailPreviewUrl);
      setEnteredOtp("");
      setOtpCooldown(res.resendCooldownSeconds ?? 60);
      setOtpStep("OTP");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Check email address / इमेल ठेगाना जाँच गर्नुहोस्";
      if (err instanceof StorefrontApiError && typeof err.details?.retryAfterSeconds === "number") {
        setOtpCooldown(err.details.retryAfterSeconds);
      }
      setOtpErrorMsg(msg);
      addToast({
        type: "error",
        title: "OTP Request Failed",
        message: msg,
      });
    } finally {
      setOtpSubmitting(false);
    }
  }

  async function verifyCustomerOtp(e: React.FormEvent) {
    e.preventDefault();
    setOtpErrorMsg(null);
    setOtpSubmitting(true);
    try {
      const res = await storefrontFetch<{
        customerToken: string;
        customer: { name: string; phone: string; email?: string | null };
      }>(`/storefront/stores/${slug}/auth/verify-otp`, {
        method: "POST",
        body: {
          email: authEmail,
          otpCode: enteredOtp.trim(),
          name: authName.trim() || undefined,
          phone: authPhone.trim() || undefined,
        },
      });
      localStorage.setItem(storageKey, res.customerToken);
      setCustomerToken(res.customerToken);
      setAuthModalOpen(false);
      setOtpStep("EMAIL");
      setEnteredOtp("");
      setAttemptsRemaining(null);
      addToast({
        type: "success",
        title: `Welcome, ${res.customer.name}!`,
        message: "Your orders, invoices & Digital Khata are now unlocked.",
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Invalid OTP / गलत कोड";
      if (err instanceof StorefrontApiError && typeof err.details?.attemptsRemaining === "number") {
        setAttemptsRemaining(err.details.attemptsRemaining);
      }
      setOtpErrorMsg(msg);
      addToast({
        type: "error",
        title: "Verification Failed",
        message: msg,
      });
    } finally {
      setOtpSubmitting(false);
    }
  }

  function signOutCustomer() {
    localStorage.removeItem(storageKey);
    setCustomerToken(null);
    addToast({ type: "info", title: "Signed out of Customer Account" });
  }

  async function initiateCheckoutDynamicQr(provider: "FONEPAY" | "ESEWA" | "KHALTI") {
    const res = await storefrontFetch<{
      provider: string;
      sessionReference: string;
      qrPayload: string;
      warningBanner: string;
    }>(`/storefront/stores/${slug}/qr/initiate`, {
      method: "POST",
      body: { provider, amountPaisa: cartTotals.grandTotalPaisa },
    });
    setCheckoutQr({ ...res, verified: false });
  }

  async function verifyCheckoutDynamicQr() {
    if (!checkoutQr) return;
    await storefrontFetch(`/storefront/stores/${slug}/qr/verify`, {
      method: "POST",
      body: {
        sessionReference: checkoutQr.sessionReference,
        provider: checkoutQr.provider,
        amountPaisa: cartTotals.grandTotalPaisa,
      },
    });
    setCheckoutQr({ ...checkoutQr, verified: true });
    addToast({ type: "success", title: "Sandbox QR Payment Confirmed" });
  }

  async function handlePlaceOrder(e: React.FormEvent) {
    e.preventDefault();
    if (cartEntries.length === 0 || !storefront) return;
    if (paymentMethod !== "PAY_AT_PICKUP" && !checkoutQr?.verified) {
      addToast({
        type: "error",
        title: "Verify Dynamic QR First",
        message: "Generate and click 'Verify Sandbox Callback' before placing a prepaid QR order.",
      });
      return;
    }

    setPlacingOrder(true);
    try {
      const created = await storefrontFetch<{
        orderNumber: string;
        pickupOtpCode: string;
        totalAmountPaisa: number;
        scheduledPickupAt: string;
        branch: { name: string };
        onlineBill?: PrintableInvoiceData;
      }>(`/storefront/stores/${slug}/orders`, {
        method: "POST",
        customerToken,
        body: {
          branchId: selectedBranchId || storefront.activeBranch.id,
          customerName,
          customerPhone,
          customerEmail: customerEmail.trim() || undefined,
          fulfillmentType,
          deliveryAddress: fulfillmentType === "DELIVERY" ? deliveryAddress : undefined,
          deliveryLat: fulfillmentType === "DELIVERY" && deliveryPin ? deliveryPin.lat : undefined,
          deliveryLng: fulfillmentType === "DELIVERY" && deliveryPin ? deliveryPin.lng : undefined,
          paymentMethod,
          verifiedQrRef: checkoutQr?.verified ? checkoutQr.sessionReference : undefined,
          notes: orderNotes,
          items: cartEntries.map((item) => ({
            productId: item.product.id,
            qtyMilli: item.qtyMilli,
          })),
        },
      });

      setCart({});
      setCheckoutOpen(false);
      setCheckoutQr(null);
      setConfirmedOrderModal({
        orderNumber: created.orderNumber,
        pickupOtpCode: created.pickupOtpCode,
        totalAmountPaisa: created.totalAmountPaisa,
        branchName: created.branch.name,
        scheduledPickupAt: created.scheduledPickupAt,
        customerPhone: customerPhone.replace(/\s|-/g, "").trim(),
        onlineBill: created.onlineBill,
      });
      queryClient.invalidateQueries({ queryKey: ["storefront-detail", slug] });
      if (customerToken) refetchMe();
    } catch (err) {
      addToast({
        type: "error",
        title: "Order Failed",
        message: err instanceof Error ? err.message : "Could not place order",
      });
    } finally {
      setPlacingOrder(false);
    }
  }

  async function openCustomerOrderBill(orderNumber: string, fallbackPhone?: string) {
    setLoadingOrderBill(orderNumber);
    try {
      const cleanPhone = (fallbackPhone ?? meData?.customer.phone ?? customerPhone)
        .replace(/\s|-/g, "")
        .trim();
      const qs = cleanPhone ? `?phone=${encodeURIComponent(cleanPhone)}` : "";
      const bill = await storefrontFetch<PrintableInvoiceData>(
        `/storefront/stores/${slug}/orders/${encodeURIComponent(orderNumber)}/bill${qs}`,
        { customerToken }
      );
      setViewingInvoice(bill);
    } catch (err) {
      addToast({
        type: "error",
        title: "Could Not Open Online Bill",
        message: err instanceof Error ? err.message : "Unable to load bill",
      });
    } finally {
      setLoadingOrderBill(null);
    }
  }

  async function handleCancelOrder() {
    if (!cancelTargetId || !customerToken) return;
    try {
      await storefrontFetch(`/storefront/stores/${slug}/orders/${cancelTargetId}/cancel`, {
        method: "POST",
        customerToken,
        body: {},
      });
      setCancelTargetId(null);
      refetchMe();
      queryClient.invalidateQueries({ queryKey: ["storefront-detail", slug] });
      addToast({ type: "success", title: "Order Cancelled & Stock Released" });
    } catch (err) {
      addToast({
        type: "error",
        title: "Cannot Cancel Order",
        message: err instanceof Error ? err.message : "Failed to cancel",
      });
    }
  }

  async function initiateKhataRepayQr() {
    const amt = rupeesToPaisa(repayRupees || "0");
    if (amt <= 0) {
      addToast({ type: "error", title: "Enter Valid Repayment Amount" });
      return;
    }
    const res = await storefrontFetch<{
      sessionReference: string;
      qrPayload: string;
      warningBanner: string;
    }>(`/storefront/stores/${slug}/qr/initiate`, {
      method: "POST",
      body: { provider: repayProvider, amountPaisa: amt },
    });
    setRepayQr({ ...res, verified: false });
  }

  async function verifyAndSubmitKhataRepay() {
    if (!repayQr || !customerToken) return;
    const amt = rupeesToPaisa(repayRupees || "0");
    try {
      await storefrontFetch(`/storefront/stores/${slug}/qr/verify`, {
        method: "POST",
        body: {
          sessionReference: repayQr.sessionReference,
          provider: repayProvider,
          amountPaisa: amt,
        },
      });
      const settled = await storefrontFetch<{
        newBalancePaisa: number;
        bonusLoyaltyPoints: number;
      }>(`/storefront/stores/${slug}/khata/repay`, {
        method: "POST",
        customerToken,
        body: {
          amountPaisa: amt,
          provider: repayProvider,
          verifiedQrRef: repayQr.sessionReference,
        },
      });
      setRepayModalOpen(false);
      setRepayQr(null);
      setRepayRupees("");
      refetchMe();
      addToast({
        type: "success",
        title: "Khata Payment Posted!",
        message: `Earned +${settled.bonusLoyaltyPoints} Loyalty Points. New balance: ${money(settled.newBalancePaisa)}`,
      });
    } catch (err) {
      addToast({
        type: "error",
        title: "Repayment Failed",
        message: err instanceof Error ? err.message : "Could not settle Khata",
      });
    }
  }

  async function handleSubmitWholesaleOrder(e: React.FormEvent) {
    e.preventDefault();
    if (!customerToken) {
      setAuthModalOpen(true);
      return;
    }
    const items = Object.entries(wholesaleDraft)
      .filter(([, qty]) => qty > 0)
      .map(([productId, qty]) => ({ productId, qtyMilli: qty * 1000 }));
    if (items.length === 0) {
      addToast({ type: "warning", title: "Enter Quantity for at Least 1 Bulk Item" });
      return;
    }
    try {
      const res = await storefrontFetch<{ orderNumber: string }>(
        `/storefront/stores/${slug}/wholesale-orders`,
        {
          method: "POST",
          customerToken,
          body: {
            branchId: selectedBranchId,
            deliveryMode: wholesaleAddress.trim() ? "DELIVERY" : "PICKUP",
            deliveryAddress: wholesaleAddress,
            notes: wholesaleNotes,
            items,
          },
        }
      );
      setWholesaleDraft({});
      refetchMe();
      addToast({
        type: "success",
        title: `B2B Order ${res.orderNumber} Submitted!`,
        message: "Sent to merchant's Wholesale Approval Queue.",
      });
      setActiveTab("ORDERS");
    } catch (err) {
      addToast({
        type: "error",
        title: "Wholesale Order Failed",
        message: err instanceof Error ? err.message : "Could not submit order",
      });
    }
  }

  async function handleSubmitReview(e: React.FormEvent) {
    e.preventDefault();
    if (!customerToken) {
      setAuthModalOpen(true);
      return;
    }
    try {
      await storefrontFetch(`/storefront/stores/${slug}/reviews`, {
        method: "POST",
        customerToken,
        body: {
          rating: reviewRating,
          comment: reviewComment,
          invoiceNumber: reviewInvoiceNo || undefined,
        },
      });
      setReviewComment("");
      setReviewInvoiceNo("");
      queryClient.invalidateQueries({ queryKey: ["storefront-detail", slug] });
      refetchMe();
      addToast({
        type: "success",
        title: "Thank You for Your Review!",
        message: "Store Trust Score updated automatically.",
      });
    } catch (err) {
      addToast({
        type: "error",
        title: "Review Failed",
        message: err instanceof Error ? err.message : "Could not post review",
      });
    }
  }

  if (isLoading || !storefront) {
    return (
      <div className="min-h-screen bg-slate-50 p-8">
        <LoadingState message="Opening Nepali Storefront..." />
      </div>
    );
  }

  const CustomerSignInPrompt = () => (
    <div className="rounded-xl border border-slate-200 bg-white p-6 max-w-xl mx-auto space-y-4">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
          <ShieldCheck className="h-5 w-5" />
        </div>
        <div>
          <h3 className="text-base font-bold text-slate-900">
            {locale === "ne"
              ? "इमेल ६-अंकको OTP बाट आफ्नो ग्राहक खाता खोल्नुहोस्"
              : "Verify Your Email with a 6-Digit Code to View Orders, Bills & Khata"}
          </h3>
          <p className="text-xs text-slate-500">
            Protected by HMAC Email OTP so only you can view your personal Digital Khata ledger, tax invoices, and pickup codes.
          </p>
        </div>
      </div>

      {import.meta.env.VITE_DEMO_MODE === "true" && storefront.demoCustomers.length > 0 && (
        <div className="rounded-lg border border-brand-200 bg-brand-50/50 p-3 space-y-2">
          <p className="text-[11px] font-semibold text-brand-900">
            Demo Seeded Customer Accounts:
          </p>
          <div className="flex flex-wrap gap-1.5">
            {storefront.demoCustomers.map((dc) => (
              <button
                key={dc.phone}
                type="button"
                onClick={() => {
                  setAuthModalOpen(true);
                  if (dc.email) {
                    requestCustomerOtp(dc.email);
                  }
                }}
                className="rounded-md border border-brand-300 bg-white px-2.5 py-1 text-xs font-medium text-brand-800 hover:bg-brand-100"
              >
                {dc.name} ({dc.email ?? dc.phone})
              </button>
            ))}
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setAuthModalOpen(true)}
        className="min-h-[44px] w-full rounded-lg bg-brand-600 py-2.5 text-xs font-semibold text-white hover:bg-brand-700"
      >
        Sign In / Register with Email OTP (इमेल लगइन)
      </button>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pb-20">
      {/* Top Storefront Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-7xl px-4 py-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Link
                to="/"
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Marketplace
              </Link>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-base font-bold text-slate-900">
                    {locale === "ne" && storefront.store.nameNe
                      ? storefront.store.nameNe
                      : storefront.store.name}
                  </h1>
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                    <ShieldCheck className="h-3 w-3" /> Trust {storefront.trustScore.totalScore}/100
                  </span>
                </div>
                <p className="text-[11px] text-slate-500">
                  {storefront.activeBranch.name} •{" "}
                  {storefront.store.vatRegistered
                    ? `PAN/VAT: ${storefront.store.panNumber}`
                    : "Verified Local Store"}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              {/* Branch Switcher */}
              <select
                value={selectedBranchId}
                onChange={(e) => {
                  setSelectedBranchId(e.target.value);
                  setCart({});
                }}
                aria-label="Select Store Branch"
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium"
              >
                {storefront.branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    📍 {b.name} ({b.city ?? "Nepal"})
                  </option>
                ))}
              </select>

              <button
                onClick={toggleCalendarMode}
                className="rounded-md border border-slate-200 px-2 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
              >
                {calendarMode === "BS" ? "BS" : "AD"}
              </button>
              <button
                onClick={() => setLocale(locale === "en" ? "ne" : "en")}
                className="rounded-md border border-slate-200 px-2 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
              >
                {locale === "en" ? "नेपाली" : "EN"}
              </button>

              {meData?.customer ? (
                <div className="flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-emerald-900">
                  <UserCheck className="h-3.5 w-3.5 text-emerald-700" />
                  <span className="font-semibold">{meData.customer.name}</span>
                  <span className="rounded bg-emerald-200/70 px-1.5 py-0.5 text-[10px] font-bold">
                    {meData.customer.loyaltyPoints} pts
                  </span>
                  <button
                    onClick={signOutCustomer}
                    className="ml-1 text-[10px] text-slate-500 underline hover:text-red-600"
                  >
                    Exit
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => setAuthModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <Phone className="h-3.5 w-3.5 text-brand-600" /> Customer Login (OTP)
                </button>
              )}

              <button
                onClick={() => setCheckoutOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 font-semibold text-white hover:bg-brand-700"
              >
                <ShoppingCart className="h-3.5 w-3.5" />
                <span>Cart ({cartEntries.length})</span>
                {cartTotals.grandTotalPaisa > 0 && (
                  <span className="tabular-nums">• {money(cartTotals.grandTotalPaisa)}</span>
                )}
              </button>
            </div>
          </div>

          {/* 5 Customer Feature Tabs */}
          <nav className="flex gap-1 overflow-x-auto pt-1">
            {(
              [
                {
                  id: "SHOP",
                  icon: ShoppingBag,
                  label: locale === "ne" ? "किनमेल र अर्डर" : "Shop & Order",
                },
                {
                  id: "ORDERS",
                  icon: Clock,
                  label:
                    locale === "ne"
                      ? `मेरा अर्डर (${meData?.pickupOrders.length ?? 0})`
                      : `Track Orders (${meData?.pickupOrders.length ?? 0})`,
                },
                {
                  id: "KHATA",
                  icon: BookOpen,
                  label:
                    locale === "ne"
                      ? "मेरा बिल र उधारो खाता"
                      : "My Bills, Khata & Loyalty",
                },
                {
                  id: "WHOLESALE",
                  icon: Scale,
                  label: locale === "ne" ? "थोक अर्डर (B2B)" : "Bulk / Wholesale Order",
                },
                {
                  id: "REVIEWS",
                  icon: Star,
                  label:
                    locale === "ne"
                      ? `समीक्षा (${storefront.reviews.length})`
                      : `Reviews & Trust (${storefront.reviews.length})`,
                },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => setActiveTab(t.id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                    active
                      ? "bg-brand-600 text-white"
                      : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6">
        {/* ================================================================ */}
        {/* TAB 1: SHOP & ORDER CATALOG                                      */}
        {/* ================================================================ */}
        {activeTab === "SHOP" && (
          <div className="space-y-4">
            {/* Fulfillment Mode (Deliver vs Pickup) + OpenStreetMap Shop Locator Toggle */}
            <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                  <MapPin className="h-4 w-4 text-brand-600" />
                  <span>
                    {storefront.activeBranch.name} —{" "}
                    <span className="text-slate-500">
                      {storefront.activeBranch.address || storefront.activeBranch.city || "Nepal"}
                    </span>
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setShowStoreMap((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                    showStoreMap
                      ? "border-brand-600 bg-brand-600 text-white"
                      : "border-brand-200 bg-brand-50 text-brand-700 hover:bg-brand-100"
                  }`}
                >
                  <MapPin className="h-3.5 w-3.5" />
                  {showStoreMap
                    ? locale === "ne"
                      ? "नक्सा लुकाउनुहोस्"
                      : "Hide OpenStreetMap"
                    : locale === "ne"
                    ? "OpenStreetMap मा पसल हेर्नुहोस् / फेर्नुहोस्"
                    : "Locate / Switch Shop on OpenStreetMap"}
                </button>
              </div>

              {/* Instant Deliver vs Pickup Option right at top of Shop! */}
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setFulfillmentType("DELIVERY")}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-semibold transition ${
                    fulfillmentType === "DELIVERY"
                      ? "bg-white text-brand-700 shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <Truck className="h-3.5 w-3.5" />
                  {locale === "ne" ? "होम डेलिभरी" : "Home Delivery"}
                </button>
                <button
                  type="button"
                  onClick={() => setFulfillmentType("PICKUP")}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-semibold transition ${
                    fulfillmentType === "PICKUP"
                      ? "bg-white text-emerald-700 shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <Store className="h-3.5 w-3.5" />
                  {locale === "ne" ? "पसलबाट पिकअप (OTP)" : "Store Pickup (OTP)"}
                </button>
              </div>
            </div>

            {showStoreMap && (
              <OpenStreetMapStoreLocator
                pins={inStoreMapPins}
                locale={locale}
                activeBranchId={storefront.activeBranch.id}
                customerCoords={customerMapCoords}
                onCustomerCoordsChange={(coords) => {
                  setCustomerMapCoords(coords);
                  setDeliveryPin((prev) => prev ?? coords);
                }}
                onSelectShop={(pin) => {
                  if (pin.slug === slug) {
                    setSelectedBranchId(pin.branchId);
                    setSearchParams({ branchId: pin.branchId });
                    setCart({});
                    addToast({
                      type: "info",
                      title: `Switched to ${pin.branchName}`,
                      message: `Showing live inventory for ${pin.city}.`,
                    });
                  } else {
                    navigate(`/store/${pin.slug}?branchId=${pin.branchId}`);
                  }
                }}
                heightClass="h-[340px]"
              />
            )}

            <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    locale === "ne"
                      ? "सामान खोज्नुहोस् (चामल, तेल, चाउचाउ, बारकोड...)"
                      : "Search groceries, medicines, SKU or scan empty packet barcode to reorder..."
                  }
                  className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-24 text-xs focus:border-brand-600 focus:outline-none"
                />
                <div className="absolute right-1.5 top-1.5 flex gap-1">
                  <button
                    type="button"
                    title="Voice Search (नेपाली / English)"
                    onClick={() =>
                      startVoiceSearch({
                        locale,
                        onResult: (txt: string) => setSearchQuery(txt),
                        onError: (err: string) =>
                          addToast({ type: "warning", title: "Voice Search", message: err }),
                      })
                    }
                    className="rounded p-1 text-slate-500 hover:bg-slate-100"
                  >
                    <Mic className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    title="Scan Packet Barcode with Phone Camera"
                    onClick={() => setScannerOpen(true)}
                    className="inline-flex items-center gap-1 rounded bg-slate-900 px-2 py-1 text-[11px] font-semibold text-white hover:bg-slate-800"
                  >
                    <Barcode className="h-3.5 w-3.5" /> Scan
                  </button>
                </div>
              </div>

              <div className="flex gap-1.5 overflow-x-auto">
                <button
                  onClick={() => setSelectedCategoryId("ALL")}
                  className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium ${
                    selectedCategoryId === "ALL"
                      ? "bg-slate-900 text-white"
                      : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  All ({storefront.products.length})
                </button>
                {storefront.categories.map((cat) => (
                  <button
                    key={cat.id}
                    onClick={() => setSelectedCategoryId(cat.id)}
                    className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium ${
                      selectedCategoryId === cat.id
                        ? "bg-slate-900 text-white"
                        : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {locale === "ne" && cat.nameNe ? cat.nameNe : cat.name}
                  </button>
                ))}
              </div>
            </div>

            {filteredProducts.length === 0 ? (
              <EmptyState
                title="No products match your search"
                description="Try clearing category filters or scanning a product barcode."
              />
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {filteredProducts.map((p) => {
                  const inCartMilli = cart[p.id] ?? 0;
                  const outOfStock = p.availableQtyMilli <= 0;
                  return (
                    <div
                      key={p.id}
                      className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 transition hover:border-slate-300"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                            {locale === "ne" && p.categoryNameNe ? p.categoryNameNe : p.categoryName}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              outOfStock
                                ? "bg-red-50 text-red-700"
                                : p.availableQtyMilli <= 5000
                                ? "bg-amber-50 text-amber-800"
                                : "bg-emerald-50 text-emerald-700"
                            }`}
                          >
                            {outOfStock
                              ? "Out of Stock"
                              : `${formatQtyMilli(p.availableQtyMilli, p.unitSymbol)} in stock`}
                          </span>
                        </div>

                        <h3 className="mt-1.5 text-sm font-bold text-slate-900">
                          {locale === "ne" && p.nameNe ? p.nameNe : p.name}
                        </h3>
                        {p.nameNe && locale === "en" && (
                          <p className="text-xs text-slate-500">{p.nameNe}</p>
                        )}

                        <div className="mt-2 flex flex-wrap gap-1.5 text-[10px] text-slate-500">
                          {p.brandName && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5">{p.brandName}</span>
                          )}
                          <span className="rounded bg-slate-100 px-1.5 py-0.5">
                            {p.taxMode === "VAT_EXEMPT"
                              ? "VAT Exempt"
                              : p.taxMode === "VAT_13_INCLUSIVE"
                              ? "Incl. 13% VAT"
                              : "+13% VAT"}
                          </span>
                        </div>
                      </div>

                      <div className="mt-4 border-t border-slate-100 pt-3">
                        <div className="flex items-end justify-between">
                          <div>
                            <div className="text-base font-extrabold tabular-nums text-slate-900">
                              {money(p.sellingPricePaisa)}{" "}
                              <span className="text-xs font-normal text-slate-500">
                                / {p.unitSymbol}
                              </span>
                            </div>
                            {p.wholesalePricePaisa > 0 &&
                              p.wholesalePricePaisa < p.sellingPricePaisa && (
                                <div className="text-[11px] text-brand-700">
                                  Bulk ({formatQtyMilli(p.wholesaleMinQtyMilli)}+):{" "}
                                  <strong>{money(p.wholesalePricePaisa)}</strong>
                                </div>
                              )}
                          </div>

                          {inCartMilli === 0 ? (
                            <button
                              disabled={outOfStock}
                              onClick={() => updateCartQty(p, 1000)}
                              className="inline-flex items-center gap-1 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:bg-slate-200 disabled:text-slate-400"
                            >
                              <Plus className="h-3.5 w-3.5" /> Add
                            </button>
                          ) : (
                            <div className="inline-flex items-center gap-1.5 rounded-lg border border-brand-600 bg-brand-50 px-1.5 py-1">
                              <button
                                onClick={() => updateCartQty(p, inCartMilli - 1000)}
                                className="rounded p-1 text-brand-800 hover:bg-brand-100"
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </button>
                              <span className="min-w-[2.5rem] text-center text-xs font-bold tabular-nums text-brand-900">
                                {formatQtyMilli(inCartMilli, p.unitSymbol)}
                              </span>
                              <button
                                onClick={() => updateCartQty(p, inCartMilli + 1000)}
                                className="rounded p-1 text-brand-800 hover:bg-brand-100"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ================================================================ */}
        {/* TAB 2: TRACK MY ORDERS & PICKUP OTP PASS                         */}
        {/* ================================================================ */}
        {activeTab === "ORDERS" && (
          <div className="space-y-4">
            {!customerToken ? (
              <div className="space-y-4">
                {/* Guest Quick Order Tracker */}
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      const found = await storefrontFetch<
                        CustomerProfileResponse["pickupOrders"][number]
                      >(
                        `/storefront/stores/${slug}/orders/track?orderNumber=${encodeURIComponent(
                          guestTrackOrderNo.trim()
                        )}&phone=${encodeURIComponent(guestTrackPhone.trim())}`
                      );
                      setGuestTrackedOrder(found);
                    } catch (err) {
                      setGuestTrackedOrder(null);
                      addToast({
                        type: "error",
                        title: "Order Lookup Failed",
                        message: err instanceof Error ? err.message : "Order not found",
                      });
                    }
                  }}
                  className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 text-xs"
                >
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Guest Order & Pickup OTP Lookup
                    </h3>
                    <p className="text-slate-500">
                      Placed an order without signing in? Enter your Order Number and 10-digit mobile number to view live status & OpenStreetMap route.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <input
                      type="text"
                      required
                      value={guestTrackOrderNo}
                      onChange={(e) => setGuestTrackOrderNo(e.target.value)}
                      placeholder="Order # (e.g. ORD-2083-301)"
                      className="rounded-lg border border-slate-300 px-3 py-2 font-mono"
                    />
                    <input
                      type="text"
                      required
                      value={guestTrackPhone}
                      onChange={(e) => setGuestTrackPhone(e.target.value)}
                      placeholder="Mobile (98XXXXXXXX)"
                      className="rounded-lg border border-slate-300 px-3 py-2 font-mono"
                    />
                    <button
                      type="submit"
                      className="rounded-lg bg-brand-600 px-4 py-2 font-semibold text-white hover:bg-brand-700"
                    >
                      Track My Order →
                    </button>
                  </div>

                  {guestTrackedOrder && (
                    <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-bold text-slate-900">
                            {guestTrackedOrder.orderNumber}
                          </span>
                          <StatusBadge status={guestTrackedOrder.status} />
                          <span className="rounded bg-white px-2 py-0.5 text-[10px] font-bold text-slate-700 border border-slate-200">
                            {guestTrackedOrder.fulfillmentType === "DELIVERY"
                              ? "🚚 HOME DELIVERY"
                              : "🏪 STORE PICKUP"}
                          </span>
                          {guestTrackedOrder.invoiceSummary && (
                            <span className="rounded bg-emerald-100 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-900">
                              Tax Bill: {guestTrackedOrder.invoiceSummary.invoiceNumber}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={loadingOrderBill === guestTrackedOrder.orderNumber}
                            onClick={() =>
                              openCustomerOrderBill(
                                guestTrackedOrder.orderNumber,
                                guestTrackPhone
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                          >
                            <Printer className="h-3.5 w-3.5 text-brand-600" /> View & Print Online Bill
                          </button>
                          <span className="font-mono text-sm font-extrabold text-brand-800">
                            OTP: {guestTrackedOrder.pickupOtpCode}
                          </span>
                        </div>
                      </div>
                      <OpenStreetMapOrderRouteView
                        branchName={guestTrackedOrder.branch.name}
                        branchAddress={guestTrackedOrder.branch.address}
                        branchLat={guestTrackedOrder.branch.latitude}
                        branchLng={guestTrackedOrder.branch.longitude}
                        fulfillmentType={guestTrackedOrder.fulfillmentType}
                        deliveryAddress={guestTrackedOrder.deliveryAddress}
                        deliveryLat={guestTrackedOrder.deliveryLat}
                        deliveryLng={guestTrackedOrder.deliveryLng}
                      />
                    </div>
                  )}
                </form>

                <CustomerSignInPrompt />
              </div>
            ) : meLoading ? (
              <LoadingState message="Loading your live orders..." />
            ) : (
              <>
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-slate-900">
                    My Pickup & Home Delivery Orders ({meData?.pickupOrders.length ?? 0})
                  </h2>
                  <button
                    onClick={() => refetchMe()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <RefreshCw className="h-3.5 w-3.5" /> Refresh Status
                  </button>
                </div>

                {(meData?.pickupOrders.length ?? 0) === 0 ? (
                  <EmptyState
                    title="No orders placed yet"
                    description="Browse products in the Shop tab to place a Click & Collect or Home Delivery order."
                  />
                ) : (
                  <div className="space-y-4">
                    {meData!.pickupOrders.map((ord) => {
                      const currentStepIdx = ORDER_STEPS.indexOf(
                        ord.status as (typeof ORDER_STEPS)[number]
                      );
                      return (
                        <div
                          key={ord.id}
                          className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-sm font-bold text-slate-900">
                                  {ord.orderNumber}
                                </span>
                                <StatusBadge status={ord.status} />
                                <StatusBadge status={ord.paymentStatus} />
                                <span
                                  className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-bold ${
                                    ord.fulfillmentType === "DELIVERY"
                                      ? "bg-sky-100 text-sky-800"
                                      : "bg-emerald-100 text-emerald-800"
                                  }`}
                                >
                                  {ord.fulfillmentType === "DELIVERY" ? (
                                    <>
                                      <Truck className="h-3 w-3" /> HOME DELIVERY
                                    </>
                                  ) : (
                                    <>
                                      <Store className="h-3 w-3" /> STORE PICKUP
                                    </>
                                  )}
                                </span>
                                {ord.invoiceSummary && (
                                  <span className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-900">
                                    <FileText className="h-3 w-3 text-emerald-700" />
                                    Tax Bill: {ord.invoiceSummary.invoiceNumber}
                                  </span>
                                )}
                              </div>
                              <p className="mt-1 text-xs text-slate-500">
                                Branch: <strong>{ord.branch.name}</strong> • Placed:{" "}
                                {date(ord.createdAt, true)} • Scheduled:{" "}
                                {date(ord.scheduledPickupAt, true)}
                              </p>
                              {ord.deliveryAddress && (
                                <p className="mt-1 text-xs font-medium text-sky-900">
                                  Delivery To: {ord.deliveryAddress}
                                </p>
                              )}
                              {ord.notes && (
                                <p className="mt-1 text-xs text-slate-600">{ord.notes}</p>
                              )}
                            </div>

                            {ord.status !== "CANCELLED" && ord.status !== "COLLECTED" && (
                              <div className="flex items-center gap-3 rounded-lg border border-brand-200 bg-brand-50 px-3.5 py-2">
                                <div>
                                  <span className="block text-[10px] font-semibold uppercase text-brand-700">
                                    Counter Pickup OTP
                                  </span>
                                  <span className="font-mono text-lg font-extrabold tracking-widest text-brand-900">
                                    {ord.pickupOtpCode}
                                  </span>
                                </div>
                                <NepalQrCode
                                  payload={`VYAPAROS_PICKUP:${ord.orderNumber}:${ord.pickupOtpCode}`}
                                  size={64}
                                  compact
                                />
                              </div>
                            )}
                          </div>

                          {/* 5-Step Progress Tracker */}
                          {ord.status !== "CANCELLED" && (
                            <div className="grid grid-cols-5 gap-1.5 pt-1">
                              {ORDER_STEPS.map((step, idx) => {
                                const done = currentStepIdx >= idx;
                                return (
                                  <div key={step} className="space-y-1">
                                    <div
                                      className={`h-1.5 rounded-full ${
                                        done ? "bg-emerald-600" : "bg-slate-200"
                                      }`}
                                    />
                                    <p
                                      className={`text-[10px] font-semibold ${
                                        done ? "text-emerald-800" : "text-slate-400"
                                      }`}
                                    >
                                      {step}
                                    </p>
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          <div className="rounded-lg bg-slate-50 p-3 text-xs space-y-1 tabular-nums">
                            {ord.items.map((it) => (
                              <div key={it.id} className="flex justify-between">
                                <span>
                                  {it.productName} × {formatQtyMilli(it.qtyMilli)}
                                </span>
                                <span className="font-semibold">{money(it.lineTotalPaisa)}</span>
                              </div>
                            ))}
                            <div className="flex justify-between border-t border-slate-200 pt-1.5 text-sm font-bold text-slate-900">
                              <span>Order Total</span>
                              <span>{money(ord.totalAmountPaisa)}</span>
                            </div>
                          </div>

                          {expandedMapOrderId === ord.id && (
                            <OpenStreetMapOrderRouteView
                              branchName={ord.branch.name}
                              branchAddress={ord.branch.address}
                              branchLat={ord.branch.latitude}
                              branchLng={ord.branch.longitude}
                              fulfillmentType={ord.fulfillmentType}
                              deliveryAddress={ord.deliveryAddress}
                              deliveryLat={ord.deliveryLat}
                              deliveryLng={ord.deliveryLng}
                            />
                          )}

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={loadingOrderBill === ord.orderNumber}
                                onClick={() => openCustomerOrderBill(ord.orderNumber)}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
                              >
                                <Printer className="h-3.5 w-3.5 text-brand-600" />
                                {ord.invoiceSummary
                                  ? "Print Official Tax Bill (A4 / 80mm)"
                                  : "View & Print Online Bill"}
                              </button>

                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedMapOrderId((prev) => (prev === ord.id ? null : ord.id))
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-brand-200 bg-brand-50 px-3 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-100"
                              >
                                <MapPin className="h-3.5 w-3.5" />
                                {expandedMapOrderId === ord.id
                                  ? "Hide OpenStreetMap Route"
                                  : ord.fulfillmentType === "DELIVERY"
                                  ? "View Delivery Route on OpenStreetMap"
                                  : "View Shop Pickup Pin on OpenStreetMap"}
                              </button>
                            </div>

                            {ord.status === "PENDING" && (
                              <button
                                onClick={() => setCancelTargetId(ord.id)}
                                className="inline-flex items-center gap-1 rounded-lg border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                              >
                                <XCircle className="h-3.5 w-3.5" /> Cancel Order
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {meData && meData.wholesaleOrders.length > 0 && (
                  <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <div className="border-b border-slate-200 px-4 py-3 text-sm font-bold">
                      My B2B Wholesale Orders ({meData.wholesaleOrders.length})
                    </div>
                    <table className="w-full text-left text-xs tabular-nums">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="px-4 py-2.5">Order #</th>
                          <th className="px-4 py-2.5">Date</th>
                          <th className="px-4 py-2.5">Delivery</th>
                          <th className="px-4 py-2.5 text-right">Total</th>
                          <th className="px-4 py-2.5">Approval Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {meData.wholesaleOrders.map((wo) => (
                          <tr key={wo.id}>
                            <td className="px-4 py-2.5 font-mono font-semibold">{wo.orderNumber}</td>
                            <td className="px-4 py-2.5 text-slate-600">{date(wo.createdAt)}</td>
                            <td className="px-4 py-2.5">{wo.deliveryMode}</td>
                            <td className="px-4 py-2.5 text-right font-bold">
                              {money(wo.totalAmountPaisa)}
                            </td>
                            <td className="px-4 py-2.5">
                              <StatusBadge status={wo.status} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* ================================================================ */}
        {/* TAB 3: MY BILLS, DIGITAL KHATA & LOYALTY                         */}
        {/* ================================================================ */}
        {activeTab === "KHATA" && (
          <div className="space-y-6">
            {!customerToken ? (
              <CustomerSignInPrompt />
            ) : meLoading || !meData ? (
              <LoadingState message="Loading your Digital Khata & Tax Invoices..." />
            ) : (
              <>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <KpiCard
                    label="My Khata Balance Due (उधारो बाँकी)"
                    value={money(meData.customer.currentBalancePaisa)}
                    tone={meData.customer.currentBalancePaisa > 0 ? "warning" : "positive"}
                    icon={<Wallet className="h-4 w-4" />}
                  />
                  <KpiCard
                    label="Approved Store Credit Limit"
                    value={money(meData.customer.creditLimitPaisa)}
                  />
                  <KpiCard
                    label="Available Credit Remaining"
                    value={money(
                      Math.max(
                        0,
                        meData.customer.creditLimitPaisa - meData.customer.currentBalancePaisa
                      )
                    )}
                    tone="positive"
                  />
                  <KpiCard
                    label="Earned Loyalty Points"
                    value={`${meData.customer.loyaltyPoints} pts`}
                    tone="brand"
                    icon={<Award className="h-4 w-4" />}
                  />
                </div>

                {meData.customer.currentBalancePaisa > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
                    <div className="text-xs text-amber-950">
                      <p className="font-bold text-sm">
                        Settle Your Digital Khata Online via Dynamic NepalQR
                      </p>
                      <p className="text-amber-800">
                        Pay partial or full Udharo balance instantly via Sandbox Fonepay / eSewa / Khalti and earn +1 Loyalty Point per Rs. 100!
                      </p>
                    </div>
                    <button
                      onClick={() => {
                        setRepayRupees(
                          paisaToDecimalString(meData.customer.currentBalancePaisa)
                        );
                        setRepayQr(null);
                        setRepayModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                    >
                      <QrCode className="h-4 w-4" /> Pay Khata via Dynamic QR
                    </button>
                  </div>
                )}

                {/* Customer Invoices List */}
                <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <div className="border-b border-slate-200 px-4 py-3 text-sm font-bold">
                    My Tax Invoices & Purchase Receipts ({meData.invoices.length})
                  </div>
                  {meData.invoices.length === 0 ? (
                    <p className="p-5 text-xs text-slate-500">
                      No completed counter or collected invoices linked to your account yet.
                    </p>
                  ) : (
                    <table className="w-full text-left text-xs tabular-nums">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="px-4 py-2.5">Invoice #</th>
                          <th className="px-4 py-2.5">Date</th>
                          <th className="px-4 py-2.5 text-right">Grand Total</th>
                          <th className="px-4 py-2.5 text-right">Paid</th>
                          <th className="px-4 py-2.5 text-right">Khata Due</th>
                          <th className="px-4 py-2.5">Status</th>
                          <th className="px-4 py-2.5 text-right">Receipt</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {meData.invoices.map((inv) => (
                          <tr key={inv.id}>
                            <td className="px-4 py-2.5 font-mono font-semibold">
                              {inv.invoiceNumber}
                            </td>
                            <td className="px-4 py-2.5 text-slate-600">{date(inv.createdAt)}</td>
                            <td className="px-4 py-2.5 text-right font-bold">
                              {money(inv.grandTotalPaisa)}
                            </td>
                            <td className="px-4 py-2.5 text-right text-emerald-700">
                              {money(inv.paidAmountPaisa)}
                            </td>
                            <td className="px-4 py-2.5 text-right text-amber-800">
                              {money(inv.dueAmountPaisa)}
                            </td>
                            <td className="px-4 py-2.5">
                              <StatusBadge status={inv.status} />
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              <button
                                onClick={() =>
                                  setViewingInvoice({
                                    ...inv,
                                    isCustomerCopy: true,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <FileText className="h-3.5 w-3.5" /> View Bill
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                {/* Running Digital Khata Ledger */}
                <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <div className="border-b border-slate-200 px-4 py-3 text-sm font-bold">
                    Transparent Digital Khata Statement (हिसाब किताब विवरण)
                  </div>
                  {meData.khataLedger.length === 0 ? (
                    <p className="p-5 text-xs text-slate-500">No Khata ledger entries recorded.</p>
                  ) : (
                    <table className="w-full text-left text-xs tabular-nums">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="px-4 py-2.5">Date</th>
                          <th className="px-4 py-2.5">Type</th>
                          <th className="px-4 py-2.5">Particulars</th>
                          <th className="px-4 py-2.5 text-right">Credit Taken (+)</th>
                          <th className="px-4 py-2.5 text-right">Paid (−)</th>
                          <th className="px-4 py-2.5 text-right">Running Balance</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {meData.khataLedger.map((le) => (
                          <tr key={le.id}>
                            <td className="px-4 py-2.5 text-slate-600">
                              {date(le.createdAt, true)}
                            </td>
                            <td className="px-4 py-2.5">
                              <StatusBadge status={le.entryType} />
                            </td>
                            <td className="px-4 py-2.5 text-slate-800">{le.narration}</td>
                            <td className="px-4 py-2.5 text-right text-amber-800">
                              {le.debitPaisa > 0 ? money(le.debitPaisa) : "—"}
                            </td>
                            <td className="px-4 py-2.5 text-right font-semibold text-emerald-700">
                              {le.creditPaisa > 0 ? money(le.creditPaisa) : "—"}
                            </td>
                            <td className="px-4 py-2.5 text-right font-bold text-slate-900">
                              {money(le.runningBalancePaisa)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* ================================================================ */}
        {/* TAB 4: B2B BULK / WHOLESALE QUICK ORDER                          */}
        {/* ================================================================ */}
        {activeTab === "WHOLESALE" && (
          <div className="space-y-4">
            {!customerToken ? (
              <CustomerSignInPrompt />
            ) : (
              <form onSubmit={handleSubmitWholesaleOrder} className="space-y-4">
                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <h2 className="text-base font-bold text-slate-900">
                    B2B Wholesale Bulk Order Sheet (होटल, रेस्टुरेन्ट तथा खुद्रा पसलका लागि थोक दर)
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Enter bulk quantities below to submit a wholesale order directly to {storefront.store.name}&apos;s dispatch desk.
                  </p>

                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full text-left text-xs tabular-nums">
                      <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                        <tr>
                          <th className="px-3 py-2.5">Item</th>
                          <th className="px-3 py-2.5 text-right">Retail Rate</th>
                          <th className="px-3 py-2.5 text-right">Wholesale Rate</th>
                          <th className="px-3 py-2.5 text-right">Branch Stock</th>
                          <th className="px-3 py-2.5 text-right w-32">Order Qty</th>
                          <th className="px-3 py-2.5 text-right">Line Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {storefront.products.map((p) => {
                          const qty = wholesaleDraft[p.id] ?? 0;
                          return (
                            <tr key={p.id}>
                              <td className="px-3 py-2.5 font-semibold text-slate-900">
                                {p.name}
                              </td>
                              <td className="px-3 py-2.5 text-right text-slate-400 line-through">
                                {money(p.sellingPricePaisa)}
                              </td>
                              <td className="px-3 py-2.5 text-right font-bold text-brand-700">
                                {money(p.wholesalePricePaisa)} / {p.unitSymbol}
                              </td>
                              <td className="px-3 py-2.5 text-right text-slate-600">
                                {formatQtyMilli(p.availableQtyMilli, p.unitSymbol)}
                              </td>
                              <td className="px-3 py-2.5 text-right">
                                <input
                                  type="number"
                                  min="0"
                                  value={qty || ""}
                                  placeholder="0"
                                  onChange={(e) =>
                                    setWholesaleDraft((prev) => ({
                                      ...prev,
                                      [p.id]: Math.max(0, Number(e.target.value || 0)),
                                    }))
                                  }
                                  className="w-24 rounded border border-slate-300 px-2 py-1 text-right font-semibold"
                                />
                              </td>
                              <td className="px-3 py-2.5 text-right font-bold">
                                {qty > 0 ? money(qty * p.wholesalePricePaisa) : "—"}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">
                        Delivery Address (Leave blank for Godown Pickup)
                      </label>
                      <input
                        type="text"
                        value={wholesaleAddress}
                        onChange={(e) => setWholesaleAddress(e.target.value)}
                        placeholder="e.g. Mukti Chowk, Birtamode"
                        className="w-full rounded-lg border border-slate-300 px-3 py-2"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">
                        Dispatch / Transport Instructions
                      </label>
                      <input
                        type="text"
                        value={wholesaleNotes}
                        onChange={(e) => setWholesaleNotes(e.target.value)}
                        placeholder="e.g. Send via morning pickup van"
                        className="w-full rounded-lg border border-slate-300 px-3 py-2"
                      />
                    </div>
                  </div>

                  <div className="mt-4 flex justify-end">
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-brand-700"
                    >
                      <Truck className="h-4 w-4" /> Submit B2B Wholesale Order for Approval
                    </button>
                  </div>
                </div>
              </form>
            )}
          </div>
        )}

        {/* ================================================================ */}
        {/* TAB 5: STORE TRUST SCORE & VERIFIED CUSTOMER REVIEWS             */}
        {/* ================================================================ */}
        {activeTab === "REVIEWS" && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="lg:col-span-5 space-y-4">
              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-slate-900">
                    Transparent Store Trust Score
                  </h2>
                  <span className="text-2xl font-extrabold text-emerald-700 tabular-nums">
                    {storefront.trustScore.totalScore}/100
                  </span>
                </div>
                <p className="text-xs text-slate-500">
                  Calculated deterministically from verified purchase reviews, active statutory permits, and merchant responsiveness.
                </p>

                <div className="space-y-2 pt-2 text-xs">
                  <div>
                    <div className="flex justify-between mb-1">
                      <span>Bayesian Customer Rating</span>
                      <span className="font-semibold">
                        {storefront.trustScore.breakdown.ratingComponent} / 50 pts
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-100">
                      <div
                        className="h-1.5 rounded-full bg-emerald-600"
                        style={{
                          width: `${(storefront.trustScore.breakdown.ratingComponent / 50) * 100}%`,
                        }}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between mb-1">
                      <span>Invoice-Verified Reviews</span>
                      <span className="font-semibold">
                        {storefront.trustScore.breakdown.verifiedComponent} / 20 pts
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-100">
                      <div
                        className="h-1.5 rounded-full bg-brand-600"
                        style={{
                          width: `${(storefront.trustScore.breakdown.verifiedComponent / 20) * 100}%`,
                        }}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between mb-1">
                      <span>PAN/VAT & Permit Compliance</span>
                      <span className="font-semibold">
                        {storefront.trustScore.breakdown.complianceComponent} / 20 pts
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-100">
                      <div
                        className="h-1.5 rounded-full bg-emerald-600"
                        style={{
                          width: `${(storefront.trustScore.breakdown.complianceComponent / 20) * 100}%`,
                        }}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between mb-1">
                      <span>Merchant Review Responsiveness</span>
                      <span className="font-semibold">
                        {storefront.trustScore.breakdown.responseComponent} / 10 pts
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-100">
                      <div
                        className="h-1.5 rounded-full bg-brand-600"
                        style={{
                          width: `${(storefront.trustScore.breakdown.responseComponent / 10) * 100}%`,
                        }}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Submit Verified Review Card */}
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <h3 className="text-sm font-bold text-slate-900 mb-3">
                  Write a Store Review
                </h3>
                {!customerToken ? (
                  <button
                    onClick={() => setAuthModalOpen(true)}
                    className="w-full rounded-lg border border-brand-600 py-2 text-xs font-semibold text-brand-700 hover:bg-brand-50"
                  >
                    Verify Mobile OTP to Submit a Verified Review
                  </button>
                ) : (
                  <form onSubmit={handleSubmitReview} className="space-y-3 text-xs">
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Rating</label>
                      <div className="flex gap-1.5">
                        {[1, 2, 3, 4, 5].map((star) => (
                          <button
                            key={star}
                            type="button"
                            onClick={() => setReviewRating(star)}
                            className={`rounded-md border px-3 py-1.5 font-bold ${
                              reviewRating >= star
                                ? "border-amber-400 bg-amber-50 text-amber-700"
                                : "border-slate-200 text-slate-400"
                            }`}
                          >
                            {star} ★
                          </button>
                        ))}
                      </div>
                    </div>

                    {meData && meData.invoices.length > 0 && (
                      <div>
                        <label className="block font-medium text-slate-700 mb-1">
                          Link Purchase Invoice (Optional — Earns Verified Badge)
                        </label>
                        <select
                          value={reviewInvoiceNo}
                          onChange={(e) => setReviewInvoiceNo(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                        >
                          <option value="">Auto-detect latest purchase</option>
                          {meData.invoices.map((inv) => (
                            <option key={inv.id} value={inv.invoiceNumber}>
                              {inv.invoiceNumber} — {money(inv.grandTotalPaisa)}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Your Experience *</label>
                      <textarea
                        required
                        rows={3}
                        value={reviewComment}
                        onChange={(e) => setReviewComment(e.target.value)}
                        placeholder="Share feedback on product freshness, pricing, and counter service..."
                        className="w-full rounded-lg border border-slate-300 px-3 py-2"
                      />
                    </div>

                    <button
                      type="submit"
                      className="w-full rounded-lg bg-brand-600 py-2 font-semibold text-white hover:bg-brand-700"
                    >
                      Publish Review
                    </button>
                  </form>
                )}
              </div>
            </div>

            <div className="lg:col-span-7 space-y-3">
              {storefront.reviews.map((rev) => (
                <div key={rev.id} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-slate-900">{rev.reviewerName}</span>
                      {rev.verifiedPurchase && (
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 border border-emerald-200">
                          <CheckCircle2 className="h-3 w-3" /> Verified Purchase{" "}
                          {rev.invoiceNumber ? `(${rev.invoiceNumber})` : ""}
                        </span>
                      )}
                    </div>
                    <span className="font-bold text-amber-600 text-xs">
                      {"★".repeat(rev.rating)}
                      {"☆".repeat(5 - rev.rating)}
                    </span>
                  </div>
                  <p className="text-xs text-slate-700">{rev.comment}</p>
                  <p className="text-[10px] text-slate-400">{date(rev.createdAt)}</p>
                  {rev.businessResponse && (
                    <div className="rounded-lg border-l-2 border-brand-600 bg-slate-50 p-2.5 text-xs text-slate-700">
                      <span className="block font-semibold text-slate-900">Store Reply:</span>
                      {rev.businessResponse}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </main>

      {/* ================================================================== */}
      {/* FLOATING BOTTOM MOBILE CART BAR                                    */}
      {/* ================================================================== */}
      {cartEntries.length > 0 && !checkoutOpen && (
        <div className="fixed bottom-4 inset-x-4 z-20 mx-auto max-w-2xl rounded-xl border border-slate-800 bg-slate-900 px-4 py-3 text-white shadow-lg flex items-center justify-between">
          <div className="text-xs">
            <span className="font-bold">{cartEntries.length} item(s) in basket</span>
            <span className="mx-2 text-slate-400">•</span>
            <span className="text-sm font-extrabold tabular-nums text-emerald-400">
              {money(cartTotals.grandTotalPaisa)}
            </span>
          </div>
          <button
            onClick={() => setCheckoutOpen(true)}
            className="rounded-lg bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-500"
          >
            Proceed to Checkout →
          </button>
        </div>
      )}

      {/* ================================================================== */}
      {/* CUSTOMER CART & CHECKOUT MODAL                                     */}
      {/* ================================================================== */}
      <Modal
        open={checkoutOpen}
        onClose={() => setCheckoutOpen(false)}
        title={`Your Order Basket — ${storefront.activeBranch.name}`}
        maxWidth="max-w-2xl"
      >
        {cartEntries.length === 0 ? (
          <EmptyState
            title="Your basket is empty"
            description="Add items from the storefront catalog to place an order."
          />
        ) : (
          <form onSubmit={handlePlaceOrder} className="space-y-4 text-xs">
            <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 max-h-56 overflow-y-auto">
              {cartEntries.map(({ product, qtyMilli }) => (
                <div key={product.id} className="flex items-center justify-between px-3 py-2.5">
                  <div>
                    <p className="font-semibold text-slate-900">{product.name}</p>
                    <p className="text-[11px] text-slate-500">
                      {money(product.sellingPricePaisa)} / {product.unitSymbol}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => updateCartQty(product, qtyMilli - 1000)}
                      className="rounded border border-slate-300 p-1"
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <span className="w-14 text-center font-bold tabular-nums">
                      {formatQtyMilli(qtyMilli, product.unitSymbol)}
                    </span>
                    <button
                      type="button"
                      onClick={() => updateCartQty(product, qtyMilli + 1000)}
                      className="rounded border border-slate-300 p-1"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => updateCartQty(product, 0)}
                      className="ml-1 text-red-600 hover:text-red-800"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="rounded-lg bg-slate-50 p-3 border border-slate-200 space-y-1 tabular-nums">
              <div className="flex justify-between text-slate-600">
                <span>VAT-Exempt Subtotal:</span>
                <span>{money(cartTotals.exemptSubtotalPaisa)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Taxable Subtotal:</span>
                <span>{money(cartTotals.taxableSubtotalPaisa)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>13% VAT:</span>
                <span>{money(cartTotals.vatTotalPaisa)}</span>
              </div>
              <div className="flex justify-between border-t border-slate-300 pt-1.5 text-sm font-extrabold text-slate-900">
                <span>Total Payable:</span>
                <span>{money(cartTotals.grandTotalPaisa)}</span>
              </div>
              <p className="text-[11px] text-slate-500 pt-0.5">
                {formatNprInWords(cartTotals.grandTotalPaisa, locale)}
              </p>
            </div>

            {/* Fulfillment Mode */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setFulfillmentType("DELIVERY")}
                className={`rounded-lg border p-2.5 text-left ${
                  fulfillmentType === "DELIVERY"
                    ? "border-brand-600 bg-brand-50 text-brand-900"
                    : "border-slate-200 bg-white"
                }`}
              >
                <div className="font-bold flex items-center gap-1.5">
                  <Truck className="h-3.5 w-3.5 text-brand-600" /> Local Home Delivery
                </div>
                <div className="text-[11px] text-slate-500">
                  Delivered from {storefront.activeBranch.name} ({storefront.activeBranch.deliveryRadiusKm ?? 10} km zone)
                </div>
              </button>
              <button
                type="button"
                onClick={() => setFulfillmentType("PICKUP")}
                className={`rounded-lg border p-2.5 text-left ${
                  fulfillmentType === "PICKUP"
                    ? "border-brand-600 bg-brand-50 text-brand-900"
                    : "border-slate-200 bg-white"
                }`}
              >
                <div className="font-bold flex items-center gap-1.5">
                  <Store className="h-3.5 w-3.5 text-emerald-600" /> Store Click & Collect (OTP)
                </div>
                <div className="text-[11px] text-slate-500">
                  Skip the counter line — show 6-digit OTP to collect
                </div>
              </button>
            </div>

            {/* OpenStreetMap Shop Counter / Delivery Gate Pin Picker */}
            <OpenStreetMapFulfillmentPicker
              mode={fulfillmentType}
              branchName={storefront.activeBranch.name}
              branchAddress={storefront.activeBranch.address}
              branchLat={storefront.activeBranch.latitude}
              branchLng={storefront.activeBranch.longitude}
              deliveryRadiusKm={storefront.activeBranch.deliveryRadiusKm ?? 10}
              deliveryPin={deliveryPin}
              onChangeDeliveryPin={(coords) => setDeliveryPin(coords)}
              onReverseGeocodeAddress={(suggested) => {
                setDeliveryAddress((prev) => (prev.trim() ? prev : suggested));
              }}
            />

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Your Full Name *</label>
                <input
                  type="text"
                  required
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="e.g. Anita Gurung"
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  10-Digit Nepal Mobile Number *
                </label>
                <input
                  type="text"
                  required
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="98XXXXXXXX"
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Email (for Pickup OTP Receipt)
                </label>
                <input
                  type="email"
                  value={customerEmail}
                  onChange={(e) => setCustomerEmail(e.target.value)}
                  placeholder="you@gmail.com"
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
            </div>

            {fulfillmentType === "DELIVERY" && (
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Delivery Tole / Ward / Landmark *
                </label>
                <input
                  type="text"
                  required
                  value={deliveryAddress}
                  onChange={(e) => setDeliveryAddress(e.target.value)}
                  placeholder="e.g. Bhadrapur-4, Campus Mode near Pipal Bot"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
            )}

            {/* Payment Option */}
            <div className="space-y-2">
              <label className="block font-medium text-slate-700">Payment Method</label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(
                  [
                    { id: "PAY_AT_PICKUP", label: fulfillmentType === "DELIVERY" ? "Cash on Delivery" : "Pay at Counter" },
                    { id: "QR_FONEPAY", label: "Fonepay QR" },
                    { id: "WALLET_ESEWA", label: "eSewa QR" },
                    { id: "WALLET_KHALTI", label: "Khalti QR" },
                  ] as const
                ).map((pm) => (
                  <button
                    key={pm.id}
                    type="button"
                    onClick={() => {
                      setPaymentMethod(pm.id);
                      setCheckoutQr(null);
                    }}
                    className={`rounded-lg border p-2 font-semibold ${
                      paymentMethod === pm.id
                        ? "border-brand-600 bg-brand-50 text-brand-800"
                        : "border-slate-200 bg-white text-slate-700"
                    }`}
                  >
                    {pm.label}
                  </button>
                ))}
              </div>

              {paymentMethod !== "PAY_AT_PICKUP" && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                  {!checkoutQr ? (
                    <button
                      type="button"
                      onClick={() =>
                        initiateCheckoutDynamicQr(
                          paymentMethod === "QR_FONEPAY"
                            ? "FONEPAY"
                            : paymentMethod === "WALLET_ESEWA"
                            ? "ESEWA"
                            : "KHALTI"
                        )
                      }
                      className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 py-2 font-semibold text-white"
                    >
                      <QrCode className="h-4 w-4" /> Generate Scannable Dynamic NepalQR (
                      {money(cartTotals.grandTotalPaisa)})
                    </button>
                  ) : (
                    <div className="space-y-2.5">
                      <NepalQrCode
                        payload={checkoutQr.qrPayload}
                        merchantName={storefront.store.name}
                        amountFormatted={money(cartTotals.grandTotalPaisa)}
                        providerLabel={checkoutQr.provider}
                        reference={checkoutQr.sessionReference}
                      />
                      {checkoutQr.verified ? (
                        <div className="flex items-center justify-center gap-1.5 font-bold text-emerald-700">
                          <CheckCircle2 className="h-4 w-4" /> Sandbox Payment Verified
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={verifyCheckoutDynamicQr}
                          className="w-full rounded-lg bg-emerald-600 py-2 font-semibold text-white hover:bg-emerald-700"
                        >
                          Verify Sandbox Callback & Confirm Payment
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Order Note (Optional)</label>
              <input
                type="text"
                value={orderNotes}
                onChange={(e) => setOrderNotes(e.target.value)}
                placeholder="e.g. Pack oil separately, call on arrival"
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCheckoutOpen(false)}
                className="rounded-lg border border-slate-300 px-4 py-2"
              >
                Continue Shopping
              </button>
              <button
                type="submit"
                disabled={placingOrder}
                className="rounded-lg bg-brand-600 px-5 py-2 font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {placingOrder ? "Placing Order..." : `Place Order (${money(cartTotals.grandTotalPaisa)})`}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* ================================================================== */}
      {/* ORDER CONFIRMATION & PICKUP OTP PASS MODAL                         */}
      {/* ================================================================== */}
      <Modal
        open={Boolean(confirmedOrderModal)}
        onClose={() => setConfirmedOrderModal(null)}
        title="Order Confirmed! (अर्डर सफल भयो)"
      >
        {confirmedOrderModal && (
          <div className="space-y-4 text-center text-xs">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
              <CheckCircle2 className="h-7 w-7" />
            </div>
            <div>
              <p className="font-mono text-sm font-bold text-slate-900">
                {confirmedOrderModal.orderNumber}
              </p>
              <p className="text-slate-600 mt-0.5">
                Branch: <strong>{confirmedOrderModal.branchName}</strong> • Total:{" "}
                <strong>{money(confirmedOrderModal.totalAmountPaisa)}</strong>
              </p>
            </div>

            <div className="rounded-xl border-2 border-brand-600 bg-brand-50 p-4 space-y-2">
              <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase text-brand-800">
                <KeyRound className="h-3.5 w-3.5" /> Your 6-Digit Handover / Pickup OTP
              </span>
              <p className="font-mono text-3xl font-extrabold tracking-widest text-brand-900">
                {confirmedOrderModal.pickupOtpCode}
              </p>
              <div className="flex justify-center pt-1">
                <NepalQrCode
                  payload={`VYAPAROS_PICKUP:${confirmedOrderModal.orderNumber}:${confirmedOrderModal.pickupOtpCode}`}
                  size={120}
                  compact
                />
              </div>
              <p className="text-[11px] text-slate-600">
                Show this OTP at the store counter (or to delivery staff) to verify handover and generate your VAT receipt.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  const billCopy = confirmedOrderModal.onlineBill;
                  const ordNo = confirmedOrderModal.orderNumber;
                  const ordPhone = confirmedOrderModal.customerPhone;
                  setConfirmedOrderModal(null);
                  setActiveTab("ORDERS");
                  if (billCopy) {
                    setViewingInvoice(billCopy);
                  } else {
                    void openCustomerOrderBill(ordNo, ordPhone);
                  }
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white py-2.5 font-semibold text-slate-900 hover:bg-slate-50"
              >
                <Printer className="h-4 w-4 text-brand-600" /> View & Print Online Bill
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmedOrderModal(null);
                  setActiveTab("ORDERS");
                }}
                className="rounded-lg bg-brand-600 py-2.5 font-semibold text-white hover:bg-brand-700"
              >
                Track Live Order Progress
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* ================================================================== */}
      {/* CUSTOMER EMAIL OTP LOGIN MODAL                                     */}
      {/* ================================================================== */}
      <Modal
        open={authModalOpen}
        onClose={() => {
          setAuthModalOpen(false);
          setOtpStep("EMAIL");
          setOtpErrorMsg(null);
        }}
        title="Customer Email Verification (ग्राहक इमेल लगइन)"
      >
        {otpErrorMsg && (
          <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            <p className="font-medium">{otpErrorMsg}</p>
            {attemptsRemaining !== null && attemptsRemaining > 0 && (
              <p className="mt-0.5 text-[11px] font-semibold">
                Remaining attempts / बाँकी प्रयास: {attemptsRemaining}
              </p>
            )}
          </div>
        )}

        {otpStep === "EMAIL" ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              requestCustomerOtp();
            }}
            className="space-y-4 text-xs"
          >
            {import.meta.env.VITE_DEMO_MODE === "true" && storefront.demoCustomers.length > 0 && (
              <div className="rounded-lg border border-brand-200 bg-brand-50 p-3 space-y-1.5">
                <p className="font-semibold text-brand-900">Quick-Fill Demo Customer:</p>
                <div className="flex flex-wrap gap-1.5">
                  {storefront.demoCustomers.map((dc) => (
                    <button
                      key={dc.phone}
                      type="button"
                      onClick={() => {
                        if (dc.email) requestCustomerOtp(dc.email);
                      }}
                      className="rounded border border-brand-300 bg-white px-2.5 py-1 font-medium text-brand-800 hover:bg-brand-100"
                    >
                      {dc.name} ({dc.email ?? dc.phone})
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Email Address / इमेल ठेगाना *
              </label>
              <input
                type="email"
                required
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                placeholder="you@gmail.com"
                className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={otpSubmitting || !authEmail.trim()}
              className="min-h-[44px] w-full rounded-lg bg-brand-600 py-2.5 font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
            >
              {otpSubmitting ? "Sending Code..." : "Send 6-Digit Email Code (कोड पठाउनुहोस्)"}
            </button>
          </form>
        ) : (
          <form onSubmit={verifyCustomerOtp} className="space-y-3 text-xs">
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-950 space-y-1.5">
              <p className="font-bold">
                Check your email for the 6-digit code ({authEmail})
              </p>
              <p className="text-[11px] text-emerald-800">
                तपाईंको इमेलमा पठाइएको ६-अंकको कोड राख्नुहोस्। यो कोड १० मिनेटको लागि मान्य छ।
              </p>
              {devMailPreviewUrl && (
                <a
                  href={devMailPreviewUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800"
                >
                  Open Sent Verification Email (Dev Webmail Inbox) ↗
                </a>
              )}
            </div>

            {!existingCustFlag && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Your Name (for new profile)
                  </label>
                  <input
                    type="text"
                    value={authName}
                    onChange={(e) => setAuthName(e.target.value)}
                    placeholder="Optional if returning"
                    className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Nepal Mobile (Optional)
                  </label>
                  <input
                    type="text"
                    value={authPhone}
                    onChange={(e) => setAuthPhone(e.target.value)}
                    placeholder="98XXXXXXXX"
                    className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Enter 6-Digit Verification Code *
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={enteredOtp}
                onChange={(e) => setEnteredOtp(e.target.value.replace(/\D/g, ""))}
                placeholder="000000"
                className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-center font-mono text-lg tracking-widest"
              />
            </div>

            <button
              type="submit"
              disabled={otpSubmitting || enteredOtp.length !== 6}
              className="min-h-[44px] w-full rounded-lg bg-emerald-600 py-2.5 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {otpSubmitting ? "Verifying..." : "Verify & Access My Account (प्रमाणीकरण गर्नुहोस्)"}
            </button>

            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={() => {
                  setOtpStep("EMAIL");
                  setOtpErrorMsg(null);
                }}
                className="text-slate-500 hover:text-slate-800 underline"
              >
                Change email
              </button>
              <button
                type="button"
                disabled={otpCooldown > 0 || otpSubmitting}
                onClick={() => requestCustomerOtp(authEmail)}
                className="font-semibold text-brand-700 hover:text-brand-800 disabled:text-slate-400"
              >
                {otpCooldown > 0 ? `Resend code in ${otpCooldown}s` : "Resend 6-digit code"}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* ================================================================== */}
      {/* DIGITAL KHATA ONLINE QR REPAYMENT MODAL                            */}
      {/* ================================================================== */}
      <Modal
        open={repayModalOpen}
        onClose={() => setRepayModalOpen(false)}
        title="Settle Digital Khata Balance via Dynamic NepalQR"
      >
        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Repayment Amount (NPR)
              </label>
              <input
                type="number"
                step="0.01"
                value={repayRupees}
                onChange={(e) => {
                  setRepayRupees(e.target.value);
                  setRepayQr(null);
                }}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-bold"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Digital Wallet / Bank</label>
              <select
                value={repayProvider}
                onChange={(e) => {
                  setRepayProvider(e.target.value as "FONEPAY" | "ESEWA" | "KHALTI");
                  setRepayQr(null);
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              >
                <option value="FONEPAY">Fonepay Interoperable QR</option>
                <option value="ESEWA">eSewa Wallet</option>
                <option value="KHALTI">Khalti Wallet</option>
              </select>
            </div>
          </div>

          {!repayQr ? (
            <button
              type="button"
              onClick={initiateKhataRepayQr}
              className="w-full rounded-lg bg-slate-900 py-2.5 font-semibold text-white"
            >
              Generate Scannable Dynamic NepalQR
            </button>
          ) : (
            <div className="space-y-3">
              <NepalQrCode
                payload={repayQr.qrPayload}
                merchantName={storefront.store.name}
                amountFormatted={money(rupeesToPaisa(repayRupees || "0"))}
                providerLabel={repayProvider}
                reference={repayQr.sessionReference}
              />
              <button
                type="button"
                onClick={verifyAndSubmitKhataRepay}
                className="w-full rounded-lg bg-emerald-600 py-2.5 font-semibold text-white hover:bg-emerald-700"
              >
                Verify Sandbox Callback & Post Khata Repayment
              </button>
            </div>
          )}
        </div>
      </Modal>

      <BarcodeScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={handleBarcodeDetected}
      />

      <InvoicePrintModal
        invoice={viewingInvoice}
        open={Boolean(viewingInvoice)}
        onClose={() => setViewingInvoice(null)}
      />

      <Modal
        open={Boolean(cancelTargetId)}
        onClose={() => setCancelTargetId(null)}
        title="Cancel Pending Order?"
      >
        <div className="space-y-4 text-xs">
          <p className="text-slate-600">
            Your pending order will be cancelled and reserved branch inventory will be released immediately.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCancelTargetId(null)}
              className="rounded-lg border border-slate-300 px-4 py-1.5 font-medium text-slate-700"
            >
              Keep Order
            </button>
            <button
              type="button"
              onClick={handleCancelOrder}
              className="rounded-lg bg-red-600 px-4 py-1.5 font-semibold text-white hover:bg-red-700"
            >
              Yes, Cancel Order
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
