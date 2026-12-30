import { NextResponse } from "next/server";
import { bookAppointment } from "@/lib/calendar/service";
import { checkPublicRateLimit } from "@/lib/calendar/hospitality-service";
import { fetchTenantRow, isPlatformSlug } from "@/lib/mken/tenant";
import { resolveBoundTenant } from "@/lib/mken/bound-host";
import { resolveBookingEnabled } from "@/lib/mken/booking-slots";
import { gatedPublicTenantFeature } from "@/lib/mken/saas-guard";

/** Public 24/7 customer self-booking confirmation endpoint. */
export async function POST(request: Request) {
  const clientIp =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    "unknown";

  if (!checkPublicRateLimit(`cal-book:${clientIp}`)) {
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

  const rawSlug = String(body.tenant || body.slug || "").trim().toLowerCase();
  const bound = await resolveBoundTenant(request);
  const slug = bound || rawSlug;

  if (!slug || isPlatformSlug(slug) || (bound && rawSlug && bound !== rawSlug)) {
    return NextResponse.json({ success: false, message: "المنشأة غير موجودة" }, { status: 404 });
  }

  const tenant = await fetchTenantRow(slug);
  if (!tenant) {
    return NextResponse.json({ success: false, message: "المنشأة غير موجودة" }, { status: 404 });
  }

  if (!resolveBookingEnabled(tenant.config_data)) {
    return NextResponse.json({ success: false, message: "الحجز غير متاح حالياً" }, { status: 403 });
  }

  const gate = await gatedPublicTenantFeature(slug, "booking");
  if (!gate.ok) {
    return NextResponse.json(
      { success: false, message: gate.message, upgradeRequired: true },
      { status: gate.status }
    );
  }

  const idempotencyKey =
    request.headers.get("idempotency-key") ||
    request.headers.get("x-idempotency-key") ||
    (typeof body.idempotencyKey === "string" ? body.idempotencyKey : null);

  const res = await bookAppointment(slug, {
    date: String(body.date || ""),
    serviceId: String(body.serviceId || ""),
    startAt: String(body.startAt || ""),
    branchId: body.branchId ? String(body.branchId) : null,
    staffId: body.staffId ? String(body.staffId) : null,
    resourceId: body.resourceId ? String(body.resourceId) : null,
    customerName: String(body.customerName || body.name || ""),
    customerEmail: String(body.customerEmail || body.email || ""),
    customerPhone: body.customerPhone || body.phone ? String(body.customerPhone || body.phone) : null,
    notes: body.notes ? String(body.notes) : null,
    source: "customer",
    holdToken: body.holdToken ? String(body.holdToken) : null,
    idempotencyKey,
    whatsappOptIn: body.whatsappOptIn === true,
    marketingOptIn: body.marketingOptIn === true,
  });

  if (res.error || !res.appointment) {
    return NextResponse.json(
      { success: false, message: res.error || "تعذّر تأكيد الحجز" },
      { status: res.status || 400 }
    );
  }

  return NextResponse.json(
    {
      success: true,
      appointment: {
        id: res.appointment.id,
        startAt: res.appointment.startAt,
        endAt: res.appointment.endAt,
        status: res.appointment.status,
        serviceName: res.appointment.serviceName,
        staffName: res.appointment.staffName,
        depositAmount: res.appointment.depositAmount,
      },
      payment: res.payment
        ? {
            id: res.payment.id,
            amount: res.payment.amount,
            currency: res.payment.currency,
            method: res.payment.method,
            status: res.payment.status,
          }
        : null,
      moyasarPublishableKey: res.moyasarPublishableKey || null,
      manageUrl: res.manageUrl,
      idempotentReplay: Boolean(res.idempotentReplay),
    },
    { status: res.idempotentReplay ? 200 : 201 }
  );
}
