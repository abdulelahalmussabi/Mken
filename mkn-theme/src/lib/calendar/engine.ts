import crypto from "node:crypto";
import type {
  AvailableSlot,
  CalendarAppointment,
  CalendarAppointmentStatus,
  CalendarDayKey,
  CalendarResource,
  CalendarService,
  CalendarSlotHold,
  CalendarSpecialHours,
  CalendarStaff,
  CancellationPolicy,
  DaySchedule,
  RecurringFrequency,
  RefundStatus,
  TimeShift,
  WeeklyWorkingHours,
} from "./types";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9._:-]{8,128}$/;

/** Normalizes and validates an Idempotency-Key (header or body). */
export function normalizeIdempotencyKey(raw: unknown): string | null {
  const val = String(raw || "").trim();
  if (!val || !IDEMPOTENCY_KEY_RE.test(val)) return null;
  return val;
}

/** Detects Postgres / PostgREST errors caused by unapplied optional schema migrations. */
export function isMissingCalendarSchemaError(
  err: { code?: string; message?: string } | null | undefined
): boolean {
  if (!err) return false;
  const code = String(err.code || "");
  if (
    code === "42P01" ||
    code === "42703" ||
    code === "42883" ||
    code === "PGRST202" ||
    code === "PGRST204" ||
    code === "PGRST205"
  ) {
    return true;
  }
  const msg = String(err.message || "").toLowerCase();
  return (
    msg.includes("does not exist") ||
    msg.includes("could not find the table") ||
    msg.includes("could not find the function") ||
    msg.includes("could not find the") && msg.includes("column")
  );
}

/**
 * Validates that a caller-supplied slot hold belongs to this tenant/slot,
 * has not been released, and has not expired.
 */
export function validateSlotHoldForBooking(
  hold: CalendarSlotHold | null | undefined,
  expected: {
    tenantId: string;
    startAt: string;
    staffId?: string | null;
    resourceId?: string | null;
  },
  now = new Date()
): { ok: boolean; reason?: string } {
  if (!hold) {
    return { ok: false, reason: "رمز الحجز المؤقت غير صالح أو غير موجود" };
  }
  if (hold.tenantId !== expected.tenantId) {
    return { ok: false, reason: "رمز الحجز المؤقت لا يخص هذه المنشأة" };
  }
  if (hold.releasedAt) {
    return { ok: false, reason: "تم استخدام أو تحرير الحجز المؤقت مسبقاً" };
  }
  const expMs = Date.parse(hold.expiresAt);
  if (!Number.isFinite(expMs) || expMs <= now.getTime()) {
    return { ok: false, reason: "انتهت صلاحية الحجز المؤقت للفترة، يرجى إعادة اختيار الوقت" };
  }
  if (Date.parse(hold.startAt) !== Date.parse(expected.startAt)) {
    return { ok: false, reason: "رمز الحجز المؤقت لا يطابق الوقت المختار" };
  }
  if (
    expected.staffId &&
    expected.staffId !== "any" &&
    hold.staffId &&
    hold.staffId !== expected.staffId
  ) {
    return { ok: false, reason: "رمز الحجز المؤقت لا يطابق المختص المختار" };
  }
  if (expected.resourceId && hold.resourceId && hold.resourceId !== expected.resourceId) {
    return { ok: false, reason: "رمز الحجز المؤقت لا يطابق الغرفة أو المورد المختار" };
  }
  return { ok: true };
}

/** Normalizes and validates a customer email address (primary identity per tenant). */
export function normalizeCustomerEmail(raw: unknown): string | null {
  const email = String(raw || "").trim().toLowerCase();
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) return null;
  return email;
}

/**
 * Determines the refund status to record when an appointment is cancelled/deleted,
 * strictly following the service's cancellation policy (never triggers an external gateway).
 */
export function resolveCancellationRefundStatus(
  policy: CancellationPolicy | null | undefined,
  depositPaid: boolean
): RefundStatus {
  if (!depositPaid) return "none";
  if (policy === "non_refundable") return "non_refundable";
  if (policy === "partial") return "partial_refund_pending";
  return "pending_refund";
}

/**
 * Customer edit/cancel guard: customers cannot edit or cancel past, completed,
 * already-cancelled, or no-show appointments.
 */
export function canCustomerModifyAppointment(
  appointment: { startAt: string; status: CalendarAppointmentStatus },
  now = new Date()
): { ok: boolean; reason?: string } {
  if (appointment.status === "completed") {
    return { ok: false, reason: "لا يمكن تعديل أو إلغاء موعد مكتمل" };
  }
  if (appointment.status === "cancelled" || appointment.status === "no_show") {
    return { ok: false, reason: "هذا الموعد ملغي مسبقاً ولا يمكن تعديله" };
  }
  const startMs = Date.parse(appointment.startAt);
  if (!Number.isFinite(startMs) || startMs <= now.getTime()) {
    return { ok: false, reason: "لا يمكن تعديل موعد سابق أو بدأ وقته" };
  }
  return { ok: true };
}

const DAY_KEYS: CalendarDayKey[] = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];

/** Active statuses that occupy staff/resource time on the calendar. */
export const BLOCKING_APPOINTMENT_STATUSES: ReadonlySet<CalendarAppointmentStatus> = new Set([
  "booked",
  "confirmed",
]);

/** Allowed one-way status transitions (single source of truth). */
export const ALLOWED_STATUS_TRANSITIONS: Record<
  CalendarAppointmentStatus,
  readonly CalendarAppointmentStatus[]
> = {
  booked: ["confirmed", "completed", "cancelled", "no_show"],
  confirmed: ["completed", "cancelled", "no_show"],
  completed: [],
  cancelled: [],
  no_show: [],
};

export function validateStatusTransition(
  from: CalendarAppointmentStatus,
  to: CalendarAppointmentStatus
): { ok: boolean; reason?: string } {
  if (from === to) return { ok: true };
  const allowed = ALLOWED_STATUS_TRANSITIONS[from] || [];
  if (allowed.includes(to)) return { ok: true };
  return {
    ok: false,
    reason: `لا يمكن تغيير حالة الموعد من "${from}" إلى "${to}"`,
  };
}

/** Strict half-open interval overlap check: [aStart, aEnd) overlaps [bStart, bEnd). */
export function hasIntervalOverlap(
  aStartMs: number,
  aEndMs: number,
  bStartMs: number,
  bEndMs: number
): boolean {
  return aStartMs < bEndMs && bStartMs < aEndMs;
}

export function parseHHMM(raw: string): number | null {
  const m = String(raw || "").trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min) || min > 59) return null;
  if (h === 24 && min === 0) return 1440;
  if (h > 23) return null;
  return h * 60 + min;
}

export function formatHHMM(totalMinutes: number): string {
  const norm = ((totalMinutes % 1440) + 1440) % 1440;
  const h = String(Math.floor(norm / 60)).padStart(2, "0");
  const m = String(norm % 60).padStart(2, "0");
  return `${h}:${m}`;
}

export function formatArabicTimeLabel(totalMinutes: number): string {
  const norm = ((totalMinutes % 1440) + 1440) % 1440;
  const h24 = Math.floor(norm / 60);
  const m = norm % 60;
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const hh = String(h12).padStart(2, "0");
  const mm = String(m).padStart(2, "0");
  const period = h24 < 12 ? "صباحاً" : h24 === 12 || h24 === 13 ? "ظهراً" : "مساءً";
  return `${hh}:${mm} ${period}`;
}

export function dayKeyFromDate(dateStr: string): CalendarDayKey | null {
  const m = String(dateStr || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(d.getTime())) return null;
  return DAY_KEYS[d.getUTCDay()] || null;
}

/**
 * Converts a local date ("YYYY-MM-DD") + minute offset (may exceed 1440 for overnight
 * Ramadan shifts) into UTC milliseconds using fixed timezone offset (Asia/Riyadh = +180).
 */
export function localDateMinutesToUtcMs(
  dateStr: string,
  minuteOfDay: number,
  timezoneOffsetMinutes = 180
): number {
  const m = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) throw new Error(`Invalid date: ${dateStr}`);
  const baseUtc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0);
  return baseUtc + (minuteOfDay - timezoneOffsetMinutes) * 60_000;
}

interface MinuteRange {
  start: number;
  end: number;
}

function normalizeShiftsToMinuteRanges(shifts: TimeShift[] | undefined): MinuteRange[] {
  if (!Array.isArray(shifts)) return [];
  const ranges: MinuteRange[] = [];
  for (const s of shifts) {
    const start = parseHHMM(s.start);
    const end = parseHHMM(s.end);
    if (start == null || end == null || start === end) continue;
    // Support overnight Ramadan shifts such as 21:00 -> 02:00 (end <= start means next day)
    ranges.push({ start, end: end > start ? end : end + 1440 });
  }
  ranges.sort((a, b) => a.start - b.start);
  return ranges;
}

function intersectMinuteRanges(a: MinuteRange[], b: MinuteRange[]): MinuteRange[] {
  const out: MinuteRange[] = [];
  for (const ra of a) {
    for (const rb of b) {
      const start = Math.max(ra.start, rb.start);
      const end = Math.min(ra.end, rb.end);
      if (end > start) out.push({ start, end });
    }
  }
  return out;
}

function subtractMinuteRanges(
  base: MinuteRange[],
  breaks: MinuteRange[]
): MinuteRange[] {
  if (!breaks.length || !base.length) return base;
  let current = base;
  for (const brk of breaks) {
    const next: MinuteRange[] = [];
    for (const seg of current) {
      if (brk.end <= seg.start || brk.start >= seg.end) {
        next.push(seg);
      } else {
        if (brk.start > seg.start) next.push({ start: seg.start, end: brk.start });
        if (brk.end < seg.end) next.push({ start: brk.end, end: seg.end });
      }
    }
    current = next;
  }
  return current;
}

function resolveWeeklyRanges(
  hours: WeeklyWorkingHours | null | undefined,
  dayKey: CalendarDayKey
): MinuteRange[] {
  if (!hours) return [];
  const dayCfg: DaySchedule | undefined = hours[dayKey];
  if (!dayCfg) return [];
  if (dayCfg.closed) return [];
  const shifts = normalizeShiftsToMinuteRanges(dayCfg.shifts);
  const breaks = normalizeShiftsToMinuteRanges(dayCfg.breaks);
  return subtractMinuteRanges(shifts, breaks);
}

function findApplicableSpecialHours(
  specialHours: CalendarSpecialHours[],
  dateStr: string,
  filter: { branchId?: string | null; staffId?: string | null; resourceId?: string | null }
): CalendarSpecialHours | null {
  // Most specific wins: staff/resource override -> branch override -> tenant-wide override
  const matching = specialHours.filter((sh) => sh.dateFrom <= dateStr && dateStr <= sh.dateTo);
  if (!matching.length) return null;

  if (filter.staffId) {
    const staffExact = matching.find((sh) => sh.staffId === filter.staffId);
    if (staffExact) return staffExact;
  }
  if (filter.resourceId) {
    const resExact = matching.find((sh) => sh.resourceId === filter.resourceId);
    if (resExact) return resExact;
  }
  if (filter.branchId) {
    const branchExact = matching.find(
      (sh) => !sh.staffId && !sh.resourceId && sh.branchId === filter.branchId
    );
    if (branchExact) return branchExact;
  }
  const tenantWide = matching.find((sh) => !sh.staffId && !sh.resourceId && !sh.branchId);
  return tenantWide || null;
}

/**
 * Shared holiday/closure check usable by BOTH slot/hourly availability AND nightly
 * hospitality availability so closures in cal_special_hours apply consistently.
 */
export function isDateBlockedBySpecialHours(
  dateStr: string,
  specialHours: CalendarSpecialHours[],
  scope: { branchId?: string | null; staffId?: string | null; resourceId?: string | null } = {}
): boolean {
  const override = findApplicableSpecialHours(specialHours, dateStr, scope);
  return Boolean(override?.isClosed);
}

function resolveEffectiveRangesForEntity(
  dateStr: string,
  dayKey: CalendarDayKey,
  baseHours: WeeklyWorkingHours | null | undefined,
  fallbackHours: WeeklyWorkingHours | null | undefined,
  specialHours: CalendarSpecialHours[],
  scope: { branchId?: string | null; staffId?: string | null; resourceId?: string | null }
): MinuteRange[] {
  const override = findApplicableSpecialHours(specialHours, dateStr, scope);
  if (override) {
    if (override.isClosed) return [];
    const overrideRanges = normalizeShiftsToMinuteRanges(override.shifts);
    const overrideBreaks = normalizeShiftsToMinuteRanges(override.breaks);
    if (overrideRanges.length > 0) return subtractMinuteRanges(overrideRanges, overrideBreaks);
    return [];
  }
  const primary = resolveWeeklyRanges(baseHours, dayKey);
  if (primary.length > 0) return primary;
  // If explicitly closed in baseHours, respect closed
  if (baseHours && baseHours[dayKey]?.closed) return [];
  return resolveWeeklyRanges(fallbackHours, dayKey);
}

export interface ComputeAvailabilityInput {
  date: string; // YYYY-MM-DD
  service: CalendarService;
  branchWorkingHours?: WeeklyWorkingHours | null;
  branchId?: string | null;
  staffList: CalendarStaff[];
  resources: CalendarResource[];
  specialHours: CalendarSpecialHours[];
  existingAppointments: CalendarAppointment[];
  activeSlotHolds: CalendarSlotHold[];
  /**
   * Busy external calendar blocks (e.g. Google Calendar read-only sync).
   * - staffId set: blocks that specific staff member's slots only.
   * - staffId null/undefined: owner-level block; blocks unassigned slots only
   *   (never blocks unrelated staff/lawyers).
   */
  externalBusyBlocks?: Array<{ staffId?: string | null; startAt: string; endAt: string }>;
  requestedStaffId?: string | null; // null or "any" means any eligible staff
  requestedResourceId?: string | null;
  ignoreAppointmentId?: string | null; // used when rescheduling an existing appointment
  ignoreHoldToken?: string | null;     // used when converting caller's own hold into booking
  slotStepMinutes?: number;
  now?: Date;
  timezoneOffsetMinutes?: number;
}

/**
 * SINGLE SOURCE OF TRUTH for availability.
 * Used by BOTH the merchant calendar and the customer 24/7 self-booking page,
 * guaranteeing they can never disagree.
 */
export function computeAvailableSlots(input: ComputeAvailabilityInput): AvailableSlot[] {
  const dayKey = dayKeyFromDate(input.date);
  if (!dayKey) return [];

  const nowMs = (input.now ?? new Date()).getTime();
  const tzOffset = input.timezoneOffsetMinutes ?? 180; // Asia/Riyadh UTC+3
  const step = Math.max(5, Math.min(60, input.slotStepMinutes ?? 15));
  const duration = input.service.durationMinutes;
  const buffer = Math.max(0, input.service.bufferMinutes);
  const totalOccupiedMin = duration + buffer;

  // Check branch/tenant-wide closure first
  const branchOverride = findApplicableSpecialHours(input.specialHours, input.date, {
    branchId: input.branchId,
  });
  if (branchOverride?.isClosed) return [];

  // Filter active blocking appointments (cancelled / no_show / completed do NOT block)
  const blockingAppointments = input.existingAppointments.filter((a) => {
    if (input.ignoreAppointmentId && a.id === input.ignoreAppointmentId) return false;
    return BLOCKING_APPOINTMENT_STATUSES.has(a.status);
  });

  // Filter active, non-expired, unreleased slot holds
  const blockingHolds = input.activeSlotHolds.filter((h) => {
    if (input.ignoreHoldToken && h.holdToken === input.ignoreHoldToken) return false;
    if (h.releasedAt) return false;
    const expMs = Date.parse(h.expiresAt);
    return Number.isFinite(expMs) && expMs > nowMs;
  });

  // Pre-parse busy intervals per staff, per resource, and for unassigned (no-staff, no-resource) slots
  const staffBusy = new Map<string, Array<{ start: number; end: number }>>();
  const resourceBusy = new Map<string, Array<{ start: number; end: number }>>();
  const unassignedBusy: Array<{ start: number; end: number }> = [];

  const pushBusy = (
    map: Map<string, Array<{ start: number; end: number }>>,
    id: string | null | undefined,
    startIso: string,
    endIso: string
  ) => {
    if (!id) return;
    const s = Date.parse(startIso);
    const e = Date.parse(endIso);
    if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return;
    const list = map.get(id) || [];
    list.push({ start: s, end: e });
    map.set(id, list);
  };

  const pushUnassignedBusy = (
    branchId: string | null | undefined,
    startIso: string,
    endIso: string
  ) => {
    if (input.branchId && branchId && branchId !== input.branchId) return;
    const s = Date.parse(startIso);
    const e = Date.parse(endIso);
    if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return;
    unassignedBusy.push({ start: s, end: e });
  };

  for (const appt of blockingAppointments) {
    pushBusy(staffBusy, appt.staffId, appt.startAt, appt.bufferEndAt || appt.endAt);
    pushBusy(resourceBusy, appt.resourceId, appt.startAt, appt.bufferEndAt || appt.endAt);
    if (!appt.staffId && !appt.resourceId) {
      pushUnassignedBusy(appt.branchId, appt.startAt, appt.bufferEndAt || appt.endAt);
    }
  }
  for (const hold of blockingHolds) {
    pushBusy(staffBusy, hold.staffId, hold.startAt, hold.bufferEndAt || hold.endAt);
    pushBusy(resourceBusy, hold.resourceId, hold.startAt, hold.bufferEndAt || hold.endAt);
    if (!hold.staffId && !hold.resourceId) {
      pushUnassignedBusy(hold.branchId, hold.startAt, hold.bufferEndAt || hold.endAt);
    }
  }
  for (const block of input.externalBusyBlocks || []) {
    if (block.staffId) {
      pushBusy(staffBusy, block.staffId, block.startAt, block.endAt);
    } else {
      pushUnassignedBusy(null, block.startAt, block.endAt);
    }
  }

  const isFree = (
    map: Map<string, Array<{ start: number; end: number }>>,
    id: string,
    startMs: number,
    endMs: number
  ): boolean => {
    const busy = map.get(id);
    if (!busy || busy.length === 0) return true;
    return !busy.some((b) => hasIntervalOverlap(startMs, endMs, b.start, b.end));
  };

  // Eligible staff
  const wantsSpecificStaff =
    Boolean(input.requestedStaffId) && input.requestedStaffId !== "any";

  let eligibleStaff: CalendarStaff[] = [];
  if (input.service.staffRequired) {
    eligibleStaff = input.staffList.filter((s) => {
      if (!s.isActive) return false;
      if (wantsSpecificStaff && s.id !== input.requestedStaffId) return false;
      if (s.serviceIds.length > 0 && !s.serviceIds.includes(input.service.id)) return false;
      return true;
    });
    if (eligibleStaff.length === 0) return [];
  }

  // Eligible resources (only 'slot' booking unit for Phase 1; 'nightly' reserved for Phase 3)
  const needsResource = Boolean(input.service.resourceTypeRequired) || Boolean(input.requestedResourceId);
  let eligibleResources: CalendarResource[] = [];
  if (needsResource) {
    eligibleResources = input.resources.filter((r) => {
      if (!r.isActive || r.bookingUnit !== "slot") return false;
      if (input.requestedResourceId && r.id !== input.requestedResourceId) return false;
      if (input.service.resourceTypeRequired && r.resourceType !== input.service.resourceTypeRequired) {
        return false;
      }
      return true;
    });
    if (eligibleResources.length === 0) return [];
  }

  // Compute working ranges for each eligible staff and resource
  const staffRanges = new Map<string, MinuteRange[]>();
  for (const s of eligibleStaff) {
    staffRanges.set(
      s.id,
      resolveEffectiveRangesForEntity(
        input.date,
        dayKey,
        s.workingHours,
        input.branchWorkingHours,
        input.specialHours,
        { branchId: s.branchId ?? input.branchId, staffId: s.id }
      )
    );
  }

  const resourceRanges = new Map<string, MinuteRange[]>();
  for (const r of eligibleResources) {
    resourceRanges.set(
      r.id,
      resolveEffectiveRangesForEntity(
        input.date,
        dayKey,
        r.workingHours,
        input.branchWorkingHours,
        input.specialHours,
        { branchId: r.branchId ?? input.branchId, resourceId: r.id }
      )
    );
  }

  // Gather candidate minute windows across all combinations
  const candidateMinutes = new Set<number>();

  if (input.service.staffRequired && needsResource) {
    for (const s of eligibleStaff) {
      const sr = staffRanges.get(s.id) || [];
      for (const r of eligibleResources) {
        const rr = resourceRanges.get(r.id) || [];
        const common = intersectMinuteRanges(sr, rr);
        for (const win of common) {
          for (let m = win.start; m + duration <= win.end; m += step) {
            candidateMinutes.add(m);
          }
        }
      }
    }
  } else if (input.service.staffRequired) {
    for (const s of eligibleStaff) {
      const sr = staffRanges.get(s.id) || [];
      for (const win of sr) {
        for (let m = win.start; m + duration <= win.end; m += step) {
          candidateMinutes.add(m);
        }
      }
    }
  } else if (needsResource) {
    for (const r of eligibleResources) {
      const rr = resourceRanges.get(r.id) || [];
      for (const win of rr) {
        for (let m = win.start; m + duration <= win.end; m += step) {
          candidateMinutes.add(m);
        }
      }
    }
  } else {
    const branchRanges = resolveEffectiveRangesForEntity(
      input.date,
      dayKey,
      input.branchWorkingHours,
      null,
      input.specialHours,
      { branchId: input.branchId }
    );
    for (const win of branchRanges) {
      for (let m = win.start; m + duration <= win.end; m += step) {
        candidateMinutes.add(m);
      }
    }
  }

  const sortedMinutes = Array.from(candidateMinutes).sort((a, b) => a - b);
  const slots: AvailableSlot[] = [];

  for (const startMin of sortedMinutes) {
    const startMs = localDateMinutesToUtcMs(input.date, startMin, tzOffset);
    // Do not return slots in the past
    if (startMs < nowMs) continue;

    const endMs = startMs + duration * 60_000;
    const bufferEndMs = startMs + totalOccupiedMin * 60_000;

    // Check which staff are working & free for [startMs, bufferEndMs)
    const freeStaff = input.service.staffRequired
      ? eligibleStaff.filter((s) => {
          const ranges = staffRanges.get(s.id) || [];
          const withinShift = ranges.some((w) => startMin >= w.start && startMin + duration <= w.end);
          return withinShift && isFree(staffBusy, s.id, startMs, bufferEndMs);
        })
      : [];

    if (input.service.staffRequired && freeStaff.length === 0) continue;

    // Check which resources are open & free for [startMs, bufferEndMs)
    const freeResources = needsResource
      ? eligibleResources.filter((r) => {
          const ranges = resourceRanges.get(r.id) || [];
          const withinShift = ranges.some((w) => startMin >= w.start && startMin + duration <= w.end);
          return withinShift && isFree(resourceBusy, r.id, startMs, bufferEndMs);
        })
      : [];

    if (needsResource && freeResources.length === 0) continue;

    // Services with neither staff nor resource still must not double-book overlapping unassigned slots/holds
    if (!input.service.staffRequired && !needsResource) {
      const blocked = unassignedBusy.some((b) =>
        hasIntervalOverlap(startMs, bufferEndMs, b.start, b.end)
      );
      if (blocked) continue;
    }

    const pickedStaff = freeStaff[0] || null;
    const pickedResource = freeResources[0] || null;

    slots.push({
      startAt: new Date(startMs).toISOString(),
      endAt: new Date(endMs).toISOString(),
      bufferEndAt: new Date(bufferEndMs).toISOString(),
      time: formatHHMM(startMin),
      label: formatArabicTimeLabel(startMin),
      staffId: pickedStaff?.id ?? null,
      staffName: pickedStaff?.name ?? null,
      resourceId: pickedResource?.id ?? null,
      resourceName: pickedResource?.name ?? null,
      availableStaffIds: freeStaff.map((s) => s.id),
      availableResourceIds: freeResources.map((r) => r.id),
    });
  }

  return slots;
}

/**
 * Safe public-booking update for an existing customer row:
 * - Never overwrites existing non-empty name or phone (only fills blank fields).
 * - Never re-enables whatsapp_opt_in / marketing_opt_in and never clears opted_out_at.
 */
export function buildExistingCustomerPublicPatch(
  existing: {
    name?: string | null;
    phone?: string | null;
    total_bookings?: number | null;
    whatsapp_opt_in?: boolean | null;
    marketing_opt_in?: boolean | null;
    opted_out_at?: string | null;
    pdpl_consent_at?: string | null;
  },
  incoming: {
    name?: string | null;
    phone?: string | null;
  },
  nowIso: string = new Date().toISOString()
): Record<string, unknown> {
  const patch: Record<string, unknown> = {
    total_bookings: Number(existing.total_bookings || 0) + 1,
    updated_at: nowIso,
  };
  const existingName = String(existing.name || "").trim();
  const incomingName = String(incoming.name || "").trim();
  if (!existingName && incomingName) {
    patch.name = incomingName;
  }
  const existingPhone = String(existing.phone || "").trim();
  const incomingPhone = String(incoming.phone || "").trim();
  if (!existingPhone && incomingPhone) {
    patch.phone = incomingPhone;
  }
  return patch;
}

/** Secure random token for customer self-service cancel/reschedule link. */
export function generateManageToken(): string {
  return crypto.randomBytes(24).toString("base64url");
}

export function hashManageToken(token: string): string {
  return crypto.createHash("sha256").update(String(token || "")).digest("hex");
}

/** Computes scheduled reminder timestamps (24h before and 2h before), skipping past times. */
export function buildBookingReminderSchedule(
  startAtIso: string,
  now = new Date()
): Array<{ reminderType: "24h_before" | "2h_before"; scheduledFor: string }> {
  const startMs = Date.parse(startAtIso);
  if (!Number.isFinite(startMs)) return [];
  const nowMs = now.getTime();
  const out: Array<{ reminderType: "24h_before" | "2h_before"; scheduledFor: string }> = [];

  const at24h = startMs - 24 * 60 * 60_000;
  if (at24h > nowMs) {
    out.push({ reminderType: "24h_before", scheduledFor: new Date(at24h).toISOString() });
  }
  const at2h = startMs - 2 * 60 * 60_000;
  if (at2h > nowMs) {
    out.push({ reminderType: "2h_before", scheduledFor: new Date(at2h).toISOString() });
  }
  return out;
}

/** Phase 2: Staff commission calculation (rounded to 2 decimal places). */
export function calculateCommission(serviceAmount: number, commissionRatePercent: number): number {
  if (!Number.isFinite(serviceAmount) || !Number.isFinite(commissionRatePercent)) return 0;
  if (serviceAmount <= 0 || commissionRatePercent <= 0) return 0;
  return Math.round(serviceAmount * (commissionRatePercent / 100) * 100) / 100;
}

/** Phase 2: Expand recurring appointment start timestamps. */
export function expandRecurringDates(
  startAtIso: string,
  frequency: RecurringFrequency,
  intervalCount = 1,
  occurrences = 4
): string[] {
  const base = new Date(startAtIso);
  if (Number.isNaN(base.getTime())) return [];
  const step = Math.max(1, Math.min(12, Math.floor(intervalCount)));
  const count = Math.max(1, Math.min(52, Math.floor(occurrences)));
  const results: string[] = [];

  for (let i = 0; i < count; i++) {
    const next = new Date(base.getTime());
    if (frequency === "daily") {
      next.setUTCDate(next.getUTCDate() + i * step);
    } else if (frequency === "weekly") {
      next.setUTCDate(next.getUTCDate() + i * 7 * step);
    } else if (frequency === "biweekly") {
      next.setUTCDate(next.getUTCDate() + i * 14 * step);
    } else if (frequency === "monthly") {
      next.setUTCMonth(next.getUTCMonth() + i * step);
    }
    results.push(next.toISOString());
  }
  return results;
}

/** ZATCA Phase 1/2 TLV Base64 QR generator (15% Saudi VAT). */
export function buildZatcaQrTlv(params: {
  sellerName: string;
  vatNumber: string;
  timestampIso: string;
  totalWithVat: number;
  vatAmount: number;
}): string {
  const encodeField = (tag: number, value: string): Buffer => {
    const valBuf = Buffer.from(value, "utf8");
    return Buffer.concat([Buffer.from([tag, valBuf.length]), valBuf]);
  };
  const payload = Buffer.concat([
    encodeField(1, params.sellerName || "Makkan Merchant"),
    encodeField(2, params.vatNumber || "300000000000003"),
    encodeField(3, params.timestampIso),
    encodeField(4, params.totalWithVat.toFixed(2)),
    encodeField(5, params.vatAmount.toFixed(2)),
  ]);
  return payload.toString("base64");
}
