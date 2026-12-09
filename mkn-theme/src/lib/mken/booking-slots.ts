export interface WorkingShift {
  start: string;
  end: string;
}

export type DayKey =
  | "sunday"
  | "monday"
  | "tuesday"
  | "wednesday"
  | "thursday"
  | "friday"
  | "saturday";

export interface TenantWorkingHoursConfig {
  start?: string;
  end?: string;
  shifts?: WorkingShift[];
  friday?: { start?: string; end?: string; closed?: boolean };
  days?: Partial<Record<DayKey, WorkingShift[] | { closed?: boolean; shifts?: WorkingShift[]; start?: string; end?: string }>>;
}

export interface BookingTimeSlot {
  value: string;
  label: string;
}

export const DEFAULT_BOOKING_SLOTS: BookingTimeSlot[] = [
  { value: "09:00", label: "09:00 صباحاً" },
  { value: "11:00", label: "11:00 صباحاً" },
  { value: "13:00", label: "01:00 ظهراً" },
  { value: "14:00", label: "02:00 مساءً" },
  { value: "16:00", label: "04:00 مساءً" },
  { value: "18:00", label: "06:00 مساءً" },
  { value: "20:00", label: "08:00 مساءً" },
  { value: "22:00", label: "10:00 مساءً" },
];

const JS_DAY_TO_KEY: DayKey[] = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];

function parseMinutes(raw: unknown): number | null {
  const text = typeof raw === "string" ? raw.trim() : "";
  const match = text.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || minutes > 59) return null;
  if (hours === 24 && minutes === 0) return 1440;
  if (hours > 23) return null;
  return hours * 60 + minutes;
}

export function formatArabicSlotLabel(totalMinutes: number): string {
  const norm = ((totalMinutes % 1440) + 1440) % 1440;
  const h24 = Math.floor(norm / 60);
  const m = norm % 60;
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const hh = String(h12).padStart(2, "0");
  const mm = String(m).padStart(2, "0");
  const period = h24 < 12 ? "صباحاً" : h24 === 12 || h24 === 13 ? "ظهراً" : "مساءً";
  return `${hh}:${mm} ${period}`;
}

function formatHHMM(totalMinutes: number): string {
  const norm = ((totalMinutes % 1440) + 1440) % 1440;
  const h = String(Math.floor(norm / 60)).padStart(2, "0");
  const m = String(norm % 60).padStart(2, "0");
  return `${h}:${m}`;
}

function dayKeyFromDateStr(dateStr?: string | null): DayKey | null {
  const trimmed = String(dateStr || "").trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(d.getTime())) return null;
  return JS_DAY_TO_KEY[d.getUTCDay()] || null;
}

function normalizeShifts(raw: unknown): WorkingShift[] {
  if (!Array.isArray(raw)) return [];
  const out: WorkingShift[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const s = (item as { start?: unknown }).start;
    const e = (item as { end?: unknown }).end;
    if (parseMinutes(s) != null && parseMinutes(e) != null) {
      out.push({ start: String(s).trim(), end: String(e).trim() });
    }
  }
  return out;
}

function hasAnyConfiguredHours(wh?: TenantWorkingHoursConfig | null): boolean {
  if (!wh || typeof wh !== "object") return false;
  if (wh.days && typeof wh.days === "object" && Object.keys(wh.days).length > 0) return true;
  if (Array.isArray(wh.shifts) && wh.shifts.length > 0) return true;
  if (parseMinutes(wh.start) != null && parseMinutes(wh.end) != null) return true;
  return false;
}

function expandShiftsToSlots(shifts: WorkingShift[], stepMinutes: number): BookingTimeSlot[] {
  const step = Math.max(15, Math.min(180, stepMinutes));
  const seen = new Set<string>();
  const slots: BookingTimeSlot[] = [];

  for (const shift of shifts) {
    const startMin = parseMinutes(shift.start);
    const endMin = parseMinutes(shift.end);
    if (startMin == null || endMin == null) continue;
    const adjustedEnd = endMin <= startMin ? endMin + 1440 : endMin;
    for (let t = startMin; t < adjustedEnd; t += step) {
      const value = formatHHMM(t);
      if (seen.has(value)) continue;
      seen.add(value);
      slots.push({ value, label: formatArabicSlotLabel(t) });
    }
  }

  return slots;
}

/**
 * Generates booking time slots from a tenant's configured `workingHours`
 * (supporting closed days and split shifts). Falls back to `DEFAULT_BOOKING_SLOTS`
 * ONLY when no working hours are configured.
 */
export function buildBookingSlotsForDate(
  workingHours: TenantWorkingHoursConfig | null | undefined,
  dateStr?: string | null,
  stepMinutes = 60
): { slots: BookingTimeSlot[]; closed: boolean; usingDefault: boolean } {
  if (!hasAnyConfiguredHours(workingHours)) {
    return { slots: DEFAULT_BOOKING_SLOTS, closed: false, usingDefault: true };
  }

  const wh = workingHours!;
  const dayKey = dayKeyFromDateStr(dateStr);

  // 1. Per-day schedule wins when present
  if (dayKey && wh.days && Object.prototype.hasOwnProperty.call(wh.days, dayKey)) {
    const dayEntry = wh.days[dayKey];
    if (Array.isArray(dayEntry)) {
      const shifts = normalizeShifts(dayEntry);
      if (shifts.length === 0) {
        return { slots: [], closed: true, usingDefault: false };
      }
      return { slots: expandShiftsToSlots(shifts, stepMinutes), closed: false, usingDefault: false };
    }
    if (dayEntry && typeof dayEntry === "object") {
      if (dayEntry.closed === true) {
        return { slots: [], closed: true, usingDefault: false };
      }
      const shifts = Array.isArray(dayEntry.shifts)
        ? normalizeShifts(dayEntry.shifts)
        : dayEntry.start && dayEntry.end
          ? normalizeShifts([{ start: dayEntry.start, end: dayEntry.end }])
          : [];
      if (shifts.length === 0) {
        return { slots: [], closed: true, usingDefault: false };
      }
      return { slots: expandShiftsToSlots(shifts, stepMinutes), closed: false, usingDefault: false };
    }
  }

  // 2. Friday explicit rule
  if (dayKey === "friday" && wh.friday) {
    if (wh.friday.closed === true) {
      return { slots: [], closed: true, usingDefault: false };
    }
    if (wh.friday.start && wh.friday.end) {
      const shifts = normalizeShifts([{ start: wh.friday.start, end: wh.friday.end }]);
      if (shifts.length > 0) {
        return { slots: expandShiftsToSlots(shifts, stepMinutes), closed: false, usingDefault: false };
      }
    }
  }

  // 3. Default shifts array or start/end range (or first open day when no date selected yet)
  const genericShifts = normalizeShifts(wh.shifts);
  if (genericShifts.length > 0) {
    return { slots: expandShiftsToSlots(genericShifts, stepMinutes), closed: false, usingDefault: false };
  }

  if (!dayKey && wh.days && typeof wh.days === "object") {
    for (const key of JS_DAY_TO_KEY) {
      const entry = wh.days[key];
      const shifts = Array.isArray(entry)
        ? normalizeShifts(entry)
        : entry && typeof entry === "object" && !entry.closed
          ? normalizeShifts(entry.shifts || (entry.start && entry.end ? [{ start: entry.start, end: entry.end }] : []))
          : [];
      if (shifts.length > 0) {
        return { slots: expandShiftsToSlots(shifts, stepMinutes), closed: false, usingDefault: false };
      }
    }
  }

  if (wh.start && wh.end) {
    const shifts = normalizeShifts([{ start: wh.start, end: wh.end }]);
    if (shifts.length > 0) {
      return { slots: expandShiftsToSlots(shifts, stepMinutes), closed: false, usingDefault: false };
    }
  }

  return { slots: DEFAULT_BOOKING_SLOTS, closed: false, usingDefault: true };
}
