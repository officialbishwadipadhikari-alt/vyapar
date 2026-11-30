# VyaparOS Nepal — Offline-First PWA & Sync Architecture (`OFFLINE_SYNC.md`)

## 1. Why Offline-First Matters in Nepal
Retail counters in Nepal regularly experience intermittent ISP drops, mobile data congestion, or local power switchovers. VyaparOS ensures counter billing continues uninterrupted.

## 2. Three-Layer Offline Architecture
1. **PWA Service Worker (`apps/web/public/sw.js` + `manifest.webmanifest`):** Caches static HTML/JS/CSS shells so the app opens and navigates offline on desktops, Android tablets, and mobile phones.
2. **Local IndexedDB Cache (`apps/web/src/offline/db.ts` via Dexie.js):**
   - `products`: Cached catalog with SKU, barcode, unit, selling/wholesale prices, 13% VAT tax mode, and branch stock.
   - `customers`: Cached customer directory with phone, PAN, credit limits, and Khata balances.
   - `heldCarts`: Park & Resume POS bills stored locally per branch.
   - `outbox`: Ordered queue of offline operations (`POS_SALE`), each stamped with a globally unique `idempotencyKey`, `deviceId`, `organizationId`, `branchId`, and `clientCreatedAt`.
3. **Server Idempotency & Conflict Engine (`/api/v1/sync/*`):**
   - `POST /api/v1/sync/push` replays queued operations sequentially inside Prisma transactions.
   - **Deduplication:** If an `idempotencyKey` was already applied (e.g., network dropped after server commit), the server returns `status: "DEDUPLICATED"` with the original `invoiceNumber` — never double-charging or double-deducting stock.
   - **Stock Variance Conflict Detection:** During background sync (`allowNegativeOfflineStock: false`), if another counter sold out the same SKU while this device was offline, the server records `SyncOperation` with `status: "CONFLICT"` and `conflictReason` instead of silently corrupting stock.
   - **Explicit Conflict Resolution:** Authorized staff inspect conflicts in **Notifications & Offline Sync Center** (`/notifications`) and choose either **Force Apply Sale** (`FORCE_ACCEPT_STOCK_VARIANCE`, logged with audit note) or **Discard** (`DISCARD`).
