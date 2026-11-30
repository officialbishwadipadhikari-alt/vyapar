export type PortalMode = "customer" | "seller" | "unified";

const CUSTOMER_PORT = "5173";
const SELLER_PORT = "5174";

/**
 * Resolves which standalone website this browser instance is serving:
 * - `"customer"` -> Website 1: Consumer Marketplace & Express Storefront (`:5173`)
 * - `"seller"`   -> Website 2: Shopkeeper Seller Center, POS, Billing & ERP (`:5174`)
 * - `"unified"`  -> Optional combined mode if custom single-origin deployment is used
 */
export function getPortalMode(): PortalMode {
  const envMode = (import.meta.env.VITE_PORTAL_MODE as string | undefined)?.trim().toLowerCase();
  if (envMode === "customer") return "customer";
  if (envMode === "seller") return "seller";
  if (envMode === "unified") return "unified";

  if (typeof window !== "undefined") {
    const { hostname, port } = window.location;
    if (port === SELLER_PORT || hostname.startsWith(`${SELLER_PORT}-`)) {
      return "seller";
    }
    if (port === CUSTOMER_PORT || hostname.startsWith(`${CUSTOMER_PORT}-`)) {
      return "customer";
    }
  }

  return "unified";
}

function buildSiblingOrigin(targetPort: string, explicitEnvUrl?: string): string {
  if (explicitEnvUrl && explicitEnvUrl.trim()) {
    return explicitEnvUrl.trim().replace(/\/+$/, "");
  }
  if (typeof window === "undefined") {
    return `http://localhost:${targetPort}`;
  }
  const { protocol, hostname, port } = window.location;

  // Cloud sandbox preview pattern: https://5174-<sandboxId>.e2b.app <-> https://5173-<sandboxId>.e2b.app
  const sandboxMatch = hostname.match(/^(\d+)-(.+)$/);
  if (sandboxMatch) {
    return `${protocol}//${targetPort}-${sandboxMatch[2]}`;
  }

  // Standard port-based local/LAN URL: http://localhost:5174 <-> http://localhost:5173
  if (port) {
    return `${protocol}//${hostname}:${targetPort}`;
  }

  return `${protocol}//${hostname}`;
}

export function getCustomerWebsiteUrl(path = "/"): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  if (getPortalMode() === "unified") {
    return normalizedPath;
  }
  const origin = buildSiblingOrigin(
    CUSTOMER_PORT,
    import.meta.env.VITE_CUSTOMER_WEBSITE_URL as string | undefined
  );
  return `${origin}${normalizedPath}`;
}

export function getSellerWebsiteUrl(path = "/login"): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  if (getPortalMode() === "unified") {
    return normalizedPath;
  }
  const origin = buildSiblingOrigin(
    SELLER_PORT,
    import.meta.env.VITE_SELLER_WEBSITE_URL as string | undefined
  );
  return `${origin}${normalizedPath}`;
}
