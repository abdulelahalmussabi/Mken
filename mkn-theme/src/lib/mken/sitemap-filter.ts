import { isPlatformSlug, type MkenConfig, type SitemapTenantRow } from "@/lib/mken/tenant";
import { isReservedSlug, isValidTenantSlugPattern } from "@/lib/mken/reserved-slugs";
import { isSubscriptionWithinGrace } from "@/lib/mken/subscription-state";

const NON_INDEXABLE_SLUGS = new Set([
  "default",
  "demo",
  "www",
  "mken",
  "admin",
  "test",
  "staging",
  "dev",
  "example",
  "sample",
  "sandbox",
  "almasasi",
]);

const TEST_SLUG_PATTERNS = [
  /^store-/i,
  /^test-/i,
  /-test$/i,
  /^demo-/i,
  /^preview-/i,
  /^tmp-/i,
  /^sandbox-/i,
];

const INACTIVE_SUBSCRIPTION_STATUSES = new Set([
  "inactive",
  "expired",
  "suspended",
  "cancelled",
  "canceled",
  "disabled",
  "deleted",
  "archived",
  "pending",
  "unverified",
]);

/**
 * Pure filter deciding whether a tenant row should be emitted in the platform sitemap.
 * Excludes inactive/expired/deleted/unclaimed/unverified/test rows and dead subdomains.
 */
export function isIndexableSitemapTenant(
  row: SitemapTenantRow,
  verifiedCustomHost?: string | null
): boolean {
  const slug = (row.tenant_slug || "").trim().toLowerCase();
  if (!slug || slug.startsWith("_") || isPlatformSlug(slug)) return false;
  if (isReservedSlug(slug) || !isValidTenantSlugPattern(slug)) return false;
  if (NON_INDEXABLE_SLUGS.has(slug)) return false;

  const cfg = (row.config_data || {}) as MkenConfig & {
    deleted?: unknown;
    isDeleted?: unknown;
    disabled?: unknown;
    published?: unknown;
    noindex?: unknown;
    isTest?: unknown;
    test?: unknown;
    subscription?: { status?: string; endsAt?: string | null; trialEndsAt?: string | null };
  };

  if (
    cfg.deleted === true ||
    cfg.isDeleted === true ||
    cfg.disabled === true ||
    cfg.published === false ||
    cfg.noindex === true ||
    cfg.isTest === true ||
    cfg.test === true
  ) {
    return false;
  }

  const demoNotice = typeof cfg.demoNotice === "string" ? cfg.demoNotice : "";
  if (/معاينة تجريبية|عرض تجريبي/i.test(demoNotice)) return false;

  const hasCustomDomain = Boolean(verifiedCustomHost && verifiedCustomHost.trim());
  if (!hasCustomDomain && TEST_SLUG_PATTERNS.some((re) => re.test(slug))) {
    return false;
  }

  const claimStatus = (row.claim_status || cfg.preview?.claimStatus || "").trim().toLowerCase();
  if (claimStatus === "unclaimed" || claimStatus === "pending") return false;

  const subStatus = (row.subscription_status || cfg.subscription?.status || "").trim().toLowerCase();
  if (subStatus && INACTIVE_SUBSCRIPTION_STATUSES.has(subStatus)) return false;

  const subEnd = row.subscription_end || cfg.subscription?.endsAt || cfg.subscription?.trialEndsAt || null;
  if ((subStatus || subEnd) && !isSubscriptionWithinGrace(subStatus || "active", subEnd)) {
    return false;
  }

  return true;
}
