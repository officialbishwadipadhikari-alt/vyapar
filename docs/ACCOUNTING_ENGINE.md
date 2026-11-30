# VyaparOS Nepal — Double-Entry Accounting Engine (`ACCOUNTING_ENGINE.md`)

## 1. Fundamental Invariants
1. **Strict Zero-Sum Balance:** Every posted `JournalEntry` satisfies `SUM(lines.debitPaisa) === SUM(lines.creditPaisa) > 0`, validated both by `validateJournalEntry(...)` in `@vyaparos/accounting` and inside Prisma database transactions.
2. **Immutable Audit Trail (Reversal-Only Policy):** Posted journal entries can **never** be silently edited or deleted. Corrections post an explicit contra-entry (`sourceType: "REVERSAL"`, `reversesId: <originalEntryId>`) that swaps debits and credits and marks the original entry `REVERSED`.
3. **Accounting Equation:** `Assets === Liabilities + Equity + Net Profit (Income - Expenses)` is continuously verified in `computeFinancialStatements(...)` and tested in `api.integration.test.ts`.

## 2. Default Nepal Chart of Accounts (`provisionOrganization.ts`)
| Code | Account Name | Nepali Name | Type | Normal Side |
| :--- | :--- | :--- | :--- | :--- |
| `1000` | Cash in Hand (Galla) | नगद मौज्दात (गल्ला) | `ASSET` | Debit |
| `1010` | Bank Account | बैंक खाता | `ASSET` | Debit |
| `1020` | Digital Wallets (eSewa/Khalti/Fonepay) | डिजिटल वालेट | `ASSET` | Debit |
| `1100` | Accounts Receivable (Customer Khata) | आसामी हिसाब (ग्राहक उधारो) | `ASSET` | Debit |
| `1200` | Merchandise Inventory | गोदाम मौज्दात | `ASSET` | Debit |
| `1300` | VAT Receivable (Input VAT 13%) | भ्याट प्राप्य (खरिद भ्याट) | `ASSET` | Debit |
| `1500` | Shop Furniture & Equipment | फर्निचर तथा उपकरण | `ASSET` | Debit |
| `2000` | Accounts Payable (Supplier Khata) | साहु हिसाब (आपूर्तिकर्ता तिर्नुपर्ने) | `LIABILITY` | Credit |
| `2100` | VAT Payable (Output VAT 13%) | भ्याट दायित्व (बिक्री भ्याट १३%) | `LIABILITY` | Credit |
| `2200` | Business Loans | व्यवसायिक ऋण | `LIABILITY` | Credit |
| `3000` | Owner's Capital | प्रोप्राइटर पूँजी | `EQUITY` | Credit |
| `3100` | Retained Earnings | संचित मुनाफा | `EQUITY` | Credit |
| `4000` | Sales Revenue | बिक्री आम्दानी | `INCOME` | Credit |
| `4100` | Other Operating Income | अन्य आम्दानी | `INCOME` | Credit |
| `5000` | Cost of Goods Sold (COGS) | बिक्री लागत | `EXPENSE` | Debit |
| `5100`–`5600` | Rent, Salaries, NEA Electricity, Transport, Packaging, General Opex | भाडा, तलब, बिजुली, ढुवानी, अन्य खर्च | `EXPENSE` | Debit |

## 3. Automated Operational Posting Rules
- **POS / Sales Invoice:**
  - *Debits:* `1000` Galla Cash / `1010` Bank / `1020` Digital Wallet / `1100` Customer AR (exact split amounts) + `5000` COGS (at Weighted Average Cost).
  - *Credits:* `4000` Net Sales Revenue + `2100` Output VAT 13% + `1200` Merchandise Inventory (COGS).
- **Sales Return (Credit Note):** Posts exact reverse entries restoring `1200` Inventory, reversing `4000` Sales & `2100` Output VAT, and crediting Customer AR or refunding Cash.
- **Purchase Invoice (GRN):**
  - *Debits:* `1200` Inventory (net cost) + `1300` Input VAT 13% (if VAT invoice).
  - *Credits:* `1000`/`1010` Cash/Bank paid + `2000` Supplier AP (remaining payable).
- **Khata Settlement:**
  - Customer Cash/QR Receipt: Debit `1000`/`1020`, Credit `1100` Customer AR.
  - Supplier Payout: Debit `2000` Supplier AP, Credit `1000`/`1010`.
- **Approved Expense:** Debit `5100`–`5600` Expense account, Credit `1000` Galla Cash (also logs Galla `EXPENSE_OUT` movement) or `1010` Bank.
- **Cheque Cleared:** Customer cheque Debit `1010` Bank / Credit `1100` Customer AR; Supplier cheque Debit `2000` Supplier AP / Credit `1010` Bank.
