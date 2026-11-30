import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import {
  Crosshair,
  ExternalLink,
  Layers,
  Loader2,
  MapPin,
  Navigation,
  Search,
  ShoppingBag,
  Store,
  Truck,
} from "lucide-react";
import { calculateHaversineDistanceKm } from "@vyaparos/shared";

export type MapStyleId = "osm" | "hot" | "cyclosm";

const OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors';

const MAP_STYLE_CONFIG: Record<
  MapStyleId,
  {
    label: string;
    primaryUrl: string;
    fallbackUrl: string;
    attribution: string;
    maxZoom: number;
  }
> = {
  osm: {
    label: "OpenStreetMap",
    primaryUrl: "/api/v1/storefront/tiles/osm/{z}/{x}/{y}.png",
    fallbackUrl: "https://tile.openstreetmap.de/{z}/{x}/{y}.png",
    attribution: OSM_ATTRIBUTION,
    maxZoom: 19,
  },
  hot: {
    label: "OSM Humanitarian",
    primaryUrl: "/api/v1/storefront/tiles/hot/{z}/{x}/{y}.png",
    fallbackUrl: "https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png",
    attribution: `${OSM_ATTRIBUTION} &middot; Tiles courtesy of Humanitarian OpenStreetMap Team`,
    maxZoom: 19,
  },
  cyclosm: {
    label: "OSM Terrain",
    primaryUrl: "/api/v1/storefront/tiles/cyclosm/{z}/{x}/{y}.png",
    fallbackUrl: "https://{s}.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png",
    attribution: `${OSM_ATTRIBUTION} &middot; CyclOSM`,
    maxZoom: 19,
  },
};

export interface ShopMapPin {
  storeId: string;
  slug: string;
  storeName: string;
  storeNameNe?: string | null;
  branchId: string;
  branchCode: string;
  branchName: string;
  branchNameNe?: string | null;
  city: string;
  address?: string | null;
  phone?: string | null;
  latitude: number;
  longitude: number;
  deliveryRadiusKm: number;
  deliveryAvailable: boolean;
  pickupAvailable: boolean;
  productCount?: number;
  trustScore?: number;
}

export const NEPAL_CITY_PRESETS: Array<{
  id: string;
  label: string;
  labelNe: string;
  lat: number;
  lng: number;
  zoom: number;
}> = [
  { id: "koshi-jhapa", label: "Bhadrapur / Jhapa", labelNe: "भद्रपुर / झापा", lat: 26.585, lng: 88.045, zoom: 11 },
  { id: "biratnagar", label: "Biratnagar", labelNe: "विराटनगर", lat: 26.4551, lng: 87.2797, zoom: 13 },
  { id: "kathmandu", label: "Kathmandu", labelNe: "काठमाडौँ", lat: 27.7041, lng: 85.3076, zoom: 13 },
  { id: "pokhara", label: "Pokhara", labelNe: "पोखरा", lat: 28.2096, lng: 83.9595, zoom: 13 },
  { id: "all-nepal", label: "All Nepal", labelNe: "सम्पूर्ण नेपाल", lat: 27.45, lng: 85.95, zoom: 7 },
];

interface GeoSearchResult {
  displayName: string;
  shortLabel: string;
  lat: number;
  lng: number;
  type: string;
}

interface RoadRouteResult {
  coordinates: [number, number][];
  distanceKm: number;
  durationMinutes: number;
  source: "OSRM" | "STRAIGHT_LINE";
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Mounts an official OpenStreetMap tile layer (`tile.openstreetmap.org` via our compliant
 * same-origin caching proxy so preview domains never trigger Referer blocks), with automatic
 * fallback to OpenStreetMap mirror servers if offline/static.
 */
function createResilientTileLayer(style: MapStyleId): L.TileLayer {
  const cfg = MAP_STYLE_CONFIG[style];
  const customUrl = import.meta.env.VITE_MAP_TILE_URL as string | undefined;
  const layer = L.tileLayer(customUrl || cfg.primaryUrl, {
    maxZoom: cfg.maxZoom,
    subdomains: "abc",
    attribution: cfg.attribution,
  });

  let switchedToFallback = false;
  let errorCount = 0;

  layer.on("tileerror", () => {
    errorCount += 1;
    if (!switchedToFallback && errorCount >= 2) {
      switchedToFallback = true;
      layer.setUrl(cfg.fallbackUrl);
    }
  });

  return layer;
}

/**
 * Keeps Leaflet map canvas sharply sized inside modals, tabs, and responsive grids.
 */
function observeMapContainerResize(container: HTMLElement, map: L.Map): () => void {
  const safeInvalidate = () => {
    try {
      map.invalidateSize({ pan: false });
    } catch {
      // Map already disposed
    }
  };

  const raf = requestAnimationFrame(safeInvalidate);
  const t1 = window.setTimeout(safeInvalidate, 80);
  const t2 = window.setTimeout(safeInvalidate, 260);
  const t3 = window.setTimeout(safeInvalidate, 600);

  let ro: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    ro = new ResizeObserver(() => {
      safeInvalidate();
    });
    ro.observe(container);
  }

  return () => {
    cancelAnimationFrame(raf);
    window.clearTimeout(t1);
    window.clearTimeout(t2);
    window.clearTimeout(t3);
    ro?.disconnect();
  };
}

async function fetchReverseGeocode(lat: number, lng: number): Promise<string | null> {
  try {
    const res = await fetch(
      `/api/v1/storefront/geo/reverse?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`,
      { headers: { Accept: "application/json" } }
    );
    if (res.ok) {
      const json = (await res.json()) as {
        data?: { shortAddress?: string; displayName?: string };
      };
      return json.data?.shortAddress || json.data?.displayName || null;
    }
  } catch {
    // Ignore network errors
  }
  return null;
}

async function searchNepalPlaces(query: string): Promise<GeoSearchResult[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  try {
    const res = await fetch(`/api/v1/storefront/geo/search?q=${encodeURIComponent(q)}`, {
      headers: { Accept: "application/json" },
    });
    if (res.ok) {
      const json = (await res.json()) as { data?: { results?: GeoSearchResult[] } };
      return json.data?.results ?? [];
    }
  } catch {
    // Ignore network errors
  }
  return [];
}

async function fetchRoadRoute(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number
): Promise<RoadRouteResult | null> {
  try {
    const res = await fetch(
      `/api/v1/storefront/geo/route?fromLat=${encodeURIComponent(
        fromLat
      )}&fromLng=${encodeURIComponent(fromLng)}&toLat=${encodeURIComponent(
        toLat
      )}&toLng=${encodeURIComponent(toLng)}`,
      { headers: { Accept: "application/json" } }
    );
    if (res.ok) {
      const json = (await res.json()) as { data?: RoadRouteResult };
      if (json.data && Array.isArray(json.data.coordinates) && json.data.coordinates.length >= 2) {
        return json.data;
      }
    }
  } catch {
    // Ignore and use straight-line fallback
  }
  return null;
}

function createShopDivIcon(params: {
  label: string;
  sublabel: string;
  trustScore?: number;
  isSelected: boolean;
}) {
  const bg = params.isSelected ? "#047857" : "#1d4ed8";
  const ring = params.isSelected ? "0 0 0 4px rgba(16,185,129,0.32)" : "0 2px 8px rgba(15,23,42,0.28)";
  const badge =
    typeof params.trustScore === "number"
      ? `<span style="background:#fef3c7;color:#92400e;font-weight:700;padding:1px 5px;border-radius:9999px;font-size:10px;margin-left:4px;">★${params.trustScore}</span>`
      : "";

  return L.divIcon({
    className: "vyapar-osm-shop-pin",
    iconSize: [200, 46],
    iconAnchor: [22, 42],
    tooltipAnchor: [80, -34],
    html: `
      <div style="display:inline-flex;align-items:center;gap:6px;background:#ffffff;border:2px solid ${bg};border-radius:9999px;padding:3px 10px 3px 4px;box-shadow:${ring};cursor:pointer;white-space:nowrap;max-width:230px;">
        <div style="width:28px;height:28px;border-radius:9999px;background:${bg};color:#ffffff;display:flex;align-items:center;justify-content:center;flex-shrink:0;font-weight:700;font-size:13px;">
          🏪
        </div>
        <div style="overflow:hidden;text-overflow:ellipsis;line-height:1.15;">
          <div style="font-size:11px;font-weight:700;color:#0f172a;overflow:hidden;text-overflow:ellipsis;">
            ${escapeHtml(params.label)}${badge}
          </div>
          <div style="font-size:10px;color:#475569;overflow:hidden;text-overflow:ellipsis;">
            ${escapeHtml(params.sublabel)}
          </div>
        </div>
      </div>
    `,
  });
}

function createUserDivIcon(label: string) {
  return L.divIcon({
    className: "vyapar-osm-user-pin",
    iconSize: [140, 36],
    iconAnchor: [16, 18],
    html: `
      <div style="display:inline-flex;align-items:center;gap:6px;background:#0f172a;color:#ffffff;border:2px solid #38bdf8;border-radius:9999px;padding:3px 10px 3px 6px;box-shadow:0 0 0 5px rgba(56,189,248,0.28);white-space:nowrap;">
        <span style="width:10px;height:10px;border-radius:9999px;background:#38bdf8;display:inline-block;"></span>
        <span style="font-size:11px;font-weight:700;">${escapeHtml(label)}</span>
      </div>
    `,
  });
}

function MapStyleSwitcher({
  style,
  onChange,
}: {
  style: MapStyleId;
  onChange: (next: MapStyleId) => void;
}) {
  return (
    <div className="inline-flex items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[10px]">
      <Layers className="ml-1 mr-0.5 h-3 w-3 text-slate-500" />
      {(["osm", "hot", "cyclosm"] as const).map((id) => (
        <button
          key={id}
          type="button"
          onClick={() => onChange(id)}
          className={`rounded-md px-2 py-0.5 font-semibold transition ${
            style === id
              ? "bg-white text-slate-900 shadow-sm"
              : "text-slate-600 hover:text-slate-900"
          }`}
        >
          {MAP_STYLE_CONFIG[id].label}
        </button>
      ))}
    </div>
  );
}

function MapPlaceSearchInput({
  placeholder,
  onSelectPlace,
}: {
  placeholder: string;
  onSelectPlace: (place: GeoSearchResult) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<GeoSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);

  const runSearch = useCallback(async (q: string) => {
    if (q.trim().length < 2) {
      setResults([]);
      return;
    }
    setLoading(true);
    const items = await searchNepalPlaces(q);
    setResults(items);
    setLoading(false);
    setOpen(true);
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setOpen(false);
      return;
    }
    const timer = window.setTimeout(() => {
      void runSearch(trimmed);
    }, 320);
    return () => window.clearTimeout(timer);
  }, [query, runSearch]);

  return (
    <div className="relative w-full sm:w-64">
      <div className="relative flex items-center">
        <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => {
            if (results.length > 0) setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (results[0]) {
                onSelectPlace(results[0]);
                setQuery(results[0].shortLabel);
                setOpen(false);
              } else {
                void runSearch(query);
              }
            }
          }}
          placeholder={placeholder}
          className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-7 pr-7 text-[11px] text-slate-800 placeholder:text-slate-400 focus:border-brand-500 focus:bg-white focus:outline-none"
        />
        {loading && <Loader2 className="absolute right-2 h-3.5 w-3.5 animate-spin text-brand-600" />}
      </div>

      {open && results.length > 0 && (
        <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-52 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-xl">
          {results.map((item, idx) => (
            <button
              key={`${item.lat}-${item.lng}-${idx}`}
              type="button"
              onClick={() => {
                onSelectPlace(item);
                setQuery(item.shortLabel);
                setOpen(false);
              }}
              className="flex w-full items-start gap-2 px-2.5 py-1.5 text-left text-[11px] hover:bg-brand-50"
            >
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-600" />
              <div className="min-w-0">
                <div className="truncate font-semibold text-slate-800">{item.shortLabel}</div>
                <div className="truncate text-[10px] text-slate-500">{item.displayName}</div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Interactive OpenStreetMap Store Locator.
 * Clicking ANY shop pin directly triggers `onSelectShop` to open that shop & branch's live inventory!
 */
export function OpenStreetMapStoreLocator({
  pins,
  locale = "en",
  activeBranchId,
  customerCoords,
  onCustomerCoordsChange,
  onSelectShop,
  heightClass = "h-[390px]",
}: {
  pins: ShopMapPin[];
  locale?: "en" | "ne";
  activeBranchId?: string | null;
  customerCoords?: { lat: number; lng: number } | null;
  onCustomerCoordsChange?: (coords: { lat: number; lng: number }) => void;
  onSelectShop: (pin: ShopMapPin) => void;
  heightClass?: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const hasFittedInitialBoundsRef = useRef(false);
  const [mapStyle, setMapStyle] = useState<MapStyleId>("osm");
  const [locating, setLocating] = useState(false);
  const [geoStatus, setGeoStatus] = useState<string | null>(null);

  const selectedPin = useMemo(
    () => pins.find((p) => p.branchId === activeBranchId) ?? null,
    [pins, activeBranchId]
  );

  // Initialize Leaflet map once
  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) return;

    const initialCenter: [number, number] = selectedPin
      ? [selectedPin.latitude, selectedPin.longitude]
      : [26.585, 88.045]; // Koshi / Jhapa default (Bhadrapur & Birtamode)
    const initialZoom = selectedPin ? 14 : 7;

    const map = L.map(container, {
      center: initialCenter,
      zoom: initialZoom,
      scrollWheelZoom: true,
      zoomControl: true,
    });

    const tileLayer = createResilientTileLayer("osm").addTo(map);
    const layerGroup = L.layerGroup().addTo(map);

    mapRef.current = map;
    tileLayerRef.current = tileLayer;
    markersLayerRef.current = layerGroup;

    const disconnectResize = observeMapContainerResize(container, map);

    return () => {
      disconnectResize();
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      markersLayerRef.current = null;
      hasFittedInitialBoundsRef.current = false;
    };
  }, []);

  // Swap tile style cleanly when user toggles Street HD / OSM Detailed / Satellite
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    tileLayerRef.current = createResilientTileLayer(mapStyle).addTo(map);
  }, [mapStyle]);

  // Allow clicking map background to pin customer location (when callback provided)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !onCustomerCoordsChange) return;

    const handleMapClick = (e: L.LeafletMouseEvent) => {
      const coords = {
        lat: Number(e.latlng.lat.toFixed(6)),
        lng: Number(e.latlng.lng.toFixed(6)),
      };
      onCustomerCoordsChange(coords);
      void fetchReverseGeocode(coords.lat, coords.lng).then((addr) => {
        setGeoStatus(
          addr
            ? locale === "ne"
              ? `पिन गरिएको ठेगाना: ${addr}`
              : `Pinned location: ${addr}`
            : locale === "ne"
            ? `तपाईंको स्थान सेट भयो (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)})`
            : `Pinned your location (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)})`
        );
      });
    };

    map.on("click", handleMapClick);
    return () => {
      map.off("click", handleMapClick);
    };
  }, [onCustomerCoordsChange, locale]);

  // Render shop pins, delivery radius circles, and customer GPS marker
  useEffect(() => {
    const map = mapRef.current;
    const layerGroup = markersLayerRef.current;
    if (!map || !layerGroup) return;

    layerGroup.clearLayers();

    for (const pin of pins) {
      const isSelected = pin.branchId === activeBranchId;
      const distKm = customerCoords
        ? calculateHaversineDistanceKm(
            customerCoords.lat,
            customerCoords.lng,
            pin.latitude,
            pin.longitude
          )
        : null;

      // Subtle delivery coverage circle for each branch
      if (pin.deliveryAvailable && pin.deliveryRadiusKm > 0) {
        L.circle([pin.latitude, pin.longitude], {
          radius: pin.deliveryRadiusKm * 1000,
          color: isSelected ? "#059669" : "#3b82f6",
          weight: isSelected ? 2 : 1,
          fillColor: isSelected ? "#10b981" : "#60a5fa",
          fillOpacity: isSelected ? 0.11 : 0.05,
          interactive: false,
        }).addTo(layerGroup);
      }

      const displayName =
        locale === "ne" && pin.storeNameNe ? pin.storeNameNe : pin.storeName;
      const branchLabel =
        distKm !== null
          ? `${pin.city} • ${distKm} km`
          : `${pin.city} • ${pin.deliveryAvailable ? `${pin.deliveryRadiusKm}km delivery` : "Pickup"}`;

      const marker = L.marker([pin.latitude, pin.longitude], {
        icon: createShopDivIcon({
          label: displayName,
          sublabel: branchLabel,
          trustScore: pin.trustScore,
          isSelected,
        }),
      });

      marker.bindTooltip(
        `<div style="font-size:11px;line-height:1.35;">
          <strong>${escapeHtml(displayName)}</strong> — ${escapeHtml(pin.branchName)}<br/>
          <span style="color:#047857;font-weight:600;">${
            locale === "ne"
              ? "सामान हेर्न र अर्डर गर्न क्लिक गर्नुहोस् →"
              : "Click pin to view live stock & order →"
          }</span>
        </div>`,
        { direction: "top", sticky: false }
      );

      // Direct 1-click navigation/selection into this shop & branch's inventory!
      marker.on("click", (ev) => {
        L.DomEvent.stopPropagation(ev);
        onSelectShop(pin);
      });

      marker.addTo(layerGroup);
    }

    if (customerCoords) {
      const youMarker = L.marker([customerCoords.lat, customerCoords.lng], {
        icon: createUserDivIcon(locale === "ne" ? "तपाईंको स्थान" : "Your Location"),
        zIndexOffset: 900,
      });
      youMarker.addTo(layerGroup);
    }

    // Fit all Nepal shop pins into view the first time pins arrive (if no single branch is locked)
    if (!selectedPin && pins.length > 0 && !hasFittedInitialBoundsRef.current) {
      hasFittedInitialBoundsRef.current = true;
      const bounds = L.latLngBounds(pins.map((p) => [p.latitude, p.longitude] as [number, number]));
      if (bounds.isValid()) {
        map.fitBounds(bounds.pad(0.24), { maxZoom: 13 });
      }
    }
  }, [pins, activeBranchId, customerCoords, locale, onSelectShop, selectedPin]);

  // Smoothly fly to newly selected branch when changed externally
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedPin) return;
    map.flyTo([selectedPin.latitude, selectedPin.longitude], 14, { duration: 0.7 });
  }, [selectedPin?.branchId]);

  const handleUseMyGps = () => {
    if (!("geolocation" in navigator)) {
      setGeoStatus("Browser GPS unavailable — click anywhere on the map or search your chowk/city.");
      return;
    }
    setLocating(true);
    setGeoStatus(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const coords = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        };
        onCustomerCoordsChange?.(coords);
        mapRef.current?.flyTo([coords.lat, coords.lng], 13, { duration: 0.8 });
        void fetchReverseGeocode(coords.lat, coords.lng).then((addr) => {
          setGeoStatus(
            addr
              ? `GPS locked: ${addr} — showing nearest shops & delivery zones`
              : locale === "ne"
              ? "GPS स्थान फेला पर्‍यो — नजिकका पसलहरू देखाइँदैछ"
              : "GPS locked — showing nearest shops & delivery zones"
          );
        });
      },
      () => {
        setLocating(false);
        // Helpful fallback: center on Bhadrapur/Jhapa and let customer click exact spot
        mapRef.current?.flyTo([26.5446, 88.0948], 12, { duration: 0.7 });
        setGeoStatus(
          locale === "ne"
            ? "GPS अनुमति प्राप्त भएन — नक्सामा क्लिक वा सहर खोजेर आफ्नो स्थान छान्नुहोस्।"
            : "GPS permission unavailable — click anywhere on the street map or search your chowk above."
        );
      },
      { enableHighAccuracy: true, timeout: 7000 }
    );
  };

  const handleCityJump = (lat: number, lng: number, zoom: number) => {
    mapRef.current?.flyTo([lat, lng], zoom, { duration: 0.75 });
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      {/* Top Map Control Bar */}
      <div className="flex flex-col gap-2.5 border-b border-slate-200 bg-slate-50/90 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600 text-white shadow-sm">
              <MapPin className="h-4 w-4" />
            </span>
            <div>
              <h3 className="text-xs font-bold text-slate-900 sm:text-sm">
                {locale === "ne"
                  ? "OpenStreetMap पसल नक्सा — पसलको पिनमा क्लिक गरी सिधै अर्डर गर्नुहोस्"
                  : "OpenStreetMap Shop Locator — Click Any Shop Pin to Open Catalog & Order"}
              </h3>
              <p className="text-[11px] text-slate-500">
                {pins.length} active branch{pins.length === 1 ? "" : "es"} on OpenStreetMap •{" "}
                {onCustomerCoordsChange
                  ? locale === "ne"
                    ? "नक्सामा क्लिक गरेर डेलिभरी दूरी जाँच्नुहोस्"
                    : "Click anywhere on OpenStreetMap to check exact delivery distance"
                  : "Pan, zoom, or search any tole/chowk across Nepal"}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <MapStyleSwitcher style={mapStyle} onChange={setMapStyle} />
            <button
              type="button"
              onClick={handleUseMyGps}
              disabled={locating}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
            >
              <Crosshair className="h-3.5 w-3.5 text-sky-400" />
              <span>
                {locating
                  ? "Locating..."
                  : locale === "ne"
                  ? "मेरो नजिक (GPS)"
                  : "Near Me (GPS)"}
              </span>
            </button>
          </div>
        </div>

        {/* Place Search + Nepal Quick City Presets */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <MapPlaceSearchInput
            placeholder={
              locale === "ne"
                ? "चोक, टोल वा सहर खोज्नुहोस् (जस्तै: भद्रपुर, न्यूरोड)..."
                : "Search Nepal street, chowk, tole or city..."
            }
            onSelectPlace={(place) => {
              mapRef.current?.flyTo([place.lat, place.lng], 14, { duration: 0.75 });
              onCustomerCoordsChange?.({
                lat: Number(place.lat.toFixed(6)),
                lng: Number(place.lng.toFixed(6)),
              });
              setGeoStatus(`Centered on ${place.shortLabel}`);
            }}
          />

          <div className="flex flex-wrap items-center gap-1.5">
            {NEPAL_CITY_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleCityJump(preset.lat, preset.lng, preset.zoom)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-brand-400 hover:bg-brand-50 hover:text-brand-700"
              >
                {locale === "ne" ? preset.labelNe : preset.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Interactive Street Map Canvas */}
      <div className="relative isolate z-0">
        <div ref={containerRef} className={`w-full ${heightClass}`} />
      </div>

      {/* Quick Shop Chips Strip Below Map (1-Click Open Store) */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white px-3.5 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold text-slate-500">
            {locale === "ne" ? "छिटो पसल छान्नुहोस्:" : "Quick open shop:"}
          </span>
          {pins.slice(0, 6).map((pin) => {
            const isSelected = pin.branchId === activeBranchId;
            const distKm = customerCoords
              ? calculateHaversineDistanceKm(
                  customerCoords.lat,
                  customerCoords.lng,
                  pin.latitude,
                  pin.longitude
                )
              : null;
            return (
              <button
                key={pin.branchId}
                type="button"
                onClick={() => onSelectShop(pin)}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition ${
                  isSelected
                    ? "border-emerald-600 bg-emerald-600 text-white"
                    : "border-slate-200 bg-slate-50 text-slate-700 hover:border-brand-400 hover:bg-brand-50 hover:text-brand-800"
                }`}
              >
                <Store className="h-3 w-3" />
                <span>{locale === "ne" && pin.storeNameNe ? pin.storeNameNe : pin.storeName}</span>
                <span className={isSelected ? "text-emerald-100" : "text-slate-400"}>
                  ({pin.city}
                  {distKm !== null ? ` · ${distKm}km` : ""})
                </span>
              </button>
            );
          })}
        </div>

        {geoStatus && <span className="text-[11px] font-medium text-brand-700">{geoStatus}</span>}
      </div>
    </div>
  );
}

/**
 * Interactive OpenStreetMap Checkout Helper:
 * - In DELIVERY mode: lets customer click the map, search their chowk, or tap GPS to drop their exact house gate pin,
 *   computes live road route & distance from the shop branch, checks delivery radius, and reverse-geocodes street landmark!
 * - In PICKUP mode: shows the shop branch counter pin on the street map + 1-click external directions link!
 */
export function OpenStreetMapFulfillmentPicker({
  mode,
  branchName,
  branchAddress,
  branchLat,
  branchLng,
  deliveryRadiusKm = 10,
  deliveryPin,
  onChangeDeliveryPin,
  onReverseGeocodeAddress,
}: {
  mode: "PICKUP" | "DELIVERY";
  branchName: string;
  branchAddress?: string | null;
  branchLat?: number | null;
  branchLng?: number | null;
  deliveryRadiusKm?: number;
  deliveryPin: { lat: number; lng: number } | null;
  onChangeDeliveryPin: (coords: { lat: number; lng: number }) => void;
  onReverseGeocodeAddress?: (suggestedAddress: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const [mapStyle, setMapStyle] = useState<MapStyleId>("osm");
  const [lookingUpAddress, setLookingUpAddress] = useState(false);
  const [roadRoute, setRoadRoute] = useState<RoadRouteResult | null>(null);

  const shopLat = branchLat ?? 26.5444;
  const shopLng = branchLng ?? 88.0944;

  const straightDistanceKm = useMemo(() => {
    if (!deliveryPin) return null;
    return calculateHaversineDistanceKm(shopLat, shopLng, deliveryPin.lat, deliveryPin.lng);
  }, [shopLat, shopLng, deliveryPin]);

  const effectiveDistanceKm = roadRoute?.distanceKm ?? straightDistanceKm;

  const reverseGeocode = useCallback(
    async (lat: number, lng: number) => {
      if (!onReverseGeocodeAddress) return;
      setLookingUpAddress(true);
      try {
        const suggested = await fetchReverseGeocode(lat, lng);
        if (suggested) {
          onReverseGeocodeAddress(suggested);
        }
      } finally {
        setLookingUpAddress(false);
      }
    },
    [onReverseGeocodeAddress]
  );

  // Fetch street-following OSRM road route whenever delivery pin changes
  useEffect(() => {
    let cancelled = false;
    if (mode !== "DELIVERY" || !deliveryPin) {
      setRoadRoute(null);
      return;
    }
    void fetchRoadRoute(shopLat, shopLng, deliveryPin.lat, deliveryPin.lng).then((res) => {
      if (!cancelled) setRoadRoute(res);
    });
    return () => {
      cancelled = true;
    };
  }, [mode, shopLat, shopLng, deliveryPin?.lat, deliveryPin?.lng]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) return;

    const map = L.map(container, {
      center: [shopLat, shopLng],
      zoom: 14,
      scrollWheelZoom: true,
    });

    const tileLayer = createResilientTileLayer("osm").addTo(map);
    const layer = L.layerGroup().addTo(map);
    mapRef.current = map;
    tileLayerRef.current = tileLayer;
    layerRef.current = layer;

    const disconnectResize = observeMapContainerResize(container, map);

    return () => {
      disconnectResize();
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      layerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    tileLayerRef.current = createResilientTileLayer(mapStyle).addTo(map);
  }, [mapStyle]);

  // Rebind click handler when mode changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const onMapClick = (e: L.LeafletMouseEvent) => {
      if (mode !== "DELIVERY") return;
      const coords = {
        lat: Number(e.latlng.lat.toFixed(6)),
        lng: Number(e.latlng.lng.toFixed(6)),
      };
      onChangeDeliveryPin(coords);
      void reverseGeocode(coords.lat, coords.lng);
    };

    map.on("click", onMapClick);
    return () => {
      map.off("click", onMapClick);
    };
  }, [mode, onChangeDeliveryPin, reverseGeocode]);

  // Render shop pin + delivery zone + customer's dropped house pin + road route
  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();

    if (mode === "DELIVERY") {
      L.circle([shopLat, shopLng], {
        radius: deliveryRadiusKm * 1000,
        color: "#059669",
        weight: 1.5,
        fillColor: "#10b981",
        fillOpacity: 0.08,
        interactive: false,
      }).addTo(layer);
    }

    L.marker([shopLat, shopLng], {
      icon: createShopDivIcon({
        label: branchName,
        sublabel: mode === "PICKUP" ? "Pickup Counter" : "Dispatch Branch",
        isSelected: true,
      }),
    }).addTo(layer);

    if (mode === "DELIVERY" && deliveryPin) {
      L.marker([deliveryPin.lat, deliveryPin.lng], {
        icon: createUserDivIcon("Delivery Gate"),
      }).addTo(layer);

      const pathCoords: [number, number][] =
        roadRoute && roadRoute.coordinates.length >= 2
          ? roadRoute.coordinates
          : [
              [shopLat, shopLng],
              [deliveryPin.lat, deliveryPin.lng],
            ];

      L.polyline(pathCoords, {
        color: "#0284c7",
        weight: roadRoute?.source === "OSRM" ? 4 : 2.5,
        opacity: 0.9,
        dashArray: roadRoute?.source === "OSRM" ? undefined : "5 5",
      }).addTo(layer);
    }
  }, [mode, shopLat, shopLng, branchName, deliveryRadiusKm, deliveryPin, roadRoute]);

  // Recenter when branch changes
  useEffect(() => {
    mapRef.current?.setView([shopLat, shopLng], 14);
  }, [shopLat, shopLng]);

  const handlePinGps = () => {
    if (!("geolocation" in navigator)) {
      const near = {
        lat: Number((shopLat + 0.006).toFixed(6)),
        lng: Number((shopLng + 0.005).toFixed(6)),
      };
      onChangeDeliveryPin(near);
      mapRef.current?.flyTo([near.lat, near.lng], 15, { duration: 0.6 });
      void reverseGeocode(near.lat, near.lng);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        };
        onChangeDeliveryPin(coords);
        mapRef.current?.flyTo([coords.lat, coords.lng], 15, { duration: 0.6 });
        void reverseGeocode(coords.lat, coords.lng);
      },
      () => {
        const near = {
          lat: Number((shopLat + 0.006).toFixed(6)),
          lng: Number((shopLng + 0.005).toFixed(6)),
        };
        onChangeDeliveryPin(near);
        mapRef.current?.flyTo([near.lat, near.lng], 15, { duration: 0.6 });
        void reverseGeocode(near.lat, near.lng);
      },
      { timeout: 6000 }
    );
  };

  const osmDirectionsUrl = `https://www.openstreetmap.org/?mlat=${shopLat}&mlon=${shopLng}#map=16/${shopLat}/${shopLng}`;

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
      <div className="flex flex-col gap-2 border-b border-slate-200 bg-white px-3 py-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11px]">
            {mode === "DELIVERY" ? (
              <span className="flex items-center gap-1 font-semibold text-slate-800">
                <Truck className="h-3.5 w-3.5 text-brand-600" />
                Tap street map or search chowk to pin delivery gate ({deliveryRadiusKm} km zone)
              </span>
            ) : (
              <span className="flex items-center gap-1 font-semibold text-slate-800">
                <ShoppingBag className="h-3.5 w-3.5 text-emerald-600" />
                Pickup Location: {branchAddress || branchName}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <MapStyleSwitcher style={mapStyle} onChange={setMapStyle} />
            {mode === "DELIVERY" ? (
              <button
                type="button"
                onClick={handlePinGps}
                className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2 py-1 text-[10px] font-semibold text-white hover:bg-slate-800"
              >
                <Navigation className="h-3 w-3 text-sky-400" />
                Pin My GPS
              </button>
            ) : (
              <a
                href={osmDirectionsUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[10px] font-semibold text-brand-700 hover:bg-brand-50"
              >
                Open in OSM <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        </div>

        {mode === "DELIVERY" && (
          <MapPlaceSearchInput
            placeholder="Search your delivery street, chowk or landmark..."
            onSelectPlace={(place) => {
              const coords = {
                lat: Number(place.lat.toFixed(6)),
                lng: Number(place.lng.toFixed(6)),
              };
              onChangeDeliveryPin(coords);
              mapRef.current?.flyTo([coords.lat, coords.lng], 15, { duration: 0.65 });
              onReverseGeocodeAddress?.(place.shortLabel);
            }}
          />
        )}
      </div>

      <div className="relative isolate z-0">
        <div ref={containerRef} className="h-52 w-full cursor-crosshair" />
      </div>

      {mode === "DELIVERY" && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white px-3 py-1.5 text-[11px]">
          {deliveryPin ? (
            <>
              <span className="font-mono text-slate-600">
                Pin: {deliveryPin.lat.toFixed(4)}, {deliveryPin.lng.toFixed(4)}
                {lookingUpAddress ? " · Detecting street..." : ""}
              </span>
              {effectiveDistanceKm !== null && (
                <span
                  className={`rounded-full px-2 py-0.5 font-semibold ${
                    (straightDistanceKm ?? effectiveDistanceKm) <= deliveryRadiusKm
                      ? "bg-emerald-100 text-emerald-800"
                      : "bg-amber-100 text-amber-800"
                  }`}
                >
                  {effectiveDistanceKm} km road route
                  {roadRoute?.durationMinutes ? ` (~${roadRoute.durationMinutes} min)` : ""}
                  {(straightDistanceKm ?? effectiveDistanceKm) <= deliveryRadiusKm
                    ? " ✓ In Zone"
                    : " (Extended Area)"}
                </span>
              )}
            </>
          ) : (
            <span className="text-slate-500">
              Click anywhere on the street map above to mark your house/chowk for faster delivery.
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Interactive OpenStreetMap Branch Pin & Delivery Radius Editor for Merchants (/settings -> Branches).
 * Lets business owners click on the map, search their chowk, or jump to a Nepal city to pin their exact shop entrance.
 */
export function OpenStreetMapBranchPinEditor({
  branchName,
  latitude,
  longitude,
  deliveryRadiusKm,
  onChangeCoords,
}: {
  branchName: string;
  latitude: number | null;
  longitude: number | null;
  deliveryRadiusKm: number;
  onChangeCoords: (coords: { lat: number; lng: number }) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const [mapStyle, setMapStyle] = useState<MapStyleId>("osm");
  const [detectedStreet, setDetectedStreet] = useState<string | null>(null);

  const centerLat = latitude ?? 26.5444;
  const centerLng = longitude ?? 88.0944;

  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) return;

    const map = L.map(container, {
      center: [centerLat, centerLng],
      zoom: latitude !== null ? 14 : 7,
      scrollWheelZoom: true,
    });

    const tileLayer = createResilientTileLayer("osm").addTo(map);
    const layer = L.layerGroup().addTo(map);
    mapRef.current = map;
    tileLayerRef.current = tileLayer;
    layerRef.current = layer;

    const disconnectResize = observeMapContainerResize(container, map);
    return () => {
      disconnectResize();
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      layerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    tileLayerRef.current = createResilientTileLayer(mapStyle).addTo(map);
  }, [mapStyle]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const onClick = (e: L.LeafletMouseEvent) => {
      const coords = {
        lat: Number(e.latlng.lat.toFixed(6)),
        lng: Number(e.latlng.lng.toFixed(6)),
      };
      onChangeCoords(coords);
      void fetchReverseGeocode(coords.lat, coords.lng).then((addr) => {
        if (addr) setDetectedStreet(addr);
      });
    };
    map.on("click", onClick);
    return () => {
      map.off("click", onClick);
    };
  }, [onChangeCoords]);

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    layer.clearLayers();

    if (latitude !== null && longitude !== null) {
      if (deliveryRadiusKm > 0) {
        L.circle([latitude, longitude], {
          radius: deliveryRadiusKm * 1000,
          color: "#059669",
          weight: 1.5,
          fillColor: "#10b981",
          fillOpacity: 0.1,
          interactive: false,
        }).addTo(layer);
      }

      L.marker([latitude, longitude], {
        icon: createShopDivIcon({
          label: branchName || "Shop Pin",
          sublabel: `${deliveryRadiusKm} km delivery radius`,
          isSelected: true,
        }),
      }).addTo(layer);
    }
  }, [branchName, latitude, longitude, deliveryRadiusKm]);

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
      <div className="flex flex-col gap-2 border-b border-slate-200 bg-white px-3 py-2">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="text-[11px] font-semibold text-slate-800">
            Click street map or search chowk to pin exact shop entrance
          </span>
          <MapStyleSwitcher style={mapStyle} onChange={setMapStyle} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <MapPlaceSearchInput
            placeholder="Search shop chowk, street or municipality..."
            onSelectPlace={(place) => {
              const coords = {
                lat: Number(place.lat.toFixed(6)),
                lng: Number(place.lng.toFixed(6)),
              };
              onChangeCoords(coords);
              setDetectedStreet(place.shortLabel);
              mapRef.current?.flyTo([coords.lat, coords.lng], 15, { duration: 0.65 });
            }}
          />
          <div className="flex flex-wrap gap-1">
            {NEPAL_CITY_PRESETS.slice(0, 4).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => mapRef.current?.flyTo([p.lat, p.lng], p.zoom, { duration: 0.6 })}
                className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-700 hover:border-brand-400"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="relative isolate z-0">
        <div ref={containerRef} className="h-56 w-full cursor-crosshair" />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white px-3 py-1.5 text-[11px] text-slate-600">
        {latitude !== null && longitude !== null ? (
          <span className="font-mono font-semibold text-emerald-800">
            Pinned: {latitude.toFixed(5)}, {longitude.toFixed(5)}
            {detectedStreet ? ` · ${detectedStreet}` : ""}
          </span>
        ) : (
          <span>Tap anywhere on the street map to set your shop&apos;s GPS coordinates</span>
        )}
        <span>Delivery Circle: {deliveryRadiusKm} km</span>
      </div>
    </div>
  );
}

/**
 * Live Order Route OpenStreetMap (Shop Counter <-> Customer Delivery Gate).
 * Used in both Customer Order Tracking (/store/:slug -> Orders) and Merchant Dispatch (/orders).
 */
export function OpenStreetMapOrderRouteView({
  branchName,
  branchAddress,
  branchLat,
  branchLng,
  fulfillmentType,
  deliveryAddress,
  deliveryLat,
  deliveryLng,
}: {
  branchName: string;
  branchAddress?: string | null;
  branchLat?: number | null;
  branchLng?: number | null;
  fulfillmentType?: string;
  deliveryAddress?: string | null;
  deliveryLat?: number | null;
  deliveryLng?: number | null;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const [mapStyle, setMapStyle] = useState<MapStyleId>("osm");
  const [roadRoute, setRoadRoute] = useState<RoadRouteResult | null>(null);

  const sLat = branchLat ?? 26.5444;
  const sLng = branchLng ?? 88.0944;
  const hasDeliveryPin =
    fulfillmentType === "DELIVERY" &&
    typeof deliveryLat === "number" &&
    typeof deliveryLng === "number";

  const straightDistKm = useMemo(() => {
    if (!hasDeliveryPin) return null;
    return calculateHaversineDistanceKm(sLat, sLng, deliveryLat!, deliveryLng!);
  }, [hasDeliveryPin, sLat, sLng, deliveryLat, deliveryLng]);

  const effectiveDistKm = roadRoute?.distanceKm ?? straightDistKm;

  useEffect(() => {
    let cancelled = false;
    if (!hasDeliveryPin) {
      setRoadRoute(null);
      return;
    }
    void fetchRoadRoute(sLat, sLng, deliveryLat!, deliveryLng!).then((res) => {
      if (!cancelled) setRoadRoute(res);
    });
    return () => {
      cancelled = true;
    };
  }, [hasDeliveryPin, sLat, sLng, deliveryLat, deliveryLng]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) return;

    const map = L.map(container, {
      center: [sLat, sLng],
      zoom: 14,
      scrollWheelZoom: true,
    });

    const tileLayer = createResilientTileLayer("osm").addTo(map);
    const routeLayer = L.layerGroup().addTo(map);

    mapRef.current = map;
    tileLayerRef.current = tileLayer;
    routeLayerRef.current = routeLayer;

    const disconnectResize = observeMapContainerResize(container, map);
    return () => {
      disconnectResize();
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      routeLayerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    tileLayerRef.current = createResilientTileLayer(mapStyle).addTo(map);
  }, [mapStyle]);

  useEffect(() => {
    const map = mapRef.current;
    const routeLayer = routeLayerRef.current;
    if (!map || !routeLayer) return;

    routeLayer.clearLayers();

    L.marker([sLat, sLng], {
      icon: createShopDivIcon({
        label: branchName,
        sublabel: fulfillmentType === "DELIVERY" ? "Dispatch Shop" : "Pickup Counter",
        isSelected: true,
      }),
    }).addTo(routeLayer);

    if (hasDeliveryPin) {
      L.marker([deliveryLat!, deliveryLng!], {
        icon: createUserDivIcon("Delivery Gate"),
      }).addTo(routeLayer);

      const pathCoords: [number, number][] =
        roadRoute && roadRoute.coordinates.length >= 2
          ? roadRoute.coordinates
          : [
              [sLat, sLng],
              [deliveryLat!, deliveryLng!],
            ];

      L.polyline(pathCoords, {
        color: "#0284c7",
        weight: roadRoute?.source === "OSRM" ? 4 : 3,
        opacity: 0.9,
        dashArray: roadRoute?.source === "OSRM" ? undefined : "6 6",
      }).addTo(routeLayer);

      const bounds = L.latLngBounds(pathCoords);
      if (bounds.isValid()) {
        map.fitBounds(bounds.pad(0.26), { maxZoom: 15 });
      }
    } else {
      map.setView([sLat, sLng], 15);
    }
  }, [sLat, sLng, hasDeliveryPin, deliveryLat, deliveryLng, branchName, fulfillmentType, roadRoute]);

  const targetLat = hasDeliveryPin ? deliveryLat! : sLat;
  const targetLng = hasDeliveryPin ? deliveryLng! : sLng;
  const externalOsmUrl = hasDeliveryPin
    ? `https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${sLat}%2C${sLng}%3B${deliveryLat}%2C${deliveryLng}`
    : `https://www.openstreetmap.org/?mlat=${targetLat}&mlon=${targetLng}#map=16/${targetLat}/${targetLng}`;

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-2 text-xs">
        <div className="flex items-center gap-1.5 font-semibold text-slate-800">
          {fulfillmentType === "DELIVERY" ? (
            <>
              <Truck className="h-3.5 w-3.5 text-brand-600" />
              <span>
                Delivery Route: {branchName} → {deliveryAddress || "Customer Pin"}
                {effectiveDistKm !== null ? ` (${effectiveDistKm} km` : ""}
                {effectiveDistKm !== null && roadRoute?.durationMinutes
                  ? ` · ~${roadRoute.durationMinutes} min)`
                  : effectiveDistKm !== null
                  ? ")"
                  : ""}
              </span>
            </>
          ) : (
            <>
              <Store className="h-3.5 w-3.5 text-emerald-600" />
              <span>Pickup Counter: {branchAddress || branchName}</span>
            </>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <MapStyleSwitcher style={mapStyle} onChange={setMapStyle} />
          <a
            href={externalOsmUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700 hover:bg-brand-50"
          >
            Directions <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>
      <div className="relative isolate z-0">
        <div ref={containerRef} className="h-56 w-full" />
      </div>
    </div>
  );
}
