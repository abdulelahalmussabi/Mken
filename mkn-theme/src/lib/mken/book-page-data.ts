import {
  getTenantTranslationEntry,
  resolveMerchantText,
} from "@/lib/i18n/tenant-content";
import type { Locale, TenantTranslations } from "@/lib/i18n/config";
import {
  isLodgingTenant,
  type TenantWorkingHoursConfig,
} from "@/lib/mken/booking-slots";
import type { PublicStorefront } from "@/lib/mken/catalog";
import { publicStoreName } from "@/lib/mken/public-name";
import { isPlatformSlug } from "@/lib/mken/tenant";
import { normalizeClickPhone } from "@/lib/mken/wa-click";
import {
  resolveTenantTheme,
  type ResolvedTenantTheme,
  type TenantThemeConfig,
} from "@/lib/mken/theme";

export interface BookCatalogService {
  id: string;
  name: string;
  badge?: string;
  category?: string;
  duration?: string;
  price?: string;
  description?: string;
  features?: string[];
}

export interface BookInitialTenantData {
  slug: string;
  name: string;
  logo: string;
  tagline: string;
  whatsapp: string;
  services: BookCatalogService[];
  translations?: TenantTranslations;
  workingHours: TenantWorkingHoursConfig | null;
  isLodging: boolean;
  bookingEnabled: boolean;
  whatsappEnabled?: boolean;
  accentColor?: string;
  theme?: TenantThemeConfig;
  resolvedTheme?: ResolvedTenantTheme;
  darkModeEnabled?: boolean;
}

export function pickFirstQueryParam(value: string | string[] | null | undefined): string {
  if (Array.isArray(value)) {
    return typeof value[0] === "string" ? value[0].trim() : "";
  }
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Resolves the active tenant slug for /book. Host-bound tenants always win over
 * query parameters, matching proxy.ts and OccasionContext.
 */
export function resolveBookRequestSlug(input: {
  boundSlug?: string | null;
  queryTenant?: string | string[] | null;
  queryStore?: string | string[] | null;
  queryClient?: string | string[] | null;
}): string {
  const candidates = [
    typeof input.boundSlug === "string" ? input.boundSlug.trim() : "",
    pickFirstQueryParam(input.queryTenant),
    pickFirstQueryParam(input.queryStore),
    pickFirstQueryParam(input.queryClient),
  ];
  for (const raw of candidates) {
    const slug = raw.toLowerCase();
    if (!slug || isPlatformSlug(slug)) continue;
    return slug;
  }
  return "";
}

/**
 * Extracts a real human display name, returning "" when the candidate is blank
 * or merely repeats the raw tenant slug.
 */
export function normalizeTenantDisplayName(slug: string, rawName?: string | null): string {
  const key = slug.trim().toLowerCase();
  const value = typeof rawName === "string" ? rawName.trim() : "";
  if (!value) return "";
  if (key && value.toLowerCase() === key) return "";
  return value;
}

/**
 * Builds the plain, serializable initial tenant payload passed from the
 * server-rendered /book page to the client booking form so the initial SSR HTML
 * contains the tenant's real name, real tagline, logo, services, and hours.
 */
export function buildInitialBookTenantData(
  slug: string,
  storefront: PublicStorefront
): BookInitialTenantData {
  const normalizedSlug = slug.trim().toLowerCase();
  const candidateName = publicStoreName(normalizedSlug, storefront.client.name);
  const name = normalizeTenantDisplayName(normalizedSlug, candidateName);
  const logo = typeof storefront.client.logo === "string" ? storefront.client.logo : "";
  const tagline = typeof storefront.client.tagline === "string" ? storefront.client.tagline.trim() : "";
  const whatsappEnabled = storefront.contactExtras?.whatsappEnabled !== false;
  const whatsapp =
    whatsappEnabled && typeof storefront.client.whatsapp === "string"
      ? normalizeClickPhone(storefront.client.whatsapp)
      : "";
  const services: BookCatalogService[] = Array.isArray(storefront.catalog?.services)
    ? storefront.catalog.services.map((item) => ({
        id: item.id,
        name: item.name,
        badge: item.badge || "",
        category: item.category || "",
        duration: item.duration || "",
        price: item.price || "",
        description: item.description || "",
        features: Array.isArray(item.features) ? item.features : [],
      }))
    : [];
  const wh = storefront.contactExtras?.workingHours;
  const workingHours = wh && typeof wh === "object" ? wh : null;
  const isLodging =
    typeof storefront.contactExtras?.isLodging === "boolean"
      ? storefront.contactExtras.isLodging
      : isLodgingTenant({
          tenantType: storefront.client.type,
          storefrontKind: storefront.catalog?.kind,
        });
  const bookingEnabled = storefront.contactExtras?.bookingEnabled !== false;
  const resolvedTheme =
    storefront.resolvedTheme ||
    resolveTenantTheme({
      theme: storefront.theme ?? storefront.appearance?.theme,
      customThemes: storefront.appearance?.customThemes,
      forceId: storefront.appearance?.resolvedTheme,
      activeCustomTheme: storefront.appearance?.customTheme,
    });
  const accentColor = resolvedTheme.hasBrandColors
    ? resolvedTheme.primaryColor
    : storefront.appearance?.themeKind === "custom" &&
        typeof storefront.appearance?.customTheme?.accentColor === "string" &&
        storefront.appearance.customTheme.accentColor.trim()
      ? storefront.appearance.customTheme.accentColor.trim()
      : undefined;

  return {
    slug: normalizedSlug,
    name,
    logo,
    tagline,
    whatsapp,
    services,
    translations: storefront.translations,
    workingHours,
    isLodging,
    bookingEnabled,
    whatsappEnabled,
    ...(accentColor ? { accentColor } : {}),
    ...(storefront.theme ? { theme: storefront.theme } : {}),
    resolvedTheme,
    darkModeEnabled: storefront.appearance?.darkModeEnabled !== false,
  };
}

export interface ResolvedBookHeaderCopy {
  tenantName: string;
  hasTenantDisplayName: boolean;
  tenantTagline: string;
}

/**
 * Resolves the localized tenant name and subtitle shown on /book.
 * - Uses the tenant's real name (with manual per-locale override when provided).
 * - Never flashes a raw tenant slug (e.g. "asl") when real name data is absent.
 * - Never substitutes hospitality or lodging wording when a tenant has no tagline.
 */
export function resolveBookHeaderCopy(input: {
  rawTenantName: string;
  rawTenantTagline: string;
  tenantSlug: string;
  locale: Locale;
  translations?: TenantTranslations;
  brandName: string;
  bookingTitle: string;
}): ResolvedBookHeaderCopy {
  const enTr = getTenantTranslationEntry(input.translations, input.locale);
  const cleanPrimaryName = normalizeTenantDisplayName(input.tenantSlug, input.rawTenantName);
  const cleanEnName = typeof enTr?.name === "string" ? enTr.name.trim() : "";
  const hasTenantDisplayName = Boolean(cleanPrimaryName || cleanEnName);

  const tenantName = hasTenantDisplayName
    ? resolveMerchantText(cleanPrimaryName || cleanEnName, input.locale, cleanEnName || undefined)
    : input.tenantSlug
      ? input.bookingTitle
      : input.brandName;

  const tenantTagline = resolveMerchantText(
    input.rawTenantTagline,
    input.locale,
    enTr?.tagline
  ).trim();

  return {
    tenantName,
    hasTenantDisplayName,
    tenantTagline,
  };
}
