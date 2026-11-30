# VyaparOS Nepal (व्यापार ओएस नेपाल) — Complete All-in-One Master Project Documentation (`read.md`)

> **Full-Stack, Multi-Tenant, Offline-Capable Retail, Wholesale, POS, Digital Khata, OpenStreetMap Customer Storefront & Double-Entry Accounting Operating System for Nepal**
>
> Engineered for Nepali business owners, counter cashiers, chartered accountants, godown managers, wholesale buyers, everyday shoppers, and young family helpers aged **10 to 50**.

---

## Table of Contents

1. [Executive Summary & Core Guarantees](#1-executive-summary--core-guarantees)
2. [Complete Monorepo Directory & File Structure](#2-complete-monorepo-directory--file-structure)
3. [Technology Stack & Package Responsibilities](#3-technology-stack--package-responsibilities)
4. [System Architecture & Request Lifecycle](#4-system-architecture--request-lifecycle)
5. [Database Schema Architecture (All 69 Prisma Models)](#5-database-schema-architecture-all-69-prisma-models)
6. [Financial Precision, 13% Nepal VAT & Double-Entry Accounting Engine](#6-financial-precision-13-nepal-vat--double-entry-accounting-engine)
7. [Nepal-Specific Engineering Subsystems](#7-nepal-specific-engineering-subsystems)
   - [7.1 Bikram Sambat (BS) Calendar & Fiscal Year Engine](#71-bikram-sambat-bs-calendar--fiscal-year-engine)
   - [7.2 NRB EMVCo `NepalQR` (`CRC-16`) & Honest Sandbox Payment Gateways](#72-nrb-emvco-nepalqr-crc-16--honest-sandbox-payment-gateways)
   - [7.3 Nepal VAT Rule 17 Invoices, Reprint Tracking & Amount-in-Words (`अक्षरेपी`)](#73-nepal-vat-rule-17-invoices-reprint-tracking--amount-in-words-अक्षरेपी)
   - [7.4 Bilingual English / नेपाली Localization, Voice Search & Payment Soundbox](#74-bilingual-english--नेपाली-localization-voice-search--payment-soundbox)
   - [7.5 Bulk Sack Splitter (`50 kg` Sack → Retail Pouches)](#75-bulk-sack-splitter-50-kg-sack--retail-pouches)
   - [7.6 Cheque Vault & Nepal Cheque Dishonor Legal Notice](#76-cheque-vault--nepal-cheque-dishonor-legal-notice)
   - [7.7 Compliance License Renewal Radar & 4-Factor Store Trust Score](#77-compliance-license-renewal-radar--4-factor-store-trust-score)
8. [Customer-Side Online Storefront, OpenStreetMap Locator & Self-Service Portal](#8-customer-side-online-storefront-openstreetmap-locator--self-service-portal)
9. [Merchant Operations, Frontend Routes & Page Modules](#9-merchant-operations-frontend-routes--page-modules)
10. [Security, Multi-Tenancy, 9-Role RBAC Matrix & SaaS Subscription Quotas](#10-security-multi-tenancy-9-role-rbac-matrix--saas-subscription-quotas)
11. [Offline-First PWA, IndexedDB Outbox & Conflict Resolution Engine](#11-offline-first-pwa-indexeddb-outbox--conflict-resolution-engine)
12. [Complete REST API Reference (`/api/v1`)](#12-complete-rest-api-reference-apiv1)
13. [Seeded Demo Ecosystem, OpenStreetMap Pins & Login Credentials](#13-seeded-demo-ecosystem-openstreetmap-pins--login-credentials)
14. [Local Setup, Automated Testing, Docker Production Deployment & Backups](#14-local-setup-automated-testing-docker-production-deployment--backups)
15. [End-to-End User Walkthroughs (Customer, Cashier, Owner, Accountant & Super Admin)](#15-end-to-end-user-walkthroughs-customer-cashier-owner-accountant--super-admin)

---

## 1. Executive Summary & Core Guarantees

**VyaparOS Nepal** unifies three complete experiences inside a single transactional platform:
1. **Customer-Side Marketplace, OpenStreetMap Store Locator & Self-Service Portal (`/store` & `/store/:slug`):** Customers discover verified local shops on an interactive **OpenStreetMap (`Leaflet`)**, see real-time GPS distance (`km`) and delivery coverage zones, click any shop pin on the map to immediately open that shop and branch's live inventory, add items to a zero-float basket, choose **Home Delivery** (with OpenStreetMap house-gate pin-drop & reverse geocoding) or **Store Pickup** (with a **6-digit Pickup OTP** handover pass), pay via **COD / Pay-at-Counter** or scannable **Dynamic `NepalQR`**, track live orders & routes, print **A4 / 80mm Tax Invoices**, inspect their **Digital Khata (Udharo)** running ledger, and settle Khata dues online via QR.
2. **Merchant Retail, Wholesale, POS, Inventory, Khata & Accounting OS (`/dashboard`, `/pos`, `/inventory`, `/khata`, `/accounting`, `/orders`, etc.):** Multi-branch counter POS (offline-capable via IndexedDB), Galla cash drawer shift reconciliation, Digital Khata receivables/payables with credit limits, Supplier Procurement (GRN + batch/expiry + Weighted Average Cost), Bulk Sack Splitter, B2B Wholesale orders, Cheque Vault, License Renewal Radar, and automated Double-Entry Accounting.
3. **Platform Super Admin Governance Portal (`/admin`):** Multi-tenant oversight across all registered Nepali organizations, SaaS plan upgrades (`FREE` → `ENTERPRISE`), and tenant suspension/reactivation controls.

### Non-Negotiable Engineering Invariants
- **Zero Floating-Point Drift:** Every monetary value in the database (`BigInt`) and domain engine is stored and computed in **integer paisa** (`NPR 1.00 = 100 paisa`). Fractional Kirana/grain quantities are stored in **integer milli-units** (`1.000 kg = 1000`, `250g = 250`).
- **Balanced, Immutable Double-Entry Books:** Every financial event posts a strictly balanced `JournalEntry` (`SUM(debitPaisa) === SUM(creditPaisa) > 0`) inside an atomic database transaction (`prisma.$transaction`). Posted entries can never be silently edited or deleted — corrections require an audited contra-entry (`REVERSAL`).
- **Honest External Payment & Tax Gateways:** Dynamic `NepalQR` (`NEPALPAY`, `Fonepay`, `eSewa`, `Khalti`) and IRD CBMS billing adapters explicitly operate in labeled **Sandbox Verification Mode** when live merchant credentials are absent. Merely rendering a QR code never marks an order or invoice as paid; explicit callback verification is enforced on the backend.
- **Strict Backend Multi-Tenancy & RBAC:** Every merchant API endpoint validates JWT signatures, active `Membership` in `X-Organization-Id`, branch scope (`X-Branch-Id`), SaaS plan quotas, and granular role permissions (`38` permissions across `9` roles). Customer portal tokens (`X-Customer-Token`) use an isolated `CUSTOMER_PORTAL` JWT scope bound to a single `organizationId` and `customerId`.
- **Authoritative UTC Timestamps + Deterministic Bikram Sambat (`BS`):** All database dates are stored as ISO-8601 UTC `DateTime` values while `@vyaparos/bs-calendar` converts dates deterministically between Gregorian (`AD`) and **Bikram Sambat (`BS`)**, complete with Nepal Fiscal Year (`Shrawan 1` – `Ashadh end`, e.g., `2083/84`) boundaries.

---

## 2. Complete Monorepo Directory & File Structure

```text
vyapar-os/
├── package.json                                    # Root scripts (dev, build, test, typecheck, db:seed)
├── pnpm-workspace.yaml                             # pnpm workspace definition (apps/*, packages/*)
├── turbo.json                                      # Turborepo task pipeline configuration
├── vitest.config.ts                                # Unified Vitest runner with @vyaparos/* TS source aliases
├── .env.example                                    # Environment variable template (API, Web, DB, Gateways)
├── docker-compose.yml                              # 6-service production topology (Postgres, Redis, API, Worker, Web, Nginx)
├── README.md                                       # Quick-start executive summary
├── read.md                                         # Complete all-in-one master documentation (this file)
│
├── .github/
│   └── workflows/
│       └── ci.yml                                  # GitHub Actions CI: typecheck, migrate, seed, Vitest & Vite build
│
├── apps/
│   ├── api/                                        # Fastify + Prisma + Zod + OpenAPI Backend (:4000)
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   ├── prisma/
│   │   │   ├── schema.prisma                       # 69-model Supabase PostgreSQL 17 Prisma schema
│   │   │   ├── seed.ts                             # Production Super-Admin bootstrap + gated Nepali demo seed
│   │   │   └── migrations/
│   │   │       ├── 20261129000000_init_vyaparos_postgresql/migration.sql
│   │   │       └── 20261129000100_lockdown_supabase_rls_and_grants/migration.sql
│   │   └── src/
│   │       ├── server.ts                           # Fastify HTTP bootstrap + graceful SIGTERM shutdown
│   │       ├── app.ts                              # Helmet, CORS, Rate-Limit, JWT, Swagger (/docs) & Routes
│   │       ├── config/
│   │       │   └── env.ts                          # Boot-time secret & production config validator
│   │       ├── database/
│   │       │   ├── prisma.ts                       # Pooled PostgreSQL singleton + BigInt JSON serialization
│   │       │   └── provisionOrganization.ts        # Default Nepal Chart of Accounts, Units, Categories & FY setup
│   │       ├── integrations/
│   │       │   ├── mailer.ts                       # Gmail App Password / SMTP bilingual Email OTP sender
│   │       │   └── nepalGateways.ts                # EMVCo NepalQR generator & IRD CBMS compliance adapter
│   │       ├── middleware/
│   │       │   └── auth.ts                         # JWT verification, Org/Branch isolation & RBAC preHandlers
│   │       ├── modules/
│   │       │   ├── auth.routes.ts                  # Register, Login, OTP, Refresh rotation, Password & Sessions
│   │       │   ├── organizations.routes.ts         # Org profile, Branches (+ OSM GPS & delivery radius), RBAC & Plans
│   │       │   ├── dashboard.routes.ts             # KPIs, Sales vs Expense charts, Cashflow & Operational Alerts
│   │       │   ├── catalog.routes.ts               # Categories, Brands, Units, Products, Stock Adjust & Transfers
│   │       │   ├── pos_sales.routes.ts             # Dynamic QR verify, Atomic POS Checkout, Invoices & Credit Notes
│   │       │   ├── parties_purchases.routes.ts     # Customers, Suppliers, Digital Khata, GRN Purchases & Reviews
│   │       │   ├── finance_ops.routes.ts           # Chart of Accounts, Journals, Reversals, Statements, Galla, Cheques
│   │       │   ├── advanced_ops.routes.ts          # Wholesale, Bulk Sack Splitter, Pickup OTP, Licenses, Sync, Admin
│   │       │   └── storefront.routes.ts            # Public OpenStreetMap Storefront, Customer OTP Auth & Self-Service
│   │       ├── utils/
│   │       │   ├── audit.ts                        # Immutable AuditLog writer
│   │       │   └── errors.ts                       # Structured AppError class & HTTP codes
│   │       └── __tests__/
│   │           └── api.integration.test.ts         # End-to-end full-stack API, Accounting, POS & Storefront tests
│   │
│   ├── web/                                        # React 18 + Vite + Tailwind + Leaflet + Dexie PWA (:5173)
│   │   ├── index.html
│   │   ├── package.json
│   │   ├── vite.config.ts                          # Host allowlist, @vyaparos/* aliases, /api & /docs proxy -> :4000
│   │   ├── tailwind.config.js
│   │   ├── public/
│   │   │   ├── icon.svg
│   │   │   ├── manifest.webmanifest                # Installable PWA manifest
│   │   │   └── sw.js                               # Offline shell caching Service Worker
│   │   └── src/
│   │       ├── main.tsx                            # React root, QueryClient & Service Worker registration
│   │       ├── App.tsx                             # Public Customer routes (/store/*) + Protected Merchant/Admin routes
│   │       ├── stores/
│   │       │   └── appStore.ts                     # Zustand store (Auth, Active Org/Branch, BS/AD, EN/NE, Offline flag)
│   │       ├── services/
│   │       │   └── api.ts                          # Fetch wrapper with JWT auto-refresh & tenant headers
│   │       ├── offline/
│   │       │   └── db.ts                           # Dexie IndexedDB tables (products, customers, heldCarts, outbox)
│   │       ├── lib/
│   │       │   ├── exportUtils.ts                  # BS/AD date, NPR money, CSV & Excel XML exporters
│   │       │   └── hardware.ts                     # WebAudio/Speech Soundbox chime & EN/नेपाली Voice Search
│   │       ├── layouts/
│   │       │   ├── BusinessLayout.tsx              # Merchant sidebar, Org/Branch switcher, BS/AD, EN/NE & Offline toggle
│   │       │   ├── PosLayout.tsx                   # High-speed distraction-free POS counter frame
│   │       │   └── SuperAdminLayout.tsx            # Platform governance layout
│   │       ├── components/
│   │       │   ├── CommonUI.tsx                    # KpiCard, StatusBadge, Modal, EmptyState, LoadingState, ToastViewport
│   │       │   ├── NepalQrCode.tsx                 # Scannable 2D SVG QR renderer (@zxing/browser) for EMVCo NepalQR
│   │       │   ├── OpenStreetMapShops.tsx          # 4 Leaflet OpenStreetMap components (Locator, Checkout, Branch, Route)
│   │       │   ├── InvoicePrintModal.tsx           # A4 Tax Invoice & 80mm Thermal Receipt + Rule 17 Amount-in-Words
│   │       │   └── BarcodeScannerModal.tsx         # Camera (@zxing/browser) & USB HID barcode scanner modal
│   │       └── pages/
│   │           ├── CustomerStorefrontPage.tsx      # /store (OSM Directory) & /store/:slug (Shop, Cart, Orders, Khata, B2B)
│   │           ├── AuthPage.tsx                    # Merchant Login, New Pasal Registration, OTP & 1-Click Demo Cards
│   │           ├── DashboardPage.tsx               # Business KPIs, Recharts trends, Low-Stock/Expiry/Cheque radar
│   │           ├── PosPage.tsx                     # Offline-capable POS counter, Split Payment, Dynamic NepalQR, Soundbox
│   │           ├── SalesPage.tsx                   # Invoices list, Reprint tracking & Sales Returns (Credit Notes)
│   │           ├── InventoryPage.tsx               # Products, Batches/Expiry, Stock Adjustments & Branch Transfers
│   │           ├── PurchasesAndSuppliersPage.tsx   # Supplier directory & GRN Purchase Invoices (WAC + Input VAT)
│   │           ├── KhataAndCustomersPage.tsx       # Digital Khata ledgers, WhatsApp Nepali reminders, CRM & Reviews
│   │           ├── AccountingPage.tsx              # Chart of Accounts, Journal Vouchers, Reversals, TB, P&L, BS, VAT
│   │           ├── CashExpensesChequesPage.tsx     # Galla Cash Sessions, Expenses & Cheque Vault (+ Dishonor Notice)
│   │           ├── WholesaleOrdersLicensesPage.tsx # Bulk Sack Splitter, B2B Orders, Pickup OTP + OSM Route & Licenses
│   │           └── ReportsNotificationsSettingsAdminPage.tsx # Reports, Sync Center, Settings (+ OSM Branch Pin) & Admin
│   │
│   └── worker/                                     # Scheduled Operational Background Daemon
│       ├── package.json
│       └── src/
│           └── index.ts                            # Periodic sweeps for expiring batches, low stock, cheques & licenses
│
├── packages/                                       # Shared Strict TypeScript Domain Packages
│   ├── config/                                     # Base strict tsconfig
│   ├── bs-calendar/                                # Bikram Sambat <-> Gregorian converter (1975–2100 BS) & FY helper
│   ├── shared/                                     # Paisa/NPR formatters, Rule 17 words, EMVCo CRC-16 QR, Haversine km
│   ├── types/                                      # 9-Role RBAC permissions, SaaS plan quotas & order/cheque state machines
│   ├── accounting/                                 # Double-entry validator, 13% VAT calculator, WAC, Sack Split & Trust Score
│   │   └── src/__tests__/core.test.ts              # 11 unit tests covering BS calendar, VAT, accounting, QR & distance
│   ├── validation/                                 # Shared Zod schemas (Nepal phone, 9-digit PAN, POS, Journals)
│   ├── localization/                               # Bilingual EN / नेपाली UI translation dictionary
│   ├── ui/                                         # Shared badge/theme primitives
│   └── api-client/                                 # Isomorphic API helper types
│
├── infrastructure/
│   ├── docker/
│   │   ├── Dockerfile.api
│   │   ├── Dockerfile.web
│   │   └── Dockerfile.worker
│   ├── nginx/
│   │   └── nginx.conf                              # Production SPA + /api/v1 & /docs reverse proxy
│   ├── monitoring/
│   │   └── prometheus.yml                          # Prometheus scrape config
│   └── scripts/
│       ├── backup.sh                               # Automated Supabase PostgreSQL compressed backup script
│       ├── restore.sh                              # Guarded disaster-recovery PostgreSQL restore script
│       └── db-backup-verify.mjs                    # Isolated-schema restore & Trial-Balance verifier
│
└── docs/                                           # Modular topic guides
    ├── AUDIT_AND_ROADMAP.md
    ├── ARCHITECTURE.md
    ├── SETUP.md
    ├── API.md
    ├── DATABASE.md
    ├── ACCOUNTING_ENGINE.md
    ├── OFFLINE_SYNC.md
    ├── DEPLOYMENT.md
    └── USER_GUIDE.md
```

---

## 3. Technology Stack & Package Responsibilities

| Layer | Technologies Used | Purpose in VyaparOS Nepal |
| :--- | :--- | :--- |
| **Monorepo & Build** | `pnpm@9.15.4`, `Turborepo`, `TypeScript 5.6` | Workspace dependency linking and strict end-to-end static typing |
| **Frontend App (`@vyaparos/web`)** | `React 18`, `Vite 5`, `React Router 6`, `Tailwind CSS 3`, `Zustand 5`, `TanStack Query 5`, `React Hook Form`, `Zod` | Fast, accessible, responsive SPA & PWA designed for ages 10–50 |
| **Maps & Geolocation** | `Leaflet 1.9`, `@types/leaflet`, OpenStreetMap tiles, Nominatim Reverse Geocoding, Browser Geolocation + Haversine math | Shop discovery pins, delivery zone circles, house-gate pin-drop, branch pin editor & order route polylines |
| **Barcodes, QR & Hardware** | `@zxing/browser`, `@zxing/library`, Web Speech API, Web Audio API | Camera/USB barcode scanning, scannable 2D SVG `NepalQR` generation, EN/नेपाली voice search & payment Soundbox |
| **Offline Persistence** | `Dexie.js 4` (IndexedDB), Custom Service Worker (`sw.js`) | Offline catalog/customer cache, parked carts & idempotent POS outbox queue |
| **Charts & Exports** | `Recharts 2`, Custom CSV & Excel XML (`SpreadsheetML`) generators, Print CSS (`@media print`) | Interactive revenue/expense charts, A4 & 80mm thermal receipts, and accounting exports |
| **Backend API (`@vyaparos/api`)** | `Node.js 20+`, `Fastify 4`, `@fastify/helmet`, `@fastify/jwt`, `nodemailer`, `bcryptjs`, `Zod` | Hardened REST API (`/api/v1`), HMAC-SHA256 Email OTP & OpenAPI docs (`/docs`) |
| **ORM & Database** | `Prisma 5.22` + `Supabase PostgreSQL 17` (`:6543` transaction pooler + `:5432` direct/session) | Multi-tenant relational queries, atomic conditional SQL stock checks & RLS lockdown |
| **Testing** | `Vitest 2`, Fastify `app.inject()` | Unit tests for math/calendar/accounting/QR + full-stack HTTP & DB integration tests |
| **DevOps & Infra** | `Docker`, `Docker Compose`, `Nginx`, `Redis 7`, `Prometheus`, `GitHub Actions` | Containerized deployment, reverse proxying, worker coordination, backups & CI |

### Shared Workspace Packages (`packages/*`)
1. **`@vyaparos/bs-calendar`:** Verified Bikram Sambat (`1975 BS` – `2100 BS`) lookup table, `adToBs`, `bsToAd`, `formatBsDate`, `parseBsString`, `toNepaliDigits`, and `getNepalFiscalYear` (`Shrawan` to `Ashadh`).
2. **`@vyaparos/shared`:** Integer paisa converters (`rupeesToPaisa`, `paisaToDecimalString`), South Asian `Lakh`/`Crore` formatter (`formatNPR`), milli-unit quantity helpers (`toQtyMilli`, `formatQtyMilli`), **Nepal VAT Rule 17 Amount-in-Words** (`formatNprInWords` in English & Nepali `अक्षरेपी`), **NRB EMVCo `NepalQR` TLV + `CRC-16` builder** (`buildEmvCoNepalQrString`, `computeEmvCrc16`), and **WGS84 Haversine distance** (`calculateHaversineDistanceKm`).
3. **`@vyaparos/types`:** Canonical `USER_ROLES` (`9` roles), `PERMISSIONS` (`38` permissions), `ROLE_PERMISSIONS`, `DEFAULT_SAAS_PLANS` (`5` tiers), `VALID_CHEQUE_TRANSITIONS`, and `VALID_PICKUP_ORDER_TRANSITIONS`.
4. **`@vyaparos/accounting`:** Pure zero-float `calculateInvoiceTotals` (supporting `VAT_EXEMPT`, `VAT_13_EXCLUSIVE`, `VAT_13_INCLUSIVE` & invoice-level discount allocation), `validateBalancedJournal`, `computeFinancialStatements` (Trial Balance, P&L, Balance Sheet), `calculateWeightedAverageCost`, `calculateExpectedCashClosing`, `calculateSackSplit`, and `calculateBusinessTrustScore`.
5. **`@vyaparos/validation`:** Shared Zod schemas validating 10-digit Nepal mobile numbers (`96/97/98XXXXXXXX`), 9-digit IRD PAN numbers, POS checkouts, journal entries, and sack splits.
6. **`@vyaparos/localization`:** Bilingual English (`en`) and Nepali (`ne`) UI dictionary and translation helper.
7. **`@vyaparos/ui`, `@vyaparos/api-client`, `@vyaparos/config`:** Shared design tokens, HTTP envelope types, and strict compiler settings.

---

## 4. System Architecture & Request Lifecycle

```text
┌──────────────────────────────────────────────────────────────────────────────────────┐
│                        BROWSER / INSTALLABLE PWA (apps/web :5173)                    │
│                                                                                      │
│  ┌────────────────────────────────────┐    ┌──────────────────────────────────────┐  │
│  │ Customer Public & Portal UI        │    │ Merchant & Super Admin UI            │  │
│  │ • /store (OpenStreetMap Locator)   │    │ • /pos, /dashboard, /inventory       │  │
│  │ • /store/:slug (Shop, Cart, OTP,   │    │ • /khata, /accounting, /cash, /orders│  │
│  │   Delivery Pin-Drop, Khata, Bills) │    │ • Dexie IndexedDB Offline Outbox     │  │
│  │ • Header: X-Customer-Token         │    │ • Headers: Authorization Bearer,     │  │
│  │                                    │    │   X-Organization-Id, X-Branch-Id     │  │
│  └─────────────────┬──────────────────┘    └───────────────────┬──────────────────┘  │
└────────────────────┼───────────────────────────────────────────┼─────────────────────┘
                     │ Relative HTTP (/api/v1/*) via Vite/Nginx  │
                     ▼                                           ▼
┌──────────────────────────────────────────────────────────────────────────────────────┐
│                       FASTIFY REST API SERVER (apps/api :4000)                       │
│                                                                                      │
│  1. CORS & BigInt Serializer  ──►  2. Auth / Tenant / Customer-Scope Middleware      │
│  3. RBAC Permission Guard     ──►  4. Zod Input Validation & Idempotency Check       │
│  5. Domain Engines (@vyaparos/accounting, @vyaparos/bs-calendar, nepalGateways)      │
│  6. Atomic Prisma ACID Transaction (Stock + Khata + Galla + Balanced Journal + Audit)│
└────────────────────────────────────────────┬─────────────────────────────────────────┘
                                             │
                                             ▼
┌──────────────────────────────────────────────────────────────────────────────────────┐
│       SUPABASE POSTGRESQL 17 DATABASE (:6543 Transaction Pooler / :5432 Direct)      │
│          69 Normalized Models • Strict Foreign Keys • PostgREST RLS Lockdown         │
└────────────────────────────────────────────▲─────────────────────────────────────────┘
                                             │
┌────────────────────────────────────────────┴─────────────────────────────────────────┐
│                     BACKGROUND WORKER (apps/worker)                                  │
│  Periodic sweeps: Expired OTP/Token Cleanup, Expiring Licenses & Operational Alerts  │
└──────────────────────────────────────────────────────────────────────────────────────┘
```

---

## 5. Database Schema Architecture (All 69 Prisma Models)

`apps/api/prisma/schema.prisma` targets **PostgreSQL 17** (`DATABASE_URL` + `DIRECT_URL` with `relationJoins`) and defines **69 relational models**, grouped into 10 cohesive domains:

### Domain 1: Identity, Sessions & Custom RBAC (6 Models)
- `User` — Global user identity (`email`, `phone`, `passwordHash`, `fullName`, `locale`, `isPlatformSuperAdmin`, `isPhoneVerified`).
- `Session` — Active device login tracking (`deviceName`, `ipAddress`, `userAgent`, `expiresAt`).
- `RefreshToken` — Hashed rotating refresh tokens (`tokenHash`, `revokedAt`, `replacedByToken`).
- `Role`, `Permission`, `RolePermission` — System and organization-customizable RBAC definitions.

### Domain 2: Multi-Tenant Organizations, OpenStreetMap Branches & SaaS Plans (7 Models)
- `Organization` — Tenant root (`name`, `nameNe`, `slug`, `businessType`, `panNumber`, `vatNumber`, `vatRegistered`, `irdCbmsEnabled`, `fiscalYearCode`, `isSuspended`).
- `Branch` — Storefront/Godown location (`code`, `name`, `nameNe`, `city`, `address`, `phone`, **`latitude`**, **`longitude`**, **`deliveryRadiusKm`**, **`deliveryAvailable`**, **`pickupAvailable`**, `isMain`, `isActive`).
- `Warehouse` — Physical storage location linked to a `Branch`.
- `BusinessSetting` — Sequential invoice/purchase prefixes (`INV-2083`, `PUR-2083`), Soundbox toggle, negative-stock policy, and receipt footer message.
- `Membership` — Links `User` ↔ `Organization` (and optional `Branch`) with `role` (`UserRole`).
- `Subscription` — Active SaaS tier (`FREE`, `STARTER`, `GROWTH`, `PROFESSIONAL`, `ENTERPRISE`) and dynamic quotas (`maxUsers`, `maxBranches`, `maxProducts`, `maxMonthlyInvoices`).
- `Integration` — Per-tenant external gateway configuration (`FONEPAY`, `ESEWA`, `KHALTI`, `IRD_CBMS`, `mode: "SANDBOX" | "LIVE"`).

### Domain 3: Product Catalog, Units, Variants & Barcodes (7 Models)
- `Category`, `Brand`, `Unit` (`kg`, `g`, `L`, `pkt`, `pcs`, `sack`, `box`, `doz`).
- `Product` — Master SKU (`name`, `nameNe`, `sku`, `barcode`, `purchasePricePaisa`, `sellingPricePaisa`, `wholesalePricePaisa`, `wholesaleMinQtyMilli`, `weightGrams`, `taxMode`, `minStockMilli`, `isFavorite`).
- `ProductVariant`, `Barcode`, `ProductPrice` — Multi-barcode and tier-specific pricing support.

### Domain 4: Multi-Branch Inventory, Batches & Reservations (6 Models)
- `Stock` — Per-`(branchId, productId)` real-time `qtyMilli`, `reservedQtyMilli`, and `avgCostPaisa` (Weighted Average Cost).
- `StockBatch` — Batch/lot number, `expiryDate`, `costPricePaisa`, and remaining `qtyMilli` (critical for pharmacies & food).
- `StockMovement` — Immutable stock card ledger (`OPENING_STOCK`, `PURCHASE_IN`, `SALE_OUT`, `RETURN_IN`, `ADJUSTMENT`, `TRANSFER_OUT`, `TRANSFER_IN`, `SACK_SPLIT_OUT`, `SACK_SPLIT_IN`).
- `StockAdjustment` — Audited damage/shrinkage/count corrections.
- `StockTransfer` — Inter-branch stock dispatch and receipt.
- `StockReservation` — Holds `reservedQtyMilli` for pending online Customer Storefront orders until `COLLECTED` or `CANCELLED`.

### Domain 5: Customers, Suppliers & Unified Digital Khata (5 Models)
- `Customer` — Retail/VIP/Wholesale buyer (`name`, `nameNe`, `phone`, `panNumber`, `customerGroup`, `loyaltyPoints`, `creditLimitPaisa`, `currentBalancePaisa`).
- `Supplier` — Vendor/distributor (`name`, `panNumber`, `phone`, `currentBalancePaisa`).
- `Party` — Unified financial counterparty wrapper (`CUSTOMER` or `SUPPLIER`) for Khata & Journal lines.
- `LedgerEntry` — Running Digital Khata statement line (`INVOICE_CREDIT`, `PURCHASE_CREDIT`, `PAYMENT_RECEIVED`, `PAYMENT_MADE`, `SALES_RETURN`, `debitPaisa`, `creditPaisa`, `runningBalancePaisa`).
- `CreditLimit` — Enforced ceiling preventing Udharo over-extension during POS checkout.

### Domain 6: POS Billing, Tax Invoices, Payments & Credit Notes (7 Models)
- `Invoice` — Sequential FY Tax Invoice (`invoiceNumber`, `fiscalYearCode`, `bsDateString`, `exemptSubtotalPaisa`, `taxableSubtotalPaisa`, `discountTotalPaisa`, `vatTotalPaisa`, `grandTotalPaisa`, `paidTotalPaisa`, `dueTotalPaisa`, `printCount`, `irdSyncStatus`, `idempotencyKey`).
- `InvoiceItem` — Line-level qty (`qtyMilli`), unit price, discount, taxable base, 13% VAT, line total, and COGS snapshot.
- `InvoiceTax` — Tax breakdown summary per invoice.
- `Payment` & `PaymentAllocation` — Supports single or multi-tender split payments (`CASH`, `QR_FONEPAY`, `WALLET_ESEWA`, `WALLET_KHALTI`, `BANK_TRANSFER`, `CHEQUE`, `CREDIT`) with external verification reference.
- `SalesReturn` & `SalesReturnItem` — Audited Credit Notes restoring inventory, reversing VAT/revenue, and adjusting Khata/Cash.

### Domain 7: Procurement, Goods Receipt & Purchase Returns (6 Models)
- `PurchaseOrder`, `PurchaseOrderItem`, `GoodsReceipt`, `PurchaseInvoice`, `PurchaseItem`, `PurchaseReturn`.

### Domain 8: Nepal Double-Entry Accounting Engine (6 Models)
- `FiscalYear` (`2083/84`), `FinancialPeriod` (12 BS months: `Shrawan` – `Ashadh`).
- `Account` — Chart of Accounts node (`code`, `name`, `nameNe`, `type`, `subType`, `isSystem`).
- `Ledger` —Cached/grouped account ledger reference.
- `JournalEntry` — Balanced header (`entryNumber`, `entryDate`, `bsDateString`, `sourceType`, `sourceId`, `status: "POSTED" | "REVERSED"`, `reversesEntryId`, `reversedByEntryId`).
- `JournalLine` — Individual `debitPaisa` / `creditPaisa` postings linked to `Account` and optional `Party`.

### Domain 9: Galla Cash Drawer, Expenses & Cheque Vault (7 Models)
- `CashSession` — Counter shift lifecycle (`OPEN` → `CLOSED`, `openingCashPaisa`, `cashSalesPaisa`, `cashInPaisa`, `cashExpensesPaisa`, `cashOutPaisa`, `expectedClosingPaisa`, `actualClosingPaisa`, `discrepancyPaisa`).
- `CashMovement`, `CashExpense`, `CashReconciliation`.
- `Expense` — Operating expenses (`5100`–`5600`) paid via Galla Cash or Bank.
- `Cheque` & `ChequeEvent` — Post-dated Receivable/Payable cheques (`PENDING` → `DEPOSITED` → `CLEARED` / `BOUNCED` / `CANCELLED`) with bounce reason tracking.

### Domain 10: Wholesale, Sack Splitter, Online Orders, Compliance & Sync (12 Models)
- `WholesaleOrder` & `WholesaleOrderItem` — B2B bulk order approval & dispatch pipeline.
- `SackSplitRecord` — Transactional history of bulk-to-retail conversions (`50 kg` → `5 kg` packs).
- `PickupOrder` & `PickupOrderItem` — Customer Click-and-Collect & Home Delivery orders (`fulfillmentType: "PICKUP" | "DELIVERY"`, `deliveryAddress`, **`deliveryLat`**, **`deliveryLng`**, `pickupOtpCode`, `paymentStatus`, `status`).
- `OTPVerification` — Hashed/expiring OTP challenges for user verification, customer portal login, and pickup collection.
- `License` & `Document` — Compliance certificates (`PAN_VAT`, `MUNICIPAL_WARD`, `DFTQC_FOOD`, `DDA_PHARMACY`, etc.) with expiry radar.
- `Review` — Customer ratings with `verifiedPurchase` flag (linked to paid `Invoice`) and merchant replies.
- `Notification` — Actionable alerts (`CRITICAL`, `WARNING`, `INFO`).
- `AuditLog` — Append-only security & financial audit trail.
- `SyncOperation` — Offline POS outbox deduplication & stock-conflict resolution state (`APPLIED`, `DEDUPLICATED`, `CONFLICT`, `RESOLVED`).

---

## 6. Financial Precision, 13% Nepal VAT & Double-Entry Accounting Engine

### 6.1 Integer Paisa & Tax Modes (`@vyaparos/accounting`)
Every product uses one of three Nepal tax modes:
1. **`VAT_EXEMPT` (0% VAT):** Basic agricultural staples (unbranded rice, pulses, fresh produce, mustard oil in select categories, essential medicines).
2. **`VAT_13_EXCLUSIVE` (+13% VAT added on top):** Standard wholesale and B2B billing (`vat = round(taxable * 13 / 100)`).
3. **`VAT_13_INCLUSIVE` (13% VAT extracted from MRP):** Standard Nepali retail shelf pricing (`taxable = round(gross * 100 / 113)`, `vat = gross - taxable`).

Invoice-level discounts are proportionally allocated across exempt and taxable lines before computing 13% VAT so `exemptSubtotalPaisa + taxableSubtotalPaisa + vatTotalPaisa === grandTotalPaisa` holds to the exact paisa.

### 6.2 Default Nepal Chart of Accounts (`provisionOrganization.ts`)

| Code | Account Name (EN) | Nepali Name (नेपाली) | Type | Normal Balance |
| :--- | :--- | :--- | :--- | :--- |
| `1000` | Cash in Hand (Galla) | नगद मौज्दात (गल्ला) | `ASSET` | Debit |
| `1010` | Bank Account | बैंक खाता | `ASSET` | Debit |
| `1020` | Digital Wallets (eSewa/Khalti/Fonepay/NepalQR) | डिजिटल वालेट | `ASSET` | Debit |
| `1100` | Accounts Receivable (Customer Khata) | आसामी हिसाब (ग्राहक उधारो) | `ASSET` | Debit |
| `1200` | Merchandise Inventory | गोदाम मौज्दात | `ASSET` | Debit |
| `1300` | VAT Receivable (Input VAT 13%) | भ्याट प्राप्य (खरिद भ्याट १३%) | `ASSET` | Debit |
| `1500` | Shop Furniture & Equipment | फर्निचर तथा उपकरण | `ASSET` | Debit |
| `2000` | Accounts Payable (Supplier Khata) | साहु हिसाब (आपूर्तिकर्ता तिर्नुपर्ने) | `LIABILITY` | Credit |
| `2100` | VAT Payable (Output VAT 13%) | भ्याट दायित्व (बिक्री भ्याट १३%) | `LIABILITY` | Credit |
| `2200` | Business Loans | व्यवसायिक ऋण | `LIABILITY` | Credit |
| `3000` | Owner's Capital | प्रोप्राइटर पूँजी | `EQUITY` | Credit |
| `3100` | Retained Earnings | संचित मुनाफा | `EQUITY` | Credit |
| `4000` | Sales Revenue | बिक्री आम्दानी | `INCOME` | Credit |
| `4100` | Other Operating Income | अन्य आम्दानी | `INCOME` | Credit |
| `5000` | Cost of Goods Sold (COGS) | बिक्री लागत | `EXPENSE` | Debit |
| `5100` | Shop & Godown Rent | पसल तथा गोदाम भाडा | `EXPENSE` | Debit |
| `5200` | Staff Salaries & Wages | कर्मचारी तलब तथा ज्याला | `EXPENSE` | Debit |
| `5300` | NEA Electricity, Water & Internet | बिजुली, पानी तथा इन्टरनेट | `EXPENSE` | Debit |
| `5400` | Transport, Bhariya & Delivery Fuel | ढुवानी तथा भरिया खर्च | `EXPENSE` | Debit |
| `5500` | Packaging Pouches & Bags | प्याकेजिङ तथा झोला खर्च | `EXPENSE` | Debit |
| `5600` | General Administrative Expense | विविध प्रशासनिक खर्च | `EXPENSE` | Debit |

### 6.3 Automated Transactional Posting Matrix
Every operational transaction automatically creates a balanced `JournalEntry`:
- **POS Checkout / Collected Online Order:**
  - `DR 1000` Galla Cash (cash portion)
  - `DR 1020` Digital Wallets (verified `NepalQR` / eSewa / Khalti / Fonepay portion — including prepaid `PAID_SANDBOX` online orders so counter cash is never double-counted)
  - `DR 1010` Bank Account (bank/cheque portion)
  - `DR 1100` Accounts Receivable (Udharo Khata credit portion)
  - `DR 5000` Cost of Goods Sold (at branch Weighted Average Cost)
  - `CR 4000` Sales Revenue (`exemptSubtotal + taxableSubtotal`)
  - `CR 2100` VAT Payable 13% (`vatTotal`)
  - `CR 1200` Merchandise Inventory (`totalCogs`)
- **Sales Return / Credit Note:** Exact contra-postings restoring `DR 1200` Inventory / `CR 5000` COGS and reversing `DR 4000` Sales + `DR 2100` Output VAT against `CR 1100` Customer AR or `CR 1000` Cash refund.
- **Supplier Purchase Invoice (GRN):** `DR 1200` Inventory + `DR 1300` Input VAT 13% → `CR 1000`/`1010` Paid Cash/Bank + `CR 2000` Supplier AP; simultaneously recalculates Weighted Average Cost (`avgCostPaisa`).
- **Counter or Online Customer Khata Repayment:** `DR 1000` Cash or `DR 1020` Digital Wallets → `CR 1100` Customer AR.
- **Operating Expense:** `DR 5100–5600` Expense → `CR 1000` Galla Cash (recording a Galla `EXPENSE_OUT` movement) or `CR 1010` Bank.
- **Cheque Clearance:** Receivable cheque `DR 1010` Bank / `CR 1100` Customer AR; Payable cheque `DR 2000` Supplier AP / `CR 1010` Bank.

---

## 7. Nepal-Specific Engineering Subsystems

### 7.1 Bikram Sambat (BS) Calendar & Fiscal Year Engine
- Located in `packages/bs-calendar/src/index.ts`.
- Uses authoritative per-year month-length tables (`Baisakh` through `Chaitra`, handling 29–32 day months accurately) anchored to reference epoch `1975-01-01 BS` (`1918-04-13 AD`).
- Automatically computes Nepal's **Fiscal Year** (`Shrawan 1` = Month `4`, Day `1` through `Ashadh` end = Month `3`), e.g., **`2083/84`** for **Mangsir 2083 BS** (`November 2026 AD`).
- Supports global 1-click toggling between **`BS (वि.सं.)`** and **`AD`** and between **Latin (`123`)** and **Devanagari (`१२३`)** numerals across every screen and printed bill.

### 7.2 NRB EMVCo `NepalQR` (`CRC-16`) & Honest Sandbox Payment Gateways
- Located in `packages/shared/src/index.ts` (`buildEmvCoNepalQrString`, `computeEmvCrc16`), `apps/api/src/integrations/nepalGateways.ts`, and `apps/web/src/components/NepalQrCode.tsx`.
- Generates real **EMVCo Merchant-Presented Dynamic QR** payloads compliant with Nepal Rastra Bank (`NepalQR` / `NEPALPAY`) structure:
  - Tag `00` = `01` (Payload Format Indicator)
  - Tag `01` = `12` (Dynamic QR with locked invoice/order amount)
  - Tag `26` = `np.gov.nrb` GUID + Provider (`NEPALPAY` / `FONEPAY` / `ESEWA` / `KHALTI`) + Merchant ID
  - Tag `52` = `5411` (MCC), Tag `53` = `524` (NPR ISO-4217 currency code), Tag `54` = Exact decimal NPR amount, Tag `58` = `NP`, Tag `59` = Merchant Name, Tag `60` = Merchant City, Tag `62` = Bill/Session Reference, Tag `63` = 4-hex `CRC-16/CCITT-FALSE` checksum.
- Rendered on-screen as a crisp, camera-scannable 2D SVG QR via `@zxing/browser`'s `BrowserQRCodeSvgWriter`.
- **Anti-Fraud Enforcement:** Both POS (`/api/v1/pos/checkout`) and Customer Storefront (`/api/v1/storefront/stores/:slug/orders` & `/khata/repay`) reject digital QR checkouts (`400 UNVERIFIED_QR_PAYMENT`) unless the session reference has been explicitly verified via the Sandbox Callback endpoint for the exact matching `amountPaisa`.

### 7.3 Nepal VAT Rule 17 Invoices, Reprint Tracking & Amount-in-Words (`अक्षरेपी`)
- `InvoicePrintModal.tsx` renders both **A4 Tax Invoices** and **80mm Thermal Receipts** featuring:
  - Seller Name (EN + नेपाली), Address, and 9-digit **PAN / VAT Number**
  - Sequential Fiscal Year Invoice Number (`INV-2083-XXXX`), Dual **BS + AD** Date, and Buyer Name / PAN
  - Separate **VAT-Exempt Subtotal**, **Taxable Subtotal**, **Discount**, **13% VAT**, and **Grand Total**
  - **Rule 17 Amount-in-Words (`formatNprInWords`)** in both English (`NPR One Lakh Twenty Five Thousand ... Only`) and Nepali (`अक्षरेपी: एक लाख पच्चीस हजार ... मात्र`)
  - **Reprint Tracking:** First print displays `TAX INVOICE (ORIGINAL)`; subsequent reprints increment `printCount` via `POST /api/v1/invoices/:id/print` and stamp `COPY OF ORIGINAL (#N)`.

### 7.4 Bilingual English / नेपाली Localization, Voice Search & Payment Soundbox
- Full English & Nepali UI switching (`@vyaparos/localization`).
- **Voice Search (`hardware.ts`):** Uses Web Speech API (`ne-NP` and `en-US`) in both Merchant POS and Customer Storefront so users can speak product names hands-free.
- **Digital Payment Soundbox (`playPaymentSoundbox`):** Plays a pleasant two-tone merchant chime (`D5 → A5` via Web Audio API) followed by spoken confirmation in Nepali (`"रुपैयाँ ... प्राप्त भयो। धन्यवाद!"`) or English when a counter sale completes.

### 7.5 Bulk Sack Splitter (`50 kg` Sack → Retail Pouches)
- Located in `packages/accounting/src/index.ts` (`calculateSackSplit`) and `/wholesale`.
- Solves a classic Nepali Kirana & grain-depot problem: breaking a `50 kg` bulk rice/dal sack into `5 kg` or `1 kg` retail pouches while accounting for **winnowing/cleaning shrinkage %** (e.g., `1%` dust/husk loss = `500g`), **plastic pouch cost per pack**, **leftover loose grams**, **effective unit cost**, and **suggested selling price** at target margin.
- Committing a split atomically deducts the source bulk SKU (`SACK_SPLIT_OUT`), increments the retail pouch SKU (`SACK_SPLIT_IN`), updates Weighted Average Cost, and logs a `SackSplitRecord`.

### 7.6 Cheque Vault & Nepal Cheque Dishonor Legal Notice
- Tracks post-dated customer & supplier cheques (`PENDING` → `DEPOSITED` → `CLEARED` / `BOUNCED` / `CANCELLED`).
- When a customer cheque bounces in ECC clearing (`BOUNCED`), `GET /api/v1/cheques/:id/legal-notice` generates a printable bilingual **Formal Cheque Dishonor Demand Notice** referencing Nepal's Negotiable Instruments / Banking Offense provisions, bank name, cheque number, amount, BS date, and bounce reason.

### 7.7 Compliance License Renewal Radar & 4-Factor Store Trust Score
- Tracks PAN/VAT registration, Municipal Ward Business Permit, DFTQC Food Quality License, and DDA Pharmacy Permits with automatic `ACTIVE` / `EXPIRING_SOON` (≤30 days) / `EXPIRED` status badges.
- Computes a transparent **0–100 Store Trust Score** (`calculateBusinessTrustScore`) from 4 weighted components:
  1. **Customer Rating Quality** (up to `40` pts)
  2. **Invoice-Verified Purchase Ratio** (up to `25` pts)
  3. **Active Compliance Licenses Ratio** (up to `20` pts)
  4. **Merchant Review Response Rate** (up to `15` pts)

---

## 8. Customer-Side Online Storefront, OpenStreetMap Locator & Self-Service Portal

Accessible publicly without any staff login at **`/store`** and **`/store/:slug`**:

1. **Interactive OpenStreetMap Store Locator (`/store` & `OpenStreetMapShops.tsx`)**
   - Plots every active shop & branch across Nepal on a live **Leaflet + OpenStreetMap** canvas with custom labeled store pins (`Shop Name`, `City`, `★ Trust Score`) and green **Delivery Coverage Circles (`deliveryRadiusKm`)**.
   - **"Near Me (GPS)"** (`navigator.geolocation` with Bhadrapur preview fallback) computes exact **Haversine distance (`km`)** (`GET /api/v1/storefront/stores?lat=&lng=`), sorts nearest shops first, and highlights whether your location is inside each shop's Home Delivery zone.
   - Includes **1-click Nepal City Quick-Jumps** (`Bhadrapur / Jhapa`, `Biratnagar`, `Kathmandu`, `Pokhara`, `All Nepal`).
   - **Click Any Shop Pin → Opens Live Shop Inventory:** Clicking any shop marker on the map navigates directly to `/store/:slug?branchId=<clickedBranchId>`, loading that exact shop and branch's real-time inventory.

2. **Shop Catalog, Cart & Instant Deliver vs. Pickup Choice (`/store/:slug`)**
   - Top bar lets customers toggle **`🚚 Home Delivery`** vs **`🏪 Store Pickup (OTP)`** at any time while browsing, expand **"Locate / Switch Shop on OpenStreetMap"** to switch branches/shops on the map, search by **Voice (`EN`/`नेपाली`)** or **Camera Barcode**, and add items to a zero-float NPR basket.
   - **OpenStreetMap Checkout Fulfillment Picker (`OpenStreetMapFulfillmentPicker`):**
     - **Home Delivery Mode:** Customer clicks anywhere on the embedded OpenStreetMap (or taps **"Pin My GPS"**) to drop their exact house/chowk gate pin. Live distance (`km`) and delivery-zone eligibility are shown immediately, OpenStreetMap Nominatim reverse-geocoding suggests the street/tole address, and `deliveryLat` + `deliveryLng` + `deliveryAddress` are saved on the order.
     - **Store Pickup Mode:** Shows the shop counter's OpenStreetMap pin with an **"Open in OSM ↗"** directions link and issues a **6-digit Pickup OTP** + scannable pickup QR pass.
   - Supports **Cash on Delivery / Pay at Counter** or prepaid **Dynamic `NepalQR`** (`FONEPAY`, `ESEWA`, `KHALTI` with verified sandbox callback).

3. **Customer Self-Service Account (`X-Customer-Token` Mobile OTP Sign-In)**
   - Sign in with any 10-digit Nepal mobile number + Sandbox OTP (or 1-click seeded demo customer cards).
   - **Orders & Live Route Map:** 5-step progress bar (`PENDING → CONFIRMED → PREPARING → READY → COLLECTED`), self-service cancellation of `PENDING` orders (releasing `StockReservation`), **Guest Order Lookup** (`Order # + Mobile`) when signed out, and **`OpenStreetMapOrderRouteView`** showing the live route polyline between the shop and the customer's delivery gate.
   - **Tax Invoices & Digital Khata:** View and print A4 / 80mm Tax Invoices, inspect running **Digital Khata** balance + credit limit + **Loyalty Points**, and repay Khata dues online via verified **Dynamic `NepalQR`** (automatically posting `DR 1020 Digital Wallets / CR 1100 Customer AR`).
   - **B2B Wholesale Desk & Verified Reviews:** Submit multi-line wholesale orders and post invoice-verified store reviews.

---

## 9. Merchant Operations, Frontend Routes & Page Modules

| Route | Layout | Page Component | Key Capabilities |
| :--- | :--- | :--- | :--- |
| `/store` | Public | `StoreDirectoryPage` | OpenStreetMap shop locator across Nepal, GPS distance sorting, Trust Scores & search |
| `/store/:slug` | Public / Customer | `CustomerStorefrontPage` | Live branch inventory, Voice/Barcode search, Deliver/Pickup cart, OSM pin-drop, Orders, Khata, B2B & Reviews |
| `/login` | Public | `AuthPage` | Merchant Sign In, Register New Pasal, Phone OTP Verify, 1-Click Role Demos & Customer Portal launcher |
| `/dashboard` | `BusinessLayout` | `DashboardPage` | Today/7d/30d/Quarter/FY KPIs, Sales vs Expenses Recharts, Top Products & Operational Alert Radar |
| `/pos` | `PosLayout` | `PosPage` | High-speed billing, Barcode/Voice search, Retail/Wholesale toggle, Hold/Resume, Split Pay, `NepalQR`, Soundbox & Offline queue |
| `/sales` | `BusinessLayout` | `SalesPage` | Tax Invoice register, A4/80mm reprint tracking & audited Sales Returns (Credit Notes) |
| `/inventory` | `BusinessLayout` | `InventoryPage` | SKU creation, Batch/Expiry tracking, Stock Movement Card, Adjustments & Inter-Branch Transfers |
| `/purchases` | `BusinessLayout` | `PurchasesPage` | Goods Receipt / Supplier Purchase Invoices with 13% Input VAT, WAC update & Supplier Khata |
| `/suppliers` | `BusinessLayout` | `SuppliersPage` | Supplier directory, PAN numbers & payable balances |
| `/khata` | `BusinessLayout` | `KhataPage` | Unified Customer & Supplier Digital Khata ledgers, Cash/QR/Bank settlements & Nepali WhatsApp reminders |
| `/customers` | `BusinessLayout` | `CustomersPage` | Customer CRM, Loyalty points, Credit limits, 4-Factor Store Trust Score & Review replies |
| `/accounting` | `BusinessLayout` | `AccountingPage` | Chart of Accounts, Manual Journal Vouchers, Audited Reversals, Trial Balance, P&L, Balance Sheet & 13% VAT Register |
| `/cash` | `BusinessLayout` | `CashDrawerPage` | Galla shift open/close, Cash-In/Out movements & physical cash variance reconciliation |
| `/expenses` | `BusinessLayout` | `ExpensesPage` | Operating expense voucher entry (`5100`–`5600`) via Galla Cash or Bank |
| `/cheques` | `BusinessLayout` | `ChequesPage` | Post-dated Cheque Vault, Deposit/Clear/Bounce transitions & printable Dishonor Legal Notice |
| `/wholesale` | `BusinessLayout` | `WholesalePage` | Interactive **Bulk Sack Splitter** (`50 kg` → `5 kg`) + B2B Wholesale Order approval & dispatch |
| `/orders` | `BusinessLayout` | `OrdersPage` | Click & Collect + Home Delivery order queue, **OpenStreetMap Route Modal** & **6-digit Pickup OTP** handover |
| `/licenses` | `BusinessLayout` | `LicensesPage` | PAN/VAT, Ward, DFTQC & DDA compliance renewal tracker |
| `/reports` | `BusinessLayout` | `ReportsPage` | Cashier sales, Customer revenue, Product performance & Purchase exports (`CSV`, `Excel XML`, `Print`) |
| `/notifications` | `BusinessLayout` | `NotificationsPage` | Operational alerts + **Offline Sync Center** (outbox queue & stock-variance conflict resolver) |
| `/settings` | `BusinessLayout` | `SettingsPage` | Business PAN/VAT profile, **OpenStreetMap Branch Pin & Delivery Radius Editor**, Staff RBAC, Device Sessions & SaaS Plan |
| `/admin` | `SuperAdminLayout` | `SuperAdminPage` | Platform-wide MRR/tenant metrics, Tenant Suspension/Reactivation & SaaS Tier overrides |

---

## 10. Security, Multi-Tenancy, 9-Role RBAC Matrix & SaaS Subscription Quotas

### 10.1 9-Role RBAC Matrix (`@vyaparos/types`)

| Role | Target User | Enforced Backend Capabilities |
| :--- | :--- | :--- |
| **`SUPER_ADMIN`** | Platform Operator | All `38` permissions including `platform:super_admin` across all tenants |
| **`BUSINESS_OWNER`** | Pasal / Company Owner | All `37` tenant permissions (POS, Inventory, Accounting, Reversals, Staff RBAC, Branches, SaaS Plans) |
| **`ADMIN`** | General Manager | All `37` tenant permissions within the organization |
| **`STORE_MANAGER`** | Branch / Floor Manager | POS (+ price override), Sales/Returns, Inventory/Adjustments, Purchases, Khata, Galla, Wholesale, Orders, Reports |
| **`CASHIER`** | Counter Staff / Young Helper | POS billing, Sales read, Inventory read, Customers, Khata receipts, Galla drawer & Pickup OTP handover (blocked from Accounting/Settings) |
| **`ACCOUNTANT`** | Chartered Accountant / Bookkeeper | Accounting Journals & Reversals, Statements, VAT Register, Expenses (+ approval), Cheque Vault, Khata, Licenses & Reports |
| **`INVENTORY_MANAGER`** | Godown / Stock Keeper | Products, Batches, Stock Adjustments & Transfers, Purchases, Suppliers, Wholesale Sack Splitter & Orders |
| **`SALES_MANAGER`** | Retail & B2B Sales Lead | POS (+ price override), Sales/Returns, Customers, Khata, Wholesale B2B approvals, Orders & Reports |
| **`AUDITOR`** | External / Internal Tax Auditor | Strictly **read-only** (`*:read` & `reports:export`) across Sales, Inventory, Purchases, Khata, Accounting, Cash, Cheques & Licenses |

### 10.2 Dynamic SaaS Subscription Tiers (`DEFAULT_SAAS_PLANS`)

| Tier | Nepali Name | Monthly Price | Max Users | Max Branches | Max SKUs | Monthly Invoices |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: |
| **`FREE`** | निःशुल्क किराना सुरुवात | `NPR 0` | `2` | `1` | `150` | `300` |
| **`STARTER`** | स्टार्टर पसल | `NPR 999` | `5` | `1` | `1,000` | `2,500` |
| **`GROWTH`** | ग्रोथ खुद्रा तथा थोक | `NPR 2,499` | `15` | `3` | `10,000` | `15,000` |
| **`PROFESSIONAL`** | प्रोफेशनल बहु-शाखा | `NPR 4,999` | `50` | `10` | `50,000` | `100,000` |
| **`ENTERPRISE`** | इन्टरप्राइज वितरक | `NPR 11,999` | `500` | `100` | `500,000` | `1,000,000` |

Quotas are enforced dynamically from the active `Subscription` database row whenever creating branches (`POST /api/v1/branches`), inviting staff (`POST /api/v1/organizations/members`), or adding products (`POST /api/v1/products`).

---

## 11. Offline-First PWA, IndexedDB Outbox & Conflict Resolution Engine

1. **Service Worker (`apps/web/public/sw.js`):** Caches application static assets so the POS counter loads even during ISP or power switchover outages.
2. **Dexie IndexedDB (`apps/web/src/offline/db.ts`):**
   - Mirrors active branch `products` and `customers` locally.
   - Stores `heldCarts` for instant Park & Resume billing.
   - Queues offline POS checkouts in `outbox` with a client-generated UUID `idempotencyKey`, `organizationId`, `branchId`, `deviceId`, and timestamp.
3. **Replay, Deduplication & Conflict Resolution (`/api/v1/sync/*`):**
   - Clicking **Online / Sync** replays pending `outbox` items to `POST /api/v1/sync/push`.
   - Duplicate retries with an existing `idempotencyKey` return `DEDUPLICATED` with the original invoice — preventing double stock deduction or duplicate journal entries.
   - If branch stock dropped below the offline sale quantity while disconnected, the server records a `CONFLICT` `SyncOperation` for explicit manager review in `/notifications` (`Force Apply Sale` with variance audit log vs. `Discard`).

---

## 12. Complete REST API Reference (`/api/v1`)

Interactive OpenAPI / Swagger UI is served live at **`/docs`** (JSON schema at **`/docs/json`**).

### 12.1 Health & Authentication (`auth.routes.ts`)
- `GET /api/v1/health` — Database & service health probe.
- `POST /api/v1/auth/register` — Register user + organization + default Nepal Chart of Accounts + main branch + trial plan.
- `POST /api/v1/auth/verify-otp` — Verify sandbox OTP challenge.
- `POST /api/v1/auth/login` — Sign in with email or 10-digit Nepal mobile (`98XXXXXXXX`).
- `POST /api/v1/auth/refresh` — Rotate refresh token & issue fresh access token.
- `POST /api/v1/auth/logout` — Revoke refresh token session.
- `POST /api/v1/auth/forgot-password` & `POST /api/v1/auth/reset-password` — OTP password reset.
- `POST /api/v1/auth/change-password` — Authenticated password update.
- `GET /api/v1/auth/me`, `GET /api/v1/auth/sessions`, `DELETE /api/v1/auth/sessions/:id`.

### 12.2 Organizations, OpenStreetMap Branches, RBAC & Plans (`organizations.routes.ts`)
- `GET /api/v1/organizations/current`, `PATCH /api/v1/organizations/current`
- `GET /api/v1/branches`, `POST /api/v1/branches`, `PATCH /api/v1/branches/:id` (persists `latitude`, `longitude`, `deliveryRadiusKm`, `deliveryAvailable`, `pickupAvailable`)
- `GET /api/v1/organizations/members`, `POST /api/v1/organizations/members`, `PATCH /api/v1/organizations/members/:id`
- `GET /api/v1/subscriptions/current`, `POST /api/v1/subscriptions/upgrade`

### 12.3 Dashboard, Catalog & Multi-Branch Inventory (`dashboard.routes.ts`, `catalog.routes.ts`)
- `GET /api/v1/dashboard/overview?range=today|7d|30d|quarter|fy`
- `GET /api/v1/categories`, `POST /api/v1/categories`, `GET /api/v1/brands`, `GET /api/v1/units`
- `GET /api/v1/products`, `POST /api/v1/products`, `PATCH /api/v1/products/:id`
- `GET /api/v1/inventory/movements`, `POST /api/v1/inventory/adjust`, `POST /api/v1/inventory/transfer`

### 12.4 POS Billing, Dynamic `NepalQR`, Invoices & Returns (`pos_sales.routes.ts`)
- `POST /api/v1/payments/qr/initiate` & `POST /api/v1/payments/qr/verify`
- `POST /api/v1/pos/checkout` (supports `Idempotency-Key` header)
- `GET /api/v1/invoices`, `GET /api/v1/invoices/:id`, `POST /api/v1/invoices/:id/print`, `POST /api/v1/invoices/:id/return`

### 12.5 Parties, Digital Khata, Purchases & CRM (`parties_purchases.routes.ts`)
- `GET /api/v1/customers`, `POST /api/v1/customers`, `GET /api/v1/suppliers`, `POST /api/v1/suppliers`
- `GET /api/v1/khata/parties`, `GET /api/v1/khata/parties/:partyId/ledger`, `POST /api/v1/khata/parties/:partyId/entry`
- `GET /api/v1/purchases`, `POST /api/v1/purchases`
- `GET /api/v1/reviews`, `POST /api/v1/reviews`, `PATCH /api/v1/reviews/:id/reply`

### 12.6 Accounting, Galla Cash, Expenses & Cheques (`finance_ops.routes.ts`)
- `GET /api/v1/accounting/accounts`, `POST /api/v1/accounting/accounts`
- `GET /api/v1/accounting/journals`, `POST /api/v1/accounting/journals`, `POST /api/v1/accounting/journals/:id/reverse`
- `GET /api/v1/accounting/statements` (returns balanced Trial Balance, P&L, Balance Sheet & 13% VAT Register)
- `GET /api/v1/cash/sessions`, `POST /api/v1/cash/sessions/open`, `POST /api/v1/cash/sessions/:id/movement`, `POST /api/v1/cash/sessions/:id/close`
- `GET /api/v1/expenses`, `POST /api/v1/expenses`
- `GET /api/v1/cheques`, `POST /api/v1/cheques`, `POST /api/v1/cheques/:id/transition`, `GET /api/v1/cheques/:id/legal-notice`

### 12.7 Wholesale, Sack Splitter, Orders, Licenses, Sync & Admin (`advanced_ops.routes.ts`)
- `GET /api/v1/wholesale/orders`, `POST /api/v1/wholesale/orders`, `PATCH /api/v1/wholesale/orders/:id/status`
- `POST /api/v1/wholesale/sack-split/preview`, `POST /api/v1/wholesale/sack-split/commit`
- `GET /api/v1/orders`, `POST /api/v1/orders`, `POST /api/v1/orders/:id/status` (validates 6-digit `otpCode` on `COLLECTED`, releases `StockReservation`, and generates POS Invoice)
- `GET /api/v1/licenses`, `POST /api/v1/licenses`, `PATCH /api/v1/licenses/:id`
- `GET /api/v1/reports/summary`, `GET /api/v1/notifications`, `PATCH /api/v1/notifications/:id/read`, `POST /api/v1/notifications/read-all`
- `GET /api/v1/sync/operations`, `POST /api/v1/sync/push`, `POST /api/v1/sync/operations/:id/resolve`
- `GET /api/v1/admin/overview`, `GET /api/v1/admin/organizations`, `PATCH /api/v1/admin/organizations/:id/status`, `PATCH /api/v1/admin/organizations/:id/plan`

### 12.8 Public & Authenticated Customer Storefront (`storefront.routes.ts`)
- `GET /api/v1/storefront/stores?lat=&lng=` — Public directory + OpenStreetMap branch pins, Haversine `distanceKm`, `withinDeliveryZone`, featured products & 4-factor Trust Score.
- `GET /api/v1/storefront/stores/:slug?branchId=` — Branch-scoped live catalog (`qtyMilli - reservedQtyMilli`), categories, branches (+ GPS & delivery radius), reviews & Trust Score.
- `POST /api/v1/storefront/stores/:slug/auth/request-otp` & `POST /api/v1/storefront/stores/:slug/auth/verify-otp` — Issues isolated `X-Customer-Token` JWT.
- `POST /api/v1/storefront/stores/:slug/qr/initiate` & `POST /api/v1/storefront/stores/:slug/qr/verify` — Dynamic EMVCo `NepalQR` generation & callback verification.
- `POST /api/v1/storefront/stores/:slug/orders` — Places `PICKUP` or `DELIVERY` order (with optional `deliveryLat` / `deliveryLng`), atomically reserves stock & alerts merchant.
- `GET /api/v1/storefront/stores/:slug/orders/track?orderNumber=&phone=` — Guest order status, Pickup OTP & OpenStreetMap route lookup.
- `GET /api/v1/storefront/stores/:slug/me` — Authenticated customer profile, orders, Tax Invoices, Digital Khata ledger, wholesale orders & Loyalty points.
- `POST /api/v1/storefront/stores/:slug/orders/:orderId/cancel` — Cancels `PENDING` customer order & releases reserved stock.
- `GET /api/v1/storefront/stores/:slug/invoices/:invoiceId` — Customer-scoped printable Tax Invoice detail.
- `POST /api/v1/storefront/stores/:slug/khata/repay` — Online Digital Khata repayment via verified `NepalQR` (`DR 1020 / CR 1100` + bonus Loyalty points).
- `POST /api/v1/storefront/stores/:slug/wholesale-orders` — B2B bulk order request.
- `POST /api/v1/storefront/stores/:slug/reviews` — Submits customer review (auto-marked `verifiedPurchase` when linked to a store invoice).

---

## 13. Seeded Demo Ecosystem, OpenStreetMap Pins & Login Credentials

### 13.1 Merchant & Platform Admin Accounts (Password for all: `Vyapar@2083`)

| Role | Full Name | Email | Mobile | Scope |
| :--- | :--- | :--- | :--- | :--- |
| **`BUSINESS_OWNER`** | Ram Prasad Sharma | `ram@himalayankirana.com.np` | `9842611223` | All 3 branches of Koshi Himalayan Kirana & Wholesale |
| **`CASHIER`** | Sita Rai | `sita@himalayankirana.com.np` | `9814922334` | Bhadrapur Main Pasal POS, Khata, Galla & Orders |
| **`ACCOUNTANT`** | Hari Krishna Poudel | `hari@himalayankirana.com.np` | `9841556677` | Double-Entry Journals, Statements, VAT, Expenses & Cheques |
| **`SUPER_ADMIN`** | Platform Governance | `superadmin@vyaparos.com.np` | `9851000001` | Multi-tenant SaaS & Organization Governance (`/admin`) |

### 13.2 Seeded Verified Stores & 5 OpenStreetMap Pins Across Nepal

| Store Name | Store Slug | Branch Name (`Code`) | City / Province | OpenStreetMap `(Lat, Lng)` | Delivery Radius |
| :--- | :--- | :--- | :--- | :--- | :---: |
| **Koshi Himalayan Kirana & Wholesale** | `koshi-himalayan-mart` | Bhadrapur Main Pasal (`BR-BDP`) | Bhadrapur, Koshi | `26.5444, 88.0944` | `15 km` |
| **Koshi Himalayan Kirana & Wholesale** | `koshi-himalayan-mart` | Kathmandu New Road Wholesale (`BR-KTM`) | Kathmandu, Bagmati | `27.7041, 85.3076` | `12 km` |
| **Koshi Himalayan Kirana & Wholesale** | `koshi-himalayan-mart` | Pokhara Lakeside Mart (`BR-PKR`) | Pokhara, Gandaki | `28.2096, 83.9595` | `10 km` |
| **Mechi Fresh Agro & Tea House** | `mechi-fresh-birtamode` | Birtamode Mukti Chowk Outlet (`BR-BTM`) | Birtamode, Koshi | `26.6432, 87.9912` | `14 km` |
| **Everest Medico & Daily Needs** | `everest-medico-biratnagar` | Biratnagar Traffic Chowk Store (`BR-BRT`) | Biratnagar, Koshi | `26.4551, 87.2797` | `12 km` |

### 13.3 Seeded Customer Portal Accounts (`/store/koshi-himalayan-mart` — Mobile OTP Sign-In)

| Mobile Number | Customer Name | Group | Seeded Khata Balance | Loyalty Points |
| :--- | :--- | :--- | :---: | :---: |
| **`9814099112`** | Anita Gurung | `VIP` | `NPR 6,850.00` | `195 pts` |
| **`9842677881`** | Bishal General Store (PAN `604312980`) | `WHOLESALE` | `NPR 42,500.00` | `480 pts` |
| **`9852633445`** | Pathibhara Hotel & Lodge (PAN `607881234`) | `WHOLESALE` | `NPR 18,400.00` | `320 pts` |
| **`9804955661`** | Dipesh Rajbanshi | `RETAIL` | `NPR 0.00` | `65 pts` |

---

## 14. Local Setup, Automated Testing, Docker Production Deployment & Backups

### 14.1 Local Development Quick Start (Zero External Services Needed)
```bash
# 1. Install workspace dependencies
pnpm install

# 2. Generate Prisma Client, apply migrations & seed Nepali demo ecosystem
pnpm --filter @vyaparos/api exec prisma generate
pnpm --filter @vyaparos/api exec prisma migrate deploy
pnpm db:seed

# 3. Run TypeScript checks, 18 Vitest unit + API integration tests, and production Vite build
pnpm --filter @vyaparos/api typecheck
pnpm --filter @vyaparos/web typecheck
pnpm test
pnpm --filter @vyaparos/web build

# 4. Launch Backend API (:4000) and Frontend Web (:5173)
pnpm --filter @vyaparos/api dev
pnpm --filter @vyaparos/web dev
```

### 14.2 Production Deployment via Docker Compose + Supabase PostgreSQL
See **[`DEPLOY.md`](./DEPLOY.md)** for the complete production deployment runbook (Supabase pooler setup, Gmail App Password / SMTP OTP configuration, secret generation, `prisma migrate deploy`, Let's Encrypt TLS, and smoke tests).
```bash
cp .env.example .env
# Populate Supabase DATABASE_URL (:6543), DIRECT_URL (:5432), 32-byte secrets & Gmail App Password
docker compose up -d --build
```
- **Automated Database Backups:** `./infrastructure/scripts/backup.sh` creates timestamped compressed PostgreSQL backups under `./backups/` and verifies row counts + double-entry Trial Balance inside an isolated schema.
- **Verified Disaster Restore:** `CONFIRM_RESTORE=YES TARGET_DATABASE_URL=... ./infrastructure/scripts/restore.sh ./backups/<snapshot_file>` restores PostgreSQL cleanly.
- **Monitoring & CI:** `GET /api/v1/health` liveness + `GET /api/v1/ready` DB/SMTP readiness probes, and `.github/workflows/ci.yml` automated PostgreSQL 17 GitHub Actions pipeline.

---

## 15. End-to-End User Walkthroughs (Customer, Cashier, Owner, Accountant & Super Admin)

1. **Shop as a Customer via OpenStreetMap (`/store`):**
   - Open `/store` (or click **Open Customer Portal →** on `/login`).
   - Click **Near Me (GPS)** or **Bhadrapur / Jhapa** on the OpenStreetMap, then click any shop pin (e.g., **Bhadrapur Main Pasal** or **Mechi Fresh Agro — Birtamode**).
   - That shop's live inventory opens immediately. Choose **Home Delivery** or **Store Pickup (OTP)** at the top, click **`+ Add`** on any items, and click **Proceed to Checkout →**.
   - In **Home Delivery**, click on the embedded OpenStreetMap to pin your exact house gate (see live `km` distance & reverse-geocoded street), enter your optional email address to receive the Pickup/Handover OTP receipt, choose **Cash on Delivery** or **Dynamic `NepalQR`**, and place your order.
   - Sign in on the **Orders** or **Digital Khata** tab using **Email + 6-Digit OTP** (`anita.gurung@gmail.com` or your own email) to view your live 5-step order route map, print past **A4 / 80mm Tax Invoices**, or settle your Khata balance online via `NepalQR`.

2. **Operate Counter POS & Handover Online Orders as Staff (`/pos` & `/orders`):**
   - Sign in on `/login` using **Counter Cashier (`sita@himalayankirana.com.np`)** or **Business Owner (`ram@himalayankirana.com.np`)**.
   - Open `/pos` to scan/search products, test **Offline Mode** (top bar Wi-Fi button) to queue offline sales in IndexedDB and sync them back online, or collect split Cash + `NepalQR` + Khata Credit payments with **Nepali Soundbox** voice confirmation.
   - Open `/orders` to inspect incoming **Home Delivery** & **Store Pickup** orders, click **Route Map** to view the customer's pinned delivery gate on OpenStreetMap, advance status to `READY`, and verify the customer's **6-digit Pickup OTP** to complete handover and auto-generate the Tax Invoice.

3. **Manage Branches on OpenStreetMap, Sack Splitting & Accounting (`/settings`, `/wholesale`, `/accounting`):**
   - In `/settings` → **Branches**, click **Edit OpenStreetMap Pin & Delivery Zone** to click-pin any shop branch on OpenStreetMap and adjust its `deliveryRadiusKm`.
   - In `/wholesale`, preview and commit splitting a `50 kg` Jira Masino Rice sack into `5 kg` retail packs with `1%` cleaning shrinkage and Rs. 15 pouch cost.
   - In `/accounting`, verify that **Trial Balance** and **Balance Sheet** remain `100% BALANCED` to the exact paisa across every POS sale, online Khata repayment, purchase, expense, and journal reversal.
