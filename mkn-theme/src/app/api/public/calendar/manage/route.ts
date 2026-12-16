import { NextResponse } from "next/server";
import {
  getAppointmentByManageToken,
  rescheduleAppointment,
  transitionAppointmentStatus,
} from "@/lib/calendar/service";
import { isPlatformSlug } from "@/lib/mken/tenant";
import { boundTenantFromHostname, hostnameFromHeaders } from "@/lib/mken/tenant-host";

/** Customer self-service view / cancel / reschedule via secure token link. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const rawSlug = (url.searchParams.get("tenant") || "").trim().toLowerCase();
  const token = (url.searchParams.get("token") || "").trim();
  const bound = boundTenantFromHostname(hostnameFromHeaders(request.headers));
  const slug = bound || rawSlug;

  if (!slug || isPlatformSlug(slug) || !token || (bound && rawSlug && bound !== rawSlug)) {
    return NextResponse.json({ success: false, message: "الرابط غير صالح" }, { status: 400 });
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
    appointment: {
      id: found.appointment.id,
      serviceId: found.appointment.serviceId,
      staffId: found.appointment.staffId,
      startAt: found.appointment.startAt,
      endAt: found.appointment.endAt,
      status: found.appointment.status,
      priceSnapshot: found.appointment.priceSnapshot,
      depositAmount: found.appointment.depositAmount,
    },
  });
}

export async function POST(request: Request) {
  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ success: false, message: "بيانات غير صالحة" }, { status: 400 });
  }

  const rawSlug = String(body.tenant || "").trim().toLowerCase();
  const token = String(body.token || "").trim();
  const action = String(body.action || "").trim();
  const bound = boundTenantFromHostname(hostnameFromHeaders(request.headers));
  const slug = bound || rawSlug;

  if (!slug || isPlatformSlug(slug) || !token || (bound && rawSlug && bound !== rawSlug)) {
    return NextResponse.json({ success: false, message: "الرابط غير صالح" }, { status: 400 });
  }

  const found = await getAppointmentByManageToken(slug, token);
  if (found.error || !found.appointment) {
    return NextResponse.json(
      { success: false, message: found.error || "الموعد غير موجود" },
      { status: found.status || 404 }
    );
  }

  if (action === "cancel") {
    const res = await transitionAppointmentStatus(slug, found.appointment.id, "cancelled");
    if (res.error || !res.appointment) {
      return NextResponse.json(
        { success: false, message: res.error || "تعذّر إلغاء الموعد" },
        { status: res.status || 400 }
      );
    }
    return NextResponse.json({ success: true, appointment: res.appointment });
  }

  if (action === "reschedule") {
    const res = await rescheduleAppointment(slug, found.appointment.id, {
      date: String(body.date || ""),
      startAt: String(body.startAt || ""),
      staffId: body.staffId ? String(body.staffId) : undefined,
    });
    if (res.error || !res.appointment) {
      return NextResponse.json(
        { success: false, message: res.error || "تعذّر إعادة جدولة الموعد" },
        { status: res.status || 400 }
      );
    }
    return NextResponse.json({ success: true, appointment: res.appointment });
  }

  return NextResponse.json({ success: false, message: "إجراء غير مدعوم" }, { status: 400 });
}
