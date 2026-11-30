/**
 * VyaparOS — Supabase Edge Function `site`
 * ---------------------------------------------------------------------------
 * Serves the compiled Customer (:5173) and Shopkeeper (:5174) bundles straight
 * out of Supabase Postgres (`public.web_assets`), and mirrors them into the
 * public Storage bucket `vyaparos`.
 *
 *   GET  /functions/v1/site/seller/**          → asset (SPA fallback to index.html)
 *   GET  /functions/v1/site/customer/**
 *   POST /functions/v1/site/<portal>/?publish=1&offset=0&limit=20
 *        header x-publish-secret: $VYAPAROS_PUBLISH_SECRET   → copy rows to Storage
 *
 * NOTE ON `text/html`: the *.supabase.co edge gateway rewrites any `text/html`
 * (and XHTML/XML) response to `text/plain` so nobody can host a phishing page on
 * a shared Supabase domain. JS/CSS/JSON/PNG/WOFF2 are served untouched, so this
 * function is a complete asset CDN; the HTML entry point must live on a real web
 * host (GitHub Pages / Netlify / Vercel / your own domain). See DEPLOY_SUPABASE.md.
 */
import { createClient } from "npm:@supabase/supabase-js@2";

const db: any = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  { auth: { persistSession: false, autoRefreshToken: false } },
);

const CORS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,HEAD,POST,OPTIONS",
  "access-control-allow-headers": "content-type,x-publish-secret",
};

/** PostgREST returns `bytea` as a "\x…" hex string; decode it to real bytes. */
function toBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  let hex = String(value ?? "");
  if (hex.charCodeAt(0) === 92) hex = hex.slice(2);
  const out = new Uint8Array(Math.floor(hex.length / 2));
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

async function lookup(key: string) {
  const { data, error } = await db.from("web_assets").select("path,content_type,body").eq("path", key).limit(1);
  if (error) return null;
  const row = Array.isArray(data) ? data[0] : data;
  return row ?? null;
}

function resolveTarget(url: URL) {
  const parts = url.pathname.split("/").filter(Boolean);
  const siteIdx = parts.indexOf("site");
  const segments = siteIdx >= 0 ? parts.slice(siteIdx + 1) : parts;
  let portal = "seller";
  if (segments[0] === "customer" || segments[0] === "seller") portal = segments.shift() as string;
  let file = "/" + segments.join("/");
  if (file === "/" || file.endsWith("/")) file += "index.html";
  return { portal, file };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const url = new URL(req.url);
  const { portal, file } = resolveTarget(url);

  if (url.searchParams.get("publish") === "1") {
    const secret = Deno.env.get("VYAPAROS_PUBLISH_SECRET") ?? "";
    if (!secret || req.headers.get("x-publish-secret") !== secret) {
      return new Response(JSON.stringify({ error: "forbidden" }), {
        status: 403,
        headers: { ...CORS, "content-type": "application/json" },
      });
    }
    const offset = Number(url.searchParams.get("offset") ?? "0");
    const limit = Number(url.searchParams.get("limit") ?? "20");
    const { data, error } = await db
      .from("web_assets")
      .select("path,content_type,body")
      .eq("portal", portal)
      .order("path", { ascending: true })
      .range(offset, offset + limit - 1);
    if (error) {
      return new Response(JSON.stringify({ error: error.message }), {
        status: 500,
        headers: { ...CORS, "content-type": "application/json" },
      });
    }
    const uploaded: string[] = [];
    const failed: string[] = [];
    for (const row of data ?? []) {
      const { error: upErr } = await db.storage
        .from("vyaparos")
        .upload(row.path, toBytes(row.body), { contentType: row.content_type, upsert: true });
      if (upErr) failed.push(`${row.path}: ${upErr.message}`);
      else uploaded.push(row.path);
    }
    return new Response(
      JSON.stringify({ portal, offset, limit, total: (data ?? []).length, uploaded: uploaded.length, failed }),
      { headers: { ...CORS, "content-type": "application/json" } },
    );
  }

  const asset = (await lookup(portal + file)) ?? (await lookup(portal + "/index.html"));
  if (!asset) {
    return new Response("404 — VyaparOS bundle not found", {
      status: 404,
      headers: { ...CORS, "content-type": "text/plain; charset=utf-8" },
    });
  }

  const headers = new Headers(CORS);
  headers.set("Content-Type", asset.content_type ?? "application/octet-stream");
  headers.set(
    "Cache-Control",
    file.includes("/assets/") ? "public, max-age=31536000, immutable" : "public, max-age=60, must-revalidate",
  );
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(req.method === "HEAD" ? null : toBytes(asset.body), { headers });
});
