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

export const DAY_KEYS: readonly DayKey[] = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
] as const;

const DAY_KEY_SET = new Set<string>(DAY_KEYS);

export type DayScheduleEntry =
  | WorkingShift[]
  | { closed?: boolean; shifts?: WorkingShift[]; start?: string; end?: string };

export interface TenantWorkingHoursConfig {
  start?: string;
  end?: string;
  shifts?: WorkingShift[];
  friday?: { start?: string; end?: string; closed?: boolean };
  days?: Partial<Record<DayKey, DayScheduleEntry>>;
}

export interface BookingTimeSlot {
  value: string;
  label: string;
}

export interface WorkingHoursDisplayRow {
  daysLabel: string;
  hoursLabel: string;
  closed: boolean;
}

export interface OpenStatusResult {
  isOpen: boolean;
  closesAt?: string;
  opensAt?: string;
  labelAr: string;
  labelEn: string;
}

export interface LodgingDetectionInput {
  config?: {
    booking?: { mode?: unknown; showOpenStatus?: unknown } | null;
    enabledActivities?: unknown;
    featuredActivity?: unknown;
    type?: unknown;
  } | null;
  tenantType?: string | null;
  storefrontKind?: string | null;
}

export interface ResolvedOpenStatusSetting {
  isLodging: boolean;
  explicit: boolean | undefined;
  defaultShowOpenStatus: boolean;
  showOpenStatus: boolean;
}

const SPECIFIC_NON_HOTEL_TYPES = new Set(["salon", "restaurant", "cafe", "commerce"]);

/**
 * Detects hotel/lodging tenants (e.g. almahrusa, rewaq) whose `booking.workingHours`
 * represents a check-in window rather than business opening hours.
 *
 * Detection order:
 * 1. `config.booking.mode === "stay"`
 * 2. Tenant type `"hotel"` (DB row `type` column, seed/client `type`, or `config.type`)
 * 3. Storefront kind `"hotel"`
 * 4. Primary `config.featuredActivity === "hotels"`
 * 5. `config.enabledActivities` includes `"hotels"` when `"hotels"` is the sole/primary
 *    activity (multi-activity non-hotel tenants such as `rewa`, which is typed `"salon"` /
 *    featured `"healthcare"` with `"hotels"` only as one ancillary department, are NOT
 *    classified as lodging).
 */
export function isLodgingTenant(input: LodgingDetectionInput): boolean {
  const config = input.config || undefined;

  const bookingMode =
    typeof config?.booking?.mode === "string" ? config.booking.mode.trim().toLowerCase() : "";
  if (bookingMode === "stay") return true;

  const rowType =
    typeof input.tenantType === "string" ? input.tenantType.trim().toLowerCase() : "";
  const cfgType =
    typeof config?.type === "string" ? config.type.trim().toLowerCase() : "";
  const effectiveType = rowType || cfgType;
  if (effectiveType === "hotel") return true;

  const kind =
    typeof input.storefrontKind === "string" ? input.storefrontKind.trim().toLowerCase() : "";
  if (kind === "hotel") return true;

  const featured =
    typeof config?.featuredActivity === "string" ? config.featuredActivity.trim().toLowerCase() : "";
  if (featured === "hotels") return true;

  const activities = Array.isArray(config?.enabledActivities)
    ? config.enabledActivities
        .filter((a): a is string => typeof a === "string")
        .map((a) => a.trim().toLowerCase())
        .filter(Boolean)
    : [];

  if (activities.includes("hotels")) {
    if (SPECIFIC_NON_HOTEL_TYPES.has(effectiveType)) {
      return false;
    }
    const hasOtherActivities = activities.some((a) => a !== "hotels");
    if (!hasOtherActivities) {
      return true;
    }
    const hasNonHotelPrimary =
      (Boolean(featured) && featured !== "hotels") ||
      (Boolean(kind) && kind !== "hotel");
    if (!hasNonHotelPrimary) {
      return true;
    }
  }

  return false;
}

/**
 * Resolves the effective `config_data.booking.showOpenStatus` setting:
 * - Explicit `true` / `false` always wins.
 * - When unset: `false` for lodging/hotel tenants, `true` for everyone else.
 */
export function resolveShowOpenStatus(
  input: LodgingDetectionInput & { showOpenStatus?: boolean | null }
): ResolvedOpenStatusSetting {
  const isLodging = isLodgingTenant(input);
  const explicit =
    typeof input.showOpenStatus === "boolean"
      ? input.showOpenStatus
      : typeof input.config?.booking?.showOpenStatus === "boolean"
        ? input.config.booking.showOpenStatus
        : undefined;
  const defaultShowOpenStatus = !isLodging;
  const showOpenStatus = explicit !== undefined ? explicit : defaultShowOpenStatus;
  return {
    isLodging,
    explicit,
    defaultShowOpenStatus,
    showOpenStatus,
  };
}

/**
 * Resolves the storefront booking toggle stored at `config_data.booking.enabled`.
 * Defaults to `true` for all existing tenants when unset (`undefined`).
 * Does NOT read `subscription.customFeatures.hasBooking` (which is a dashboard plan feature).
 */
export function resolveBookingEnabled(
  config?: { booking?: { enabled?: unknown } | null } | null
): boolean {
  return config?.booking?.enabled !== false;
}

/**
 * Returns true if a custom hero CTA href points to Mken's booking routes (`/book`, `/book/...`, `/book.html`).
 * Non-booking custom links (e.g. `#services`, `/contact`, external URLs) return false so they stay visible
 * even when booking is disabled.
 */
export function isBookingCtaHref(href?: string | null): boolean {
  const raw = typeof href === "string" ? href.trim() : "";
  if (!raw) return false;
  let pathname = raw;
  if (/^https?:\/\//i.test(raw)) {
    try {
      pathname = new URL(raw).pathname;
    } catch {
      return false;
    }
  } else {
    pathname = raw.split(/[?#]/)[0] || "";
  }
  const normalized = pathname.toLowerCase().replace(/\/+$/, "");
  return normalized === "/book" || normalized === "/book.html" || normalized.startsWith("/book/");
}

const DEFAULT_BOOKING_SLOT_MINUTES = [540, 660, 780, 840, 960, 1080, 1200, 1320] as const;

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

const DAY_NAMES_AR: Record<DayKey, string> = {
  sunday: "الأحد",
  monday: "الاثنين",
  tuesday: "الثلاثاء",
  wednesday: "الأربعاء",
  thursday: "الخميس",
  friday: "الجمعة",
  saturday: "السبت",
};

const DAY_NAMES_EN: Record<DayKey, string> = {
  sunday: "Sun",
  monday: "Mon",
  tuesday: "Tue",
  wednesday: "Wed",
  thursday: "Thu",
  friday: "Fri",
  saturday: "Sat",
};

const RIYADH_OFFSET_MS = 3 * 60 * 60_000;
const MAX_SHIFTS_PER_DAY = 4;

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

function formatHHMM(totalMinutes: number): string {
  const norm = ((totalMinutes % 1440) + 1440) % 1440;
  const h = String(Math.floor(norm / 60)).padStart(2, "0");
  const m = String(norm % 60).padStart(2, "0");
  return `${h}:${m}`;
}

function normalizeTimeStr(raw: unknown): string | null {
  const mins = parseMinutes(raw);
  if (mins == null) return null;
  return mins === 1440 ? "24:00" : formatHHMM(mins);
}

export function formatSlotLabel(totalMinutes: number, locale: "ar" | "en" = "ar"): string {
  const norm = ((totalMinutes % 1440) + 1440) % 1440;
  const h24 = Math.floor(norm / 60);
  const m = norm % 60;
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const hh = String(h12).padStart(2, "0");
  const mm = String(m).padStart(2, "0");
  if (locale === "en") {
    const period = h24 < 12 ? "AM" : "PM";
    return `${hh}:${mm} ${period}`;
  }
  const period = h24 < 12 ? "صباحاً" : h24 === 12 || h24 === 13 ? "ظهراً" : "مساءً";
  return `${hh}:${mm} ${period}`;
}

export function formatArabicSlotLabel(totalMinutes: number): string {
  return formatSlotLabel(totalMinutes, "ar");
}

function formatDisplayTime(totalMinutes: number, locale: "ar" | "en"): string {
  const norm = ((totalMinutes % 1440) + 1440) % 1440;
  const h24 = Math.floor(norm / 60);
  const m = norm % 60;
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const mm = String(m).padStart(2, "0");
  if (locale === "en") {
    return `${h12}:${mm} ${h24 < 12 ? "AM" : "PM"}`;
  }
  return `${h12}:${mm} ${h24 < 12 ? "ص" : "م"}`;
}

function dayKeyFromDateStr(dateStr?: string | null): DayKey | null {
  const trimmed = String(dateStr || "").trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(d.getTime()) ||
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return JS_DAY_TO_KEY[d.getUTCDay()] || null;
}

function normalizeShifts(raw: unknown): WorkingShift[] {
  if (!Array.isArray(raw)) return [];
  const out: WorkingShift[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const startRaw = (item as { start?: unknown }).start;
    const endRaw = (item as { end?: unknown }).end;
    const startMin = parseMinutes(startRaw);
    const endMin = parseMinutes(endRaw);
    if (startMin != null && endMin != null && startMin !== endMin) {
      out.push({
        start: startMin === 1440 ? "24:00" : formatHHMM(startMin),
        end: endMin === 1440 ? "24:00" : formatHHMM(endMin),
      });
    }
    if (out.length >= MAX_SHIFTS_PER_DAY) break;
  }
  return out;
}

export function hasAnyConfiguredHours(wh?: TenantWorkingHoursConfig | null): boolean {
  if (!wh || typeof wh !== "object" || Array.isArray(wh)) return false;
  if (
    wh.days &&
    typeof wh.days === "object" &&
    !Array.isArray(wh.days) &&
    Object.keys(wh.days).some(
      (key) => DAY_KEY_SET.has(key) && wh.days![key as DayKey] !== undefined
    )
  ) {
    return true;
  }
  if (Array.isArray(wh.shifts) && normalizeShifts(wh.shifts).length > 0) return true;
  const startMin = parseMinutes(wh.start);
  const endMin = parseMinutes(wh.end);
  if (startMin != null && endMin != null && startMin !== endMin) return true;
  if (wh.friday && typeof wh.friday === "object" && !Array.isArray(wh.friday)) {
    if (wh.friday.closed === true) return true;
    const fStart = parseMinutes(wh.friday.start);
    const fEnd = parseMinutes(wh.friday.end);
    if (fStart != null && fEnd != null && fStart !== fEnd) return true;
  }
  return false;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function validateShiftPair(start: unknown, end: unknown): string | null {
  const sMin = parseMinutes(start);
  const eMin = parseMinutes(end);
  if (sMin == null || eMin == null) {
    return "صيغة وقت العمل غير صالحة (يجب أن تكون HH:MM)";
  }
  if (sMin === eMin) {
    return "وقت بداية ونهاية الفترة لا يمكن أن يكونا متطابقين";
  }
  return null;
}

function validateShiftArray(raw: unknown): string | null {
  if (!Array.isArray(raw)) return "قائمة فترات العمل يجب أن تكون مصفوفة";
  if (raw.length > MAX_SHIFTS_PER_DAY) {
    return `الحد الأقصى لعدد الفترات في اليوم هو ${MAX_SHIFTS_PER_DAY}`;
  }
  for (const item of raw) {
    if (!isPlainObject(item)) return "بيانات فترة العمل غير صالحة";
    const err = validateShiftPair(item.start, item.end);
    if (err) return err;
  }
  return null;
}

/**
 * Validates raw working-hours input before persistence.
 * Returns null when valid, or an Arabic error message when invalid.
 */
export function validateWorkingHours(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (!isPlainObject(raw)) return "صيغة ساعات العمل غير صالحة";

  if (raw.start !== undefined || raw.end !== undefined) {
    const startBlank = raw.start === "" || raw.start === undefined;
    const endBlank = raw.end === "" || raw.end === undefined;
    if (!(startBlank && endBlank)) {
      const err = validateShiftPair(raw.start, raw.end);
      if (err) return err;
    }
  }

  if (raw.shifts !== undefined) {
    const err = validateShiftArray(raw.shifts);
    if (err) return err;
  }

  if (raw.friday !== undefined) {
    if (!isPlainObject(raw.friday)) return "إعدادات يوم الجمعة غير صالحة";
    if (raw.friday.closed !== undefined && typeof raw.friday.closed !== "boolean") {
      return "حالة إغلاق يوم الجمعة غير صالحة";
    }
    if (raw.friday.closed !== true && (raw.friday.start !== undefined || raw.friday.end !== undefined)) {
      const startBlank = raw.friday.start === "" || raw.friday.start === undefined;
      const endBlank = raw.friday.end === "" || raw.friday.end === undefined;
      if (!(startBlank && endBlank)) {
        const err = validateShiftPair(raw.friday.start, raw.friday.end);
        if (err) return err;
      }
    }
  }

  if (raw.days !== undefined) {
    if (!isPlainObject(raw.days)) return "جدول الأيام غير صالح";
    for (const [key, entry] of Object.entries(raw.days)) {
      if (!DAY_KEY_SET.has(key)) return `اسم اليوم غير صالح (${key})`;
      if (entry === undefined) continue;
      if (Array.isArray(entry)) {
        const err = validateShiftArray(entry);
        if (err) return err;
      } else if (isPlainObject(entry)) {
        if (entry.closed !== undefined && typeof entry.closed !== "boolean") {
          return "حالة إغلاق اليوم غير صالحة";
        }
        if (entry.closed !== true) {
          if (entry.shifts !== undefined) {
            const err = validateShiftArray(entry.shifts);
            if (err) return err;
          } else if (entry.start !== undefined || entry.end !== undefined) {
            const startBlank = entry.start === "" || entry.start === undefined;
            const endBlank = entry.end === "" || entry.end === undefined;
            if (!(startBlank && endBlank)) {
              const err = validateShiftPair(entry.start, entry.end);
              if (err) return err;
            }
          }
        }
      } else {
        return "بيانات اليوم في ساعات العمل غير صالحة";
      }
    }
  }

  return null;
}

/**
 * Normalizes a tenant workingHours object into clean zero-padded HH:MM times
 * while preserving all supported production shapes (`days`, `friday`, `shifts`, `start`/`end`).
 * Returns `undefined` when no working hours are configured.
 */
export function normalizeWorkingHours(raw: unknown): TenantWorkingHoursConfig | undefined {
  if (!isPlainObject(raw)) return undefined;
  const out: TenantWorkingHoursConfig = {};

  const startStr = normalizeTimeStr(raw.start);
  const endStr = normalizeTimeStr(raw.end);
  if (startStr && endStr && parseMinutes(startStr) !== parseMinutes(endStr)) {
    out.start = startStr;
    out.end = endStr;
  }

  if (Array.isArray(raw.shifts)) {
    const shifts = normalizeShifts(raw.shifts);
    if (shifts.length > 0) out.shifts = shifts;
  }

  if (isPlainObject(raw.friday)) {
    if (raw.friday.closed === true) {
      out.friday = { closed: true };
    } else {
      const fStart = normalizeTimeStr(raw.friday.start);
      const fEnd = normalizeTimeStr(raw.friday.end);
      if (fStart && fEnd && parseMinutes(fStart) !== parseMinutes(fEnd)) {
        out.friday = { start: fStart, end: fEnd };
      }
    }
  }

  if (isPlainObject(raw.days)) {
    const days: Partial<Record<DayKey, WorkingShift[]>> = {};
    let hasDay = false;
    for (const dayKey of DAY_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(raw.days, dayKey)) continue;
      const entry = raw.days[dayKey];
      if (entry === undefined) continue;
      if (Array.isArray(entry)) {
        days[dayKey] = normalizeShifts(entry);
        hasDay = true;
      } else if (isPlainObject(entry)) {
        if (entry.closed === true) {
          days[dayKey] = [];
          hasDay = true;
        } else if (Array.isArray(entry.shifts)) {
          days[dayKey] = normalizeShifts(entry.shifts);
          hasDay = true;
        } else {
          const dStart = normalizeTimeStr(entry.start);
          const dEnd = normalizeTimeStr(entry.end);
          days[dayKey] =
            dStart && dEnd && parseMinutes(dStart) !== parseMinutes(dEnd)
              ? [{ start: dStart, end: dEnd }]
              : [];
          hasDay = true;
        }
      }
    }
    if (hasDay) out.days = days;
  }

  return hasAnyConfiguredHours(out) ? out : undefined;
}

function resolveDayEntryShifts(entry: DayScheduleEntry | undefined): {
  closed: boolean;
  shifts: WorkingShift[];
} {
  if (Array.isArray(entry)) {
    const shifts = normalizeShifts(entry);
    return { closed: shifts.length === 0, shifts };
  }
  if (entry && typeof entry === "object") {
    if (entry.closed === true) {
      return { closed: true, shifts: [] };
    }
    const shifts = Array.isArray(entry.shifts)
      ? normalizeShifts(entry.shifts)
      : entry.start && entry.end
        ? normalizeShifts([{ start: entry.start, end: entry.end }])
        : [];
    return { closed: shifts.length === 0, shifts };
  }
  return { closed: true, shifts: [] };
}

/**
 * Resolves the effective schedule for a single weekday given a configured
 * TenantWorkingHoursConfig, matching production precedence:
 * 1. `days[dayKey]`
 * 2. `friday` rule (when dayKey === "friday")
 * 3. `shifts`
 * 4. `start`/`end`
 * 5. If `days` was configured without this dayKey and no fallback range exists -> closed
 */
export function resolveShiftsForDay(
  workingHours: TenantWorkingHoursConfig | null | undefined,
  dayKey: DayKey
): { configured: boolean; closed: boolean; shifts: WorkingShift[] } {
  if (!hasAnyConfiguredHours(workingHours)) {
    return { configured: false, closed: false, shifts: [] };
  }
  const wh = workingHours!;

  if (wh.days && Object.prototype.hasOwnProperty.call(wh.days, dayKey) && wh.days[dayKey] !== undefined) {
    const res = resolveDayEntryShifts(wh.days[dayKey]);
    return { configured: true, closed: res.closed, shifts: res.shifts };
  }

  if (dayKey === "friday" && wh.friday) {
    if (wh.friday.closed === true) {
      return { configured: true, closed: true, shifts: [] };
    }
    if (wh.friday.start && wh.friday.end) {
      const shifts = normalizeShifts([{ start: wh.friday.start, end: wh.friday.end }]);
      if (shifts.length > 0) {
        return { configured: true, closed: false, shifts };
      }
    }
  }

  const genericShifts = normalizeShifts(wh.shifts);
  if (genericShifts.length > 0) {
    return { configured: true, closed: false, shifts: genericShifts };
  }

  if (wh.start && wh.end) {
    const shifts = normalizeShifts([{ start: wh.start, end: wh.end }]);
    if (shifts.length > 0) {
      return { configured: true, closed: false, shifts };
    }
  }

  if (wh.days && Object.keys(wh.days).length > 0) {
    return { configured: true, closed: true, shifts: [] };
  }

  return { configured: false, closed: false, shifts: [] };
}

function defaultBookingSlotsForLocale(locale: "ar" | "en"): BookingTimeSlot[] {
  if (locale === "ar") return DEFAULT_BOOKING_SLOTS;
  return DEFAULT_BOOKING_SLOT_MINUTES.map((mins) => ({
    value: formatHHMM(mins),
    label: formatSlotLabel(mins, locale),
  }));
}

function expandShiftsToSlots(
  shifts: WorkingShift[],
  stepMinutes: number,
  locale: "ar" | "en" = "ar"
): BookingTimeSlot[] {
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
      slots.push({ value, label: formatSlotLabel(t, locale) });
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
  stepMinutes = 60,
  locale: "ar" | "en" = "ar",
  options?: { isLodging?: boolean }
): { slots: BookingTimeSlot[]; closed: boolean; usingDefault: boolean } {
  if (options?.isLodging || !hasAnyConfiguredHours(workingHours)) {
    return { slots: defaultBookingSlotsForLocale(locale), closed: false, usingDefault: true };
  }

  const wh = workingHours!;
  const dayKey = dayKeyFromDateStr(dateStr);

  if (dayKey) {
    const day = resolveShiftsForDay(wh, dayKey);
    if (day.configured) {
      if (day.closed || day.shifts.length === 0) {
        return { slots: [], closed: true, usingDefault: false };
      }
      return {
        slots: expandShiftsToSlots(day.shifts, stepMinutes, locale),
        closed: false,
        usingDefault: false,
      };
    }
  }

  // No date selected yet: use generic shifts, first open day, or start/end
  const genericShifts = normalizeShifts(wh.shifts);
  if (genericShifts.length > 0) {
    return {
      slots: expandShiftsToSlots(genericShifts, stepMinutes, locale),
      closed: false,
      usingDefault: false,
    };
  }

  if (!dayKey && wh.days && typeof wh.days === "object") {
    for (const key of JS_DAY_TO_KEY) {
      const entry = wh.days[key];
      if (!entry) continue;
      const res = resolveDayEntryShifts(entry);
      if (!res.closed && res.shifts.length > 0) {
        return {
          slots: expandShiftsToSlots(res.shifts, stepMinutes, locale),
          closed: false,
          usingDefault: false,
        };
      }
    }
  }

  if (wh.start && wh.end) {
    const shifts = normalizeShifts([{ start: wh.start, end: wh.end }]);
    if (shifts.length > 0) {
      return {
        slots: expandShiftsToSlots(shifts, stepMinutes, locale),
        closed: false,
        usingDefault: false,
      };
    }
  }

  return { slots: defaultBookingSlotsForLocale(locale), closed: false, usingDefault: true };
}

function formatShiftsLabel(shifts: WorkingShift[], locale: "ar" | "en"): string {
  if (shifts.length === 0) {
    return locale === "en" ? "Closed" : "مغلق";
  }
  const sep = locale === "en" ? ", " : "، ";
  return shifts
    .map((shift) => {
      const s = parseMinutes(shift.start);
      const e = parseMinutes(shift.end);
      if (s == null || e == null) return "";
      return `${formatDisplayTime(s, locale)} – ${formatDisplayTime(e, locale)}`;
    })
    .filter(Boolean)
    .join(sep);
}

function formatDaysGroupLabel(days: DayKey[], locale: "ar" | "en"): string {
  const names = locale === "en" ? DAY_NAMES_EN : DAY_NAMES_AR;
  if (days.length === 1) return names[days[0]];
  if (days.length === 2) {
    return locale === "en"
      ? `${names[days[0]]} & ${names[days[1]]}`
      : `${names[days[0]]} و${names[days[1]]}`;
  }
  return `${names[days[0]]} – ${names[days[days.length - 1]]}`;
}

/**
 * Formats a tenant's configured working hours into compact grouped display rows,
 * merging consecutive days with identical shifts (and returning a single "Daily" / "يومياً"
 * row when all 7 days match).
 */
export function formatWorkingHoursRows(
  workingHours: TenantWorkingHoursConfig | null | undefined,
  locale: "ar" | "en" = "ar"
): WorkingHoursDisplayRow[] {
  if (!hasAnyConfiguredHours(workingHours)) return [];

  const resolved = DAY_KEYS.map((day) => {
    const daySched = resolveShiftsForDay(workingHours, day);
    const closed = !daySched.configured || daySched.closed || daySched.shifts.length === 0;
    const shifts = closed ? [] : daySched.shifts;
    const sig = closed ? "CLOSED" : shifts.map((s) => `${s.start}-${s.end}`).join("|");
    return { day, closed, shifts, sig };
  });

  if (resolved.every((r) => r.sig === resolved[0].sig)) {
    const first = resolved[0];
    return [
      {
        daysLabel: locale === "en" ? "Daily" : "يومياً",
        hoursLabel: formatShiftsLabel(first.shifts, locale),
        closed: first.closed,
      },
    ];
  }

  // Rotate starting day so a run wrapping Saturday -> Sunday isn't split across rows.
  let startIdx = 0;
  if (resolved[0].sig === resolved[6].sig) {
    if (resolved[0].closed) {
      // Closed run wraps Sat->Sun (e.g. Mon–Fri open): start on first open day after Sunday.
      const firstOpen = resolved.findIndex((r) => r.sig !== resolved[0].sig);
      startIdx = firstOpen >= 0 ? firstOpen : 0;
    } else {
      // Open run wraps Sat->Sun (e.g. Sat–Thu or Sat–Wed): start at the beginning of that open run.
      let idx = 6;
      while (idx > 0 && resolved[idx - 1].sig === resolved[0].sig) {
        idx -= 1;
      }
      startIdx = idx;
    }
  }

  const ordered = [...resolved.slice(startIdx), ...resolved.slice(0, startIdx)];
  const rows: WorkingHoursDisplayRow[] = [];

  let i = 0;
  while (i < ordered.length) {
    const base = ordered[i];
    const groupDays: DayKey[] = [base.day];
    let j = i + 1;
    while (j < ordered.length && ordered[j].sig === base.sig) {
      groupDays.push(ordered[j].day);
      j += 1;
    }
    rows.push({
      daysLabel: formatDaysGroupLabel(groupDays, locale),
      hoursLabel: formatShiftsLabel(base.shifts, locale),
      closed: base.closed,
    });
    i = j;
  }

  return rows;
}

/**
 * Computes real open/closed status in Asia/Riyadh (UTC+3, no DST),
 * supporting split shifts, closed days, and overnight shifts crossing midnight.
 */
export function getOpenStatusNow(
  workingHours: TenantWorkingHoursConfig | null | undefined,
  now: Date = new Date()
): OpenStatusResult {
  if (!hasAnyConfiguredHours(workingHours)) {
    return {
      isOpen: false,
      labelAr: "مغلق الآن",
      labelEn: "Closed Now",
    };
  }

  const riyadh = new Date(now.getTime() + RIYADH_OFFSET_MS);
  const dayIdx = riyadh.getUTCDay();
  const currentMin = riyadh.getUTCHours() * 60 + riyadh.getUTCMinutes();
  const todayKey = JS_DAY_TO_KEY[dayIdx];
  const prevKey = JS_DAY_TO_KEY[(dayIdx + 6) % 7];

  // 1. Check yesterday's overnight shift extending past midnight into today.
  const prevDay = resolveShiftsForDay(workingHours, prevKey);
  if (prevDay.configured && !prevDay.closed) {
    for (const shift of prevDay.shifts) {
      const s = parseMinutes(shift.start);
      const e = parseMinutes(shift.end);
      if (s == null || e == null) continue;
      if (e <= s && currentMin < e) {
        const closesAt = formatHHMM(e);
        return {
          isOpen: true,
          closesAt,
          labelAr: `مفتوح الآن • يغلق ${formatDisplayTime(e, "ar")}`,
          labelEn: `Open Now • Closes ${formatDisplayTime(e, "en")}`,
        };
      }
    }
  }

  // 2. Check today's shifts.
  const today = resolveShiftsForDay(workingHours, todayKey);
  if (today.configured && !today.closed) {
    for (const shift of today.shifts) {
      const s = parseMinutes(shift.start);
      const e = parseMinutes(shift.end);
      if (s == null || e == null) continue;
      const inNormal = e > s && currentMin >= s && currentMin < e;
      const inOvernight = e <= s && currentMin >= s;
      if (inNormal || inOvernight) {
        const closesAt = formatHHMM(e);
        return {
          isOpen: true,
          closesAt,
          labelAr: `مفتوح الآن • يغلق ${formatDisplayTime(e, "ar")}`,
          labelEn: `Open Now • Closes ${formatDisplayTime(e, "en")}`,
        };
      }
    }
  }

  // 3. Closed now: find next opening shift today (e.g. second shift after midday break).
  if (today.configured && !today.closed) {
    const upcomingToday = today.shifts
      .map((sh) => parseMinutes(sh.start))
      .filter((m): m is number => m != null && m > currentMin)
      .sort((a, b) => a - b);
    if (upcomingToday.length > 0) {
      const nextMin = upcomingToday[0];
      return {
        isOpen: false,
        opensAt: formatHHMM(nextMin),
        labelAr: `مغلق الآن • يفتح ${formatDisplayTime(nextMin, "ar")}`,
        labelEn: `Closed Now • Opens ${formatDisplayTime(nextMin, "en")}`,
      };
    }
  }

  // 4. Find next opening shift in the upcoming 7 days.
  for (let offset = 1; offset <= 7; offset += 1) {
    const nextKey = JS_DAY_TO_KEY[(dayIdx + offset) % 7];
    const nextDay = resolveShiftsForDay(workingHours, nextKey);
    if (!nextDay.configured || nextDay.closed || nextDay.shifts.length === 0) continue;
    const earliest = nextDay.shifts
      .map((sh) => parseMinutes(sh.start))
      .filter((m): m is number => m != null)
      .sort((a, b) => a - b)[0];
    if (earliest == null) continue;
    const opensAt = formatHHMM(earliest);
    if (offset === 1) {
      return {
        isOpen: false,
        opensAt,
        labelAr: `مغلق الآن • يفتح غداً ${formatDisplayTime(earliest, "ar")}`,
        labelEn: `Closed Now • Opens tomorrow ${formatDisplayTime(earliest, "en")}`,
      };
    }
    return {
      isOpen: false,
      opensAt,
      labelAr: `مغلق الآن • يفتح ${DAY_NAMES_AR[nextKey]} ${formatDisplayTime(earliest, "ar")}`,
      labelEn: `Closed Now • Opens ${DAY_NAMES_EN[nextKey]} ${formatDisplayTime(earliest, "en")}`,
    };
  }

  return {
    isOpen: false,
    labelAr: "مغلق الآن",
    labelEn: "Closed Now",
  };
}

/**
 * Server-side enforcement helper: validates whether a booking date + HH:MM time
 * falls inside the tenant's configured working hours.
 * Returns `{ allowed: true }` when no working hours are configured.
 */
export function isDateTimeWithinWorkingHours(
  workingHours: TenantWorkingHoursConfig | null | undefined,
  dateStr: string,
  timeStr: string,
  options?: { isLodging?: boolean }
): { allowed: boolean; reason?: string } {
  if (options?.isLodging || !hasAnyConfiguredHours(workingHours)) {
    return { allowed: true };
  }

  const dayKey = dayKeyFromDateStr(dateStr);
  if (!dayKey) {
    return { allowed: false, reason: "تاريخ الحجز غير صالح" };
  }

  const timeMin = parseMinutes(timeStr);
  if (timeMin == null) {
    return { allowed: false, reason: "وقت الحجز غير صالح" };
  }

  const day = resolveShiftsForDay(workingHours, dayKey);
  if (!day.configured) {
    return { allowed: true };
  }
  if (day.closed || day.shifts.length === 0) {
    return {
      allowed: false,
      reason: "المنشأة مغلقة في التاريخ المختار — يرجى اختيار يوم آخر",
    };
  }

  for (const shift of day.shifts) {
    const startMin = parseMinutes(shift.start);
    const endMin = parseMinutes(shift.end);
    if (startMin == null || endMin == null) continue;
    if (endMin > startMin) {
      if (timeMin >= startMin && timeMin < endMin) {
        return { allowed: true };
      }
    } else {
      // Overnight shift (e.g. 20:00 - 02:00)
      if (timeMin >= startMin || timeMin < endMin) {
        return { allowed: true };
      }
    }
  }

  return {
    allowed: false,
    reason: "الوقت المختار خارج ساعات العمل المتاحة لهذا اليوم",
  };
}
