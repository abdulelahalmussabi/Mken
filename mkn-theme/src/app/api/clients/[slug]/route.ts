import { NextResponse } from "next/server";
import { adminClientView } from "@/data/default-clients";
import { canEditClient, readAdminSession, sha256Hex } from "@/lib/auth/session";
import { OPERATOR_FORBIDDEN_MESSAGE } from "@/lib/auth/operator-scope";
import { loadPublicStorefront } from "@/lib/mken/catalog";
import { ALMAHRUSA_LOCATION, almahrusaStorefrontMap } from "@/lib/mken/almahrusa-content";
import { REWAQ_LOCATION, rewaqStorefrontMap } from "@/lib/mken/rewaq-content";
import { REWA_LOCATION, rewaStorefrontMap } from "@/lib/mken/rewa-content";

import { hostnameFromHeaders, resolveBoundTenant } from "@/lib/mken/bound-host";
import { boundTenantFromHostname } from "@/lib/mken/tenant-host";
import {
  TENANT_TABLE,
  fetchTenantRow,
  getServiceRoleDb,
  isPlatformSlug,
  mergeIntoConfig,
  updateTenant,
} from "@/lib/mken/tenant";
import type { ClientRecord } from "@/types/database";
import { logoValidationError } from "@/lib/mken/logo-crop";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, PUT, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Cache-Control, Pragma",
};

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

/** Fields a client admin may change on its own record. */
const CLIENT_EDITABLE: (keyof ClientRecord)[] = [
  "name",
  "tagline",
  "subtitle",
  "phone",
  "whatsapp",
  "email",
  "location",
  "heroImage",
  "logo",
  "commercialRegistryName",
  "commercialRegistryNumber",
  "theme",
  "couponCode",
  "discountText",
  "promoTitle",
  "discountEnabled",
];

export async function GET(
  request: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug: rawSlug } = await params;
    const slug = rawSlug?.toLowerCase();
    if (!slug || isPlatformSlug(slug)) {
      return NextResponse.json({ success: false, message: "المنشأة غير موجودة" }, { status: 404, headers: CORS });
    }

    // Sync only — async custom-host DB lookup has timed out (empty 500) on tenant subdomains.
    const bound = boundTenantFromHostname(hostnameFromHeaders(request.headers));
    if (bound && bound !== slug) {
      return NextResponse.json({ success: false, message: "المنشأة غير موجودة" }, { status: 404, headers: CORS });
    }

    const payload = await loadPublicStorefront(slug);
    if (!payload) {
      return NextResponse.json({ success: false, message: "المنشأة غير موجودة" }, { status: 404, headers: CORS });
    }

    const client = { ...payload.client };
    const contactExtras = { ...payload.contactExtras };
    const locationVisible = contactExtras.showLocation !== false;
    if (slug === "rewa") {
      if (locationVisible) contactExtras.map = rewaStorefrontMap();
      if (!client.location || client.location.includes("جدة")) {
        client.location = REWA_LOCATION;
      }
    }
    if (slug === "almahrusa") {
      if (locationVisible) contactExtras.map = almahrusaStorefrontMap();
      if (!client.location || client.location.includes("جدة")) {
        client.location = ALMAHRUSA_LOCATION;
      }
    }
    if (slug === "rewaq") {
      if (locationVisible) contactExtras.map = rewaqStorefrontMap();
      if (!client.location || client.location.includes("جدة") || client.location.includes("الحماوات")) {
        client.location = REWAQ_LOCATION;
      }
    }

    return NextResponse.json(
      {
        success: true,
        client,
        catalog: payload.catalog,
        appearance: payload.appearance,
        theme: payload.theme,
        resolvedTheme: payload.resolvedTheme,
        pages: payload.pages,
        contactExtras,
        i18n: payload.i18n,
        translations: payload.translations,
        source: payload.source,
      },
      { headers: CORS }
    );
  } catch (err) {
    console.error("[clients GET]", err);
    return NextResponse.json(
      { success: false, message: "تعذّر تحميل المنشأة" },
      { status: 500, headers: CORS }
    );
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug: rawSlug } = await params;
  const slug = rawSlug?.toLowerCase();
  if (!slug || isPlatformSlug(slug)) {
    return NextResponse.json({ success: false, message: "المنشأة غير موجودة" }, { status: 404 });
  }

  const session = await readAdminSession();
  if (!canEditClient(session, slug)) {
    return NextResponse.json({ success: false, message: "غير مصرح" }, { status: 403 });
  }

  const bound = await resolveBoundTenant(request);
  if (bound && bound !== slug) {
    return NextResponse.json({ success: false, message: "غير مصرح" }, { status: 403 });
  }

  try {
    const body = (await request.json()) as Partial<ClientRecord> & {
      adminPasswordHash?: unknown;
      subscription?: unknown;
      subscription_tier?: unknown;
      whatsapp?: string;
    };

    if (session!.role === "operator") {
      if (
        "adminPassword" in body ||
        "adminPasswordHash" in body ||
        "passwordSetupInvite" in body ||
        "passwordSetAt" in body ||
        "subscription" in body ||
        "subscription_tier" in body ||
        "active" in body
      ) {
        return NextResponse.json(
          { success: false, message: OPERATOR_FORBIDDEN_MESSAGE },
          { status: 403 }
        );
      }
    }

    const updates: Partial<ClientRecord> = {};

    if (session!.role === "super") {
      Object.assign(updates, body);
      delete updates.slug;
      delete updates.adminPassword;
      delete (updates as Record<string, unknown>).adminPasswordHash;
      delete (updates as Record<string, unknown>).passwordSetupInvite;
      delete (updates as Record<string, unknown>).passwordSetAt;
    } else {
      for (const field of CLIENT_EDITABLE) {
        if (field in body) {
          (updates as Record<string, unknown>)[field] = body[field];
        }
      }
    }

    if (Object.keys(updates).length === 0 && !(body.adminPassword && session!.role === "super")) {
      return NextResponse.json(
        { success: false, message: "لا توجد حقول للتحديث" },
        { status: 400 }
      );
    }

    if (typeof updates.logo === "string") {
      const logoError = logoValidationError(updates.logo);
      if (logoError) {
        return NextResponse.json({ success: false, message: logoError }, { status: 400 });
      }
    }

    const result = await updateTenant(slug, updates);
    if (result.error || !result.client) {
      return NextResponse.json(
        { success: false, message: result.error || "تعذّر حفظ التغييرات" },
        { status: 500 }
      );
    }

    // Password rotation stays super-admin only and is stored hashed in config_data.
    if (body.adminPassword && session!.role === "super") {
      const db = getServiceRoleDb();
      const row = await fetchTenantRow(slug);
      if (db && row) {
        const config = mergeIntoConfig(row.config_data || {}, {});
        config.adminPasswordHash = await sha256Hex(body.adminPassword);
        await db.from(TENANT_TABLE).update({ config_data: config }).eq("tenant_slug", slug);
      }
    }

    return NextResponse.json({ success: true, client: adminClientView(result.client) });
  } catch {
    return NextResponse.json({ success: false, message: "فشل تحديث البيانات" }, { status: 500 });
  }
}

export async function DELETE() {
  return NextResponse.json({ success: false, message: "غير مصرح بحذف المنشآت" }, { status: 403 });
}
