import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import {
  cancelOrDeleteAppointment,
  createInvoiceForAppointment,
  editAppointment,
  transitionAppointmentStatus,
} from "@/lib/calendar/service";
import type { CalendarAppointmentStatus } from "@/lib/calendar/types";

const VALID_STATUSES = new Set<CalendarAppointmentStatus>([
  "booked",
  "confirmed",
  "completed",
  "cancelled",
  "no_show",
]);

/**
 * PATCH /api/calendar/appointments/[id]
 * Merchant-side edit (date/time, staff, resource, service, status, notes) with
 * server-side conflict verification + audit log, or ZATCA invoice issuance.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const scope = await gatedTenantScope(request, "booking");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  const { id } = await params;
  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ success: false, message: "بيانات غير صالحة" }, { status: 400 });
  }

  if (body.action === "issue_invoice") {
    const inv = await createInvoiceForAppointment(scope.slug, id);
    if (inv.error || !inv.invoice) {
      return NextResponse.json(
        { success: false, message: inv.error || "تعذّر إصدار الفاتورة" },
        { status: inv.status || 400 }
      );
    }
    return NextResponse.json({ success: true, invoice: inv.invoice });
  }

  const merchantActor = {
    type: "merchant" as const,
    id: scope.session?.email || "merchant",
  };

  // Pure status-only transition (e.g. confirm / complete / no_show / cancel)
  const hasEditFields =
    body.startAt !== undefined ||
    body.date !== undefined ||
    body.serviceId !== undefined ||
    body.staffId !== undefined ||
    body.resourceId !== undefined ||
    body.notes !== undefined;

  if (!hasEditFields && body.status) {
    const newStatus = String(body.status) as CalendarAppointmentStatus;
    if (!VALID_STATUSES.has(newStatus)) {
      return NextResponse.json({ success: false, message: "حالة غير صالحة" }, { status: 400 });
    }
    if (newStatus === "cancelled") {
      const cancelled = await cancelOrDeleteAppointment(
        scope.slug,
        id,
        merchantActor,
        typeof body.reason === "string" ? body.reason : null
      );
      if (cancelled.error || !cancelled.appointment) {
        return NextResponse.json(
          { success: false, message: cancelled.error || "تعذّر إلغاء الموعد" },
          { status: cancelled.status || 400 }
        );
      }
      return NextResponse.json({
        success: true,
        appointment: cancelled.appointment,
        refundStatus: cancelled.refundStatus,
      });
    }

    const res = await transitionAppointmentStatus(
      scope.slug,
      id,
      newStatus,
      merchantActor,
      typeof body.reason === "string" ? body.reason : null
    );
    if (res.error || !res.appointment) {
      return NextResponse.json(
        { success: false, message: res.error || "تعذّر تحديث الحالة" },
        { status: res.status || 400 }
      );
    }
    return NextResponse.json({ success: true, appointment: res.appointment });
  }

  if (body.status && !VALID_STATUSES.has(String(body.status) as CalendarAppointmentStatus)) {
    return NextResponse.json({ success: false, message: "حالة غير صالحة" }, { status: 400 });
  }

  const res = await editAppointment(
    scope.slug,
    id,
    {
      date: body.date ? String(body.date) : undefined,
      startAt: body.startAt ? String(body.startAt) : undefined,
      serviceId: body.serviceId ? String(body.serviceId) : undefined,
      staffId: body.staffId !== undefined ? (body.staffId ? String(body.staffId) : null) : undefined,
      resourceId:
        body.resourceId !== undefined ? (body.resourceId ? String(body.resourceId) : null) : undefined,
      status: body.status ? (String(body.status) as CalendarAppointmentStatus) : undefined,
      notes: typeof body.notes === "string" ? body.notes : undefined,
      reason: typeof body.reason === "string" ? body.reason : null,
    },
    merchantActor
  );

  if (res.error || !res.appointment) {
    return NextResponse.json(
      { success: false, message: res.error || "تعذّر تعديل الموعد" },
      { status: res.status || 400 }
    );
  }

  return NextResponse.json({ success: true, appointment: res.appointment });
}

/**
 * DELETE /api/calendar/appointments/[id]
 * Merchant delete/cancel with reason: frees slot immediately, applies service
 * cancellation_policy to paid deposits, and writes audit log.
 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const scope = await gatedTenantScope(request, "booking");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  const { id } = await params;
  let reason: string | null = null;
  try {
    const body = (await request.json()) as Record<string, unknown>;
    if (typeof body.reason === "string" && body.reason.trim()) {
      reason = body.reason.trim();
    }
  } catch {
    /* optional body */
  }

  const res = await cancelOrDeleteAppointment(
    scope.slug,
    id,
    { type: "merchant", id: scope.session?.email || "merchant" },
    reason
  );

  if (res.error || !res.appointment) {
    return NextResponse.json(
      { success: false, message: res.error || "تعذّر حذف/إلغاء الموعد" },
      { status: res.status || 400 }
    );
  }

  return NextResponse.json({
    success: true,
    appointment: res.appointment,
    refundStatus: res.refundStatus,
  });
}
