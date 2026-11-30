import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  calculateBusinessTrustScore,
  calculateInvoiceTotals,
  type TaxMode,
} from "@vyaparos/accounting";
import { calculateHaversineDistanceKm, formatNPR } from "@vyaparos/shared";
import { prisma } from "../database/prisma.js";
import {
  assertDigitalGatewayAllowed,
  initiateNepalQrSession,
} from "../integrations/nepalGateways.js";
import { sendOtpEmailInBackground } from "../integrations/mailer.js";
import { AppError } from "../utils/errors.js";
import { buildOnlineBillPayload } from "../utils/onlineBill.js";
import { writeAuditLog } from "../utils/audit.js";
import {
  isValidEmailAddress,
  issueEmailOtpChallenge,
  normalizeEmail,
  verifyEmailOtpChallenge,
} from "../utils/otp.js";

interface CustomerJwtPayload {
  scope: "CUSTOMER_PORTAL";
  organizationId: string;
  slug: string;
  customerId: string;
  customerEmail: string;
  customerPhone: string;
}

const verifiedStorefrontQrSessions = new Map<
  string,
  { organizationId: string; amountPaisa: number; provider: string; verifiedAt: number }
>();

const NEPAL_PHONE_REGEX = /^9[678]\d{8}$/;

function parseCustomerToken(app: FastifyInstance, request: FastifyRequest, expectedOrgId: string): CustomerJwtPayload {
  const rawToken =
    (request.headers["x-customer-token"] as string | undefined) ||
    (request.headers.authorization?.startsWith("Bearer ")
      ? request.headers.authorization.slice(7)
      : undefined);

  if (!rawToken) {
    throw new AppError(
      401,
      "CUSTOMER_AUTH_REQUIRED",
      "Please sign in with your email verification code to access your customer account."
    );
  }

  let decoded: CustomerJwtPayload;
  try {
    decoded = app.jwt.verify<CustomerJwtPayload>(rawToken);
  } catch {
    throw new AppError(
      401,
      "INVALID_CUSTOMER_TOKEN",
      "Customer session expired. Please verify your email address again."
    );
  }

  if (decoded.scope !== "CUSTOMER_PORTAL" || decoded.organizationId !== expectedOrgId) {
    throw new AppError(403, "FORBIDDEN_CUSTOMER_SCOPE", "This customer session belongs to a different store.");
  }

  return decoded;
}

const NEPAL_CITY_COORDS: Record<string, { lat: number; lng: number; label: string }> = {
  bhadrapur: { lat: 26.5446, lng: 88.0948, label: "Bhadrapur, Jhapa, Koshi Province" },
  birtamode: { lat: 26.6432, lng: 87.9912, label: "Birtamode (Mukti Chowk), Jhapa" },
  damak: { lat: 26.6626, lng: 87.6968, label: "Damak, Jhapa, Koshi Province" },
  mechinagar: { lat: 26.6499, lng: 88.1563, label: "Mechinagar (Kakarbhitta), Jhapa" },
  kakarbhitta: { lat: 26.6499, lng: 88.1563, label: "Kakarbhitta, Jhapa" },
  ilam: { lat: 26.9094, lng: 87.9282, label: "Ilam Bazaar, Koshi Province" },
  biratnagar: { lat: 26.4551, lng: 87.2797, label: "Biratnagar (Traffic Chowk), Morang" },
  itahari: { lat: 26.6646, lng: 87.2718, label: "Itahari Chowk, Sunsari" },
  dharan: { lat: 26.812, lng: 87.2835, label: "Dharan (Bhanu Chowk), Sunsari" },
  janakpur: { lat: 26.7288, lng: 85.9263, label: "Janakpurdham, Madhesh Province" },
  birgunj: { lat: 27.0104, lng: 84.877, label: "Birgunj, Parsa, Madhesh Province" },
  kathmandu: { lat: 27.7041, lng: 85.3076, label: "Kathmandu (New Road), Bagmati" },
  lalitpur: { lat: 27.6683, lng: 85.3206, label: "Lalitpur (Patan), Bagmati" },
  patan: { lat: 27.6683, lng: 85.3206, label: "Patan, Lalitpur" },
  bhaktapur: { lat: 27.671, lng: 85.4298, label: "Bhaktapur, Bagmati Province" },
  hetauda: { lat: 27.4287, lng: 85.0322, label: "Hetauda, Makwanpur" },
  bharatpur: { lat: 27.6833, lng: 84.4333, label: "Bharatpur (Narayangarh), Chitwan" },
  chitwan: { lat: 27.6833, lng: 84.4333, label: "Chitwan (Bharatpur), Bagmati" },
  pokhara: { lat: 28.2096, lng: 83.9595, label: "Pokhara (Lakeside), Gandaki" },
  butwal: { lat: 27.7006, lng: 83.4484, label: "Butwal (Traffic Chowk), Lumbini" },
  bhairahawa: { lat: 27.5065, lng: 83.454, label: "Bhairahawa (Siddharthanagar), Lumbini" },
  nepalgunj: { lat: 28.05, lng: 81.6167, label: "Nepalgunj, Banke, Lumbini" },
  surkhet: { lat: 28.6019, lng: 81.6339, label: "Birendranagar, Surkhet, Karnali" },
  dhangadhi: { lat: 28.694, lng: 80.583, label: "Dhangadhi, Kailali, Sudurpashchim" },
};

function resolveBranchCoordsWithFallback(
  latitude: number | null | undefined,
  longitude: number | null | undefined,
  city?: string | null,
  province?: string | null
): { latitude: number; longitude: number } {
  if (
    typeof latitude === "number" &&
    typeof longitude === "number" &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude)
  ) {
    return { latitude, longitude };
  }
  const normalizedCity = (city ?? "").trim().toLowerCase();
  for (const [key, coords] of Object.entries(NEPAL_CITY_COORDS)) {
    if (normalizedCity.includes(key)) {
      return { latitude: coords.lat, longitude: coords.lng };
    }
  }
  const normalizedProv = (province ?? "").trim().toLowerCase();
  if (normalizedProv.includes("koshi")) return { latitude: 26.5446, longitude: 88.0948 };
  if (normalizedProv.includes("madhesh")) return { latitude: 26.7288, longitude: 85.9263 };
  if (normalizedProv.includes("gandaki")) return { latitude: 28.2096, longitude: 83.9595 };
  if (normalizedProv.includes("lumbini")) return { latitude: 27.7006, longitude: 83.4484 };
  if (normalizedProv.includes("karnali")) return { latitude: 28.6019, longitude: 81.6339 };
  if (normalizedProv.includes("sudur")) return { latitude: 28.694, longitude: 80.583 };
  return { latitude: 27.7041, longitude: 85.3076 };
}

const mapTileCache = new Map<string, { body: Buffer; contentType: string; expiresAt: number }>();
const inflightTileFetches = new Map<string, Promise<{ body: Buffer; contentType: string }>>();
const reverseGeoCache = new Map<
  string,
  {
    displayName: string;
    shortAddress: string;
    city: string | null;
    road: string | null;
    suburb: string | null;
    lat: number;
    lng: number;
    expiresAt: number;
  }
>();
const searchGeoCache = new Map<
  string,
  {
    results: Array<{
      displayName: string;
      shortLabel: string;
      lat: number;
      lng: number;
      type: string;
    }>;
    expiresAt: number;
  }
>();
const routeGeoCache = new Map<
  string,
  {
    coordinates: [number, number][];
    distanceKm: number;
    durationMinutes: number;
    source: "OSRM" | "STRAIGHT_LINE";
    expiresAt: number;
  }
>();

const GEO_USER_AGENT = "VyaparOS-Nepal-Commerce/1.0 (https://vyaparos.com.np; support@vyaparos.com.np)";

function setBoundedMapEntry<K, V>(map: Map<K, V>, key: K, value: V, maxEntries: number) {
  if (map.size >= maxEntries) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) {
      map.delete(oldestKey);
    }
  }
  map.set(key, value);
}

async function resolveActiveStoreBySlug(slug: string) {
  const org = await prisma.organization.findUnique({
    where: { slug },
    include: {
      settings: true,
      branches: { where: { isActive: true }, orderBy: { isMain: "desc" } },
    },
  });
  if (!org || org.isSuspended) {
    throw new AppError(404, "STORE_NOT_FOUND", "Storefront not found or temporarily unavailable.");
  }
  return org;
}

export async function storefrontRoutes(app: FastifyInstance) {
  // ==========================================================================
  // 0. STREET MAP TILE PROXY, REVERSE GEOCODING, PLACE SEARCH & OSRM ROUTING
  // ==========================================================================
  app.get("/storefront/tiles/:style/:z/:x/:yFile", async (request, reply) => {
    const { style, z, x, yFile } = request.params as {
      style: string;
      z: string;
      x: string;
      yFile: string;
    };
    const cleanY = yFile.replace(/(@2x)?\.(png|jpg|jpeg|webp)$/i, "");
    const zi = Number(z);
    const xi = Number(x);
    const yi = Number(cleanY);

    if (
      !Number.isInteger(zi) ||
      !Number.isInteger(xi) ||
      !Number.isInteger(yi) ||
      zi < 0 ||
      zi > 20 ||
      xi < 0 ||
      yi < 0
    ) {
      throw new AppError(400, "INVALID_TILE_COORDS", "Invalid street map tile coordinates.");
    }

    const cacheKey = `${style}:${zi}:${xi}:${yi}`;
    const cached = mapTileCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return reply
        .header("Content-Type", cached.contentType)
        .header("Cache-Control", "public, max-age=604800, stale-while-revalidate=86400")
        .send(cached.body);
    }

    const existingFetch = inflightTileFetches.get(cacheKey);
    if (existingFetch) {
      const shared = await existingFetch;
      return reply
        .header("Content-Type", shared.contentType)
        .header("Cache-Control", "public, max-age=604800, stale-while-revalidate=86400")
        .send(shared.body);
    }

    const osmSub = ["a", "b", "c"][(xi + yi) % 3];
    let upstreamUrl: string;
    if (style === "hot") {
      upstreamUrl = `https://${osmSub}.tile.openstreetmap.fr/hot/${zi}/${xi}/${yi}.png`;
    } else if (style === "cyclosm") {
      upstreamUrl = `https://${osmSub}.tile-cyclosm.openstreetmap.fr/cyclosm/${zi}/${xi}/${yi}.png`;
    } else {
      // Official OpenStreetMap Standard Cartography (tile.openstreetmap.org)
      upstreamUrl = `https://tile.openstreetmap.org/${zi}/${xi}/${yi}.png`;
    }

    const fetchPromise = (async (): Promise<{ body: Buffer; contentType: string }> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const upstream = await fetch(upstreamUrl, {
          headers: {
            "User-Agent": GEO_USER_AGENT,
            Accept: "image/png,image/webp,image/*;q=0.8",
          },
          signal: controller.signal,
        });

        if (!upstream.ok || upstream.headers.get("x-blocked")) {
          // Pure OpenStreetMap fallback (FOSSGIS / German OpenStreetMap chapter standard tiles)
          const fallbackRes = await fetch(
            `https://tile.openstreetmap.de/${zi}/${xi}/${yi}.png`,
            {
              headers: {
                "User-Agent": GEO_USER_AGENT,
                Accept: "image/png,image/*;q=0.8",
              },
              signal: controller.signal,
            }
          );
          if (!fallbackRes.ok) {
            throw new AppError(
              502,
              "OSM_TILE_UNAVAILABLE",
              "OpenStreetMap tile server temporarily unavailable."
            );
          }
          const buf = Buffer.from(await fallbackRes.arrayBuffer());
          const contentType = fallbackRes.headers.get("content-type") || "image/png";
          setBoundedMapEntry(
            mapTileCache,
            cacheKey,
            { body: buf, contentType, expiresAt: Date.now() + 7 * 24 * 60 * 60_000 },
            1500
          );
          return { body: buf, contentType };
        }

        const buf = Buffer.from(await upstream.arrayBuffer());
        const contentType = upstream.headers.get("content-type") || "image/png";
        setBoundedMapEntry(
          mapTileCache,
          cacheKey,
          { body: buf, contentType, expiresAt: Date.now() + 7 * 24 * 60 * 60_000 },
          1500
        );
        return { body: buf, contentType };
      } finally {
        clearTimeout(timer);
      }
    })();

    inflightTileFetches.set(cacheKey, fetchPromise);
    try {
      const result = await fetchPromise;
      return reply
        .header("Content-Type", result.contentType)
        .header("Cache-Control", "public, max-age=604800, stale-while-revalidate=86400")
        .send(result.body);
    } finally {
      inflightTileFetches.delete(cacheKey);
    }
  });

  app.get("/storefront/geo/reverse", async (request) => {
    const query = request.query as { lat?: string; lng?: string };
    const lat = Number(query.lat);
    const lng = Number(query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      throw new AppError(400, "INVALID_COORDINATES", "Valid latitude and longitude are required.");
    }

    const cacheKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;
    const cached = reverseGeoCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return { data: cached };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
          lat.toFixed(6)
        )}&lon=${encodeURIComponent(lng.toFixed(6))}&accept-language=en`,
        {
          headers: { "User-Agent": GEO_USER_AGENT, Accept: "application/json" },
          signal: controller.signal,
        }
      );

      if (res.ok) {
        const json = (await res.json()) as {
          display_name?: string;
          name?: string;
          address?: Record<string, string | undefined>;
        };
        const addr = json.address ?? {};
        const road =
          addr.road || addr.pedestrian || addr.residential || addr.neighbourhood || json.name || null;
        const suburb = addr.suburb || addr.quarter || addr.hamlet || addr.village || null;
        const city =
          addr.city || addr.town || addr.municipality || addr.county || addr.state_district || null;
        const shortParts = [road, suburb, city, addr.state].filter(Boolean);
        const shortAddress =
          shortParts.length > 0
            ? shortParts.slice(0, 3).join(", ")
            : json.display_name?.split(",").slice(0, 3).join(", ").trim() ||
              `Pin (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
        const entry = {
          displayName: json.display_name || shortAddress,
          shortAddress,
          city,
          road,
          suburb,
          lat,
          lng,
          expiresAt: Date.now() + 60 * 60_000,
        };
        setBoundedMapEntry(reverseGeoCache, cacheKey, entry, 300);
        return { data: entry };
      }
    } catch {
      // Fall through to smart nearest-city coordinate description
    } finally {
      clearTimeout(timer);
    }

    let nearestCity = "Nepal";
    let nearestKm = Infinity;
    for (const info of Object.values(NEPAL_CITY_COORDS)) {
      const d = calculateHaversineDistanceKm(lat, lng, info.lat, info.lng);
      if (d < nearestKm) {
        nearestKm = d;
        nearestCity = info.label;
      }
    }
    const fallbackLabel =
      nearestKm <= 25
        ? `Near ${nearestCity} (${lat.toFixed(5)}, ${lng.toFixed(5)})`
        : `Pinned Location (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
    return {
      data: {
        displayName: fallbackLabel,
        shortAddress: fallbackLabel,
        city: nearestCity.split(",")[0] ?? null,
        road: null,
        suburb: null,
        lat,
        lng,
      },
    };
  });

  app.get("/storefront/geo/search", async (request) => {
    const query = request.query as { q?: string };
    const rawQ = (query.q ?? "").trim();
    if (rawQ.length < 2) {
      return { data: { results: [] } };
    }

    const cacheKey = rawQ.toLowerCase();
    const cached = searchGeoCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return { data: { results: cached.results } };
    }

    const presetMatches = Object.entries(NEPAL_CITY_COORDS)
      .filter(([key, val]) => key.includes(cacheKey) || val.label.toLowerCase().includes(cacheKey))
      .slice(0, 3)
      .map(([, val]) => ({
        displayName: `${val.label}, Nepal`,
        shortLabel: val.label,
        lat: val.lat,
        lng: val.lng,
        type: "city",
      }));

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(
          rawQ
        )}&countrycodes=np&limit=6&accept-language=en`,
        {
          headers: { "User-Agent": GEO_USER_AGENT, Accept: "application/json" },
          signal: controller.signal,
        }
      );

      if (res.ok) {
        const rows = (await res.json()) as Array<{
          display_name: string;
          lat: string;
          lon: string;
          type?: string;
        }>;
        const remoteResults = rows
          .map((r) => ({
            displayName: r.display_name,
            shortLabel: r.display_name.split(",").slice(0, 3).join(",").trim(),
            lat: Number(r.lat),
            lng: Number(r.lon),
            type: r.type || "place",
          }))
          .filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lng));

        const combined = [...presetMatches];
        for (const item of remoteResults) {
          const duplicate = combined.some(
            (c) => calculateHaversineDistanceKm(c.lat, c.lng, item.lat, item.lng) < 0.4
          );
          if (!duplicate) combined.push(item);
        }
        const finalResults = combined.slice(0, 6);
        setBoundedMapEntry(
          searchGeoCache,
          cacheKey,
          { results: finalResults, expiresAt: Date.now() + 60 * 60_000 },
          250
        );
        return { data: { results: finalResults } };
      }
    } catch {
      // Return local preset matches if Nominatim times out
    } finally {
      clearTimeout(timer);
    }

    return { data: { results: presetMatches } };
  });

  app.get("/storefront/geo/route", async (request) => {
    const query = request.query as {
      fromLat?: string;
      fromLng?: string;
      toLat?: string;
      toLng?: string;
    };
    const fromLat = Number(query.fromLat);
    const fromLng = Number(query.fromLng);
    const toLat = Number(query.toLat);
    const toLng = Number(query.toLng);

    if (
      !Number.isFinite(fromLat) ||
      !Number.isFinite(fromLng) ||
      !Number.isFinite(toLat) ||
      !Number.isFinite(toLng)
    ) {
      throw new AppError(400, "INVALID_ROUTE_COORDINATES", "Valid start and destination coordinates required.");
    }

    const cacheKey = `${fromLat.toFixed(4)},${fromLng.toFixed(4)}->${toLat.toFixed(4)},${toLng.toFixed(4)}`;
    const cached = routeGeoCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return { data: cached };
    }

    const straightKm = calculateHaversineDistanceKm(fromLat, fromLng, toLat, toLng);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const res = await fetch(
        `https://router.project-osrm.org/route/v1/driving/${fromLng.toFixed(6)},${fromLat.toFixed(
          6
        )};${toLng.toFixed(6)},${toLat.toFixed(6)}?overview=full&geometries=geojson`,
        {
          headers: { "User-Agent": GEO_USER_AGENT, Accept: "application/json" },
          signal: controller.signal,
        }
      );

      if (res.ok) {
        const json = (await res.json()) as {
          code?: string;
          routes?: Array<{
            distance: number;
            duration: number;
            geometry?: { coordinates?: Array<[number, number]> };
          }>;
        };
        const route = json.routes?.[0];
        const coords = route?.geometry?.coordinates;
        if (json.code === "Ok" && route && Array.isArray(coords) && coords.length >= 2) {
          const entry = {
            coordinates: coords.map(([lng, lat]) => [lat, lng] as [number, number]),
            distanceKm: Number((route.distance / 1000).toFixed(2)),
            durationMinutes: Math.max(2, Math.round(route.duration / 60)),
            source: "OSRM" as const,
            expiresAt: Date.now() + 60 * 60_000,
          };
          setBoundedMapEntry(routeGeoCache, cacheKey, entry, 250);
          return { data: entry };
        }
      }
    } catch {
      // Fallback to straight-line route
    } finally {
      clearTimeout(timer);
    }

    return {
      data: {
        coordinates: [
          [fromLat, fromLng],
          [toLat, toLng],
        ] as [number, number][],
        distanceKm: Number(straightKm.toFixed(2)),
        durationMinutes: Math.max(3, Math.round(straightKm * 3.5 + 4)),
        source: "STRAIGHT_LINE" as const,
      },
    };
  });

  // ==========================================================================
  // 1. PUBLIC STORE DIRECTORY & OPENSTREETMAP LOCATOR (/api/v1/storefront/stores)
  // ==========================================================================
  app.get("/storefront/stores", async (request) => {
    const query = request.query as { lat?: string; lng?: string };
    const userLat = query.lat !== undefined ? Number(query.lat) : null;
    const userLng = query.lng !== undefined ? Number(query.lng) : null;
    const hasValidUserCoords =
      userLat !== null &&
      userLng !== null &&
      Number.isFinite(userLat) &&
      Number.isFinite(userLng);

    const orgs = await prisma.organization.findMany({
      where: { isSuspended: false },
      include: {
        branches: { where: { isActive: true }, orderBy: { isMain: "desc" } },
        products: {
          where: { isActive: true },
          take: 4,
          orderBy: [{ isFavorite: "desc" }, { name: "asc" }],
          select: { id: true, name: true, nameNe: true, sellingPricePaisa: true },
        },
        reviews: { where: { moderationStatus: "PUBLISHED" } },
        licenses: true,
        _count: { select: { products: { where: { isActive: true } } } },
      },
      orderBy: { createdAt: "asc" },
    });

    const now = Date.now();
    const stores = orgs.map((o) => {
      const ratings = o.reviews.map((r) => r.rating);
      const verifiedCount = o.reviews.filter((r) => r.verifiedPurchase).length;
      const respondedCount = o.reviews.filter((r) => Boolean(r.businessResponse)).length;
      const activeLicensesCount = o.licenses.filter((l) => l.expiryDate.getTime() >= now).length;

      const trust = calculateBusinessTrustScore({
        ratings,
        verifiedCount,
        respondedCount,
        activeLicensesCount,
        totalLicensesCount: o.licenses.length,
      });

      const mappedBranches = o.branches.map((b) => {
        const resolvedCoords = resolveBranchCoordsWithFallback(
          b.latitude,
          b.longitude,
          b.city ?? o.city,
          o.province
        );
        const distanceKm = hasValidUserCoords
          ? calculateHaversineDistanceKm(
              userLat!,
              userLng!,
              resolvedCoords.latitude,
              resolvedCoords.longitude
            )
          : null;
        return {
          id: b.id,
          code: b.code,
          name: b.name,
          nameNe: b.nameNe,
          city: b.city ?? o.city,
          address: b.address,
          phone: b.phone,
          latitude: resolvedCoords.latitude,
          longitude: resolvedCoords.longitude,
          deliveryRadiusKm: b.deliveryRadiusKm,
          deliveryAvailable: b.deliveryAvailable,
          pickupAvailable: b.pickupAvailable,
          distanceKm,
          withinDeliveryZone:
            distanceKm !== null ? b.deliveryAvailable && distanceKm <= b.deliveryRadiusKm : null,
          isMain: b.isMain,
        };
      });

      const nearestDistanceKm = mappedBranches.reduce<number | null>((best, b) => {
        if (b.distanceKm === null) return best;
        return best === null || b.distanceKm < best ? b.distanceKm : best;
      }, null);

      return {
        id: o.id,
        slug: o.slug,
        name: o.name,
        nameNe: o.nameNe,
        businessType: o.businessType,
        panNumber: o.panNumber,
        vatRegistered: o.vatRegistered,
        city: o.city,
        province: o.province,
        address: o.address,
        phone: o.phone,
        productCount: o._count.products,
        branchCount: o.branches.length,
        nearestDistanceKm,
        featuredProducts: o.products.map((p) => ({
          id: p.id,
          name: p.name,
          nameNe: p.nameNe,
          sellingPricePaisa: Number(p.sellingPricePaisa),
        })),
        branches: mappedBranches,
        reviewCount: o.reviews.length,
        trustScore: trust,
      };
    });

    if (hasValidUserCoords) {
      stores.sort((a, b) => {
        if (a.nearestDistanceKm === null) return 1;
        if (b.nearestDistanceKm === null) return -1;
        return a.nearestDistanceKm - b.nearestDistanceKm;
      });
    }

    return { data: stores };
  });

  // ==========================================================================
  // 1B. DARAZ / BLINKIT CONSUMER MARKETPLACE PRODUCT FEED (/api/v1/storefront/marketplace)
  // ==========================================================================
  app.get("/storefront/marketplace", async (request) => {
    const query = request.query as {
      q?: string;
      category?: string;
      city?: string;
      lat?: string;
      lng?: string;
      limit?: string;
    };
    const searchTerm = (query.q ?? "").trim().toLowerCase();
    const categoryFilter = (query.category ?? "").trim().toLowerCase();
    const cityFilter = (query.city ?? "").trim().toLowerCase();
    const userLat = query.lat !== undefined ? Number(query.lat) : null;
    const userLng = query.lng !== undefined ? Number(query.lng) : null;
    const hasValidUserCoords =
      userLat !== null &&
      userLng !== null &&
      Number.isFinite(userLat) &&
      Number.isFinite(userLng);
    const maxItems = Math.min(Math.max(Number(query.limit ?? 48) || 48, 8), 100);

    const orgs = await prisma.organization.findMany({
      where: { isSuspended: false },
      include: {
        branches: { where: { isActive: true }, orderBy: { isMain: "desc" } },
        reviews: { where: { moderationStatus: "PUBLISHED" } },
        licenses: true,
        products: {
          where: { isActive: true },
          include: {
            category: { select: { id: true, name: true, nameNe: true } },
            brand: { select: { name: true } },
            unit: { select: { symbol: true } },
            stocks: true,
          },
          orderBy: [{ isFavorite: "desc" }, { name: "asc" }],
          take: 60,
        },
      },
      orderBy: { createdAt: "asc" },
    });

    const now = Date.now();
    const categoryMap = new Map<string, { name: string; nameNe: string | null; count: number }>();

    const marketplaceProducts: Array<{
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
    }> = [];

    for (const org of orgs) {
      if (org.branches.length === 0) continue;

      const ratings = org.reviews.map((r) => r.rating);
      const verifiedCount = org.reviews.filter((r) => r.verifiedPurchase).length;
      const respondedCount = org.reviews.filter((r) => Boolean(r.businessResponse)).length;
      const activeLicensesCount = org.licenses.filter((l) => l.expiryDate.getTime() >= now).length;
      const trust = calculateBusinessTrustScore({
        ratings,
        verifiedCount,
        respondedCount,
        activeLicensesCount,
        totalLicensesCount: org.licenses.length,
      });

      // Pick best branch for this visitor (nearest GPS branch if coordinates provided, else main branch)
      const enrichedBranches = org.branches.map((b) => {
        const distanceKm =
          hasValidUserCoords && b.latitude !== null && b.longitude !== null
            ? calculateHaversineDistanceKm(userLat!, userLng!, b.latitude, b.longitude)
            : null;
        return { branch: b, distanceKm };
      });
      if (hasValidUserCoords) {
        enrichedBranches.sort((a, b) => {
          if (a.distanceKm === null) return 1;
          if (b.distanceKm === null) return -1;
          return a.distanceKm - b.distanceKm;
        });
      }

      for (const prod of org.products) {
        // Find first branch with positive available stock
        let chosenBranch = enrichedBranches[0]!;
        let chosenAvail = 0;
        for (const cand of enrichedBranches) {
          if (
            cityFilter &&
            !(cand.branch.city ?? org.city ?? "").toLowerCase().includes(cityFilter)
          ) {
            continue;
          }
          const st = prod.stocks.find((s) => s.branchId === cand.branch.id);
          const avail = Math.max(0, (st?.qtyMilli ?? 0) - (st?.reservedQtyMilli ?? 0));
          if (avail > 0) {
            chosenBranch = cand;
            chosenAvail = avail;
            break;
          }
        }

        if (chosenAvail <= 0) continue;

        const catKey = prod.category.name.toLowerCase();
        const existingCat = categoryMap.get(catKey);
        if (existingCat) {
          existingCat.count += 1;
        } else {
          categoryMap.set(catKey, {
            name: prod.category.name,
            nameNe: prod.category.nameNe,
            count: 1,
          });
        }

        if (categoryFilter && categoryFilter !== "all" && catKey !== categoryFilter) {
          continue;
        }

        if (searchTerm) {
          const matchesSearch =
            prod.name.toLowerCase().includes(searchTerm) ||
            (prod.nameNe && prod.nameNe.toLowerCase().includes(searchTerm)) ||
            prod.sku.toLowerCase().includes(searchTerm) ||
            prod.category.name.toLowerCase().includes(searchTerm) ||
            (prod.brand?.name && prod.brand.name.toLowerCase().includes(searchTerm)) ||
            org.name.toLowerCase().includes(searchTerm) ||
            (chosenBranch.branch.city ?? org.city ?? "").toLowerCase().includes(searchTerm);
          if (!matchesSearch) continue;
        }

        const dist = chosenBranch.distanceKm;
        const radius = chosenBranch.branch.deliveryRadiusKm ?? 10;
        const withinZone =
          dist !== null ? chosenBranch.branch.deliveryAvailable && dist <= radius : chosenBranch.branch.deliveryAvailable;
        const etaMinutes =
          dist !== null
            ? Math.min(60, Math.max(12, Math.round(14 + dist * 4)))
            : 22;

        marketplaceProducts.push({
          id: prod.id,
          sku: prod.sku,
          name: prod.name,
          nameNe: prod.nameNe,
          brandName: prod.brand?.name ?? null,
          categoryName: prod.category.name,
          categoryNameNe: prod.category.nameNe,
          unitSymbol: prod.unit.symbol,
          weightGrams: prod.weightGrams,
          sellingPricePaisa: Number(prod.sellingPricePaisa),
          wholesalePricePaisa: Number(prod.wholesalePricePaisa),
          wholesaleMinQtyMilli: prod.wholesaleMinQtyMilli,
          taxMode: prod.taxMode,
          isFavorite: prod.isFavorite,
          availableQtyMilli: chosenAvail,
          storeSlug: org.slug,
          storeName: org.name,
          storeNameNe: org.nameNe,
          vatRegistered: org.vatRegistered,
          trustScore: trust.totalScore,
          branchId: chosenBranch.branch.id,
          branchName: chosenBranch.branch.name,
          city: chosenBranch.branch.city ?? org.city,
          distanceKm: dist !== null ? Number(dist.toFixed(2)) : null,
          etaMinutes,
          withinDeliveryZone: withinZone,
          deliveryAvailable: chosenBranch.branch.deliveryAvailable,
          pickupAvailable: chosenBranch.branch.pickupAvailable,
        });
      }
    }

    marketplaceProducts.sort((a, b) => {
      if (a.distanceKm !== null && b.distanceKm !== null && a.distanceKm !== b.distanceKm) {
        return a.distanceKm - b.distanceKm;
      }
      if (a.isFavorite !== b.isFavorite) return a.isFavorite ? -1 : 1;
      return b.trustScore - a.trustScore;
    });

    return {
      data: {
        categories: Array.from(categoryMap.values()).sort((a, b) => b.count - a.count),
        products: marketplaceProducts.slice(0, maxItems),
        totalAvailableProducts: marketplaceProducts.length,
      },
    };
  });

  // ==========================================================================
  // 2. PUBLIC STOREFRONT CATALOG, STOCK & TRUST SCORE (/api/v1/storefront/stores/:slug)
  // ==========================================================================
  app.get("/storefront/stores/:slug", async (request) => {
    const { slug } = request.params as { slug: string };
    const { branchId: requestedBranchId } = request.query as { branchId?: string };

    const org = await resolveActiveStoreBySlug(slug);
    const activeBranch =
      org.branches.find((b) => b.id === requestedBranchId) ?? org.branches[0];
    if (!activeBranch) {
      throw new AppError(404, "NO_ACTIVE_BRANCH", "This store has no active branches.");
    }

    const [categories, products, stocks, reviews, licenses, demoCustomers] = await Promise.all([
      prisma.category.findMany({
        where: { organizationId: org.id },
        orderBy: { name: "asc" },
      }),
      prisma.product.findMany({
        where: { organizationId: org.id, isActive: true },
        include: {
          category: { select: { id: true, name: true, nameNe: true } },
          brand: { select: { name: true } },
          unit: { select: { symbol: true, name: true } },
        },
        orderBy: [{ isFavorite: "desc" }, { name: "asc" }],
      }),
      prisma.stock.findMany({
        where: { organizationId: org.id, branchId: activeBranch.id },
      }),
      prisma.review.findMany({
        where: { organizationId: org.id, moderationStatus: "PUBLISHED" },
        orderBy: { createdAt: "desc" },
        take: 30,
      }),
      prisma.license.findMany({
        where: { organizationId: org.id },
      }),
      process.env.DEMO_MODE === "true" && process.env.NODE_ENV !== "production"
        ? prisma.customer.findMany({
            where: { organizationId: org.id, isActive: true, email: { not: null } },
            select: { name: true, nameNe: true, email: true, phone: true, customerGroup: true },
            orderBy: { createdAt: "asc" },
            take: 3,
          })
        : Promise.resolve([]),
    ]);

    const stockByProd = new Map(
      stocks.map((s) => [s.productId, Math.max(0, s.qtyMilli - s.reservedQtyMilli)])
    );

    const now = Date.now();
    const trustScore = calculateBusinessTrustScore({
      ratings: reviews.map((r) => r.rating),
      verifiedCount: reviews.filter((r) => r.verifiedPurchase).length,
      respondedCount: reviews.filter((r) => Boolean(r.businessResponse)).length,
      activeLicensesCount: licenses.filter((l) => l.expiryDate.getTime() >= now).length,
      totalLicensesCount: licenses.length,
    });

    return {
      data: {
        store: {
          id: org.id,
          slug: org.slug,
          name: org.name,
          nameNe: org.nameNe,
          businessType: org.businessType,
          panNumber: org.panNumber,
          vatRegistered: org.vatRegistered,
          phone: org.phone,
          email: org.email,
          address: org.address,
          city: org.city,
          province: org.province,
          footerNote: org.settings?.receiptFooterMessage ?? null,
        },
        activeBranch: (() => {
          const activeCoords = resolveBranchCoordsWithFallback(
            activeBranch.latitude,
            activeBranch.longitude,
            activeBranch.city ?? org.city,
            org.province
          );
          return {
            id: activeBranch.id,
            code: activeBranch.code,
            name: activeBranch.name,
            nameNe: activeBranch.nameNe,
            city: activeBranch.city ?? org.city,
            address: activeBranch.address,
            phone: activeBranch.phone,
            latitude: activeCoords.latitude,
            longitude: activeCoords.longitude,
            deliveryRadiusKm: activeBranch.deliveryRadiusKm,
            deliveryAvailable: activeBranch.deliveryAvailable,
            pickupAvailable: activeBranch.pickupAvailable,
          };
        })(),
        branches: org.branches.map((b) => {
          const coords = resolveBranchCoordsWithFallback(
            b.latitude,
            b.longitude,
            b.city ?? org.city,
            org.province
          );
          return {
            id: b.id,
            code: b.code,
            name: b.name,
            nameNe: b.nameNe,
            city: b.city ?? org.city,
            address: b.address,
            phone: b.phone,
            latitude: coords.latitude,
            longitude: coords.longitude,
            deliveryRadiusKm: b.deliveryRadiusKm,
            deliveryAvailable: b.deliveryAvailable,
            pickupAvailable: b.pickupAvailable,
            isMain: b.isMain,
          };
        }),
        categories,
        products: products.map((p) => ({
          id: p.id,
          sku: p.sku,
          barcode: p.barcode,
          name: p.name,
          nameNe: p.nameNe,
          categoryId: p.categoryId,
          categoryName: p.category.name,
          categoryNameNe: p.category.nameNe,
          brandName: p.brand?.name ?? null,
          unitSymbol: p.unit.symbol,
          unitName: p.unit.name,
          sellingPricePaisa: Number(p.sellingPricePaisa),
          wholesalePricePaisa: Number(p.wholesalePricePaisa),
          wholesaleMinQtyMilli: p.wholesaleMinQtyMilli,
          weightGrams: p.weightGrams,
          taxMode: p.taxMode as TaxMode,
          isFavorite: p.isFavorite,
          availableQtyMilli: stockByProd.get(p.id) ?? 0,
        })),
        reviews,
        trustScore,
        demoCustomers,
      },
    };
  });

  // ==========================================================================
  // 3. CUSTOMER EMAIL OTP AUTHENTICATION (SCOPED BY ORGANIZATION + EMAIL)
  // ==========================================================================
  app.post(
    "/storefront/stores/:slug/auth/request-otp",
    {
      config: {
        rateLimit: { max: 10, timeWindow: "1 minute" },
      },
    },
    async (request) => {
      const { slug } = request.params as { slug: string };
      const { email } = (request.body ?? {}) as { email?: string };
      const rawEmail = (email ?? "").trim();

      if (!isValidEmailAddress(rawEmail)) {
        throw new AppError(
          400,
          "INVALID_EMAIL",
          "Please enter a valid email address to receive your 6-digit sign-in code. / कृपया सही इमेल ठेगाना राख्नुहोस्।"
        );
      }

      const cleanEmail = normalizeEmail(rawEmail);
      const org = await resolveActiveStoreBySlug(slug);

      const issued = await issueEmailOtpChallenge({
        email: cleanEmail,
        purpose: "CUSTOMER_AUTH",
        ipAddress: request.ip,
        organizationId: org.id,
        storeName: org.name,
        storeNameNe: org.nameNe ?? undefined,
      });

      return {
        data: {
          sent: true,
          email: cleanEmail,
          deliveryChannel: "EMAIL",
          expiresInSeconds: issued.expiresInSeconds,
          resendCooldownSeconds: issued.resendCooldownSeconds,
          ...(issued.devMailPreviewUrl ? { devMailPreviewUrl: issued.devMailPreviewUrl } : {}),
          message:
            "We sent a 6-digit verification code to your email address (valid for 10 minutes). / तपाईंको इमेलमा ६-अंकको कोड पठाइएको छ (१० मिनेटसम्म मान्य)।",
        },
      };
    }
  );

  app.post(
    "/storefront/stores/:slug/auth/verify-otp",
    {
      config: {
        rateLimit: { max: 10, timeWindow: "1 minute" },
      },
    },
    async (request) => {
      const { slug } = request.params as { slug: string };
      const { email, otpCode, name, phone, address } = (request.body ?? {}) as {
        email?: string;
        otpCode?: string;
        name?: string;
        phone?: string;
        address?: string;
      };

      if (!email || !isValidEmailAddress(email) || !otpCode?.trim()) {
        throw new AppError(
          400,
          "INVALID_OTP_INPUT",
          "Email address and 6-digit verification code are required."
        );
      }

      const cleanEmail = normalizeEmail(email);
      const cleanPhone = (phone ?? "").replace(/\s|-/g, "").trim();
      if (cleanPhone && !NEPAL_PHONE_REGEX.test(cleanPhone)) {
        throw new AppError(
          400,
          "INVALID_NEPAL_PHONE",
          "If provided, mobile number must be a valid 10-digit Nepal number starting with 96, 97, or 98."
        );
      }

      const org = await resolveActiveStoreBySlug(slug);

      await verifyEmailOtpChallenge({
        email: cleanEmail,
        code: otpCode,
        purpose: "CUSTOMER_AUTH",
        organizationId: org.id,
      });

      const customer = await prisma.$transaction(async (tx) => {
        let cust = await tx.customer.findFirst({
          where: { organizationId: org.id, email: cleanEmail },
        });

        // Link to legacy phone-only customer in this store if phone matches and email is unset
        if (!cust && cleanPhone) {
          const phoneMatch = await tx.customer.findFirst({
            where: { organizationId: org.id, phone: cleanPhone, email: null },
          });
          if (phoneMatch) {
            cust = await tx.customer.update({
              where: { id: phoneMatch.id },
              data: {
                email: cleanEmail,
                ...(name?.trim() ? { name: name.trim() } : {}),
                ...(address?.trim() ? { address: address.trim() } : {}),
              },
            });
          }
        }

        if (!cust) {
          const emailPrefix = cleanEmail.split("@")[0]?.replace(/[^a-zA-Z0-9 ._-]/g, " ").trim();
          const displayName = name?.trim() || emailPrefix || "Store Customer";
          cust = await tx.customer.create({
            data: {
              organizationId: org.id,
              branchId: org.branches[0]?.id ?? null,
              name: displayName,
              email: cleanEmail,
              phone: cleanPhone || "",
              address: address?.trim() || null,
              customerGroup: "RETAIL",
              creditLimitPaisa: 1000000n, // Default Rs. 10,000 retail limit
            },
          });
          const party = await tx.party.create({
            data: {
              organizationId: org.id,
              partyType: "CUSTOMER",
              customerId: cust.id,
              name: cust.name,
              phone: cust.phone,
            },
          });
          await tx.creditLimit.create({
            data: {
              organizationId: org.id,
              partyId: party.id,
              limitPaisa: 1000000n,
            },
          });
        } else if ((name?.trim() && cust.name.startsWith("Customer")) || (cleanPhone && !cust.phone)) {
          cust = await tx.customer.update({
            where: { id: cust.id },
            data: {
              ...(name?.trim() ? { name: name.trim() } : {}),
              ...(cleanPhone && !cust.phone ? { phone: cleanPhone } : {}),
              ...(address?.trim() && !cust.address ? { address: address.trim() } : {}),
            },
          });
        }

        return cust;
      });

      await writeAuditLog(prisma, {
        organizationId: org.id,
        action: "CUSTOMER_PORTAL_LOGIN",
        entityType: "Customer",
        entityId: customer.id,
        ipAddress: request.ip,
      });

      const customerToken = app.jwt.sign(
        {
          scope: "CUSTOMER_PORTAL",
          organizationId: org.id,
          slug: org.slug,
          customerId: customer.id,
          customerEmail: cleanEmail,
          customerPhone: customer.phone,
        } satisfies CustomerJwtPayload,
        { expiresIn: "7d" }
      );

      return {
        data: {
          customerToken,
          customer: {
            id: customer.id,
            name: customer.name,
            nameNe: customer.nameNe,
            email: customer.email,
            phone: customer.phone,
            address: customer.address,
            customerGroup: customer.customerGroup,
            loyaltyPoints: customer.loyaltyPoints,
            creditLimitPaisa: Number(customer.creditLimitPaisa),
            currentBalancePaisa: Number(customer.currentBalancePaisa),
          },
        },
      };
    }
  );

  // ==========================================================================
  // 4. CUSTOMER DYNAMIC NEPALQR INITIATE & VERIFY
  // ==========================================================================
  app.post("/storefront/stores/:slug/qr/initiate", async (request) => {
    const { slug } = request.params as { slug: string };
    const { provider, amountPaisa } = request.body as {
      provider?: "FONEPAY" | "ESEWA" | "KHALTI";
      amountPaisa?: number;
    };
    const org = await resolveActiveStoreBySlug(slug);
    const amt = Math.trunc(Number(amountPaisa ?? 0));
    if (amt <= 0) throw new AppError(400, "INVALID_AMOUNT", "Positive payment amount required.");

    const targetProvider = provider ?? "FONEPAY";
    const gatewayCheck = await assertDigitalGatewayAllowed({
      organizationId: org.id,
      provider: targetProvider,
    });

    const session = initiateNepalQrSession({
      provider: targetProvider,
      organizationName: org.name,
      merchantCity: org.city,
      panNumber: org.panNumber,
      amountPaisa: amt,
      mode: gatewayCheck.mode,
    });

    return { data: session };
  });

  app.post("/storefront/stores/:slug/qr/verify", async (request) => {
    const { slug } = request.params as { slug: string };
    const { sessionReference, provider, amountPaisa } = request.body as {
      sessionReference?: string;
      provider?: string;
      amountPaisa?: number;
    };
    const org = await resolveActiveStoreBySlug(slug);
    if (!sessionReference || !amountPaisa || amountPaisa <= 0) {
      throw new AppError(400, "INVALID_QR_VERIFY", "Session reference and positive amount required.");
    }

    await assertDigitalGatewayAllowed({
      organizationId: org.id,
      provider: provider ?? "FONEPAY",
      allowSimulationCallback: true,
    });

    verifiedStorefrontQrSessions.set(sessionReference, {
      organizationId: org.id,
      amountPaisa: Math.trunc(amountPaisa),
      provider: provider ?? "FONEPAY",
      verifiedAt: Date.now(),
    });

    await writeAuditLog(prisma, {
      organizationId: org.id,
      action: "CUSTOMER_SANDBOX_QR_VERIFIED",
      entityType: "StorefrontPayment",
      entityId: sessionReference,
      details: { provider, amountPaisa },
    });

    return {
      data: {
        verified: true,
        sessionReference,
        verifiedAt: new Date().toISOString(),
      },
    };
  });

  // ==========================================================================
  // 5. PLACE CUSTOMER ORDER (CLICK & COLLECT OR LOCAL HOME DELIVERY)
  // ==========================================================================
  app.post("/storefront/stores/:slug/orders", async (request, reply) => {
    const { slug } = request.params as { slug: string };
    const body = request.body as {
      branchId?: string;
      customerName: string;
      customerPhone: string;
      customerEmail?: string;
      fulfillmentType?: "PICKUP" | "DELIVERY";
      deliveryAddress?: string;
      deliveryLat?: number | null;
      deliveryLng?: number | null;
      scheduledPickupAt?: string;
      paymentMethod?: "PAY_AT_PICKUP" | "QR_FONEPAY" | "WALLET_ESEWA" | "WALLET_KHALTI";
      verifiedQrRef?: string;
      notes?: string;
      items: Array<{ productId: string; qtyMilli: number }>;
    };

    const cleanPhone = (body.customerPhone ?? "").replace(/\s|-/g, "").trim();
    if (!body.customerName?.trim() || !NEPAL_PHONE_REGEX.test(cleanPhone)) {
      throw new AppError(400, "INVALID_CUSTOMER_DETAILS", "Enter your full name and valid 10-digit Nepal mobile number.");
    }
    if (!Array.isArray(body.items) || body.items.length === 0) {
      throw new AppError(400, "EMPTY_CART", "Add at least one item to place an order.");
    }

    const fulfillmentType = body.fulfillmentType === "DELIVERY" ? "DELIVERY" : "PICKUP";
    if (fulfillmentType === "DELIVERY" && !body.deliveryAddress?.trim()) {
      throw new AppError(400, "DELIVERY_ADDRESS_REQUIRED", "Enter your delivery Tole / Ward / landmark for home delivery.");
    }

    const org = await resolveActiveStoreBySlug(slug);
    const branch = org.branches.find((b) => b.id === body.branchId) ?? org.branches[0];
    if (!branch) throw new AppError(400, "BRANCH_NOT_FOUND", "Selected branch is unavailable.");
    if (fulfillmentType === "DELIVERY" && !branch.deliveryAvailable) {
      throw new AppError(400, "DELIVERY_UNAVAILABLE", "Home delivery is not currently available from this branch. Please select Store Pickup.");
    }
    if (fulfillmentType === "PICKUP" && !branch.pickupAvailable) {
      throw new AppError(400, "PICKUP_UNAVAILABLE", "Counter pickup is not currently enabled for this branch. Please select Home Delivery.");
    }

    const deliveryLat =
      typeof body.deliveryLat === "number" && Number.isFinite(body.deliveryLat) ? body.deliveryLat : null;
    const deliveryLng =
      typeof body.deliveryLng === "number" && Number.isFinite(body.deliveryLng) ? body.deliveryLng : null;

    const created = await prisma.$transaction(async (tx) => {
      const productIds = body.items.map((i) => i.productId);
      const [products, stocks] = await Promise.all([
        tx.product.findMany({ where: { id: { in: productIds }, organizationId: org.id, isActive: true } }),
        tx.stock.findMany({ where: { branchId: branch.id, productId: { in: productIds } } }),
      ]);

      const prodMap = new Map(products.map((p) => [p.id, p]));
      const stockMap = new Map(stocks.map((s) => [s.productId, s]));

      const calcInputs = body.items.map((it) => {
        if (!it.qtyMilli || it.qtyMilli <= 0) {
          throw new AppError(400, "INVALID_QTY", "Quantity must be positive.");
        }
        const prod = prodMap.get(it.productId);
        if (!prod) throw new AppError(404, "PRODUCT_NOT_FOUND", "One or more items are no longer available.");
        const st = stockMap.get(it.productId);
        const avail = Math.max(0, (st?.qtyMilli ?? 0) - (st?.reservedQtyMilli ?? 0));
        if (avail < it.qtyMilli) {
          throw new AppError(
            400,
            "INSUFFICIENT_BRANCH_STOCK",
            `Insufficient stock for ${prod.name} at ${branch.name} (available: ${(avail / 1000).toFixed(2)}).`
          );
        }
        return {
          productId: prod.id,
          qtyMilli: Math.trunc(it.qtyMilli),
          unitPricePaisa: Number(prod.sellingPricePaisa),
          taxMode: prod.taxMode as TaxMode,
        };
      });

      const totals = calculateInvoiceTotals(calcInputs, 0);

      const isPrepaidDigital =
        body.paymentMethod && body.paymentMethod !== "PAY_AT_PICKUP";
      if (isPrepaidDigital) {
        const verified = body.verifiedQrRef
          ? verifiedStorefrontQrSessions.get(body.verifiedQrRef)
          : undefined;
        if (
          !verified ||
          verified.organizationId !== org.id ||
          verified.amountPaisa !== totals.grandTotalPaisa
        ) {
          throw new AppError(
            400,
            "UNVERIFIED_QR_PAYMENT",
            "Digital QR payment must be explicitly verified via Sandbox Callback before completing order."
          );
        }
        verifiedStorefrontQrSessions.delete(body.verifiedQrRef!);
      }

      const normalizedOrderEmail =
        body.customerEmail && isValidEmailAddress(body.customerEmail)
          ? normalizeEmail(body.customerEmail)
          : null;

      // Link or create Customer + Party so order appears in customer's account
      let customer = normalizedOrderEmail
        ? await tx.customer.findFirst({
            where: { organizationId: org.id, email: normalizedOrderEmail },
          })
        : null;

      if (!customer) {
        customer = await tx.customer.findFirst({
          where: { organizationId: org.id, phone: cleanPhone },
        });
      }

      if (!customer) {
        customer = await tx.customer.create({
          data: {
            organizationId: org.id,
            branchId: branch.id,
            name: body.customerName.trim(),
            phone: cleanPhone,
            email: normalizedOrderEmail,
            address: body.deliveryAddress?.trim() || null,
            customerGroup: "RETAIL",
            creditLimitPaisa: 1000000n,
          },
        });
        const party = await tx.party.create({
          data: {
            organizationId: org.id,
            partyType: "CUSTOMER",
            customerId: customer.id,
            name: customer.name,
            phone: customer.phone,
          },
        });
        await tx.creditLimit.create({
          data: { organizationId: org.id, partyId: party.id, limitPaisa: 1000000n },
        });
      } else if (normalizedOrderEmail && !customer.email) {
        const emailTaken = await tx.customer.findFirst({
          where: { organizationId: org.id, email: normalizedOrderEmail },
        });
        if (!emailTaken) {
          customer = await tx.customer.update({
            where: { id: customer.id },
            data: { email: normalizedOrderEmail },
          });
        }
      }

      const otpCode = String(crypto.randomInt(100000, 1000000));
      const orderNumber = `ORD-2083-${Date.now().toString().slice(-4)}-${crypto.randomInt(10, 99)}`;
      const distanceNote =
        fulfillmentType === "DELIVERY" &&
        deliveryLat !== null &&
        deliveryLng !== null &&
        branch.latitude !== null &&
        branch.longitude !== null
          ? ` (${calculateHaversineDistanceKm(branch.latitude, branch.longitude, deliveryLat, deliveryLng)} km from shop)`
          : "";
      const structuredNotes = [
        fulfillmentType === "DELIVERY"
          ? `[HOME DELIVERY: ${body.deliveryAddress?.trim()}${distanceNote}]`
          : `[STORE PICKUP: ${branch.name}]`,
        isPrepaidDigital ? `[PREPAID SANDBOX ${body.paymentMethod}: ${body.verifiedQrRef}]` : `[PAY AT COUNTER / COD]`,
        body.notes?.trim() || "",
      ]
        .filter(Boolean)
        .join(" ");

      const order = await tx.pickupOrder.create({
        data: {
          organizationId: org.id,
          branchId: branch.id,
          orderNumber,
          customerId: customer.id,
          customerName: body.customerName.trim(),
          customerPhone: cleanPhone,
          customerEmail: normalizedOrderEmail ?? customer.email ?? null,
          fulfillmentType,
          deliveryAddress: fulfillmentType === "DELIVERY" ? body.deliveryAddress?.trim() || null : null,
          deliveryLat: fulfillmentType === "DELIVERY" ? deliveryLat : null,
          deliveryLng: fulfillmentType === "DELIVERY" ? deliveryLng : null,
          status: "PENDING",
          paymentStatus: isPrepaidDigital ? "PAID_SANDBOX" : "PAY_AT_PICKUP",
          scheduledPickupAt: body.scheduledPickupAt
            ? new Date(body.scheduledPickupAt)
            : new Date(Date.now() + 90 * 60_000),
          pickupOtpCode: otpCode,
          totalAmountPaisa: BigInt(totals.grandTotalPaisa),
          notes: structuredNotes,
          items: {
            create: totals.lines.map((line) => {
              const p = prodMap.get(line.productId)!;
              return {
                productId: p.id,
                productName: p.name,
                qtyMilli: line.qtyMilli,
                unitPricePaisa: BigInt(line.unitPricePaisa),
                lineTotalPaisa: BigInt(line.lineTotalPaisa),
              };
            }),
          },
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
              latitude: true,
              longitude: true,
            },
          },
        },
      });

      // Atomically reserve stock for each product (sorted by productId to prevent deadlocks)
      const neededByProduct = new Map<string, number>();
      for (const line of totals.lines) {
        neededByProduct.set(line.productId, (neededByProduct.get(line.productId) ?? 0) + line.qtyMilli);
      }
      for (const productId of [...neededByProduct.keys()].sort()) {
        const neededQty = neededByProduct.get(productId)!;
        const prod = prodMap.get(productId)!;
        const affected = await tx.$executeRaw`
          UPDATE "Stock"
          SET "reservedQtyMilli" = "reservedQtyMilli" + ${neededQty},
              "updatedAt" = CURRENT_TIMESTAMP
          WHERE "organizationId" = ${org.id}
            AND "branchId" = ${branch.id}
            AND "productId" = ${productId}
            AND ("qtyMilli" - "reservedQtyMilli") >= ${neededQty}
        `;
        if (Number(affected) !== 1) {
          throw new AppError(
            409,
            "INSUFFICIENT_BRANCH_STOCK",
            `Insufficient available stock for ${prod.name} at ${branch.name} (another concurrent order claimed remaining units).`
          );
        }
      }

      for (const line of totals.lines) {
        await tx.stockReservation.create({
          data: {
            organizationId: org.id,
            branchId: branch.id,
            productId: line.productId,
            orderId: order.id,
            qtyMilli: line.qtyMilli,
            status: "ACTIVE",
            expiresAt: new Date(Date.now() + 24 * 3600_000),
          },
        });
      }

      // Notify merchant dashboard & bell immediately
      await tx.notification.create({
        data: {
          organizationId: org.id,
          branchId: branch.id,
          severity: "INFO",
          eventType: "NEW_CUSTOMER_ORDER",
          title: `New Customer ${fulfillmentType === "DELIVERY" ? "Delivery" : "Pickup"} Order (${order.orderNumber})`,
          message: `${order.customerName} (${order.customerPhone}) placed ${order.items.length} item(s) worth ${formatNPR(totals.grandTotalPaisa)} at ${branch.name}.`,
          actionUrl: "/orders",
        },
      });

      return order;
    }, { maxWait: 15000, timeout: 30000 });

    const onlineBill = await buildOnlineBillPayload(prisma, {
      organizationId: org.id,
      orderId: created.id,
      isCustomerCopy: true,
    });

    if (created.customerEmail) {
      sendOtpEmailInBackground(
        {
          to: created.customerEmail,
          otpCode: created.pickupOtpCode,
          purpose: "PICKUP_ORDER_CODE",
          storeName: org.name,
          storeNameNe: org.nameNe ?? undefined,
          orderNumber: created.orderNumber,
          recipientName: created.customerName,
        },
        (err) => request.log.warn({ err, orderId: created.id }, "Pickup OTP email notification failed")
      );
    }

    return reply.code(201).send({ data: { ...created, onlineBill } });
  });

  // ==========================================================================
  // 6. AUTHENTICATED CUSTOMER SELF-SERVICE PORTAL (/me, cancel, khata repay, wholesale, review)
  // ==========================================================================
  app.patch("/storefront/stores/:slug/me", async (request) => {
    const { slug } = request.params as { slug: string };
    const org = await resolveActiveStoreBySlug(slug);
    const auth = parseCustomerToken(app, request, org.id);
    const { name, phone, address } = (request.body ?? {}) as {
      name?: string;
      phone?: string;
      address?: string;
    };
    const cleanPhone = phone !== undefined ? phone.replace(/\s|-/g, "").trim() : undefined;
    if (cleanPhone && !NEPAL_PHONE_REGEX.test(cleanPhone)) {
      throw new AppError(400, "INVALID_NEPAL_PHONE", "Enter a valid 10-digit Nepal mobile number.");
    }
    const existing = await prisma.customer.findFirstOrThrow({
      where: { id: auth.customerId, organizationId: org.id },
    });
    const updated = await prisma.customer.update({
      where: { id: existing.id },
      data: {
        ...(name?.trim() ? { name: name.trim() } : {}),
        ...(cleanPhone !== undefined ? { phone: cleanPhone } : {}),
        ...(address !== undefined ? { address: address.trim() || null } : {}),
      },
    });
    return {
      data: {
        id: updated.id,
        name: updated.name,
        email: updated.email,
        phone: updated.phone,
        address: updated.address,
      },
    };
  });

  app.get("/storefront/stores/:slug/me", async (request) => {
    const { slug } = request.params as { slug: string };
    const org = await resolveActiveStoreBySlug(slug);
    const auth = parseCustomerToken(app, request, org.id);

    const customer = await prisma.customer.findFirstOrThrow({
      where: { id: auth.customerId, organizationId: org.id },
      include: {
        party: {
          include: {
            ledgerEntries: { orderBy: { createdAt: "desc" }, take: 50 },
          },
        },
      },
    });

    const orderMatchClauses: Array<Record<string, unknown>> = [{ customerId: customer.id }];
    if (customer.phone && NEPAL_PHONE_REGEX.test(customer.phone)) {
      orderMatchClauses.push({ customerPhone: customer.phone });
    }
    if (customer.email) {
      orderMatchClauses.push({ customerEmail: customer.email });
    }

    const [pickupOrders, wholesaleOrders, invoices, myReviews] = await Promise.all([
      prisma.pickupOrder.findMany({
        where: {
          organizationId: org.id,
          OR: orderMatchClauses,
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
              latitude: true,
              longitude: true,
            },
          },
        },
        orderBy: { createdAt: "desc" },
      }),
      prisma.wholesaleOrder.findMany({
        where: { organizationId: org.id, customerId: customer.id },
        include: { items: true },
        orderBy: { createdAt: "desc" },
      }),
      prisma.invoice.findMany({
        where: { organizationId: org.id, customerId: customer.id },
        include: {
          items: true,
          payments: true,
          branch: { select: { name: true, code: true, address: true, phone: true } },
          organization: { select: { name: true, nameNe: true, panNumber: true, address: true, phone: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 30,
      }),
      prisma.review.findMany({
        where: { organizationId: org.id, customerId: customer.id },
        orderBy: { createdAt: "desc" },
      }),
    ]);

    const linkedOrderInvoiceIds = pickupOrders
      .map((o) => o.invoiceId)
      .filter((id): id is string => Boolean(id));
    const linkedInvoices =
      linkedOrderInvoiceIds.length > 0
        ? await prisma.invoice.findMany({
            where: { organizationId: org.id, id: { in: linkedOrderInvoiceIds } },
            select: {
              id: true,
              invoiceNumber: true,
              status: true,
              grandTotalPaisa: true,
            },
          })
        : [];
    const linkedInvoiceMap = new Map(
      linkedInvoices.map((inv) => [
        inv.id,
        {
          id: inv.id,
          invoiceNumber: inv.invoiceNumber,
          status: inv.status,
          grandTotalPaisa: Number(inv.grandTotalPaisa),
        },
      ])
    );

    const enrichedPickupOrders = pickupOrders.map((o) => ({
      ...o,
      invoiceSummary: o.invoiceId ? linkedInvoiceMap.get(o.invoiceId) ?? null : null,
    }));

    return {
      data: {
        customer: {
          id: customer.id,
          name: customer.name,
          nameNe: customer.nameNe,
          phone: customer.phone,
          email: customer.email,
          panNumber: customer.panNumber,
          address: customer.address,
          customerGroup: customer.customerGroup,
          loyaltyPoints: customer.loyaltyPoints,
          creditLimitPaisa: Number(customer.creditLimitPaisa),
          currentBalancePaisa: Number(customer.currentBalancePaisa),
        },
        pickupOrders: enrichedPickupOrders,
        wholesaleOrders,
        invoices,
        khataLedger: customer.party?.ledgerEntries ?? [],
        myReviews,
      },
    };
  });

  // Guest / Quick Order Tracking by Order Number + Phone (/api/v1/storefront/stores/:slug/orders/track)
  app.get("/storefront/stores/:slug/orders/track", async (request) => {
    const { slug } = request.params as { slug: string };
    const { orderNumber, phone } = request.query as { orderNumber?: string; phone?: string };
    const org = await resolveActiveStoreBySlug(slug);

    const cleanOrderNo = (orderNumber ?? "").trim();
    const cleanPhone = (phone ?? "").replace(/\s|-/g, "").trim();
    if (!cleanOrderNo || !NEPAL_PHONE_REGEX.test(cleanPhone)) {
      throw new AppError(
        400,
        "INVALID_TRACKING_LOOKUP",
        "Enter both your Order Number (e.g. ORD-2083-...) and 10-digit Nepal mobile number."
      );
    }

    const order = await prisma.pickupOrder.findFirst({
      where: {
        organizationId: org.id,
        orderNumber: cleanOrderNo,
        customerPhone: cleanPhone,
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
            latitude: true,
            longitude: true,
          },
        },
      },
    });

    if (!order) {
      throw new AppError(
        404,
        "ORDER_NOT_FOUND",
        "No matching order found for that Order Number and mobile number."
      );
    }

    let invoiceSummary: {
      id: string;
      invoiceNumber: string;
      status: string;
      grandTotalPaisa: number;
    } | null = null;
    if (order.invoiceId) {
      const inv = await prisma.invoice.findFirst({
        where: { id: order.invoiceId, organizationId: org.id },
        select: { id: true, invoiceNumber: true, status: true, grandTotalPaisa: true },
      });
      if (inv) {
        invoiceSummary = {
          id: inv.id,
          invoiceNumber: inv.invoiceNumber,
          status: inv.status,
          grandTotalPaisa: Number(inv.grandTotalPaisa),
        };
      }
    }

    return { data: { ...order, invoiceSummary } };
  });

  // Customer Online Order Bill / Tax Invoice Copy (/api/v1/storefront/stores/:slug/orders/:orderNumber/bill)
  app.get("/storefront/stores/:slug/orders/:orderNumber/bill", async (request) => {
    const { slug, orderNumber } = request.params as { slug: string; orderNumber: string };
    const { phone } = request.query as { phone?: string };
    const org = await resolveActiveStoreBySlug(slug);
    const cleanOrderNo = decodeURIComponent(orderNumber).trim();

    const hasTokenHeader = Boolean(
      request.headers["x-customer-token"] ||
        (request.headers.authorization && request.headers.authorization.startsWith("Bearer "))
    );

    if (hasTokenHeader) {
      const auth = parseCustomerToken(app, request, org.id);
      const matchClauses: Array<Record<string, unknown>> = [{ customerId: auth.customerId }];
      if (auth.customerPhone && NEPAL_PHONE_REGEX.test(auth.customerPhone)) {
        matchClauses.push({ customerPhone: auth.customerPhone });
      }
      if (auth.customerEmail) {
        matchClauses.push({ customerEmail: auth.customerEmail });
      }
      // Also allow explicit phone match when customer just placed an order before linking phone
      const cleanPhone = (phone ?? "").replace(/\s|-/g, "").trim();
      if (NEPAL_PHONE_REGEX.test(cleanPhone)) {
        matchClauses.push({ customerPhone: cleanPhone });
      }

      const ownedOrder = await prisma.pickupOrder.findFirst({
        where: {
          organizationId: org.id,
          orderNumber: cleanOrderNo,
          OR: matchClauses,
        },
        select: { id: true },
      });

      if (!ownedOrder) {
        throw new AppError(404, "ORDER_NOT_FOUND", "Order not found for your customer account.");
      }

      const bill = await buildOnlineBillPayload(prisma, {
        organizationId: org.id,
        orderId: ownedOrder.id,
        isCustomerCopy: true,
      });
      return { data: bill };
    }

    const cleanPhone = (phone ?? "").replace(/\s|-/g, "").trim();
    if (!NEPAL_PHONE_REGEX.test(cleanPhone)) {
      throw new AppError(
        401,
        "PHONE_OR_TOKEN_REQUIRED",
        "Provide your 10-digit Nepal mobile number (?phone=98XXXXXXXX) or sign in to view your online bill."
      );
    }

    const guestOrder = await prisma.pickupOrder.findFirst({
      where: {
        organizationId: org.id,
        orderNumber: cleanOrderNo,
        customerPhone: cleanPhone,
      },
      select: { id: true },
    });

    if (!guestOrder) {
      throw new AppError(
        404,
        "ORDER_NOT_FOUND",
        "No matching order found for that Order Number and mobile number."
      );
    }

    const bill = await buildOnlineBillPayload(prisma, {
      organizationId: org.id,
      orderId: guestOrder.id,
      isCustomerCopy: true,
    });
    return { data: bill };
  });

  // Cancel Customer's Own Pending Order
  app.post("/storefront/stores/:slug/orders/:orderId/cancel", async (request) => {
    const { slug, orderId } = request.params as { slug: string; orderId: string };
    const org = await resolveActiveStoreBySlug(slug);
    const auth = parseCustomerToken(app, request, org.id);

    const cancelMatchClauses: Array<Record<string, unknown>> = [{ customerId: auth.customerId }];
    if (auth.customerPhone && NEPAL_PHONE_REGEX.test(auth.customerPhone)) {
      cancelMatchClauses.push({ customerPhone: auth.customerPhone });
    }
    if (auth.customerEmail) {
      cancelMatchClauses.push({ customerEmail: auth.customerEmail });
    }

    const cancelled = await prisma.$transaction(async (tx) => {
      const order = await tx.pickupOrder.findFirst({
        where: {
          id: orderId,
          organizationId: org.id,
          OR: cancelMatchClauses,
        },
        include: { items: true },
      });
      if (!order) throw new AppError(404, "ORDER_NOT_FOUND", "Order not found.");
      if (order.invoiceId) {
        throw new AppError(
          400,
          "ALREADY_INVOICED",
          "Official Tax Invoice has already been generated for this order. Please contact the store for a return or credit note."
        );
      }
      if (order.status !== "PENDING") {
        throw new AppError(
          400,
          "CANNOT_CANCEL_IN_PROGRESS",
          `Order is already ${order.status} and cannot be self-cancelled. Please contact the store.`
        );
      }

      const reservations = await tx.stockReservation.findMany({
        where: { organizationId: org.id, orderId: order.id, status: "ACTIVE" },
      });
      for (const r of reservations) {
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
          data: { status: "RELEASED" },
        });
      }

      const updated = await tx.pickupOrder.update({
        where: { id: order.id },
        data: { status: "CANCELLED" },
      });

      await tx.notification.create({
        data: {
          organizationId: org.id,
          branchId: order.branchId,
          severity: "WARNING",
          eventType: "CUSTOMER_ORDER_CANCELLED",
          title: `Order Cancelled by Customer (${order.orderNumber})`,
          message: `${order.customerName} cancelled pending order ${order.orderNumber}. Reserved stock released.`,
          actionUrl: "/orders",
        },
      });

      return updated;
    }, { maxWait: 15000, timeout: 30000 });

    return { data: cancelled };
  });

  // Customer Digital Khata Online Repayment (Verified Sandbox Dynamic NepalQR -> Balanced Double-Entry Accounting!)
  app.post("/storefront/stores/:slug/khata/repay", async (request) => {
    const { slug } = request.params as { slug: string };
    const { amountPaisa, provider, verifiedQrRef, notes } = request.body as {
      amountPaisa: number;
      provider: "FONEPAY" | "ESEWA" | "KHALTI";
      verifiedQrRef: string;
      notes?: string;
    };

    const org = await resolveActiveStoreBySlug(slug);
    const auth = parseCustomerToken(app, request, org.id);
    const amt = Math.trunc(Number(amountPaisa ?? 0));
    if (amt <= 0) throw new AppError(400, "INVALID_AMOUNT", "Repayment amount must be greater than zero.");

    const verified = verifiedQrRef ? verifiedStorefrontQrSessions.get(verifiedQrRef) : undefined;
    if (!verified || verified.organizationId !== org.id || verified.amountPaisa !== amt) {
      throw new AppError(
        400,
        "UNVERIFIED_QR_REPAYMENT",
        "Verify the Dynamic NepalQR sandbox callback before submitting Khata repayment."
      );
    }
    verifiedStorefrontQrSessions.delete(verifiedQrRef);

    const result = await prisma.$transaction(async (tx) => {
      const customer = await tx.customer.findFirstOrThrow({
        where: { id: auth.customerId, organizationId: org.id },
        include: { party: true },
      });
      if (!customer.party) {
        throw new AppError(400, "KHATA_PARTY_MISSING", "No Khata ledger found for this customer.");
      }

      const amountBig = BigInt(amt);
      const nextBalance = customer.party.currentBalancePaisa - amountBig;
      const mainBranchId = customer.branchId ?? org.branches[0]!.id;

      const [walletAcc, arAcc, settings] = await Promise.all([
        tx.account.findFirstOrThrow({ where: { organizationId: org.id, code: "1020" } }),
        tx.account.findFirstOrThrow({ where: { organizationId: org.id, code: "1100" } }),
        tx.businessSetting.findUniqueOrThrow({ where: { organizationId: org.id } }),
      ]);

      await tx.businessSetting.update({
        where: { organizationId: org.id },
        data: { nextJournalSeq: settings.nextJournalSeq + 1 },
      });

      const je = await tx.journalEntry.create({
        data: {
          organizationId: org.id,
          branchId: mainBranchId,
          entryNumber: `JV-2083-${settings.nextJournalSeq}`,
          sourceType: "KHATA_SETTLEMENT",
          reference: verifiedQrRef,
          narration: `Customer Portal Online Khata Settlement (${provider}) from ${customer.name}`,
          totalDebitPaisa: amountBig,
          totalCreditPaisa: amountBig,
          lines: {
            create: [
              {
                accountId: walletAcc.id,
                debitPaisa: amountBig,
                creditPaisa: 0n,
                description: `${provider} QR Receipt (${verifiedQrRef})`,
              },
              {
                accountId: arAcc.id,
                debitPaisa: 0n,
                creditPaisa: amountBig,
                partyId: customer.party.id,
                description: `Khata receivable settled by ${customer.name}`,
              },
            ],
          },
        },
      });

      const bonusPoints = Math.max(1, Math.floor(amt / 10000)); // 1 loyalty pt per Rs. 100 repaid on time
      await tx.customer.update({
        where: { id: customer.id },
        data: {
          currentBalancePaisa: nextBalance,
          loyaltyPoints: customer.loyaltyPoints + bonusPoints,
        },
      });
      await tx.party.update({
        where: { id: customer.party.id },
        data: { currentBalancePaisa: nextBalance },
      });

      const ledgerEntry = await tx.ledgerEntry.create({
        data: {
          organizationId: org.id,
          branchId: mainBranchId,
          partyId: customer.party.id,
          entryType: "PAYMENT_RECEIVED",
          debitPaisa: 0n,
          creditPaisa: amountBig,
          runningBalancePaisa: nextBalance,
          referenceType: "ONLINE_QR_SETTLEMENT",
          referenceNumber: verifiedQrRef,
          narration: notes?.trim() || `Online ${provider} QR repayment via Customer Portal`,
          journalEntryId: je.id,
        },
      });

      await tx.notification.create({
        data: {
          organizationId: org.id,
          branchId: mainBranchId,
          severity: "SUCCESS",
          eventType: "KHATA_ONLINE_PAYMENT",
          title: `Khata Payment Received: ${formatNPR(amt)}`,
          message: `${customer.name} settled ${formatNPR(amt)} via ${provider} Sandbox QR (${verifiedQrRef}).`,
          actionUrl: "/khata",
        },
      });

      return {
        ledgerEntry,
        newBalancePaisa: Number(nextBalance),
        bonusLoyaltyPoints: bonusPoints,
      };
    });

    return { data: result };
  });

  // Customer B2B Bulk Wholesale Order Submission
  app.post("/storefront/stores/:slug/wholesale-orders", async (request, reply) => {
    const { slug } = request.params as { slug: string };
    const org = await resolveActiveStoreBySlug(slug);
    const auth = parseCustomerToken(app, request, org.id);

    const body = request.body as {
      branchId?: string;
      deliveryMode?: "DELIVERY" | "PICKUP";
      deliveryAddress?: string;
      notes?: string;
      items: Array<{ productId: string; qtyMilli: number }>;
    };

    if (!body.items?.length) {
      throw new AppError(400, "EMPTY_WHOLESALE_ORDER", "Select at least one bulk item.");
    }

    const customer = await prisma.customer.findFirstOrThrow({
      where: { id: auth.customerId, organizationId: org.id },
    });
    const branch = org.branches.find((b) => b.id === body.branchId) ?? org.branches[0]!;
    const products = await prisma.product.findMany({
      where: { id: { in: body.items.map((i) => i.productId) }, organizationId: org.id, isActive: true },
    });
    const prodMap = new Map(products.map((p) => [p.id, p]));

    let total = 0n;
    const itemCreates = body.items.map((it) => {
      const p = prodMap.get(it.productId);
      if (!p) throw new AppError(404, "PRODUCT_NOT_FOUND", "Invalid wholesale product.");
      const lineTotal = (BigInt(Math.trunc(it.qtyMilli)) * p.wholesalePricePaisa) / 1000n;
      total += lineTotal;
      return {
        productId: p.id,
        productName: p.name,
        qtyMilli: Math.trunc(it.qtyMilli),
        unitPricePaisa: p.wholesalePricePaisa,
        lineTotalPaisa: lineTotal,
      };
    });

    const created = await prisma.wholesaleOrder.create({
      data: {
        organizationId: org.id,
        branchId: branch.id,
        orderNumber: `WHO-2083-${Date.now().toString().slice(-4)}`,
        customerId: customer.id,
        customerName: customer.name,
        deliveryMode: body.deliveryMode ?? "DELIVERY",
        deliveryAddress: body.deliveryAddress?.trim() || customer.address || null,
        totalAmountPaisa: total,
        notes: body.notes?.trim() || "Submitted from Customer B2B Storefront",
        items: { create: itemCreates },
      },
      include: { items: true },
    });

    await prisma.notification.create({
      data: {
        organizationId: org.id,
        branchId: branch.id,
        severity: "INFO",
        eventType: "NEW_WHOLESALE_INQUIRY",
        title: `New B2B Wholesale Order (${created.orderNumber})`,
        message: `${customer.name} submitted a B2B bulk order worth ${formatNPR(total)}.`,
        actionUrl: "/wholesale",
      },
    });

    return reply.code(201).send({ data: created });
  });

  // Customer Invoice-Verified Store Review Submission
  app.post("/storefront/stores/:slug/reviews", async (request, reply) => {
    const { slug } = request.params as { slug: string };
    const org = await resolveActiveStoreBySlug(slug);
    const auth = parseCustomerToken(app, request, org.id);

    const body = request.body as {
      rating: number;
      comment: string;
      invoiceNumber?: string;
    };

    const rating = Math.trunc(Number(body.rating ?? 0));
    if (rating < 1 || rating > 5 || !body.comment?.trim()) {
      throw new AppError(400, "INVALID_REVIEW", "Provide a 1–5 star rating and review comment.");
    }

    const customer = await prisma.customer.findFirstOrThrow({
      where: { id: auth.customerId, organizationId: org.id },
    });

    let verifiedPurchase = false;
    let verifiedInvNo: string | null = null;
    if (body.invoiceNumber?.trim()) {
      const inv = await prisma.invoice.findFirst({
        where: {
          organizationId: org.id,
          customerId: customer.id,
          invoiceNumber: body.invoiceNumber.trim(),
          status: { not: "REVERSED" },
        },
      });
      if (inv) {
        verifiedPurchase = true;
        verifiedInvNo = inv.invoiceNumber;
      }
    } else {
      // Auto-link latest non-reversed invoice if customer has purchased here
      const latestInv = await prisma.invoice.findFirst({
        where: { organizationId: org.id, customerId: customer.id, status: { not: "REVERSED" } },
        orderBy: { createdAt: "desc" },
      });
      if (latestInv) {
        verifiedPurchase = true;
        verifiedInvNo = latestInv.invoiceNumber;
      }
    }

    const review = await prisma.review.create({
      data: {
        organizationId: org.id,
        customerId: customer.id,
        reviewerName: customer.name,
        rating,
        comment: body.comment.trim(),
        verifiedPurchase,
        invoiceNumber: verifiedInvNo,
        moderationStatus: "PUBLISHED",
      },
    });

    await prisma.notification.create({
      data: {
        organizationId: org.id,
        severity: "INFO",
        eventType: "NEW_CUSTOMER_REVIEW",
        title: `New ${rating}★ Customer Review`,
        message: `${customer.name} left a ${verifiedPurchase ? "verified purchase " : ""}review. Reply from the Reviews & Trust Score tab.`,
        actionUrl: "/customers?tab=reviews",
      },
    });

    return reply.code(201).send({ data: review });
  });
}
