# VyaparOS Nepal — Stage 1 Repository Audit & Implementation Roadmap

**Audit Date:** 2026-11-29 AD (`2083-08-13 BS` — Mangsir 13, 2083)  
**Target Region:** Nepal (Asia/Kathmandu, `UTC+05:45`)  
**Target Demographic:** Nepali citizens aged 10–50 (young family shop helpers & students assisting at Kirana pasals through experienced wholesale distributors, accountants, and multi-branch enterprise owners)

---

## 1. Repository Audit

Inspection of `/home/user` prior to initialization showed a clean greenfield workspace:
- **Existing VyaparOS files:** None (`0` files present; no legacy features at risk of regression).
- **Runtime Environment:**
  - OS: Debian GNU/Linux 13 (`x86_64`), OpenSSL `3.5.9` (`libssl.so.3` available)
  - Node.js: `v20.20.2`
  - Package Manager: `pnpm@9.15.4` (via Corepack in `~/.local/bin`)
  - Memory Budget: `1.9 GiB` physical RAM (`~1.4 GiB` available; `0 B` swap) — requires memory-disciplined TypeScript builds, Prisma native engine with SQLite (`file:./vyaparos.db`) for zero-overhead local persistence, and full PostgreSQL + Redis + Docker production manifests in `infrastructure/` and `docker-compose.yml`.

---

## 2. Feature Coverage Matrix (Baseline vs Target)

| # | Module / Capability | Baseline | Target Status | Persistence & Engine |
|---|---|---|---|---|
| 1 | Monorepo (Turborepo + pnpm workspaces) | Missing | Complete | `apps/{web,api,worker}`, `packages/*` |
| 2 | Authentication, Sessions, Refresh Rotation & OTP | Missing | Complete | JWT + RefreshToken rotation + Sandbox OTP |
| 3 | Multi-Tenant Organizations, Branches & RBAC (9 Roles) | Missing | Complete | Scoped middleware + granular permissions |
| 4 | Business Dashboard & Analytics Drill-Downs | Missing | Complete | Real SQL/Prisma aggregations + Recharts |
| 5 | Point of Sale (POS) + Split Payments + Barcode + Voice | Missing | Complete | Transactional POS + Dexie offline fallback |
| 6 | Tax Invoices (A4 + 80mm Thermal + IRD Print Count) | Missing | Complete | Sequential numbering + Credit Note reversal |
| 7 | Nepal Double-Entry Accounting Engine | Missing | Complete | Exact `BigInt` paisa math, balanced journals |
| 8 | Digital Khata (Customer & Supplier Running Ledgers) | Missing | Complete | Linked to Accounting + WhatsApp statements |
| 9 | Inventory, Batches, Expiry, Transfers & Valuation | Missing | Complete | Traceable `StockMovement` + FIFO/WAC batches |
| 10 | Purchase Orders, GRN, Purchase Invoices & Suppliers | Missing | Complete | PO -> GRN -> Stock + Khata + Accounting |
| 11 | Wholesale B2B Catalog, Orders & Bulk Sack Splitter | Missing | Complete | Tiered pricing + atomic sack-split stock tx |
| 12 | Cheque Vault & Bounce Legal Notice Templates | Missing | Complete | Validated state transitions + `ChequeEvent` |
| 13 | Galla (Cash Drawer) Shift & Reconciliation | Missing | Complete | Expected vs actual cash discrepancy engine |
| 14 | Expense Management & Approvals | Missing | Complete | Integrated with Galla & JournalEntries |
| 15 | CRM, Loyalty Points, Store Reviews & Trust Score | Missing | Complete | Transparent Trust Score formula + moderation |
| 16 | Click-and-Collect Online Orders + Pickup OTP | Missing | Complete | `PENDING -> CONFIRMED -> PREPARING -> READY -> COLLECTED` |
| 17 | QR & Digital Payment Adapters (Fonepay/eSewa/Khalti) | Missing | Complete | Explicit Sandbox Adapter (never fake-auto-paid) |
| 18 | Nepal Taxation (13% VAT / PAN / Fiscal Year `2083/84`) | Missing | Complete | Tax-inclusive/exclusive + IRD CBMS sandbox |
| 19 | Bikram Sambat Calendar (`packages/bs-calendar`) & i18n | Missing | Complete | Tested AD<->BS 2070–2090 + EN/नेपाली + NPR lakh/crore |
| 20 | License & Document Renewal Radar | Missing | Complete | PAN/VAT/Ward/DDA expiry radar in AD & BS |
| 21 | Reporting Center (CSV / Excel / Printable PDF) | Missing | Complete | Sales, Stock, P&L, Balance Sheet, Trial Balance |
| 22 | Notification Engine & Preferences | Missing | Complete | Live operational alerts + channel prefs |
| 23 | Offline-First PWA + Dexie Outbox + Sync `/api/v1/sync` | Missing | Complete | Idempotency keys, conflict detection & resolution |
| 24 | Hardware Drivers (Thermal ESC/POS, Soundbox, Voice) | Missing | Complete | WebAudio Soundbox, Web Speech, Print/Serial adapters |
| 25 | SaaS Subscription Plans & Platform Super Admin Portal | Missing | Complete | Backend-enforced plan quotas + `/admin` portal |

---

## 3. Architecture Assessment

- **Strict Separation of Concerns:** Shared domain mathematics (`packages/accounting`), Bikram Sambat date conversions (`packages/bs-calendar`), Nepali/English translations (`packages/localization`), Zod contracts (`packages/validation`), and TypeScript models (`packages/types`) live in shared packages so frontend and backend never duplicate or drift on business rules.
- **Zero Floating-Point Financial Policy:** Every monetary column in the database is stored as exact integer **paisa** (`BigInt` in Prisma -> 64-bit integer; `1 NPR = 100 paisa`) and every weight/quantity uses integer grams/milli-units (`1000 = 1 unit/kg`) where fractional weights apply (such as Kirana loose grains and Bulk Sack Splitting).
- **Preview & Multi-Device Compatibility:** Frontend communicates exclusively via relative `/api/v1/*` paths proxied by Vite (`0.0.0.0:5173` -> `127.0.0.1:4000`) in development and Nginx in production, avoiding hardcoded `localhost` references on client browsers.

---

## 4. Database Assessment

- **Development / Sandbox Persistence:** Prisma ORM backed by SQLite (`/home/user/vyapar-os/apps/api/prisma/vyaparos.db`) with WAL mode enabled for fast concurrent reads, transactional integrity, and snapshot persistence inside `/home/user`.
- **Production Persistence:** Full PostgreSQL Prisma schema (`apps/api/prisma/schema.postgres.prisma`) + Docker Compose stack (`PostgreSQL 16`, `Redis 7`, `MinIO S3`, `Fastify API`, `Worker`, `Nginx`).
- **Multi-Tenant Isolation:** Every business-owned record carries `organizationId` (and `branchId` where branch-scoped) with composite indexes and mandatory middleware enforcement.

---

## 5. Missing Functionality Report

Because `/home/user` started empty, all 10 stages must be built cleanly from the ground up with realistic Nepali seed data (Kirana/Supermarket products like *Jira Masino Rice 25kg*, *Wai Wai Noodles Carton*, *DDC Dairy Ghee*, *Dhara Mustard Oil*, *Ncell/NTC Recharge*, Nepali suppliers, customers, branches in Kathmandu, Pokhara, and Bhadrapur/Jhapa, balanced opening journal entries, active cash drawer session, cheques, licenses, and click-and-collect orders).

---

## 6. Prioritized 10-Stage Implementation Roadmap

1. **Stage 1 — Planning & Audit:** Complete audit, architecture & schema design. *(Completed)*
2. **Stage 2 — Infrastructure & Monorepo:** Configure `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`, `.env.example`, Docker & Nginx configs.
3. **Stage 3 — Core Shared Packages:** Build and unit-test `bs-calendar`, `shared` (NPR lakh/crore + paisa parser), `accounting` (double-entry validator, VAT calculator, sack splitter), `types`, `validation`, and `localization` (English + नेपाली).
4. **Stage 4 — Database & Seed Engine:** Implement comprehensive Prisma schema (40+ normalized models), run migrations, and build rich Nepali business seed script.
5. **Stage 5 — Backend API (`apps/api`) & Worker (`apps/worker`):** Implement Fastify server with JWT + Refresh Token rotation, RBAC guard, OpenAPI documentation, and all `/api/v1/*` route modules with atomic Prisma `$transaction` blocks.
6. **Stage 6 & 7 — Frontend Design System & Core Flows (`apps/web`):** Build accessible, responsive UI for ages 10–50, Auth + Quick Demo Login, Dashboard, POS with Barcode/Voice/Soundbox/Split-Pay/Receipts, Inventory, Purchases, Digital Khata, and Accounting.
7. **Stage 8 — Advanced Modules & Offline Sync:** Wholesale & Sack Splitter, Cheque Vault + Legal Notice, Galla Cash Drawer, Expenses, Click-and-Collect OTP Orders, License Radar, Reports + Exports, Super Admin Portal, and Dexie IndexedDB Outbox Sync.
8. **Stage 9 & 10 — Automated Testing, Verification & Documentation:** Run Vitest unit & integration tests, Playwright/headless E2E verification, verify live preview server, and finalize all documentation in `docs/`.
