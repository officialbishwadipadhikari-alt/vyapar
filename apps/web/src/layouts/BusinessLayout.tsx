import React, { useEffect, useMemo, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { getCustomerWebsiteUrl, getPortalMode } from "../config/portals";
import { useLiveQuery } from "dexie-react-hooks";
import {
  BarChart3,
  Bell,
  BookOpen,
  Building2,
  Calculator,
  Calendar,
  FileBadge,
  Landmark,
  Languages,
  LayoutDashboard,
  LayoutGrid,
  LogOut,
  Menu,
  Package,
  Receipt,
  RefreshCw,
  Scale,
  Search,
  Settings,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Store,
  Truck,
  Users,
  Wallet,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { formatBsDate, getNepalFiscalYear } from "@vyaparos/bs-calendar";
import { offlineDb, syncPendingOutbox } from "../offline/db";
import { api } from "../services/api";
import { useFormatters } from "../lib/exportUtils";
import { useAppStore } from "../stores/appStore";
import { MobileDock } from "../os/MobileDock";
import { NotificationCenter } from "../os/NotificationCenter";
import { SystemTray } from "../os/SystemTray";

export function BusinessLayout() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState("");
  const [syncing, setSyncing] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const { t, locale, calendarMode, nepaliDigits } = useFormatters();

  const user = useAppStore((s) => s.user);
  const organizations = useAppStore((s) => s.organizations);
  const activeOrgId = useAppStore((s) => s.activeOrganizationId);
  const activeBranchId = useAppStore((s) => s.activeBranchId);
  const setActiveOrganization = useAppStore((s) => s.setActiveOrganization);
  const setActiveBranch = useAppStore((s) => s.setActiveBranch);
  const setLocale = useAppStore((s) => s.setLocale);
  const toggleCalendarMode = useAppStore((s) => s.toggleCalendarMode);
  const simulatedOffline = useAppStore((s) => s.simulatedOffline);
  const setSimulatedOffline = useAppStore((s) => s.setSimulatedOffline);
  const addToast = useAppStore((s) => s.addToast);
  const logout = useAppStore((s) => s.logout);
  const can = useAppStore((s) => s.can);

  const activeOrg = organizations.find((o) => o.id === activeOrgId) ?? organizations[0];
  const branches = activeOrg?.branches ?? [];

  const pendingOutboxCount =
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

  // Live counters bridging the two websites:
  //  • NEW customer orders / B2B inquiries landing from the Customer Website
  //  • UNREAD notifications raised by customer activity (orders, reviews, Khata QR repayments)
  const { data: liveOrderBadgeRows } = useQuery({
    queryKey: ["pickup-orders", activeOrgId],
    queryFn: () =>
      api.get<Array<{ id: string; status: string }>>("/orders?allBranches=true"),
    enabled: Boolean(activeOrgId) && can("orders:read"),
    refetchInterval: 8_000,
  });

  const { data: liveNotifications } = useQuery({
    queryKey: ["notifications", activeOrgId],
    queryFn: () => api.get<Array<{ id: string; isRead: boolean }>>("/notifications"),
    enabled: Boolean(activeOrgId) && can("dashboard:read"),
    refetchInterval: 8_000,
  });

  const pendingOnlineOrderCount = useMemo(
    () => (liveOrderBadgeRows ?? []).filter((o) => o.status === "PENDING").length,
    [liveOrderBadgeRows]
  );
  const unreadNotificationCount = useMemo(
    () => (liveNotifications ?? []).filter((n) => !n.isRead).length,
    [liveNotifications]
  );

  const today = new Date();
  const fy = getNepalFiscalYear(today);
  const dateDisplay =
    calendarMode === "BS"
      ? `${formatBsDate(today, { locale, format: "long", nepaliDigits })} • FY ${fy.code}`
      : `${today.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })} • FY ${fy.code}`;

  const navGroups: Array<{
    label: string;
    items: Array<{
      to: string;
      icon: React.ComponentType<{ className?: string }>;
      label: string;
      show: boolean;
      highlight?: boolean;
      badge?: number;
    }>;
  }> = [
    {
      label: locale === "ne" ? "मुख्य व्यापार" : "Counter & Sales",
      items: [
        { to: "/launcher", icon: LayoutGrid, label: locale === "ne" ? "लन्चर" : "Launcher", show: true },
        { to: "/dashboard", icon: LayoutDashboard, label: t("nav.dashboard"), show: can("dashboard:read") },
        { to: "/pos", icon: ShoppingCart, label: t("nav.pos"), show: can("pos:operate"), highlight: true },
        { to: "/sales", icon: Receipt, label: t("nav.sales"), show: can("sales:read") },
        { to: "/orders", icon: ShoppingBag, label: t("nav.orders"), show: can("orders:read"), badge: pendingOnlineOrderCount },
      ],
    },
    {
      label: locale === "ne" ? "गोदाम र खरिद" : "Inventory & Supply",
      items: [
        { to: "/inventory", icon: Package, label: t("nav.inventory"), show: can("inventory:read") },
        { to: "/purchases", icon: Truck, label: t("nav.purchases"), show: can("purchases:read") },
        { to: "/suppliers", icon: Store, label: t("nav.suppliers"), show: can("suppliers:read") },
        { to: "/wholesale", icon: Scale, label: t("nav.wholesale"), show: can("wholesale:read") },
      ],
    },
    {
      label: locale === "ne" ? "खाता र लेखा" : "Khata & Finance",
      items: [
        { to: "/khata", icon: BookOpen, label: t("nav.khata"), show: can("khata:read") },
        { to: "/customers", icon: Users, label: t("nav.customers"), show: can("customers:read") },
        { to: "/accounting", icon: Calculator, label: t("nav.accounting"), show: can("accounting:read") },
        { to: "/cash", icon: Wallet, label: t("nav.cash"), show: can("cash:read") },
        { to: "/expenses", icon: Building2, label: t("nav.expenses"), show: can("expenses:read") },
        { to: "/cheques", icon: Landmark, label: t("nav.cheques"), show: can("cheques:read") },
      ],
    },
    {
      label: locale === "ne" ? "प्रतिवेदन र प्रशासन" : "Insights & Admin",
      items: [
        { to: "/reports", icon: BarChart3, label: t("nav.reports"), show: can("reports:read") },
        { to: "/notifications", icon: Bell, label: t("nav.notifications"), show: true, badge: unreadNotificationCount + pendingOutboxCount },
        { to: "/licenses", icon: FileBadge, label: t("nav.licenses"), show: can("licenses:read") },
        { to: "/settings", icon: Settings, label: t("nav.settings"), show: can("settings:read") },
      ],
    },
  ];

  // OS-like navigation: every route opens at the top of its own scroll context.
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "auto" });
  }, [location.pathname]);

  async function handleToggleOffline() {
    const nextOffline = !simulatedOffline;
    setSimulatedOffline(nextOffline);
    if (!nextOffline) {
      setSyncing(true);
      try {
        const res = await syncPendingOutbox();
        if (res.syncedCount > 0 || res.conflictCount > 0) {
          addToast({
            type: res.conflictCount > 0 ? "warning" : "success",
            title: `Offline Sync: ${res.syncedCount} synced`,
            message: res.conflictCount > 0 ? `${res.conflictCount} conflicts need review` : "All queued bills uploaded!",
          });
        } else {
          addToast({ type: "info", title: "Back Online", message: "Connected to VyaparOS server." });
        }
      } finally {
        setSyncing(false);
      }
    } else {
      addToast({
        type: "warning",
        title: "Offline Mode Enabled",
        message: "POS sales will be stored in IndexedDB Outbox until you reconnect.",
      });
    }
  }

  function handleGlobalSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!globalSearch.trim()) return;
    navigate(`/inventory?q=${encodeURIComponent(globalSearch.trim())}`);
  }

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-slate-200 bg-white transition-transform lg:static lg:translate-x-0 no-print ${
          mobileMenuOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-14 items-center justify-between border-b border-slate-200 px-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 font-bold text-white text-sm">
              V
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-bold leading-none text-slate-900">{t("app.name")}</span>
                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-900">
                  Seller
                </span>
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">Shopkeeper & ERP Center</div>
            </div>
          </div>
          <button
            onClick={() => setMobileMenuOpen(false)}
            className="rounded p-1 text-slate-500 hover:bg-slate-100 lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mobile-only system controls (desktop has them in the status bar) */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 px-3 py-2 lg:hidden">
          <button
            onClick={toggleCalendarMode}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700"
          >
            <Calendar className="h-3 w-3 text-brand-600" /> {calendarMode}
          </button>
          <button
            onClick={() => setLocale(locale === "en" ? "ne" : "en")}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700"
          >
            <Languages className="h-3 w-3 text-slate-500" /> {locale === "en" ? "नेपाली" : "EN"}
          </button>
          <button
            onClick={handleToggleOffline}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium ${
              simulatedOffline
                ? "border-amber-300 bg-amber-50 text-amber-800"
                : "border-emerald-200 bg-emerald-50 text-emerald-800"
            }`}
          >
            {simulatedOffline ? <WifiOff className="h-3 w-3" /> : <Wifi className="h-3 w-3" />}
            {simulatedOffline ? "Offline" : "Online"}
            {pendingOutboxCount > 0 ? ` (${pendingOutboxCount})` : ""}
          </button>
          {activeOrg?.slug && (
            <a
              href={getCustomerWebsiteUrl(`/store/${activeOrg.slug}`)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-md border border-brand-200 bg-brand-50 px-2 py-1 text-[11px] font-semibold text-brand-700"
            >
              <ShoppingBag className="h-3 w-3" /> Store ↗
            </a>
          )}
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
          {navGroups.map((group) => {
            const visibleItems = group.items.filter((i) => i.show);
            if (visibleItems.length === 0) return null;
            return (
              <div key={group.label}>
                <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  {group.label}
                </div>
                <div className="space-y-0.5">
                  {visibleItems.map((item) => {
                    const Icon = item.icon;
                    return (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        onClick={() => setMobileMenuOpen(false)}
                        className={({ isActive }) =>
                          `flex items-center justify-between rounded-md px-2.5 py-2 text-xs font-medium transition-colors lg:py-1.5 ${
                            isActive
                              ? "bg-brand-50 text-brand-700 font-semibold"
                              : item.highlight
                              ? "text-brand-700 hover:bg-brand-50/60"
                              : "text-slate-700 hover:bg-slate-100"
                          }`
                        }
                      >
                        <span className="flex items-center gap-2.5">
                          <Icon className="h-4 w-4 shrink-0" />
                          <span>{item.label}</span>
                        </span>
                        {item.badge ? (
                          <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                            {item.badge}
                          </span>
                        ) : null}
                      </NavLink>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {user?.isSuperAdmin && (
            <div className="border-t border-slate-200 pt-3">
              <NavLink
                to="/admin"
                className="flex items-center gap-2.5 rounded-md bg-slate-900 px-2.5 py-2 text-xs font-medium text-white hover:bg-slate-800"
              >
                <ShieldCheck className="h-4 w-4 text-amber-400" />
                <span>{t("nav.superAdmin")} Portal</span>
              </NavLink>
            </div>
          )}
        </nav>

        <div className="border-t border-slate-200 p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-slate-900">{user?.fullName}</p>
              <p className="truncate text-[11px] text-slate-500">
                {activeOrg?.role.replace(/_/g, " ")}
              </p>
            </div>
            <button
              onClick={async () => {
                await api.post("/auth/logout", {}).catch(() => undefined);
                logout();
                navigate(getPortalMode() === "seller" ? "/login" : "/seller/login");
              }}
              title="Sign Out of Seller Center"
              className="rounded-md p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex flex-1 flex-col min-w-0">
        {/* Top Bar — OS status bar */}
        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b border-slate-200 bg-white/95 px-3 backdrop-blur sm:px-4 no-print">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="shrink-0 rounded-md p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>

            {/* Organization Selector */}
            {organizations.length > 1 ? (
              <select
                value={activeOrgId ?? ""}
                onChange={(e) => setActiveOrganization(e.target.value)}
                aria-label="Select organization"
                className="hidden min-w-0 max-w-[10rem] truncate rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-800 md:block lg:max-w-[13rem]"
              >
                {organizations.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            ) : (
              <span className="hidden min-w-0 truncate text-xs font-semibold text-slate-800 md:inline-block md:max-w-[11rem] xl:max-w-[16rem]">
                {locale === "ne" && activeOrg?.nameNe ? activeOrg.nameNe : activeOrg?.name}
              </span>
            )}

            {/* Branch Selector */}
            {branches.length > 0 && (
              <select
                value={activeBranchId ?? ""}
                onChange={(e) => setActiveBranch(e.target.value)}
                aria-label="Select Branch"
                className="min-w-0 max-w-[8.5rem] truncate rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700 focus:border-brand-600 focus:outline-none sm:max-w-[12rem]"
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {locale === "ne" && b.nameNe ? b.nameNe : b.name}
                  </option>
                ))}
              </select>
            )}

            {/* Global Search */}
            <form onSubmit={handleGlobalSearchSubmit} className="relative hidden w-40 items-center lg:flex xl:w-56">
              <Search className="absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                placeholder={t("common.search")}
                className="w-full rounded-md border border-slate-200 bg-slate-50 py-1 pl-8 pr-3 text-xs focus:border-brand-600 focus:bg-white focus:outline-none"
              />
            </form>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {/* Preview Live Public Storefront on Customer Website in New Tab */}
            {activeOrg?.slug && (
              <a
                href={getCustomerWebsiteUrl(`/store/${activeOrg.slug}`)}
                target="_blank"
                rel="noopener noreferrer"
                title="Open Your Public Storefront on the Separate Customer Website"
                className="hidden items-center gap-1.5 whitespace-nowrap rounded-md border border-brand-200 bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-100 2xl:inline-flex"
              >
                <ShoppingBag className="h-3.5 w-3.5" />
                <span>Customer Store ↗</span>
              </a>
            )}

            {/* BS / AD Date Toggle */}
            <button
              onClick={toggleCalendarMode}
              title="Click to switch Bikram Sambat (BS) / Gregorian (AD)"
              className="hidden items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 xl:inline-flex"
            >
              <Calendar className="h-3.5 w-3.5 text-brand-600" />
              <span>{dateDisplay}</span>
            </button>

            {/* EN / नेपाली Language Switcher */}
            <button
              onClick={() => setLocale(locale === "en" ? "ne" : "en")}
              className="hidden items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 2xl:inline-flex"
            >
              <Languages className="h-3.5 w-3.5 text-slate-500" />
              <span>{locale === "en" ? "नेपाली" : "EN"}</span>
            </button>

            {/* Online / Offline Simulator & Outbox Sync */}
            <button
              onClick={handleToggleOffline}
              disabled={syncing}
              title="Toggle Offline Mode to test Dexie IndexedDB billing & outbox synchronization"
              className={`hidden items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 py-1 text-xs font-medium transition-colors sm:inline-flex ${
                simulatedOffline
                  ? "border-amber-300 bg-amber-50 text-amber-800"
                  : "border-emerald-200 bg-emerald-50 text-emerald-800"
              }`}
            >
              {syncing ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : simulatedOffline ? (
                <WifiOff className="h-3.5 w-3.5" />
              ) : (
                <Wifi className="h-3.5 w-3.5" />
              )}
              <span className="hidden md:inline">
                {simulatedOffline ? "Offline" : "Online"}
                {pendingOutboxCount > 0 ? ` (${pendingOutboxCount})` : ""}
              </span>
            </button>

            {/* OS system tray: install, command palette, power-aware sync, clock */}
            <SystemTray />

            {/* Notification centre (bell + live dropdown) */}
            <NotificationCenter enabled={can("dashboard:read")} />
          </div>
        </header>

        <main className="os-dock-spacer flex-1 p-4 sm:p-6 max-w-[1600px] w-full mx-auto">
          {/* Keyed wrapper replays a 180ms GPU-only fade/slide on navigation */}
          <div key={location.pathname} className="os-page-enter">
            <Outlet />
          </div>
        </main>

        {/* Phone / tablet dock */}
        <MobileDock
          onMore={() => setMobileMenuOpen(true)}
          pendingOrders={pendingOnlineOrderCount}
        />
      </div>
    </div>
  );
}
