import { NextResponse } from "next/server";
import { createSlotHold } from "@/lib/calendar/service";
import { checkPublicRateLimit } from "@/lib/calendar/hospitality-service";
import { fetchTenantRow, isPlatformSlug } from "@/lib/mken/tenant";
import { resolveBoundTenant } from "@/lib/mken/bound-host";
import { resolveBookingEnabled } from "@/lib/mken/booking-slots";
import { gatedPublicTenantFeature } from "@/lib/mken/saas-guard";

/** Creates a 5-minute temporary hold while a customer fills out booking details. */
export async function POST(request: Request) {
  const clientIp =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    "unknown";

  if (!checkPublicRateLimit(`cal-hold:${clientIp}`)) {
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

  const res = await createSlotHold(slug, {
    date: String(body.date || ""),
    serviceId: String(body.serviceId || ""),
    startAt: String(body.startAt || ""),
    staffId: body.staffId ? String(body.staffId) : null,
    resourceId: body.resourceId ? String(body.resourceId) : null,
    branchId: body.branchId ? String(body.branchId) : null,
  });

  if (res.error || !res.hold) {
    return NextResponse.json(
      { success: false, message: res.error || "الفترة غير متاحة" },
      { status: res.status || 409 }
    );
  }

  return NextResponse.json(
    {
      success: true,
      holdToken: res.hold.holdToken,
      expiresAt: res.hold.expiresAt,
      staffId: res.hold.staffId,
      resourceId: res.hold.resourceId,
    },
    { status: 201 }
  );
}
