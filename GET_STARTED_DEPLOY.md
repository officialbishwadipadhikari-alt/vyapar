# Get VyaparOS onto your phone — step by step (no accounts yet)

You need two free accounts: **GitHub** (stores the code) and **Render** (runs the app and
gives you the HTTPS address your phone installs from). Total time ≈ 10 minutes, no card
required on either.

Do **Steps 1–3**, then send me two things and I'll do the rest:
> GitHub username · repo name · fine-grained token

---

## Step 1 — Create the GitHub account (2 min)

1. Open **https://github.com/signup**
2. Enter email → password → username (anything, e.g. `ram-sharma-np`) → verify the code.
3. Choose the **Free** plan.

## Step 2 — Create an empty repository (1 min)

1. Top-right **+** → **New repository**
2. Repository name: **`vyaparos-nepal`**
3. Visibility: **Private** (recommended — it contains business logic)
4. **Do NOT** tick "Add a README", ".gitignore" or a licence — it must stay empty.
5. **Create repository**

## Step 3 — Create a token I can push with (2 min)

1. Click your avatar → **Settings**
2. Left sidebar, bottom → **Developer settings**
3. **Personal access tokens** → **Fine-grained tokens** → **Generate new token**
4. Fill in:
   * **Token name:** `vyaparos-deploy`
   * **Expiration:** 7 days
   * **Repository access:** *Only select repositories* → **`vyaparos-nepal`**
   * **Permissions → Repository permissions → Contents:** **Read and write**
     (Metadata: Read-only is added automatically — leave it)
5. **Generate token** → copy the `github_pat_…` string (it is shown only once).

⚠️ That token can only touch this one repo for 7 days. Revoke it any time at the same
page (or I'll remind you after the push). Never paste a *classic* token with full access.

### What to send me
```
username: <your-github-username>
repo:     vyaparos-nepal
token:    github_pat_xxxxxxxx
```
I'll push the whole project (`main` branch, ~180 files), then you continue with Step 4.

---

## Step 4 — Create the Render service (4 min, after I've pushed)

1. **https://render.com** → **Get Started** → **GitHub** → authorise Render to see
   `vyaparos-nepal` (it asks for repo access — grant it just for that repo).
2. Dashboard → **New +** → **Blueprint**
3. Pick **`vyaparos-nepal`** → Render reads `render.yaml` automatically → **Apply**.
4. Open the new service → **Environment** tab → paste these five values
   (the exact strings are in your project file `apps/api/.env`; run
   `bash infrastructure/scripts/print-render-env.sh` to print them cleanly):

   | Key | Where it comes from |
   | --- | --- |
   | `DATABASE_URL` | Supabase pooler URL (port 6543, `?pgbouncer=true`) |
   | `DIRECT_URL` | Supabase direct URL (port 5432) |
   | `JWT_ACCESS_SECRET` | `apps/api/.env` |
   | `JWT_REFRESH_SECRET` | `apps/api/.env` |
   | `OTP_HMAC_SECRET` | `apps/api/.env` |

   Optional: `CORS_ORIGINS=https://<service>.onrender.com` (not required — the app is
   same-origin there).
5. **Manual Deploy → Deploy latest commit**. First build ≈ 4–6 min (installs deps, builds
   both websites, generates Prisma client, runs migrations).

When it's live:

| URL | What |
| --- | --- |
| `https://<service>.onrender.com/` | hub page |
| `https://<service>.onrender.com/app/seller/` | **Shopkeeper app** |
| `https://<service>.onrender.com/app/customer/` | **Customer app** |
| `https://<service>.onrender.com/api/v1/health` | API health |

> Render's free plan sleeps after ~15 minutes idle; the first visit after that takes
> ~40 s to wake. Data is unaffected — it lives in Supabase.

---

## Step 5 — Install it on the phone (30 s)

**Android (Chrome / Edge / Brave)**
1. Open `https://<service>.onrender.com/app/seller/`
2. **⋮** menu → **Install app** (or *Add to Home screen*) → **Install**

**iPhone / iPad (Safari — not Chrome on iOS)**
1. Open the same URL in **Safari**
2. **Share** (square with ↑) → **Add to Home Screen** → **Add**

Login — owner: `ram@himalayankirana.com.np` / `Vyapar@2083`
Cashier: `sita@himalayankirana.com.np` / `Vyapar@2083`

Repeat for `/app/customer/` if you also want the marketplace app — it installs as a
second, separate icon.

---

## What "installed" means here

* own window (no address bar), own icon and splash screen;
* long-press shortcuts on Android: **POS Billing · Orders · Digital Khata**;
* launches instantly and keeps working offline (amber “Offline” strip → “Back online”);
* billing continues offline into the IndexedDB outbox and syncs when the phone regains
  network; data is served by your live Supabase database.

## If something goes wrong

| Symptom | Cause / fix |
| --- | --- |
| Render build fails on `prisma generate` | Rare on Render; hit **Manual Deploy** again — first build sometimes races the cache. |
| App loads but login says "network error" | `DATABASE_URL` pasted with quotes or missing `?pgbouncer=true`. Use `print-render-env.sh` output verbatim. |
| "Install app" missing on Android | Page must be opened over HTTPS and visited at least twice; reload once. |
| iPhone doesn't offer a standalone app | iOS 16.4+ supports it via Add to Home Screen; older iOS gives a bookmark-style shortcut. |
| Free instance asleep | First request after idle takes ~40 s (Render spins it back up). |

## Alternatives (if you'd rather not use Render)

* **Railway / Fly.io / Koyeb** — same Dockerfile, same five env vars.
* **Vercel + Railway** — `vercel.json` publishes the two websites as static sites; the API
  runs separately and you set `VITE_API_BASE_URL` + `CORS_ORIGINS`.
* **Your own VPS / laptop on Wi-Fi** — `docker compose up -d`, then
  `http://<machine-ip>:4000/app/seller/` (LAN only, no true PWA install without HTTPS).
