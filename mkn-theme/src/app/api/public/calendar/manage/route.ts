import { NextResponse } from "next/server";
import {
  cancelOrDeleteAppointment,
  getAppointmentByManageToken,
  rescheduleAppointment,
} from "@/lib/calendar/service";
import { checkPublicRateLimit } from "@/lib/calendar/hospitality-service";
import { resolveBoundTenant } from "@/lib/mken/bound-host";
import { fetchTenantRow, isPlatformSlug } from "@/lib/mken/tenant";
import type { CalendarAppointment } from "@/lib/calendar/types";

function projectManageAppointment(appt: CalendarAppointment) {
  return {
    id: appt.id,
    serviceId: appt.serviceId,
    staffId: appt.staffId,
    startAt: appt.startAt,
    endAt: appt.endAt,
    status: appt.status,
    priceSnapshot: appt.priceSnapshot,
    depositAmount: appt.depositAmount,
    refundStatus: appt.refundStatus,
  };
}

/** Customer self-service view / cancel / reschedule via secure token link. */
export async function GET(request: Request) {
  const clientIp =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    "unknown";
  if (!checkPublicRateLimit(`cal-manage-get:${clientIp}`)) {
    return NextResponse.json(
      { success: false, message: "تم تجاوز حد الطلبات المؤقت، يرجى المحاولة بعد دقيقة" },
      { status: 429 }
    );
  }

  const url = new URL(request.url);
  const rawSlug = (url.searchParams.get("tenant") || "").trim().toLowerCase();
  const token = (url.searchParams.get("token") || "").trim();
  const bound = await resolveBoundTenant(request);
  const slug = bound || rawSlug;

  if (!slug || isPlatformSlug(slug) || !token || (bound && rawSlug && bound !== rawSlug)) {
    return NextResponse.json({ success: false, message: "الرابط غير صالح" }, { status: 400 });
  }

  const tenant = await fetchTenantRow(slug);
  if (!tenant) {
    return NextResponse.json({ success: false, message: "الرابط غير صالح" }, { status: 404 });
  }

  const found = await getAppointmentByManageToken(slug, token);
  if (found.error || !found.appointment) {
    return NextResponse.json(
      { success: false, message: found.error || "الموعد غير موجود" },
      { status: found.status || 404 }
    );
  }

  return NextResponse.json({
    success: true,
    appointment: projectManageAppointment(found.appointment),
  });
}

export async function POST(request: Request) {
  const clientIp =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    "unknown";
  if (!checkPublicRateLimit(`cal-manage-post:${clientIp}`)) {
    return NextResponse.json(
      { success: false, message: "تم تجاوز حد الطلبات المؤقت، يرجى المحاولة بعد دقيقة" },
      { status: 429 }
    );
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ success: false, message: "بيانات غير صالحة" }, { status: 400 });
  }

  const rawSlug = String(body.tenant || "").trim().toLowerCase();
  const token = String(body.token || "").trim();
  const action = String(body.action || "").trim();
  const bound = await resolveBoundTenant(request);
  const slug = bound || rawSlug;

  if (!slug || isPlatformSlug(slug) || !token || (bound && rawSlug && bound !== rawSlug)) {
    return NextResponse.json({ success: false, message: "الرابط غير صالح" }, { status: 400 });
  }

  const tenant = await fetchTenantRow(slug);
  if (!tenant) {
    return NextResponse.json({ success: false, message: "الرابط غير صالح" }, { status: 404 });
  }

  const found = await getAppointmentByManageToken(slug, token);
  if (found.error || !found.appointment) {
    return NextResponse.json(
      { success: false, message: found.error || "الموعد غير موجود" },
      { status: found.status || 404 }
    );
  }

  if (action === "cancel") {
    const reason =
      typeof body.reason === "string" && body.reason.trim()
        ? body.reason.trim()
        : "إلغاء من العميل عبر رابط الإدارة";
    const res = await cancelOrDeleteAppointment(
      slug,
      found.appointment.id,
      { type: "customer", email: found.appointment.customerEmail },
      reason
    );
    if (res.error || !res.appointment) {
      return NextResponse.json(
        { success: false, message: res.error || "تعذّر إلغاء الموعد" },
        { status: res.status || 400 }
      );
    }
    return NextResponse.json({
      success: true,
      appointment: projectManageAppointment(res.appointment),
      refundStatus: res.refundStatus,
    });
  }

  if (action === "reschedule") {
    const res = await rescheduleAppointment(
      slug,
      found.appointment.id,
      {
        date: String(body.date || ""),
        startAt: String(body.startAt || ""),
        staffId: body.staffId ? String(body.staffId) : undefined,
      },
      { type: "customer", email: found.appointment.customerEmail }
    );
    if (res.error || !res.appointment) {
      return NextResponse.json(
        { success: false, message: res.error || "تعذّر إعادة جدولة الموعد" },
        { status: res.status || 400 }
      );
    }
    return NextResponse.json({
      success: true,
      appointment: projectManageAppointment(res.appointment),
    });
  }

  return NextResponse.json({ success: false, message: "إجراء غير مدعوم" }, { status: 400 });
}
