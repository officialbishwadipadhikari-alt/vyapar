import React, { useEffect, useRef, useState } from "react";
import { BrowserMultiFormatReader } from "@zxing/browser";
import { Camera, Barcode } from "lucide-react";
import { Modal } from "./CommonUI";

const SAMPLE_BARCODES = [
  { code: "8904001000025", label: "Jira Masino Rice 5kg" },
  { code: "8904001000049", label: "Dhara Mustard Oil 1L" },
  { code: "8904001000063", label: "Wai Wai Carton (30 pcs)" },
  { code: "8904001000087", label: "Ilam Gold Tea 500g" },
];

export function BarcodeScannerModal({
  open,
  onClose,
  onDetected,
}: {
  open: boolean;
  onClose: () => void;
  onDetected: (barcode: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualBarcode, setManualBarcode] = useState("");

  useEffect(() => {
    if (!open) return;
    setCameraError(null);
    const reader = new BrowserMultiFormatReader();
    let controls: { stop: () => void } | null = null;
    let active = true;

    if (videoRef.current && typeof navigator.mediaDevices?.getUserMedia === "function") {
      reader
        .decodeFromVideoDevice(undefined, videoRef.current, (result) => {
          if (result && active) {
            onDetected(result.getText());
            onClose();
          }
        })
        .then((c) => {
          controls = c;
        })
        .catch(() => {
          if (active) {
            setCameraError(
              "Camera stream unavailable or permission denied in this browser. Use USB/Keyboard scanner or select a barcode below."
            );
          }
        });
    } else {
      setCameraError("Camera API unavailable in current environment. Use manual or USB scanner input below.");
    }

    return () => {
      active = false;
      controls?.stop();
    };
  }, [open, onClose, onDetected]);

  return (
    <Modal open={open} onClose={onClose} title="Scan Product Barcode (Camera / USB Scanner)">
      <div className="space-y-4">
        <div className="relative overflow-hidden rounded-lg border border-slate-300 bg-slate-900 aspect-video flex items-center justify-center">
          <video ref={videoRef} className="h-full w-full object-cover" muted playsInline />
          {cameraError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-900/90 p-4 text-center text-xs text-slate-200">
              <Camera className="h-7 w-7 text-slate-400 mb-2" />
              <p>{cameraError}</p>
            </div>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (manualBarcode.trim()) {
              onDetected(manualBarcode.trim());
              setManualBarcode("");
              onClose();
            }
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            autoFocus
            value={manualBarcode}
            onChange={(e) => setManualBarcode(e.target.value)}
            placeholder="Scan with USB reader or type EAN-13 barcode..."
            className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-600 focus:outline-none"
          />
          <button
            type="submit"
            className="rounded-lg bg-brand-600 px-4 py-2 text-xs font-medium text-white hover:bg-brand-700"
          >
            Add Item
          </button>
        </form>

        <div>
          <p className="text-xs font-medium text-slate-500 mb-2">Quick Counter Barcode Test (No Webcam Needed):</p>
          <div className="grid grid-cols-2 gap-2">
            {SAMPLE_BARCODES.map((b) => (
              <button
                key={b.code}
                type="button"
                onClick={() => {
                  onDetected(b.code);
                  onClose();
                }}
                className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-left text-xs hover:border-brand-500 hover:bg-brand-50"
              >
                <Barcode className="h-4 w-4 text-brand-600 shrink-0" />
                <div className="truncate">
                  <div className="font-medium text-slate-800 truncate">{b.label}</div>
                  <div className="font-mono text-[11px] text-slate-500">{b.code}</div>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}
