import React from "react";
import { AlertCircle, CheckCircle2, Info, Loader2, PackageOpen, X } from "lucide-react";
import { useAppStore } from "../stores/appStore";

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-slate-600">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function KpiCard({
  label,
  value,
  subtext,
  icon,
  tone = "default",
  onClick,
}: {
  label: string;
  value: string | number;
  subtext?: string;
  icon?: React.ReactNode;
  tone?: "default" | "positive" | "warning" | "danger" | "brand";
  onClick?: () => void;
}) {
  const borderTone =
    tone === "positive"
      ? "border-emerald-200 bg-white"
      : tone === "warning"
      ? "border-amber-200 bg-white"
      : tone === "danger"
      ? "border-red-200 bg-white"
      : tone === "brand"
      ? "border-brand-100 bg-brand-50/40"
      : "border-slate-200 bg-white";

  return (
    <div
      onClick={onClick}
      className={`rounded-lg border p-4 transition-colors ${borderTone} ${
        onClick ? "cursor-pointer hover:border-brand-500" : ""
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="text-xs font-medium uppercase tracking-wider text-slate-500">{label}</span>
        {icon && <span className="text-slate-400">{icon}</span>}
      </div>
      <div className="mt-2 text-lg font-semibold text-slate-900 tabular-nums sm:text-xl">{value}</div>
      {subtext && <div className="mt-1 text-xs text-slate-500">{subtext}</div>}
    </div>
  );
}

export function StatusBadge({
  status,
  label,
}: {
  status: string;
  label?: string;
}) {
  const s = status.toUpperCase();
  let classes = "bg-slate-100 text-slate-700 border-slate-200";
  if (["PAID", "ACTIVE", "CLEARED", "COMPLETED", "APPLIED", "BALANCED", "COLLECTED", "APPROVED", "PUBLISHED", "OPEN"].includes(s)) {
    classes = "bg-emerald-50 text-emerald-700 border-emerald-200";
  } else if (["PARTIAL", "PENDING", "DEPOSITED", "EXPIRING_SOON", "PREPARING", "READY", "CONFIRMED", "PENDING_APPROVAL", "SANDBOX"].includes(s)) {
    classes = "bg-amber-50 text-amber-800 border-amber-200";
  } else if (["UNPAID", "CREDIT", "BOUNCED", "EXPIRED", "REVERSED", "CANCELLED", "CONFLICT", "FAILED", "SUSPENDED"].includes(s)) {
    classes = "bg-red-50 text-red-700 border-red-200";
  }
  return (
    <span className={`inline-flex items-center rounded border px-2 py-0.5 text-xs font-medium ${classes}`}>
      {label ?? status.replace(/_/g, " ")}
    </span>
  );
}

export function LoadingState({ message = "Loading records..." }: { message?: string }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-slate-200 bg-white py-14 text-slate-500">
      <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
      <p className="mt-2.5 text-sm">{message}</p>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
      <div className="rounded-full bg-slate-100 p-3 text-slate-500">
        <PackageOpen className="h-6 w-6" />
      </div>
      <h3 className="mt-3 text-sm font-semibold text-slate-900">{title}</h3>
      <p className="mt-1 max-w-md text-xs text-slate-500">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorBanner({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
      <div className="flex items-center gap-2">
        <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
        <span>{message}</span>
      </div>
      {onRetry && (
        <button
          onClick={onRetry}
          className="rounded border border-red-300 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100"
        >
          Retry
        </button>
      )}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
  maxWidth = "max-w-xl",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  if (!open) return null;
  return (
    <div className="modal-print-root fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
      <div className={`modal-print-scroll w-full ${maxWidth} rounded-xl border border-slate-200 bg-white shadow-xl my-8`}>
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 no-print">
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          <button
            onClick={onClose}
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Close dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="modal-print-scroll max-h-[82vh] overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}

export function ToastViewport() {
  const toasts = useAppStore((s) => s.toasts);
  const removeToast = useAppStore((s) => s.removeToast);

  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 max-w-sm w-full px-4 sm:px-0 no-print">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-3 shadow-md bg-white ${
            t.type === "error"
              ? "border-red-300"
              : t.type === "warning"
              ? "border-amber-300"
              : "border-slate-200"
          }`}
        >
          {t.type === "success" && <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5" />}
          {t.type === "error" && <AlertCircle className="h-4 w-4 shrink-0 text-red-600 mt-0.5" />}
          {(t.type === "info" || t.type === "warning") && (
            <Info className="h-4 w-4 shrink-0 text-brand-600 mt-0.5" />
          )}
          <div className="flex-1 min-w-0">
            <p className="text-xs font-semibold text-slate-900">{t.title}</p>
            {t.message && <p className="mt-0.5 text-xs text-slate-600">{t.message}</p>}
          </div>
          <button onClick={() => removeToast(t.id)} className="text-slate-400 hover:text-slate-600">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
