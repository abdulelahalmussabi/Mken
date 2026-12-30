import { NextResponse } from "next/server";
import {
  checkPublicRateLimit,
  createDirectNightlyBooking,
  resolvePublicTenantFailClosed,
} from "@/lib/calendar/hospitality-service";
import { resolveBookingEnabled } from "@/lib/mken/booking-slots";
import { fetchTenantRow } from "@/lib/mken/tenant";
import { gatedPublicTenantFeature } from "@/lib/mken/saas-guard";

/**
 * POST /api/public/calendar/nightly-book
 * Direct commission-free nightly booking (with optional tenant-bound referral code).
 * Tenant is resolved fail-closed from bound host or explicit route/slug checked server-side.
 * PDPL-conscious: marketingOptIn defaults to false; no marketing messages are sent here.
 */
export async function POST(request: Request) {
  const clientIp =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    "unknown";

  if (!checkPublicRateLimit(`book:${clientIp}`)) {
    return NextResponse.json({ success: false, message: "تم تجاوز حد الطلبات" }, { status: 429 });
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ success: false, message: "بيانات غير صالحة" }, { status: 400 });
  }

  const tenantId = await resolvePublicTenantFailClosed(
    request,
    String(body.tenant || "").trim()
  );
  if (!tenantId) {
    return NextResponse.json({ success: false, message: "غير موجود" }, { status: 404 });
  }

  const tenant = await fetchTenantRow(tenantId);
  if (tenant && !resolveBookingEnabled(tenant.config_data)) {
    return NextResponse.json({ success: false, message: "الحجز غير متاح حالياً" }, { status: 403 });
  }

  const gate = await gatedPublicTenantFeature(tenantId, "booking");
  if (!gate.ok) {
    return NextResponse.json(
      { success: false, message: gate.message, upgradeRequired: true },
      { status: gate.status }
    );
  }

  const resourceKey = String(body.resource || "").trim();
  const checkin = String(body.checkin || "").trim();
  const checkout = String(body.checkout || "").trim();
  const guests = Number(body.guests || 1);
  const customerEmail = String(body.customerEmail || "").trim();
  const customerName = String(body.customerName || "").trim();
  const customerPhone = body.customerPhone ? String(body.customerPhone).trim() : null;
  const referralCode = body.ref ? String(body.ref).trim() : null;
  const marketingOptIn = body.marketingOptIn === true;
  const notes = typeof body.notes === "string" ? body.notes : null;

  if (!resourceKey || !checkin || !checkout || !customerEmail || !customerName) {
    return NextResponse.json(
      { success: false, message: "يرجى إدخال الوحدة والتواريخ والاسم والبريد الإلكتروني" },
      { status: 400 }
    );
  }

  const idempotencyKey =
    request.headers.get("idempotency-key") ||
    request.headers.get("x-idempotency-key") ||
    (typeof body.idempotencyKey === "string" ? body.idempotencyKey : null);

  const res = await createDirectNightlyBooking({
    tenantId,
    resourceKey,
    checkin,
    checkout,
    guests,
    customerEmail,
    customerName,
    customerPhone,
    referralCode,
    marketingOptIn,
    notes,
    requestedMinStay: body.minStay ?? body.min_stay,
    idempotencyKey,
  });

  if (!res.ok) {
    return NextResponse.json(
      { success: false, message: res.error || "تعذّر إتمام الحجز" },
      { status: res.status || 400 }
    );
  }

  return NextResponse.json({
    success: true,
    bookingId: res.bookingId,
    source: res.source,
    referralCode: res.referralCode,
    confirmation: res.confirmation,
    idempotentReplay: Boolean(res.idempotentReplay),
  });
}
