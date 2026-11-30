# Deploying VyaparOS Nepal to Production

This runbook covers step-by-step production deployment of **VyaparOS Nepal** (`apps/api`, `apps/web`, `apps/worker`) backed by **Supabase PostgreSQL 17** and **Gmail App Password / SMTP Email OTP**.

---

## 1. Provision & Configure Supabase PostgreSQL

1. Create a new Supabase project in **Singapore (`ap-southeast-1`)** (closest low-latency region to Nepal).
2. Open **Project Settings → Database → Connection string** and copy both pooler URLs:
   - **`DATABASE_URL` (Transaction Pooler — Port `6543`)**: used at runtime by Fastify API & Worker. Append `?pgbouncer=true&connection_limit=10`:
     ```env
     DATABASE_URL="postgresql://postgres.<PROJECT_REF>:<URL_ENCODED_PASSWORD>@aws-1-ap-southeast-1.pooler.supabase.com:6543/postgres?pgbouncer=true&connection_limit=10"
     ```
   - **`DIRECT_URL` (Session Pooler / Direct — Port `5432`)**: used by `prisma migrate deploy` and `pg_dump` backups:
     ```env
     DIRECT_URL="postgresql://postgres.<PROJECT_REF>:<URL_ENCODED_PASSWORD>@aws-1-ap-southeast-1.pooler.supabase.com:5432/postgres"
     ```
3. **PostgREST Security Note:** Migration `20261129000100_lockdown_supabase_rls_and_grants` automatically enables Row Level Security (`ENABLE ROW LEVEL SECURITY`) on every table in `public` and revokes `ALL` privileges from Supabase's `anon` and `authenticated` roles. Never expose `SUPABASE_SERVICE_ROLE_KEY` to browsers.

---

## 2. Configure Gmail App Password (or Custom Transactional SMTP)

VyaparOS sends bilingual (**English + नेपाली**) 6-digit HMAC-SHA256 Email OTPs for merchant verification, password resets, customer storefront sign-in, and order pickup handover codes.

### Option A: Gmail App Password (Zero-Cost / Fast Setup)
1. Sign in to the Google account that will send OTP emails (e.g., `noreply.mypasal@gmail.com` or Google Workspace account).
2. Enable **2-Step Verification** under **Google Account → Security**.
3. Open **Security → 2-Step Verification → App passwords**.
4. Create an App Password named `VyaparOS Production` and copy the 16-character code.
5. Set in `.env`:
   ```env
   OTP_DELIVERY="email"
   GMAIL_USER="noreply.mypasal@gmail.com"
   GMAIL_APP_PASSWORD="abcd efgh ijkl mnop"
   MAIL_FROM_NAME="VyaparOS Nepal"
   DAILY_EMAIL_LIMIT=450
   ```
   > **Quota Warning:** Personal `@gmail.com` accounts allow ~500 emails/day (`DAILY_EMAIL_LIMIT=450` leaves a safe margin and returns a clear `503` alert if approached). Google Workspace accounts allow ~2,000 emails/day (`DAILY_EMAIL_LIMIT=1800`).

### Option B: Dedicated Transactional SMTP (AWS SES / Resend / Brevo / Zoho)
When daily OTP volume exceeds Gmail limits, switch without any code changes:
```env
OTP_DELIVERY="email"
SMTP_HOST="email-smtp.ap-southeast-1.amazonaws.com"
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER="<SES_SMTP_USER>"
SMTP_PASS="<SES_SMTP_PASSWORD>"
SMTP_FROM_ADDRESS="noreply@yourdomain.com.np"
DAILY_EMAIL_LIMIT=50000
```

---

## 3. Generate Cryptographic Secrets

Generate three independent 256-bit secrets on your workstation or server:

```bash
openssl rand -hex 32   # -> JWT_ACCESS_SECRET
openssl rand -hex 32   # -> JWT_REFRESH_SECRET
openssl rand -hex 32   # -> OTP_HMAC_SECRET
```

Copy `.env.example` to `.env` and populate `DATABASE_URL`, `DIRECT_URL`, the 3 secrets above, `CORS_ORIGINS="https://app.yourdomain.com.np"`, and your Gmail/SMTP credentials. Keep `ALLOW_DEMO_SEED=false` in production.

---

## 4. Run Database Migrations & Bootstrap Super-Admin

Run migrations against `DIRECT_URL` before starting the new containers:

```bash
pnpm install --frozen-lockfile
pnpm db:generate
pnpm db:migrate
```

To bootstrap your initial production `SUPER_ADMIN` account (without demo Kirana data):

```bash
NODE_ENV=production \
ALLOW_DEMO_SEED=false \
SUPER_ADMIN_EMAIL="admin@yourdomain.com.np" \
SUPER_ADMIN_INITIAL_PASSWORD="TemporaryStrongPassword#2083!" \
pnpm db:seed
```

On first sign-in at `/auth`, VyaparOS automatically detects `mustChangePassword=true` and requires setting a new private password before unlocking any API endpoints.

---

## 5. Deploy Application Stack

### Option A: Ubuntu 22.04/24.04 VPS + Docker Compose + Let's Encrypt TLS
1. Install Docker Engine, Docker Compose plugin, Nginx, and Certbot.
2. Clone the repository to `/opt/vyaparos` and create `/opt/vyaparos/.env` (`chmod 600 .env`).
3. Build and start the non-root containers:
   ```bash
   docker compose up -d --build
   ```
4. Issue Let's Encrypt certificates and enable the TLS wrapper:
   ```bash
   sudo certbot certonly --webroot -w /var/www/certbot -d app.yourdomain.com.np
   sudo cp infrastructure/nginx/nginx.ssl.conf.example /etc/nginx/sites-available/vyaparos.conf
   sudo ln -s /etc/nginx/sites-available/vyaparos.conf /etc/nginx/sites-enabled/
   sudo nginx -t && sudo systemctl reload nginx
   ```

### Option B: Managed Cloud (Render / Railway / Fly.io)
- **API Service**: Build with `infrastructure/docker/Dockerfile.api`, expose port `4000`, configure healthcheck `/api/v1/health`, and attach `.env` secrets.
- **Worker Service**: Build with `infrastructure/docker/Dockerfile.worker` (runs 15-minute operational & token/OTP cleanup sweeps).
- **Web SPA**: Either deploy with `infrastructure/docker/Dockerfile.web` (Nginx reverse-proxying `/api` to the internal API hostname) or host `apps/web/dist` on Cloudflare Pages / Vercel with `/api/*` rewritten to your API service URL.

---

## 6. Automated Backups & Restore Verification

Schedule daily compressed snapshots on your VPS or CI runner (`crontab -e`):

```cron
15 20 * * * cd /opt/vyaparos && set -a && . ./.env && set +a && ./infrastructure/scripts/backup.sh >> /var/log/vyaparos-backup.log 2>&1
```
*(20:15 UTC = 02:00 AM Nepal Time NPT)*

To test backup integrity and verify double-entry Trial Balance (`SUM(debitPaisa) == SUM(creditPaisa)`) inside an isolated schema without touching live `public` data:

```bash
node infrastructure/scripts/db-backup-verify.mjs verify backups/vyaparos-<TIMESTAMP>.vyaparbackup.json.gz
```

For full disaster recovery onto a target database:

```bash
CONFIRM_RESTORE=YES TARGET_DATABASE_URL="postgresql://..." ./infrastructure/scripts/restore.sh backups/vyaparos-<TIMESTAMP>.vyaparbackup.json.gz
```

---

## 7. Post-Deployment Smoke-Test Checklist

1. **Liveness & DB Pool Readiness**
   ```bash
   curl -fsS https://app.yourdomain.com.np/api/v1/health
   curl -fsS https://app.yourdomain.com.np/api/v1/ready
   ```
   Both must return HTTP `200` with `"status": "ok"` and `"database": "connected"`.
2. **Supabase PostgREST Lockdown Check**
   ```bash
   curl -i "https://<PROJECT_REF>.supabase.co/rest/v1/Invoice?select=*" \
     -H "apikey: <SUPABASE_ANON_KEY>"
   ```
   Must return `401` / `42501 permission denied for table Invoice`.
3. **Email OTP & 2-Step Registration Check**
   - Open `https://app.yourdomain.com.np/register` (or **Settings → Email & Gmail OTP** to configure/test `smtp.gmail.com:465` live via UI) → request 6-digit registration OTP → confirm bilingual OTP email arrives within seconds, verifies cleanly, and provisions your Nepal Chart of Accounts + OpenStreetMap branch pin.
4. **New Pasal Quick-Launch & Catalog Import Check**
   - From **Dashboard** or **Inventory**, test **Load 10 Kirana Items** (`POST /api/v1/products/starter-pack`), **Import CSV** (`POST /api/v1/products/bulk-import`), or **Barcode Labels** and verify **Accounting → Financial Statements** remains 100% balanced (`Trial Balance: Balanced`).
5. **Compliance Mode Check**
   - Unless official eSewa/Khalti/Fonepay merchant keys (`PAYMENT_MODE=live`) and IRD CBMS certification (`IRD_CBMS_MODE=live`) are configured, verify printed invoices display `TAX INVOICE (NOT IRD-CBMS CERTIFIED)` as required by Nepal Inland Revenue guidelines.
