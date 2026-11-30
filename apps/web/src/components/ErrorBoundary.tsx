import React from "react";

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : "Unexpected application error",
    };
  }

  override render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-red-100 text-red-700 font-bold text-lg">
            !
          </div>
          <div>
            <h1 className="text-base font-bold text-slate-900">
              Something went wrong / प्राविधिक समस्या देखियो
            </h1>
            <p className="mt-1 text-xs text-slate-600">
              Your offline POS outbox and database records remain safe. Please reload the workspace.
            </p>
            {this.state.message && (
              <p className="mt-2 rounded bg-slate-100 px-2.5 py-1.5 font-mono text-[11px] text-slate-700 break-words">
                {this.state.message}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="min-h-[44px] w-full rounded-lg bg-brand-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-brand-700"
          >
            Reload Workspace / पुनः लोड गर्नुहोस्
          </button>
        </div>
      </div>
    );
  }
}

export function ServiceWorkerUpdateBanner() {
  const [waitingWorker, setWaitingWorker] = React.useState<ServiceWorker | null>(null);

  React.useEffect(() => {
    if (!("serviceWorker" in navigator) || !import.meta.env.PROD) return;

    let refreshing = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });

    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL || "/"}sw.js`)
      .then((reg) => {
        if (reg.waiting) {
          setWaitingWorker(reg.waiting);
        }
        reg.addEventListener("updatefound", () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener("statechange", () => {
            if (installing.state === "installed" && navigator.serviceWorker.controller) {
              setWaitingWorker(installing);
            }
          });
        });
      })
      .catch(() => undefined);
  }, []);

  if (!waitingWorker) return null;

  return (
    <div className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-4 sm:max-w-sm z-50 rounded-xl border border-brand-300 bg-slate-900 p-3.5 text-white shadow-xl flex items-center justify-between gap-3">
      <div className="text-xs">
        <p className="font-semibold">Update Ready / नयाँ संस्करण उपलब्ध छ</p>
        <p className="text-slate-300 text-[11px]">Reload to apply the latest VyaparOS improvements.</p>
      </div>
      <button
        type="button"
        onClick={() => waitingWorker.postMessage({ type: "SKIP_WAITING" })}
        className="min-h-[40px] shrink-0 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-400"
      >
        Update
      </button>
    </div>
  );
}
