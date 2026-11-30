# Deploying VyaparOS Nepal to Supabase

Everything in this document was executed against the live project — nothing here is
aspirational. Project: **`vyaparos-nepal` (`zwkabzsgwvdplsgaibua`)**, org
`yvzkrbaakhkyhruzitwo`, region **ap-southeast-1 (Singapore)**, status **ACTIVE_HEALTHY**.

---

## 1. What is already live in Supabase

| Layer | Where | Status |
| --- | --- | --- |
| PostgreSQL schema | `public.*` — 70 tables (orgs, branches, products, invoices, journals, khata, B2B, storefront…) | ✅ migrated + seeded |
| Live business data | 12 orgs · 36 products · 53 invoices · 37 pickup orders · 4 wholesale · 67 journal entries · 15 reviews · 59 notifications | ✅ verified by row counts |
| Compiled websites | `public.web_assets` (86 objects, 3.6 MB) **and** Storage bucket `vyaparos` (same 86 objects) | ✅ published |
| Static asset API | Edge Function **`site`** → `/functions/v1/site/{seller,customer}/**` (SPA fallback, immutable caching, CORS `*`, `verify_jwt=false`) | ✅ HTTP 200 |
| Publish endpoint | `POST /functions/v1/site/{portal}/?publish=1&offset=…&limit=…` + `x-publish-secret` header | ✅ guarded, mirrors DB → Storage |
| Secret | `VYAPAROS_PUBLISH_SECRET` (Edge Function secret) | ✅ set |
| Deploy API key | `vyaparos_hosting_deploy` (`sb_secret_…`, id `f7d1ad6a-…`) | ✅ created (secret value is shown once, by design) |
| RLS | `web_assets`: RLS on, `anon`/`authenticated` revoked, `service_role` granted; Storage bucket public read policy | ✅ |

### Verified endpoints

```bash
BASE=https://zwkabzsgwvdplsgaibua.supabase.co/functions/v1/site

curl -s -o /dev/null -w "%{http_code} %{content_type}\n" $BASE/seller/manifest.seller.webmanifest
# 200 application/manifest+json; charset=utf-8

curl -s -o /dev/null -w "%{http_code} %{content_type}\n" $BASE/seller/assets/index-*.js
# 200 text/javascript; charset=utf-8

curl -s -o /dev/null -w "%{http_code} %{content_type}\n" \
  https://zwkabzsgwvdplsgaibua.supabase.co/storage/v1/object/public/vyaparos/seller/index.html
# 200 text/plain   ← see §2
```

---

## 2. Known platform limit: HTML cannot be *rendered* from `*.supabase.co`

Supabase's edge gateway rewrites any HTML/XHTML response to `text/plain`, on purpose —
a shared Supabase domain must never serve a page a third party could use for phishing.
Proven with a throw-away probe function on **both** the Edge Function and the Storage
public URL:

| Requested `content-type` | Delivered `content-type` |
| --- | --- |
| `text/html; charset=utf-8` | `text/plain` |
| `application/xhtml+xml` | `text/plain` |
| `application/octet-stream` | `application/octet-stream` ✅ |
| `text/javascript`, `application/manifest+json`, `image/png` | delivered unchanged ✅ |

**Consequence:** Supabase is a perfect home for the database, the API-side assets
(JS/CSS/fonts/icons/manifests) and any Edge Function logic, but the **HTML entry
document must be served by a web host**. Supabase has no static-site product; this is
the same reason Vercel/Netlify exist. So the app is split, deliberately:

```
        ┌──────────── GitHub Pages / Netlify / Vercel ────────────┐
        │  index.html + app/seller/ + app/customer/  (2 MB each)  │
        └────────────────────────┬────────────────────────────────┘
                                 │  XHR → /api/v1  (same-origin or ?api=)
        ┌────────────────────────┴────────────────────────────────┐
        │  Fastify API (Docker) — one container serves API        │
        │  + /app/seller + /app/customer + hub landing page       │
        └────────────────────────┬────────────────────────────────┘
                                 │  Prisma / pgBouncer 6543
        ┌────────────────────────┴────────────────────────────────┐
        │  Supabase PostgreSQL (live data) + Edge Function `site` │
        │  + Storage bucket `vyaparos` (86 web assets)            │
        └─────────────────────────────────────────────────────────┘
```

---

## 3. Republishing the bundles to Supabase (after any web change)

```bash
# 1 — build both portals, relative base + hash routing
pnpm --filter @vyaparos/web build:static        # → apps/web/static-sites (host-ready)
pnpm --filter @vyaparos/web build:hosted        # → apps/web/dist-{seller,customer}

# 2 — push the build into Postgres (upsert + prune stale hashed files)
pnpm --filter @vyaparos/api exec tsx scripts/upload-web-assets.ts
#   customer: 43 files uploaded, N stale pruned
#   seller:   43 files uploaded, N stale pruned
#   TOTAL 86 objects → public.web_assets

# 3 — mirror Postgres rows into the public Storage bucket
BASE=https://zwkabzsgwvdplsgaibua.supabase.co/functions/v1/site
for portal in seller customer; do
  for offset in 0 20 40; do
    curl -s -X POST -H "x-publish-secret: $VYAPAROS_PUBLISH_SECRET" \
      "$BASE/$portal/?publish=1&offset=$offset&limit=20"
  done
done
```

The uploader reads `DATABASE_URL` from `apps/api/.env`, writes each file as `bytea`
with its MIME type, and deletes rows for the same portal that no longer exist in the
new build (Vite hashes change on every build).

---

## 4. Hosting the HTML entry point — three supported paths

All three consume the same artifact: **`apps/web/static-sites/`** (hub + both portals).

### a) GitHub Pages (zero cost, already wired in CI)

1. Push this repository to GitHub.
2. **Settings → Pages → Source: GitHub Actions.**
3. **Settings → Secrets and variables → Actions → Variables → New variable**
   `VITE_API_BASE_URL = https://<your-api-host>/api/v1`.
4. Push to `main` — `.github/workflows/deploy-pages.yml` builds and publishes:
   - `https://<owner>.github.io/<repo>/` → hub
   - `…/app/seller/` → Shopkeeper Website
   - `…/app/customer/` → Customer Website

### b) Netlify / Vercel (one import, no CLI)

`netlify.toml` and `vercel.json` are committed with the build command
(`pnpm --filter @vyaparos/web build:static`) and the publish directory; set
`VITE_API_BASE_URL` in the dashboard and import the repo.

### c) Single container (API + both websites on one origin — no CORS at all)

The Fastify API now serves the compiled sites itself

| Route | Content |
| --- | --- |
| `/` | branded hub linking both portals |
| `/app/seller/` | Shopkeeper Website (POS · ERP) |
| `/app/customer/` | Customer Website (marketplace) |
| `/api/v1/*`, `/health`, `/docs` | unchanged API |

```bash
pnpm --filter @vyaparos/web build:hosted   # dist-seller + dist-customer
pnpm --filter @vyaparos/api build && pnpm --filter @vyaparos/api start
# http://localhost:4000/app/seller/
```

Deploy that container with `infrastructure/docker/Dockerfile.api` to Render, Railway,
Fly.io, Koyeb, a VPS… one process, one URL, zero CORS configuration. Because the pages
are same-origin, `VITE_API_BASE_URL` can stay empty.

### Runtime API override (any host, no rebuild)

`resolveApiBase()` in `src/services/api.ts` resolves the API origin in this order:

1. `?api=<origin>/api/v1` query parameter (persisted to `localStorage["vyaparos.apiBase"]`)
2. `VITE_API_BASE_URL` baked at build time
3. same-origin `/api/v1`

So a page published on GitHub Pages can be pointed at a fresh API without rebuilding:

```
https://owner.github.io/vyap-os/app/seller/?api=https://vyapar-api.onrender.com/api/v1
```

---

## 5. API environment variables for cross-origin hosting

With the websites on a different origin than the API, the API must allow them:

```env
CORS_ORIGINS="https://owner.github.io,https://vyaparos.netlify.app,http://localhost:5173,http://localhost:5174"
```

`getAllowedCorsOrigins()` allows **all** origins when this is unset in development and
**none** when unset in production — set it explicitly wherever the API is deployed.
`TRUST_PROXY=true` is required behind Render/Railway/Fly/Cloudflare so rate limits and
secure cookies see the real client IP. Both keys already exist in `.env.example`.

---

## 6. PWA / installability (served by whichever host you pick)

* `manifest.seller.webmanifest` and `manifest.customer.webmanifest` are selected at
  runtime by `index.html` (port `5173` / `#/store*` → customer; otherwise seller).
* Icons: `icons/icon-192.png`, `icon-512.png`, `maskable-512.png`, `apple-touch-icon.png`.
* `sw.js` (`vyaparos-shell-v4`) pre-caches the shell, serves navigations network-first
  with a cached fallback, never touches `/api/*`.
* Seller manifest declares `display_override: ["window-controls-overlay","standalone"]`
  plus shortcuts to `#/pos`, `#/orders`, `#/khata`.
* Installable in Chrome/Edge (desktop + Android) and “Add to Home Screen” on iOS.

Installability requires HTTPS (or localhost) — GitHub Pages, Netlify, Vercel and any
container behind TLS all satisfy that.

---

## 7. Verification performed against the live stack

| Check | Result |
| --- | --- |
| Supabase Edge Function asset MIME + caching | 200 / correct MIME / `immutable` on `/assets/` |
| Storage bucket public read (JS, CSS, PNG, manifest) | 200 / correct MIME |
| Storage bucket HTML | 200 / `text/plain` (platform policy, documented above) |
| Single-host deployment (`:4000`): shell, hub, manifests, SW, sign-in, POS, Khata, storefront, 390 px overflow, console | **21/21 passed** |
| Cross-website integration (`:5173` ⇄ `:4000` ⇄ `:5174`, 30 scenarios) | **30/30 passed** |
| Screenshots | `audit-shots/20-hosted-seller-dashboard.png`, `20b-hosted-pos.png`, `20c-hosted-khata.png`, `21-hosted-customer-storefront.png`, `22-hosted-hub.png` |

Re-run the hosted audit at any time:

```bash
BASE=http://127.0.0.1:4000 node /tmp/pwenv/host-audit.mjs   # Playwright, headless Chromium
```
