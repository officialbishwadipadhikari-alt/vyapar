# VyaparOS Nepal — Database Architecture (`DATABASE.md`)

## 1. Dual-Target Prisma Schema Design
VyaparOS ships with two synchronized 53-model Prisma schemas under `apps/api/prisma/`:
- `schema.prisma` — Local development & zero-dependency sandbox runtime using SQLite (`WAL` mode + `busy_timeout = 5000`).
- `schema.postgres.prisma` — Production multi-node PostgreSQL 16 schema used by `docker-compose.yml` and cloud deployments.

## 2. Precision Data Types
- **Monetary Columns (`*Paisa`):** Stored as `BigInt` (64-bit integer paisa). Unlike 32-bit `Int` (which overflows above Rs. 2.14 Crore), `BigInt` safely handles multi-arab corporate turnovers without a single paisa of floating-point error.
- **Fractional Quantities (`*Milli`):** Stored as `Int` milli-units (`1000 = 1 base unit`), cleanly representing `250g` (`250`), `1.5 kg` (`1500`), or `12 pcs` (`12000`).
- **Percentages & Rates (`*Bps`):** Stored in basis points (`1300 = 13.00%` Nepal VAT).

## 3. Domain Model Groups (53 Models)
1. **Identity & Multi-Tenancy:** `User`, `UserSession`, `OTPVerification`, `PasswordResetToken`, `Organization`, `BusinessSetting`, `Branch`, `Membership`, `RolePermissionOverride`, `Subscription`, `IntegrationSetting`, `AuditLog`, `Notification`.
2. **Catalog & Godown Inventory:** `Category`, `Brand`, `Unit`, `Product`, `ProductVariant`, `Barcode`, `ProductBatch`, `Stock`, `StockMovement`, `StockTransfer`, `StockTransferItem`.
3. **Parties, Digital Khata & CRM:** `Customer`, `Supplier`, `KhataParty`, `KhataEntry`, `CustomerReview`.
4. **POS, Sales & Tax Billing:** `CartHold`, `Invoice`, `InvoiceItem`, `Payment`, `CreditNote`, `CreditNoteItem`.
5. **Procurement:** `PurchaseOrder`, `GoodsReceipt`, `PurchaseInvoice`, `PurchaseItem`, `SupplierPayment`.
6. **Double-Entry Finance, Galla & Cheques:** `Account`, `JournalEntry`, `JournalLine`, `FiscalPeriod`, `Expense`, `CashSession`, `CashMovement`, `CashReconciliation`, `Cheque`, `ChequeEvent`.
7. **Wholesale, Pickup, Compliance & Sync:** `WholesaleOrder`, `WholesaleOrderItem`, `SackSplitRecord`, `PickupOrder`, `PickupOrderItem`, `License`, `LicenseDocument`, `SyncOperation`.

## 4. Migration Workflow
```bash
# Create a new migration in development
pnpm --filter @vyaparos/api exec prisma migrate dev --name <migration_name>

# Apply migrations in CI / Production (PostgreSQL)
pnpm --filter @vyaparos/api exec prisma migrate deploy --schema prisma/schema.postgres.prisma
```
