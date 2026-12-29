import { NextResponse } from "next/server";
import { completeGcalOAuth, parseGcalCallbackState } from "@/lib/calendar/google-calendar";
import { gbpReturnHost } from "@/lib/mken/google-oauth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function calendarRedirect(
  request: Request,
  slug: string,
  status: "success" | "error",
  message = "",
  returnHost = ""
): NextResponse {
  const hostHeader = request.headers.get("x-forwarded-host") || request.headers.get("host") || "";
  const proto =
    request.headers.get("x-forwarded-proto") || (hostHeader.includes("localhost") ? "http" : "https");
  const host = gbpReturnHost(returnHost || hostHeader, slug);
  const origin = `${proto}://${host}`;
  const url = new URL("/admin/calendar", origin);
  if (slug) url.searchParams.set("client", slug);
  url.searchParams.set("gcal_connect", status);
  if (message) url.searchParams.set("error_desc", message.slice(0, 180));
  return NextResponse.redirect(url);
}

/**
 * GET /api/google-calendar/callback
 * Validates signed HMAC state, exchanges code for read-only Google Calendar tokens,
 * stores encrypted tokens, fetches calendarList, auto-selects primary calendar,
 * registers push watch channel when public HTTPS origin exists, runs initial sync,
 * and redirects back to /admin/calendar.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const parsed = parseGcalCallbackState(params.get("state") || "");
  const slug = parsed.tenantSlug || "";
  const oauthError = params.get("error");
  const code = params.get("code") || "";

  if (oauthError) {
    return calendarRedirect(request, slug, "error", oauthError, parsed.returnHost);
  }
  if (parsed.error || !slug) {
    return calendarRedirect(
      request,
      slug,
      "error",
      parsed.error || "حالة الربط ناقصة",
      parsed.returnHost
    );
  }
  if (!code) {
    return calendarRedirect(request, slug, "error", "رمز الربط ناقص", parsed.returnHost);
  }

  const result = await completeGcalOAuth({
    tenantSlug: slug,
    staffId: parsed.staffId ?? null,
    code,
  });
  if (!result.ok) {
    return calendarRedirect(
      request,
      slug,
      "error",
      result.error || "تعذّر إكمال ربط Google Calendar",
      parsed.returnHost
    );
  }
  return calendarRedirect(request, slug, "success", "", parsed.returnHost);
}
