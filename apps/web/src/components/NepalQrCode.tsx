import React, { useEffect, useRef, useState } from "react";
import { BrowserQRCodeSvgWriter } from "@zxing/browser";
import { Copy, Check } from "lucide-react";

export function NepalQrCode({
  payload,
  merchantName,
  amountFormatted,
  providerLabel,
  reference,
  size = 184,
  compact = false,
}: {
  payload: string;
  merchantName?: string;
  amountFormatted?: string;
  providerLabel?: string;
  reference?: string;
  size?: number;
  compact?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!containerRef.current || !payload) return;
    containerRef.current.innerHTML = "";
    try {
      const writer = new BrowserQRCodeSvgWriter();
      const svgEl = writer.write(payload, size, size);
      svgEl.setAttribute("viewBox", `0 0 ${size} ${size}`);
      svgEl.style.width = `${size}px`;
      svgEl.style.height = `${size}px`;
      svgEl.style.display = "block";
      containerRef.current.appendChild(svgEl);
    } catch {
      containerRef.current.textContent = payload;
    }
  }, [payload, size]);

  function handleCopy() {
    navigator.clipboard?.writeText(payload).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  if (compact) {
    return (
      <div className="inline-flex flex-col items-center rounded-lg border border-slate-200 bg-white p-2.5">
        <div ref={containerRef} className="bg-white" />
      </div>
    );
  }

  return (
    <div className="rounded-xl border-2 border-slate-800 bg-white p-4 text-center shadow-sm">
      <div className="flex items-center justify-between border-b border-slate-200 pb-2 mb-3 text-xs">
        <span className="font-bold tracking-wide text-slate-900">
          NEPALQR • {providerLabel ?? "DYNAMIC EMVCo"}
        </span>
        <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
          SANDBOX
        </span>
      </div>

      {merchantName && (
        <p className="text-xs font-bold uppercase tracking-wide text-slate-800">{merchantName}</p>
      )}
      {amountFormatted && (
        <p className="mt-0.5 text-base font-extrabold tabular-nums text-brand-700">
          {amountFormatted}
        </p>
      )}

      <div className="my-2.5 flex justify-center">
        <div
          ref={containerRef}
          className="rounded-lg border border-slate-200 bg-white p-2"
          aria-label="Scannable Dynamic NepalQR Code"
        />
      </div>

      {reference && (
        <p className="font-mono text-[11px] font-semibold text-slate-700">Ref: {reference}</p>
      )}

      <div className="mt-2 flex items-center justify-between gap-2 rounded bg-slate-50 px-2.5 py-1.5 text-[10px] text-slate-500 border border-slate-200">
        <span className="truncate font-mono">{payload}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="shrink-0 inline-flex items-center gap-1 font-semibold text-slate-700 hover:text-slate-900"
        >
          {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
          {copied ? "Copied" : "TLV"}
        </button>
      </div>
    </div>
  );
}
