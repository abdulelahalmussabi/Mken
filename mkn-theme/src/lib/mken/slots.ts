import { DEFAULT_CLIENTS } from "@/data/default-clients";
import { getServiceRoleDb, fetchTenantRow } from "@/lib/mken/tenant";
import {
  buildBookingSlotsForDate,
  isLodgingTenant,
  type TenantWorkingHoursConfig,
} from "@/lib/mken/booking-slots";
import { applyRewaDefaults } from "@/lib/mken/rewa-content";
import { applyAlmahrusaDefaults } from "@/lib/mken/almahrusa-content";
import { applyRewaqDefaults } from "@/lib/mken/rewaq-content";

function parseTime(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function formatTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export async function listOpenSlots({
  tenantSlug,
  date,
  serviceId,
  slotDurationMinutes = 30,
  hoursStart = '09:00',
  hoursEnd = '21:00'
}: {
  tenantSlug: string;
  date: string;
  serviceId?: string;
  slotDurationMinutes?: number;
  hoursStart?: string;
  hoursEnd?: string;
}): Promise<string[]> {
  void serviceId;
  const db = getServiceRoleDb();
  if (!db) return [];

  // Read config from tenant if available
  const normalizedSlug = tenantSlug.trim().toLowerCase();
  const tenant = await fetchTenantRow(normalizedSlug);
  const rawConfig = tenant?.config_data || {};
  const effectiveConfig =
    normalizedSlug === "rewa"
      ? applyRewaDefaults(rawConfig)
      : normalizedSlug === "almahrusa"
        ? applyAlmahrusaDefaults(rawConfig)
        : normalizedSlug === "rewaq"
          ? applyRewaqDefaults(rawConfig)
          : rawConfig;
  const seed = DEFAULT_CLIENTS.find((c) => c.slug === normalizedSlug);
  const lodging = isLodgingTenant({
    config: effectiveConfig,
    tenantType: tenant?.type || seed?.type,
  });

  let finalStart = hoursStart;
  let finalEnd = hoursEnd;
  let finalDuration = slotDurationMinutes;
  let workingHours: TenantWorkingHoursConfig | undefined;

  if (effectiveConfig.booking) {
    const booking = effectiveConfig.booking;
    if (typeof booking.slotDurationMinutes === 'number') {
      finalDuration = booking.slotDurationMinutes;
    }
    if (!lodging) {
      workingHours = booking.workingHours as TenantWorkingHoursConfig | undefined;
      if (workingHours?.start) finalStart = workingHours.start;
      if (workingHours?.end) finalEnd = workingHours.end;
    }
  }

  const hasStructuredRules = Boolean(
    !lodging &&
      workingHours &&
      ((workingHours.days && Object.keys(workingHours.days).length > 0) ||
        workingHours.friday ||
        (Array.isArray(workingHours.shifts) && workingHours.shifts.length > 0))
  );

  let structuredCandidateTimes: string[] | null = null;
  if (hasStructuredRules) {
    const schedule = buildBookingSlotsForDate(workingHours, date, finalDuration);
    if (schedule.closed || schedule.slots.length === 0) {
      return [];
    }
    structuredCandidateTimes = schedule.slots.map((slot) => slot.value);
  }

  // Fetch all pending/confirmed appointments for this date
  const { data, error } = await db
    .from("mken_appointments")
    .select("time")
    .eq("tenant_slug", tenantSlug)
    .eq("date", date)
    .in("status", ["pending", "confirmed"]);

  if (error) return [];

  // The 'time' in DB might be 'HH:MM:SS' or 'HH:MM', so slice(0,5) normalizes to 'HH:MM'
  const bookedTimes = new Set((data || []).map(row => row.time?.slice(0, 5)));

  if (structuredCandidateTimes) {
    return structuredCandidateTimes.filter((timeStr) => !bookedTimes.has(timeStr));
  }

  const startMin = parseTime(finalStart);
  const endMin = parseTime(finalEnd);

  const slots: string[] = [];
  for (let m = startMin; m + finalDuration <= endMin; m += finalDuration) {
    const timeStr = formatTime(m);
    if (!bookedTimes.has(timeStr)) {
      slots.push(timeStr);
    }
  }

  return slots;
}

export async function isSlotFree({
  tenantSlug,
  date,
  time,
  excludeId
}: {
  tenantSlug: string;
  date: string;
  time: string;
  excludeId?: string;
}): Promise<boolean> {
  const db = getServiceRoleDb();
  if (!db) return false;

  // Ensure time is compared in same format, usually "HH:MM"
  const normalizedTime = time.slice(0, 5);

  let query = db
    .from("mken_appointments")
    .select("id")
    .eq("tenant_slug", tenantSlug)
    .eq("date", date)
    .like("time", `${normalizedTime}%`) // matches "HH:MM:SS" or "HH:MM"
    .in("status", ["pending", "confirmed"]);

  if (excludeId) {
    query = query.neq("id", excludeId);
  }

  const { data, error } = await query;
  if (error) return false;

  return data.length === 0;
}
