/**
 * Pure, client-safe helpers for the visual Featured Services Picker & Orderer
 * in `/admin/interface/pages`. Preserves all existing saved IDs (including
 * legacy/unlisted IDs) so no tenant ever loses configured featured services.
 */

export const MAX_FEATURED_PICKER_SERVICES = 50;
export const DEFAULT_FEATURED_DISPLAY_COUNT = 4;

export interface CatalogPickerService {
  id: string;
  title?: string;
  icon?: string;
  price?: string;
  category?: string;
  activityId?: string;
  enabled?: boolean;
  available?: boolean;
  overrides?: {
    title?: string;
    icon?: string;
    price?: string;
    category?: string;
  };
}

export interface SelectedFeaturedItem {
  id: string;
  title: string;
  icon: string;
  price: string;
  inCatalog: boolean;
  enabled: boolean;
  isLegacy: boolean;
}

export interface AvailableCatalogItem {
  id: string;
  title: string;
  icon: string;
  price: string;
  activityId: string;
  selected: boolean;
  orderIndex: number | null;
}

export interface ReconciledFeaturedSelection {
  /** All saved IDs preserved in exact saved order (trimmed & deduplicated). */
  orderedIds: string[];
  /** Ordered display items for Section A, including any legacy/unlisted IDs. */
  selectedItems: SelectedFeaturedItem[];
  /** Enabled & available catalog services for Section B with current selection state. */
  availableServices: AvailableCatalogItem[];
  /** Saved IDs not found in the current catalog (kept intact in orderedIds & selectedItems). */
  legacyIds: string[];
}

function normalizeIds(ids: readonly string[] | null | undefined): string[] {
  if (!Array.isArray(ids)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of ids) {
    if (typeof raw !== "string") continue;
    const clean = raw.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

/**
 * Adds or removes `serviceId` from `currentIds`, preserving order and enforcing
 * `max` (default 50) when adding. Removing always succeeds.
 */
export function toggleFeaturedService(
  currentIds: readonly string[],
  serviceId: string,
  max = MAX_FEATURED_PICKER_SERVICES
): string[] {
  const list = normalizeIds(currentIds);
  const cleanId = typeof serviceId === "string" ? serviceId.trim() : "";
  if (!cleanId) return list;

  if (list.includes(cleanId)) {
    return list.filter((id) => id !== cleanId);
  }

  const limit = Number.isFinite(max) ? Math.max(0, Math.floor(max)) : MAX_FEATURED_PICKER_SERVICES;
  if (list.length >= limit) {
    return list;
  }

  return [...list, cleanId];
}

/**
 * Moves `serviceId` one position up or down inside `currentIds`, clamped at bounds.
 */
export function moveFeaturedService(
  currentIds: readonly string[],
  serviceId: string,
  direction: "up" | "down"
): string[] {
  const list = normalizeIds(currentIds);
  const cleanId = typeof serviceId === "string" ? serviceId.trim() : "";
  if (!cleanId) return list;

  const index = list.indexOf(cleanId);
  if (index === -1) return list;

  const target = direction === "up" ? index - 1 : index + 1;
  if (target < 0 || target >= list.length) return list;

  const next = [...list];
  const temp = next[target];
  next[target] = next[index];
  next[index] = temp;
  return next;
}

/**
 * Reconciles saved featured service IDs against the tenant's catalog.
 * Preserves ALL existing saved IDs in their saved order — including legacy or
 * unlisted IDs — so existing tenants lose zero data.
 */
export function reconcileFeaturedSelection(
  savedIds: readonly string[] | null | undefined,
  catalogServices: readonly CatalogPickerService[] | null | undefined
): ReconciledFeaturedSelection {
  const orderedIds = normalizeIds(savedIds);
  const services = Array.isArray(catalogServices) ? catalogServices : [];

  const byId = new Map<string, CatalogPickerService>();
  for (const svc of services) {
    if (!svc || typeof svc.id !== "string") continue;
    const key = svc.id.trim();
    if (!key || byId.has(key)) continue;
    byId.set(key, svc);
  }

  const legacyIds: string[] = [];
  const selectedItems: SelectedFeaturedItem[] = orderedIds.map((id) => {
    const svc = byId.get(id);
    if (!svc) {
      legacyIds.push(id);
      return {
        id,
        title: id,
        icon: "",
        price: "",
        inCatalog: false,
        enabled: false,
        isLegacy: true,
      };
    }
    const title = (svc.overrides?.title || svc.title || id).trim() || id;
    const icon = (svc.overrides?.icon || svc.icon || "").trim();
    const price = (svc.overrides?.price ?? svc.price ?? "").trim();
    const enabled = svc.enabled !== false && svc.available !== false;
    return {
      id,
      title,
      icon,
      price,
      inCatalog: true,
      enabled,
      isLegacy: false,
    };
  });

  const orderById = new Map<string, number>(orderedIds.map((id, idx) => [id, idx]));
  const availableServices: AvailableCatalogItem[] = [];
  const seenAvailable = new Set<string>();

  for (const svc of services) {
    if (!svc || typeof svc.id !== "string") continue;
    const id = svc.id.trim();
    if (!id || seenAvailable.has(id)) continue;
    if (svc.enabled === false || svc.available === false) continue;
    seenAvailable.add(id);

    const title = (svc.overrides?.title || svc.title || id).trim() || id;
    const icon = (svc.overrides?.icon || svc.icon || "").trim();
    const price = (svc.overrides?.price ?? svc.price ?? "").trim();
    const orderIndex = orderById.has(id) ? (orderById.get(id) as number) : null;

    availableServices.push({
      id,
      title,
      icon,
      price,
      activityId: typeof svc.activityId === "string" ? svc.activityId.trim() : "",
      selected: orderIndex !== null,
      orderIndex,
    });
  }

  return {
    orderedIds,
    selectedItems,
    availableServices,
    legacyIds,
  };
}

export interface DisplayedFeaturedSelection {
  /** Ordered items to show in the editor list (saved selection, or storefront fallback when empty). */
  items: SelectedFeaturedItem[];
  /** Effective ordered IDs matching `items` (used as starting point if the user reorders/edits). */
  effectiveIds: string[];
  /** True when saved IDs are empty and the list previews the storefront's default first-N order. */
  usingFallback: boolean;
}

/**
 * Resolves what the ordered featured list should display.
 * - When the tenant already has saved IDs, returns those exact saved items in saved order.
 * - When saved IDs are empty, previews the storefront's default first-N enabled services
 *   as a reorderable starting point without mutating saved state until the user acts.
 */
export function resolveDisplayedFeaturedSelection(
  reconciled: ReconciledFeaturedSelection,
  defaultLimit = DEFAULT_FEATURED_DISPLAY_COUNT
): DisplayedFeaturedSelection {
  if (reconciled.selectedItems.length > 0) {
    return {
      items: reconciled.selectedItems,
      effectiveIds: reconciled.orderedIds,
      usingFallback: false,
    };
  }

  const limit = Number.isFinite(defaultLimit)
    ? Math.max(0, Math.floor(defaultLimit))
    : DEFAULT_FEATURED_DISPLAY_COUNT;
  if (limit <= 0 || reconciled.availableServices.length === 0) {
    return {
      items: [],
      effectiveIds: [],
      usingFallback: false,
    };
  }

  const fallbackItems: SelectedFeaturedItem[] = reconciled.availableServices
    .slice(0, limit)
    .map((svc) => ({
      id: svc.id,
      title: svc.title,
      icon: svc.icon,
      price: svc.price,
      inCatalog: true,
      enabled: true,
      isLegacy: false,
    }));

  return {
    items: fallbackItems,
    effectiveIds: fallbackItems.map((item) => item.id),
    usingFallback: true,
  };
}
