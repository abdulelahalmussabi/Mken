import { normalizeHostname } from "@/lib/mken/custom-domain";

const KNOWN_TENANT_SINGLE_PATHS = new Set([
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
  "/terms",
  "/help",
  "/admin",
  "/admin.html",
  "/staff",
  "/dashboard",
]);

const KNOWN_TENANT_PREFIXES = [
  "/admin/",
  "/staff/",
  "/dashboard/",
  "/orders/",
  "/r/",
  "/queue/",
  "/auth/",
  "/api/",
  "/_next/",
  "/brand/",
];

/**
 * Returns true if `pathname` is a recognized route or alias on a tenant host.
 * Unknown paths on a tenant host must return a real 404 with `noindex` instead
 * of falling back or redirecting to the home page.
 */
export function isKnownTenantHostPath(pathname: string, tenant: string): boolean {
  const clean = (pathname || "/").replace(/\/+$/, "") || "/";
  const lower = clean.toLowerCase();
  const slug = tenant.trim().toLowerCase();

  if (KNOWN_TENANT_SINGLE_PATHS.has(lower)) return true;
  if (KNOWN_TENANT_PREFIXES.some((prefix) => lower.startsWith(prefix))) return true;
  if (lower === `/subscriber/${slug}` || lower.startsWith(`/subscriber/${slug}/`)) return true;
  if (lower === `/store/${slug}` || lower.startsWith(`/store/${slug}/`)) return true;
  if (lower === `/${slug}` || lower === `/${slug}.html`) return true;

  return false;
}

/**
 * When a tenant has an active custom domain (e.g. `rewa.care`), requests to
 * `{slug}.mken.live` should permanently redirect (308) to the custom domain.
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
  const custom = activeCustomHost ? normalizeHostname(activeCustomHost) : null;
  if (!custom || custom === host) return null;
  const path = pathname.startsWith("/") ? pathname : `/${pathname}`;
  return `https://${custom}${path}${search || ""}`;
}
