import { NextResponse } from "next/server";
import { resolveAuthenticatedCustomer } from "@/lib/calendar/customer-auth";
import { listCustomerCalendarAppointments } from "@/lib/calendar/service";

/**
 * GET /api/customer/calendar/[tenant]
 * Returns ONLY the authenticated customer's own appointments in this tenant
 * (upcoming, past, cancelled), strictly filtered by (tenant_id, customer_email).
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ tenant: string }> }
) {
  const { tenant } = await params;
  const auth = await resolveAuthenticatedCustomer(request, tenant);
  if (!auth.ok) {
    return NextResponse.json({ success: false, message: auth.message }, { status: auth.status });
  }

  const { appointments, error } = await listCustomerCalendarAppointments(auth.tenantId, auth.email);
  if (error) {
    return NextResponse.json({ success: false, message: error }, { status: 500 });
  }

  return NextResponse.json({
    success: true,
    tenant: auth.tenantId,
    customerEmail: auth.email,
    appointments,
  });
}
