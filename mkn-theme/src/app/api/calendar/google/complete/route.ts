import { NextResponse } from "next/server";
import { gatedTenantScope } from "@/lib/mken/saas-guard";
import { canonicalTenantSlug } from "@/lib/mken/tenant-slug";
import { hostnameFromHostHeader } from "@/lib/mken/tenant-host";
import {
  completeGcalOAuth,
  consumeGcalOAuthState,
  parseGcalCallbackState,
  resolveGcalReturnHost,
} from "@/lib/calendar/google-calendar";
import {
  GCAL_OAUTH_NONCE_COOKIE,
  GCAL_OAUTH_NONCE_COOKIE_PATH,
  deriveGcalInitiatorIdentity,
  gcalNonceCookieSecure,
  gcalReturnOrigin,
  isLocalhostReturnHost,
} from "@/lib/calendar/google-calendar-sync";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function readCookieFromRequest(request: Request, name: string): string {
  const maybeNext = request as Request & {
    cookies?: { get?: (cookieName: string) => { value?: string } | undefined };
  };
  if (maybeNext.cookies && typeof maybeNext.cookies.get === "function") {
    const val = maybeNext.cookies.get(name)?.value;
    if (val !== undefined) return val;
  }
  const raw = request.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    if (key !== name) continue;
    const val = part.slice(idx + 1).trim();
    try {
      return decodeURIComponent(val);
    } catch {
      return val;
    }
  }
  return "";
}

function requestHostOf(request: Request): string {
  return (
    request.headers.get("x-forwarded-host") ||
    request.headers.get("host") ||
    new URL(request.url).host ||
    ""
  );
}

function fallbackSafeHost(request: Request): string {
  return isLocalhostReturnHost(hostnameFromHostHeader(requestHostOf(request)))
    ? "localhost"
    : "www.mken.live";
}

function completeRedirect(
  request: Request,
  validatedHost: string,
  slug: string,
  status: "success" | "error",
  message = ""
): NextResponse {
  const url = new URL("/admin/calendar", gcalReturnOrigin(validatedHost));
  if (slug) url.searchParams.set("client", slug);
  url.searchParams.set("gcal_connect", status);
  if (message) url.searchParams.set("error_desc", message.slice(0, 180));
  const response = NextResponse.redirect(url, 302);
  response.headers.set("Cache-Control", "no-store");
  response.cookies.set(GCAL_OAUTH_NONCE_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: gcalNonceCookieSecure(request, validatedHost),
    path: GCAL_OAUTH_NONCE_COOKIE_PATH,
    maxAge: 0,
  });
  return response;
}

/**
 * GET /api/calendar/google/complete
 * Runs on the originating host (www.mken.live, <slug>.mken.live, or tenant
 * custom domain) so the browser presents both the authenticated admin session
 * cookie and the HttpOnly `mken_gcal_oauth_nonce` cookie.
 *
 * Atomically consumes the pending flow row in `cal_google_oauth_states` before
 * exchanging the Google authorization code. Always returns `Cache-Control: no-store`
 * and clears `mken_gcal_oauth_nonce`.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const rawState = params.get("state") || "";
  const oauthError = params.get("error") || "";
  const code = params.get("code") || "";

  const reqHost = requestHostOf(request);
  const parsed = await parseGcalCallbackState(rawState);
  const stateSlug = parsed.tenantSlug ? canonicalTenantSlug(parsed.tenantSlug) : "";
  const safeHost =
    stateSlug && parsed.returnHost
      ? await resolveGcalReturnHost(parsed.returnHost, stateSlug)
      : fallbackSafeHost(request);

  if (oauthError) {
    return completeRedirect(request, safeHost, stateSlug, "error", oauthError);
  }
  if (parsed.error || !parsed.flowId || !stateSlug || !parsed.returnHost) {
    return completeRedirect(
      request,
      safeHost,
      stateSlug,
      "error",
      parsed.error || "حالة الربط غير صالحة"
    );
  }
  if (!code) {
    return completeRedirect(request, safeHost, stateSlug, "error", "رمز الربط ناقص");
  }

  // Ensure super-admin sessions on platform hosts resolve the tenant from signed state;
  // client sessions remain strictly pinned to session.clientSlug inside resolveTenantScope.
  const scopedUrl = new URL(request.url);
  if (!scopedUrl.searchParams.get("client")) {
    scopedUrl.searchParams.set("client", stateSlug);
  }
  const scopedRequest = new Request(scopedUrl.toString(), {
    method: request.method,
    headers: request.headers,
  });

  const scope = await gatedTenantScope(scopedRequest, "booking");
  if (!scope.slug || !scope.session) {
    return completeRedirect(
      request,
      safeHost,
      stateSlug,
      "error",
      scope.message || "الجلسة منتهية، يرجى تسجيل الدخول"
    );
  }

  const scopeSlug = canonicalTenantSlug(scope.slug);
  const validatedRequestHost = await resolveGcalReturnHost(reqHost, scopeSlug);
  const validatedStateHost = await resolveGcalReturnHost(parsed.returnHost, stateSlug);

  if (scopeSlug !== stateSlug) {
    return completeRedirect(
      request,
      validatedRequestHost,
      scopeSlug,
      "error",
      "حالة الربط لا تطابق المنشأة الحالية"
    );
  }
  if (validatedRequestHost !== validatedStateHost) {
    return completeRedirect(
      request,
      validatedRequestHost,
      stateSlug,
      "error",
      "نطاق إكمال الربط لا يطابق نطاق البدء"
    );
  }

  const initiatorIdentity = deriveGcalInitiatorIdentity(scope.session);
  if (!initiatorIdentity) {
    return completeRedirect(request, validatedStateHost, stateSlug, "error", "الجلسة غير صالحة");
  }

  const cookieNonce = readCookieFromRequest(request, GCAL_OAUTH_NONCE_COOKIE);
  if (!cookieNonce) {
    return completeRedirect(
      request,
      validatedStateHost,
      stateSlug,
      "error",
      "جلسة المتصفح غير مطابقة لطلب الربط. أعد المحاولة."
    );
  }

  const consumed = await consumeGcalOAuthState({
    flowId: parsed.flowId,
    tenantSlug: stateSlug,
    initiatorIdentity,
    cookieNonce,
    returnHost: validatedStateHost,
  });
  if (!consumed.ok) {
    return completeRedirect(request, validatedStateHost, stateSlug, "error", consumed.error);
  }

  const result = await completeGcalOAuth({
    tenantSlug: stateSlug,
    staffId: consumed.staffId,
    code,
  });
  if (!result.ok) {
    return completeRedirect(
      request,
      validatedStateHost,
      stateSlug,
      "error",
      result.error || "تعذّر إكمال ربط Google Calendar"
    );
  }

  return completeRedirect(request, validatedStateHost, stateSlug, "success", "");
}
