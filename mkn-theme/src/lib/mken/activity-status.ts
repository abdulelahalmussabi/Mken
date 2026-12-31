/**
 * Pure, client-safe helpers for surfacing tenants that have zero approved
 * business activities (so Super Admin & Operators never silently miss them).
 */

export const PLATFORM_EXCLUDED_SLUGS = new Set<string>([
  "admin",
  "mken",
  "default",
  "_mken_platform",
]);

export interface TenantActivityCheckItem {
  slug: string;
  name?: string | null;
  enabledActivities?: readonly string[] | null;
}

export function isExcludedPlatformSlug(slug: string | null | undefined): boolean {
  const clean = String(slug || "").trim().toLowerCase();
  return !clean || PLATFORM_EXCLUDED_SLUGS.has(clean);
}

export function countApprovedActivities(
  enabledActivities: readonly string[] | null | undefined
): number {
  if (!Array.isArray(enabledActivities)) return 0;
  let count = 0;
  for (const id of enabledActivities) {
    if (typeof id === "string" && id.trim().length > 0) count += 1;
  }
  return count;
}

export function hasApprovedActivities(
  tenant: Pick<TenantActivityCheckItem, "enabledActivities"> | null | undefined
): boolean {
  return countApprovedActivities(tenant?.enabledActivities) > 0;
}

/**
 * Returns tenants whose `enabledActivities` is empty or missing,
 * excluding platform/reserved slugs (`admin`, `mken`, `default`, `_mken_platform`).
 */
export function findTenantsWithoutApprovedActivities<T extends TenantActivityCheckItem>(
  clients: readonly T[] | null | undefined
): T[] {
  if (!Array.isArray(clients)) return [];
  const seen = new Set<string>();
  const pending: T[] = [];
  for (const client of clients) {
    if (!client || typeof client !== "object") continue;
    const key = String(client.slug || "").trim().toLowerCase();
    if (isExcludedPlatformSlug(key) || seen.has(key)) continue;
    seen.add(key);
    if (!hasApprovedActivities(client)) {
      pending.push(client);
    }
  }
  return pending;
}

export function countTenantsWithoutApprovedActivities(
  clients: readonly TenantActivityCheckItem[] | null | undefined
): number {
  return findTenantsWithoutApprovedActivities(clients).length;
}

/**
 * Builds the direct one-click activity approval URL for a tenant.
 */
export function buildActivityApprovalHref(slug: string): string {
  const clean = String(slug || "").trim();
  if (!clean) return "/admin/services";
  return `/admin/services?client=${encodeURIComponent(clean)}`;
}
