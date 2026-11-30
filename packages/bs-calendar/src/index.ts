/**
 * @vyaparos/bs-calendar
 * Verified Bikram Sambat (BS) <-> Gregorian (AD) Calendar Engine for Nepal (2070 BS – 2090 BS)
 *
 * Authoritative rule:
 * - Always store UTC/Gregorian ISO timestamps in the database.
 * - Derive BS dates, Nepali month names, Nepali numerals, and Nepal Fiscal Years deterministically.
 */

export interface BsDate {
  year: number;
  month: number; // 1 = Baisakh ... 12 = Chaitra
  day: number;   // 1 .. 32
}

export interface NepalFiscalYear {
  code: string;        // e.g. "2083/84"
  nepaliLabel: string; // e.g. "आ.व. २०८३/८४"
  startBs: BsDate;     // Shrawan 1 of startYear
  endBs: BsDate;       // Last day of Ashadh of startYear + 1
  startAd: Date;
  endAd: Date;
}

export const BS_MONTHS_EN = [
  "Baisakh",
  "Jestha",
  "Ashadh",
  "Shrawan",
  "Bhadra",
  "Ashwin",
  "Kartik",
  "Mangsir",
  "Poush",
  "Magh",
  "Falgun",
  "Chaitra",
] as const;

export const BS_MONTHS_NE = [
  "बैशाख",
  "जेठ",
  "असार",
  "साउन",
  "भदौ",
  "असोज",
  "कार्तिक",
  "मंसिर",
  "पुस",
  "माघ",
  "फागुन",
  "चैत",
] as const;

const NEPALI_DIGITS = ["०", "१", "२", "३", "४", "५", "६", "७", "८", "९"] as const;

/**
 * Verified days per month for Bikram Sambat years 2070 – 2090.
 * Anchor: 2070-01-01 BS === 2013-04-14 AD (UTC midnight date-only reference).
 * Verified milestones:
 * - 2080-01-01 BS === 2023-04-14 AD
 * - 2081-01-01 BS === 2024-04-13 AD
 * - 2082-01-01 BS === 2025-04-14 AD
 * - 2083-01-01 BS === 2026-04-14 AD
 * - 2083-08-13 BS === 2026-11-29 AD
 */
export const BS_CALENDAR_DATA: Record<number, readonly [number, number, number, number, number, number, number, number, number, number, number, number]> = {
  2070: [31, 31, 31, 32, 31, 31, 29, 30, 30, 29, 30, 30], // 365 -> 2014-04-14
  2071: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30], // 365 -> 2015-04-14
  2072: [31, 32, 31, 32, 31, 30, 30, 29, 30, 29, 30, 30], // 365 -> 2016-04-13 (2016 leap)
  2073: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 31], // 366 -> 2017-04-14
  2074: [31, 31, 31, 32, 31, 31, 30, 29, 30, 29, 30, 30], // 365 -> 2018-04-14
  2075: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30], // 365 -> 2019-04-14
  2076: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 30], // 365 -> 2020-04-13 (2020 leap)
  2077: [31, 32, 31, 32, 31, 30, 30, 30, 29, 30, 29, 31], // 366 -> 2021-04-14
  2078: [31, 31, 31, 32, 31, 31, 30, 29, 30, 29, 30, 30], // 365 -> 2022-04-14
  2079: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30], // 365 -> 2023-04-14
  2080: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 30], // 365 -> 2024-04-13 (2024 leap)
  2081: [31, 32, 31, 32, 31, 30, 30, 30, 29, 30, 29, 31], // 366 -> 2025-04-14
  2082: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30], // 365 -> 2026-04-14
  2083: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30], // 365 -> 2027-04-14
  2084: [31, 31, 32, 31, 31, 30, 30, 30, 29, 30, 30, 30], // 365 -> 2028-04-13 (2028 leap)
  2085: [31, 32, 31, 32, 30, 31, 30, 30, 29, 30, 30, 30], // 366 -> 2029-04-14
  2086: [30, 32, 31, 32, 31, 30, 30, 30, 29, 30, 30, 30], // 365 -> 2030-04-14
  2087: [31, 31, 32, 31, 31, 31, 30, 30, 29, 30, 30, 30], // 366 -> 2031-04-15
  2088: [30, 31, 32, 32, 30, 31, 30, 30, 29, 30, 30, 30], // 365 -> 2032-04-14
  2089: [30, 32, 31, 32, 31, 30, 30, 30, 29, 30, 30, 30], // 365 -> 2033-04-14
  2090: [30, 32, 31, 32, 31, 30, 30, 30, 29, 30, 30, 30], // 365 -> 2034-04-14
};

const ANCHOR_BS_YEAR = 2070;
const ANCHOR_AD_UTC = Date.UTC(2013, 3, 14); // 2013-04-14T00:00:00Z
const MS_PER_DAY = 86_400_000;
const KATHMANDU_OFFSET_MS = (5 * 60 + 45) * 60 * 1000; // UTC+05:45

export function toNepaliDigits(input: string | number): string {
  return String(input).replace(/[0-9]/g, (d) => NEPALI_DIGITS[Number(d)] ?? d);
}

export function fromNepaliDigits(input: string): string {
  return input.replace(/[०-९]/g, (ch) => {
    const idx = NEPALI_DIGITS.indexOf(ch as (typeof NEPALI_DIGITS)[number]);
    return idx >= 0 ? String(idx) : ch;
  });
}

export function getDaysInBsMonth(year: number, month: number): number {
  const yearData = BS_CALENDAR_DATA[year];
  if (!yearData || month < 1 || month > 12) {
    throw new RangeError(`Unsupported BS year/month: ${year}-${month}`);
  }
  return yearData[month - 1]!;
}

export function isValidBsDate(bs: BsDate): boolean {
  const yearData = BS_CALENDAR_DATA[bs.year];
  if (!yearData) return false;
  if (!Number.isInteger(bs.month) || bs.month < 1 || bs.month > 12) return false;
  const maxDay = yearData[bs.month - 1]!;
  return Number.isInteger(bs.day) && bs.day >= 1 && bs.day <= maxDay;
}

/**
 * Extracts calendar Y-M-D in Asia/Kathmandu timezone (+05:45) so timestamps near midnight
 * resolve to the exact local Nepali business date.
 */
export function toKathmanduDateParts(input: Date | string | number): { year: number; month: number; day: number } {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) {
    throw new RangeError("Invalid Gregorian date provided to toKathmanduDateParts");
  }
  // If passed a pure YYYY-MM-DD date string, preserve exact calendar components:
  if (typeof input === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input)) {
    const [y, m, day] = input.split("-").map(Number);
    return { year: y!, month: m!, day: day! };
  }
  const ktm = new Date(d.getTime() + KATHMANDU_OFFSET_MS);
  return {
    year: ktm.getUTCFullYear(),
    month: ktm.getUTCMonth() + 1,
    day: ktm.getUTCDate(),
  };
}

/**
 * Converts a Gregorian Date / ISO string to Bikram Sambat (BsDate).
 */
export function adToBs(input: Date | string | number): BsDate {
  const { year, month, day } = toKathmanduDateParts(input);
  const targetUtc = Date.UTC(year, month - 1, day);
  let remainingDays = Math.floor((targetUtc - ANCHOR_AD_UTC) / MS_PER_DAY);

  if (remainingDays < 0) {
    throw new RangeError(`Gregorian date ${year}-${month}-${day} precedes supported BS range (2070-01-01 BS)`);
  }

  for (let bsYear = ANCHOR_BS_YEAR; bsYear <= 2090; bsYear++) {
    const months = BS_CALENDAR_DATA[bsYear]!;
    for (let mIdx = 0; mIdx < 12; mIdx++) {
      const mDays = months[mIdx]!;
      if (remainingDays < mDays) {
        return {
          year: bsYear,
          month: mIdx + 1,
          day: remainingDays + 1,
        };
      }
      remainingDays -= mDays;
    }
  }

  throw new RangeError(`Gregorian date ${year}-${month}-${day} exceeds supported BS range (2090-12-30 BS)`);
}

/**
 * Converts a Bikram Sambat date to a Gregorian UTC midnight Date (`YYYY-MM-DDT00:00:00.000Z`).
 */
export function bsToAd(bs: BsDate): Date {
  if (!isValidBsDate(bs)) {
    throw new RangeError(`Invalid Bikram Sambat date: ${bs.year}-${bs.month}-${bs.day}`);
  }

  let totalDays = 0;
  for (let y = ANCHOR_BS_YEAR; y < bs.year; y++) {
    const months = BS_CALENDAR_DATA[y]!;
    for (const d of months) totalDays += d;
  }
  const currentMonths = BS_CALENDAR_DATA[bs.year]!;
  for (let m = 0; m < bs.month - 1; m++) {
    totalDays += currentMonths[m]!;
  }
  totalDays += bs.day - 1;

  return new Date(ANCHOR_AD_UTC + totalDays * MS_PER_DAY);
}

export function parseBsString(bsStr: string): BsDate {
  const normalized = fromNepaliDigits(bsStr.trim());
  const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(normalized);
  if (!match) {
    throw new RangeError(`Invalid BS date string format: ${bsStr}. Expected YYYY-MM-DD`);
  }
  const bs: BsDate = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
  if (!isValidBsDate(bs)) {
    throw new RangeError(`Out-of-range BS date: ${bsStr}`);
  }
  return bs;
}

export function formatBsDate(
  bsOrAd: BsDate | Date | string | number,
  options: {
    locale?: "en" | "ne";
    format?: "iso" | "short" | "long";
    nepaliDigits?: boolean;
  } = {}
): string {
  const bs: BsDate =
    typeof bsOrAd === "object" && bsOrAd !== null && "year" in bsOrAd && "month" in bsOrAd && "day" in bsOrAd
      ? bsOrAd
      : adToBs(bsOrAd);

  const locale = options.locale ?? "en";
  const fmt = options.format ?? "short";
  const useNepaliDigits = options.nepaliDigits ?? locale === "ne";

  const yyyy = String(bs.year);
  const mm = String(bs.month).padStart(2, "0");
  const dd = String(bs.day).padStart(2, "0");

  let result: string;
  if (fmt === "iso") {
    result = `${yyyy}-${mm}-${dd}`;
  } else if (fmt === "long") {
    const monthName = locale === "ne" ? BS_MONTHS_NE[bs.month - 1] : BS_MONTHS_EN[bs.month - 1];
    result = locale === "ne" ? `${yyyy} ${monthName} ${bs.day}` : `${bs.day} ${monthName} ${yyyy} BS`;
  } else {
    const monthName = locale === "ne" ? BS_MONTHS_NE[bs.month - 1] : BS_MONTHS_EN[bs.month - 1];
    result = `${monthName} ${bs.day}, ${yyyy}`;
  }

  return useNepaliDigits ? toNepaliDigits(result) : result;
}

/**
 * Computes the Nepal Fiscal Year (Shrawan 1 to Ashadh end) for any Gregorian or BS date.
 */
export function getNepalFiscalYear(input: Date | string | number | BsDate = new Date()): NepalFiscalYear {
  const bs: BsDate =
    typeof input === "object" && input !== null && "year" in input
      ? input
      : adToBs(input);

  const startYear = bs.month >= 4 ? bs.year : bs.year - 1;
  const endYear = startYear + 1;
  const shortEnd = String(endYear % 100).padStart(2, "0");
  const code = `${startYear}/${shortEnd}`;

  const startBs: BsDate = { year: startYear, month: 4, day: 1 }; // Shrawan 1
  const ashadhDays = getDaysInBsMonth(endYear, 3);
  const endBs: BsDate = { year: endYear, month: 3, day: ashadhDays }; // End of Ashadh

  return {
    code,
    nepaliLabel: `आ.व. ${toNepaliDigits(code)}`,
    startBs,
    endBs,
    startAd: bsToAd(startBs),
    endAd: bsToAd(endBs),
  };
}
