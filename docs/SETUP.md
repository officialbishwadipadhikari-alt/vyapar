# VyaparOS Nepal — Setup & Local Development (`SETUP.md`)

## 1. Prerequisites
- **Node.js:** `>= 20.10.0` (verified on `v20.20.2`)
- **Package Manager:** `pnpm@9.x` (via Corepack: `corepack enable && corepack prepare pnpm@9.15.4 --activate`)
- **Database:** Zero-configuration SQLite (`file:./vyaparos.db`) for instant local development, or PostgreSQL 16 (`apps/api/prisma/schema.postgres.prisma` + `docker-compose.yml`) for production.

## 2. Installation & Database Initialization
```bash
cd vyapar-os

# 1. Copy environment variables (defaults work out-of-the-box for local dev)
cp .env.example .env

# 2. Install workspace dependencies
pnpm install

# 3. Generate Prisma Client, apply migrations, and seed Nepali demo data
pnpm --filter @vyaparos/api exec prisma migrate deploy
pnpm db:seed
```

## 3. Running the Application Locally
Start the backend API and frontend Vite application:
```bash
# Terminal 1 — Fastify API Server (http://127.0.0.1:4000, OpenAPI UI at /docs)
pnpm --filter @vyaparos/api dev

# Terminal 2 — React + Vite Web App (http://0.0.0.0:5173, proxies /api & /docs -> :4000)
pnpm --filter @vyaparos/web dev

# Optional Terminal 3 — Background Operational Alert Worker
pnpm --filter @vyaparos/worker dev
```

## 4. Verification Commands (Typecheck, Test & Production Build)
```bash
# Typecheck all applications
pnpm --filter @vyaparos/api typecheck
pnpm --filter @vyaparos/worker typecheck
pnpm --filter @vyaparos/web typecheck

# Run unit & full-stack Fastify/Prisma integration tests (Vitest)
pnpm test

# Build production frontend bundle
pnpm --filter @vyaparos/web build
```

## 5. Seeded Demo Accounts (Password for all: `Vyapar@2083`)
| Role | Identifier (Email / Phone) | Scope |
| :--- | :--- | :--- |
| **Business Owner** | `ram@himalayankirana.com.np` / `9842611223` | Koshi Himalayan Kirana & Wholesale (`BR-BDP` Bhadrapur, `BR-KTM` Kathmandu, `BR-PKR` Pokhara) |
| **POS Cashier** | `sita@himalayankirana.com.np` / `9814922334` | POS Counter, Sales, Khata, Galla Cash & Click-and-Collect Orders |
| **Accountant** | `hari@himalayankirana.com.np` / `9841556677` | Double-Entry Accounting, 13% VAT Register, Expenses, Cheques & Reports |
| **Platform Super Admin** | `superadmin@vyaparos.com.np` / `9851000001` | Platform-wide Tenant Governance (`/admin`), Plan Overrides & Global Audit Trail |
