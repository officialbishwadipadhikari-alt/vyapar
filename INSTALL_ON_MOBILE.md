# Install VyaparOS on your phone

Both websites are **installable PWAs**: once installed they open in their own window
(no browser address bar), get a home-screen icon, launch faster, and the shell still
loads when the phone is offline.

There are two ways to install — a temporary link you can use **right now**, and a
permanent deployment (a PWA stays bound to the URL you installed it from, so re-install
if the URL ever changes).

---

## A. Install right now (live link, valid while this workspace is running)

**Open this on your phone:**

| App | URL |
| --- | --- |
| 🏪 **Shopkeeper app** (POS · ERP) | `https://cage-beverage-recommended-arguments.trycloudflare.com/app/seller/` |
| 🛒 **Customer app** (marketplace) | `https://cage-beverage-recommended-arguments.trycloudflare.com/app/customer/` |
| Hub (both links) | `https://cage-beverage-recommended-arguments.trycloudflare.com/` |

Login (owner): **`ram@himalayankirana.com.np`** / **`Vyapar@2083`**
Cashier: `sita@himalayankirana.com.np` / `Vyapar@2083`

### Android — Chrome / Edge / Brave
1. Open the link above (wait for the VyaparOS screen).
2. Tap the **⋮** menu → **Install app** (older Chrome: *Add to Home screen*).
3. Confirm → the icon appears in your app drawer / home screen.
   Chrome sometimes shows an install banner at the bottom instead — tap **Install**.

### iPhone / iPad — Safari (must be Safari, not Chrome on iOS)
1. Open the link in **Safari**.
2. Tap the **Share** button (square with ↑).
3. Scroll → **Add to Home Screen** → **Add**.

### Desktop (optional)
Chrome/Edge: the **install icon** (monitor-with-arrow) in the address bar → **Install**.

### What "installed" gives you
* own window, no browser UI, own icon/splash;
* app shortcuts (long-press the icon on Android): **POS Billing**, **Orders**, **Digital Khata**;
* instant repeat launches and an offline shell (offline amber banner → “Back online” when the network returns);
* live data needs the internet — billing continues offline through the IndexedDB outbox and syncs when you reconnect.

### ⚠️ About this link
It is a temporary Cloudflare tunnel to this sandbox. It works for real testing today, but
it **stops working when this workspace shuts down** — the installed icon will then only
show the cached offline shell. Use option B for a permanent app.

---

## B. Install permanently (one-time, ~5 minutes)

The app shell needs a public HTTPS address; the data already lives in Supabase.

1. **Publish the websites** (choose one):
   * **GitHub Pages** — push the repo, Settings → Pages → Source *GitHub Actions*, add a
     repository variable `VITE_API_BASE_URL=https://<api-host>/api/v1`. See
     `.github/workflows/deploy-pages.yml`.
   * **Netlify / Vercel** — import the repo; `netlify.toml` / `vercel.json` are ready.
   * **Single container** — deploy `infrastructure/docker/Dockerfile.api`; that one URL
     serves the hub, `/app/seller/`, `/app/customer/` **and** the API (no CORS setup).
2. **Deploy the API** (unless you chose the single container): Render / Railway / Fly / VPS
   using the same Dockerfile, with `DATABASE_URL`, `DIRECT_URL`, the three JWT/OTP secrets
   and `CORS_ORIGINS=https://<your-site-origin>`.
3. Open the new `https://…/app/seller/` on your phone → install exactly as in section A.

No rebuild needed to point an already-installed app at a different API: append
`?api=https://<api-host>/api/v1` once — the choice is remembered on the device.

---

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
