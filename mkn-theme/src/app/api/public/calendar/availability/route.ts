import { NextResponse } from "next/server";
import { getTenantAvailability } from "@/lib/calendar/service";
import { checkPublicRateLimit } from "@/lib/calendar/hospitality-service";
import { resolveBoundTenant } from "@/lib/mken/bound-host";
import { fetchTenantRow, isPlatformSlug } from "@/lib/mken/tenant";
import { gatedPublicTenantFeature } from "@/lib/mken/saas-guard";

/**
 * Public 24/7 availability endpoint — calls the EXACT SAME getTenantAvailability()
 * function as the merchant calendar so they can never disagree.
 */
export async function GET(request: Request) {
  const clientIp =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    "unknown";
  if (!checkPublicRateLimit(`cal-avail:${clientIp}`)) {
    return NextResponse.json(
      { success: false, message: "تم تجاوز حد الطلبات المؤقت، يرجى المحاولة بعد دقيقة" },
      { status: 429 }
    );
  }

  const url = new URL(request.url);
  const rawSlug = (url.searchParams.get("tenant") || url.searchParams.get("client") || "")
    .trim()
    .toLowerCase();
  const bound = await resolveBoundTenant(request);
  const slug = bound || rawSlug;

  if (!slug || isPlatformSlug(slug) || (bound && rawSlug && bound !== rawSlug)) {
    return NextResponse.json({ success: false, message: "المنشأة غير موجودة" }, { status: 404 });
  }

  const tenant = await fetchTenantRow(slug);
  if (!tenant) {
    return NextResponse.json({ success: false, message: "المنشأة غير موجودة" }, { status: 404 });
  }

  const gate = await gatedPublicTenantFeature(slug, "booking");
  if (!gate.ok) {
    return NextResponse.json(
      { success: false, message: gate.message, upgradeRequired: true },
      { status: gate.status }
    );
  }

  const date = url.searchParams.get("date") || "";
  const serviceId = url.searchParams.get("serviceId") || "";
  const branchId = url.searchParams.get("branchId") || null;
  const staffId = url.searchParams.get("staffId") || null;
  const resourceId = url.searchParams.get("resourceId") || null;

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
    resourceId,
  });

  if (result.error) {
    return NextResponse.json({ success: false, message: "تعذّر حساب الأوقات المتاحة" }, { status: 400 });
  }

  return NextResponse.json({
    success: true,
    tenant: slug,
    date,
    slots: result.slots,
  });
}
