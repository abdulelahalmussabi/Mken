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

export function formatLocalizedGregorianDate(
  ymd: string | null | undefined,
  locale: "ar" | "en" = "ar"
): string {
  const trimmed = typeof ymd === "string" ? ymd.trim() : "";
  const match = trimmed.match(YMD_RE);
  if (!match) return "";

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (!Number.isInteger(year) || month < 1 || month > 12 || day < 1 || day > 31) {
    return "";
  }

  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(check.getTime()) ||
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return "";
  }

  if (locale === "en") {
    return `${EN_SHORT_MONTHS[month - 1]} ${day}, ${year}`;
  }
  return `${day} ${AR_GREGORIAN_MONTHS[month - 1]} ${year}`;
}

export function getLocalizedDatePlaceholder(locale: "ar" | "en" = "ar"): string {
  return locale === "en" ? "Select date" : "اختر التاريخ";
}
