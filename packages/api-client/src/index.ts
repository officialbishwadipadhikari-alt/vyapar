export interface ApiClientContext {
  getAccessToken: () => string | null;
  getRefreshToken: () => string | null;
  onTokensRefreshed: (tokens: { accessToken: string; refreshToken: string }) => void;
  onAuthExpired: () => void;
  getOrganizationId: () => string | null;
  getBranchId: () => string | null;
  isSimulatedOffline?: () => boolean;
}

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;
  isOfflineError: boolean;

  constructor(message: string, status: number, code = "API_ERROR", details?: unknown, isOfflineError = false) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.isOfflineError = isOfflineError;
  }
}

export function createVyaparApiClient(ctx: ApiClientContext, baseUrl = "/api/v1") {
  let refreshPromise: Promise<boolean> | null = null;

  async function tryRefresh(): Promise<boolean> {
    if (refreshPromise) return refreshPromise;
    const rt = ctx.getRefreshToken();
    if (!rt) return false;

    refreshPromise = (async () => {
      try {
        const res = await fetch(`${baseUrl}/auth/refresh`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refreshToken: rt }),
        });
        if (!res.ok) return false;
        const json = (await res.json()) as { data?: { accessToken: string; refreshToken: string } };
        if (json.data?.accessToken && json.data?.refreshToken) {
          ctx.onTokensRefreshed(json.data);
          return true;
        }
        return false;
      } catch {
        return false;
      } finally {
        refreshPromise = null;
      }
    })();

    return refreshPromise;
  }

  async function request<T>(
    path: string,
    options: RequestInit & { idempotencyKey?: string; skipAuth?: boolean } = {}
  ): Promise<T> {
    if (ctx.isSimulatedOffline?.() || (typeof navigator !== "undefined" && !navigator.onLine)) {
      throw new ApiError("Network offline — using local VyaparOS cache/outbox", 0, "OFFLINE", undefined, true);
    }

    const headers = new Headers(options.headers ?? {});
    if (options.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    if (!options.skipAuth) {
      const token = ctx.getAccessToken();
      if (token) {
        headers.set("Authorization", `Bearer ${token}`);
        headers.set("X-Access-Token", token);
      }
    }
    const orgId = ctx.getOrganizationId();
    const branchId = ctx.getBranchId();
    if (orgId) headers.set("X-Organization-Id", orgId);
    if (branchId) headers.set("X-Branch-Id", branchId);
    if (options.idempotencyKey) headers.set("Idempotency-Key", options.idempotencyKey);

    let res: Response;
    try {
      res = await fetch(`${baseUrl}${path}`, {
        ...options,
        headers,
      });
    } catch (err) {
      throw new ApiError(
        err instanceof Error ? err.message : "Network connection failed",
        0,
        "NETWORK_ERROR",
        undefined,
        true
      );
    }

    if (res.status === 401 && !options.skipAuth && path !== "/auth/login" && path !== "/auth/refresh") {
      const refreshed = await tryRefresh();
      if (refreshed) {
        const freshToken = ctx.getAccessToken();
        const retryHeaders = new Headers(headers);
        if (freshToken) {
          retryHeaders.set("Authorization", `Bearer ${freshToken}`);
          retryHeaders.set("X-Access-Token", freshToken);
        }
        res = await fetch(`${baseUrl}${path}`, { ...options, headers: retryHeaders });
        if (res.status === 401) {
          ctx.onAuthExpired();
        }
      } else {
        ctx.onAuthExpired();
      }
    }

    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new ApiError(
        payload?.error?.message ?? payload?.message ?? `Request failed (${res.status})`,
        res.status,
        payload?.error?.code ?? "HTTP_ERROR",
        payload?.error?.details
      );
    }

    return (payload.data !== undefined ? payload.data : payload) as T;
  }

  return {
    get: <T>(path: string) => request<T>(path, { method: "GET" }),
    post: <T>(path: string, body?: unknown, idempotencyKey?: string) =>
      request<T>(path, {
        method: "POST",
        body: body !== undefined ? JSON.stringify(body) : undefined,
        idempotencyKey,
      }),
    put: <T>(path: string, body?: unknown) =>
      request<T>(path, {
        method: "PUT",
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }),
    patch: <T>(path: string, body?: unknown) =>
      request<T>(path, {
        method: "PATCH",
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }),
    delete: <T>(path: string) => request<T>(path, { method: "DELETE" }),
  };
}
