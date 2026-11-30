import { createVyaparApiClient } from "@vyaparos/api-client";
import { useAppStore } from "../stores/appStore";

/**
 * Resolve the backend origin:
 *  1. `?api=https://my-api.example.com/api/v1` (also persisted) — lets the hosted
 *     build be pointed at any deployment without a rebuild.
 *  2. `VITE_API_BASE_URL` baked at build time.
 *  3. Same-origin `/api/v1` (the Vite dev proxy / reverse-proxied production).
 */
function resolveApiBase(): string {
  if (typeof window !== "undefined") {
    try {
      const fromQuery = new URLSearchParams(window.location.search).get("api");
      if (fromQuery) localStorage.setItem("vyaparos.apiBase", fromQuery.replace(/\/+$/, ""));
      const stored = localStorage.getItem("vyaparos.apiBase");
      if (stored) return stored;
    } catch {
      /* storage unavailable */
    }
  }
  return (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim() || "/api/v1";
}

export const api = createVyaparApiClient(
  {
    getAccessToken: () => useAppStore.getState().accessToken,
    getRefreshToken: () => useAppStore.getState().refreshToken,
    onTokensRefreshed: (tokens) => useAppStore.getState().updateTokens(tokens),
    onAuthExpired: () => useAppStore.getState().logout(),
    getOrganizationId: () => useAppStore.getState().activeOrganizationId,
    getBranchId: () => useAppStore.getState().activeBranchId,
    isSimulatedOffline: () => useAppStore.getState().simulatedOffline,
  },
  resolveApiBase()
);
