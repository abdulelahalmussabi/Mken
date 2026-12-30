import { NextResponse } from "next/server";
import {
  applySessionCookie,
  createSessionToken,
  sha256Hex,
  type AdminSession,
} from "@/lib/auth/session";
import {
  CROSS_TENANT_HOST,
  pinAdminSessionToBoundHost,
  resolveBoundTenant,
} from "@/lib/mken/bound-host";
import { isReservedSlug } from "@/lib/mken/reserved-slugs";
import { clientAdminHome } from "@/lib/mken/saas";
import { featuresForSession } from "@/lib/mken/saas-guard";
import {
  canonicalTenantSlug,
  getServiceRoleDb,
  isPlatformSlug,
  type MkenConfig,
} from "@/lib/mken/tenant";
import {
  BLOCKED_TENANT_MESSAGE,
  EXPIRED_INVITE_MESSAGE,
  INVALID_INVITE_MESSAGE,
  RATE_LIMITED_MESSAGE,
  casUpdateTenantConfig,
  checkInviteEmailCollision,
  clientIpFromRequest,
  fetchInviteTenantRow,
  noStoreHeaders,
  setupPasswordRateLimiter,
  tenantAllowsPasswordSetup,
  validateNewClientPasswordWithConfirm,
  verifyPasswordSetupInvite,
} from "@/lib/auth/password-setup-invite";

export const dynamic = "force-dynamic";
export const revalidate = 0;

function jsonNoStore(body: unknown, status = 200, extraHeaders?: Record<string, string>) {
  return NextResponse.json(body, {
    status,
    headers: noStoreHeaders(extraHeaders),
  });
}

function validateSlugParam(rawSlug: unknown): string | null {
  if (typeof rawSlug !== "string") return null;
  const slug = canonicalTenantSlug(rawSlug);
  if (!slug || isPlatformSlug(slug) || slug.startsWith("_") || isReservedSlug(slug)) {
    return null;
  }
  return slug;
}

export async function GET(request: Request) {
  try {
    const ip = clientIpFromRequest(request);
    const url = new URL(request.url);
    const slug = validateSlugParam(url.searchParams.get("slug"));
    const headerToken = request.headers.get("x-setup-token");
    const token = (headerToken ?? url.searchParams.get("token") ?? "").trim();

    const limit = await setupPasswordRateLimiter.check(ip, token);
    if (limit.limited) {
      return jsonNoStore(
        { valid: false, message: RATE_LIMITED_MESSAGE },
        429,
        { "Retry-After": String(limit.retryAfterSec) }
      );
    }

    if (!slug || !token) {
      return jsonNoStore({ valid: false, message: INVALID_INVITE_MESSAGE }, 400);
    }

    let bound: string | null = null;
    try {
      bound = await resolveBoundTenant(request);
    } catch {
      return jsonNoStore({ valid: false, message: INVALID_INVITE_MESSAGE }, 400);
    }
    if (bound && canonicalTenantSlug(bound) !== slug) {
      return jsonNoStore({ valid: false, message: CROSS_TENANT_HOST }, 403);
    }

    let db: ReturnType<typeof getServiceRoleDb> = null;
    try {
      db = getServiceRoleDb();
    } catch {
      return jsonNoStore({ valid: false, message: INVALID_INVITE_MESSAGE }, 400);
    }
    if (!db) {
      return jsonNoStore({ valid: false, message: INVALID_INVITE_MESSAGE }, 400);
    }

    const fetched = await fetchInviteTenantRow(db, slug);
    if (fetched.error || !fetched.row) {
      // Generic 400 (identical to wrong/used token) so callers cannot enumerate valid slugs
      // or receive 500 when tenant data cannot be reached.
      return jsonNoStore({ valid: false, message: INVALID_INVITE_MESSAGE }, 400);
    }

    const row = fetched.row;
    const invite = row.config_data?.passwordSetupInvite;
    const check = await verifyPasswordSetupInvite(invite, token);
    if (!check.ok) {
      return jsonNoStore(
        {
          valid: false,
          message: check.reason === "expired" ? EXPIRED_INVITE_MESSAGE : INVALID_INVITE_MESSAGE,
        },
        check.reason === "expired" ? 410 : 400
      );
    }

    if (!tenantAllowsPasswordSetup(row)) {
      return jsonNoStore({ valid: false, message: BLOCKED_TENANT_MESSAGE }, 403);
    }

    return jsonNoStore({
      valid: true,
      slug,
      businessName: row.business_name || row.config_data?.brand?.name || slug,
      adminEmail: check.email,
      expiresAt: invite?.expiresAt,
    });
  } catch {
    return jsonNoStore({ valid: false, message: INVALID_INVITE_MESSAGE }, 400);
  }
}

export async function POST(request: Request) {
  try {
    const ip = clientIpFromRequest(request);

    let body: {
      slug?: unknown;
      token?: unknown;
      password?: unknown;
      confirmPassword?: unknown;
    };
    try {
      const parsed = await request.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        const rl = await setupPasswordRateLimiter.check(ip, null);
        if (rl.limited) {
          return jsonNoStore(
            { success: false, message: RATE_LIMITED_MESSAGE },
            429,
            { "Retry-After": String(rl.retryAfterSec) }
          );
        }
        return jsonNoStore({ success: false, message: "طلب غير صالح" }, 400);
      }
      body = parsed as typeof body;
    } catch {
      const rl = await setupPasswordRateLimiter.check(ip, null);
      if (rl.limited) {
        return jsonNoStore(
          { success: false, message: RATE_LIMITED_MESSAGE },
          429,
          { "Retry-After": String(rl.retryAfterSec) }
        );
      }
      return jsonNoStore({ success: false, message: "طلب غير صالح" }, 400);
    }

    const slug = validateSlugParam(body.slug);
    const token = typeof body.token === "string" ? body.token.trim() : "";

    const limit = await setupPasswordRateLimiter.check(ip, token);
    if (limit.limited) {
      return jsonNoStore(
        { success: false, message: RATE_LIMITED_MESSAGE },
        429,
        { "Retry-After": String(limit.retryAfterSec) }
      );
    }

    if (!slug || !token) {
      return jsonNoStore({ success: false, message: INVALID_INVITE_MESSAGE }, 400);
    }

    const pwCheck = validateNewClientPasswordWithConfirm(body.password, body.confirmPassword);
    if (!pwCheck.ok) {
      return jsonNoStore({ success: false, message: pwCheck.message }, 400);
    }

    let bound: string | null = null;
    try {
      bound = await resolveBoundTenant(request);
    } catch {
      return jsonNoStore({ success: false, message: INVALID_INVITE_MESSAGE }, 400);
    }
    if (bound && canonicalTenantSlug(bound) !== slug) {
      return jsonNoStore({ success: false, message: CROSS_TENANT_HOST }, 403);
    }

    let db: ReturnType<typeof getServiceRoleDb> = null;
    try {
      db = getServiceRoleDb();
    } catch {
      return jsonNoStore({ success: false, message: INVALID_INVITE_MESSAGE }, 400);
    }
    if (!db) {
      return jsonNoStore({ success: false, message: INVALID_INVITE_MESSAGE }, 400);
    }

    const adminPasswordHash = await sha256Hex(pwCheck.cleanPassword);

    const cas = await casUpdateTenantConfig<
      { businessName: string; adminEmail: string },
      { status: number; message: string }
    >(db, slug, async (row) => {
      const currentConfig = row.config_data || {};
      const invite = currentConfig.passwordSetupInvite;
      const check = await verifyPasswordSetupInvite(invite, token);
      if (!check.ok) {
        return {
          kind: "abort",
          abort: {
            status: check.reason === "expired" ? 410 : 400,
            message:
              check.reason === "expired" ? EXPIRED_INVITE_MESSAGE : INVALID_INVITE_MESSAGE,
          },
        };
      }

      if (!tenantAllowsPasswordSetup(row)) {
        return {
          kind: "abort",
          abort: { status: 403, message: BLOCKED_TENANT_MESSAGE },
        };
      }

      const collision = await checkInviteEmailCollision(db, check.email, slug);
      if (!collision.ok) {
        return {
          kind: "abort",
          abort: {
            status: collision.reason === "db_error" ? 503 : 409,
            message: collision.message || INVALID_INVITE_MESSAGE,
          },
        };
      }

      const nowIso = new Date().toISOString();
      const { passwordSetupInvite: _consumed, ...restConfig } = currentConfig;
      const nextConfig: MkenConfig = {
        ...restConfig,
        adminEmail: check.email,
        adminPasswordHash,
        passwordSetAt: nowIso,
        updatedAt: nowIso,
      };

      return {
        kind: "update",
        nextConfig,
        guardTokenHash: invite!.tokenHash,
        result: {
          businessName: row.business_name || currentConfig.brand?.name || slug,
          adminEmail: check.email,
        },
      };
    });

    if (!cas.ok) {
      if (cas.kind === "not_found" || (cas.kind === "db_error" && cas.phase === "read")) {
        return jsonNoStore({ success: false, message: INVALID_INVITE_MESSAGE }, 400);
      }
      if (cas.kind === "abort") {
        return jsonNoStore({ success: false, message: cas.abort.message }, cas.abort.status);
      }
      if (cas.kind === "conflict") {
        return jsonNoStore(
          { success: false, message: "تعذّر حفظ كلمة المرور بسبب تحديث متزامن، حاول مرة أخرى." },
          409
        );
      }
      return jsonNoStore(
        { success: false, message: "تعذّر حفظ كلمة المرور، يرجى المحاولة لاحقاً." },
        503
      );
    }

    const session: AdminSession = {
      email: cas.result.adminEmail,
      role: "client",
      clientSlug: slug,
    };
    const pinned = pinAdminSessionToBoundHost(session, bound);
    let sessionToken: string | null = null;
    try {
      sessionToken = pinned ? await createSessionToken(pinned) : null;
    } catch {
      sessionToken = null;
    }
    let features = null;
    if (pinned && sessionToken) {
      try {
        features = await featuresForSession(pinned);
      } catch {
        features = null;
      }
    }
    const redirect = sessionToken
      ? features
        ? clientAdminHome(features)
        : "/admin/client"
      : "/admin/login";

    const response = jsonNoStore({
      success: true,
      slug,
      businessName: cas.result.businessName,
      adminEmail: cas.result.adminEmail,
      loggedIn: Boolean(sessionToken),
      redirect,
      message: "تم تعيين كلمة المرور وتفعيل حسابك بنجاح!",
    });

    if (sessionToken) {
      await applySessionCookie(response, sessionToken);
    }

    return response;
  } catch {
    return jsonNoStore({ success: false, message: INVALID_INVITE_MESSAGE }, 400);
  }
}
