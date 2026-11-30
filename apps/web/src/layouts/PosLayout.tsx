import React from "react";
import { Link, Outlet } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { ArrowLeft, Volume2, VolumeX, Wifi, WifiOff } from "lucide-react";
import { formatBsDate } from "@vyaparos/bs-calendar";
import { offlineDb, syncPendingOutbox } from "../offline/db";
import { useAppStore } from "../stores/appStore";

export function PosLayout() {
  const organizations = useAppStore((s) => s.organizations);
  const activeOrgId = useAppStore((s) => s.activeOrganizationId);
  const activeBranchId = useAppStore((s) => s.activeBranchId);
  const setActiveBranch = useAppStore((s) => s.setActiveBranch);
  const soundboxEnabled = useAppStore((s) => s.soundboxEnabled);
  const toggleSoundbox = useAppStore((s) => s.toggleSoundbox);
  const simulatedOffline = useAppStore((s) => s.simulatedOffline);
  const setSimulatedOffline = useAppStore((s) => s.setSimulatedOffline);
  const addToast = useAppStore((s) => s.addToast);

  const activeOrg = organizations.find((o) => o.id === activeOrgId) ?? organizations[0];
  const branches = activeOrg?.branches ?? [];

  const pendingCount =
    useLiveQuery(
      () =>
        activeOrgId
          ? offlineDb.outbox
              .where("status")
              .equals("PENDING")
              .filter((op) => op.organizationId === activeOrgId)
              .count()
          : 0,
      [activeOrgId]
    ) ?? 0;

  async function toggleNetworkMode() {
    const next = !simulatedOffline;
    setSimulatedOffline(next);
    if (!next) {
      const res = await syncPendingOutbox();
      addToast({
        type: "success",
        title: "POS Reconnected",
        message: res.syncedCount > 0 ? `Synced ${res.syncedCount} offline bills to server.` : "Ready for live billing.",
      });
    } else {
      addToast({
        type: "warning",
        title: "POS Offline Billing Active",
        message: "Bills will save locally to IndexedDB and sync automatically when reconnected.",
      });
    }
  }

  return (
    <div className="flex h-screen flex-col bg-slate-100 text-slate-900 overflow-hidden">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-slate-200 bg-slate-900 px-4 text-white no-print">
        <div className="flex items-center gap-3">
          <Link
            to="/dashboard"
            className="inline-flex items-center gap-1.5 rounded-md bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Dashboard</span>
          </Link>
          <span className="text-sm font-bold tracking-tight">VyaparOS Counter POS</span>
          <span className="hidden md:inline text-xs text-slate-400">
            • {formatBsDate(new Date(), { locale: "en", format: "long", nepaliDigits: false })}
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          {branches.length > 0 && (
            <select
              value={activeBranchId ?? ""}
              onChange={(e) => setActiveBranch(e.target.value)}
              className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-white"
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          )}

          <button
            onClick={toggleSoundbox}
            title="Toggle Payment Soundbox Audio"
            className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium ${
              soundboxEnabled ? "bg-brand-600 text-white" : "bg-slate-800 text-slate-400"
            }`}
          >
            {soundboxEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">Soundbox</span>
          </button>

          <button
            onClick={toggleNetworkMode}
            className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium ${
              simulatedOffline ? "bg-amber-500 text-slate-950" : "bg-emerald-600 text-white"
            }`}
          >
            {simulatedOffline ? <WifiOff className="h-3.5 w-3.5" /> : <Wifi className="h-3.5 w-3.5" />}
            <span>
              {simulatedOffline ? "Offline Queue" : "Online"}
              {pendingCount > 0 ? ` (${pendingCount})` : ""}
            </span>
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-hidden">
        <Outlet />
      </div>
    </div>
  );
}
