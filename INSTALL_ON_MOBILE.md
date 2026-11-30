# Install VyaparOS on your phone

Both websites are **installable PWAs**: once installed they open in their own window
(no browser address bar), get a home-screen icon, launch faster, and the shell still
loads when the phone is offline.

There are two ways to install — a temporary link you can use **right now**, and a
permanent deployment (a PWA stays bound to the URL you installed it from, so re-install
if the URL ever changes).

---

## A. Why there is no temporary link any more

Installing a PWA requires a **stable HTTPS URL**. Quick tunnels (Cloudflare
`trycloudflare.com`, ngrok free, etc.) died within minutes from this environment —
the one I handed out earlier returned **Error 1033** because the tunnel's DNS record is
removed the moment the tunnel drops, and quick tunnels come with *no uptime guarantee*.
A URL that changes — or disappears — cannot be the address you install an app from.

So skip straight to **section B**: it is a one-time ~5 minute step and gives you a URL
that stays put.

---

## B. Install permanently (one-time, ~5 minutes)

### The fastest path — one Render container (API + both apps on one HTTPS URL)

`render.yaml` is committed at the repo root, and `infrastructure/docker/Dockerfile.api`
now builds the API **and** both websites into one image.

1. Push this repository to GitHub (see `DEPLOYMENT_REPORT.md` §5 for the exact commands).
2. Render Dashboard → **New → Blueprint** → pick the repo → **Apply**.
3. In the service's **Environment** tab paste the secrets from `apps/api/.env`:
   `DATABASE_URL`, `DIRECT_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`,
   `OTP_HMAC_SECRET` (and `CORS_ORIGINS=<your Render URL>` if you want it explicit).
4. Wait for the build, then open:
   * `https://<service>.onrender.com/app/seller/` → Shopkeeper app
   * `https://<service>.onrender.com/app/customer/` → Customer app
5. Install on the phone exactly as described in section C.

### Alternative paths

* **GitHub Pages + API elsewhere** — `.github/workflows/deploy-pages.yml` publishes the
  static sites; you still need the API on Render/Railway/Fly and must set
  `VITE_API_BASE_URL` + `CORS_ORIGINS`.
* **Netlify / Vercel** — `netlify.toml` / `vercel.json` are configured the same way.
* **LAN test without any account** — run it on your laptop and open it from the phone on
  the same Wi-Fi:

```bash
docker compose up -d          # or: pnpm --filter @vyaparos/api start (after build:hosted)
# on the phone: http://<laptop-LAN-IP>:4000/app/seller/
```

  This is fine for trying it out, but browsers only offer a *real install* (standalone
  window, offline shell) over **HTTPS** — over plain http you get a plain home-screen
  shortcut.

---

## C. Install steps on the phone

**Android — Chrome / Edge / Brave**
1. Open `https://<your-url>/app/seller/` (or `/app/customer/`).
2. Tap **⋮** → **Install app** (older Chrome: *Add to Home screen*).
3. Confirm → the icon appears in the app drawer / home screen.

**iPhone / iPad — Safari (must be Safari)**
1. Open the same URL in **Safari**.
2. Tap **Share** (square with ↑) → **Add to Home Screen** → **Add**.

**Desktop (optional)** — Chrome/Edge: install icon in the address bar → **Install**.

Login (owner): **`ram@himalayankirana.com.np`** / **`Vyapar@2083`**
Cashier: `sita@himalayankirana.com.np` / `Vyapar@2083`

What "installed" gives you: its own window with no browser bar, an app icon and splash,
long-press shortcuts (POS Billing · Orders · Digital Khata), instant repeat launches, and
an offline shell — billing keeps working offline through the IndexedDB outbox and syncs
when the network returns.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| No “Install app” entry on Android | Must be HTTPS + a service worker + a valid manifest that you loaded at least twice. Reload once, then check ⋮ → Install. |
| iPhone shows only “Add to Home Screen” text | That is the iOS install flow — it works, it just looks different. |
| Installed icon opens the browser | You opened the hub page; install from `/app/seller/` or `/app/customer/` directly. |
| “Offline” banner after installing | Expected without network — the shell loads, live data returns when you reconnect. |
| Want to remove it | Long-press the icon → Uninstall / Remove from Home Screen, then also clear that site’s data in the browser. |

Verified on a Pixel-class emulation over the public HTTPS link: secure context ✔,
`manifest` with 192/512/maskable icons ✔, `display: standalone` ✔, service worker
`activated` with scope `/app/seller/` ✔, sign-in against live Supabase ✔, 0 console errors.
