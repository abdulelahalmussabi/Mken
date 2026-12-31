import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { resolveBoundTenantFromHostname } from "@/lib/mken/bound-host";
import { boundTenantFromHostname } from "@/lib/mken/tenant-host";
import { googleHtmlVerificationResponse } from "@/lib/mken/google-html-verification";
import { attachUnclaimedRobotsHeader } from "@/lib/mken/preview";
import { activeHostnameForSlug } from "@/lib/mken/custom-domain";
import {
  STOREFRONT_SLUG_HEADER,
  extractServiceRouteTarget,
  extractStorefrontThemeSlug,
  isKnownTenantHostPath,
  isStaticAssetPath,
  subdomainRedirectTarget,
} from "@/lib/mken/tenant-routing";
import { loadPublicStorefrontResult } from "@/lib/mken/catalog";
import { platformAliasRedirect } from "@/lib/mken/platform-aliases";
import { isReservedSlug, isValidTenantSlugPattern } from "@/lib/mken/reserved-slugs";
import { verifySessionToken } from "@/lib/auth/session";
import {
  OPERATOR_FORBIDDEN_MESSAGE,
  OPERATOR_HOME_PATH,
  operatorScopedPageAllowed,
  operatorScopedRequestAllowed,
} from "@/lib/auth/operator-scope";
import {
  DIR_HEADER,
  LOCALE_COOKIE,
  LOCALE_HEADER,
  PATHNAME_HEADER,
  cookieDomainForHost,
  localeDir,
  normalizeLocale,
  resolveLocale,
  t,
  type Locale,
} from "@/lib/i18n";

function serviceNotFoundResponse(locale: Locale = "ar"): NextResponse {
  const dir = localeDir(locale);
  const title = `${t(locale, "error.serviceNotFound")} | ${t(locale, "brand.name")}`;
  const heading = `404 — ${t(locale, "error.serviceNotFound")}`;
  const html = [
    "<!DOCTYPE html>",
    `<html lang="${locale}" dir="${dir}">`,
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="robots" content="noindex, nofollow">',
    `<title>${title}</title>`,
    "</head>",
    `<body><h1>${heading}</h1></body>`,
    "</html>",
  ].join("");
  return new NextResponse(html, {
    status: 404,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}

const ADMIN_COOKIE = "mkn_admin_session";
const SKIP_NESTED_WWW = new Set(["www", "admin", "mken", "license", "licenses", "api"]);
const PLATFORM_ADMIN_PATHS = new Set([
  "/admin",
  "/admin/",
  "/admin/requests",
  "/admin/requests/",
  "/admin/licenses",
  "/admin/delivery/ops",
  "/admin/delivery/ops/",
]);
const STOREFRONT_CACHE_TTL_MS = 60_000;
const STOREFRONT_NOT_FOUND_TTL_MS = 10_000;
const STOREFRONT_CACHE_MAX_ENTRIES = 200;

type StorefrontCacheEntry = {
  serviceIds: Set<string> | null;
  fetchedAt: number;
  expiresAt: number;
};

const storefrontServiceCache = new Map<string, StorefrontCacheEntry>();

function pruneStorefrontCache(now: number): void {
  for (const [key, entry] of storefrontServiceCache) {
    if (entry.expiresAt <= now) {
      storefrontServiceCache.delete(key);
    }
  }
  while (storefrontServiceCache.size >= STOREFRONT_CACHE_MAX_ENTRIES) {
    const oldestKey = storefrontServiceCache.keys().next().value;
    if (oldestKey === undefined) break;
    storefrontServiceCache.delete(oldestKey);
  }
}

async function checkStorefrontServiceExists(
  slug: string,
  serviceId: string
): Promise<"found" | "not_found" | "error"> {
  const key = slug.trim().toLowerCase();
  const now = Date.now();
  const cached = storefrontServiceCache.get(key);
  if (cached) {
    if (cached.expiresAt <= now) {
      storefrontServiceCache.delete(key);
    } else if (cached.serviceIds && cached.serviceIds.has(serviceId)) {
      return "found";
    } else if (now - cached.fetchedAt < STOREFRONT_NOT_FOUND_TTL_MS) {
      return "not_found";
    }
  }

  let result: Awaited<ReturnType<typeof loadPublicStorefrontResult>>;
  try {
    result = await loadPublicStorefrontResult(key);
  } catch {
    // Fail open on Supabase/network errors so the page can render instead of returning 404.
    return "error";
  }

  if (result.error) {
    // Fail open on Supabase/DB errors — never return 404 and never cache error results.
    return "error";
  }

  const serviceIds = result.storefront
    ? new Set(result.storefront.catalog.services.map((svc) => svc.id))
    : null;
  const ttlMs = serviceIds ? STOREFRONT_CACHE_TTL_MS : STOREFRONT_NOT_FOUND_TTL_MS;
  if (!storefrontServiceCache.has(key) && storefrontServiceCache.size >= STOREFRONT_CACHE_MAX_ENTRIES) {
    pruneStorefrontCache(now);
  }
  storefrontServiceCache.set(key, {
    serviceIds,
    fetchedAt: now,
    expiresAt: now + ttlMs,
  });

  return serviceIds && serviceIds.has(serviceId) ? "found" : "not_found";
}

/** www.{tenant}.mken.live is not on the wildcard cert — send browsers to {tenant}.mken.live. */
function nestedWwwTenant(hostname: string): string | null {
  const host = hostname.split(":")[0].toLowerCase();
  const match = host.match(/^www\.([a-z0-9-]+)\.mken\.live$/);
  if (!match) return null;
  const slug = match[1];
  if (SKIP_NESTED_WWW.has(slug)) return null;
  return slug;
}

/** A bound host (custom domain or tenant subdomain) must never render another tenant. */
function lockBoundTenant(url: URL, pathname: string, tenant: string): NextResponse | null {
  const subscriber = pathname.match(/^\/subscriber\/([^/]+)/i);
  if (subscriber && subscriber[1].toLowerCase() !== tenant) {
    url.pathname = `/subscriber/${tenant}${pathname.slice(subscriber[0].length)}`;
    url.search = "";
    return NextResponse.redirect(url);
  }
  const store = pathname.match(/^\/store\/([^/]+)/i);
  if (store && store[1].toLowerCase() !== tenant) {
    url.pathname = `/store/${tenant}`;
    url.search = "";
    return NextResponse.redirect(url);
  }
  if (pathname === "/book" || pathname === "/book.html") {
    const requested = (
      url.searchParams.get("tenant") ||
      url.searchParams.get("store") ||
      url.searchParams.get("client") ||
      ""
    ).toLowerCase();
    if (requested && requested !== tenant) {
      url.searchParams.set("tenant", tenant);
      url.searchParams.delete("store");
      url.searchParams.delete("client");
      return NextResponse.redirect(url);
    }
  }
  if (pathname.toLowerCase().endsWith(".html")) return null;
  for (const key of ["tenant", "store", "client"] as const) {
    const value = url.searchParams.get(key);
    if (value && value.toLowerCase() !== tenant) {
      url.searchParams.set(key, tenant);
      return NextResponse.redirect(url);
    }
  }
  return null;
}

/**
 * Next 16 request gate. HMAC cookies protect `/admin` and `/staff` only.
 * `/dashboard` and `/login` are a different identity (P-07) — do not require
 * `mkn_admin_session` there.
 */
export async function proxy(request: NextRequest) {
  const url = request.nextUrl.clone();
  const pathname = url.pathname;
  const queryLocale = normalizeLocale(url.searchParams.get("lang"));
  const cookieLocale = normalizeLocale(request.cookies.get(LOCALE_COOKIE)?.value);
  const resolvedLocale = resolveLocale({
    queryLocale,
    cookieLocale,
    acceptLanguage: request.headers.get("accept-language"),
    pathname,
  });
  const resolvedDir = localeDir(resolvedLocale);

  const requestHeaders = new Headers(request.headers instanceof Headers ? request.headers : undefined);
  requestHeaders.set(LOCALE_HEADER, resolvedLocale);
  requestHeaders.set(DIR_HEADER, resolvedDir);
  requestHeaders.set(PATHNAME_HEADER, pathname);
  requestHeaders.delete(STOREFRONT_SLUG_HEADER);
  if (queryLocale) {
    requestHeaders.set("x-mken-query-locale", queryLocale);
  } else {
    requestHeaders.delete("x-mken-query-locale");
  }

  let tenant: string | null = null;
  const applyStorefrontSlugHeader = (targetPath: string, targetParams: URLSearchParams) => {
    const slug = extractStorefrontThemeSlug(targetPath, targetParams, tenant);
    if (slug) {
      requestHeaders.set(STOREFRONT_SLUG_HEADER, slug);
    } else {
      requestHeaders.delete(STOREFRONT_SLUG_HEADER);
    }
  };

  const attachLocale = (res: NextResponse): NextResponse => {
    if (res?.headers && typeof res.headers.set === "function") {
      res.headers.set(LOCALE_HEADER, resolvedLocale);
    }
    if (queryLocale && res?.cookies && typeof res.cookies.set === "function") {
      res.cookies.set(LOCALE_COOKIE, queryLocale, {
        path: "/",
        maxAge: 60 * 60 * 24 * 365,
        sameSite: "lax",
        secure: url.protocol === "https:",
        domain: cookieDomainForHost(request.headers.get("host")),
      });
    }
    return res;
  };
  const nextWithLocale = () => {
    applyStorefrontSlugHeader(pathname, url.searchParams);
    return attachLocale(NextResponse.next({ request: { headers: requestHeaders } }));
  };
  const rewriteWithLocale = (target: URL) => {
    applyStorefrontSlugHeader(target.pathname, target.searchParams);
    return attachLocale(NextResponse.rewrite(target, { request: { headers: requestHeaders } }));
  };

  const googleFile = googleHtmlVerificationResponse(pathname);
  if (googleFile) return googleFile;
  if (
    isStaticAssetPath(pathname) ||
    pathname.startsWith("/_next/") ||
    /\.(?:png|jpe?g|gif|webp|svg|ico|woff2?|txt|xml|json|webmanifest)$/i.test(pathname)
  ) {
    return NextResponse.next();
  }

  // Public storefront APIs must not run hostname/DB lookups in the gate.
  const isPublicApi =
    pathname.startsWith("/api/") &&
    !pathname.startsWith("/api/admin") &&
    !pathname.startsWith("/api/staff");
  if (isPublicApi) {
    return NextResponse.next();
  }

  const hostname = request.headers.get("host") || "";
  const hostOnly = hostname.split(":")[0].toLowerCase();
  if (hostOnly === "license.mken.live" || hostOnly === "licenses.mken.live") {
    if (pathname === "/" || pathname === "/pricing" || pathname === "/pricing.html") {
      url.pathname = "/license";
      url.search = request.nextUrl.search;
      return NextResponse.rewrite(url);
    }
    if (pathname === "/license-success.html") {
      url.pathname = "/license/success";
      url.search = request.nextUrl.search;
      return NextResponse.rewrite(url);
    }
    if (pathname === "/admin" || pathname === "/admin.html") {
      url.pathname = "/admin/licenses";
      url.search = "";
      return NextResponse.redirect(url);
    }
  }
  const nestedWww = nestedWwwTenant(hostname);
  if (nestedWww) {
    const dest = new URL(request.url);
    dest.hostname = `${nestedWww}.mken.live`;
    dest.protocol = "https:";
    dest.port = "";
    return NextResponse.redirect(dest, 308);
  }
  try {
    tenant = await resolveBoundTenantFromHostname(hostname);
  } catch {
    tenant = boundTenantFromHostname(hostname);
  }

  if (tenant) {
    // 308 redirect {slug}.mken.live -> active custom domain (e.g. rewa.care)
    if (hostOnly === `${tenant}.mken.live`) {
      try {
        const customHost = await activeHostnameForSlug(tenant);
        const target = subdomainRedirectTarget(hostOnly, tenant, customHost, pathname, request.nextUrl.search);
        if (target) {
          return NextResponse.redirect(target, 308);
        }
      } catch {
        // DB unreachable — continue serving on subdomain
      }
    }

    const locked = lockBoundTenant(url, pathname, tenant);
    if (locked) return locked;
    if (
      PLATFORM_ADMIN_PATHS.has(pathname) ||
      pathname.startsWith("/admin/licenses/") ||
      pathname.startsWith("/admin/delivery/ops/")
    ) {
      url.pathname = "/admin/sales";
      url.search = "";
      return NextResponse.redirect(url);
    }
    if (!isKnownTenantHostPath(pathname, tenant)) {
      return new NextResponse("Not Found", {
        status: 404,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "X-Robots-Tag": "noindex, nofollow",
        },
      });
    }
  }

  if (pathname === "/admin.html") {
    if (url.searchParams.get("tab") === "queue") return NextResponse.next();
    url.pathname = url.searchParams.has("google_connect")
      ? "/admin/ads/local-seo"
      : tenant
        ? "/admin/sales"
        : "/admin";
    if (tenant) url.searchParams.set("client", tenant);
    return NextResponse.redirect(url);
  }

  const STAFF_COOKIE = "mkn_staff_session";

  const isStaffLogin = pathname === "/staff/login" || pathname.startsWith("/staff/login/");
  const isStaffPage = pathname === "/staff" || pathname.startsWith("/staff/");
  const isStaffMeApi = pathname.startsWith("/api/staff/me/");

  if ((isStaffPage && !isStaffLogin) || isStaffMeApi) {
    if (!request.cookies.get(STAFF_COOKIE)?.value) {
      if (isStaffMeApi) {
        return NextResponse.json(
          { success: false, message: t(resolvedLocale, "error.sessionExpired") },
          { status: 401 }
        );
      }
      const loginUrl = new URL("/staff/login", request.url);
      if (tenant) loginUrl.searchParams.set("tenant", tenant);
      return NextResponse.redirect(loginUrl);
    }
  }
  const isAdminLogin = pathname === "/admin/login" || pathname.startsWith("/admin/login/");
  const isAdminApiLogin = pathname === "/api/admin/login";
  // GET /api/admin/session reports "no session" as 200. The route itself does not
  // grant admin access. Other /api/admin/* calls stay behind the admin cookie.
  const isAdminSessionRead = pathname === "/api/admin/session" && request.method === "GET";
  const isAdminPage = pathname === "/admin" || pathname.startsWith("/admin/");
  const isAdminApi = pathname === "/api/admin" || pathname.startsWith("/api/admin/");

  if ((isAdminPage && !isAdminLogin) || (isAdminApi && !isAdminApiLogin && !isAdminSessionRead)) {
    const rawAdminCookie = request.cookies.get(ADMIN_COOKIE)?.value;
    if (!rawAdminCookie) {
      if (isAdminApi) {
        return NextResponse.json(
          { success: false, message: t(resolvedLocale, "error.sessionExpired") },
          { status: 401 }
        );
      }
      const loginUrl = new URL("/admin/login", request.url);
      loginUrl.searchParams.set("from", pathname);
      request.nextUrl.searchParams.forEach((value, key) => {
        if (!loginUrl.searchParams.has(key)) loginUrl.searchParams.set(key, value);
      });
      if (tenant) loginUrl.searchParams.set("client", tenant);
      return NextResponse.redirect(loginUrl);
    }

    const adminSession = await verifySessionToken(rawAdminCookie);
    if (adminSession?.role === "operator") {
      if (tenant) {
        if (isAdminApi) {
          return NextResponse.json(
            { success: false, message: OPERATOR_FORBIDDEN_MESSAGE },
            { status: 403 }
          );
        }
        return NextResponse.redirect(new URL("/admin/login", request.url));
      }
      if (isAdminApi && !operatorScopedRequestAllowed(pathname, request.method)) {
        return NextResponse.json(
          { success: false, message: OPERATOR_FORBIDDEN_MESSAGE },
          { status: 403 }
        );
      }
      if (isAdminPage && !operatorScopedPageAllowed(pathname)) {
        return NextResponse.redirect(new URL(OPERATOR_HOME_PATH, request.url));
      }
    }
  }

  if (pathname.startsWith("/api/")) {
    return NextResponse.next();
  }

  // Enforce true pre-streaming HTTP 404 for unknown/disabled/hidden services
  // on both `/subscriber/<slug>/services/<serviceId>` and tenant-host `/services/<serviceId>`.
  const serviceRoute = extractServiceRouteTarget(pathname, tenant);
  if (serviceRoute) {
    const status = await checkStorefrontServiceExists(serviceRoute.slug, serviceRoute.serviceId);
    if (status === "not_found") {
      return serviceNotFoundResponse(resolvedLocale);
    }
    if (serviceRoute.isTenantAlias) {
      url.pathname = `/subscriber/${serviceRoute.slug}/services/${serviceRoute.serviceId}`;
      const rewrite = rewriteWithLocale(url);
      try {
        return await attachUnclaimedRobotsHeader(rewrite, serviceRoute.slug);
      } catch {
        return rewrite;
      }
    }
  }

  if (tenant && pathname === "/") {
    url.pathname = `/subscriber/${tenant}`;
    return attachUnclaimedRobotsHeader(rewriteWithLocale(url), tenant);
  }

  const tenantSitePage = pathname.replace(/^\/+|\/+$/g, "").toLowerCase().replace(/\.html$/, "");
  if (tenant && /^(about|services|work|contact)$/.test(tenantSitePage)) {
    url.pathname = `/subscriber/${tenant}/${tenantSitePage}`;
    return attachUnclaimedRobotsHeader(rewriteWithLocale(url), tenant);
  }

  if (tenant && (pathname === "/book" || pathname === "/book.html") && !url.searchParams.has("tenant")) {
    url.searchParams.set("tenant", tenant);
    return attachUnclaimedRobotsHeader(rewriteWithLocale(url), tenant);
  }

  if (tenant && (pathname === "/store" || pathname === "/store.html")) {
    url.pathname = `/store/${tenant}`;
    return attachUnclaimedRobotsHeader(rewriteWithLocale(url), tenant);
  }

  if (pathname === "/book.html") {
    url.pathname = "/book";
    return rewriteWithLocale(url);
  }

  // Platform-only aliases. Tenant hosts keep /contact as the facility page.
  // /trial and /start must redirect before the slug rewrite, or they become
  // a missing tenant ("المنشأة غير موجودة") instead of the signup page.
  if (!tenant) {
    const aliasTarget = platformAliasRedirect(pathname);
    if (aliasTarget) {
      url.pathname = aliasTarget;
      url.search = "";
      return NextResponse.redirect(url);
    }
  }

  if (pathname.toLowerCase().endsWith(".html")) {
    return NextResponse.next();
  }

  // Dynamic Path Multi-Tenant Engine across platform
  // Matches URLs like https://www.mken.live/:slug or https://mken.live/:slug
  if (
    !tenant &&
    (hostOnly === "mken.live" ||
      hostOnly === "www.mken.live" ||
      hostOnly === "localhost" ||
      hostOnly === "127.0.0.1" ||
      hostOnly.endsWith(".vercel.app"))
  ) {
    const rawClean = pathname.replace(/^\/+|\/+$/g, "").toLowerCase().replace(/\.html$/, "");
    const segments = rawClean.split("/").filter(Boolean);
    const candidateSlug = segments[0];

    if (
      segments.length === 1 &&
      candidateSlug &&
      !isReservedSlug(candidateSlug) &&
      isValidTenantSlugPattern(candidateSlug)
    ) {
      url.pathname = `/subscriber/${candidateSlug}`;
      return attachUnclaimedRobotsHeader(rewriteWithLocale(url), candidateSlug);
    }

    if (
      segments.length === 2 &&
      candidateSlug &&
      !isReservedSlug(candidateSlug) &&
      isValidTenantSlugPattern(candidateSlug)
    ) {
      const subPage = segments[1];
      if (/^(about|services|work|contact)$/.test(subPage)) {
        url.pathname = `/subscriber/${candidateSlug}/${subPage}`;
        return attachUnclaimedRobotsHeader(rewriteWithLocale(url), candidateSlug);
      }
    }
  }

  const next = nextWithLocale();
  if (pathname === "/setup-password" || pathname.startsWith("/setup-password/")) {
    next.headers.set("Referrer-Policy", "no-referrer");
    next.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
    next.headers.set("Pragma", "no-cache");
    next.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  }
  if (!tenant) return next;
  try {
    return await attachUnclaimedRobotsHeader(next, tenant);
  } catch {
    return next;
  }
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|sw\\.js|brand/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
