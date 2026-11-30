import React from "react";
import { Link, Outlet, useNavigate } from "react-router-dom";
import { ArrowLeft, LogOut, ShieldCheck } from "lucide-react";
import { api } from "../services/api";
import { useAppStore } from "../stores/appStore";

export function SuperAdminLayout() {
  const navigate = useNavigate();
  const user = useAppStore((s) => s.user);
  const logout = useAppStore((s) => s.logout);

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">
      <header className="border-b border-slate-800 bg-slate-950 px-6 py-3 text-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500 text-slate-950">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-sm font-bold">VyaparOS Nepal — Platform Super Admin</h1>
              <p className="text-[11px] text-slate-400">
                Isolated Multi-Tenant SaaS Governance, Plan Quotas & Global Security Audit
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="hidden sm:inline text-xs text-slate-300">{user?.email}</span>
            <Link
              to="/dashboard"
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Store Workspace</span>
            </Link>
            <button
              type="button"
              onClick={async () => {
                await api.post("/auth/logout", {}).catch(() => undefined);
                logout();
                navigate("/login");
              }}
              className="inline-flex items-center gap-1 rounded-md bg-red-600/90 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl p-6">
        <Outlet />
      </main>
    </div>
  );
}
