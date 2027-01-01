import type { NextResponse } from "next/server";
import { LOCALE_COOKIE, cookieDomainForHost, type Locale } from "@/lib/i18n/config";
import { hostnameFromHeaders } from "@/lib/mken/tenant-host";

const LOCALE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

function isSecureRequest(request: { url?: string; headers: { get(name: string): string | null } }): boolean {
  if (process.env.NODE_ENV === "production") return true;
  const proto = (request.headers.get("x-forwarded-proto") || "").split(",")[0]?.trim().toLowerCase();
  if (proto === "https") return true;
  if (request.url) {
    try {
      return new URL(request.url).protocol === "https:";
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Persists the explicit `mkn_lang` cookie consistently across mken.live and
 * *.mken.live subdomains. When writing a domain-scoped `.mken.live` cookie,
 * also expires any legacy host-only `mkn_lang` cookie so a stale host-only
 * cookie cannot shadow the user's chosen language on subsequent reloads.
 */
export function applyLocaleCookie(
  response: NextResponse,
  locale: Locale,
  request: { url?: string; headers: { get(name: string): string | null } }
): void {
  const host = hostnameFromHeaders(request.headers);
  const domain = cookieDomainForHost(host);
  const secure = isSecureRequest(request);
  const secureFlag = secure ? "; Secure" : "";

  if (domain) {
    if (response?.headers && typeof response.headers.append === "function") {
      // Clear any stale host-only cookie first so `.mken.live` is the single source of truth.
      response.headers.append(
        "Set-Cookie",
        `${LOCALE_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secureFlag}`
      );
      response.headers.append(
        "Set-Cookie",
        `${LOCALE_COOKIE}=${locale}; Path=/; Max-Age=${LOCALE_COOKIE_MAX_AGE}; SameSite=Lax; Domain=${domain}${secureFlag}`
      );
      return;
    }
  }

  if (response?.cookies && typeof response.cookies.set === "function") {
    response.cookies.set(LOCALE_COOKIE, locale, {
      path: "/",
      maxAge: LOCALE_COOKIE_MAX_AGE,
      sameSite: "lax",
      secure,
      ...(domain ? { domain } : {}),
    });
  }
}
