import { clientAdminHome, type SaasFeatures } from "@/lib/mken/saas";
import { OPERATOR_HOME_PATH, operatorScopedPageAllowed } from "@/lib/auth/operator-scope";

/** Stored on `mken_staff_activities.activity_id`. Not a catalog service. */
export const SALES_PERMISSION = "sales";

export function staffHasSalesAccess(activities: readonly string[] | null | undefined): boolean {
  return !!activities?.includes(SALES_PERMISSION);
}

export function staffHomePath(activities: readonly string[] | null | undefined): "/admin/sales" | "/staff" {
  return staffHasSalesAccess(activities) ? "/admin/sales" : "/staff";
}

/**
 * Where a password login should land.
 * A missing `from`, or `from=/admin`, is the default and opens:
 * - `/admin/sales` for cashier (`access === "sales"`)
 * - `/admin/requests` for onboarding operator (`role === "operator"`)
 * - `/admin/interface` for page-only merchants (`pageOnly === true`)
 * - `/admin/home` for active non-page-only merchants (`/admin/billing` when invoices are locked)
 * - `/admin` for super admin
 * A deeper `/admin/...` return path is kept (within role scope). Google connect still wins when there is no deep link.
 */
export function adminReturnPath(
  role: "super" | "operator" | "client" | null | undefined,
  invoicesOpenOrFeatures: boolean | SaasFeatures,
  search: string,
  access?: "sales" | null
): string {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const from = params.get("from") || "";
  const fromPath = from.split("?")[0];
  const fromIsDefault =
    !from ||
    fromPath === "/admin" ||
    fromPath === "/admin/" ||
    fromPath === "/admin/login" ||
    fromPath.startsWith("/admin/login/");

  if (access === "sales") {
    if (
      !fromIsDefault &&
      from.startsWith("/admin") &&
      !from.startsWith("/admin/login") &&
      salesScopedPageAllowed(fromPath)
    ) {
      params.delete("from");
      const query = params.toString();
      return query ? `${from}?${query}` : from;
    }
    return "/admin/sales";
  }

  const home =
    role === "operator"
      ? OPERATOR_HOME_PATH
      : role === "client"
        ? clientAdminHome(invoicesOpenOrFeatures)
        : "/admin";

  if (role === "operator") {
    if (
      from &&
      from.startsWith("/admin") &&
      !from.startsWith("/admin/login") &&
      operatorScopedPageAllowed(fromPath)
    ) {
      params.delete("from");
      const query = params.toString();
      return query ? `${from}?${query}` : from;
    }
    return OPERATOR_HOME_PATH;
  }

  const invoicesOpen =
    typeof invoicesOpenOrFeatures === "object" && invoicesOpenOrFeatures !== null
      ? invoicesOpenOrFeatures.hasInvoices
      : invoicesOpenOrFeatures;
  const isPageOnly =
    typeof invoicesOpenOrFeatures === "object" &&
    invoicesOpenOrFeatures !== null &&
    invoicesOpenOrFeatures.pageOnly;

  if (
    role === "client" &&
    !invoicesOpen &&
    (fromPath === "/admin/sales" || from.startsWith("/admin/sales?"))
  ) {
    return home;
  }

  if (
    role === "client" &&
    isPageOnly &&
    (fromPath === "/admin/home" || from.startsWith("/admin/home?"))
  ) {
    return home;
  }

  if (!fromIsDefault && from.startsWith("/admin") && !from.startsWith("/admin/login")) {
    params.delete("from");
    const query = params.toString();
    return query ? `${from}?${query}` : from;
  }

  if (params.get("google_connect")) {
    const next = new URLSearchParams();
    next.set("google_connect", params.get("google_connect") || "");
    const desc = params.get("error_desc");
    if (desc) next.set("error_desc", desc);
    const tenant = params.get("tenant") || params.get("client");
    if (tenant) next.set("client", tenant);
    return `/admin/ads/local-seo?${next.toString()}`;
  }

  return home;
}

const SALES_API: { prefix: string; methods: readonly string[] }[] = [
  { prefix: "/api/invoices", methods: ["GET", "POST", "PATCH"] },
  { prefix: "/api/inventory", methods: ["GET"] },
  { prefix: "/api/customers", methods: ["GET", "POST"] },
  { prefix: "/api/services", methods: ["GET"] },
  { prefix: "/api/admin/billing", methods: ["GET", "POST"] },
  { prefix: "/api/admin/session", methods: ["GET", "DELETE"] },
  { prefix: "/api/merchant/dashboard", methods: ["GET"] },
];

/** Cashier sessions may sell, reprint, renew, and nothing else. */
export function salesScopedRequestAllowed(pathname: string, method: string): boolean {
  const path = pathname.split("?")[0];
  const verb = method.toUpperCase();
  return SALES_API.some(
    (rule) =>
      (path === rule.prefix || path.startsWith(`${rule.prefix}/`)) && rule.methods.includes(verb)
  );
}

export function salesScopedPageAllowed(pathname: string): boolean {
  return (
    pathname === "/admin/sales" ||
    pathname.startsWith("/admin/sales/") ||
    pathname === "/admin/home" ||
    pathname.startsWith("/admin/home/") ||
    pathname === "/admin/invoices" ||
    pathname.startsWith("/admin/invoices/") ||
    pathname === "/admin/billing" ||
    pathname.startsWith("/admin/billing/") ||
    pathname === "/admin/login" ||
    pathname.startsWith("/admin/login/")
  );
}
