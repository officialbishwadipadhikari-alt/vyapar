import React from "react";
import { NavLink } from "react-router-dom";
import { LayoutGrid, Menu, Package, ShoppingBag, ShoppingCart } from "lucide-react";
import { useAppStore } from "../stores/appStore";

/**
 * Phone/tablet dock — the "home row" of the OS. Thumb-reachable, safe-area
 * aware, 44 px targets, and it only re-renders on route change.
 */
export function MobileDock({
  onMore,
  pendingOrders,
}: {
  onMore: () => void;
  pendingOrders: number;
}) {
  const can = useAppStore((s) => s.can);

  const items = [
    { to: "/launcher", label: "Home", icon: LayoutGrid, show: true },
    { to: "/pos", label: "POS", icon: ShoppingCart, show: can("pos:operate") },
    { to: "/orders", label: "Orders", icon: ShoppingBag, show: can("orders:read"), badge: pendingOrders },
    { to: "/inventory", label: "Stock", icon: Package, show: can("inventory:read") },
  ].filter((i) => i.show);

  return (
    <nav
      className="os-dock fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur-lg lg:hidden no-print"
      aria-label="Primary"
    >
      <div className="mx-auto flex max-w-lg items-stretch justify-around px-1">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                `relative flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px] font-semibold transition-colors ${
                  isActive ? "text-brand-700" : "text-slate-500 active:text-slate-900"
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <span
                    className={`flex h-7 w-10 items-center justify-center rounded-lg transition-colors ${
                      isActive ? "bg-brand-50" : ""
                    }`}
                  >
                    <Icon className="h-4.5 w-4.5" />
                    {Boolean(item.badge) && item.badge! > 0 && (
                      <span className="absolute right-2 top-1 inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-red-600 px-1 text-[9px] font-bold text-white">
                        {item.badge! > 9 ? "9+" : item.badge}
                      </span>
                    )}
                  </span>
                  {item.label}
                </>
              )}
            </NavLink>
          );
        })}
        <button
          onClick={onMore}
          className="flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px] font-semibold text-slate-500 active:text-slate-900"
          aria-label="More apps"
        >
          <span className="flex h-7 w-10 items-center justify-center rounded-lg">
            <Menu className="h-4.5 w-4.5" />
          </span>
          More
        </button>
      </div>
    </nav>
  );
}
