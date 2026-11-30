import "./styles/index.css";
import "leaflet/dist/leaflet.css";
import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, HashRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App } from "./App";
import { ToastViewport } from "./components/CommonUI";
import { AppErrorBoundary, ServiceWorkerUpdateBanner } from "./components/ErrorBoundary";
import { currentSyncInterval } from "./os/powerSync";

// Static hosts without SPA rewrites (Supabase Storage, GitHub Pages) use hash
// routing so every deep link works; server-hosted deployments keep clean URLs.
const Router = import.meta.env.VITE_HASH_ROUTER === "true" ? HashRouter : BrowserRouter;

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5_000,
      retry: 1,
      // Live cross-website sync: Customer Website (:5173) and Shopkeeper Website
      // (:5174) share this backend, so panels revalidate automatically. The cadence
      // is adaptive (see os/powerSync.ts): 8s while the operator is actively working,
      // 25s idle, 60s deep-idle, paused when the tab is hidden, and 3× slower on
      // low battery — live data without burning the battery or the fan.
      refetchOnWindowFocus: true,
      refetchInterval: () => currentSyncInterval(),
      refetchIntervalInBackground: false,
      // Keep previous data on screen while revalidating so nothing "flashes".
      placeholderData: (previous: unknown) => previous,
    },
  },
});

/** Retire the pre-React boot splash once the shell has actually painted. */
function dismissBootSplash() {
  const splash = document.getElementById("boot-splash");
  if (!splash) return;
  splash.classList.add("boot-splash--hide");
  window.setTimeout(() => splash.remove(), 220);
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <Router>
          <App />
          <ToastViewport />
          <ServiceWorkerUpdateBanner />
        </Router>
      </QueryClientProvider>
    </AppErrorBoundary>
  </React.StrictMode>
);

requestAnimationFrame(() => requestAnimationFrame(dismissBootSplash));

// Safety net: never let the splash outlive a slow first paint.
window.setTimeout(dismissBootSplash, 2500);
