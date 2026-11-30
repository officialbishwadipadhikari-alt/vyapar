# VyaparOS Nepal — Deployment Status Report

**Date:** 30 Nov 2026 · **Build:** `v1.0.0` · **Branch:** `main` (see `git log` for the exact commit)

---

## 1. TL;DR

| Goal | Status |
| --- | --- |
| Final touch — works as an installable OS-style app | ✅ done & verified (21/21 hosted checks) |
| Host the app on Supabase | 🟡 **data + assets + API live on Supabase**; the HTML entry page cannot be rendered from `*.supabase.co` (platform policy) — hosting configured for GitHub Pages / Netlify / Vercel and a single-container mode instead |
| Push to GitHub | ❌ **blocked — no GitHub access in this environment** (connector unsupported, no repo URL, no token). Everything is committed locally and exported as `vyapar-os-main.bundle` |

---

## 2. What is live right now

### 2.1 Supabase — project `vyaparos-nepal` (`zwkabzsgwvdplsgaibua`, ap-southeast-1, ACTIVE_HEALTHY)

* PostgreSQL schema (70 tables) + realistic Nepali demo data: 12 orgs · 36 products ·
  53 invoices · 37 pickup orders · 4 wholesale orders · 67 journal entries · 15 reviews ·
  59 notifications.
* `public.web_assets` — 86 compiled files (3.6 MB), keyed by portal, with MIME types,
  served by the **`site` Edge Function**:
  * `https://zwkabzsgwvdplsgaibua.supabase.co/functions/v1/site/seller/assets/index-*.js` → `200 text/javascript`
  * `…/site/seller/manifest.seller.webmanifest` → `200 application/manifest+json`
  * `…/site/customer/…` equally
* Storage bucket **`vyaparos`** (public read) mirrors the same 86 objects:
  * `https://zwkabzsgwvdplsgaibua.supabase.co/storage/v1/object/public/vyaparos/seller/assets/index-*.js` → `200`
* Publish endpoint `POST /functions/v1/site/{portal}/?publish=1` guarded by
  `VYAPAROS_PUBLISH_SECRET` → re-mirrors Postgres → Storage in batches.

**The one limitation, stated precisely:** Supabase's gateway rewrites `text/html`
(and XHTML) responses to `text/plain` on its shared domain, so the *entry page* cannot
be rendered there. Verified with a probe function: `text/html` → `text/plain`,
`application/xhtml+xml` → `text/plain`, while JS/CSS/JSON/PNG/woff2 pass through
untouched. This is anti-phishing policy on `*.supabase.co`, not a bug in our setup —
and it is why every serious app keeps its HTML on a web host and its data in Supabase.
Details + workarounds: [`DEPLOY_SUPABASE.md`](DEPLOY_SUPABASE.md).

### 2.2 Single-container hosting (API + both websites, one origin)

`apps/api/src/modules/static_hosting.ts` — the Fastify process now publishes:

| Route | Content |
| --- | --- |
| `/` | branded hub (links both portals + health) |
| `/app/seller/` | Shopkeeper Website (POS · ERP) |
| `/app/customer/` | Customer Website (marketplace) |
| `/api/v1/*`, `/api/v1/health`, `/docs` | API (unchanged) |

Same origin ⇒ zero CORS, zero API-origin configuration, one Docker image
(`infrastructure/docker/Dockerfile.api`) deployable to Render / Railway / Fly / VPS.
Verified live on `http://127.0.0.1:4000`.

### 2.3 Static bundle for any CDN/static host

`pnpm --filter @vyaparos/web build:static` → `apps/web/static-sites/`
(hub + `app/seller/` + `app/customer/`, 3.9 MB, hash routing, relative base).
Committed configs: `.github/workflows/deploy-pages.yml`, `netlify.toml`, `vercel.json`.

---

## 3. Installable-app polish (PWA)

* Per-portal manifests chosen at runtime by `index.html` — seller
  (`window-controls-overlay` + `standalone`, shortcuts to `#/pos`, `#/orders`, `#/khata`)
  and customer (standalone, store shortcut).
* Icons: `icon-192`, `icon-512`, `maskable-512`, `apple-touch-icon`, `favicon-32`.
* `sw.js` v4 offline shell — network-first navigations with cached-shell fallback,
  hashed assets cached, `/api/*` never intercepted.
* Connection banner (offline amber / “back online” emerald), boot splash, `/launcher`
  OS shell, ⌘K palette, tray, notification centre, mobile dock — unchanged and intact.
* Runtime API override: `?api=https://host/api/v1` (persisted), so a page hosted
  anywhere can be pointed at any API without a rebuild.

---

## 4. Verification (executed, not assumed)

| Suite | Result |
| --- | --- |
| Hosted single-origin audit — shell 200, correct manifest per portal, manifest validity/icons/display, service-worker activated, credential sign-in against live Supabase, tenant data rendered, dashboard currency figures, POS seeded catalogue, same-origin API traffic, 390 px overflow, console errors, customer storefront + OSM tiles, hub | **21/21 PASS** |
| Cross-website integration (`:5173` ⇄ `:4000` ⇄ `:5174`) — order lifecycle, price propagation, pins/radius, reservations, bills, QR, khata repayment, wholesale, reviews, notifications, polling | **30/30 PASS** |
| Typecheck (api, web, packages) | clean |
| Supabase asset fetches (function + storage, JS/CSS/PNG/manifest) | 200 + correct MIME |

Screenshots: `audit-shots/20-hosted-seller-dashboard.png`, `20b-hosted-pos.png`,
`20c-hosted-khata.png`, `21-hosted-customer-storefront.png`, `22-hosted-hub.png`.

> Note: sandbox preview URLs (`https://4000-<sandbox>.e2b.app`) are protected by an
> E2B traffic-access token — they render in the in-app preview but are **not** publicly
> shareable links. Public URLs must come from the hosting options below.

---

## 5. What you need to do (5 minutes)

### A. GitHub (blocked here — needs your credentials)

The repo is committed locally (`main`, 175 files) and exported as a bundle.

**Option 1 — push from this workspace once you provide a repo + token:**

```bash
cd /home/user/vyapar-os
git remote add origin https://<token>@github.com/<owner>/<repo>.git
git push -u origin main
```

**Option 2 — take the bundle and push from your machine:**

```bash
# download /home/user/vyapar-os-main.bundle, then:
git clone vyapar-os-main.bundle vyapar-os && cd vyapar-os
git remote set-url origin https://github.com/<owner>/<repo>.git
git push -u origin main
```

### B. Publish the websites (pick one)

1. **GitHub Pages** — Settings → Pages → Source: *GitHub Actions*; add repository
   variable `VITE_API_BASE_URL = https://<api-host>/api/v1`. The workflow then publishes
   `<owner>.github.io/<repo>/`, `/app/seller/`, `/app/customer/`.
2. **Netlify / Vercel** — import the repo; `netlify.toml` / `vercel.json` already set the
   build command and publish dir; set `VITE_API_BASE_URL`.
3. **One container** — deploy `infrastructure/docker/Dockerfile.api` and you get API +
   both websites + hub on one URL with no CORS at all.

### C. API host environment

```env
NODE_ENV=production
DATABASE_URL=postgresql://…pooler.supabase.com:6543/postgres?pgbouncer=true   # from apps/api/.env
DIRECT_URL=postgresql://…pooler.supabase.com:5432/postgres
CORS_ORIGINS="https://<owner>.github.io,https://<netlify-site>"               # exact origins
TRUST_PROXY=true
JWT_ACCESS_SECRET=…  JWT_REFRESH_SECRET=…  OTP_HMAC_SECRET=…                   # fresh 32+ char values
```

The production CSP was extended to allow the inlined Vite boot script, the service
worker, OSM tiles and Supabase asset hosts, so the built SPAs run behind
`NODE_ENV=production` without console violations.

---

## 6. Files added/changed in this pass

```
apps/api/src/modules/static_hosting.ts     hub + /app/seller + /app/customer hosting
apps/api/src/app.ts                        registers it; prod CSP covers SPA needs
apps/api/scripts/upload-web-assets.ts      dist → public.web_assets (prune stale)
apps/web/scripts/build-static-sites.mjs    hub + both portals → static-sites/
apps/web/public/{sw.js,manifest.*.webmanifest,icons/*}   PWA layer
apps/web/src/os/ConnectionBanner.tsx       offline / back-online strip
apps/web/src/services/api.ts               resolveApiBase() + ?api= override
apps/web/index.html                        per-portal manifest + apple-touch meta
supabase/functions/site/index.ts           Edge Function source (assets + publisher)
.github/workflows/deploy-pages.yml         Pages CI
netlify.toml, vercel.json                  static-host configs
DEPLOY_SUPABASE.md, README.md              hosting docs
```
