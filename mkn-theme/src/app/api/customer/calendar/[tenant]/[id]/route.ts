import { NextResponse } from "next/server";
import { resolveAuthenticatedCustomer } from "@/lib/calendar/customer-auth";
import { cancelOrDeleteAppointment, editAppointment } from "@/lib/calendar/service";

/**
 * PATCH /api/customer/calendar/[tenant]/[id]
 * Customer self-edit: own appointment only, future/active only.
 * Supports changing date/time, service (re-prices), staff (re-checks conflicts server-side).
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ tenant: string; id: string }> }
) {
  const { tenant, id } = await params;
  const auth = await resolveAuthenticatedCustomer(request, tenant);
  if (!auth.ok) {
    return NextResponse.json({ success: false, message: auth.message }, { status: auth.status });
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ success: false, message: "بيانات غير صالحة" }, { status: 400 });
  }

  const res = await editAppointment(
    auth.tenantId,
    id,
    {
      date: body.date ? String(body.date) : undefined,
      startAt: body.startAt ? String(body.startAt) : undefined,
      serviceId: body.serviceId ? String(body.serviceId) : undefined,
      staffId: body.staffId !== undefined ? (body.staffId ? String(body.staffId) : null) : undefined,
      notes: typeof body.notes === "string" ? body.notes : undefined,
      reason: typeof body.reason === "string" ? body.reason : "تعديل من العميل",
    },
    { type: "customer", email: auth.email, userId: auth.userId }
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
 * DELETE /api/customer/calendar/[tenant]/[id]
 * Customer cancel/delete: own future appointment only, frees slot immediately,
 * records audit log + refund status per service cancellation_policy.
 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ tenant: string; id: string }> }
) {
  const { tenant, id } = await params;
  const auth = await resolveAuthenticatedCustomer(request, tenant);
  if (!auth.ok) {
    return NextResponse.json({ success: false, message: auth.message }, { status: auth.status });
  }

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
    auth.tenantId,
    id,
    { type: "customer", email: auth.email, userId: auth.userId },
    reason || "إلغاء من العميل"
  );

  if (res.error || !res.appointment) {
    return NextResponse.json(
      { success: false, message: res.error || "تعذّر إلغاء الموعد" },
      { status: res.status || 400 }
    );
  }

  return NextResponse.json({
    success: true,
    appointment: res.appointment,
    refundStatus: res.refundStatus,
  });
}
