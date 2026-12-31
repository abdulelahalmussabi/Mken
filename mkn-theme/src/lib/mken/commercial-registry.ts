/**
 * Shared Commercial Registry (CR) reader used by both Identity (`/api/settings`)
 * and Business Profile (`/api/clients`, `/admin/client`, `/admin/client/[slug]`).
 *
 * Checks canonical `config_data` keys first, then any legacy keys present across
 * the codebase, without requiring a database migration.
 */

export interface CommercialRegistryInfo {
  commercialRegistryName: string;
  commercialRegistryNumber: string;
}

export interface CommercialRegistrySeed {
  commercialRegistryName?: string | null;
  commercialRegistryNumber?: string | null;
}

function cleanCrValue(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(Math.trunc(value));
  return "";
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function firstNonEmpty(...candidates: unknown[]): string {
  for (const candidate of candidates) {
    const cleaned = cleanCrValue(candidate);
    if (cleaned) return cleaned;
  }
  return "";
}

/**
 * Reads canonical + legacy Commercial Registry fields from a tenant config object,
 * with optional DB row and seed fallbacks.
 */
export function readCommercialRegistry(
  config: unknown,
  options?: {
    row?: Record<string, unknown> | null;
    seed?: CommercialRegistrySeed | null;
  }
): CommercialRegistryInfo {
  const cfg = asRecord(config);
  const brand = asRecord(cfg.brand);
  const nestedCr = asRecord(cfg.commercialRegistry);
  const row = asRecord(options?.row);
  const seed = options?.seed;

  const commercialRegistryNumber = firstNonEmpty(
    cfg.commercialRegistryNumber,
    cfg.commercial_registry_number,
    cfg.crNumber,
    cfg.cr_number,
    nestedCr.number,
    brand.commercialRegistryNumber,
    brand.crNumber,
    row.commercial_registry_number,
    row.cr_number,
    seed?.commercialRegistryNumber
  );

  const commercialRegistryName = firstNonEmpty(
    cfg.commercialRegistryName,
    cfg.commercial_registry_name,
    nestedCr.name,
    brand.commercialRegistryName,
    row.commercial_registry_name,
    seed?.commercialRegistryName
  );

  return {
    commercialRegistryName,
    commercialRegistryNumber,
  };
}

/**
 * Formats the display string for profile summary cards (prefers CR number, falls back to CR name).
 */
export function formatCommercialRegistrySummary(
  source: Partial<CommercialRegistryInfo> | null | undefined
): string {
  if (!source) return "";
  return firstNonEmpty(source.commercialRegistryNumber, source.commercialRegistryName);
}
