import { NextResponse } from "next/server";
import { parseGcalCallbackState, resolveGcalReturnHost } from "@/lib/calendar/google-calendar";
import {
  GCAL_OAUTH_COMPLETE_PATH,
  gcalReturnOrigin,
  isLocalhostReturnHost,
} from "@/lib/calendar/google-calendar-sync";
import { hostnameFromHostHeader } from "@/lib/mken/tenant-host";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

function fallbackSafeHost(request: Request): string {
  const hostHeader =
    request.headers.get("x-forwarded-host") ||
    request.headers.get("host") ||
    new URL(request.url).host ||
    "";
  return isLocalhostReturnHost(hostnameFromHostHeader(hostHeader)) ? "localhost" : "www.mken.live";
}

function calendarErrorRedirect(validatedHost: string, slug: string, message: string): NextResponse {
  const url = new URL("/admin/calendar", gcalReturnOrigin(validatedHost));
  if (slug) url.searchParams.set("client", slug);
  url.searchParams.set("gcal_connect", "error");
  if (message) url.searchParams.set("error_desc", message.slice(0, 180));
  const response = NextResponse.redirect(url, 302);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

/**
 * GET /api/google-calendar/callback
 * Registered Google OAuth redirect URI (https://www.mken.live/api/google-calendar/callback).
 *
 * Security boundary: this route NEVER exchanges the authorization code and NEVER
 * attaches tokens or mutates connections. It validates the HMAC-signed state and
 * returnHost, then forwards `code` and `state` via 302 (no-store) to
 * `/api/calendar/google/complete` on the validated originating host where the
 * browser's authenticated session and HttpOnly nonce cookie are verified.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const rawState = params.get("state") || "";
  const oauthError = params.get("error") || "";
  const code = params.get("code") || "";

  const parsed = await parseGcalCallbackState(rawState);
  const slug = parsed.tenantSlug || "";
  const validatedHost =
    slug && parsed.returnHost
      ? await resolveGcalReturnHost(parsed.returnHost, slug)
      : fallbackSafeHost(request);

  if (oauthError) {
    return calendarErrorRedirect(validatedHost, slug, oauthError);
  }
  if (parsed.error || !slug || !parsed.flowId) {
    return calendarErrorRedirect(
      validatedHost,
      slug,
      parsed.error || "حالة الربط ناقصة"
    );
  }
  if (!code) {
    return calendarErrorRedirect(validatedHost, slug, "رمز الربط ناقص");
  }

  const completeUrl = new URL(GCAL_OAUTH_COMPLETE_PATH, gcalReturnOrigin(validatedHost));
  completeUrl.searchParams.set("code", code);
  completeUrl.searchParams.set("state", rawState);

  const response = NextResponse.redirect(completeUrl, 302);
  response.headers.set("Cache-Control", "no-store");
  return response;
}
