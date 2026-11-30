import { fromNepaliDigits, toNepaliDigits } from "@vyaparos/bs-calendar";

/**
 * @vyaparos/shared
 * Exact integer-paisa financial utilities & Nepali NPR lakh-crore formatting.
 * NEVER uses JavaScript floating-point multiplication/division for monetary conversions.
 */

export const PAISA_PER_RUPEE = 100;
export const NEPAL_VAT_RATE_BPS = 1300; // 13.00% standard Nepal VAT

/**
 * Parses a human rupee string (e.g. "1,25,450.75", "-500", "रू २५०.५०") into exact integer paisa.
 * Uses pure string parsing — zero floating-point arithmetic.
 */
export function rupeesToPaisa(input: string | number | bigint): number {
  if (typeof input === "bigint") {
    return Number(input);
  }
  if (typeof input === "number") {
    if (!Number.isFinite(input)) throw new RangeError("Invalid monetary number");
    // Convert via fixed 2-decimal string representation to avoid binary float multiplication drift
    return rupeesToPaisa(input.toFixed(2));
  }

  const normalized = fromNepaliDigits(input)
    .replace(/रू|Rs\.?|NPR|,|\s/gi, "")
    .trim();

  if (!normalized || normalized === "-" || normalized === ".") {
    return 0;
  }

  const match = /^([+-])?(\d*)(?:\.(\d{0,4}))?$/.exec(normalized);
  if (!match) {
    throw new RangeError(`Invalid NPR rupee string: "${input}"`);
  }

  const sign = match[1] === "-" ? -1 : 1;
  const wholePart = match[2] ? BigInt(match[2]) : 0n;
  const fracRaw = (match[3] ?? "").padEnd(3, "0"); // 3 digits for half-up rounding on 3rd decimal
  const fracTwo = BigInt(fracRaw.slice(0, 2));
  const thirdDigit = Number(fracRaw[2] ?? "0");
  const roundedFrac = thirdDigit >= 5 ? fracTwo + 1n : fracTwo;

  const totalPaisa = BigInt(sign) * (wholePart * 100n + roundedFrac);
  const num = Number(totalPaisa);
  if (!Number.isSafeInteger(num)) {
    throw new RangeError(`Monetary amount exceeds safe integer paisa range: ${input}`);
  }
  return num;
}

/**
 * Converts integer paisa into a normalized decimal rupee string like "1250.50"
 */
export function paisaToDecimalString(paisa: number | bigint): string {
  const p = typeof paisa === "bigint" ? paisa : BigInt(Math.trunc(paisa));
  const isNeg = p < 0n;
  const abs = isNeg ? -p : p;
  const rupees = abs / 100n;
  const rem = abs % 100n;
  return `${isNeg ? "-" : ""}${rupees.toString()}.${rem.toString().padStart(2, "0")}`;
}

/**
 * Formats integer digits using the South Asian / Nepali grouping system (e.g. 12,34,56,789).
 */
export function formatSouthAsianInteger(digits: string): string {
  if (digits.length <= 3) return digits;
  const lastThree = digits.slice(-3);
  const rest = digits.slice(0, -3);
  const groupedRest = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${groupedRest},${lastThree}`;
}

/**
 * Formats exact integer paisa into Nepali Rupees:
 * - en: "Rs. 1,25,450.00"
 * - ne: "रू १,२५,४५०.००"
 */
export function formatNPR(
  paisa: number | bigint | null | undefined,
  options: {
    locale?: "en" | "ne";
    showDecimals?: boolean;
    compact?: boolean;
    nepaliDigits?: boolean;
  } = {}
): string {
  const safePaisa = paisa == null ? 0n : typeof paisa === "bigint" ? paisa : BigInt(Math.trunc(paisa));
  const locale = options.locale ?? "en";
  const showDecimals = options.showDecimals ?? true;
  const useNepaliDigits = options.nepaliDigits ?? locale === "ne";
  const symbol = locale === "ne" ? "रू" : "Rs.";

  const isNeg = safePaisa < 0n;
  const abs = isNeg ? -safePaisa : safePaisa;
  const rupees = abs / 100n;
  const rem = abs % 100n;

  if (options.compact && rupees >= 10_000_000n) {
    // Crore (1,00,00,000)
    const crores = Number(rupees) / 10_000_000;
    const text = `${isNeg ? "-" : ""}${symbol} ${crores.toFixed(2)} ${locale === "ne" ? "करोड" : "Cr"}`;
    return useNepaliDigits ? toNepaliDigits(text) : text;
  }
  if (options.compact && rupees >= 100_000n) {
    // Lakh (1,00,000)
    const lakhs = Number(rupees) / 100_000;
    const text = `${isNeg ? "-" : ""}${symbol} ${lakhs.toFixed(2)} ${locale === "ne" ? "लाख" : "Lakh"}`;
    return useNepaliDigits ? toNepaliDigits(text) : text;
  }

  const groupedRupees = formatSouthAsianInteger(rupees.toString());
  const decPart = showDecimals ? `.${rem.toString().padStart(2, "0")}` : rem > 0n ? `.${rem.toString().padStart(2, "0")}` : "";
  const formatted = `${isNeg ? "-" : ""}${symbol} ${groupedRupees}${decPart}`;
  return useNepaliDigits ? toNepaliDigits(formatted) : formatted;
}

/**
 * Formats milli-units / grams (where 1000 = 1 base unit) cleanly without trailing zeros.
 */
export function formatQtyMilli(milli: number | bigint, unitSymbol = ""): string {
  const val = typeof milli === "bigint" ? Number(milli) : milli;
  const whole = Math.trunc(val / 1000);
  const rem = Math.abs(val % 1000);
  const numStr =
    rem === 0
      ? String(whole)
      : `${val < 0 && whole === 0 ? "-" : ""}${whole}.${String(rem).padStart(3, "0").replace(/0+$/, "")}`;
  return unitSymbol ? `${numStr} ${unitSymbol}` : numStr;
}

export function toQtyMilli(qty: number | string): number {
  const s = String(qty).trim();
  if (!s) return 0;
  const match = /^([+-])?(\d*)(?:\.(\d{0,4}))?$/.exec(s);
  if (!match) throw new RangeError(`Invalid quantity: ${qty}`);
  const sign = match[1] === "-" ? -1 : 1;
  const whole = match[2] ? Number(match[2]) : 0;
  const frac = Number((match[3] ?? "").padEnd(3, "0").slice(0, 3));
  return sign * (whole * 1000 + frac);
}

const EN_ONES = [
  "",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
  "Eleven",
  "Twelve",
  "Thirteen",
  "Fourteen",
  "Fifteen",
  "Sixteen",
  "Seventeen",
  "Eighteen",
  "Nineteen",
];
const EN_TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function twoDigitEn(n: number): string {
  if (n < 20) return EN_ONES[n] ?? "";
  const t = Math.trunc(n / 10);
  const o = n % 10;
  return o > 0 ? `${EN_TENS[t]} ${EN_ONES[o]}` : `${EN_TENS[t]}`;
}

function rupeesToSouthAsianWordsEn(n: bigint): string {
  if (n === 0n) return "Zero";
  const parts: string[] = [];
  const arab = n / 1_000_000_000n;
  let rem = n % 1_000_000_000n;
  if (arab > 0n) parts.push(`${rupeesToSouthAsianWordsEn(arab)} Arab`);

  const crore = Number(rem / 10_000_000n);
  rem %= 10_000_000n;
  if (crore > 0) parts.push(`${twoDigitEn(crore)} Crore`);

  const lakh = Number(rem / 100_000n);
  rem %= 100_000n;
  if (lakh > 0) parts.push(`${twoDigitEn(lakh)} Lakh`);

  const thousand = Number(rem / 1_000n);
  rem %= 1_000n;
  if (thousand > 0) parts.push(`${twoDigitEn(thousand)} Thousand`);

  const hundred = Number(rem / 100n);
  const lastTwo = Number(rem % 100n);
  if (hundred > 0) parts.push(`${EN_ONES[hundred]} Hundred`);
  if (lastTwo > 0) parts.push(twoDigitEn(lastTwo));

  return parts.join(" ");
}

const NE_UNDER_100: string[] = [
  "शून्य", "एक", "दुई", "तीन", "चार", "पाँच", "छ", "सात", "आठ", "नौ",
  "दस", "एघार", "बाह्र", "तेह्र", "चौध", "पन्ध्र", "सोह्र", "सत्र", "अठार", "उन्नाइस",
  "बीस", "एक्काइस", "बाइस", "तेइस", "चौबीस", "पच्चीस", "छब्बीस", "सत्ताइस", "अठ्ठाइस", "उनन्तीस",
  "तीस", "एकतीस", "बत्तीस", "तेत्तीस", "चौँतीस", "पैँतीस", "छत्तीस", "सैँतीस", "अठतीस", "उनन्चालीस",
  "चालीस", "एकचालीस", "बयालीस", "त्रिचालीस", "चवालीस", "पैँतालीस", "छयालीस", "सच्चालीस", "अठचालीस", "उनन्चास",
  "पचास", "एकाउन्न", "बाउन्न", "त्रिपन्न", "चउन्न", "पचपन्न", "छपन्न", "सन्ताउन्न", "अन्ठाउन्न", "उनन्साठी",
  "साठी", "एकसट्ठी", "बयसट्ठी", "त्रिसट्ठी", "चौंसट्ठी", "पैँसट्ठी", "छयसट्ठी", "सतसट्ठी", "अठसट्ठी", "उनन्सत्तरी",
  "सत्तरी", "एकहत्तर", "बहत्तर", "त्रिहत्तर", "चौहत्तर", "पचहत्तर", "छयहत्तर", "सतहत्तर", "अठहत्तर", "उनासी",
  "असी", "एकासी", "बयासी", "त्रियासी", "चौरासी", "पचासी", "छयासी", "सतासी", "अठासी", "उनान्नब्बे",
  "नब्बे", "एकान्नब्बे", "बयान्नब्बे", "त्रियान्नब्बे", "चौरान्नब्बे", "पन्चान्नब्बे", "छयान्नब्बे", "सन्तान्नब्बे", "अन्ठान्नब्बे", "उनान्सय",
];

function rupeesToWordsNe(n: bigint): string {
  if (n === 0n) return "शून्य";
  const parts: string[] = [];
  const arab = n / 1_000_000_000n;
  let rem = n % 1_000_000_000n;
  if (arab > 0n) parts.push(`${rupeesToWordsNe(arab)} अर्ब`);

  const crore = Number(rem / 10_000_000n);
  rem %= 10_000_000n;
  if (crore > 0) parts.push(`${NE_UNDER_100[crore] ?? crore} करोड`);

  const lakh = Number(rem / 100_000n);
  rem %= 100_000n;
  if (lakh > 0) parts.push(`${NE_UNDER_100[lakh] ?? lakh} लाख`);

  const thousand = Number(rem / 1_000n);
  rem %= 1_000n;
  if (thousand > 0) parts.push(`${NE_UNDER_100[thousand] ?? thousand} हजार`);

  const hundred = Number(rem / 100n);
  const lastTwo = Number(rem % 100n);
  if (hundred > 0) parts.push(`${NE_UNDER_100[hundred]} सय`);
  if (lastTwo > 0) parts.push(NE_UNDER_100[lastTwo] ?? String(lastTwo));

  return parts.join(" ");
}

/**
 * Formats integer paisa into Nepal VAT Rule 17 Amount-in-Words (English or Nepali अक्षरेपी).
 */
export function formatNprInWords(paisa: number | bigint | null | undefined, locale: "en" | "ne" = "en"): string {
  const safe = paisa == null ? 0n : typeof paisa === "bigint" ? paisa : BigInt(Math.trunc(paisa));
  const abs = safe < 0n ? -safe : safe;
  const rupees = abs / 100n;
  const remPaisa = Number(abs % 100n);

  if (locale === "ne") {
    const rWords = rupeesToWordsNe(rupees);
    const pWords = remPaisa > 0 ? ` र ${NE_UNDER_100[remPaisa]} पैसा` : "";
    return `अक्षरेपी: ${rWords} रूपैयाँ${pWords} मात्र`;
  }

  const rWords = rupeesToSouthAsianWordsEn(rupees);
  const pWords = remPaisa > 0 ? ` and ${twoDigitEn(remPaisa)} Paisa` : "";
  return `NPR ${rWords} Rupees${pWords} Only`;
}

function tlv(tag: string, value: string): string {
  const len = value.length.toString().padStart(2, "0");
  return `${tag}${len}${value}`;
}

/**
 * Computes CRC-16/CCITT-FALSE (polynomial 0x1021, initial value 0xFFFF) per EMVCo Merchant QR spec.
 */
export function computeEmvCrc16(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/**
 * Builds an NRB-standardized EMVCo v4.3 Merchant-Presented NepalQR TLV payload with CRC-16.
 * Tag 01 = "12" (Dynamic QR with locked amount) or "11" (Static QR).
 * Tag 53 = "524" (ISO 4217 Nepalese Rupee).
 */
export function buildEmvCoNepalQrString(params: {
  merchantId: string;
  merchantName: string;
  merchantCity?: string;
  amountPaisa?: number;
  billReference?: string;
  provider?: string;
}): string {
  const cleanName = params.merchantName
    .replace(/[^A-Za-z0-9 .&-]/g, "")
    .trim()
    .toUpperCase()
    .slice(0, 25) || "VYAPAROS MERCHANT";
  const cleanCity = (params.merchantCity || "KATHMANDU")
    .replace(/[^A-Za-z0-9 ]/g, "")
    .trim()
    .toUpperCase()
    .slice(0, 15) || "NEPAL";
  const isDynamic = Boolean(params.amountPaisa && params.amountPaisa > 0);

  const merchantAccountSub = [
    tlv("00", "np.gov.nrb"),
    tlv("01", (params.provider || "NEPALPAY").slice(0, 16)),
    tlv("02", params.merchantId.slice(0, 24)),
  ].join("");

  const additionalSub = params.billReference
    ? tlv("01", params.billReference.slice(0, 25))
    : tlv("01", "POSBILL");

  const body = [
    tlv("00", "01"),
    tlv("01", isDynamic ? "12" : "11"),
    tlv("26", merchantAccountSub),
    tlv("52", "5411"),
    tlv("53", "524"),
    ...(isDynamic ? [tlv("54", paisaToDecimalString(params.amountPaisa!))] : []),
    tlv("58", "NP"),
    tlv("59", cleanName),
    tlv("60", cleanCity),
    tlv("62", additionalSub),
    "6304",
  ].join("");

  return `${body}${computeEmvCrc16(body)}`;
}

/**
 * Great-circle Haversine distance in kilometers between two WGS84 coordinates.
 */
export function calculateHaversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371; // Earth radius in km
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

