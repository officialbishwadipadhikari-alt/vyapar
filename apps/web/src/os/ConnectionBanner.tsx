import React, { useEffect, useState } from "react";
import { CloudOff, Wifi } from "lucide-react";
import { usePowerState } from "./powerSync";

/**
 * OS-level connectivity strip. Shown when the device goes offline (sales keep
 * queueing in IndexedDB) and for a couple of seconds after reconnecting.
 */
export function ConnectionBanner() {
  const { online } = usePowerState();
  const [showRestored, setShowRestored] = useState(false);
  const [wasOffline, setWasOffline] = useState(false);

  useEffect(() => {
    if (!online) {
      setWasOffline(true);
      setShowRestored(false);
      return;
    }
    if (wasOffline) {
      setShowRestored(true);
      const id = window.setTimeout(() => setShowRestored(false), 2600);
      setWasOffline(false);
      return () => window.clearTimeout(id);
    }
  }, [online, wasOffline]);

  if (online && !showRestored) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed inset-x-0 top-0 z-[95] flex items-center justify-center gap-1.5 py-1 text-[11px] font-semibold no-print ${
        online ? "bg-emerald-600 text-white" : "bg-amber-500 text-amber-950"
      }`}
    >
      {online ? (
        <>
          <Wifi className="h-3.5 w-3.5" /> Back online — queued changes are syncing
        </>
      ) : (
        <>
          <CloudOff className="h-3.5 w-3.5" /> Offline — billing keeps working, everything syncs when you reconnect
        </>
      )}
    </div>
  );
}
