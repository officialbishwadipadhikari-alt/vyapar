# VyaparOS Nepal — User Guide (`USER_GUIDE.md`)

Designed for Nepali business owners, cashiers, accountants, and young learners/helpers aged 10 to 50.

## 1. Logging In & Switching Language / Calendar
- On `/login`, sign in with your email or 10-digit Nepal mobile number (`98XXXXXXXX`), or click any **One-Click Demo Role** card (`Business Owner`, `POS Cashier`, `Accountant`, `Super Admin`) to explore immediately.
- Use the top header controls at any time to:
  - Switch **Branches** (`Bhadrapur Main Mart`, `Kathmandu Wholesale Hub`, `Pokhara Lakeside Store`).
  - Toggle **Calendar** between **Bikram Sambat (`BS 2083`)** and **Gregorian (`AD 2026`)**.
  - Toggle **Language** between **English (`EN`)** and **नेपाली (`NE`)** + Devanagari digits (`१२३`).
  - Toggle **Offline Mode** to simulate an internet outage and test offline POS billing.

## 2. Counter POS Billing (`/pos`)
1. Search products by name, SKU, barcode, **Camera/USB Barcode Scanner**, or **Voice Search**, or tap a product card.
2. Toggle **Retail** vs **Wholesale** pricing or hold/park a customer's cart (`Hold Cart`).
3. Choose payment mode:
   - **Cash:** Enter tendered cash to see instant change return.
   - **QR (Fonepay / eSewa / Khalti):** Click **Generate Dynamic QR**, then click **Verify Sandbox Callback** (unverified QR codes are blocked from completing sales).
   - **Credit (Udharo):** Select a registered customer; credit limits are checked automatically and posted to their Digital Khata.
   - **Split Payment:** Combine Cash + QR + Khata Credit on a single invoice.
4. Print **80mm Thermal Roll** or **A4 Tax Invoice** (with Bikram Sambat date & IRD print copy tracking) or share on **WhatsApp**.

## 3. Digital Khata, Galla Cash & Accounting
- **Digital Khata (`/khata`):** View running receivable/payable ledgers, record settlements, and send polite Nepali payment reminders via WhatsApp.
- **Galla Cash (`/cash`):** Open counter shift with opening float, record bank deposits or petty cash, and reconcile physical cash at shift close.
- **Accounting (`/accounting`):** Inspect balanced Trial Balance, Profit & Loss, Balance Sheet, 13% VAT Register, post manual Journal Vouchers, or reverse an entry with full audit history.

## 4. Bulk Sack Splitter & Click-and-Collect Orders
- **Wholesale & Sack Splitter (`/wholesale`):** Preview breaking a `50 kg` sack into `5 kg` packets with cleaning shrinkage %, pouch cost, and target margin — then click **Commit Split** to convert stock atomically.
## 5. Customer-Side Online Storefront & Self-Service Portal (`/store` & `/store/:slug`)
Customers can shop, track orders, print Tax Invoices, and manage their Digital Khata without needing any merchant staff login:
1. Open **`/store`** (or click **Open Customer Portal →** on `/login`, or **Customer Store** in the Merchant top bar) to browse verified Nepali stores and inspect their transparent **Store Trust Score**.
2. Open a store (e.g., **`/store/koshi-himalayan-mart`**):
   - **Shop Products:** Switch branches (`Bhadrapur`, `Kathmandu`, `Pokhara`), toggle **Retail / Wholesale** pricing, search by **Voice (`EN`/`नेपाली`)** or **Camera Barcode**, add items to the zero-float basket, and choose **Click & Collect** (issues a **6-digit Pickup OTP** pass) or **Local Home Delivery**, paying via **Pay at Pickup / COD** or verified **Dynamic `NepalQR`** (`NEPALPAY` / `Fonepay` / `eSewa` / `Khalti`).
   - **Track Orders & Invoices:** Sign in via **Nepal Mobile + Sandbox OTP** (or 1-click demo customer cards like `Anita Gurung — 9814099112` or `Bishal General Store — 9842677881`) to track live 5-step order status, cancel unstarted orders, or open printable **A4 / 80mm Tax Invoices** with **Nepal VAT Rule 17 Amount-in-Words (`अक्षरेपी`)**.
   - **Digital Khata & Online Repayment:** Inspect your running Udharo balance, credit limit, and Loyalty points, and repay part or all of your Khata balance online via **Dynamic `NepalQR`** — automatically updating your balance and the store's double-entry accounting ledger.
   - **B2B Wholesale Desk & Verified Reviews:** Wholesale buyers can submit multi-line bulk orders directly into the merchant's `/wholesale` pipeline, and customers can post **Invoice-Verified Reviews** that feed into the live Store Trust Score.
