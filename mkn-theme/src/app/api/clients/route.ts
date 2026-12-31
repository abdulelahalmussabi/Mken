import { NextResponse } from "next/server";
import { DEFAULT_CLIENTS, adminClientView } from "@/data/default-clients";
import {
  TENANT_TABLE,
  fetchTenants,
  getServiceRoleDb,
  isPlatformSlug,
  mergeIntoConfig,
  toClientRecord,
  type TenantRow,
} from "@/lib/mken/tenant";
import { readAdminSession, sha256Hex } from "@/lib/auth/session";
import {
  OPERATOR_FORBIDDEN_MESSAGE,
  buildWebPageOnlySubscriptionConfig,
} from "@/lib/auth/operator-scope";
import { isReservedSlug, isValidTenantSlugPattern } from "@/lib/mken/reserved-slugs";
import type { ClientRecord } from "@/types/database";
import { resolveBoundTenant } from "@/lib/mken/bound-host";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await readAdminSession();
  if (!session) {
    return NextResponse.json(
      { success: false, message: "الجلسة منتهية، يرجى تسجيل الدخول" },
      { status: 401 }
    );
  }

  const tenants = (await fetchTenants()) || [];
  const missingSeeds = DEFAULT_CLIENTS.filter(
    (seed) => !tenants.some((client) => client.slug === seed.slug)
  );
  const list = [...tenants, ...missingSeeds];
  const bound = await resolveBoundTenant(request);
  const scoped = bound
    ? list.filter((client) => client.slug === bound)
    : session.role === "super" || session.role === "operator"
      ? list
      : list.filter((client) => client.slug === session.clientSlug);

  return NextResponse.json({
    success: true,
    clients: scoped.map(adminClientView),
    source: tenants.length > 0 ? "database" : "default",
  });
}

export async function POST(request: Request) {
  const session = await readAdminSession();
  if (session?.role !== "super" && session?.role !== "operator") {
    return NextResponse.json({ success: false, message: "غير مصرح" }, { status: 403 });
  }
  if (await resolveBoundTenant(request)) {
    return NextResponse.json({ success: false, message: "غير مصرح" }, { status: 403 });
  }

  const db = getServiceRoleDb();
  if (!db) {
    return NextResponse.json(
      { success: false, message: "قاعدة البيانات غير مهيأة على الخادم" },
      { status: 503 }
    );
  }

  const isOperator = session.role === "operator";

  try {
    const body = (await request.json()) as Partial<ClientRecord> & {
      subscription?: unknown;
      subscription_tier?: unknown;
      adminPasswordHash?: unknown;
    };

    if (isOperator) {
      if (
        (typeof body.adminPassword === "string" && body.adminPassword.trim().length > 0) ||
        body.adminPasswordHash !== undefined ||
        body.subscription !== undefined ||
        body.subscription_tier !== undefined ||
        body.active === false
      ) {
        return NextResponse.json(
          { success: false, message: OPERATOR_FORBIDDEN_MESSAGE },
          { status: 403 }
        );
      }
      if (!body.slug || !body.name) {
        return NextResponse.json({ success: false, message: "بيانات ناقصة" }, { status: 400 });
      }
    } else if (!body.slug || !body.name || !body.adminEmail || !body.adminPassword) {
      return NextResponse.json({ success: false, message: "بيانات ناقصة" }, { status: 400 });
    }

    const slug = body.slug.trim().toLowerCase();
    if (
      isPlatformSlug(slug) ||
      slug.startsWith("_") ||
      isReservedSlug(slug) ||
      !isValidTenantSlugPattern(slug)
    ) {
      return NextResponse.json({ success: false, message: "معرّف المنشأة غير صالح" }, { status: 400 });
    }

    const email = (body.adminEmail || body.email || `${slug}@onboarding.mken.live`).trim().toLowerCase();
    const config = mergeIntoConfig({}, {
      slug,
      name: body.name,
      tagline: body.tagline,
      subtitle: body.subtitle,
      type: body.type,
      phone: body.phone,
      whatsapp: body.whatsapp,
      email: body.email || email,
      location: body.location,
      heroImage: body.heroImage,
      logo: body.logo,
      demoNotice: body.demoNotice,
      theme: body.theme || "none",
      commercialRegistryName: body.commercialRegistryName,
      commercialRegistryNumber: body.commercialRegistryNumber,
      adminEmail: email,
    });

    if (isOperator) {
      // Operator-created businesses are always scoped to the web-page-only package
      // and never have a client admin password set by the operator.
      delete config.adminPasswordHash;
      config.subscription = buildWebPageOnlySubscriptionConfig();
    } else if (body.adminPassword) {
      config.adminPasswordHash = await sha256Hex(body.adminPassword);
    }

    const oneYearOut = new Date();
    oneYearOut.setFullYear(oneYearOut.getFullYear() + 1);

    const insertPayload: Record<string, unknown> = {
      tenant_slug: slug,
      business_name: body.name,
      email,
      phone: body.phone || "",
      subscription_status: !isOperator && body.active === false ? "inactive" : "active",
      subscription_end: oneYearOut.toISOString(),
      config_data: config,
    };

    if (isOperator) {
      insertPayload.subscription_tier = "web_page_only";
    }

    let { data, error } = await db.from(TENANT_TABLE).insert(insertPayload).select("*");
    if (error && isOperator && /subscription_tier|PGRST204|42703/i.test(error.message || "")) {
      delete insertPayload.subscription_tier;
      const retry = await db.from(TENANT_TABLE).insert(insertPayload).select("*");
      data = retry.data;
      error = retry.error;
    }

    if (error || !data?.length) {
      return NextResponse.json(
        { success: false, message: error?.message || "فشل حفظ البيانات" },
        { status: error?.code === "23505" ? 409 : 500 }
      );
    }

    return NextResponse.json({
      success: true,
      client: adminClientView(toClientRecord(data[0] as TenantRow)),
    });
  } catch {
    return NextResponse.json({ success: false, message: "فشل حفظ البيانات" }, { status: 500 });
  }
}

export async function DELETE() {
  return NextResponse.json({ success: false, message: "غير مصرح بحذف المنشآت" }, { status: 403 });
}
