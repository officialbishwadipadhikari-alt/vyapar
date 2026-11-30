# Cross-Website Feature Connection Audit — Customer (:5173) ⇄ Shopkeeper (:5174)

**Date:** 2026‑11‑29 · **Result: 30 / 30 live checks passed** · renixture: live Supabase PostgreSQL, no mocks.

| Website / service | URL | Status |
|---|---|---|
| Customer Website | `http://0.0.0.0:5173` (preview `:5173`) | ✅ serving |
| Shopkeeper Website | `http://0.0.0.0:5174` (preview `:5174`) | ✅ serving |
| Platform Hub & Worker | `http://0.0.0.0:4010` | ✅ hub HTML + `/health` + `POST /sweep` |
| Shared internal API | `http://127.0.0.1:4000/api/v1` | ✅ `db=ok, mail=ok, payment=sandbox` |

Re-run the whole audit at any time:

```bash
pnpm --filter @vyaparos/api exec tsx scripts/cross-website-e2e.ts
```

The script drives the **real HTTP stack** of both websites' shared backend and reads PostgreSQL directly to prove persistence, reservations, ledger balance and notification fan-out.

---

## 1. What was broken and is now fixed this round

| # | Gap found | Fix |
|---|---|---|
| 1 | **No live sync.** Nothing polled the backend, so a customer order/bill/approval/Khata payment made on one website never appeared on the other without a manual refresh. | Global React Query `refetchInterval: 8s` + `refetchOnWindowFocus` + `staleTime: 5s` in `apps/web/src/main.tsx` → both portals revalidate continuously. |
| 2 | The shopkeeper **bell had no counter** — only a tiny "pending offline outbox" dot, so new customer orders/reviews went unnoticed. | `BusinessLayout.tsx`: live unread-alert badge (red, `9+`), live **`/orders` nav badge** for new online orders, tooltip with unread count + pending orders. |
| 3 | Notifications page showed alerts but **could not jump to the related screen** (the `actionUrl` column was dropped by the UI). | `ReportsNotificationsSettingsAdminPage.tsx`: alert type shown, **“Open”** button navigates to `actionUrl` and marks the alert read. |
| 4 | Customer-review alerts pointed to `/customers` (customer **directory**, not reviews), so the shopkeeper could not reply in one click. | Backend `actionUrl` → `/customers?tab=reviews`; `CustomersPage` now reads/writes the `?tab=reviews` deep link. |
| 5 | B2B wholesale **status API accepted any string** (approve → pending, cancel → fulfilled…) and left no trace/alert. | `PATCH /wholesale/orders/:id/status` now enforces the legal state machine (`PENDING_APPROVAL → APPROVED → FULFILLED → DELIVERED`, `CANCELLED` terminal), returns **409** on illegal jumps, writes an audit log and raises a `WHOLESALE_STATUS_CHANGED` bell alert. |

Everything else in the audit was verified as already correct — no regressions found.

---

## 2. Verified connection matrix

### 1. Three-frontend boot
- ✅ Customer Website serves the storefront bundle (`#root`, HTTP 200)
- ✅ Shopkeeper Website serves the ERP bundle (HTTP 200)
- ✅ Platform Hub & Worker live on `:4010`
- ✅ Shared API healthy, connected to live Supabase PostgreSQL
- ✅ **Pure OpenStreetMap tile proxy** streams a real 26 790-byte OSM PNG (TOS-compliant UA, `x-blocked` detection, FOSSGIS fallback, 7-day cache)

### 2. Store identity & shopkeeper auth
- ✅ Owner login (RBAC token + org + branch scope)
- ✅ Customer directory returns **12 stores, all 12 with OSM branch pins**, demo store 0.05 km from the buyer
- ✅ Storefront exposes 3 branches with latitude/longitude + delivery radius (map + checkout radius validation)
- ✅ Shopkeeper notification feed reachable from the bell (50 alerts)

### 3. Catalog / stock / price / pin propagation (`:5174 → :5173`)
- ✅ Price edit `DDC-GHEE-1L` 1250.00 → 1257.00 NPR appears instantly in the customer catalog (then restored)
- ✅ Branch **OSM pin + delivery radius** edit (`PATCH /branches/:id`) moves the customer map pin and radius (26.5446,88.0948 → 26.5467,88.0965, 16 → 9 km), then restored

### 4. Customer identity unification
- ✅ Gmail-OTP sign-in creates **one** `Customer` row linked to a `Party` ledger + Rs. 10 000 credit limit — POS bills, online orders, Khata and loyalty all point at the same record
- ✅ `/me` returns profile, pickup orders, wholesale orders, invoices, Khata ledger and my reviews

### 5. Retail Click & Collect (full loop)
- ✅ Customer order → **shopkeeper `/orders` PENDING** + `ACTIVE` `StockReservation` + `NEW_CUSTOMER_ORDER` bell alert
- ✅ Status transitions `PENDING → CONFIRMED → PREPARING → READY` visible live on the customer tracker
- ✅ `POST /orders/:id/generate-bill` issues **one** 13 % VAT invoice, retry returns `alreadyGenerated:true` (no double billing), stock deducted 43 → 41
- ✅ Invoice number appears in the customer order tracker **and** “My Bills”
- ✅ Online bill printable by signed-in customer **and** guest via `order # + phone`; **wrong phone rejected**
- ✅ Guest tracker returns status, branch OSM pin (route view) and pickup OTP
- ✅ Pickup OTP handover: wrong OTP 4xx, correct OTP → `COLLECTED` on both portals

### 6. Home delivery & cancellation
- ✅ Delivery order stores drop pin (26.5509, 88.1002) + distance note; seller view shows `HOME DELIVERY`
- ✅ Customer cancellation → order `CANCELLED`, reservation **RELEASED**, `CUSTOMER_ORDER_CANCELLED` alert for the shopkeeper

### 7. Digital Khata (POS ⇄ online QR repayment)
- ✅ POS credit bill on `:5174` raises the customer’s Khata due 0 → 1 250 NPR visible on `:5173`
- ✅ Dynamic NepalQR initiate → sandbox verify → repay: ledger row, **balanced journal entry**, `KHATA_ONLINE_PAYMENT` alert

### 8. B2B wholesale
- ✅ Customer inquiry → `/wholesale` on seller + `NEW_WHOLESALE_INQUIRY` alert (`actionUrl: /wholesale`)
- ✅ Shopkeeper approval visible as `APPROVED` on the customer portal; **backward transition blocked with 409**

### 9. Reviews & trust score
- ✅ Customer review visible in shopkeeper **Reviews & Trust Score** tab; trust score recalculated (89 → 90); alert deep-links to `/customers?tab=reviews`
- ✅ Shopkeeper reply published back to `/me` **and** the public store page (trust 91/100)

### 10. Notifications & live sync
- ✅ Bell carries every cross-portal event: `NEW_CUSTOMER_ORDER`, `CUSTOMER_ORDER_CANCELLED`, `NEW_WHOLESALE_INQUIRY`, `WHOLESALE_STATUS_CHANGED`, `NEW_CUSTOMER_REVIEW`, `KHATA_ONLINE_PAYMENT`
- ✅ Mark-all-read clears the badge to 0
- ✅ Public storefront keeps reviews + trust score
- ✅ Both portals confirmed to contain the 8-second `refetchInterval` auto-sync

---

## 3. Data-flow map (one shared database, two public faces)

```
 Customer Website :5173                        Shopkeeper Website :5174
 ─────────────────────                         ────────────────────────
 Store locator (OSM)  ─┐                       ┌─ Dashboard / POS / Sales
 OTP sign-in          │                       │  Orders & billing desk
 Cart → PICKUP/DELIVERY│     API :4000         │  Wholesale approvals
 Order tracker + OTP   ├──► /storefront/*  ◄────┤  Customers & reviews
 Online bill (A4/80mm) │    /orders,/khata    │  Khata ledger
 Khata QR repayment    │    /wholesale,/notif.│  Inventory + settings
 Reviews               │                       │  Notification bell (8s)
 ──────────────────────┴───────────────────────┴──────────────────────
        PickupOrder · StockReservation · Invoice · JournalEntry/LedgerEntry
        WholesaleOrder · Review · Notification · Customer/Party · Stock
```

Every row above is written by one website and read by the other **through the same tables**, which is what makes the two portals consistent; the 8-second revalidation makes it feel instantaneous.

---

## 4. Notes / deliberate design decisions

1. **B2B fulfilment does not auto-post inventory or an invoice.** Approving/dispatching a wholesale order updates its status (and now notifies + audits), while the actual goods-out + VAT bill for B2B credit sales are posted from POS/Sales so a shopkeeper can choose credit terms and cannot double-bill. Say the word if you want `FULFILLED` to auto-create the wholesale invoice and stock-out.
2. Branch/settings edits use `PATCH /branches/:id` (the old `PUT` probe in the first run 404'd — that was a test-side assumption, not a product bug).
3. The audit script inserts its own OTP challenge hash to avoid depending on a real inbox; live Gmail delivery itself is reported healthy by `/api/v1/health` (`mail=ok`) and was exercised in earlier phases.
4. Tile proxy caches each tile for 7 days per OSM Tile Usage Policy; blank ocean tiles are ~100 bytes, so the audit uses a real Bhadrapur tile (26 790 bytes) as the health signal.

---

## 5. Files touched in this round

| File | Change |
|---|---|
| `apps/web/src/main.tsx` | global 8s `refetchInterval`, 5s `staleTime`, refetch on focus |
| `apps/web/src/layouts/BusinessLayout.tsx` | live unread-alert badge, live `/orders` badge, bell tooltip |
| `apps/web/src/pages/ReportsNotificationsSettingsAdminPage.tsx` | alert “Open” action (`actionUrl`), event type label |
| `apps/web/src/pages/KhataAndCustomersPage.tsx` | `?tab=reviews` deep-link support |
| `apps/api/src/modules/storefront.routes.ts` | review alert deep link → `/customers?tab=reviews` |
| `apps/api/src/modules/advanced_ops.routes.ts` | wholesale state machine (409), audit log, status-change notification |
| `apps/api/scripts/cross-website-e2e.ts` | **new** live cross-website E2E audit (30 checks) |
