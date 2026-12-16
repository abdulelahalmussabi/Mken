import { NextResponse } from "next/server";
import { getTenantAvailability } from "@/lib/calendar/service";
import { fetchTenantRow, isPlatformSlug } from "@/lib/mken/tenant";
import { boundTenantFromHostname, hostnameFromHeaders } from "@/lib/mken/tenant-host";

/**
 * Public 24/7 availability endpoint — calls the EXACT SAME getTenantAvailability()
 * function as the merchant calendar so they can never disagree.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const rawSlug = (url.searchParams.get("tenant") || url.searchParams.get("client") || "")
    .trim()
    .toLowerCase();
  const bound = boundTenantFromHostname(hostnameFromHeaders(request.headers));
  const slug = bound || rawSlug;

  if (!slug || isPlatformSlug(slug) || (bound && rawSlug && bound !== rawSlug)) {
    return NextResponse.json({ success: false, message: "المنشأة غير موجودة" }, { status: 404 });
  }

  const tenant = await fetchTenantRow(slug);
  if (!tenant) {
    return NextResponse.json({ success: false, message: "المنشأة غير موجودة" }, { status: 404 });
  }

  const date = url.searchParams.get("date") || "";
  const serviceId = url.searchParams.get("serviceId") || "";
  const branchId = url.searchParams.get("branchId") || null;
  const staffId = url.searchParams.get("staffId") || null;

  if (!date || !serviceId) {
    return NextResponse.json(
      { success: false, message: "التاريخ ومعرّف الخدمة مطلوبان" },
      { status: 400 }
    );
  }

  const result = await getTenantAvailability(slug, {
    date,
    serviceId,
    branchId,
    staffId,
  });

  if (result.error) {
    return NextResponse.json({ success: false, message: result.error }, { status: 400 });
  }

  return NextResponse.json({
    success: true,
    tenant: slug,
    date,
    slots: result.slots,
  });
}
