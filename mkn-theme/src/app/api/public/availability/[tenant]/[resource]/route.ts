import { NextResponse } from "next/server";
import {
  checkPublicRateLimit,
  queryPublicUnitAvailability,
  resolvePublicTenantFailClosed,
} from "@/lib/calendar/hospitality-service";
import { gatedPublicTenantFeature } from "@/lib/mken/saas-guard";

/**
 * GET /api/public/availability/[tenant]/[resource]?checkin=YYYY-MM-DD&checkout=YYYY-MM-DD&guests=N
 *
 * Public read-only availability query per tenant/unit (like an Airbnb availability check).
 * Returns ONLY: available, nights, minStay, maxStay, closedToArrival, closedToDeparture,
 * stopSell, lastSyncAt, and public resourceSlug.
 * - No guest data, no other tenants' data, no internal DB UUIDs, no hardcoded prices/ratings.
 * - Rate-limited per client IP; generic 404 for unknown tenant/resource.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ tenant: string; resource: string }> }
) {
  const clientIp =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    "unknown";

  if (!checkPublicRateLimit(`avail:${clientIp}`)) {
    return NextResponse.json(
      { error: "rate_limit_exceeded" },
      { status: 429, headers: { "Cache-Control": "no-store" } }
    );
  }

  const { tenant, resource } = await params;
  const tenantId = await resolvePublicTenantFailClosed(request, tenant);
  if (!tenantId) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const gate = await gatedPublicTenantFeature(tenantId, "booking");
  if (!gate.ok) {
    return NextResponse.json(
      { error: "feature_not_included", message: gate.message, upgradeRequired: true },
      { status: gate.status }
    );
  }

  const url = new URL(request.url);
  const checkin = (url.searchParams.get("checkin") || "").trim();
  const checkout = (url.searchParams.get("checkout") || "").trim();
  const guestsRaw = url.searchParams.get("guests");
  const guests = guestsRaw ? Number(guestsRaw) : 1;

  if (!checkin || !checkout || !Number.isInteger(guests) || guests < 1 || guests > 50) {
    return NextResponse.json({ error: "invalid_query_parameters" }, { status: 400 });
  }

  const result = await queryPublicUnitAvailability({
    tenantId,
    resourceKey: resource,
    checkin,
    checkout,
    guests,
  });

  if (!result.ok) {
    const status = result.status;
    return NextResponse.json(
      { error: status === 404 ? "not_found" : "invalid_request" },
      { status }
    );
  }

  return NextResponse.json(
    {
      resourceSlug: result.resourceSlug,
      unitName: result.unitName,
      tradeNameAr: result.tradeNameAr,
      tradeNameEn: result.tradeNameEn,
      available: result.available,
      nights: result.nights,
      minStay: result.minStay,
      maxStay: result.maxStay,
      closedToArrival: result.closedToArrival,
      closedToDeparture: result.closedToDeparture,
      stopSell: result.stopSell,
      lastSyncAt: result.lastSyncAt,
      lodgingType: result.lodgingType,
      licenseNumber: result.licenseNumber,
      classification: result.classification,
      directBookingAllowed: result.directBookingAllowed,
      onlinePaymentAllowed: result.onlinePaymentAllowed,
      bookingGateReason: result.bookingGateReason,
      bookingGateMessage: result.bookingGateMessage,
      nightlyRate: result.nightlyRate,
      totalPrice: result.totalPrice,
      subtotal: result.subtotal,
      vatRegistered: result.vatRegistered,
      pricesIncludeVat: result.pricesIncludeVat,
      vatRate: result.vatRate,
      vatPercent: result.vatPercent,
      vatAmount: result.vatAmount,
      totalInclVat: result.totalInclVat,
      currency: result.currency,
      policies: result.policies,
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "private, no-store, max-age=0",
        "X-Content-Type-Options": "nosniff",
      },
    }
  );
}
