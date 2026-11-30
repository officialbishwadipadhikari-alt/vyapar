# VyaparOS Nepal — System Architecture (`ARCHITECTURE.md`)

## 1. Architectural Vision
**VyaparOS Nepal** is a full-stack, multi-tenant, offline-capable retail, wholesale, POS, Digital Khata, and double-entry accounting operating system engineered specifically for Nepali businesses (Kirana stores, supermarkets, pharmacies, hardware depots, electronics shops, clothing stores, agro-vet centers, and regional distributors).

## 2. Monorepo Structure (Turborepo + pnpm Workspaces)
```text
vyapar-os/
├── apps/
│   ├── api/                 # Fastify + TypeScript + Prisma + Zod + OpenAPI (/api/v1 & /docs)
│   ├── web/                 # React 18 + Vite + Tailwind + TanStack Query + Zustand + Dexie PWA
│   └── worker/              # Scheduled operational sweep worker (expiry, low stock, cheques, licenses)
├── packages/
│   ├── config/              # Shared strict TypeScript configurations
│   ├── bs-calendar/         # Verified Bikram Sambat <-> Gregorian (AD) engine & Nepal FY calculator
│   ├── shared/              # Integer Paisa (BigInt/safe integer), NPR lakh/crore & milli-unit helpers
│   ├── types/               # Canonical 9-role RBAC matrix, SaaS plan quotas & state machines
│   ├── accounting/          # Zero-float Nepal Double-Entry Accounting, 13% VAT, WAC, Sack Splitter & Trust Score
│   ├── validation/          # Shared Zod schemas (Nepal mobile numbers, 9-digit PAN, POS, JV, Sack Split)
│   ├── localization/        # English + Nepali (नेपाली) UI dictionary
│   ├── ui/                  # Shared status/design tokens
│   └── api-client/          # Typed HTTP client with token refresh & Idempotency-Key support
├── infrastructure/
│   ├── docker/              # Production Dockerfiles for api, web, and worker
│   ├── nginx/               # Reverse proxy with gzip, security headers & API routing
│   ├── monitoring/          # Prometheus scrape configuration
│   └── scripts/             # Automated PostgreSQL/SQLite backup & restore scripts
└── docs/                    # Architecture, Setup, API, Database, Accounting, Sync, Deployment & User Guide
```

## 3. Core Engineering Principles
1. **Zero Floating-Point Money Arithmetic:** Every monetary value in the database (`BigInt` paisa) and domain layer is stored and calculated in integer paisa (`Rs. 1.00 = 100 paisa`). Quantities use integer milli-units (`1.000 kg = 1000`) to support loose Kirana/grain weighing (`250g = 250`) without IEEE-754 rounding drift.
2. **Authoritative Gregorian Timestamps + Derived Bikram Sambat:** All database timestamps are stored in UTC ISO-8601 (`DateTime`) for unambiguous ordering and indexing, while `@vyaparos/bs-calendar` deterministically converts dates to Bikram Sambat (`YYYY-MM-DD BS`, Nepali month names, Devanagari numerals, and Shrawan–Ashadh Fiscal Year `2083/84`).
3. **Strict Multi-Tenant & Multi-Branch Isolation:** Every business record carries `organizationId` (and `branchId` for operational records). Backend middleware (`apps/api/src/middleware/auth.ts`) validates JWT signatures, verifies active `Membership` in the requested `X-Organization-Id`, checks tenant suspension status, and enforces granular permission checks (`requirePermission(...)`) on every route.
4. **Honest Sandbox External Integrations:** External Fonepay/eSewa/Khalti QR verification and IRD CBMS tax billing adapters (`apps/api/src/integrations/nepalGateways.ts`) explicitly report `mode: "sandbox"` unless real merchant credentials are configured. Unverified QR/wallet payments cannot mark an invoice paid.

## 4. Request Lifecycle
1. **Browser / Installed PWA (`apps/web`)** issues relative `/api/v1/*` requests through Vite's proxy (in dev) or Nginx (in prod) with `Authorization: Bearer <JWT>`, `X-Organization-Id`, and `X-Branch-Id`.
2. **Fastify Middleware** authenticates the token, resolves the caller's role (`BUSINESS_OWNER`, `ADMIN`, `STORE_MANAGER`, `CASHIER`, `ACCOUNTANT`, `INVENTORY_MANAGER`, `SALES_MANAGER`, `AUDITOR`, or platform `SUPER_ADMIN`), and verifies route permissions.
3. **Transactional Domain Services** execute multi-table mutations inside `prisma.$transaction(...)` so stock deductions, Khata running balances, Galla cash movements, and balanced Accounting Journal Entries commit atomically or roll back together.
