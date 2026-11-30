import React, { useDeferredValue, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  BarChart3,
  BookOpen,
  Calculator,
  ChevronRight,
  Command,
  Cpu,
  ExternalLink,
  FileBadge,
  Landmark,
  LayoutDashboard,
  Package,
  Receipt,
  Scale,
  Search,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Store,
  Truck,
  Users,
  Wallet,
} from "lucide-react";
import { api } from "../services/api";
import { useAppStore } from "../stores/appStore";
import type { Permission } from "@vyaparos/types";
import { useFormatters } from "../lib/exportUtils";
import { getCustomerWebsiteUrl } from "../config/portals";
import {
  describeTier,
  setSyncPreference,
  usePowerState,
  type SyncPreference,
} from "./powerSync";
import { openCommandPalette } from "./CommandPalette";

interface AppTile {
  to: string;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  gate: Permission;
  group: "Sell" | "Stock" | "Money" | "Insight";
  accent?: string;
}

const APPS: AppTile[] = [
  { to: "/pos", label: "Counter POS", description: "Bill a walk-in customer", icon: ShoppingCart, gate: "pos:operate", group: "Sell", accent: "from-brand-600 to-sky-600" },
  { to: "/orders", label: "Online Orders", description: "Pack, OTP handover & VAT bill", icon: ShoppingBag, gate: "orders:read", group: "Sell" },
  { to: "/sales", label: "Sales & Invoices", description: "Receipts, returns, credit notes", icon: Receipt, gate: "sales:read", group: "Sell" },
  { to: "/wholesale", label: "B2B Wholesale", description: "Approve bulk orders & sack split", icon: Scale, gate: "wholesale:read", group: "Sell" },
  { to: "/inventory", label: "Inventory", description: "Stock, prices, CSV import", icon: Package, gate: "inventory:read", group: "Stock" },
  { to: "/purchases", label: "Purchases", description: "Supplier bills & VAT input", icon: Truck, gate: "purchases:read", group: "Stock" },
  { to: "/suppliers", label: "Suppliers", description: "Vendors & payables", icon: Store, gate: "suppliers:read", group: "Stock" },
  { to: "/khata", label: "Digital Khata", description: "Udharo ledger & collections", icon: BookOpen, gate: "khata:read", group: "Money" },
  { to: "/customers", label: "Customers", description: "Profiles, loyalty, reviews", icon: Users, gate: "customers:read", group: "Money" },
  { to: "/accounting", label: "Accounting", description: "Double-entry & statements", icon: Calculator, gate: "accounting:read", group: "Money" },
  { to: "/cash", label: "Cash & Galla", description: "Shifts, daybook, expenses", icon: Wallet, gate: "cash:read", group: "Money" },
  { to: "/cheques", label: "Cheques", description: "Bank instruments & clearance", icon: Landmark, gate: "cheques:read", group: "Money" },
  { to: "/dashboard", label: "Dashboard", description: "KPIs & branch comparison", icon: LayoutDashboard, gate: "dashboard:read", group: "Insight" },
  { to: "/reports", label: "Reports", description: "Cashier, product & stock reports", icon: BarChart3, gate: "reports:read", group: "Insight" },
  { to: "/licenses", label: "Licenses", description: "Renewals & compliance", icon: FileBadge, gate: "licenses:read", group: "Insight" },
  { to: "/settings", label: "Settings", description: "Branches, team, Gmail OTP", icon: Settings, gate: "settings:read", group: "Insight" },
];

const GROUP_LABEL: Record<AppTile["group"], string> = {
  Sell: "Sell & fulfil",
  Stock: "Stock & supply",
  Money: "Money & khata",
  Insight: "Insight & admin",
};

export function LauncherPage() {
  const navigate = useNavigate();
  const can = useAppStore((s) => s.can);
  const user = useAppStore((s) => s.user);
  const organizations = useAppStore((s) => s.organizations);
  const activeOrgId = useAppStore((s) => s.activeOrganizationId);
  const activeOrg = organizations.find((o) => o.id === activeOrgId) ?? organizations[0];
  const { date } = useFormatters();
  const power = usePowerState();
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);

  const { data: orders } = useQuery({
    queryKey: ["pickup-orders", activeOrgId],
    queryFn: () => api.get<Array<{ id: string; status: string; totalAmountPaisa: number }>>("/orders?allBranches=true"),
    enabled: can("orders:read"),
  });

  const { data: notifications } = useQuery({
    queryKey: ["notifications", activeOrgId],
    queryFn: () => api.get<Array<{ id: string; isRead: boolean }>>("/notifications"),
    enabled: can("dashboard:read"),
  });

  const pendingOrders = (orders ?? []).filter((o) => o.status === "PENDING").length;
  const unread = (notifications ?? []).filter((n) => !n.isRead).length;

  const visibleApps = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return APPS.filter((app) => can(app.gate)).filter(
      (app) =>
        !q ||
        app.label.toLowerCase().includes(q) ||
        app.description.toLowerCase().includes(q) ||
        app.to.includes(q)
    );
  }, [can, deferredQuery]);

  const grouped = useMemo(() => {
    const map = new Map<AppTile["group"], AppTile[]>();
    for (const app of visibleApps) {
      const list = map.get(app.group) ?? [];
      list.push(app);
      map.set(app.group, list);
    }
    return [...map.entries()];
  }, [visibleApps]);

  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  return (
    <div className="space-y-5">
      {/* Desktop wallpaper header */}
      <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-slate-900 via-brand-900 to-slate-800 p-5 text-white shadow-lg sm:p-6">
        <div className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-white/10 blur-2xl" />
        <div className="pointer-events-none absolute -bottom-24 left-1/3 h-56 w-56 rounded-full bg-sky-400/20 blur-3xl" />
        <div className="relative flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-white/60">
              VyaparOS · {activeOrg?.role.replace(/_/g, " ") ?? "Business"} workspace
            </p>
            <h1 className="mt-1 truncate text-xl font-bold sm:text-2xl">
              {greeting}, {user?.fullName?.split(" ")[0] ?? "Shopkeeper"}
            </h1>
            <p className="mt-1 text-xs text-white/70">
              {activeOrg?.name} · {date(new Date())} · {powersLabel()}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {can("pos:operate") && (
                <button
                  onClick={() => navigate("/pos")}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-xs font-bold text-brand-900 shadow-sm transition-transform active:scale-[0.98]"
                >
                  <ShoppingCart className="h-4 w-4" /> Open Counter POS
                </button>
              )}
              <button
                onClick={openCommandPalette}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/25 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white backdrop-blur transition-colors hover:bg-white/20"
              >
                <Command className="h-4 w-4" /> Command palette
              </button>
              <a
                href={getCustomerWebsiteUrl()}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/25 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white backdrop-blur transition-colors hover:bg-white/20"
              >
                <ExternalLink className="h-4 w-4" /> Customer store
              </a>
            </div>
          </div>

          {/* Live widgets */}
          <div className="os-widget-row grid w-full gap-2 sm:w-auto sm:min-w-[19rem]">
            <button
              onClick={() => navigate("/orders")}
              className="rounded-xl border border-white/15 bg-white/10 p-2.5 text-left backdrop-blur transition-colors hover:bg-white/15"
            >
              <div className="text-[10px] font-semibold uppercase tracking-wide text-white/60">New orders</div>
              <div className="mt-1 text-lg font-bold tabular-nums">{pendingOrders}</div>
            </button>
            <button
              onClick={() => navigate("/notifications")}
              className="rounded-xl border border-white/15 bg-white/10 p-2.5 text-left backdrop-blur transition-colors hover:bg-white/15"
            >
              <div className="text-[10px] font-semibold uppercase tracking-wide text-white/60">Alerts</div>
              <div className="mt-1 text-lg font-bold tabular-nums">{unread}</div>
            </button>
            <div className="rounded-xl border border-white/15 bg-white/10 p-2.5 backdrop-blur">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-white/60">Sync</div>
              <div className="mt-1 text-sm font-bold">
                {describeTier(power)}
                <span className="ml-1 text-[10px] font-medium text-white/60">
                  {power.intervalMs ? `${Math.round(Number(power.intervalMs) / 1000)}s` : "pause"}
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* App search */}
      <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2">
        <Search className="h-4 w-4 shrink-0 text-slate-400" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Find an app… try “bill”, “khata”, “stock”"
          className="w-full bg-transparent py-1 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
          aria-label="Find an app"
        />
        {query && (
          <button
            onClick={() => setQuery("")}
            className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold text-slate-500 hover:bg-slate-100"
          >
            Clear
          </button>
        )}
      </div>

      {/* Power & sync mode — the OS battery dial */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2">
        <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-600">
          <Cpu className="h-3.5 w-3.5 text-brand-600" />
          <span>
            Auto-refresh: <span className="text-slate-900">{describeTier(power)}</span>
            {power.intervalMs ? ` · every ${Math.round(Number(power.intervalMs) / 1000)}s` : " · paused"}
          </span>
        </div>
        <div className="flex gap-1 rounded-lg bg-slate-100 p-0.5">
          {(
            [
              ["auto", "Auto"],
              ["live", "Live"],
              ["eco", "Eco"],
              ["paused", "Paused"],
            ] as Array<[SyncPreference, string]>
          ).map(([mode, label]) => (
            <button
              key={mode}
              onClick={() => setSyncPreference(mode)}
              className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                power.preference === mode
                  ? "bg-white text-brand-800 shadow-sm"
                  : "text-slate-500 hover:text-slate-800"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* App grid */}
      {grouped.map(([group, apps]) => (
        <section key={group} className="space-y-2">
          <h2 className="px-0.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            {GROUP_LABEL[group]}
          </h2>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
            {apps.map((app) => {
              const Icon = app.icon;
              return (
                <button
                  key={app.to}
                  onClick={() => navigate(app.to)}
                  className="group relative flex items-start gap-2.5 rounded-xl border border-slate-200 bg-white p-3 text-left shadow-sm transition-[transform,box-shadow] duration-150 hover:-translate-y-0.5 hover:border-brand-200 hover:shadow-md active:translate-y-0 active:scale-[0.99]"
                >
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors ${
                      app.accent
                        ? `bg-gradient-to-br ${app.accent} text-white`
                        : "bg-slate-100 text-brand-700 group-hover:bg-brand-50"
                    }`}
                  >
                    <Icon className="h-4.5 w-4.5" />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-xs font-bold text-slate-900">{app.label}</span>
                    <span className="mt-0.5 line-clamp-2 block text-[11px] leading-snug text-slate-500">
                      {app.description}
                    </span>
                  </span>
                  <ChevronRight className="absolute right-2 top-2 h-3.5 w-3.5 text-slate-300 opacity-0 transition-opacity group-hover:opacity-100" />
                </button>
              );
            })}
          </div>
        </section>
      ))}

      {visibleApps.length === 0 && (
        <p className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500">
          No app matches “{query}”.
        </p>
      )}
    </div>
  );

  function powersLabel() {
    if (!power.online) return "offline — bills queue in IndexedDB";
    if (power.saverMode) return "power saver active";
    return `${describeTier(power).toLowerCase()} refresh`;
  }
}
