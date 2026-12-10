import { NextResponse } from "next/server";
import { createRequire } from "node:module";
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
import type { ClientRecord } from "@/types/database";
import { resolveBoundTenant } from "@/lib/mken/bound-host";
import {
  buildPasswordSetupUrl,
  buildWhatsAppInviteUrl,
  generatePasswordSetupInvite,
  resolveRequestOrigin,
} from "@/lib/auth/password-setup-invite";

type CreateClientPayload = ClientRecord & {
  sendPasswordSetupLink?: boolean;
  activityId?: string;
};

function getActivityPresetSafe(activityId?: string): { activities: string[]; services: string[] } | null {
  if (!activityId) return null;
  try {
    const require = createRequire(import.meta.url);
    const trial = require("../../../server/platform/_lib/trial-subscription.js") as {
      getActivityPreset?: (id: string) => { activities: string[]; services: string[] };
    };
    return trial.getActivityPreset ? trial.getActivityPreset(activityId) : null;
  } catch {
    return null;
  }
}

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
    : session.role === "super"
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
  if (session?.role !== "super") {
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

  try {
    const body: CreateClientPayload = await request.json();
    const useSetupLink = Boolean(body.sendPasswordSetupLink) || !body.adminPassword?.trim();
    if (!body.slug || !body.name || !body.adminEmail || (!useSetupLink && !body.adminPassword)) {
      return NextResponse.json({ success: false, message: "بيانات ناقصة" }, { status: 400 });
    }

    const slug = body.slug.trim().toLowerCase();
    if (isPlatformSlug(slug) || slug.startsWith("_")) {
      return NextResponse.json({ success: false, message: "معرّف المنشأة غير صالح" }, { status: 400 });
    }
    const config = mergeIntoConfig({}, { ...body, slug });
    const preset = getActivityPresetSafe(body.activityId);
    if (preset) {
      config.enabledActivities = preset.activities;
      config.enabled = preset.services;
      config.featuredActivity = preset.activities[0];
    }

    let setupUrl: string | undefined;
    let setupExpiresAt: string | undefined;
    let whatsappShareUrl: string | undefined;

    if (useSetupLink) {
      const { rawToken, invite } = await generatePasswordSetupInvite(session.email);
      config.passwordSetupInvite = invite;
      delete config.adminPasswordHash;
      const origin = resolveRequestOrigin(request);
      setupUrl = buildPasswordSetupUrl(origin, slug, rawToken);
      setupExpiresAt = invite.expiresAt;
      whatsappShareUrl = buildWhatsAppInviteUrl(body.whatsapp || body.phone, body.name, setupUrl);
    } else if (body.adminPassword) {
      config.adminPasswordHash = await sha256Hex(body.adminPassword);
    }

    const oneYearOut = new Date();
    oneYearOut.setFullYear(oneYearOut.getFullYear() + 1);

    const { data, error } = await db
      .from(TENANT_TABLE)
      .insert({
        tenant_slug: slug,
        business_name: body.name,
        email: body.adminEmail,
        phone: body.phone || "",
        subscription_status: body.active === false ? "inactive" : "active",
        subscription_end: oneYearOut.toISOString(),
        config_data: config,
      })
      .select("*");

    if (error) {
      return NextResponse.json({ success: false, message: error.message }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      client: adminClientView(toClientRecord(data[0] as TenantRow)),
      ...(setupUrl ? { setupUrl, setupExpiresAt, whatsappShareUrl } : {}),
    });
  } catch {
    return NextResponse.json({ success: false, message: "فشل حفظ البيانات" }, { status: 500 });
  }
}
