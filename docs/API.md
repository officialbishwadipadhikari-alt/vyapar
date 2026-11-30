# VyaparOS Nepal — REST API Reference (`API.md`)

## 1. Base URL, Versioning & Interactive OpenAPI Docs
- **API Prefix:** `/api/v1`
- **Interactive Swagger / OpenAPI Documentation:** `/docs` (JSON spec at `/docs/json`)
- **Health Endpoint:** `GET /api/v1/health`

## 2. Authentication & Multi-Tenant Headers
Protected endpoints require:
- `Authorization: Bearer <accessToken>`
- `X-Organization-Id: <organizationId>` (required for all tenant-scoped endpoints)
- `X-Branch-Id: <branchId>` (scopes POS, stock, Galla cash sessions, and branch analytics)
- `Idempotency-Key: <uuid>` (supported on `POST /api/v1/pos/checkout` to prevent duplicate billing on retries)

## 3. Standard Response & Error Envelopes
Success:
```json
{ "data": { ... } }
```
Error:
```json
{
  "error": {
    "code": "INSUFFICIENT_STOCK",
    "message": "Insufficient stock in current branch.",
    "details": {}
  }
}
```

## 4. Endpoint Summary by Domain

### Auth & Sessions (`auth.routes.ts`)
- `POST /api/v1/auth/register` — Create user, provision default Nepal Chart of Accounts, main branch & trial plan; issue sandbox OTP.
- `POST /api/v1/auth/verify-otp` — Verify phone/email OTP code.
- `POST /api/v1/auth/login` — Authenticate by email or Nepal mobile number (`98XXXXXXXX`).
- `POST /api/v1/auth/refresh` — Rotate refresh token and issue new access token.
- `POST /api/v1/auth/logout` — Revoke refresh session.
- `POST /api/v1/auth/forgot-password` & `POST /api/v1/auth/reset-password` — OTP-verified password recovery.
- `POST /api/v1/auth/change-password` — Authenticated password update.
- `GET /api/v1/auth/me`, `GET /api/v1/auth/sessions`, `DELETE /api/v1/auth/sessions/:id`.

### Organization, Branches, RBAC & Subscriptions (`organizations.routes.ts`)
- `GET /api/v1/organizations/current`, `PATCH /api/v1/organizations/current`
- `GET /api/v1/branches`, `POST /api/v1/branches` (enforces SaaS branch quota)
- `GET /api/v1/organizations/members`, `POST /api/v1/organizations/members`, `PATCH /api/v1/organizations/members/:id`
- `GET /api/v1/subscriptions/current`, `POST /api/v1/subscriptions/upgrade`

### Dashboard & Catalog (`dashboard.routes.ts`, `catalog.routes.ts`)
- `GET /api/v1/dashboard/overview?range=today|7d|30d|quarter|fy`
- `GET /api/v1/categories`, `POST /api/v1/categories`, `GET /api/v1/brands`, `GET /api/v1/units`
- `GET /api/v1/products`, `POST /api/v1/products`, `PATCH /api/v1/products/:id`
- `GET /api/v1/inventory/movements`, `POST /api/v1/inventory/adjust`, `POST /api/v1/inventory/transfer`

### POS, Sandbox QR Verification, Invoices & Credit Notes (`pos_sales.routes.ts`)
- `POST /api/v1/payments/qr/initiate` & `POST /api/v1/payments/qr/verify` (EMVCo `NepalQR` payload with `CRC-16` + Sandbox Fonepay/eSewa/Khalti/NEPALPAY verification)
- `POST /api/v1/pos/checkout` (Atomic stock + Khata + Galla + balanced Journal Entry + IRD CBMS sandbox payload)
- `GET /api/v1/invoices`, `GET /api/v1/invoices/:id`, `POST /api/v1/invoices/:id/print`, `POST /api/v1/invoices/:id/return`

### Customer-Side Storefront & Self-Service Portal (`storefront.routes.ts`)
Customer portal endpoints authenticate via `X-Customer-Token: <customerJwt>` (strictly isolated from merchant staff JWTs):
- `GET /api/v1/storefront/stores` — Public directory of active verified stores with live 4-factor Trust Scores.
- `GET /api/v1/storefront/stores/:slug?branchId=...` — Storefront catalog, categories, branches, live available stock (`quantityMilli - reservedQtyMilli`), Trust Score & verified reviews.
- `POST /api/v1/storefront/stores/:slug/auth/request-otp` & `POST /api/v1/storefront/stores/:slug/auth/verify-otp` — Nepal mobile OTP authentication issuing customer-scoped JWT (`X-Customer-Token`).
- `GET /api/v1/storefront/stores/:slug/me` — Authenticated customer profile, pickup/delivery orders, Tax Invoices, Digital Khata ledger, wholesale orders, and Loyalty points.
- `POST /api/v1/storefront/stores/:slug/qr/initiate` & `POST /api/v1/storefront/stores/:slug/qr/verify` — Dynamic EMVCo `NepalQR` generation & sandbox callback verification.
- `POST /api/v1/storefront/stores/:slug/orders` — Place Click & Collect (6-digit Pickup OTP) or Home Delivery order (reserves branch stock atomically and notifies merchant).
- `GET /api/v1/storefront/stores/:slug/orders/track?orderNumber=...&phone=...` — Guest or logged-in order status & Pickup OTP lookup.
- `POST /api/v1/storefront/stores/:slug/orders/:orderId/cancel` — Customer cancellation of pending order (releases `StockReservation`).
- `GET /api/v1/storefront/stores/:slug/invoices/:invoiceId` — Customer-scoped printable Tax Invoice detail.
- `POST /api/v1/storefront/stores/:slug/khata/repay` — Online Digital Khata settlement via verified Dynamic `NepalQR` (posts balanced double-entry `DR 1020 Digital Wallets / CR 1100 Customer AR`).
- `POST /api/v1/storefront/stores/:slug/wholesale-orders` — B2B bulk wholesale order submission for `WHOLESALE` customers.
- `POST /api/v1/storefront/stores/:slug/reviews` — Submit customer review (automatically marked `verified` when linked to a paid store invoice).

### Parties, Digital Khata, CRM Reviews & Purchases (`parties_purchases.routes.ts`)
- `GET /api/v1/customers`, `POST /api/v1/customers`, `GET /api/v1/suppliers`, `POST /api/v1/suppliers`
- `GET /api/v1/khata/parties`, `GET /api/v1/khata/parties/:partyId/ledger`, `POST /api/v1/khata/parties/:partyId/entry`
- `GET /api/v1/purchases`, `POST /api/v1/purchases` (GRN + Batch + WAC Stock + Supplier Khata + Accounting JV)
- `GET /api/v1/reviews`, `POST /api/v1/reviews` (Verified Invoice Review + Transparent Store Trust Score)

### Accounting, Galla Cash, Expenses & Cheque Vault (`finance_ops.routes.ts`)
- `GET /api/v1/accounting/accounts`, `POST /api/v1/accounting/accounts`
- `GET /api/v1/accounting/journals`, `POST /api/v1/accounting/journals`, `POST /api/v1/accounting/journals/:id/reverse`
- `GET /api/v1/accounting/statements` (Trial Balance, Profit & Loss, Balance Sheet, 13% VAT Register)
- `GET /api/v1/cash/sessions`, `POST /api/v1/cash/sessions/open`, `POST /api/v1/cash/sessions/:id/movement`, `POST /api/v1/cash/sessions/:id/close`
- `GET /api/v1/expenses`, `POST /api/v1/expenses`
- `GET /api/v1/cheques`, `POST /api/v1/cheques`, `POST /api/v1/cheques/:id/transition`, `GET /api/v1/cheques/:id/legal-notice`

### Wholesale, Sack Splitter, Pickup Orders, Licenses, Reports, Sync & Super Admin (`advanced_ops.routes.ts`)
- `GET /api/v1/wholesale/orders`, `POST /api/v1/wholesale/orders`, `PATCH /api/v1/wholesale/orders/:id/status`
- `POST /api/v1/wholesale/sack-split/preview`, `POST /api/v1/wholesale/sack-split/commit`
- `GET /api/v1/orders`, `POST /api/v1/orders`, `POST /api/v1/orders/:id/status` (requires customer OTP for `COLLECTED`)
- `GET /api/v1/licenses`, `POST /api/v1/licenses`, `PATCH /api/v1/licenses/:id`
- `GET /api/v1/reports/summary`, `GET /api/v1/notifications`, `PATCH /api/v1/notifications/:id/read`, `POST /api/v1/notifications/read-all`
- `GET /api/v1/sync/operations`, `POST /api/v1/sync/push`, `POST /api/v1/sync/operations/:id/resolve`
- `GET /api/v1/admin/overview`, `GET /api/v1/admin/organizations`, `PATCH /api/v1/admin/organizations/:id/status`, `PATCH /api/v1/admin/organizations/:id/plan`
