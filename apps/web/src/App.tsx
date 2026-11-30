import React, { Suspense, lazy, useEffect } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { getPortalMode } from "./config/portals";
import { useAppStore } from "./stores/appStore";
import { CommandPalette } from "./os/CommandPalette";
import { ConnectionBanner } from "./os/ConnectionBanner";

// ---------------------------------------------------------------------------
// Route-level code splitting: each workspace is its own chunk, so first paint
// only ships what the current screen needs. Fewer parsed bytes = faster start
// and a cooler device on long shifts.
// ---------------------------------------------------------------------------
const BusinessLayout = lazy(() =>
  import("./layouts/BusinessLayout").then((m) => ({ default: m.BusinessLayout }))
);
const PosLayout = lazy(() => import("./layouts/PosLayout").then((m) => ({ default: m.PosLayout })));
const SuperAdminLayout = lazy(() =>
  import("./layouts/SuperAdminLayout").then((m) => ({ default: m.SuperAdminLayout }))
);
const AuthPage = lazy(() => import("./pages/AuthPage").then((m) => ({ default: m.AuthPage })));
const DashboardPage = lazy(() =>
  import("./pages/DashboardPage").then((m) => ({ default: m.DashboardPage }))
);
const LauncherPage = lazy(() =>
  import("./os/LauncherPage").then((m) => ({ default: m.LauncherPage }))
);
const PosPage = lazy(() => import("./pages/PosPage").then((m) => ({ default: m.PosPage })));
const SalesPage = lazy(() => import("./pages/SalesPage").then((m) => ({ default: m.SalesPage })));
const InventoryPage = lazy(() =>
  import("./pages/InventoryPage").then((m) => ({ default: m.InventoryPage }))
);
const PurchasesPage = lazy(() =>
  import("./pages/PurchasesAndSuppliersPage").then((m) => ({ default: m.PurchasesPage }))
);
const SuppliersPage = lazy(() =>
  import("./pages/PurchasesAndSuppliersPage").then((m) => ({ default: m.SuppliersPage }))
);
const CustomersPage = lazy(() =>
  import("./pages/KhataAndCustomersPage").then((m) => ({ default: m.CustomersPage }))
);
const KhataPage = lazy(() =>
  import("./pages/KhataAndCustomersPage").then((m) => ({ default: m.KhataPage }))
);
const AccountingPage = lazy(() =>
  import("./pages/AccountingPage").then((m) => ({ default: m.AccountingPage }))
);
const CashPage = lazy(() =>
  import("./pages/CashExpensesChequesPage").then((m) => ({ default: m.CashPage }))
);
const ExpensesPage = lazy(() =>
  import("./pages/CashExpensesChequesPage").then((m) => ({ default: m.ExpensesPage }))
);
const ChequesPage = lazy(() =>
  import("./pages/CashExpensesChequesPage").then((m) => ({ default: m.ChequesPage }))
);
const WholesalePage = lazy(() =>
  import("./pages/WholesaleOrdersLicensesPage").then((m) => ({ default: m.WholesalePage }))
);
const OrdersPage = lazy(() =>
  import("./pages/WholesaleOrdersLicensesPage").then((m) => ({ default: m.OrdersPage }))
);
const LicensesPage = lazy(() =>
  import("./pages/WholesaleOrdersLicensesPage").then((m) => ({ default: m.LicensesPage }))
);
const ReportsPage = lazy(() =>
  import("./pages/ReportsNotificationsSettingsAdminPage").then((m) => ({ default: m.ReportsPage }))
);
const NotificationsPage = lazy(() =>
  import("./pages/ReportsNotificationsSettingsAdminPage").then((m) => ({
    default: m.NotificationsPage,
  }))
);
const SettingsPage = lazy(() =>
  import("./pages/ReportsNotificationsSettingsAdminPage").then((m) => ({ default: m.SettingsPage }))
);
const SuperAdminPage = lazy(() =>
  import("./pages/ReportsNotificationsSettingsAdminPage").then((m) => ({ default: m.SuperAdminPage }))
);
const CustomerStorefrontPage = lazy(() =>
  import("./pages/CustomerStorefrontPage").then((m) => ({ default: m.CustomerStorefrontPage }))
);
const StoreDirectoryPage = lazy(() =>
  import("./pages/CustomerStorefrontPage").then((m) => ({ default: m.StoreDirectoryPage }))
);

/** Lightweight, layout-stable loading state (no spinner jank, no CLS). */
function RouteFallback() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 text-slate-500">
      <Loader2 className="h-5 w-5 animate-spin text-brand-600" />
      <span className="text-xs font-medium">Loading workspace…</span>
    </div>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Suspense fallback={<RouteFallback />}>{children}</Suspense>
      <CommandPalette />
      <ConnectionBanner />
    </>
  );
}

function RequireSellerAuth({ children }: { children: React.ReactNode }) {
  const accessToken = useAppStore((s) => s.accessToken);
  const portalMode = getPortalMode();
  if (!accessToken) {
    return <Navigate to={portalMode === "seller" ? "/login" : "/seller/login"} replace />;
  }
  return <>{children}</>;
}

function SellerHomeRedirect() {
  const accessToken = useAppStore((s) => s.accessToken);
  return <Navigate to={accessToken ? "/launcher" : "/login"} replace />;
}

export function App() {
  const portalMode = getPortalMode();

  useEffect(() => {
    if (portalMode === "customer") {
      document.title = "VyaparMart Nepal — Local Online Shopping & Express Delivery";
    } else if (portalMode === "seller") {
      document.title = "VyaparOS Seller Center — Shopkeeper POS, Online Billing & ERP";
    }
  }, [portalMode]);

  // ==========================================================================
  // WEBSITE 1: STANDALONE CUSTOMER MARKETPLACE & STOREFRONT (:5173)
  // ==========================================================================
  if (portalMode === "customer") {
    return (
      <Shell>
      <Routes>
        <Route path="/" element={<StoreDirectoryPage />} />
        <Route path="/store" element={<StoreDirectoryPage />} />
        <Route path="/store/:slug" element={<CustomerStorefrontPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Shell>
    );
  }

  // ==========================================================================
  // WEBSITE 2: STANDALONE SHOPKEEPER / SELLER CENTER ERP (:5174)
  // ==========================================================================
  if (portalMode === "seller") {
    return (
      <Shell>
      <Routes>
        <Route path="/" element={<SellerHomeRedirect />} />
        <Route path="/login" element={<AuthPage />} />
        <Route path="/seller/login" element={<AuthPage />} />
        <Route path="/auth" element={<AuthPage />} />
        <Route path="/register" element={<AuthPage />} />
        <Route path="/seller/register" element={<AuthPage />} />
        <Route path="/seller" element={<SellerHomeRedirect />} />

        {/* Dedicated Full-Screen Shopkeeper Counter POS Layout */}
        <Route
          path="/pos"
          element={
            <RequireSellerAuth>
              <PosLayout />
            </RequireSellerAuth>
          }
        >
          <Route index element={<PosPage />} />
        </Route>

        {/* Isolated Platform Super Admin Portal */}
        <Route
          path="/admin"
          element={
            <RequireSellerAuth>
              <SuperAdminLayout />
            </RequireSellerAuth>
          }
        >
          <Route index element={<SuperAdminPage />} />
        </Route>

        {/* Shopkeeper / Seller Center Operational ERP Workspace */}
        <Route
          element={
            <RequireSellerAuth>
              <BusinessLayout />
            </RequireSellerAuth>
          }
        >
          <Route path="/launcher" element={<LauncherPage />} />
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/sales" element={<SalesPage />} />
          <Route path="/inventory" element={<InventoryPage />} />
          <Route path="/purchases" element={<PurchasesPage />} />
          <Route path="/suppliers" element={<SuppliersPage />} />
          <Route path="/khata" element={<KhataPage />} />
          <Route path="/customers" element={<CustomersPage />} />
          <Route path="/accounting" element={<AccountingPage />} />
          <Route path="/cash" element={<CashPage />} />
          <Route path="/expenses" element={<ExpensesPage />} />
          <Route path="/cheques" element={<ChequesPage />} />
          <Route path="/wholesale" element={<WholesalePage />} />
          <Route path="/orders" element={<OrdersPage />} />
          <Route path="/licenses" element={<LicensesPage />} />
          <Route path="/reports" element={<ReportsPage />} />
          <Route path="/notifications" element={<NotificationsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
        </Route>

        <Route path="*" element={<SellerHomeRedirect />} />
      </Routes>
      </Shell>
    );
  }

  // ==========================================================================
  // FALLBACK UNIFIED MODE (if run without separate ports)
  // ==========================================================================
  return (
    <Shell>
    <Routes>
      <Route path="/" element={<StoreDirectoryPage />} />
      <Route path="/store" element={<StoreDirectoryPage />} />
      <Route path="/store/:slug" element={<CustomerStorefrontPage />} />

      <Route path="/seller/login" element={<AuthPage />} />
      <Route path="/seller/register" element={<AuthPage />} />
      <Route path="/login" element={<AuthPage />} />
      <Route path="/auth" element={<AuthPage />} />
      <Route path="/register" element={<AuthPage />} />
      <Route
        path="/seller"
        element={
          <RequireSellerAuth>
            <Navigate to="/dashboard" replace />
          </RequireSellerAuth>
        }
      />

      <Route
        path="/pos"
        element={
          <RequireSellerAuth>
            <PosLayout />
          </RequireSellerAuth>
        }
      >
        <Route index element={<PosPage />} />
      </Route>

      <Route
        path="/admin"
        element={
          <RequireSellerAuth>
            <SuperAdminLayout />
          </RequireSellerAuth>
        }
      >
        <Route index element={<SuperAdminPage />} />
      </Route>

      <Route
        element={
          <RequireSellerAuth>
            <BusinessLayout />
          </RequireSellerAuth>
        }
      >
        <Route path="/launcher" element={<LauncherPage />} />
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/sales" element={<SalesPage />} />
        <Route path="/inventory" element={<InventoryPage />} />
        <Route path="/purchases" element={<PurchasesPage />} />
        <Route path="/suppliers" element={<SuppliersPage />} />
        <Route path="/khata" element={<KhataPage />} />
        <Route path="/customers" element={<CustomersPage />} />
        <Route path="/accounting" element={<AccountingPage />} />
        <Route path="/cash" element={<CashPage />} />
        <Route path="/expenses" element={<ExpensesPage />} />
        <Route path="/cheques" element={<ChequesPage />} />
        <Route path="/wholesale" element={<WholesalePage />} />
        <Route path="/orders" element={<OrdersPage />} />
        <Route path="/licenses" element={<LicensesPage />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="/settings" element={<SettingsPage />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Shell>
  );
}
