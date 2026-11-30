import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CheckCheck, ExternalLink, Inbox } from "lucide-react";
import { api } from "../services/api";
import { useAppStore } from "../stores/appStore";

export interface NotificationRow {
  id: string;
  severity: string;
  eventType: string;
  title: string;
  message: string;
  actionUrl?: string | null;
  isRead: boolean;
  createdAt: string;
}

const SEVERITY_DOT: Record<string, string> = {
  INFO: "bg-sky-500",
  SUCCESS: "bg-emerald-500",
  WARNING: "bg-amber-500",
  CRITICAL: "bg-red-600",
};

function relativeTime(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.round(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

/**
 * OS-style notification centre: the bell opens a live panel fed by the same
 * `/notifications` cache the pages use, so there is no extra network cost.
 */
export function NotificationCenter({ enabled }: { enabled: boolean }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const activeOrgId = useAppStore((s) => s.activeOrganizationId);

  const { data: notifications } = useQuery({
    queryKey: ["notifications", activeOrgId],
    queryFn: () => api.get<NotificationRow[]>("/notifications"),
    enabled,
  });

  const rows = notifications ?? [];
  const unread = useMemo(() => rows.filter((n) => !n.isRead), [rows]);
  const recent = useMemo(() => rows.slice(0, 8), [rows]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function openAlert(n: NotificationRow) {
    setOpen(false);
    if (!n.isRead) {
      await api.patch(`/notifications/${n.id}/read`, {}).catch(() => undefined);
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    }
    if (n.actionUrl) navigate(n.actionUrl);
  }

  async function markAllRead() {
    await api.post("/notifications/read-all", {}).catch(() => undefined);
    queryClient.invalidateQueries({ queryKey: ["notifications"] });
  }

  return (
    <div className="relative" ref={wrapRef}>
      <button
        onClick={() => setOpen((v) => !v)}
        className="relative rounded-md p-1.5 text-slate-600 transition-colors hover:bg-slate-100"
        aria-label={`Notification centre${unread.length ? `, ${unread.length} unread` : ""}`}
        aria-expanded={open}
        title="Notification centre"
      >
        <Bell className="h-4 w-4" />
        {unread.length > 0 && (
          <span className="absolute -right-1 -top-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">
            {unread.length > 9 ? "9+" : unread.length}
          </span>
        )}
      </button>

      {open && (
        <div className="os-pop fixed inset-x-2 top-14 z-[80] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-9 sm:w-[22rem]">
          <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
              <Inbox className="h-3.5 w-3.5 text-brand-600" />
              Notifications
              {unread.length > 0 && (
                <span className="rounded-full bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-700">
                  {unread.length} new
                </span>
              )}
            </div>
            {unread.length > 0 && (
              <button
                onClick={markAllRead}
                className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[10px] font-semibold text-brand-700 hover:bg-brand-50"
              >
                <CheckCheck className="h-3 w-3" /> Mark all read
              </button>
            )}
          </div>

          <div className="max-h-[60vh] overflow-y-auto overscroll-contain">
            {recent.length === 0 && (
              <p className="px-3 py-8 text-center text-xs text-slate-500">
                You are all caught up. Customer orders, reviews, Khata QR repayments and B2B inquiries
                appear here instantly.
              </p>
            )}
            {recent.map((n) => (
              <button
                key={n.id}
                onClick={() => openAlert(n)}
                className={`flex w-full items-start gap-2.5 border-b border-slate-100 px-3 py-2.5 text-left transition-colors last:border-0 hover:bg-slate-50 ${
                  n.isRead ? "" : "bg-brand-50/40"
                }`}
              >
                <span
                  className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${
                    n.isRead ? "bg-slate-300" : SEVERITY_DOT[n.severity] ?? "bg-sky-500"
                  }`}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[11px] font-semibold text-slate-900">{n.title}</span>
                  <span className="mt-0.5 line-clamp-2 block text-[11px] leading-snug text-slate-600">
                    {n.message}
                  </span>
                  <span className="mt-1 flex items-center gap-1.5 text-[10px] text-slate-400">
                    {relativeTime(n.createdAt)}
                    {n.actionUrl && (
                      <>
                        <span>·</span>
                        <span className="inline-flex items-center gap-0.5 font-semibold text-brand-700">
                          <ExternalLink className="h-2.5 w-2.5" /> open
                        </span>
                      </>
                    )}
                  </span>
                </span>
              </button>
            ))}
          </div>

          <button
            onClick={() => {
              setOpen(false);
              navigate("/notifications");
            }}
            className="w-full border-t border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
          >
            Open full notification & sync centre →
          </button>
        </div>
      )}
    </div>
  );
}
