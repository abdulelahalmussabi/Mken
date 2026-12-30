/**
 * Pure Gregorian date formatting helper for LocalizedDateInput.
 * Avoids Intl Hijri calendar defaults on ar-SA and Android Arabic reversed
 * native <input type="date"> placeholders, always emitting Western digits (0-9).
 */

const AR_GREGORIAN_MONTHS = [
  "يناير",
  "فبراير",
  "مارس",
  "أبريل",
  "مايو",
  "يونيو",
  "يوليو",
  "أغسطس",
  "سبتمبر",
  "أكتوبر",
  "نوفمبر",
  "ديسمبر",
] as const;

const EN_SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseValidYmd(
  ymd: string | null | undefined
): { year: number; month: number; day: number } | null {
  const trimmed = typeof ymd === "string" ? ymd.trim() : "";
  const match = trimmed.match(YMD_RE);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (!Number.isInteger(year) || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(check.getTime()) ||
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }

  return { year, month, day };
}

export function isValidYmdDate(ymd: string | null | undefined): boolean {
  return parseValidYmd(ymd) !== null;
}

export function formatNumericGregorianDate(ymd: string | null | undefined): string {
  const parsed = parseValidYmd(ymd);
  if (!parsed) return "";
  const dd = String(parsed.day).padStart(2, "0");
  const mm = String(parsed.month).padStart(2, "0");
  const yyyy = String(parsed.year).padStart(4, "0");
  return `${dd}/${mm}/${yyyy}`;
}

export function formatLocalizedGregorianDate(
  ymd: string | null | undefined,
  locale: "ar" | "en" = "ar"
): string {
  const parsed = parseValidYmd(ymd);
  if (!parsed) return "";

  if (locale === "en") {
    return `${EN_SHORT_MONTHS[parsed.month - 1]} ${parsed.day}, ${parsed.year}`;
  }
  return `${parsed.day} ${AR_GREGORIAN_MONTHS[parsed.month - 1]} ${parsed.year}`;
}

export function getLocalizedDatePlaceholder(locale: "ar" | "en" = "ar"): string {
  return locale === "en" ? "Select date" : "اختر التاريخ";
}
