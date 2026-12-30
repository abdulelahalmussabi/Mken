import { NextResponse } from "next/server";
import { readAdminSession } from "@/lib/auth/session";
import { resolveBoundTenant } from "@/lib/mken/bound-host";
import { isReservedSlug } from "@/lib/mken/reserved-slugs";
import {
  canonicalTenantSlug,
  getServiceRoleDb,
  isPlatformSlug,
  type MkenConfig,
} from "@/lib/mken/tenant";
import {
  authorizeSuperAdminInvite,
  buildPasswordSetupUrl,
  buildWhatsAppInviteUrl,
  casUpdateTenantConfig,
  checkInviteEmailCollision,
  fetchInviteTenantRow,
  generatePasswordSetupInvite,
  noStoreHeaders,
  normalizeInviteEmail,
  summarizeInviteStatus,
  validateInviteEmail,
  type InviteStatusSummary,
} from "@/lib/auth/password-setup-invite";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function jsonNoStore(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: noStoreHeaders() });
}

function validateTargetSlug(rawSlug: string | undefined): string | null {
  const slug = canonicalTenantSlug(rawSlug);
  if (!slug || isPlatformSlug(slug) || slug.startsWith("_") || isReservedSlug(slug)) {
    return null;
  }
  return slug;
}

async function authorizeInviteRequest(request: Request) {
  try {
    return authorizeSuperAdminInvite(
      await readAdminSession(),
      await resolveBoundTenant(request)
    );
  } catch {
    return { ok: false as const, status: 403 as const, message: "غير مصرح" };
  }
}

function safeServiceRoleDb() {
  try {
    return getServiceRoleDb();
  } catch {
    return null;
  }
}

export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const auth = await authorizeInviteRequest(request);
    if (!auth.ok) {
      return jsonNoStore({ success: false, message: auth.message }, auth.status);
    }

    const { slug: rawSlug } = await context.params;
    const slug = validateTargetSlug(rawSlug);
    if (!slug) {
      return jsonNoStore({ success: false, message: "معرّف المنشأة غير صالح" }, 400);
    }

    const db = safeServiceRoleDb();
    if (!db) {
      return jsonNoStore({ success: false, message: "قاعدة البيانات غير مهيأة على الخادم" }, 503);
    }

    const fetched = await fetchInviteTenantRow(db, slug);
    if (fetched.error) {
      return jsonNoStore({ success: false, message: "تعذّر تحميل حالة الدعوة" }, 500);
    }
    if (!fetched.row) {
      return jsonNoStore({ success: false, message: "المنشأة غير موجودة" }, 404);
    }

    const row = fetched.row;
    const cfg = row.config_data || {};
    const hasPassword = Boolean(cfg.adminPasswordHash);
    const passwordSetAt = typeof cfg.passwordSetAt === "string" ? cfg.passwordSetAt : null;

    return jsonNoStore({
      success: true,
      slug,
      businessName: row.business_name || cfg.brand?.name || slug,
      adminEmail: normalizeInviteEmail(cfg.adminEmail),
      rowEmail: normalizeInviteEmail(row.email),
      phone: (cfg.social?.whatsapp?.value || cfg.phone || row.phone || "").trim(),
      hasPassword,
      passwordSetAt,
      invite: summarizeInviteStatus(cfg.passwordSetupInvite, passwordSetAt, hasPassword),
    });
  } catch {
    return jsonNoStore({ success: false, message: "تعذّر تحميل حالة الدعوة" }, 500);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const auth = await authorizeInviteRequest(request);
    if (!auth.ok) {
      return jsonNoStore({ success: false, message: auth.message }, auth.status);
    }

    const { slug: rawSlug } = await context.params;
    const slug = validateTargetSlug(rawSlug);
    if (!slug) {
      return jsonNoStore({ success: false, message: "معرّف المنشأة غير صالح" }, 400);
    }

    const db = safeServiceRoleDb();
    if (!db) {
      return jsonNoStore({ success: false, message: "قاعدة البيانات غير مهيأة على الخادم" }, 503);
    }

    let body: { adminEmail?: unknown } = {};
    const rawBody = await request.text();
    if (rawBody.trim()) {
      try {
        const parsed = JSON.parse(rawBody);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return jsonNoStore({ success: false, message: "طلب غير صالح" }, 400);
        }
        body = parsed as { adminEmail?: unknown };
      } catch {
        return jsonNoStore({ success: false, message: "طلب غير صالح" }, 400);
      }
    }

    const initial = await fetchInviteTenantRow(db, slug);
    if (initial.error) {
      return jsonNoStore({ success: false, message: "تعذّر تحميل بيانات المنشأة" }, 500);
    }
    if (!initial.row) {
      return jsonNoStore({ success: false, message: "المنشأة غير موجودة" }, 404);
    }

    const candidateEmail =
      body.adminEmail !== undefined
        ? body.adminEmail
        : initial.row.config_data?.adminEmail || initial.row.email || "";

    const emailCheck = validateInviteEmail(candidateEmail);
    if (!emailCheck.ok) {
      return jsonNoStore({ success: false, message: emailCheck.message }, 400);
    }

    const collision = await checkInviteEmailCollision(db, emailCheck.email, slug);
    if (!collision.ok) {
      const status = collision.reason === "db_error" ? 500 : 409;
      return jsonNoStore({ success: false, message: collision.message }, status);
    }

    const { rawToken, invite } = await generatePasswordSetupInvite(
      emailCheck.email,
      auth.session.email
    );

    const cas = await casUpdateTenantConfig<
      {
        businessName: string;
        phone: string;
        inviteSummary: InviteStatusSummary;
        hasPassword: boolean;
        passwordSetAt: string | null;
      },
      { status: number; message: string }
    >(db, slug, async (row) => {
      const currentConfig = row.config_data || {};
      const nowIso = new Date().toISOString();
      const nextConfig: MkenConfig = {
        ...currentConfig,
        adminEmail: emailCheck.email,
        passwordSetupInvite: invite,
        updatedAt: nowIso,
      };
      const hasPassword = Boolean(currentConfig.adminPasswordHash);
      const passwordSetAt =
        typeof currentConfig.passwordSetAt === "string" ? currentConfig.passwordSetAt : null;

      return {
        kind: "update",
        nextConfig,
        result: {
          businessName: row.business_name || currentConfig.brand?.name || slug,
          phone: (currentConfig.social?.whatsapp?.value || currentConfig.phone || row.phone || "").trim(),
          hasPassword,
          passwordSetAt,
          inviteSummary: summarizeInviteStatus(invite, passwordSetAt, hasPassword),
        },
      };
    });

    if (!cas.ok) {
      if (cas.kind === "not_found") {
        return jsonNoStore({ success: false, message: "المنشأة غير موجودة" }, 404);
      }
      if (cas.kind === "abort") {
        return jsonNoStore({ success: false, message: cas.abort.message }, cas.abort.status);
      }
      if (cas.kind === "conflict") {
        return jsonNoStore(
          { success: false, message: "تعذّر حفظ الدعوة بسبب تحديث متزامن، حاول مرة أخرى" },
          409
        );
      }
      return jsonNoStore({ success: false, message: "تعذّر حفظ رابط الدعوة" }, 500);
    }

    const setupUrl = buildPasswordSetupUrl(slug, rawToken);
    const whatsappShareUrl = buildWhatsAppInviteUrl(
      cas.result.phone,
      cas.result.businessName,
      setupUrl,
      emailCheck.email
    );
    const whatsappAnyContactUrl = buildWhatsAppInviteUrl(
      "",
      cas.result.businessName,
      setupUrl,
      emailCheck.email
    );

    return jsonNoStore({
      success: true,
      slug,
      businessName: cas.result.businessName,
      adminEmail: emailCheck.email,
      setupUrl,
      createdAt: invite.createdAt,
      expiresAt: invite.expiresAt,
      whatsappShareUrl,
      whatsappAnyContactUrl,
      hasPassword: cas.result.hasPassword,
      passwordSetAt: cas.result.passwordSetAt,
      invite: cas.result.inviteSummary,
      message: "تم إنشاء رابط تعيين كلمة المرور بنجاح (صالح لمدة 72 ساعة ويُستخدم لمرة واحدة)",
    });
  } catch {
    return jsonNoStore({ success: false, message: "تعذّر حفظ رابط الدعوة" }, 500);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const auth = await authorizeInviteRequest(request);
    if (!auth.ok) {
      return jsonNoStore({ success: false, message: auth.message }, auth.status);
    }

    const { slug: rawSlug } = await context.params;
    const slug = validateTargetSlug(rawSlug);
    if (!slug) {
      return jsonNoStore({ success: false, message: "معرّف المنشأة غير صالح" }, 400);
    }

    const db = safeServiceRoleDb();
    if (!db) {
      return jsonNoStore({ success: false, message: "قاعدة البيانات غير مهيأة على الخادم" }, 503);
    }

    const cas = await casUpdateTenantConfig<
      {
        adminEmail: string;
        hasPassword: boolean;
        passwordSetAt: string | null;
        inviteSummary: InviteStatusSummary;
      },
      { status: number; message: string }
    >(db, slug, async (row) => {
      const currentConfig = row.config_data || {};
      const { passwordSetupInvite: _removed, ...restConfig } = currentConfig;
      const nextConfig: MkenConfig = {
        ...restConfig,
        updatedAt: new Date().toISOString(),
      };
      const hasPassword = Boolean(currentConfig.adminPasswordHash);
      const passwordSetAt =
        typeof currentConfig.passwordSetAt === "string" ? currentConfig.passwordSetAt : null;

      return {
        kind: "update",
        nextConfig,
        result: {
          adminEmail: normalizeInviteEmail(currentConfig.adminEmail),
          hasPassword,
          passwordSetAt,
          inviteSummary: summarizeInviteStatus(undefined, passwordSetAt, hasPassword),
        },
      };
    });

    if (!cas.ok) {
      if (cas.kind === "not_found") {
        return jsonNoStore({ success: false, message: "المنشأة غير موجودة" }, 404);
      }
      if (cas.kind === "conflict") {
        return jsonNoStore(
          { success: false, message: "تعذّر إلغاء الدعوة بسبب تحديث متزامن، حاول مرة أخرى" },
          409
        );
      }
      return jsonNoStore({ success: false, message: "تعذّر إلغاء رابط الدعوة" }, 500);
    }

    return jsonNoStore({
      success: true,
      slug,
      adminEmail: cas.result.adminEmail,
      hasPassword: cas.result.hasPassword,
      passwordSetAt: cas.result.passwordSetAt,
      invite: cas.result.inviteSummary,
      message: "تم إلغاء رابط تعيين كلمة المرور بنجاح",
    });
  } catch {
    return jsonNoStore({ success: false, message: "تعذّر إلغاء رابط الدعوة" }, 500);
  }
}
