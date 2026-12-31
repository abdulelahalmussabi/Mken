/**
 * Single source of truth for the scoped `operator` (Muse onboarding) role.
 * Client-safe: must not import server-only modules.
 */

export const OPERATOR_FORBIDDEN_MESSAGE =
  "هذه الصلاحية غير متاحة لحساب مشغّل التأهيل (Operator)";

export const OPERATOR_HOME_PATH = "/admin/requests" as const;

const OPERATOR_API_RULES: { prefix: string; methods: readonly string[] }[] = [
  { prefix: "/api/admin/login", methods: ["POST"] },
  { prefix: "/api/admin/session", methods: ["GET", "PATCH", "DELETE"] },
  { prefix: "/api/admin/requests", methods: ["GET", "POST", "PATCH"] },
  { prefix: "/api/admin/media/upload", methods: ["POST"] },
  { prefix: "/api/clients", methods: ["GET", "POST", "PUT"] },
  { prefix: "/api/settings", methods: ["GET", "PUT"] },
  { prefix: "/api/pages", methods: ["GET", "PUT"] },
  { prefix: "/api/services", methods: ["GET", "PUT"] },
  { prefix: "/api/appearance", methods: ["GET", "PUT"] },
];

/**
 * Fail-closed API allowlist for `role: "operator"`.
 * Explicitly blocks billing, payments, domains, licenses, WhatsApp/Google keys,
 * delivery ops, POS/invoices, super-admin theme/settings, and business deletion.
 */
export function operatorScopedRequestAllowed(pathname: string, method: string): boolean {
  const path = pathname.split("?")[0];
  const verb = method.toUpperCase();
  if (verb === "DELETE" && path !== "/api/admin/session") {
    return false;
  }
  if (/^\/api\/clients\/[^/]+\/invite(?:\/|$)/i.test(path)) {
    return false;
  }
  return OPERATOR_API_RULES.some(
    (rule) =>
      (path === rule.prefix || path.startsWith(`${rule.prefix}/`)) &&
      rule.methods.includes(verb)
  );
}

/**
 * Fail-closed Admin UI page allowlist for `role: "operator"`.
 */
export function operatorScopedPageAllowed(pathname: string): boolean {
  const path = pathname.split("?")[0];
  if (path === "/admin/login" || path.startsWith("/admin/login/")) return true;
  if (path === "/admin/requests" || path.startsWith("/admin/requests/")) return true;
  if (/^\/admin\/client\/[^/]+\/?$/.test(path)) return true;
  if (path === "/admin/settings" || path === "/admin/settings/") return true;
  if (path === "/admin/services" || path === "/admin/services/") return true;
  if (
    path === "/admin/interface" ||
    path === "/admin/interface/" ||
    path === "/admin/interface/identity" ||
    path === "/admin/interface/identity/" ||
    path === "/admin/interface/pages" ||
    path === "/admin/interface/pages/" ||
    path === "/admin/interface/services" ||
    path === "/admin/interface/services/" ||
    path === "/admin/interface/phrases" ||
    path === "/admin/interface/phrases/"
  ) {
    return true;
  }
  return false;
}

/**
 * Web-page-only subscription config applied whenever an `operator` creates a
 * new business in `mken_saas_clients`. Paid SaaS add-ons stay locked.
 */
export function buildWebPageOnlySubscriptionConfig() {
  return {
    tier: "custom",
    packageType: "web_page_only",
    status: "active",
    customFeatures: {
      hasBooking: false,
      hasWhatsApp: false,
      hasWhatsapp: false,
      hasCommerce: false,
      hasInvoices: false,
      hasSalesPos: false,
      hasInventory: false,
      hasAiAssistant: false,
      hasIntegrations: false,
      hasCustomDomain: false,
    },
  };
}
