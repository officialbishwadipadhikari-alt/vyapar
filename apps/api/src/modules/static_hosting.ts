/**
 * Single-host deployment: serve the two compiled websites directly from the API
 * process, so one Node container on any host (Render / Railway / Fly / VPS)
 * publishes the API **and** both public websites.
 *
 *   /              → branded landing page linking both portals
 *   /app/seller/   → Shopkeeper Website  (apps/web/dist-seller)
 *   /app/customer/ → Customer Website    (apps/web/dist-customer)
 *
 * The bundles are built with `--base=./` + hash routing, so they work from any
 * sub-path. If a build is missing the route simply 404s — the API never breaks.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";

const here = path.dirname(fileURLToPath(import.meta.url));

function resolveWebRoot(name: "dist-seller" | "dist-customer"): string | null {
  const candidates = [
    path.resolve(here, `../../../web/${name}`),
    path.resolve(here, `../../web/${name}`),
    path.resolve(process.cwd(), `apps/web/${name}`),
    path.resolve(process.cwd(), `../web/${name}`),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "index.html"))) return dir;
  }
  return null;
}

const LANDING_HTML = `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" />
<title>VyaparOS Nepal — Operating System for Nepali Retail</title>
<style>
  :root{color-scheme:dark}
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;
       font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#e2e8f0;
       background:radial-gradient(circle at 50% 0%,#12365c 0%,#0b1220 60%)}
  .wrap{width:100%;max-width:860px}
  .brand{display:flex;align-items:center;gap:12px;margin-bottom:8px}
  .mark{width:48px;height:48px;border-radius:14px;display:grid;place-items:center;font-weight:800;font-size:20px;
        background:linear-gradient(140deg,#1d7fd4,#0f4c81);box-shadow:0 12px 30px -12px rgba(29,127,212,.9)}
  h1{font-size:clamp(20px,4vw,30px);margin:0}
  p.sub{color:#93a4bb;margin:6px 0 24px}
  .grid{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(240px,1fr))}
  a.card{display:block;padding:18px;border-radius:16px;text-decoration:none;color:inherit;
         background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);transition:transform .15s,background .15s}
  a.card:hover{transform:translateY(-2px);background:rgba(255,255,255,.1)}
  a.card h2{margin:0 0 4px;font-size:16px}
  a.card span{color:#93a4bb;font-size:13px}
  .meta{margin-top:22px;font-size:12px;color:#7f93ad;display:flex;flex-wrap:wrap;gap:14px}
  .meta a{color:#7fb6ff;text-decoration:none}
</style></head>
<body><div class="wrap">
  <div class="brand"><div class="mark">V</div><h1>VyaparOS Nepal</h1></div>
  <p class="sub">Business operating system for Nepali retail — offline POS, VAT billing, Digital Khata, B2B wholesale and a consumer storefront, on one shared backend.</p>
  <div class="grid">
    <a class="card" href="/app/seller/"><h2>Shopkeeper Website →</h2><span>POS · Orders · Khata · Wholesale · Accounting</span></a>
    <a class="card" href="/app/customer/"><h2>Customer Website →</h2><span>Nearby shops · Pickup &amp; delivery · Online bills</span></a>
    <a class="card" href="/api/v1/health"><h2>API Health →</h2><span>Fastify · Supabase PostgreSQL · OpenStreetMap</span></a>
  </div>
  <div class="meta"><span>API v1</span><span>·</span><a href="/docs">OpenAPI docs</a><span>·</span><a href="/app/seller/">Seller</a><span>·</span><a href="/app/customer/">Customer</a></div>
</div></body></html>`;

export async function staticHostingRoutes(app: FastifyInstance) {
  app.get("/", async (_request, reply) => {
    reply.header("content-type", "text/html; charset=utf-8");
    reply.header("cache-control", "no-cache");
    return reply.send(LANDING_HTML);
  });

  app.get("/app", async (_request, reply) => reply.redirect("/app/seller/", 302));

  for (const [prefix, dirName] of [
    ["/app/seller/", "dist-seller"],
    ["/app/customer/", "dist-customer"],
  ] as const) {
    const root = resolveWebRoot(dirName);
    if (!root) {
      app.log.warn({ root: dirName }, "web build not found — run `pnpm --filter @vyaparos/web build:*`");
      continue;
    }
    await app.register(fastifyStatic, {
      root,
      prefix,
      index: ["index.html"],
      wildcard: false,
      decorateReply: false,
      cacheControl: true,
      maxAge: "1h",
      setHeaders: (res: any, filePath) => {
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader("cache-control", "public, max-age=31536000, immutable");
        }
        if (filePath.endsWith("index.html") || filePath.endsWith(".webmanifest")) {
          res.setHeader("cache-control", "public, max-age=60, must-revalidate");
        }
      },
    });

    // SPA fallback (hash routing means this is rarely hit, but keeps old links working)
    app.get(`${prefix}*`, async (_request, reply) => {
      reply.header("content-type", "text/html; charset=utf-8");
      return reply.send(fs.createReadStream(path.join(root, "index.html")));
    });
  }
}
