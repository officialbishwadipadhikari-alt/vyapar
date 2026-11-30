/**
 * VyaparOS — Adaptive Power Sync
 * ---------------------------------------------------------------------------
 * The two public websites talk to one backend, so panels must stay live — but
 * polling the database every 8 s forever drains phone batteries and spins fans.
 *
 * This scheduler replaces the fixed interval with a tiered, event-driven one:
 *
 *   active      8 s    for 45 s after any input (typing, tap, scroll)
 *   idle       25 s    after 2 min without input
 *   deep       60 s    after 10 min without input
 *   dormant  paused    document hidden (tab/app in background)
 *   saver    ×3 slower when the device reports battery < 25 % and discharging
 *
 * Everything is driven by passive DOM events + a single 15 s timer that is
 * cleared while hidden, so the tab costs ~0 CPU when nobody is looking at it.
 */
import { useSyncExternalStore } from "react";

export type SyncTier = "active" | "idle" | "deep" | "dormant";

export type SyncPreference = "auto" | "live" | "eco" | "paused";

const PREF_KEY = "vyaparos.sync-preference";

function readPreference(): SyncPreference {
  if (typeof localStorage === "undefined") return "auto";
  const raw = localStorage.getItem(PREF_KEY);
  return raw === "live" || raw === "eco" || raw === "paused" ? raw : "auto";
}

let preference: SyncPreference = readPreference();

export function setSyncPreference(next: SyncPreference) {
  preference = next;
  try {
    localStorage.setItem(PREF_KEY, next);
  } catch {
    /* private mode — keep in memory */
  }
  publish();
}

export function getSyncPreference(): SyncPreference {
  return preference;
}

export interface PowerState {
  tier: SyncTier;
  intervalMs: number | false;
  hidden: boolean;
  online: boolean;
  batteryLevel: number | null;
  batteryCharging: boolean;
  saverMode: boolean;
  preference: SyncPreference;
}

const ACTIVE_WINDOW_MS = 45_000;
const IDLE_AFTER_MS = 120_000;
const DEEP_AFTER_MS = 600_000;

const BASE_INTERVAL: Record<Exclude<SyncTier, "dormant">, number> = {
  active: 8_000,
  idle: 25_000,
  deep: 60_000,
};

let lastInteraction = Date.now();
let hidden = typeof document !== "undefined" ? document.hidden : false;
let online = typeof navigator !== "undefined" ? navigator.onLine : true;
let batteryLevel: number | null = null;
let batteryCharging = true;
let state: PowerState = compute();
let ticker: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<() => void>();

function saverActive() {
  return batteryLevel !== null && batteryLevel <= 0.25 && !batteryCharging;
}

function compute(): PowerState {
  const idleFor = Date.now() - lastInteraction;
  let tier: SyncTier = "active";
  if (hidden) tier = "dormant";
  else if (idleFor > DEEP_AFTER_MS) tier = "deep";
  else if (idleFor > IDLE_AFTER_MS) tier = "idle";

  const saver = saverActive();

  // Manual OS-level override chosen from the launcher power widget.
  let intervalMs: number | false =
    tier === "dormant" ? false : BASE_INTERVAL[tier] * (saver ? 3 : 1);
  if (preference === "paused") intervalMs = false;
  else if (preference === "live") intervalMs = hidden ? false : 8_000;
  else if (preference === "eco") intervalMs = hidden ? false : 45_000;

  return {
    tier,
    intervalMs,
    hidden,
    online,
    batteryLevel,
    batteryCharging,
    saverMode: saver,
    preference,
  };
}

function publish() {
  const next = compute();
  const changed =
    next.preference !== state.preference ||
    next.tier !== state.tier ||
    next.intervalMs !== state.intervalMs ||
    next.online !== state.online ||
    next.batteryLevel !== state.batteryLevel ||
    next.batteryCharging !== state.batteryCharging;
  state = next;
  if (changed) listeners.forEach((l) => l());
}

function markInteraction() {
  lastInteraction = Date.now();
  if (state.tier !== "active" && !hidden) publish();
}

function startTicker() {
  if (ticker || typeof window === "undefined") return;
  // One cheap timer, only while the tab is visible, to re-evaluate the tier.
  ticker = setInterval(() => {
    if (typeof document !== "undefined" && document.hidden) return;
    publish();
  }, 15_000);
}

function stopTicker() {
  if (ticker) {
    clearInterval(ticker);
    ticker = null;
  }
}

if (typeof window !== "undefined") {
  const opts = { passive: true } as AddEventListenerOptions;
  window.addEventListener("pointerdown", markInteraction, opts);
  window.addEventListener("keydown", markInteraction, opts);
  window.addEventListener("touchstart", markInteraction, opts);
  window.addEventListener("wheel", markInteraction, opts);
  window.addEventListener("scroll", markInteraction, opts);

  window.addEventListener("online", () => {
    online = true;
    markInteraction();
    publish();
  });
  window.addEventListener("offline", () => {
    online = false;
    publish();
  });

  document.addEventListener("visibilitychange", () => {
    hidden = document.hidden;
    if (hidden) {
      stopTicker();
    } else {
      // Returning to the tab is an implicit "I want fresh data" signal.
      lastInteraction = Date.now();
      startTicker();
    }
    publish();
  });

  type BatteryLike = {
    level: number;
    charging: boolean;
    addEventListener: (t: string, cb: () => void) => void;
  };
  const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryLike> };
  nav
    .getBattery?.()
    .then((battery) => {
      const sync = () => {
        batteryLevel = battery.level;
        batteryCharging = battery.charging;
        publish();
      };
      sync();
      battery.addEventListener("levelchange", sync);
      battery.addEventListener("chargingchange", sync);
    })
    .catch(() => undefined);

  startTicker();
}

/** Interval for React Query `refetchInterval` — recomputed on every tick. */
export function currentSyncInterval(): number | false {
  const next = compute();
  if (
    next.tier !== state.tier ||
    next.intervalMs !== state.intervalMs ||
    next.hidden !== state.hidden
  ) {
    state = next;
  }
  return next.intervalMs;
}

export function getPowerState(): PowerState {
  return state;
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Reactive power/sync status for the system tray widgets. */
export function usePowerState(): PowerState {
  return useSyncExternalStore(subscribe, getPowerState, getPowerState);
}

/** Human label for the tray chip. */
export function describeTier(state: PowerState): string {
  if (!state.online) return "Offline";
  if (state.preference === "paused") return "Paused";
  if (state.preference === "live") return "Live mode";
  if (state.preference === "eco") return "Eco mode";
  if (state.saverMode) return "Power saver";
  switch (state.tier) {
    case "active":
      return "Live";
    case "idle":
      return "Eco";
    case "deep":
      return "Deep eco";
    default:
      return "Paused";
  }
}
