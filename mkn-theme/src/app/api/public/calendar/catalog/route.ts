import { NextResponse } from "next/server";
import { getCalendarSetup } from "@/lib/calendar/service";
import { checkPublicRateLimit } from "@/lib/calendar/hospitality-service";
import { resolveBoundTenant } from "@/lib/mken/bound-host";
import { fetchTenantRow, isPlatformSlug } from "@/lib/mken/tenant";
import { publicStoreName } from "@/lib/mken/public-name";
import { sanitizeTenantTranslations } from "@/lib/i18n";
import { resolveBookingEnabled } from "@/lib/mken/booking-slots";
import { gatedPublicTenantFeature } from "@/lib/mken/saas-guard";

/**
 * Public-safe booking catalog for a merchant's 24/7 self-booking page.
 * Returns ONLY active services, staff display names/colors/serviceIds, and branch names.
 * Zero customer PII, zero cross-tenant leakage.
 */
export async function GET(request: Request) {
  const clientIp =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    "unknown";
  if (!checkPublicRateLimit(`cal-catalog:${clientIp}`)) {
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

  const setup = await getCalendarSetup(slug);
  if (setup.error) {
    return NextResponse.json({ success: false, message: "تعذّر تحميل بيانات الحجز" }, { status: 500 });
  }

  const cfg = (tenant.config_data || {}) as Record<string, unknown>;
  const brand = (cfg.brand || {}) as Record<string, unknown>;
  const resolvedTenantName = publicStoreName(
    slug,
    typeof brand.name === "string" ? brand.name : undefined,
    tenant.business_name
  );
  const translations = sanitizeTenantTranslations(cfg.translations);
  const bookingEnabled = resolveBookingEnabled(tenant.config_data);

  return NextResponse.json({
    success: true,
    bookingEnabled,
    tenant: {
      slug,
      name: resolvedTenantName,
      tagline: String(brand.tagline || ""),
      logo: typeof brand.logo === "string" ? brand.logo : "",
      ...(translations ? { translations } : {}),
    },
    branches: setup.branches.map((b) => ({
      id: b.id,
      name: b.name,
      address: b.address,
      isDefault: b.isDefault,
    })),
    services: setup.services.map((s) => ({
      id: s.id,
      name: s.name,
      description: s.description,
      category: s.category,
      durationMinutes: s.durationMinutes,
      bufferMinutes: s.bufferMinutes,
      price: s.price,
      depositAmount: s.depositAmount,
      currency: s.currency,
      staffRequired: s.staffRequired,
    })),
    staff: setup.staff.map((st) => ({
      id: st.id,
      name: st.name,
      role: st.role,
      color: st.color,
      serviceIds: st.serviceIds,
      branchId: st.branchId,
    })),
  });
}
