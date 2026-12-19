import { localeMeta, type Locale } from "./config";

const DEFAULT_TIMEZONE = "Asia/Riyadh";

function toDate(value: Date | string | number): Date | null {
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function latnTag(locale: Locale): string {
  const bcp47 = localeMeta(locale).bcp47;
  // Western/Latin digits (0-9) for ar-SA and en-SA while preserving locale conventions.
  return `${bcp47}-u-nu-latn`;
}

export function formatNumber(
  value: number,
  locale: Locale,
  options?: Intl.NumberFormatOptions
): string {
  if (!Number.isFinite(value)) return "0";
  return new Intl.NumberFormat(latnTag(locale), options).format(value);
}

export function formatCurrency(
  amount: number,
  locale: Locale,
  currency: "SAR" | string = "SAR",
  options?: { minimumFractionDigits?: number; maximumFractionDigits?: number }
): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const hasFraction = Math.abs(safe - Math.trunc(safe)) > 0.0001;
  const minDigits = options?.minimumFractionDigits ?? (hasFraction ? 2 : 0);
  const maxDigits = options?.maximumFractionDigits ?? (hasFraction ? 2 : 0);
  const num = formatNumber(safe, locale, {
    minimumFractionDigits: minDigits,
    maximumFractionDigits: maxDigits,
  });
  if (currency === "SAR") {
    return locale === "ar" ? `${num} ر.س` : `SAR ${num}`;
  }
  return locale === "ar" ? `${num} ${currency}` : `${currency} ${num}`;
}

export function formatPercent(value: number, locale: Locale, maximumFractionDigits = 1): string {
  const safe = Number.isFinite(value) ? value : 0;
  const num = formatNumber(safe, locale, { maximumFractionDigits });
  return `${num}%`;
}

export function formatDate(
  value: Date | string | number,
  locale: Locale,
  options?: Intl.DateTimeFormatOptions
): string {
  const d = toDate(value);
  if (!d) return "";
  return new Intl.DateTimeFormat(latnTag(locale), {
    timeZone: DEFAULT_TIMEZONE,
    year: "numeric",
    month: "short",
    day: "numeric",
    ...options,
  }).format(d);
}

export function formatTime(
  value: Date | string | number,
  locale: Locale,
  options?: Intl.DateTimeFormatOptions
): string {
  const d = toDate(value);
  if (!d) return "";
  return new Intl.DateTimeFormat(latnTag(locale), {
    timeZone: DEFAULT_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    ...options,
  }).format(d);
}

export function formatDateTime(
  value: Date | string | number,
  locale: Locale,
  options?: Intl.DateTimeFormatOptions
): string {
  const d = toDate(value);
  if (!d) return "";
  return new Intl.DateTimeFormat(latnTag(locale), {
    timeZone: DEFAULT_TIMEZONE,
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    ...options,
  }).format(d);
}

export interface PluralForms {
  zero?: string;
  one: string;
  two?: string;
  few?: string;
  many?: string;
  other: string;
}

export function formatPlural(count: number, forms: PluralForms, locale: Locale): string {
  const rule = new Intl.PluralRules(locale).select(count);
  const template = forms[rule as keyof PluralForms] ?? forms.other;
  return template.replace(/\{count\}/g, formatNumber(count, locale));
}

export interface MetricProvenance {
  source: string;
  period: string;
  lastSyncedAt?: Date | string | number | null;
}

export function formatMetricProvenance(meta: MetricProvenance, locale: Locale): string {
  const synced = meta.lastSyncedAt ? formatDateTime(meta.lastSyncedAt, locale) : null;
  if (locale === "ar") {
    const parts = [`المصدر: ${meta.source}`, `الفترة: ${meta.period}`];
    if (synced) parts.push(`آخر مزامنة: ${synced}`);
    return parts.join(" • ");
  }
  const parts = [`Source: ${meta.source}`, `Period: ${meta.period}`];
  if (synced) parts.push(`Last sync: ${synced}`);
  return parts.join(" • ");
}
