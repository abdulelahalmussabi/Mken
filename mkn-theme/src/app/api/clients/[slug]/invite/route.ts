import { NextResponse } from "next/server";
import { readAdminSession } from "@/lib/auth/session";
import { resolveBoundTenant } from "@/lib/mken/bound-host";
import {
  TENANT_TABLE,
  canonicalTenantSlug,
  fetchTenantRow,
  getTenantDb,
  isPlatformSlug,
  writeTenantConfig,
} from "@/lib/mken/tenant";
import {
  buildPasswordSetupUrl,
  buildWhatsAppInviteUrl,
  generatePasswordSetupInvite,
  resolveRequestOrigin,
} from "@/lib/auth/password-setup-invite";

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const session = await readAdminSession();
  if (session?.role !== "super") {
    return NextResponse.json({ success: false, message: "غير مصرح" }, { status: 403 });
  }
  if (await resolveBoundTenant(request)) {
    return NextResponse.json({ success: false, message: "غير مصرح" }, { status: 403 });
  }

  const db = getTenantDb();
  if (!db) {
    return NextResponse.json(
      { success: false, message: "قاعدة البيانات غير مهيأة على الخادم" },
      { status: 503 }
    );
  }

  const { slug: rawSlug } = await context.params;
  const slug = canonicalTenantSlug(rawSlug);
  if (!slug || isPlatformSlug(slug) || slug.startsWith("_")) {
    return NextResponse.json({ success: false, message: "معرّف المنشأة غير صالح" }, { status: 400 });
  }

  const row = await fetchTenantRow(slug);
  if (!row) {
    return NextResponse.json({ success: false, message: "المنشأة غير موجودة" }, { status: 404 });
  }

  const { rawToken, invite } = await generatePasswordSetupInvite(session.email);
  const nextConfig = {
    ...(row.config_data || {}),
    passwordSetupInvite: invite,
  };

  const saved = await writeTenantConfig(slug, nextConfig);
  if (saved.error || !saved.row) {
    const { error } = await db
      .from(TENANT_TABLE)
      .update({ config_data: nextConfig })
      .eq("tenant_slug", slug);
    if (error) {
      return NextResponse.json({ success: false, message: error.message }, { status: 500 });
    }
  }

  const origin = resolveRequestOrigin(request);
  const setupUrl = buildPasswordSetupUrl(origin, slug, rawToken);
  const businessName = row.business_name || row.config_data?.brand?.name || slug;
  const whatsappShareUrl = buildWhatsAppInviteUrl(row.phone, businessName, setupUrl);

  return NextResponse.json({
    success: true,
    slug,
    businessName,
    adminEmail: row.email || "",
    setupUrl,
    expiresAt: invite.expiresAt,
    whatsappShareUrl,
    message: "تم إنشاء رابط تعيين كلمة المرور بنجاح (صالح لمدة 72 ساعة)",
  });
}
