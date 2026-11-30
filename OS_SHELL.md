# VyaparOS — Operating-System Shell, Power & Smoothness Pass

**Branch state:** live on the running stack — Customer Website `:5173`, Shopkeeper Website `:5174`, Platform Hub `:4010`, shared API `:4000`.
**Verification:** `pnpm --filter @vyaparos/web typecheck` ✅ · `vite build` ✅ (route-split chunks) · headless Chromium audit ✅ (desktop / tablet / phone, zero console errors).

---

## 1. It behaves like an OS now

| OS concept | What was built |
|---|---|
| **Boot** | Instant boot splash painted from inline CSS *before* React parses (no white flash), handed over to the app on first frame and removed in ≤ 220 ms. Respects `prefers-reduced-motion`. |
| **Desktop** | New **Launcher** at `/launcher` — the default landing screen after login: greeting header with live widgets (new orders, unread alerts, sync mode), a searchable **app grid** of every module grouped into Sell / Stock / Money / Insight, plus a power-mode dial. |
| **Command palette** | `⌘K` / `Ctrl K` anywhere: fuzzy search across every screen and action (billing desk, add product, reply to reviews, collect Khata, open Customer Website, switch language, BS/AD), keyboard-driven (`↑ ↓ ↵ Esc`). |
| **Notification centre** | The bell is now a live dropdown (severity dots, relative time, **Open** → deep link, mark-all-read) instead of a page jump. Uses the same cache as the pages — no extra network cost. |
| **System tray** | Install-app button, palette trigger, **power-aware sync chip** (Live / Eco / Deep eco / Power saver / Paused), connectivity icon, battery %, and a minute-aligned clock (wakes once per minute, not per second). |
| **Dock** | Phone/tablet bottom dock (Home · POS · Orders · Stock · More) with live pending-order badge, 62 px targets inside the safe area. |
| **Navigation** | Every route opens at the top of its own scroll context, with a 180 ms GPU-only page-enter transition. |
| **Installable** | PWA manifest + service worker (already present) now fronted by the install button; add-to-home-screen runs full-screen like a native app. |

---

## 2. Less power, without losing live data

Polling used to run a flat 8 s on every query, forever. Now `src/os/powerSync.ts` drives React Query with an adaptive cadence:

| State | Trigger | Refresh cadence | vs old |
|---|---|---|---|
| **Active** | any tap / key / scroll | 8 s | 1× |
| **Idle** | 2 min quiet | 25 s | **3.1× fewer requests** |
| **Deep eco** | 10 min quiet | 60 s | **7.5× fewer requests** |
| **Dormant** | tab/app hidden | **paused** | **0 requests** |
| **Power saver** | battery ≤ 25 % & discharging | 3× slower | up to 22× fewer |

Driven by *passive* DOM events plus a single 15 s timer that is **cleared while the tab is hidden** — the background tab costs ~0 CPU. Battery state comes from the event-driven Battery Status API (no polling).

**Manual modes** (launcher dial, persisted in `localStorage`): `Auto · Live (8 s) · Eco (45 s) · Paused` — the header chip and launcher widget both reflect the choice instantly.

Plus: route-level **code splitting** (each workspace is its own chunk: POS 29 kB, Inventory 29 kB, Orders 33 kB, Launcher 8.9 kB gzip-compressed — only what the current screen needs is parsed), map/chart/scanner vendors stay in separate chunks, and `placeholderData` keeps previous data on screen so refreshes never flash.

---

## 3. Super smooth (measured, not claimed)

Headless-Chromium trace during a scripted scroll of the Orders screen (the densest list):

```
avg frame 16.4 ms   worst frame 17 ms   janky frames (>32 ms) 0 / 73
long tasks (PerformanceObserver)        none
DOMContentLoaded                       ~83–127 ms (dev server)
horizontal overflow @390px             0 px
```

Smoothness techniques applied:
- Only `transform` / `opacity` animations (GPU composited, no layout/paint storms).
- `content-visibility: auto` utility for long lists (browser skips off-screen work).
- `useDeferredValue` on the launcher app search so typing never blocks.
- `scroll-behavior: smooth`, `overscroll-behavior: contain`, `touch-action: manipulation`, no 300 ms tap delay.
- Full `prefers-reduced-motion` collapse for every shell animation.
- All heavy overlays use backdrop blur on a composited layer, never on scrolling content.

---

## 4. Completely responsive

Verified at **390 × 844 (phone), 820 × 1180 (tablet), 1440 × 900 (desktop)**:

- **0 px horizontal overflow** on launcher, orders, dashboard and the customer storefront.
- Header reflows instead of colliding: on phones the like-for-like controls (date, language, offline simulator, Customer Store link) move into the drawer’s **quick-controls** strip; on the desktop they return to the status bar.
- Any card containing a data table becomes horizontally swipeable below 900 px (CSS `:has(> table)`), so no table ever clips.
- Dense `grid-cols-3/4` forms collapse to 2 columns below 480 px.
- Dock + safe-area insets keep content clear of the iOS home indicator; nav targets are ≥ 44 px on touch.

Screenshots: `audit-shots/01…13` (login, launcher desktop/tablet/mobile, palette, dashboard, orders desktop/mobile, notification centre, customer desktop/mobile, power-mode eco).

---

## 5. Files added / changed

| File | Purpose |
|---|---|
| `src/os/powerSync.ts` | adaptive sync scheduler + battery/visibility awareness + manual modes |
| `src/os/CommandPalette.tsx` | ⌘K launcher for all screens/actions |
| `src/os/NotificationCenter.tsx` | bell → live notification dropdown |
| `src/os/SystemTray.tsx` | install, palette, sync chip, connectivity, battery, clock |
| `src/os/MobileDock.tsx` | phone/tablet dock with live badges |
| `src/os/LauncherPage.tsx` | OS desktop: app grid, widgets, power dial |
| `src/main.tsx` | adaptive `refetchInterval`, boot-splash handover |
| `src/App.tsx` | route-level code splitting + Suspense + shell + `/launcher` route |
| `src/layouts/BusinessLayout.tsx` | status bar, tray, notification centre, dock, animated routes, scroll reset |
| `src/pages/AuthPage.tsx` | post-login lands on the OS launcher |
| `src/styles/index.css` | boot splash, motion, safe areas, table/overflow responsiveness, reduced motion |
| `index.html` | pre-React boot splash |

---

## 6. Try it

1. Shopkeeper Website → `:5174` → sign in (one-tap demo owner) → you land on the **Launcher**.
2. Press **⌘K / Ctrl K** and type `bill`, `khata`, `stock`, `review`.
3. Click the **bell** → notification centre; click any alert’s **Open**.
4. Use the **Auto / Live / Eco / Paused** dial and watch the header chip change.
5. Shrink the window to phone width → dock appears, tables swipe, header reflows.
6. Customer Website `:5173` keeps its own distraction-free shell with the same smoothness and responsiveness.
