import React, { useEffect, useState } from "react";
import { BatteryCharging, BatteryLow, Command, Download, Wifi, WifiOff, Zap } from "lucide-react";
import { describeTier, usePowerState } from "./powerSync";
import { openCommandPalette } from "./CommandPalette";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

/** Clock that only wakes once per minute (cheap, no per-second render loop). */
function useMinuteClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout>;
    const schedule = () => {
      const ms = 60_000 - (Date.now() % 60_000) + 40;
      timeout = setTimeout(() => {
        setNow(new Date());
        schedule();
      }, ms);
    };
    schedule();
    return () => clearTimeout(timeout);
  }, []);
  return now;
}

export function SystemTray() {
  const power = usePowerState();
  const now = useMinuteClock();
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  const tierLabel = describeTier(power);
  const tierTone = !power.online
    ? "bg-red-50 text-red-700 border-red-200"
    : power.saverMode
    ? "bg-amber-50 text-amber-800 border-amber-200"
    : power.tier === "active"
    ? "bg-emerald-50 text-emerald-800 border-emerald-200"
    : "bg-slate-50 text-slate-600 border-slate-200";

  return (
    <div className="flex items-center gap-1.5">
      {/* Install as OS app */}
      {installEvent && (
        <button
          onClick={async () => {
            await installEvent.prompt().catch(() => undefined);
            setInstallEvent(null);
          }}
          className="hidden items-center gap-1 rounded-md border border-brand-200 bg-brand-50 px-2 py-1 text-[11px] font-semibold text-brand-800 hover:bg-brand-100 sm:inline-flex"
          title="Install VyaparOS as a desktop / mobile app"
        >
          <Download className="h-3.5 w-3.5" /> Install
        </button>
      )}

      {/* Command palette trigger */}
      <button
        onClick={openCommandPalette}
        className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100"
        title="Command palette (Ctrl/⌘ + K)"
        aria-label="Open command palette"
      >
        <Command className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">K</span>
      </button>

      {/* Power-aware sync chip */}
      <span
        className={`hidden items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold sm:inline-flex ${tierTone}`}
        title={
          power.intervalMs
            ? `Auto-refresh every ${Math.round(Number(power.intervalMs) / 1000)}s (${tierLabel})`
            : "Refresh paused while the app is in the background"
        }
      >
        {power.saverMode ? <BatteryLow className="h-3.5 w-3.5" /> : <Zap className="h-3.5 w-3.5" />}
        {tierLabel}
      </span>

      {/* Connectivity */}
      <span
        className="inline-flex items-center"
        title={power.online ? "Connected" : "Offline — queued sales are kept in IndexedDB"}
      >
        {power.online ? (
          <Wifi className="h-3.5 w-3.5 text-emerald-600" />
        ) : (
          <WifiOff className="h-3.5 w-3.5 text-red-600" />
        )}
      </span>

      {/* Battery (only when the platform exposes it and it matters) */}
      {power.batteryLevel !== null && (power.batteryLevel < 0.5 || power.batteryCharging) && (
        <span
          className={`hidden items-center gap-1 text-[11px] font-semibold md:inline-flex ${
            power.batteryLevel <= 0.2 && !power.batteryCharging ? "text-red-600" : "text-slate-500"
          }`}
          title={power.batteryCharging ? "Charging" : "On battery"}
        >
          <BatteryCharging className="h-3.5 w-3.5" />
          {Math.round(power.batteryLevel * 100)}%
        </span>
      )}

      {/* Live clock */}
      <span className="hidden font-mono text-[11px] font-semibold tabular-nums text-slate-600 lg:inline">
        {now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}
      </span>
    </div>
  );
}
