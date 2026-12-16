import { NextResponse } from "next/server";
import {
  exportUnitIcalFeed,
  resolvePublicTenantFailClosed,
} from "@/lib/calendar/hospitality-service";

/**
 * GET /api/public/calendar/[tenant]/resources/[id].ics?token=<secret-token>
 *
 * Open-standard RFC 5545 iCalendar feed per tenant per unit/resource (like Airbnb).
 * - Compatible with any iCal-capable platform (Gathern has documented two-way iCal;
 *   Liwanee mentions calendar linking without published steps/format — to be tested in
 *   a host account; Homa and Ego Ret have no documented public technical integration
 *   and require private agreement. No platform acceptance is claimed).
 * - Contains ONLY booked/blocked dates with generic SUMMARY ("Booked"/"Blocked") —
 *   ZERO guest name, phone, email, price, or personal data.
 * - Constant-time hashed token check; wrong/missing token or unknown tenant/resource
 *   always returns generic 404.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ tenant: string; id: string }> }
) {
  const { tenant, id } = await params;

  if (!id || !id.toLowerCase().endsWith(".ics")) {
    return new NextResponse("Not Found", { status: 404 });
  }

  const unitKey = id.slice(0, -4).trim();
  const url = new URL(request.url);
  const token = url.searchParams.get("token");
  if (!unitKey || !token) {
    return new NextResponse("Not Found", { status: 404 });
  }

  const tenantId = await resolvePublicTenantFailClosed(request, tenant);
  if (!tenantId) {
    return new NextResponse("Not Found", { status: 404 });
  }

  const result = await exportUnitIcalFeed(tenantId, unitKey, token);
  if (!result.ok) {
    return new NextResponse("Not Found", { status: 404 });
  }

  return new NextResponse(result.ics, {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Cache-Control": "private, no-store, no-cache, must-revalidate, max-age=0",
      Pragma: "no-cache",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
