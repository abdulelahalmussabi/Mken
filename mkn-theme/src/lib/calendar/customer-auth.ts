import { createClientServer } from "@/lib/supabase/server";
import { resolveBoundTenant } from "@/lib/mken/bound-host";
import { canonicalTenantSlug } from "@/lib/mken/tenant-slug";
import { fetchTenantRow, isPlatformSlug } from "@/lib/mken/tenant";
import { normalizeCustomerEmail } from "./engine";
import { logCalendarSecurityWarning } from "./service";

export interface AuthenticatedCustomerScope {
  ok: true;
  tenantId: string;
  email: string;
  userId: string;
}

export interface CustomerAuthFailure {
  ok: false;
  status: number;
  message: string;
}

/**
 * Resolves BOTH the tenant (server-side from bound host or route param — never from body)
 * AND the authenticated customer's email (from Makkan's existing Supabase Auth SSR session:
 * magic link / email OTP). Fails closed on any mismatch or missing session.
 * Logs security warnings WITHOUT emails, phone numbers, or message content.
 */
export async function resolveAuthenticatedCustomer(
  request: Request,
  routeTenantSlug: string
): Promise<AuthenticatedCustomerScope | CustomerAuthFailure> {
  const cleanRouteSlug = canonicalTenantSlug(String(routeTenantSlug || "").trim());
  const bound = await resolveBoundTenant(request);
  const boundSlug = bound ? canonicalTenantSlug(bound) : "";

  if (boundSlug && cleanRouteSlug && boundSlug !== cleanRouteSlug) {
    logCalendarSecurityWarning("bound_host_tenant_mismatch", {
      route: new URL(request.url).pathname,
      tenantId: boundSlug,
      code: "cross_tenant_host",
    });
    return { ok: false, status: 403, message: "غير مصرح بالوصول لهذه المنشأة" };
  }

  const tenantId = boundSlug || cleanRouteSlug;
  if (!tenantId || isPlatformSlug(tenantId)) {
    return { ok: false, status: 404, message: "المنشأة غير موجودة" };
  }

  const tenant = await fetchTenantRow(tenantId);
  if (!tenant) {
    return { ok: false, status: 404, message: "المنشأة غير موجودة" };
  }

  try {
    const supabase = await createClientServer();
    const { data, error } = await supabase.auth.getUser();
    if (error || !data?.user?.email) {
      return {
        ok: false,
        status: 401,
        message: "يرجى تسجيل الدخول ببريدك الإلكتروني لعرض مواعيدك",
      };
    }

    const email = normalizeCustomerEmail(data.user.email);
    if (!email) {
      logCalendarSecurityWarning("invalid_session_email", {
        route: new URL(request.url).pathname,
        tenantId,
        code: "invalid_email",
      });
      return { ok: false, status: 401, message: "جلسة غير صالحة" };
    }

    return {
      ok: true,
      tenantId,
      email,
      userId: data.user.id,
    };
  } catch {
    return { ok: false, status: 500, message: "خدمة المصادقة غير مهيأة" };
  }
}
