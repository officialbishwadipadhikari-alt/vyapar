import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowRight,
  BarChart3,
  Bell,
  BookOpen,
  Calculator,
  ChevronsUpDown,
  Command,
  ExternalLink,
  FileBadge,
  Languages,
  LayoutDashboard,
  LayoutGrid,
  Package,
  Plus,
  Receipt,
  Scale,
  Search,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Store,
  SunMoon,
  Truck,
  Users,
  Wallet,
} from "lucide-react";
import { getCustomerWebsiteUrl, getPortalMode } from "../config/portals";
import { useAppStore } from "../stores/appStore";
import type { Permission } from "@vyaparos/types";

interface CommandItem {
  id: string;
  label: string;
  hint?: string;
  group: "Go to" | "Actions" | "System";
  icon: React.ComponentType<{ className?: string }>;
  run: () => void;
  keywords?: string;
  gate?: Permission;
}

const OPEN_EVENT = "vyapar:open-command-palette";

export function openCommandPalette() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

function fuzzyScore(query: string, target: string): number {
  if (!query) return 1;
  const q = query.toLowerCase();
  const t = target.toLowerCase();
  if (t.includes(q)) return 100 - t.indexOf(q);
  // subsequence match keeps "inv" → "Inventory" working
  let qi = 0;
  let score = 0;
  for (let i = 0; i < t.length && qi < q.length; i += 1) {
    if (t[i] === q[qi]) {
      qi += 1;
      score += 1;
    }
  }
  return qi === q.length ? score : 0;
}

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const can = useAppStore((s) => s.can);
  const setLocale = useAppStore((s) => s.setLocale);
  const toggleCalendarMode = useAppStore((s) => s.toggleCalendarMode);
  const locale = useAppStore((s) => s.locale);

  const close = useCallback(() => {
    setOpen(false);
    setQuery("");
    setCursor(0);
  }, []);

  const go = useCallback(
    (path: string) => {
      close();
      navigate(path);
    },
    [close, navigate]
  );

  const commands = useMemo<CommandItem[]>(() => {
    const nav: Array<[string, string, React.ComponentType<{ className?: string }>, Permission]> = [
      ["/launcher", "Launcher / Desktop", LayoutGrid, "orders:read"],
      ["/dashboard", "Dashboard", LayoutDashboard, "dashboard:read"],
      ["/pos", "POS Counter (New Sale)", ShoppingCart, "pos:operate"],
      ["/orders", "Online Orders & Billing", ShoppingBag, "orders:read"],
      ["/sales", "Sales & Invoices", Receipt, "sales:read"],
      ["/inventory", "Inventory & Stock", Package, "inventory:read"],
      ["/purchases", "Purchases", Truck, "purchases:read"],
      ["/suppliers", "Suppliers", Store, "suppliers:read"],
      ["/wholesale", "B2B Wholesale", Scale, "wholesale:read"],
      ["/khata", "Digital Khata", BookOpen, "khata:read"],
      ["/customers", "Customers & Reviews", Users, "customers:read"],
      ["/accounting", "Accounting", Calculator, "accounting:read"],
      ["/cash", "Cash & Galla", Wallet, "cash:read"],
      ["/reports", "Reports", BarChart3, "reports:read"],
      ["/licenses", "Licenses & Compliance", FileBadge, "licenses:read"],
      ["/notifications", "Notification Center", Bell, "dashboard:read"],
      ["/settings", "Settings", Settings, "settings:read"],
    ];

    const items: CommandItem[] = nav
      .filter(([, , , gate]) => can(gate))
      .map(([path, label, icon, gate]) => ({
        id: `nav:${path}`,
        label,
        group: "Go to" as const,
        icon,
        gate,
        keywords: path,
        run: () => go(path),
      }));

    items.push(
      {
        id: "action:new-order-bill",
        label: "Billing desk — review new online orders",
        hint: "Orders",
        group: "Actions",
        icon: ShoppingBag,
        gate: "orders:read",
        keywords: "bill vat invoice print",
        run: () => go("/orders"),
      },
      {
        id: "action:new-product",
        label: "Add a product / adjust stock",
        group: "Actions",
        icon: Plus,
        gate: "inventory:write",
        keywords: "sku price stock csv starter pack",
        run: () => go("/inventory"),
      },
      {
        id: "action:review-replies",
        label: "Reply to customer reviews",
        group: "Actions",
        icon: Users,
        gate: "customers:read",
        keywords: "review trust score rating",
        run: () => go("/customers?tab=reviews"),
      },
      {
        id: "action:khata",
        label: "Collect Khata payment",
        group: "Actions",
        icon: Wallet,
        gate: "khata:read",
        keywords: "udharo udhaaro credit ledger",
        run: () => go("/khata"),
      },
      {
        id: "system:customer-site",
        label: "Open Customer Website ↗",
        hint: ":5173",
        group: "System",
        icon: ExternalLink,
        keywords: "storefront shop online marketplace",
        run: () => {
          close();
          window.open(getCustomerWebsiteUrl(), "_blank", "noopener");
        },
      },
      {
        id: "system:language",
        label: locale === "en" ? "Switch language to नेपाली" : "Switch language to English",
        group: "System",
        icon: Languages,
        run: () => {
          setLocale(locale === "en" ? "ne" : "en");
          close();
        },
      },
      {
        id: "system:calendar",
        label: "Toggle Bikram Sambat / Gregorian dates",
        group: "System",
        icon: SunMoon,
        run: () => {
          toggleCalendarMode();
          close();
        },
      }
    );

    return items;
  }, [can, close, go, locale, setLocale, toggleCalendarMode]);

  const results = useMemo(() => {
    const scored = commands
      .map((cmd) => ({
        cmd,
        score: Math.max(
          fuzzyScore(query, cmd.label),
          cmd.keywords ? fuzzyScore(query, cmd.keywords) * 0.8 : 0
        ),
      }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 24)
      .map((r) => r.cmd);
    return scored;
  }, [commands, query]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const isPaletteCombo = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k";
      if (isPaletteCombo) {
        e.preventDefault();
        setOpen((prev) => !prev);
        return;
      }
      if (e.key === "Escape") setOpen(false);
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_EVENT, onOpen);
    };
  }, []);

  useEffect(() => {
    if (open) {
      const id = window.setTimeout(() => inputRef.current?.focus(), 30);
      return () => window.clearTimeout(id);
    }
  }, [open]);

  useEffect(() => setCursor(0), [query]);

  // The palette is a shopkeeper power tool; the consumer storefront keeps a
  // distraction-free shell (no seller routes can leak onto :5173).
  if (!open || getPortalMode() === "customer") return null;

  const grouped = results.reduce<Record<string, CommandItem[]>>((acc, item) => {
    (acc[item.group] ??= []).push(item);
    return acc;
  }, {});

  const onListKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setCursor((c) => Math.min(c + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setCursor((c) => Math.max(c - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      results[cursor]?.run();
    }
  };

  let flatIndex = -1;

  return (
    <div
      className="os-overlay fixed inset-0 z-[90] flex items-start justify-center px-3 pt-[12vh] sm:pt-[16vh]"
      onClick={close}
      role="presentation"
    >
      <div
        className="os-pop w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200 bg-white/95 shadow-2xl backdrop-blur-xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
      >
        <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-slate-400" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onListKeyDown}
            placeholder="Search apps, actions, customers, bills…"
            className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
          <kbd className="hidden shrink-0 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500 sm:block">
            ESC
          </kbd>
        </div>

        <div ref={listRef} className="max-h-[52vh] overflow-y-auto overscroll-contain p-2">
          {results.length === 0 && (
            <p className="px-3 py-8 text-center text-xs text-slate-500">
              Nothing matched “{query}”. Try “bill”, “khata”, “stock” or “review”.
            </p>
          )}

          {Object.entries(grouped).map(([group, items]) => (
            <div key={group} className="mb-1.5">
              <div className="px-2.5 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                {group}
              </div>
              {items.map((item) => {
                flatIndex += 1;
                const active = flatIndex === cursor;
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    onMouseEnter={() => setCursor(flatIndex)}
                    onClick={item.run}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                      active ? "bg-brand-50 text-brand-800" : "text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <Icon className={`h-4 w-4 shrink-0 ${active ? "text-brand-700" : "text-slate-400"}`} />
                    <span className="min-w-0 flex-1 truncate font-medium">{item.label}</span>
                    {item.hint && (
                      <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500">
                        {item.hint}
                      </span>
                    )}
                    <ArrowRight
                      className={`h-3.5 w-3.5 shrink-0 ${active ? "opacity-100" : "opacity-0"}`}
                    />
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50/80 px-4 py-2 text-[10px] font-medium text-slate-500">
          <span className="inline-flex items-center gap-1.5">
            <ChevronsUpDown className="h-3 w-3" /> ↑↓ navigate · ↵ open
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Command className="h-3 w-3" /> K toggles this palette anywhere
          </span>
        </div>
      </div>
    </div>
  );
}
