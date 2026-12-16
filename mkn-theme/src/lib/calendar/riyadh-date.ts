/**
 * Pure Asia/Riyadh (UTC+03:00, no DST) calendar date & hour helpers.
 * Safe for both browser/client components and Node server code.
 */

const RIYADH_OFFSET_MS = 3 * 60 * 60_000;

export function toRiyadhIsoDate(date: Date = new Date()): string {
  return new Date(date.getTime() + RIYADH_OFFSET_MS).toISOString().slice(0, 10);
}

export function riyadhTodayIsoDate(now: Date = new Date()): string {
  return toRiyadhIsoDate(now);
}

export function addDaysToIsoDate(isoDate: string, deltaDays: number): string {
  const baseMs = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(baseMs)) return isoDate;
  return new Date(baseMs + deltaDays * 86_400_000).toISOString().slice(0, 10);
}

export function riyadhDateOffset(days: number, now: Date = new Date()): string {
  return addDaysToIsoDate(riyadhTodayIsoDate(now), days);
}

export function riyadhMonthBounds(focusIsoDate: string): { from: string; to: string } {
  const [yStr, mStr] = focusIsoDate.split("-");
  const year = Number(yStr);
  const month = Number(mStr); // 1..12
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    const fallback = riyadhTodayIsoDate();
    return riyadhMonthBounds(fallback);
  }
  const mm = String(month).padStart(2, "0");
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextMm = String(nextMonth).padStart(2, "0");
  return {
    from: new Date(`${year}-${mm}-01T00:00:00+03:00`).toISOString(),
    to: new Date(`${nextYear}-${nextMm}-01T00:00:00+03:00`).toISOString(),
  };
}

export function getRiyadhHour(isoTimestamp: string): number {
  const ms = Date.parse(isoTimestamp);
  if (!Number.isFinite(ms)) return -1;
  return new Date(ms + RIYADH_OFFSET_MS).getUTCHours();
}
