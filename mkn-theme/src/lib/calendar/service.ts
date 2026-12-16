import type { SupabaseClient } from "@supabase/supabase-js";
import {
  canonicalTenantSlug,
  fetchTenantRow,
  getServiceRoleDb,
} from "@/lib/mken/tenant";
import { resolveTenantCheckoutPublishableKey } from "@/lib/mken/moyasar-tenant";
import { sendOutboundWhatsapp } from "@/lib/mken/whatsapp";
import { tenantWebsiteUrl } from "@/lib/mken/custom-domain";
import { sellerFromConfig } from "@/lib/mken/sale-math";
import {
  buildBookingReminderSchedule,
  buildExistingCustomerPublicPatch,
  buildZatcaQrTlv,
  calculateCommission,
  canCustomerModifyAppointment,
  computeAvailableSlots,
  expandRecurringDates,
  generateManageToken,
  hashManageToken,
  normalizeCustomerEmail,
  resolveCancellationRefundStatus,
  validateStatusTransition,
} from "./engine";
import type {
  AvailableSlot,
  CalendarAppointment,
  CalendarAppointmentSource,
  CalendarAppointmentStatus,
  CalendarBranch,
  CalendarInvoice,
  CalendarPayment,
  CalendarResource,
  CalendarService,
  CalendarSlotHold,
  CalendarSpecialHours,
  CalendarStaff,
  CancellationPolicy,
  RecurringFrequency,
  RefundStatus,
  SpecialHoursKind,
  TimeShift,
  WeeklyWorkingHours,
} from "./types";

/**
 * PII-free security warning logger (follows PR #53 pattern:
 * NEVER logs message content, phone numbers, or customer emails).
 */
export function logCalendarSecurityWarning(
  event: string,
  meta: { route?: string; tenantId?: string; code?: string }
): void {
  console.warn("[mken:calendar:security]", {
    event,
    route: meta.route || "unknown",
    tenantId: meta.tenantId || "unset",
    code: meta.code || "denied",
  });
}

function requireDb(): { db?: SupabaseClient; error?: string } {
  const db = getServiceRoleDb();
  if (!db) return { error: "قاعدة البيانات غير مهيأة على الخادم (SUPABASE_SERVICE_ROLE_KEY)" };
  return { db };
}

function normTenant(tenantId: string): string {
  return canonicalTenantSlug(String(tenantId || "").trim());
}

function isOverlapPgError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === "23P01") return true;
  const msg = String(err.message || "");
  return (
    msg.includes("cal_appointments_no_staff_overlap") ||
    msg.includes("cal_appointments_no_resource_overlap") ||
    msg.includes("conflicting key value violates exclusion constraint")
  );
}

// ---------------------------------------------------------------------------
// Row mappers
// ---------------------------------------------------------------------------

function mapBranch(r: Record<string, unknown>): CalendarBranch {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    name: String(r.name || ""),
    address: (r.address as string) || null,
    phone: (r.phone as string) || null,
    timezone: String(r.timezone || "Asia/Riyadh"),
    workingHours: (r.working_hours as WeeklyWorkingHours) || {},
    isDefault: Boolean(r.is_default),
    isActive: r.is_active !== false,
  };
}

function mapStaff(r: Record<string, unknown>, serviceIds: string[] = []): CalendarStaff {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    branchId: (r.branch_id as string) || null,
    name: String(r.name || ""),
    role: String(r.role || "specialist"),
    phone: (r.phone as string) || null,
    avatarUrl: (r.avatar_url as string) || null,
    color: String(r.color || "#0ea5e9"),
    workingHours: (r.working_hours as WeeklyWorkingHours) || {},
    commissionRate: Number(r.commission_rate || 0),
    serviceIds,
    isActive: r.is_active !== false,
  };
}

function mapService(r: Record<string, unknown>): CalendarService {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    name: String(r.name || ""),
    description: (r.description as string) || null,
    category: String(r.category || "salon"),
    durationMinutes: Number(r.duration_minutes || 30),
    bufferMinutes: Number(r.buffer_minutes || 0),
    price: Number(r.price || 0),
    depositAmount: Number(r.deposit_amount || 0),
    cancellationPolicy:
      r.cancellation_policy === "non_refundable" || r.cancellation_policy === "partial"
        ? r.cancellation_policy
        : "refundable",
    partialRefundPercent: Number(r.partial_refund_percent ?? 50),
    currency: String(r.currency || "SAR"),
    staffRequired: r.staff_required !== false,
    resourceTypeRequired: (r.resource_type_required as string) || null,
    isActive: r.is_active !== false,
  };
}

function mapResource(r: Record<string, unknown>): CalendarResource {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    branchId: (r.branch_id as string) || null,
    name: String(r.name || ""),
    resourceType: String(r.resource_type || "chair"),
    bookingUnit: r.booking_unit === "nightly" ? "nightly" : "slot",
    capacity: Number(r.capacity || 1),
    workingHours: (r.working_hours as WeeklyWorkingHours) || null,
    metadata: (r.metadata as Record<string, unknown>) || {},
    isActive: r.is_active !== false,
  };
}

function mapSpecialHours(r: Record<string, unknown>): CalendarSpecialHours {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    branchId: (r.branch_id as string) || null,
    staffId: (r.staff_id as string) || null,
    resourceId: (r.resource_id as string) || null,
    dateFrom: String(r.date_from || ""),
    dateTo: String(r.date_to || ""),
    isClosed: Boolean(r.is_closed),
    shifts: Array.isArray(r.shifts) ? (r.shifts as TimeShift[]) : [],
    label: (r.label as string) || null,
    kind: (r.kind as SpecialHoursKind) || "special",
  };
}

function mapAppointment(r: Record<string, unknown>): CalendarAppointment {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    branchId: (r.branch_id as string) || null,
    staffId: (r.staff_id as string) || null,
    resourceId: (r.resource_id as string) || null,
    serviceId: (r.service_id as string) || null,
    customerId: (r.customer_id as string) || null,
    customerEmail: String(r.customer_email || ""),
    startAt: String(r.start_at),
    endAt: String(r.end_at),
    bufferEndAt: String(r.buffer_end_at || r.end_at),
    status: (r.status as CalendarAppointmentStatus) || "booked",
    source: (r.source as CalendarAppointmentSource) || "merchant",
    notes: (r.notes as string) || null,
    cancellationReason: (r.cancellation_reason as string) || null,
    deletedAt: (r.deleted_at as string) || null,
    deletedByActor: (r.deleted_by_actor as string) || null,
    refundStatus: (r.refund_status as RefundStatus) || "none",
    recurringRuleId: (r.recurring_rule_id as string) || null,
    priceSnapshot: Number(r.price_snapshot || 0),
    depositAmount: Number(r.deposit_amount || 0),
    createdAt: (r.created_at as string) || null,
    updatedAt: (r.updated_at as string) || null,
  };
}

function mapSlotHold(r: Record<string, unknown>): CalendarSlotHold {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    branchId: (r.branch_id as string) || null,
    staffId: (r.staff_id as string) || null,
    resourceId: (r.resource_id as string) || null,
    serviceId: (r.service_id as string) || null,
    startAt: String(r.start_at),
    endAt: String(r.end_at),
    bufferEndAt: String(r.buffer_end_at || r.end_at),
    holdToken: String(r.hold_token),
    expiresAt: String(r.expires_at),
    releasedAt: (r.released_at as string) || null,
  };
}

// ---------------------------------------------------------------------------
// Catalog / Configuration Loaders (strictly tenant-isolated)
// ---------------------------------------------------------------------------

export async function getCalendarSetup(tenantId: string): Promise<{
  branches: CalendarBranch[];
  staff: CalendarStaff[];
  services: CalendarService[];
  resources: CalendarResource[];
  specialHours: CalendarSpecialHours[];
  error?: string;
}> {
  const { db, error } = requireDb();
  if (!db) {
    return { branches: [], staff: [], services: [], resources: [], specialHours: [], error };
  }
  const tid = normTenant(tenantId);

  const [bRes, sRes, ssRes, svcRes, rRes, shRes] = await Promise.all([
    db.from("cal_branches").select("*").eq("tenant_id", tid).eq("is_active", true).order("is_default", { ascending: false }),
    db.from("cal_staff").select("*").eq("tenant_id", tid).eq("is_active", true).order("name"),
    db.from("cal_staff_services").select("staff_id, service_id").eq("tenant_id", tid),
    db.from("cal_services").select("*").eq("tenant_id", tid).eq("is_active", true).order("name"),
    db.from("cal_resources").select("*").eq("tenant_id", tid).eq("is_active", true).order("name"),
    db.from("cal_special_hours").select("*").eq("tenant_id", tid).order("date_from"),
  ]);

  const firstErr = bRes.error || sRes.error || ssRes.error || svcRes.error || rRes.error || shRes.error;
  if (firstErr) {
    return {
      branches: [],
      staff: [],
      services: [],
      resources: [],
      specialHours: [],
      error: firstErr.message,
    };
  }

  const staffSvcMap = new Map<string, string[]>();
  for (const row of (ssRes.data || []) as Array<{ staff_id: string; service_id: string }>) {
    const arr = staffSvcMap.get(row.staff_id) || [];
    arr.push(row.service_id);
    staffSvcMap.set(row.staff_id, arr);
  }

  return {
    branches: (bRes.data || []).map((r) => mapBranch(r as Record<string, unknown>)),
    staff: (sRes.data || []).map((r) => {
      const rec = r as Record<string, unknown>;
      return mapStaff(rec, staffSvcMap.get(String(rec.id)) || []);
    }),
    services: (svcRes.data || []).map((r) => mapService(r as Record<string, unknown>)),
    resources: (rRes.data || []).map((r) => mapResource(r as Record<string, unknown>)),
    specialHours: (shRes.data || []).map((r) => mapSpecialHours(r as Record<string, unknown>)),
  };
}

// ---------------------------------------------------------------------------
// Single Shared Availability Endpoint Logic (Merchant + Customer)
// ---------------------------------------------------------------------------

export async function getTenantAvailability(
  tenantId: string,
  params: {
    date: string; // YYYY-MM-DD
    serviceId: string;
    branchId?: string | null;
    staffId?: string | null;
    resourceId?: string | null;
    ignoreAppointmentId?: string | null;
    ignoreHoldToken?: string | null;
    slotStepMinutes?: number;
  }
): Promise<{ slots: AvailableSlot[]; service?: CalendarService; error?: string }> {
  const { db, error } = requireDb();
  if (!db) return { slots: [], error };

  const tid = normTenant(tenantId);
  const setup = await getCalendarSetup(tid);
  if (setup.error) return { slots: [], error: setup.error };

  const service = setup.services.find((s) => s.id === params.serviceId);
  if (!service) return { slots: [], error: "الخدمة غير موجودة" };

  const branch =
    (params.branchId ? setup.branches.find((b) => b.id === params.branchId) : null) ||
    setup.branches.find((b) => b.isDefault) ||
    setup.branches[0] ||
    null;

  // Query ±1 day around requested date to safely capture Asia/Riyadh overnight Ramadan shifts
  const dayStart = new Date(`${params.date}T00:00:00Z`);
  if (Number.isNaN(dayStart.getTime())) return { slots: [], error: "تاريخ غير صالح" };
  const windowFrom = new Date(dayStart.getTime() - 24 * 60 * 60_000).toISOString();
  const windowTo = new Date(dayStart.getTime() + 48 * 60 * 60_000).toISOString();

  const [apptsRes, holdsRes] = await Promise.all([
    db
      .from("cal_appointments")
      .select("*")
      .eq("tenant_id", tid)
      .in("status", ["booked", "confirmed"])
      .lt("start_at", windowTo)
      .gt("buffer_end_at", windowFrom),
    db
      .from("cal_slot_holds")
      .select("*")
      .eq("tenant_id", tid)
      .is("released_at", null)
      .gt("expires_at", new Date().toISOString())
      .lt("start_at", windowTo)
      .gt("buffer_end_at", windowFrom),
  ]);

  if (apptsRes.error) return { slots: [], error: apptsRes.error.message };
  if (holdsRes.error) return { slots: [], error: holdsRes.error.message };

  const slots = computeAvailableSlots({
    date: params.date,
    service,
    branchWorkingHours: branch?.workingHours || null,
    branchId: branch?.id || null,
    staffList: setup.staff,
    resources: setup.resources,
    specialHours: setup.specialHours,
    existingAppointments: (apptsRes.data || []).map((r) => mapAppointment(r as Record<string, unknown>)),
    activeSlotHolds: (holdsRes.data || []).map((r) => mapSlotHold(r as Record<string, unknown>)),
    requestedStaffId: params.staffId,
    requestedResourceId: params.resourceId,
    ignoreAppointmentId: params.ignoreAppointmentId,
    ignoreHoldToken: params.ignoreHoldToken,
    slotStepMinutes: params.slotStepMinutes ?? 15,
  });

  return { slots, service };
}

// ---------------------------------------------------------------------------
// 5-Minute Slot Hold
// ---------------------------------------------------------------------------

export async function createSlotHold(
  tenantId: string,
  input: {
    date: string;
    serviceId: string;
    startAt: string;
    staffId?: string | null;
    resourceId?: string | null;
    branchId?: string | null;
  }
): Promise<{ hold?: CalendarSlotHold; error?: string; status?: number }> {
  const { db, error } = requireDb();
  if (!db) return { error, status: 500 };

  const tid = normTenant(tenantId);
  const avail = await getTenantAvailability(tid, {
    date: input.date,
    serviceId: input.serviceId,
    branchId: input.branchId,
    staffId: input.staffId,
    resourceId: input.resourceId,
  });
  if (avail.error) return { error: avail.error, status: 400 };

  const match = avail.slots.find((s) => s.startAt === input.startAt);
  if (!match) {
    return { error: "الفترة المختارة لم تعد متاحة", status: 409 };
  }

  const holdToken = generateManageToken();
  const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();

  const { data, error: insErr } = await db
    .from("cal_slot_holds")
    .insert({
      tenant_id: tid,
      branch_id: input.branchId || null,
      staff_id: match.staffId,
      resource_id: match.resourceId,
      service_id: input.serviceId,
      start_at: match.startAt,
      end_at: match.endAt,
      buffer_end_at: match.bufferEndAt,
      hold_token: holdToken,
      expires_at: expiresAt,
    })
    .select("*")
    .single();

  if (insErr || !data) return { error: insErr?.message || "تعذّر حجز الفترة مؤقتاً", status: 500 };
  return { hold: mapSlotHold(data as Record<string, unknown>) };
}

// ---------------------------------------------------------------------------
// Book Appointment (Atomic Conflict Check + DB GiST Exclusion + Payment + WA)
// ---------------------------------------------------------------------------

export interface BookAppointmentInput {
  date: string; // YYYY-MM-DD
  serviceId: string;
  startAt: string; // ISO
  branchId?: string | null;
  staffId?: string | null;
  resourceId?: string | null;
  customerName: string;
  customerEmail: string;
  customerPhone?: string | null;
  notes?: string | null;
  source: CalendarAppointmentSource;
  holdToken?: string | null;
  whatsappOptIn?: boolean;
  marketingOptIn?: boolean;
  recurringRuleId?: string | null;
}

export async function bookAppointment(
  tenantId: string,
  input: BookAppointmentInput
): Promise<{
  appointment?: CalendarAppointment;
  payment?: CalendarPayment;
  manageToken?: string;
  manageUrl?: string;
  moyasarPublishableKey?: string | null;
  error?: string;
  status?: number;
}> {
  const { db, error } = requireDb();
  if (!db) return { error, status: 500 };

  const tid = normTenant(tenantId);
  const name = String(input.customerName || "").trim().slice(0, 100);
  const email = normalizeCustomerEmail(input.customerEmail);
  const phone = String(input.customerPhone || "").trim().slice(0, 24) || null;
  if (name.length < 2) return { error: "اسم العميل مطلوب", status: 400 };
  if (!email) return { error: "البريد الإلكتروني للعميل مطلوب وصالح", status: 400 };

  // Re-verify real availability using the single shared engine
  const avail = await getTenantAvailability(tid, {
    date: input.date,
    serviceId: input.serviceId,
    branchId: input.branchId,
    staffId: input.staffId,
    resourceId: input.resourceId,
    ignoreHoldToken: input.holdToken,
  });
  if (avail.error || !avail.service) {
    return { error: avail.error || "الخدمة غير موجودة", status: 400 };
  }

  const matchedSlot = avail.slots.find((s) => s.startAt === input.startAt);
  if (!matchedSlot) {
    return { error: "عذراً، هذا الموعد محجوز أو غير متاح. يرجى اختيار وقت آخر.", status: 409 };
  }

  // Upsert customer in cal_customers strictly by (tenant_id, email) — never phone alone
  const { data: existingCust } = await db
    .from("cal_customers")
    .select("*")
    .eq("tenant_id", tid)
    .eq("email", email)
    .maybeSingle();

  let customerId: string;
  const nowIso = new Date().toISOString();
  if (existingCust) {
    const ex = existingCust as Record<string, unknown>;
    customerId = String(ex.id);
    // Public bookings must never overwrite non-empty name/phone, re-enable opt-ins, or clear opted_out_at.
    const patch =
      input.source === "customer"
        ? buildExistingCustomerPublicPatch(
            {
              name: ex.name as string | null,
              phone: ex.phone as string | null,
              total_bookings: Number(ex.total_bookings || 0),
              whatsapp_opt_in: Boolean(ex.whatsapp_opt_in),
              marketing_opt_in: Boolean(ex.marketing_opt_in),
              opted_out_at: (ex.opted_out_at as string | null) ?? null,
              pdpl_consent_at: (ex.pdpl_consent_at as string | null) ?? null,
            },
            { name, phone },
            nowIso
          )
        : {
            ...buildExistingCustomerPublicPatch(
              {
                name: ex.name as string | null,
                phone: ex.phone as string | null,
                total_bookings: Number(ex.total_bookings || 0),
              },
              { name, phone },
              nowIso
            ),
            ...(ex.opted_out_at
              ? {}
              : {
                  whatsapp_opt_in:
                    input.whatsappOptIn !== undefined
                      ? input.whatsappOptIn === true
                      : Boolean(ex.whatsapp_opt_in),
                  marketing_opt_in:
                    input.marketingOptIn !== undefined
                      ? input.marketingOptIn === true
                      : Boolean(ex.marketing_opt_in),
                }),
          };
    await db
      .from("cal_customers")
      .update(patch)
      .eq("id", customerId)
      .eq("tenant_id", tid);
  } else {
    const waOptIn = input.whatsappOptIn === true;
    const mktOptIn = input.marketingOptIn === true;
    const { data: createdCust, error: custErr } = await db
      .from("cal_customers")
      .insert({
        tenant_id: tid,
        email,
        name,
        phone,
        total_bookings: 1,
        whatsapp_opt_in: waOptIn,
        marketing_opt_in: mktOptIn,
        pdpl_consent_at: waOptIn || mktOptIn ? nowIso : null,
      })
      .select("id")
      .single();
    if (custErr || !createdCust) {
      return { error: custErr?.message || "تعذّر حفظ بيانات العميل", status: 500 };
    }
    customerId = String((createdCust as Record<string, unknown>).id);
  }

  const manageToken = generateManageToken();
  const manageTokenHash = hashManageToken(manageToken);

  const { data: apptRow, error: apptErr } = await db
    .from("cal_appointments")
    .insert({
      tenant_id: tid,
      branch_id: input.branchId || null,
      staff_id: matchedSlot.staffId,
      resource_id: matchedSlot.resourceId,
      service_id: avail.service.id,
      customer_id: customerId,
      customer_email: email,
      start_at: matchedSlot.startAt,
      end_at: matchedSlot.endAt,
      buffer_end_at: matchedSlot.bufferEndAt,
      status: input.source === "merchant" ? "confirmed" : "booked",
      source: input.source,
      notes: input.notes || null,
      manage_token_hash: manageTokenHash,
      recurring_rule_id: input.recurringRuleId || null,
      price_snapshot: avail.service.price,
      deposit_amount: avail.service.depositAmount,
    })
    .select("*")
    .single();

  if (apptErr || !apptRow) {
    if (isOverlapPgError(apptErr)) {
      return {
        error: "تعارض في الموعد: المختص أو الغرفة محجوزة بالفعل في هذه الفترة",
        status: 409,
      };
    }
    return { error: apptErr?.message || "تعذّر إنشاء الموعد", status: 500 };
  }

  const appointment = mapAppointment(apptRow as Record<string, unknown>);
  appointment.staffName = matchedSlot.staffName;
  appointment.resourceName = matchedSlot.resourceName;
  appointment.serviceName = avail.service.name;
  appointment.customerName = name;
  appointment.customerPhone = phone;

  // Release caller's 5-minute hold if used
  if (input.holdToken) {
    await db
      .from("cal_slot_holds")
      .update({ released_at: new Date().toISOString() })
      .eq("tenant_id", tid)
      .eq("hold_token", input.holdToken);
  }

  // Record deposit / payment status
  // Uses Makkan's existing per-tenant Moyasar config when wired; otherwise records pay_at_venue / pending.
  // TODO(payments): Wire Moyasar webhook settlement for `cal_payments` in
  //   `mkn-theme/src/lib/mken/moyasar-webhook-handler.ts` to mark deposit payments `paid` on callback.
  let payment: CalendarPayment | undefined;
  let moyasarPublishableKey: string | null = null;
  if (avail.service.depositAmount > 0 || avail.service.price > 0) {
    const tenantRow = await fetchTenantRow(tid);
    const moyasar = resolveTenantCheckoutPublishableKey(tenantRow?.config_data);
    const hasDeposit = avail.service.depositAmount > 0;
    const useMoyasar = hasDeposit && Boolean(moyasar.publishableKey);
    if (useMoyasar) moyasarPublishableKey = moyasar.publishableKey;

    const { data: payRow } = await db
      .from("cal_payments")
      .insert({
        tenant_id: tid,
        appointment_id: appointment.id,
        payment_kind: hasDeposit ? "deposit" : "full",
        amount: hasDeposit ? avail.service.depositAmount : avail.service.price,
        currency: avail.service.currency,
        method: useMoyasar ? "moyasar" : "pay_at_venue",
        status: "pending",
        gateway_provider: useMoyasar ? "moyasar" : null,
      })
      .select("*")
      .single();

    if (payRow) {
      const p = payRow as Record<string, unknown>;
      payment = {
        id: String(p.id),
        tenantId: tid,
        appointmentId: appointment.id,
        paymentKind: p.payment_kind as CalendarPayment["paymentKind"],
        amount: Number(p.amount),
        currency: String(p.currency || "SAR"),
        method: p.method as CalendarPayment["method"],
        status: p.status as CalendarPayment["status"],
        gatewayProvider: (p.gateway_provider as string) || null,
        gatewayPaymentId: (p.gateway_payment_id as string) || null,
        paidAt: (p.paid_at as string) || null,
      };
    }
  }

  // Schedule 24h & 2h reminders
  const schedule = buildBookingReminderSchedule(appointment.startAt);
  if (schedule.length > 0) {
    await db.from("cal_reminders").upsert(
      schedule.map((item) => ({
        tenant_id: tid,
        appointment_id: appointment.id,
        reminder_type: item.reminderType,
        channel: "whatsapp",
        scheduled_for: item.scheduledFor,
        status: "pending",
      })),
      { onConflict: "tenant_id,appointment_id,reminder_type" }
    );
  }

  // Build self-service manage URL and send per-merchant WhatsApp confirmation
  let baseUrl = "https://www.mken.live";
  try {
    baseUrl = (await tenantWebsiteUrl(tid)).replace(/\/+$/, "");
  } catch {
    /* fallback to default */
  }
  const manageUrl = `${baseUrl}/book/manage?tenant=${encodeURIComponent(tid)}&token=${encodeURIComponent(manageToken)}`;

  const confirmText = [
    `مرحباً ${name}، تم تسجيل موعدك بنجاح ✅`,
    `الخدمة: ${avail.service.name}`,
    matchedSlot.staffName ? `المختص: ${matchedSlot.staffName}` : "",
    `التاريخ والوقت: ${input.date} — ${matchedSlot.label}`,
    avail.service.depositAmount > 0
      ? `العربون المطلوب: ${avail.service.depositAmount} ${avail.service.currency}`
      : "",
    `لإعادة الجدولة أو الإلغاء: ${manageUrl}`,
  ]
    .filter(Boolean)
    .join("\n");

  // Per-merchant WhatsApp sender (only when customer provided phone; never leaks across tenants)
  if (phone) {
    void sendOutboundWhatsapp(tid, phone, confirmText, "confirmation", {
      appointmentId: appointment.id,
    });
  }

  // Record audit trail for creation
  await db.from("cal_appointment_audit_logs").insert({
    tenant_id: tid,
    appointment_id: appointment.id,
    actor_type: input.source === "merchant" ? "merchant" : "customer",
    actor_id: input.source === "merchant" ? "merchant" : customerId,
    action: "created",
    old_values: {},
    new_values: {
      start_at: appointment.startAt,
      end_at: appointment.endAt,
      staff_id: appointment.staffId,
      resource_id: appointment.resourceId,
      service_id: appointment.serviceId,
      status: appointment.status,
      price_snapshot: appointment.priceSnapshot,
    },
  });

  return {
    appointment,
    payment,
    manageToken,
    manageUrl,
    moyasarPublishableKey,
  };
}

// ---------------------------------------------------------------------------
// Single Server Function for Status Transitions
// ---------------------------------------------------------------------------

export async function transitionAppointmentStatus(
  tenantId: string,
  appointmentId: string,
  newStatus: CalendarAppointmentStatus
): Promise<{ appointment?: CalendarAppointment; error?: string; status?: number }> {
  const { db, error } = requireDb();
  if (!db) return { error, status: 500 };

  const tid = normTenant(tenantId);

  const { data: currentRow, error: fetchErr } = await db
    .from("cal_appointments")
    .select("*")
    .eq("id", appointmentId)
    .eq("tenant_id", tid)
    .maybeSingle();

  if (fetchErr) return { error: fetchErr.message, status: 500 };
  if (!currentRow) return { error: "الموعد غير موجود", status: 404 };

  const current = mapAppointment(currentRow as Record<string, unknown>);
  const check = validateStatusTransition(current.status, newStatus);
  if (!check.ok) return { error: check.reason, status: 400 };

  const { data: updatedRow, error: updErr } = await db
    .from("cal_appointments")
    .update({ status: newStatus, updated_at: new Date().toISOString() })
    .eq("id", appointmentId)
    .eq("tenant_id", tid)
    .select("*")
    .single();

  if (updErr || !updatedRow) {
    return { error: updErr?.message || "تعذّر تحديث حالة الموعد", status: 500 };
  }

  // Side effects per status
  if (newStatus === "cancelled" || newStatus === "no_show" || newStatus === "completed") {
    await db
      .from("cal_reminders")
      .update({ status: "cancelled", updated_at: new Date().toISOString() })
      .eq("tenant_id", tid)
      .eq("appointment_id", appointmentId)
      .eq("status", "pending");
  }

  if (newStatus === "no_show" && current.customerId) {
    const { data: cust } = await db
      .from("cal_customers")
      .select("no_show_count")
      .eq("id", current.customerId)
      .eq("tenant_id", tid)
      .maybeSingle();
    if (cust) {
      await db
        .from("cal_customers")
        .update({
          no_show_count: Number((cust as Record<string, unknown>).no_show_count || 0) + 1,
          updated_at: new Date().toISOString(),
        })
        .eq("id", current.customerId)
        .eq("tenant_id", tid);
    }
  }

  // Phase 2: Accrue staff commission on completion
  if (newStatus === "completed" && current.staffId && current.priceSnapshot > 0) {
    const { data: staffRow } = await db
      .from("cal_staff")
      .select("commission_rate")
      .eq("id", current.staffId)
      .eq("tenant_id", tid)
      .maybeSingle();
    const rate = Number((staffRow as Record<string, unknown> | null)?.commission_rate || 0);
    if (rate > 0) {
      const commissionAmount = calculateCommission(current.priceSnapshot, rate);
      await db.from("cal_commissions").upsert(
        {
          tenant_id: tid,
          staff_id: current.staffId,
          appointment_id: appointmentId,
          service_amount: current.priceSnapshot,
          commission_rate: rate,
          commission_amount: commissionAmount,
          status: "accrued",
        },
        { onConflict: "tenant_id,appointment_id,staff_id" }
      );
    }
  }

  return { appointment: mapAppointment(updatedRow as Record<string, unknown>) };
}

// ---------------------------------------------------------------------------
// Server-Side Reschedule (Drag & Drop or Customer Self-Service)
// ---------------------------------------------------------------------------

export async function rescheduleAppointment(
  tenantId: string,
  appointmentId: string,
  input: {
    date: string;
    startAt: string;
    staffId?: string | null;
    resourceId?: string | null;
  },
  actor: CalendarActor = { type: "merchant", id: "merchant" },
  now: Date = new Date()
): Promise<{ appointment?: CalendarAppointment; error?: string; status?: number }> {
  const { db, error } = requireDb();
  if (!db) return { error, status: 500 };

  const tid = normTenant(tenantId);
  const { data: currentRow } = await db
    .from("cal_appointments")
    .select("*")
    .eq("id", appointmentId)
    .eq("tenant_id", tid)
    .maybeSingle();

  if (!currentRow) return { error: "الموعد غير موجود", status: 404 };
  const current = mapAppointment(currentRow as Record<string, unknown>);
  if (current.status !== "booked" && current.status !== "confirmed") {
    return { error: "لا يمكن إعادة جدولة موعد مكتمل أو ملغي", status: 400 };
  }
  if (!current.serviceId) return { error: "الموعد غير مرتبط بخدمة", status: 400 };

  // Customer / manage-token flows must not reschedule past appointments or move to a past time
  if (actor.type === "customer") {
    const modCheck = canCustomerModifyAppointment(current, now);
    if (!modCheck.ok) {
      return { error: modCheck.reason, status: 400 };
    }
    const targetStartMs = Date.parse(input.startAt);
    if (!Number.isFinite(targetStartMs) || targetStartMs <= now.getTime()) {
      return { error: "لا يمكن إعادة الجدولة إلى وقت في الماضي", status: 400 };
    }
  }

  const avail = await getTenantAvailability(tid, {
    date: input.date,
    serviceId: current.serviceId,
    branchId: current.branchId,
    staffId: input.staffId !== undefined ? input.staffId : current.staffId,
    resourceId: input.resourceId !== undefined ? input.resourceId : current.resourceId,
    ignoreAppointmentId: appointmentId,
  });
  if (avail.error) return { error: avail.error, status: 400 };

  const matched = avail.slots.find((s) => s.startAt === input.startAt);
  if (!matched) {
    return { error: "الفترة الجديدة غير متاحة أو تتعارض مع موعد آخر", status: 409 };
  }

  const { data: updated, error: updErr } = await db
    .from("cal_appointments")
    .update({
      staff_id: matched.staffId,
      resource_id: matched.resourceId,
      start_at: matched.startAt,
      end_at: matched.endAt,
      buffer_end_at: matched.bufferEndAt,
      updated_at: new Date().toISOString(),
    })
    .eq("id", appointmentId)
    .eq("tenant_id", tid)
    .select("*")
    .single();

  if (updErr || !updated) {
    if (isOverlapPgError(updErr)) {
      return { error: "تعارض في الموعد الجديد مع حجز آخر", status: 409 };
    }
    return { error: updErr?.message || "تعذّر إعادة جدولة الموعد", status: 500 };
  }

  const updatedAppt = mapAppointment(updated as Record<string, unknown>);

  // Refresh reminders for the new time
  await db
    .from("cal_reminders")
    .update({ status: "cancelled", updated_at: new Date().toISOString() })
    .eq("tenant_id", tid)
    .eq("appointment_id", appointmentId)
    .eq("status", "pending");

  const schedule = buildBookingReminderSchedule(matched.startAt);
  if (schedule.length > 0) {
    await db.from("cal_reminders").upsert(
      schedule.map((item) => ({
        tenant_id: tid,
        appointment_id: appointmentId,
        reminder_type: item.reminderType,
        channel: "whatsapp",
        scheduled_for: item.scheduledFor,
        status: "pending",
      })),
      { onConflict: "tenant_id,appointment_id,reminder_type" }
    );
  }

  // Record audit log for reschedule
  await db.from("cal_appointment_audit_logs").insert({
    tenant_id: tid,
    appointment_id: appointmentId,
    actor_type: actor.type,
    actor_id:
      actor.type === "merchant" ? actor.id : actor.userId || current.customerId || "customer",
    action: "rescheduled",
    reason: actor.type === "customer" ? "إعادة جدولة من العميل" : "إعادة جدولة من التاجر",
    old_values: {
      start_at: current.startAt,
      end_at: current.endAt,
      staff_id: current.staffId,
      resource_id: current.resourceId,
    },
    new_values: {
      start_at: updatedAppt.startAt,
      end_at: updatedAppt.endAt,
      staff_id: updatedAppt.staffId,
      resource_id: updatedAppt.resourceId,
    },
  });

  return { appointment: updatedAppt };
}

// ---------------------------------------------------------------------------
// Customer Self-Service Cancel / Reschedule by Secure Token
// ---------------------------------------------------------------------------

export async function getAppointmentByManageToken(
  tenantId: string,
  token: string
): Promise<{ appointment?: CalendarAppointment; error?: string; status?: number }> {
  const { db, error } = requireDb();
  if (!db) return { error, status: 500 };

  const tid = normTenant(tenantId);
  const hash = hashManageToken(token);
  const { data, error: err } = await db
    .from("cal_appointments")
    .select("*")
    .eq("tenant_id", tid)
    .eq("manage_token_hash", hash)
    .maybeSingle();

  if (err) return { error: err.message, status: 500 };
  if (!data) return { error: "الرابط غير صالح أو الموعد غير موجود", status: 404 };
  return { appointment: mapAppointment(data as Record<string, unknown>) };
}

// ---------------------------------------------------------------------------
// Merchant Calendar Query (Day / Week / Month, hydrated with names)
// ---------------------------------------------------------------------------

export async function listCalendarAppointments(
  tenantId: string,
  params: { fromIso: string; toIso: string; staffId?: string; resourceId?: string }
): Promise<{ appointments: CalendarAppointment[]; error?: string }> {
  const { db, error } = requireDb();
  if (!db) return { appointments: [], error };
  const tid = normTenant(tenantId);

  let query = db
    .from("cal_appointments")
    .select("*")
    .eq("tenant_id", tid)
    .lt("start_at", params.toIso)
    .gt("end_at", params.fromIso)
    .order("start_at", { ascending: true });

  if (params.staffId) query = query.eq("staff_id", params.staffId);
  if (params.resourceId) query = query.eq("resource_id", params.resourceId);

  const [apptsRes, staffRes, resRes, svcRes, custRes] = await Promise.all([
    query,
    db.from("cal_staff").select("id, name").eq("tenant_id", tid),
    db.from("cal_resources").select("id, name").eq("tenant_id", tid),
    db.from("cal_services").select("id, name").eq("tenant_id", tid),
    db.from("cal_customers").select("id, name, phone").eq("tenant_id", tid),
  ]);

  if (apptsRes.error) return { appointments: [], error: apptsRes.error.message };

  const staffMap = new Map((staffRes.data || []).map((r: { id: string; name: string }) => [r.id, r.name]));
  const resMap = new Map((resRes.data || []).map((r: { id: string; name: string }) => [r.id, r.name]));
  const svcMap = new Map((svcRes.data || []).map((r: { id: string; name: string }) => [r.id, r.name]));
  const custMap = new Map(
    (custRes.data || []).map((r: { id: string; name: string; phone: string }) => [r.id, r])
  );

  const appointments = (apptsRes.data || []).map((row) => {
    const a = mapAppointment(row as Record<string, unknown>);
    a.staffName = a.staffId ? staffMap.get(a.staffId) || null : null;
    a.resourceName = a.resourceId ? resMap.get(a.resourceId) || null : null;
    a.serviceName = a.serviceId ? svcMap.get(a.serviceId) || null : null;
    const c = a.customerId ? custMap.get(a.customerId) : null;
    a.customerName = c?.name || null;
    a.customerPhone = c?.phone || null;
    return a;
  });

  return { appointments };
}

// ---------------------------------------------------------------------------
// ZATCA-Ready Invoice Generation Linked to Appointment
// ---------------------------------------------------------------------------

function mapInvoiceRow(tid: string, r: Record<string, unknown>): CalendarInvoice {
  return {
    id: String(r.id),
    tenantId: tid,
    appointmentId: (r.appointment_id as string) || null,
    customerId: (r.customer_id as string) || null,
    invoiceNumber: String(r.invoice_number),
    subtotal: Number(r.subtotal),
    vatRate: Number(r.vat_rate),
    vatAmount: Number(r.vat_amount),
    discountAmount: Number(r.discount_amount),
    totalAmount: Number(r.total_amount),
    currency: String(r.currency || "SAR"),
    status: r.status as CalendarInvoice["status"],
    zatcaUuid: String(r.zatca_uuid),
    zatcaQrTlv: (r.zatca_qr_tlv as string) || null,
    zatcaStatus: String(r.zatca_status || "ready"),
    sellerName: (r.seller_name as string) || null,
    vatNumber: (r.vat_number as string) || null,
    issuedAt: (r.issued_at as string) || null,
  };
}

export async function createInvoiceForAppointment(
  tenantId: string,
  appointmentId: string
): Promise<{ invoice?: CalendarInvoice; error?: string; status?: number }> {
  const { db, error } = requireDb();
  if (!db) return { error, status: 500 };
  const tid = normTenant(tenantId);

  const { data: apptRow } = await db
    .from("cal_appointments")
    .select("*")
    .eq("id", appointmentId)
    .eq("tenant_id", tid)
    .maybeSingle();

  if (!apptRow) return { error: "الموعد غير موجود", status: 404 };
  const appt = mapAppointment(apptRow as Record<string, unknown>);

  // Refuse issuing invoices for cancelled appointments
  if (appt.status === "cancelled") {
    return { error: "لا يمكن إصدار فاتورة لموعد ملغي", status: 400 };
  }

  // Return existing non-void invoice if already issued for this appointment
  const { data: existingInv } = await db
    .from("cal_invoices")
    .select("*")
    .eq("tenant_id", tid)
    .eq("appointment_id", appt.id)
    .neq("status", "void")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existingInv) {
    return { invoice: mapInvoiceRow(tid, existingInv as Record<string, unknown>) };
  }

  const tenant = await fetchTenantRow(tid);
  const cfg = (tenant?.config_data || {}) as Record<string, unknown>;
  const seller = sellerFromConfig(cfg, tenant?.business_name || tid);
  const sellerName = seller.sellerName;
  const vatNumber =
    seller.vatNumber ||
    String((cfg.tax as Record<string, unknown> | undefined)?.vatNumber || "").trim();
  if (!vatNumber) {
    return {
      error: "الرقم الضريبي للمنشأة غير مهيّأ في الإعدادات — لا يمكن إصدار الفاتورة",
      status: 400,
    };
  }

  const vatRate = 0.15;
  const totalAmount = Number(appt.priceSnapshot || 0);
  const subtotal = Math.round((totalAmount / (1 + vatRate)) * 100) / 100;
  const vatAmount = Math.round((totalAmount - subtotal) * 100) / 100;
  const issuedAt = new Date().toISOString();
  const invoiceNumber = `INV-${tid.toUpperCase().slice(0, 6)}-${Date.now().toString(36).toUpperCase()}`;

  const qrTlv = buildZatcaQrTlv({
    sellerName,
    vatNumber,
    timestampIso: issuedAt,
    totalWithVat: totalAmount,
    vatAmount,
  });

  const { data: invRow, error: invErr } = await db
    .from("cal_invoices")
    .insert({
      tenant_id: tid,
      appointment_id: appt.id,
      customer_id: appt.customerId,
      invoice_number: invoiceNumber,
      subtotal,
      vat_rate: vatRate,
      vat_amount: vatAmount,
      discount_amount: 0,
      total_amount: totalAmount,
      currency: "SAR",
      status: "issued",
      zatca_qr_tlv: qrTlv,
      zatca_status: "ready",
      seller_name: sellerName,
      vat_number: vatNumber,
      issued_at: issuedAt,
    })
    .select("*")
    .single();

  if (invErr || !invRow) return { error: invErr?.message || "تعذّر إصدار الفاتورة", status: 500 };
  return { invoice: mapInvoiceRow(tid, invRow as Record<string, unknown>) };
}

// ---------------------------------------------------------------------------
// Phase 2: Automatic WhatsApp Reminders (24h & 2h, PDPL + DNC Opt-Out)
// ---------------------------------------------------------------------------

export async function processDueCalendarReminders(
  now = new Date()
): Promise<{ processed: number; sent: number; skippedOptOut: number; failed: number; error?: string }> {
  const { db, error } = requireDb();
  if (!db) return { processed: 0, sent: 0, skippedOptOut: 0, failed: 0, error };

  const { data: dueRows, error: dueErr } = await db
    .from("cal_reminders")
    .select("id, tenant_id, appointment_id, reminder_type, scheduled_for")
    .eq("status", "pending")
    .lte("scheduled_for", now.toISOString())
    .limit(100);

  if (dueErr) return { processed: 0, sent: 0, skippedOptOut: 0, failed: 0, error: dueErr.message };

  let sent = 0;
  let skippedOptOut = 0;
  let failed = 0;

  for (const row of (dueRows || []) as Array<{
    id: string;
    tenant_id: string;
    appointment_id: string;
    reminder_type: string;
  }>) {
    const tid = row.tenant_id;
    const { data: appt } = await db
      .from("cal_appointments")
      .select("id, status, start_at, customer_id, service_id")
      .eq("id", row.appointment_id)
      .eq("tenant_id", tid)
      .maybeSingle();

    if (!appt || !["booked", "confirmed"].includes(String(appt.status))) {
      await db
        .from("cal_reminders")
        .update({ status: "cancelled", updated_at: now.toISOString() })
        .eq("id", row.id)
        .eq("tenant_id", tid);
      continue;
    }

    const { data: customer } = await db
      .from("cal_customers")
      .select("name, phone, whatsapp_opt_in, opted_out_at")
      .eq("id", appt.customer_id)
      .eq("tenant_id", tid)
      .maybeSingle();

    if (!customer || !customer.phone || customer.opted_out_at || customer.whatsapp_opt_in === false) {
      await db
        .from("cal_reminders")
        .update({ status: "skipped_opt_out", updated_at: now.toISOString() })
        .eq("id", row.id)
        .eq("tenant_id", tid);
      skippedOptOut++;
      continue;
    }

    // Check tenant-scoped DNC list (PDPL compliance)
    const { data: dnc } = await db
      .from("mken_dnc_list")
      .select("is_active")
      .eq("tenant_slug", tid)
      .eq("phone", customer.phone)
      .maybeSingle();

    if (dnc?.is_active) {
      await db
        .from("cal_reminders")
        .update({ status: "skipped_opt_out", updated_at: now.toISOString() })
        .eq("id", row.id)
        .eq("tenant_id", tid);
      skippedOptOut++;
      continue;
    }

    const leadLabel = row.reminder_type === "24h_before" ? "غداً (بعد 24 ساعة)" : "بعد ساعتين";
    const msg = `تذكير بموعدك ${leadLabel} — مرحباً ${customer.name}، ننتظرك في موعدك! لإلغاء التذكيرات أرسل كلمة "إلغاء".`;

    const res = await sendOutboundWhatsapp(tid, String(customer.phone), msg, "reminder", {
      appointmentId: String(appt.id),
    });

    if (!res.error) {
      await db
        .from("cal_reminders")
        .update({ status: "sent", sent_at: now.toISOString(), updated_at: now.toISOString() })
        .eq("id", row.id)
        .eq("tenant_id", tid);
      sent++;
    } else {
      await db
        .from("cal_reminders")
        .update({
          status: "failed",
          error_message: res.error || "send_failed",
          updated_at: now.toISOString(),
        })
        .eq("id", row.id)
        .eq("tenant_id", tid);
      failed++;
    }
  }

  return {
    processed: (dueRows || []).length,
    sent,
    skippedOptOut,
    failed,
  };
}

// ---------------------------------------------------------------------------
// Phase 2: Recurring Appointments Series
// ---------------------------------------------------------------------------

export async function createRecurringSeries(
  tenantId: string,
  input: BookAppointmentInput & {
    frequency: RecurringFrequency;
    intervalCount?: number;
    occurrences: number;
  }
): Promise<{
  ruleId?: string;
  booked: CalendarAppointment[];
  skippedDates: string[];
  error?: string;
}> {
  const { db, error } = requireDb();
  if (!db) return { booked: [], skippedDates: [], error };

  const tid = normTenant(tenantId);
  const timestamps = expandRecurringDates(
    input.startAt,
    input.frequency,
    input.intervalCount ?? 1,
    input.occurrences
  );
  if (timestamps.length === 0) {
    return { booked: [], skippedDates: [], error: "تواريخ التكرار غير صالحة" };
  }

  const { data: ruleRow, error: ruleErr } = await db
    .from("cal_recurring_rules")
    .insert({
      tenant_id: tid,
      branch_id: input.branchId || null,
      staff_id: input.staffId || null,
      resource_id: input.resourceId || null,
      service_id: input.serviceId,
      frequency: input.frequency,
      interval_count: input.intervalCount ?? 1,
      occurrences: input.occurrences,
      start_at: input.startAt,
    })
    .select("id")
    .single();

  if (ruleErr || !ruleRow) {
    return { booked: [], skippedDates: [], error: ruleErr?.message || "تعذّر حفظ قاعدة التكرار" };
  }

  const ruleId = String((ruleRow as Record<string, unknown>).id);
  const booked: CalendarAppointment[] = [];
  const skippedDates: string[] = [];

  for (const ts of timestamps) {
    // Convert UTC ISO to Asia/Riyadh YYYY-MM-DD
    const riyadhMs = Date.parse(ts) + 180 * 60_000;
    const dateStr = new Date(riyadhMs).toISOString().slice(0, 10);
    const res = await bookAppointment(tid, {
      ...input,
      date: dateStr,
      startAt: ts,
      recurringRuleId: ruleId,
    });
    if (res.appointment) {
      booked.push(res.appointment);
    } else {
      skippedDates.push(dateStr);
    }
  }

  return { ruleId, booked, skippedDates };
}

// ---------------------------------------------------------------------------
// Customer Email-Scoped Calendar & Unified Edit / Cancel / Audit (Both Sides)
// ---------------------------------------------------------------------------

export type CalendarActor =
  | { type: "merchant"; id: string }
  | { type: "customer"; email: string; userId?: string };

/**
 * Returns ONLY the authenticated customer's appointments inside this specific tenant
 * (upcoming, past, and cancelled), strictly filtered by (tenant_id, customer_email).
 */
export async function listCustomerCalendarAppointments(
  tenantId: string,
  customerEmail: string
): Promise<{ appointments: CalendarAppointment[]; error?: string }> {
  const { db, error } = requireDb();
  if (!db) return { appointments: [], error };

  const tid = normTenant(tenantId);
  const email = normalizeCustomerEmail(customerEmail);
  if (!tid || !email) {
    logCalendarSecurityWarning("missing_tenant_or_email", {
      route: "listCustomerCalendarAppointments",
      tenantId: tid,
      code: "fail_closed",
    });
    return { appointments: [], error: "الهوية غير صالحة" };
  }

  const [apptsRes, staffRes, resRes, svcRes, brRes, payRes] = await Promise.all([
    db
      .from("cal_appointments")
      .select("*")
      .eq("tenant_id", tid)
      .eq("customer_email", email)
      .order("start_at", { ascending: false })
      .limit(200),
    db.from("cal_staff").select("id, name").eq("tenant_id", tid),
    db.from("cal_resources").select("id, name").eq("tenant_id", tid),
    db.from("cal_services").select("id, name, cancellation_policy").eq("tenant_id", tid),
    db.from("cal_branches").select("id, name").eq("tenant_id", tid),
    db.from("cal_payments").select("appointment_id, status").eq("tenant_id", tid),
  ]);

  if (apptsRes.error) return { appointments: [], error: apptsRes.error.message };

  const staffMap = new Map((staffRes.data || []).map((r: { id: string; name: string }) => [r.id, r.name]));
  const resMap = new Map((resRes.data || []).map((r: { id: string; name: string }) => [r.id, r.name]));
  const svcMap = new Map(
    (svcRes.data || []).map((r: { id: string; name: string; cancellation_policy?: string }) => [r.id, r])
  );
  const brMap = new Map((brRes.data || []).map((r: { id: string; name: string }) => [r.id, r.name]));
  const payMap = new Map(
    (payRes.data || []).map((r: { appointment_id: string; status: string }) => [r.appointment_id, r.status])
  );

  const appointments = (apptsRes.data || []).map((row) => {
    const a = mapAppointment(row as Record<string, unknown>);
    const svc = a.serviceId ? svcMap.get(a.serviceId) : null;
    a.staffName = a.staffId ? staffMap.get(a.staffId) || null : null;
    a.resourceName = a.resourceId ? resMap.get(a.resourceId) || null : null;
    a.serviceName = svc?.name || null;
    a.cancellationPolicy =
      svc?.cancellation_policy === "non_refundable" || svc?.cancellation_policy === "partial"
        ? svc.cancellation_policy
        : "refundable";
    a.branchName = a.branchId ? brMap.get(a.branchId) || null : null;
    a.paymentStatus = (payMap.get(a.id) as CalendarAppointment["paymentStatus"]) || null;
    return a;
  });

  return { appointments };
}

export interface EditAppointmentInput {
  date?: string;
  startAt?: string;
  serviceId?: string;
  staffId?: string | null;
  resourceId?: string | null;
  status?: CalendarAppointmentStatus;
  notes?: string | null;
  reason?: string | null;
}

/**
 * Unified server-side appointment edit for BOTH customer (own calendar only, future/active only)
 * and merchant (any appointment in their own tenant).
 * Re-prices when service changes, re-checks staff + resource conflicts server-side (plus DB GiST),
 * and records structured old vs new values in cal_appointment_audit_logs (zero message content).
 */
export async function editAppointment(
  tenantId: string,
  appointmentId: string,
  input: EditAppointmentInput,
  actor: CalendarActor
): Promise<{ appointment?: CalendarAppointment; error?: string; status?: number }> {
  const { db, error } = requireDb();
  if (!db) return { error, status: 500 };

  const tid = normTenant(tenantId);
  if (!tid) return { error: "المنشأة غير محددة", status: 400 };

  const { data: currentRow, error: fetchErr } = await db
    .from("cal_appointments")
    .select("*")
    .eq("id", appointmentId)
    .eq("tenant_id", tid)
    .maybeSingle();

  if (fetchErr) return { error: fetchErr.message, status: 500 };
  if (!currentRow) return { error: "الموعد غير موجود", status: 404 };

  const current = mapAppointment(currentRow as Record<string, unknown>);

  // Strict ownership check for customers
  if (actor.type === "customer") {
    const actorEmail = normalizeCustomerEmail(actor.email);
    if (!actorEmail || current.customerEmail.toLowerCase() !== actorEmail) {
      logCalendarSecurityWarning("customer_cross_booking_edit_blocked", {
        route: "editAppointment",
        tenantId: tid,
        code: "forbidden",
      });
      return { error: "الموعد غير موجود", status: 404 };
    }
    const modCheck = canCustomerModifyAppointment(current);
    if (!modCheck.ok) {
      return { error: modCheck.reason, status: 400 };
    }
  }

  // Validate merchant status transition if requested
  if (actor.type === "merchant" && input.status && input.status !== current.status) {
    const stCheck = validateStatusTransition(current.status, input.status);
    if (!stCheck.ok) return { error: stCheck.reason, status: 400 };
  }

  const targetServiceId = input.serviceId || current.serviceId;
  const targetStartAt = input.startAt || current.startAt;
  const targetDate =
    input.date ||
    new Date(Date.parse(targetStartAt) + 180 * 60_000).toISOString().slice(0, 10);
  const targetStaffId =
    input.staffId !== undefined ? input.staffId : current.staffId;
  const targetResourceId =
    actor.type === "merchant" && input.resourceId !== undefined
      ? input.resourceId
      : current.resourceId;

  const scheduleChanged =
    targetServiceId !== current.serviceId ||
    targetStartAt !== current.startAt ||
    targetStaffId !== current.staffId ||
    targetResourceId !== current.resourceId;

  const patch: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (scheduleChanged) {
    if (!targetServiceId) return { error: "الخدمة غير محددة", status: 400 };
    const avail = await getTenantAvailability(tid, {
      date: targetDate,
      serviceId: targetServiceId,
      branchId: current.branchId,
      staffId: targetStaffId,
      resourceId: actor.type === "merchant" ? targetResourceId : null,
      ignoreAppointmentId: appointmentId,
    });
    if (avail.error || !avail.service) {
      return { error: avail.error || "الخدمة غير موجودة", status: 400 };
    }
    const matched = avail.slots.find((s) => s.startAt === targetStartAt);
    if (!matched) {
      return {
        error: "تعارض في الموعد: الفترة المختارة غير متاحة لهذا المختص أو الغرفة",
        status: 409,
      };
    }

    patch.service_id = avail.service.id;
    patch.staff_id = matched.staffId;
    patch.resource_id = matched.resourceId;
    patch.start_at = matched.startAt;
    patch.end_at = matched.endAt;
    patch.buffer_end_at = matched.bufferEndAt;
    // Re-price when service changes
    if (avail.service.id !== current.serviceId) {
      patch.price_snapshot = avail.service.price;
      patch.deposit_amount = avail.service.depositAmount;
    }
  }

  if (actor.type === "merchant" && input.status) {
    patch.status = input.status;
  }
  if (input.notes !== undefined) {
    patch.notes = input.notes;
  }

  const { data: updatedRow, error: updErr } = await db
    .from("cal_appointments")
    .update(patch)
    .eq("id", appointmentId)
    .eq("tenant_id", tid)
    .select("*")
    .single();

  if (updErr || !updatedRow) {
    if (isOverlapPgError(updErr)) {
      return {
        error: "تعارض في الموعد: المختص أو المورد محجوز في هذه الفترة",
        status: 409,
      };
    }
    return { error: updErr?.message || "تعذّر تعديل الموعد", status: 500 };
  }

  const updated = mapAppointment(updatedRow as Record<string, unknown>);

  // Refresh reminders if time changed
  if (updated.startAt !== current.startAt) {
    await db
      .from("cal_reminders")
      .update({ status: "cancelled", updated_at: new Date().toISOString() })
      .eq("tenant_id", tid)
      .eq("appointment_id", appointmentId)
      .eq("status", "pending");

    const schedule = buildBookingReminderSchedule(updated.startAt);
    if (schedule.length > 0) {
      await db.from("cal_reminders").upsert(
        schedule.map((item) => ({
          tenant_id: tid,
          appointment_id: appointmentId,
          reminder_type: item.reminderType,
          channel: "whatsapp",
          scheduled_for: item.scheduledFor,
          status: "pending",
        })),
        { onConflict: "tenant_id,appointment_id,reminder_type" }
      );
    }
  }

  // Record audit log (structured old vs new values, NO message content)
  await db.from("cal_appointment_audit_logs").insert({
    tenant_id: tid,
    appointment_id: appointmentId,
    actor_type: actor.type,
    actor_id: actor.type === "merchant" ? actor.id : actor.userId || current.customerId || "customer",
    action: scheduleChanged ? "rescheduled" : "edited",
    reason: input.reason ? String(input.reason).slice(0, 300) : null,
    old_values: {
      start_at: current.startAt,
      end_at: current.endAt,
      staff_id: current.staffId,
      resource_id: current.resourceId,
      service_id: current.serviceId,
      status: current.status,
      price_snapshot: current.priceSnapshot,
    },
    new_values: {
      start_at: updated.startAt,
      end_at: updated.endAt,
      staff_id: updated.staffId,
      resource_id: updated.resourceId,
      service_id: updated.serviceId,
      status: updated.status,
      price_snapshot: updated.priceSnapshot,
    },
  });

  return { appointment: updated };
}

/**
 * Cancels / soft-deletes an appointment for EITHER customer (own future appointment only)
 * or merchant (any appointment in their tenant).
 * - Immediately frees the slot (excluded from GiST overlap constraint).
 * - Evaluates merchant's service cancellation_policy for any paid deposit and records refund_status
 *   (never invents an external refund gateway call).
 * - Keeps an immutable audit record in cal_appointment_audit_logs.
 */
export async function cancelOrDeleteAppointment(
  tenantId: string,
  appointmentId: string,
  actor: CalendarActor,
  reason?: string | null
): Promise<{
  appointment?: CalendarAppointment;
  refundStatus?: RefundStatus;
  error?: string;
  status?: number;
}> {
  const { db, error } = requireDb();
  if (!db) return { error, status: 500 };

  const tid = normTenant(tenantId);
  const { data: currentRow, error: fetchErr } = await db
    .from("cal_appointments")
    .select("*")
    .eq("id", appointmentId)
    .eq("tenant_id", tid)
    .maybeSingle();

  if (fetchErr) return { error: fetchErr.message, status: 500 };
  if (!currentRow) return { error: "الموعد غير موجود", status: 404 };

  const current = mapAppointment(currentRow as Record<string, unknown>);

  if (actor.type === "customer") {
    const actorEmail = normalizeCustomerEmail(actor.email);
    if (!actorEmail || current.customerEmail.toLowerCase() !== actorEmail) {
      logCalendarSecurityWarning("customer_cross_booking_delete_blocked", {
        route: "cancelOrDeleteAppointment",
        tenantId: tid,
        code: "forbidden",
      });
      return { error: "الموعد غير موجود", status: 404 };
    }
    const modCheck = canCustomerModifyAppointment(current);
    if (!modCheck.ok) {
      return { error: modCheck.reason, status: 400 };
    }
  } else if (current.status === "cancelled") {
    return { appointment: current, refundStatus: current.refundStatus };
  }

  // Determine refund status from service's cancellation_policy + paid deposit
  let policy: CancellationPolicy = "refundable";
  if (current.serviceId) {
    const { data: svc } = await db
      .from("cal_services")
      .select("cancellation_policy")
      .eq("id", current.serviceId)
      .eq("tenant_id", tid)
      .maybeSingle();
    const rawPolicy = (svc as Record<string, unknown> | null)?.cancellation_policy;
    if (rawPolicy === "non_refundable" || rawPolicy === "partial" || rawPolicy === "refundable") {
      policy = rawPolicy;
    }
  }

  const { data: paidDeposit } = await db
    .from("cal_payments")
    .select("id, status")
    .eq("tenant_id", tid)
    .eq("appointment_id", appointmentId)
    .eq("status", "paid")
    .maybeSingle();

  const refundStatus = resolveCancellationRefundStatus(policy, Boolean(paidDeposit));
  const actorId =
    actor.type === "merchant" ? actor.id : actor.userId || current.customerId || "customer";
  const cleanReason = reason ? String(reason).trim().slice(0, 300) : null;
  const nowIso = new Date().toISOString();

  const { data: updatedRow, error: updErr } = await db
    .from("cal_appointments")
    .update({
      status: "cancelled",
      cancellation_reason: cleanReason,
      deleted_at: nowIso,
      deleted_by_actor: actorId,
      refund_status: refundStatus,
      updated_at: nowIso,
    })
    .eq("id", appointmentId)
    .eq("tenant_id", tid)
    .select("*")
    .single();

  if (updErr || !updatedRow) {
    return { error: updErr?.message || "تعذّر إلغاء الموعد", status: 500 };
  }

  // Update payment record refund status if deposit was paid (no external gateway call)
  if (paidDeposit && refundStatus !== "none") {
    await db
      .from("cal_payments")
      .update({ status: refundStatus, updated_at: nowIso })
      .eq("id", String((paidDeposit as Record<string, unknown>).id))
      .eq("tenant_id", tid);
  }

  // Cancel any pending reminders
  await db
    .from("cal_reminders")
    .update({ status: "cancelled", updated_at: nowIso })
    .eq("tenant_id", tid)
    .eq("appointment_id", appointmentId)
    .eq("status", "pending");

  // Record audit log
  await db.from("cal_appointment_audit_logs").insert({
    tenant_id: tid,
    appointment_id: appointmentId,
    actor_type: actor.type,
    actor_id: actorId,
    action: "cancelled",
    reason: cleanReason,
    old_values: {
      status: current.status,
      start_at: current.startAt,
      refund_status: current.refundStatus,
    },
    new_values: {
      status: "cancelled",
      deleted_at: nowIso,
      refund_status: refundStatus,
    },
  });

  return {
    appointment: mapAppointment(updatedRow as Record<string, unknown>),
    refundStatus,
  };
}
