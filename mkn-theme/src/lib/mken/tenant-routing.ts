import { normalizeHostname } from "@/lib/mken/custom-domain";

/**
 * Known single-segment and multi-segment paths on a tenant host, including
 * all PAGE_REWRITES paths from `src/server/platform/public-routes.cjs`.
 */
const KNOWN_TENANT_EXACT_PATHS = new Set([
  "/",
  "/about",
  "/about.html",
  "/services",
  "/services.html",
  "/work",
  "/work.html",
  "/contact",
  "/contact.html",
  "/book",
  "/book.html",
  "/store",
  "/store.html",
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password",
  "/setup-password",
  "/privacy",
  "/privacy.html",
  "/terms",
  "/terms.html",
  "/refund",
  "/refund.html",
  "/auth",
  "/help",
  "/admin",
  "/admin.html",
  "/admin-tables",
  "/admin-tables.html",
  "/staff",
  "/staff.html",
  "/dashboard",
  "/pricing",
  "/pricing.html",
  "/preview",
  "/preview/sandbox",
  "/license",
  "/license/success",
  "/license-success.html",
  // PAGE_REWRITES from src/server/platform/public-routes.cjs
  "/display",
  "/queue",
  "/queue/scan",
  "/queue-display",
  "/queue-display.html",
  "/queue.html",
  "/kitchen-display",
  "/kitchen-display.html",
  "/ticket-print",
  "/ticket-print.html",
  "/invoice-print",
  "/invoice-print.html",
  "/track",
  "/track.html",
  "/kiosk",
  "/kiosk.html",
  "/order",
  "/orders",
]);

const STATIC_ASSET_EXACT_PATHS = new Set([
  "/manifest.json",
  "/manifest.webmanifest",
  "/sw.js",
  "/favicon.ico",
  "/robots.txt",
  "/sitemap.xml",
]);

const STATIC_ASSET_PREFIXES = [
  "/js/",
  "/css/",
  "/assets/",
  "/data/",
  "/brand/",
  "/placeholders/",
  "/fonts/",
  "/icons/",
];

const KNOWN_TENANT_PREFIXES = [
  "/admin/",
  "/staff/",
  "/dashboard/",
  "/order/",
  "/orders/",
  "/kiosk/",
  "/r/",
  "/queue/",
  "/track/",
  "/display/",
  "/preview/",
  "/license/",
  "/auth/",
  "/api/",
  "/_next/",
  ...STATIC_ASSET_PREFIXES,
];

const KNOWN_SUBSCRIBER_SUBPAGES = new Set(["about", "services", "work", "contact"]);

/**
 * Returns true if `pathname` is a shared static asset path that must pass
 * through on tenant hosts without 404 blocking or DB tenant lookups.
 */
export function isStaticAssetPath(pathname: string): boolean {
  const clean = (pathname || "/").replace(/\/+$/, "") || "/";
  const lower = clean.toLowerCase();
  return (
    STATIC_ASSET_EXACT_PATHS.has(lower) ||
    STATIC_ASSET_PREFIXES.some((prefix) => lower.startsWith(prefix))
  );
}

/**
 * Returns true if `pathname` is a recognized route or alias on a tenant host.
 * Allows all PAGE_REWRITES paths (`/queue`, `/display`, `/track`, `/order*`,
 * `/kiosk`, `/kitchen-display`, `/ticket-print`, `/invoice-print`, `/staff`,
 * `/pricing`, `/preview`, `/license`, `/admin-tables`, etc.) and static assets.
 * Unknown `/subscriber/*` subpaths and unknown top-level paths return false
 * so `proxy.ts` responds with a real 404 + `X-Robots-Tag: noindex, nofollow`.
 */
export function isKnownTenantHostPath(pathname: string, tenant: string): boolean {
  const clean = (pathname || "/").replace(/\/+$/, "") || "/";
  const lower = clean.toLowerCase();
  const slug = tenant.trim().toLowerCase();

  if (KNOWN_TENANT_EXACT_PATHS.has(lower) || STATIC_ASSET_EXACT_PATHS.has(lower)) return true;
  if (KNOWN_TENANT_PREFIXES.some((prefix) => lower.startsWith(prefix))) return true;
  if (lower.startsWith("/order")) return true;

  if (lower === `/store/${slug}` || lower.startsWith(`/store/${slug}/`)) return true;
  if (lower === `/${slug}` || lower === `/${slug}.html`) return true;

  // Allow `/services/<serviceId>` on tenant hosts (validated against public catalog in proxy.ts).
  if (lower.startsWith("/services/")) {
    const rest = lower.slice("/services/".length).split("/").filter(Boolean);
    if (rest.length === 1 && rest[0].length > 0) return true;
    return false;
  }

  // Validate `/subscriber/<slug>/...` strictly so unknown `/subscriber/*` paths 404.
  if (lower === `/subscriber/${slug}`) return true;
  if (lower.startsWith(`/subscriber/${slug}/`)) {
    const rest = lower.slice(`/subscriber/${slug}/`.length).split("/").filter(Boolean);
    if (rest.length === 1 && KNOWN_SUBSCRIBER_SUBPAGES.has(rest[0])) return true;
    if (rest.length === 2 && rest[0] === "services" && rest[1].length > 0) return true;
    return false;
  }

  return false;
}

export interface ServiceRouteTarget {
  slug: string;
  serviceId: string;
  isTenantAlias: boolean;
}

/**
 * Extracts `{ slug, serviceId }` for `/subscriber/<slug>/services/<serviceId>`
 * and tenant-host `/services/<serviceId>` routes so `proxy.ts` can verify the
 * service against the public catalog and return a true pre-streaming HTTP 404
 * when the service does not exist (or is disabled/hidden/unlicensed).
 */
export function extractServiceRouteTarget(
  pathname: string,
  tenant: string | null
): ServiceRouteTarget | null {
  const clean = (pathname || "/").replace(/\/+$/, "") || "/";
  const subMatch = clean.match(/^\/subscriber\/([^/]+)\/services\/([^/]+)$/i);
  if (subMatch) {
    let serviceId = subMatch[2];
    try {
      serviceId = decodeURIComponent(serviceId);
    } catch {
      // keep raw segment
    }
    return {
      slug: subMatch[1].trim().toLowerCase(),
      serviceId,
      isTenantAlias: false,
    };
  }
  if (tenant) {
    const aliasMatch = clean.match(/^\/services\/([^/]+)$/i);
    if (aliasMatch) {
      let serviceId = aliasMatch[1];
      try {
        serviceId = decodeURIComponent(serviceId);
      } catch {
        // keep raw segment
      }
      return {
        slug: tenant.trim().toLowerCase(),
        serviceId,
        isTenantAlias: true,
      };
    }
  }
  return null;
}

/**
 * When a tenant has an active custom domain (e.g. `www.rewa.care`), requests to
 * `{slug}.mken.live` permanently redirect (308) straight to the canonical custom
 * domain in a single hop, preserving path and query string.
 */
export function subdomainRedirectTarget(
  hostOnly: string,
  tenant: string,
  activeCustomHost: string | null | undefined,
  pathname: string,
  search = ""
): string | null {
  const host = (hostOnly || "").trim().toLowerCase();
  const slug = (tenant || "").trim().toLowerCase();
  if (!slug || host !== `${slug}.mken.live`) return null;
  let custom = activeCustomHost ? normalizeHostname(activeCustomHost) : null;
  if (!custom && slug === "rewa") {
    custom = "www.rewa.care";
  }
  if (custom === "rewa.care") {
    custom = "www.rewa.care";
  }
  if (!custom || custom === host) return null;
  const path = pathname.startsWith("/") ? pathname : `/${pathname}`;
  return `https://${custom}${path}${search || ""}`;
}

export const STOREFRONT_SLUG_HEADER = "x-mken-storefront-slug";

const NON_STOREFRONT_PREFIXES = [
  "/admin",
  "/staff",
  "/dashboard",
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password",
  "/setup-password",
  "/auth",
  "/api",
  "/license",
  "/pricing",
  "/help",
  "/privacy",
  "/terms",
  "/refund",
  "/preview",
  "/orders",
  "/queue",
  "/display",
  "/track",
  "/kiosk",
  "/kitchen-display",
  "/ticket-print",
  "/invoice-print",
];

const RESERVED_BOOK_SEGMENTS = new Set(["calendar", "manage"]);

/**
 * Extracts the tenant slug when a request targets a public storefront or public
 * booking page (used by proxy.ts -> RootLayout to seed the initial SSR default
 * light/dark scheme without affecting platform, admin, or dashboard pages).
 */
export function extractStorefrontThemeSlug(
  pathname: string,
  searchParams?: URLSearchParams | null,
  boundTenant?: string | null
): string | null {
  const clean = (pathname || "/").replace(/\/+$/, "") || "/";
  const lower = clean.toLowerCase();

  if (
    NON_STOREFRONT_PREFIXES.some(
      (prefix) =>
        lower === prefix ||
        lower.startsWith(`${prefix}/`) ||
        lower.startsWith(`${prefix}.`)
    )
  ) {
    return null;
  }

  const normalizedBound = boundTenant?.trim().toLowerCase() || "";
  if (normalizedBound && normalizedBound !== "_mken_platform") {
    return normalizedBound;
  }

  const subscriberMatch = lower.match(/^\/subscriber\/([^/]+)(?:\/|$)/);
  if (subscriberMatch && subscriberMatch[1] && subscriberMatch[1] !== "_mken_platform") {
    return subscriberMatch[1];
  }

  const storeMatch = lower.match(/^\/store\/([^/]+)(?:\/|$)/);
  if (storeMatch && storeMatch[1] && storeMatch[1] !== "_mken_platform") {
    return storeMatch[1];
  }

  if (lower === "/book" || lower.startsWith("/book/")) {
    const querySlug = (
      searchParams?.get("tenant") ||
      searchParams?.get("store") ||
      searchParams?.get("client") ||
      ""
    )
      .trim()
      .toLowerCase();
    if (querySlug && querySlug !== "_mken_platform") {
      return querySlug;
    }
    const bookSeg = lower.match(/^\/book\/([^/]+)(?:\/|$)/)?.[1] || "";
    if (bookSeg && !RESERVED_BOOK_SEGMENTS.has(bookSeg) && bookSeg !== "_mken_platform") {
      return bookSeg;
    }
  }

  return null;
}
