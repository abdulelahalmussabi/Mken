import { isReservedSlug, isValidTenantSlugPattern } from "@/lib/mken/reserved-slugs";

const EXTRA_RESERVED = new Set(["default", "demo", "www", "mken", "mail", "ftp", "app", "static"]);

export function isBlockedTenantSlug(slug: string): boolean {
  const normalized = slug.trim().toLowerCase();
  return EXTRA_RESERVED.has(normalized) || isReservedSlug(normalized) || !isValidTenantSlugPattern(normalized) || normalized.length < 3;
}

/** Latin slug from a business name, or store-{user prefix} when the name is Arabic-only. */
export function baseSlugFromBusinessName(businessName: string, userId: string): string {
  const latin = businessName
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  let slug = latin.length >= 3 ? latin : "";
  if (!slug) {
    const compact = userId.replace(/[^a-z0-9]/gi, "").toLowerCase().slice(0, 8);
    slug = `store-${compact || "trial"}`;
  }
  if (isBlockedTenantSlug(slug)) slug = `${slug.replace(/[^a-z0-9-]/g, "").slice(0, 40)}-shop`;
  if (isBlockedTenantSlug(slug)) slug = "store-trial";
  return slug.slice(0, 50);
}

/** Next free slug. `taken` contains slugs already used, including the base when it collides. */
export function nextSlugCandidate(base: string, taken: Set<string>): string {
  const root = base.slice(0, 50);
  if (!taken.has(root) && !isBlockedTenantSlug(root)) return root;
  for (let n = 2; n <= 40; n++) {
    const suffix = `-${n}`;
    const candidate = `${root.slice(0, 50 - suffix.length)}${suffix}`;
    if (!taken.has(candidate) && !isBlockedTenantSlug(candidate)) return candidate;
  }
  const salt = Math.random().toString(36).slice(2, 6);
  return `${root.slice(0, 40)}-${salt}`;
}
