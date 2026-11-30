# VyaparOS Nepal (व्यापार ओएस नेपाल)

**Complete Multi-Tenant, Offline-Capable Retail, Wholesale, POS, Digital Khata & Double-Entry Accounting Platform for Nepal**

VyaparOS Nepal is a full-stack business operating system tailored for Nepali merchants, cashiers, accountants, wholesale distributors, and young family helpers aged 10 to 50. Every financial calculation uses integer paisa (`BigInt` in DB, zero floating-point drift), every date supports dual **Bikram Sambat (BS)** and **Gregorian (AD)** rendering with Nepal Fiscal Year (`2083/84`) awareness, and every module persists to a real transactional backend.

---

## Key Capabilities
- **Customer-Side Online Storefront, OpenStreetMap Shop Locator & Self-Service Portal (`/store` & `/store/:slug`):** Interactive **OpenStreetMap (`Leaflet`)** shop locator across Nepal with GPS distance (`km`) sorting & delivery coverage zones — clicking any shop pin opens that exact shop & branch's live inventory to add items to cart with instant **Home Delivery** (with OpenStreetMap house-gate pin-drop & reverse geocoding) or **Store Pickup** (6-digit Pickup OTP pass), **NRB EMVCo `NepalQR`** or COD checkout, Nepal Mobile OTP Customer Login (`X-Customer-Token`), printable Tax Invoices, and **Digital Khata** online QR repayment.
- **Multi-Tenant, Multi-Branch & 9-Role RBAC:** Isolated tenant data, branch switching (`Bhadrapur`, `Kathmandu`, `Pokhara`), SaaS subscription quotas, and backend-enforced permissions across `SUPER_ADMIN`, `BUSINESS_OWNER`, `ADMIN`, `STORE_MANAGER`, `CASHIER`, `ACCOUNTANT`, `INVENTORY_MANAGER`, `SALES_MANAGER`, and `AUDITOR`.
- **Offline-First POS Counter (`/pos`):** Fast grid/search/barcode/camera/voice item entry, Retail/Wholesale toggle, 13% VAT (exclusive, inclusive, exempt), Hold/Resume Cart, Split Payments (Cash + QR + Credit), honest **Sandbox QR Verification** (Fonepay/eSewa/Khalti), Nepali/English Soundbox audio, A4 & 80mm Thermal receipts, and IndexedDB Offline Outbox sync with idempotency & conflict resolution.
- **Inventory, Godown & Bulk Sack Splitter (`/inventory`, `/wholesale`):** Multi-unit fractional quantities (`milli-units`), batch/expiry tracking, Weighted Average Cost (WAC) valuation, inter-branch stock transfers, and transactional **Bulk Sack Splitter** (`50 kg` sack → retail pouches with shrinkage & packaging cost).
- **Digital Khata, Suppliers & Procurement (`/khata`, `/purchases`, `/suppliers`, `/customers`):** Running customer/supplier ledgers, credit limit enforcement, WhatsApp Nepali reminders, Goods Receipt / Purchase Invoices, Loyalty points, and Invoice-Verified Store Reviews with a transparent **Store Trust Score**.
- **Nepal Double-Entry Accounting, Galla & Cheque Vault (`/accounting`, `/cash`, `/expenses`, `/cheques`):** Automated balanced Journal Entries (`debit === credit`), Reversal-only immutability, Trial Balance, P&L, Balance Sheet, 13% IRD VAT Register, Galla drawer shift reconciliation, Expense posting, and Cheque Vault with printable **Nepal Cheque Dishonor Legal Notice**.
- **Click & Collect Orders, License Radar & Super Admin (`/orders`, `/licenses`, `/reports`, `/admin`):** Pickup OTP handover workflow, PAN/VAT/Ward/DFTQC renewal radar, CSV/Excel/Print reporting, and Platform Super Admin governance.

---

## Quick Start
```bash
# Install dependencies
pnpm install

# Apply Prisma migrations & seed realistic Nepali demo data
pnpm --filter @vyaparos/api exec prisma migrate deploy
pnpm db:seed

# Run unit & full-stack API integration tests
pnpm test

# Start API (:4000) and Web (:5173)
pnpm --filter @vyaparos/api dev
pnpm --filter @vyaparos/web dev
```

## Two Websites, One Backend

| Portal | Dev | Built (single host) | Purpose |
| --- | --- | --- | --- |
| Shopkeeper Website | `:5174` | `/app/seller/` | POS, orders, Khata, wholesale, accounting |
| Customer Website | `:5173` | `/app/customer/` | Nearby shops, pickup/delivery, online bills |
| Shared API | `:4000` | `/api/v1` | Fastify + Prisma + live Supabase PostgreSQL |
| Platform hub / worker | `:4010` | — | SaaS quota + notification worker |

```bash
pnpm --filter @vyaparos/web build:hosted     # dist-seller + dist-customer
pnpm --filter @vyaparos/api start            # :4000 → hub, /app/seller, /app/customer, /app api
```

Both portals are installable PWAs (per-portal manifest, maskable icons, app shortcuts,
offline shell service worker, standalone / window-controls-overlay launch).

## Deployment

- **Single container (API + both websites on one origin):** `infrastructure/docker/Dockerfile.api`
  — no CORS, no separate web host.
- **Static hosting (GitHub Pages / Netlify / Vercel):** `pnpm --filter @vyaparos/web build:static`
  produces `apps/web/static-sites/` (hub + both portals, hash routing, relative base).
  CI workflow: [`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml).
- **Supabase (live database + asset CDN):** see [DEPLOY_SUPABASE.md](DEPLOY_SUPABASE.md) —
  schema/data, the `site` Edge Function, and the `vyaparos` Storage bucket are already live.

## Demo Credentials (Password: `Vyapar@2083`)
- **Business Owner:** `ram@himalayankirana.com.np` (`9842611223`)
- **POS Cashier:** `sita@himalayankirana.com.np` (`9814922334`)
- **Accountant:** `hari@himalayankirana.com.np` (`9841556677`)
- **Platform Super Admin:** `superadmin@vyaparos.com.np` (`9851000001`)
- **Customer Portal (`/store/koshi-himalayan-mart` — Sandbox Mobile OTP Sign-In):**
  - `9814099112` — **Anita Gurung** (`VIP`, Rs. 6,850 Khata balance, 195 Loyalty pts)
  - `9842677881` — **Bishal General Store** (`WHOLESALE`, PAN `604312980`, Rs. 42,500 Khata balance)
  - `9852633445` — **Pathibhara Hotel & Lodge** (`WHOLESALE`, PAN `607881234`, Rs. 18,400 Khata balance)
  - `9804955661` — **Dipesh Rajbanshi** (`RETAIL`, Rs. 0 Khata balance)

---

## Documentation Index
- [Audit & 10-Stage Roadmap](docs/AUDIT_AND_ROADMAP.md)
- [System Architecture](docs/ARCHITECTURE.md)
- [Setup & Local Development](docs/SETUP.md)
- [REST API Reference (`/api/v1` & `/docs`)](docs/API.md)
- [Database Schema & Migrations](docs/DATABASE.md)
- [Double-Entry Accounting Engine](docs/ACCOUNTING_ENGINE.md)
- [Offline Sync & Conflict Resolution](docs/OFFLINE_SYNC.md)
- [Docker & Production Deployment](docs/DEPLOYMENT.md)
- [Supabase Hosting & Deploy Runbook](DEPLOY_SUPABASE.md)
- [Get started: GitHub + Render + install on your phone](GET_STARTED_DEPLOY.md)
- [Install on your phone (PWA)](INSTALL_ON_MOBILE.md)
- [OS Shell & Desktop Layer](OS_SHELL.md)
- [End-User Guide (EN / नेपाली)](docs/USER_GUIDE.md)
