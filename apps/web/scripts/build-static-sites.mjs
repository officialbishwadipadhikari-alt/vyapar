#!/usr/bin/env node
/**
 * Assemble a host-agnostic static bundle of BOTH websites, ready to drop on
 * GitHub Pages / Netlify / Vercel / Cloudflare Pages / any bucket:
 *
 *   static-sites/
 *     index.html                  → branded hub linking both portals
 *     app/seller/**               → Shopkeeper Website (POS · ERP)
 *     app/customer/**             → Customer Website (marketplace)
 *
 * Each portal is built with `--base=./` + hash routing, so it works from any
 * sub-path. The backend origin is baked in from VITE_API_BASE_URL (and can be
 * overridden at runtime with `?api=https://your-api.example.com/api/v1`).
 */
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(webRoot, "static-sites");

const apiBase = process.env.VITE_API_BASE_URL ?? "";
if (!apiBase) {
  console.warn(
    "! VITE_API_BASE_URL is empty — the static build will call /api/v1 on the same origin.\n" +
      "  Set it (or append ?api=<origin>/api/v1 when opening the site) to talk to a remote API.",
  );
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, "app"), { recursive: true });

const targets = [
  ["customer", "dist-customer"],
  ["seller", "dist-seller"],
];

for (const [portal, dist] of targets) {
  console.log(`\n▶ building ${portal} website…`);
  execSync(
    `npx vite build --base=./ --outDir ${dist}`,
    {
      cwd: webRoot,
      stdio: "inherit",
      env: {
        ...process.env,
        VITE_PORTAL_MODE: portal,
        VITE_HASH_ROUTER: "true",
        VITE_API_BASE_URL: apiBase,
        VITE_CUSTOMER_WEBSITE_URL: "/app/customer/",
        VITE_SELLER_WEBSITE_URL: "/app/seller/",
      },
    },
  );
  fs.cpSync(path.join(webRoot, dist), path.join(out, "app", portal), { recursive: true });
}

fs.writeFileSync(
  path.join(out, "index.html"),
  `<!DOCTYPE html>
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
  .meta{margin-top:22px;font-size:12px;color:#7f93ad}
  .meta a{color:#7fb6ff;text-decoration:none}
</style></head>
<body><div class="wrap">
  <div class="brand"><div class="mark">V</div><h1>VyaparOS Nepal</h1></div>
  <p class="sub">Business operating system for Nepali retail — offline POS, VAT billing, Digital Khata, B2B wholesale and a consumer storefront, on one shared backend.</p>
  <div class="grid">
    <a class="card" href="./app/seller/"><h2>Shopkeeper Website →</h2><span>POS · Orders · Khata · Wholesale · Accounting</span></a>
    <a class="card" href="./app/customer/"><h2>Customer Website →</h2><span>Nearby shops · Pickup &amp; delivery · Online bills</span></a>
  </div>
  <div class="meta">Static bundle · API origin: <code>${apiBase || "same origin /api/v1"}</code></div>
</div></body></html>
`,
);

fs.writeFileSync(path.join(out, ".nojekyll"), "");

const size = execSync(`du -sh ${out}`).toString().split("\t")[0];
console.log(`\n✓ static-sites ready (${size}) → ${out}`);
