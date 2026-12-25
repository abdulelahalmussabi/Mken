import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import { getTenantAvailability } from "@/lib/calendar/service";

export async function GET(request: Request) {
  const scope = await gatedTenantScope(request, "booking");
  if (!scope.slug) {
    return NextResponse.json(
      { success: false, message: scope.message },
      { status: scope.status || 400 }
    );
  }

  const url = new URL(request.url);
  const date = url.searchParams.get("date") || "";
  const serviceId = url.searchParams.get("serviceId") || "";
  const branchId = url.searchParams.get("branchId") || null;
  const staffId = url.searchParams.get("staffId") || null;
  const resourceId = url.searchParams.get("resourceId") || null;
  const ignoreAppointmentId = url.searchParams.get("ignoreAppointmentId") || null;

  if (!date || !serviceId) {
    return NextResponse.json(
      { success: false, message: "التاريخ ومعرّف الخدمة مطلوبان" },
      { status: 400 }
    );
  }

  const result = await getTenantAvailability(scope.slug, {
    date,
    serviceId,
    branchId,
    staffId,
    resourceId,
    ignoreAppointmentId,
  });

  if (result.error) {
    return NextResponse.json({ success: false, message: result.error }, { status: 400 });
  }

  return NextResponse.json({
    success: true,
    tenant: scope.slug,
    date,
    service: result.service,
    slots: result.slots,
  });
}
