import { formatBsDate, toNepaliDigits } from "@vyaparos/bs-calendar";
import { formatNPR } from "@vyaparos/shared";
import { translate, type TranslationKey } from "@vyaparos/localization";
import { useAppStore } from "../stores/appStore";

export function useFormatters() {
  const locale = useAppStore((s) => s.locale);
  const calendarMode = useAppStore((s) => s.calendarMode);
  const nepaliDigits = useAppStore((s) => s.nepaliDigits);

  const money = (paisa: number | bigint | null | undefined, compact = false) =>
    formatNPR(paisa, { locale, compact, nepaliDigits });

  const date = (input: Date | string | number | null | undefined, includeTime = false) => {
    if (!input) return "—";
    const d = input instanceof Date ? input : new Date(input);
    if (Number.isNaN(d.getTime())) return "—";
    if (calendarMode === "BS") {
      const bsStr = formatBsDate(d, { locale, format: "short", nepaliDigits });
      if (!includeTime) return `${bsStr} BS`;
      const timeStr = d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
      return `${bsStr} • ${nepaliDigits ? toNepaliDigits(timeStr) : timeStr}`;
    }
    const adStr = d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
    if (!includeTime) return adStr;
    return `${adStr} • ${d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}`;
  };

  const t = (key: TranslationKey) => translate(locale, key);

  return { money, date, t, locale, calendarMode, nepaliDigits };
}

export function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const escapeCsv = (val: string | number) => {
    const s = String(val ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csvContent =
    "\uFEFF" + // UTF-8 BOM so Excel opens Nepali Devanagari characters cleanly!
    [headers.map(escapeCsv).join(","), ...rows.map((r) => r.map(escapeCsv).join(","))].join("\n");

  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function downloadExcelXml(filename: string, sheetName: string, headers: string[], rows: Array<Array<string | number>>) {
  const esc = (v: string | number) =>
    String(v ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

  const headerXml = `<Row>${headers.map((h) => `<Cell><Data ss:Type="String">${esc(h)}</Data></Cell>`).join("")}</Row>`;
  const bodyXml = rows
    .map(
      (r) =>
        `<Row>${r
          .map((c) =>
            typeof c === "number"
              ? `<Cell><Data ss:Type="Number">${c}</Data></Cell>`
              : `<Cell><Data ss:Type="String">${esc(c)}</Data></Cell>`
          )
          .join("")}</Row>`
    )
    .join("");

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Worksheet ss:Name="${esc(sheetName)}">
  <Table>${headerXml}${bodyXml}</Table>
 </Worksheet>
</Workbook>`;

  const blob = new Blob([xml], { type: "application/vnd.ms-excel;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
