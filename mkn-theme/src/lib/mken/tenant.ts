import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_CLIENTS } from "@/data/default-clients";
import type { ClientRecord, ClientType, SocialLinks } from "@/types/database";
import { isStaleSeedLogo, logoValidationError, publicBrandSrc } from "@/lib/mken/logo-crop";
import { resolveValidCoordinates } from "@/lib/mken/location-resolver";
import { canonicalTenantSlug } from "@/lib/mken/tenant-slug";
import { publicHeroSrc, publicStoreName } from "@/lib/mken/public-name";
import { readCommercialRegistry } from "@/lib/mken/commercial-registry";

/**
 * Bridge to the existing مكّن tenant model: one row per tenant in
 * `mken_saas_clients`, with all site settings inside `config_data` (JSONB).
 * The legacy admin panel reads the same shape, so both stay in sync.
 */

export const TENANT_TABLE = "mken_saas_clients";

/** Reserved row for the public mken.live overlay theme. Hidden from tenant lists. */
export const PLATFORM_SLUG = "_mken_platform";

export const OCCASION_IDS = [
  "none",
  "ramadan",
  "eid_fitr",
  "eid_adha",
  "national_day",
  "founding_day",
  "flag_day",
  "back_to_school",
  "white_friday",
] as const;

export function isPlatformSlug(slug: string | undefined | null): boolean {
  return slug === PLATFORM_SLUG;
}

export { canonicalTenantSlug } from "@/lib/mken/tenant-slug";

export function isOccasionTheme(value: unknown): value is string {
  return typeof value === "string" && (OCCASION_IDS as readonly string[]).includes(value);
}

interface Toggle {
  enabled?: boolean;
  value?: string;
}

export interface MkenConfig {
  brand?: { name?: string; tagline?: string; logo?: string; description?: string };
  phone?: string;
  social?: Record<string, Toggle>;
  emails?: Record<string, Toggle>;
  heroImage?: string;
  featuredActivity?: string;
  locationConfig?: import("@/types/database").TenantLocationConfig;
  serviceArea?: {
    enabled?: boolean;
    displayOnHomepage?: boolean;
    city?: string;
    center?: { lat?: number; lng?: number };
    radiusKm?: number;
    coverageNote?: string;
    showAsFullCity?: boolean;
  };
  /**
   * Storefront theme mode (light/dark) and brand colors. Legacy string values
   * (ocean/terracotta/slate) are safely normalized when read.
   */
  theme?: import("@/lib/mken/theme").TenantThemeConfig | string;
  /**
   * Occasion theme + promo, as already stored by مكّن.
   */
  occasionPack?: {
    enabled?: boolean;
    forceId?: string;
    mode?: "manual" | "seasonal";
    schedule?: { id: string; start: string; end: string }[];
    promo?: { code?: string; text?: string };
  };
  customThemes?: {
    id: string;
    name: string;
    accentColor: string;
    badgeBg: string;
    bgGradient: string;
  }[];
  interfaceCopy?: {
    servicesHeading?: string;
    servicesIntro?: string;
    servicesFooter?: string;
  };
  colorScheme?: {
    darkEnabled?: boolean;
  };
  i18n?: import("@/lib/i18n").TenantI18nConfig;
  translations?: import("@/lib/i18n").TenantTranslations;
  hospitality?: {
    vatRegistered?: boolean;
    pricesIncludeVat?: boolean;
    cancellationPolicyAr?: string;
    cancellationPolicyEn?: string;
    checkinTime?: string;
    checkoutTime?: string;
  };
    ads?: {
    primary?: {
      enabled?: boolean;
      title?: string;
      text?: string;
      image?: string;
      ctaLabel?: string;
      ctaHref?: string;
      couponCode?: string;
      startDate?: string;
      endDate?: string;
    };
    secondary?: {
      id: string;
      enabled?: boolean;
      title?: string;
      text?: string;
      image?: string;
      href?: string;
      features?: string[];
      badge?: string;
      price?: string;
      ctaLabel?: string;
      startDate?: string;
      endDate?: string;
    }[];
  };
  /** Monthly Geo-Grid + daily ad-copy usage keyed by Asia/Riyadh calendar. */
  localGrowth?: { geoMonth?: string; geoUsed?: number; genDay?: string; genUsed?: number };
  /** Per-tenant Meta placement. Token stays in Vercel env (META_ADS_ACCESS_TOKEN). */
  adsMeta?: {
    adAccountId?: string;
    pageId?: string;
    pixelId?: string;
    igUserId?: string;
    igUsername?: string;
  };
  /** Cached Google Business Profile locations. Tokens stay in dedicated columns. */
  gbp?: {
    fetchedAt?: string;
    locations?: {
      id: string;
      title: string;
      websiteUri?: string;
      newReviewUrl?: string;
      mapsUri?: string;
      city?: string;
      placeId?: string;
    }[];
  };
  /** Per-tenant Google Ads customer. OAuth refresh token is a dedicated column, never returned to the browser. */
  adsGoogle?: {
    customerId?: string;
    loginCustomerId?: string;
    descriptiveName?: string;
    pendingAccounts?: {
      customerId: string;
      name: string;
      manager: boolean;
      testAccount: boolean;
      currency: string;
      loginCustomerId: string;
    }[];
  };
  /** Same shape as js/services-store.js `config.subscription`. */
  subscription?: {
    tier?: string;
    customFeatures?: {
      hasBooking?: boolean;
      hasWhatsApp?: boolean;
      hasCommerce?: boolean;
      hasInvoices?: boolean;
      hasCustomDomain?: boolean;
    };
    pricing?: {
      currency?: string;
      monthly?: number;
      yearly?: number;
      customDomainYear?: number;
      addOns?: Record<string, number>;
    };
  };
  /** Inbound Magic Preview. Never store Places reviews/photos/addresses here. */
  preview?: {
    claimStatus?: "unclaimed" | "pending" | "claimed";
    placeId?: string;
    expiresAt?: string;
    otpHash?: string;
    otpExpiresAt?: string;
  };
  location?: string;
  subtitle?: string;
  /** Official CR trade name (اسم السجل التجاري) for the public footer. */
  commercialRegistryName?: string;
  /** Official CR number (رقم السجل التجاري) for the public footer. */
  commercialRegistryNumber?: string;
  rating?: string;
  reviewsCount?: string;
  demoNotice?: string;
  adminEmail?: string;
  adminPasswordHash?: string;
  passwordSetupInvite?: {
    tokenHash: string;
    email: string;
    expiresAt: string;
    createdAt: string;
    createdBy?: string;
  };
  passwordSetAt?: string;
  /** Five public site pages, enable flags, and custom nav labels. See lib/mken/pages.ts */
  pages?: unknown;
  /** Tenant-only catalog rows (not in the global services.json). */
  customServices?: unknown;
  /** Public Google Maps listing URL (maps.app.goo.gl or maps.google.com). */
  mapsUrl?: string;
  booking?: {
    enabled?: boolean;
    mode?: string;
    /** Whether the storefront displays the live Open/Closed now badge. Unset defaults OFF for lodging and ON for others. */
    showOpenStatus?: boolean;
    workingHours?: import("@/lib/mken/booking-slots").TenantWorkingHoursConfig;
    [key: string]: unknown;
  };
  /** Per-merchant delivery integrations (e.g. Ronaq Al-Khayal). Secrets stay encrypted server-side. */
  delivery?: {
    ronaq?: unknown;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface TenantRow {
  tenant_slug: string;
  business_name?: string | null;
  type?: string | null;
  email?: string | null;
  phone?: string | null;
  owner_id?: string | null;
  subscription_status?: string | null;
  subscription_start?: string | null;
  subscription_end?: string | null;
  config_data?: MkenConfig | null;
  created_at?: string | null;
}

function cleanEnv(value: string | undefined): string {
  if (!value || value === "undefined") return "";
  return value.trim().replace(/^['"]|['"]$/g, "");
}

function firstEnv(...values: Array<string | undefined>): string {
  for (const value of values) {
    const cleaned = cleanEnv(value);
    if (cleaned) return cleaned;
  }
  return "";
}

/**
 * Service-role client for tenant reads/writes. `mken_saas_clients` is locked
 * to `service_role` only; never fall back to anon keys here.
 *
 * Next inlines `process.env.NAME` only when the name is a string literal.
 * Dynamic `process.env[name]` is empty on Vercel even if the var is set.
 */
export function getTenantDb(): SupabaseClient | null {
  return getServiceRoleDb();
}

/** Service-role only — bypasses RLS. Use for server writes the anon key cannot perform. */
export function getServiceRoleDb(): SupabaseClient | null {
  const url = firstEnv(process.env.SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_URL);
  const key = firstEnv(process.env.SUPABASE_SERVICE_ROLE_KEY, process.env.SUPABASE_SERVICE_KEY);
  if (!url || !key) return null;
  try {
    return createClient(url, key, { auth: { persistSession: false } });
  } catch {
    return null;
  }
}

  const ACTIVITY_TYPES: Record<string, ClientType> = {
  hotels: "hotel",
  "barber-salon": "salon",
  "womens-salon": "salon",
  salon: "salon",
  commerce: "other",
  restaurant: "restaurant",
  restaurants: "restaurant",
  cafe: "cafe",
  cafes: "cafe",
};

const VALID_CLIENT_TYPES = new Set<ClientType>(["hotel", "salon", "restaurant", "cafe", "other", "commerce"]);

function toClientType(activity?: string): ClientType {
  return (activity && ACTIVITY_TYPES[activity]) || "other";
}

function resolveClientType(
  activity?: string,
  rowType?: string | null,
  seedType?: ClientType
): ClientType {
  const fromActivity = toClientType(activity);
  if (fromActivity !== "other") return fromActivity;
  const normalizedRow = typeof rowType === "string" ? rowType.trim().toLowerCase() : "";
  if (VALID_CLIENT_TYPES.has(normalizedRow as ClientType) && normalizedRow !== "other") {
    return normalizedRow as ClientType;
  }
  return seedType || "other";
}

function customThemesFromConfig(
  config: MkenConfig,
  slug: string
): { id: string; name: string; accentColor: string }[] {
  const raw = config.customThemes;
  const themes: { id: string; name: string; accentColor: string }[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const id = typeof item.id === "string" ? item.id.trim() : "";
      const name = typeof item.name === "string" ? item.name.trim() : "";
      const accentColor = typeof item.accentColor === "string" ? item.accentColor : "";
      if (!id || !name) continue;
      themes.push({ id, name, accentColor: accentColor || "#c2410c" });
    }
  }
  if (
    slug === "rewa" &&
    !themes.some((theme) => theme.id === "custom-rewa" || theme.name.includes("رواء"))
  ) {
    themes.unshift({ id: "custom-rewa", name: "هوية رواء", accentColor: "#1A3F66" });
  }
  if (
    slug === "rewaq" &&
    !themes.some((theme) => theme.id === "custom-rewaq" || theme.name.includes("رواق ريزدنت"))
  ) {
    themes.unshift({ id: "custom-rewaq", name: "هوية رواق ريزدنت", accentColor: "#7A4E2D" });
  }
  return themes;
}

function socialHref(platformId: string, rawValue: string): string {
  const value = (rawValue || "").trim();
  if (!value) return "";
  if (/^https?:\/\//i.test(value)) return value;
  const handle = value.replace(/^@+/, "");
  switch (platformId) {
    case "whatsapp": {
      let digits = value.replace(/\D/g, "");
      if (digits.startsWith("00966")) digits = digits.slice(2);
      else if (digits.startsWith("0")) digits = `966${digits.slice(1)}`;
      else if (digits.length === 9) digits = `966${digits}`;
      return digits ? `https://wa.me/${digits}` : "";
    }
    case "instagram":
      return `https://instagram.com/${encodeURIComponent(handle)}`;
    case "twitter":
    case "x":
      return `https://x.com/${encodeURIComponent(handle)}`;
    case "facebook":
      return `https://facebook.com/${encodeURIComponent(handle)}`;
    case "tiktok":
      return `https://www.tiktok.com/@${encodeURIComponent(handle)}`;
    case "snapchat":
      return `https://www.snapchat.com/add/${encodeURIComponent(handle)}`;
    case "telegram":
      return `https://t.me/${encodeURIComponent(handle)}`;
    case "youtube": {
      if (/^(channel|c|user)\//i.test(handle)) return `https://www.youtube.com/${handle}`;
      return `https://www.youtube.com/@${encodeURIComponent(handle)}`;
    }
    case "linkedin": {
      if (/^(in|company)\//i.test(value)) {
        return `https://www.linkedin.com/${value.replace(/^\/+/, "")}`;
      }
      return `https://www.linkedin.com/in/${encodeURIComponent(handle)}`;
    }
    case "pinterest":
      return `https://www.pinterest.com/${encodeURIComponent(handle)}`;
    case "maps":
    case "map":
      return value;
    case "website":
      return /^https?:\/\//i.test(value) ? value : `https://${value.replace(/^\/+/, "")}`;
    case "phone":
      return `tel:${value.replace(/[^\d+]/g, "")}`;
    default:
      return "";
  }
}

function socialConfigFromLinks(links?: SocialLinks): Record<string, Toggle> {
  if (!links) return {};
  const out: Record<string, Toggle> = {};
  for (const [id, raw] of Object.entries(links)) {
    if (!raw) continue;
    const key = id === "x" ? "twitter" : id === "map" ? "maps" : id;
    out[key] = { enabled: true, value: String(raw) };
  }
  return out;
}

/** Convert `config.social` toggles into public `socialLinks` URLs.
 *  Only links explicitly enabled (`true` / `"true"` / `1`) in config are included. */
export function buildSocialLinksMap(
  socialConfig: Record<string, Toggle> | undefined
): SocialLinks {
  const links: SocialLinks = {};
  if (!socialConfig) return links;
  for (const [id, entry] of Object.entries(socialConfig)) {
    if (!entry) continue;
    const raw = typeof entry === "string" ? entry : entry.value;
    const rawEnabled = typeof entry === "string" ? undefined : (entry as { enabled?: unknown }).enabled;
    const enabled =
      typeof entry === "string"
        ? Boolean(String(raw).trim())
        : rawEnabled === true || rawEnabled === "true" || rawEnabled === 1;
    const value = typeof raw === "string" ? raw.trim() : "";
    if (!enabled || !value) continue;
    const href = socialHref(id, value);
    if (!href) continue;
    if (id === "twitter" || id === "x") {
      links.twitter = href;
      links.x = href;
    } else if (id === "maps" || id === "map") {
      links.map = href;
    } else {
      (links as Record<string, string>)[id] = href;
    }
  }
  return links;
}

export function toClientRecord(row: TenantRow): ClientRecord {
  const config: MkenConfig =
    row.config_data && typeof row.config_data === "object" && !Array.isArray(row.config_data)
      ? row.config_data
      : {};
  const brand =
    config.brand && typeof config.brand === "object" && !Array.isArray(config.brand)
      ? config.brand
      : {};
  const pack =
    config.occasionPack && typeof config.occasionPack === "object" && !Array.isArray(config.occasionPack)
      ? config.occasionPack
      : {};
  const forceId = typeof pack.forceId === "string" ? pack.forceId : "none";
  const normalizedSlug = canonicalTenantSlug(row.tenant_slug);
  const seed = DEFAULT_CLIENTS.find((client) => client.slug === normalizedSlug);
  const customThemes = customThemesFromConfig(config, row.tenant_slug);
  const cr = readCommercialRegistry(config, {
    row: row as unknown as Record<string, unknown>,
    seed,
  });

  const resolvedBusinessName = publicStoreName(
    row.tenant_slug,
    brand.name,
    row.business_name,
    seed?.name
  );
  const rawLocCandidate = config.locationConfig || seed?.locationConfig;
  const rawLoc =
    rawLocCandidate && typeof rawLocCandidate === "object" && !Array.isArray(rawLocCandidate)
      ? rawLocCandidate
      : undefined;
  const serviceAreaCoords = resolveValidCoordinates(
    config.serviceArea?.center?.lat,
    config.serviceArea?.center?.lng
  );
  const seedCoords = resolveValidCoordinates(
    seed?.locationConfig?.primaryLocation?.latitude ?? seed?.locationConfig?.primaryLocation?.lat,
    seed?.locationConfig?.primaryLocation?.longitude ?? seed?.locationConfig?.primaryLocation?.lng
  );
  const fallbackCoords = serviceAreaCoords || seedCoords;
  const fallbackMaps = config.mapsUrl || seed?.locationConfig?.primaryLocation?.googleMapsUrl;
  const rawPrimaryCoords = resolveValidCoordinates(
    rawLoc?.primaryLocation?.latitude ?? rawLoc?.primaryLocation?.lat,
    rawLoc?.primaryLocation?.longitude ?? rawLoc?.primaryLocation?.lng
  );
  const effectivePrimaryCoords = rawPrimaryCoords || fallbackCoords;
  const resolvedLocConfig = rawLoc
    ? {
        ...rawLoc,
        primaryLocation: {
          ...(rawLoc.primaryLocation && typeof rawLoc.primaryLocation === "object"
            ? rawLoc.primaryLocation
            : {}),
          city: typeof rawLoc.primaryLocation?.city === "string" ? rawLoc.primaryLocation.city : "",
          name: (!rawLoc.primaryLocation?.name || rawLoc.primaryLocation.name === "الفرع الرئيسي")
            ? resolvedBusinessName
            : rawLoc.primaryLocation.name,
          latitude: effectivePrimaryCoords?.lat,
          longitude: effectivePrimaryCoords?.lng,
          googleMapsUrl: rawLoc.primaryLocation?.googleMapsUrl || fallbackMaps,
        },
        branches: Array.isArray(rawLoc.branches)
          ? rawLoc.branches
              .filter(
                (branch): branch is NonNullable<typeof rawLoc.branches>[number] =>
                  Boolean(branch) && typeof branch === "object" && !Array.isArray(branch)
              )
              .map((branch) => {
                const branchCoords = resolveValidCoordinates(
                  branch.latitude ?? branch.lat,
                  branch.longitude ?? branch.lng
                );
                if (branchCoords) {
                  return {
                    ...branch,
                    latitude: branchCoords.lat,
                    longitude: branchCoords.lng,
                  };
                }
                if (
                  "latitude" in branch ||
                  "longitude" in branch ||
                  "lat" in branch ||
                  "lng" in branch
                ) {
                  const { latitude: _lat1, longitude: _lng1, lat: _lat2, lng: _lng2, ...rest } = branch;
                  return rest;
                }
                return branch;
              })
          : [],
      }
    : fallbackCoords || fallbackMaps
      ? {
          mode: "single" as const,
          primaryLocation: {
            name: resolvedBusinessName,
            city: config.serviceArea?.city || (typeof config.location === "string" ? config.location.split(/[-–,]/)[0]?.trim() : "") || "المدينة المنورة",
            district: typeof config.location === "string" ? config.location.split(/[-–,]/)[1]?.trim() : "",
            address: typeof config.location === "string" ? config.location : "",
            googleMapsUrl: fallbackMaps || "",
            latitude: fallbackCoords?.lat,
            longitude: fallbackCoords?.lng,
            workingHours: "السبت - الخميس: ٩:٠٠ ص - ١١:٠٠ م",
            isOpen: true,
          },
          branches: [],
          coverageRegions: [config.serviceArea?.city || "المدينة المنورة"],
        }
      : undefined;

  return {
    slug: row.tenant_slug,
    name: resolvedBusinessName,
    tagline: brand.tagline || seed?.tagline || "",
    subtitle: config.subtitle || brand.description || seed?.subtitle || "",
    type: resolveClientType(config.featuredActivity, row.type, seed?.type),
    featuredActivity:
      typeof config.featuredActivity === "string" && config.featuredActivity.trim()
        ? config.featuredActivity.trim()
        : undefined,
    enabledActivities: Array.isArray(config.enabledActivities)
      ? config.enabledActivities.filter(
          (id): id is string => typeof id === "string" && id.trim().length > 0
        )
      : undefined,
    phone: config.phone || row.phone || "",
    whatsapp: config.social?.whatsapp?.value || config.phone || row.phone || "",
    email: config.emails?.inquiries?.value || row.email || "",
    location: config.location || config.serviceArea?.city || "",
    rating: config.rating || "",
    reviewsCount: config.reviewsCount || "",
    heroImage: publicHeroSrc(row.tenant_slug, config.heroImage || seed?.heroImage || ""),
    logo:
      typeof brand.logo === "string" && brand.logo.trim()
        ? brand.logo
        : seed?.logo || "",
    commercialRegistryName: cr.commercialRegistryName,
    commercialRegistryNumber: cr.commercialRegistryNumber,
    demoNotice: config.demoNotice || "",
    claimStatus:
      config.preview?.claimStatus === "unclaimed" || config.preview?.claimStatus === "pending"
        ? config.preview.claimStatus
        : "claimed",
    adminEmail: config.adminEmail || row.email || "",
    theme: forceId.startsWith("custom-") || isOccasionTheme(forceId) ? forceId : "none",
    customThemes,
    socialLinks: buildSocialLinksMap(config.social),
    couponCode: pack.promo?.code || (config.ads?.primary as { couponCode?: string } | undefined)?.couponCode,
    discountText: pack.promo?.text || (config.ads?.primary as { text?: string } | undefined)?.text,
    promoTitle: (config.ads?.primary as { title?: string } | undefined)?.title,
    discountEnabled: pack.enabled ?? false,
    locationConfig: resolvedLocConfig,
    active: (row.subscription_status || "").toLowerCase() === "active",
    createdAt: row.subscription_start || row.created_at || "",
  };
}

/** Folds ClientRecord edits back into the legacy `config_data` shape. */
export function mergeIntoConfig(
  config: MkenConfig,
  updates: Partial<ClientRecord>
): MkenConfig {
  const next: MkenConfig = { ...config };

  if (updates.name !== undefined || updates.tagline !== undefined || updates.logo !== undefined) {
    next.brand = { ...(config.brand || {}) };
    if (updates.name !== undefined) next.brand.name = updates.name;
    if (updates.tagline !== undefined) next.brand.tagline = updates.tagline;
    if (updates.logo !== undefined) next.brand.logo = updates.logo;
  }

  if (updates.socialLinks) {
    next.social = {
      ...socialConfigFromLinks(updates.socialLinks),
      ...(config.social || {}),
      ...(next.social || {}),
    };
  }

  if (updates.whatsapp !== undefined) {
    next.social = {
      ...(next.social || config.social || {}),
      whatsapp: { enabled: true, value: updates.whatsapp },
    };
  }

  if (updates.email !== undefined) {
    next.emails = {
      ...(config.emails || {}),
      inquiries: { enabled: true, value: updates.email },
    };
  }

  if (
    updates.theme !== undefined ||
    updates.couponCode !== undefined ||
    updates.discountText !== undefined ||
    updates.promoTitle !== undefined ||
    updates.discountEnabled !== undefined
  ) {
    const pack = config.occasionPack || {};
    next.occasionPack = {
      ...pack,
      ...(updates.theme !== undefined && { forceId: updates.theme, mode: "manual" as const }),
      ...(updates.discountEnabled !== undefined && { enabled: updates.discountEnabled }),
    };
    if (updates.couponCode !== undefined || updates.discountText !== undefined) {
      next.occasionPack.promo = {
        ...(pack.promo || {}),
        ...(updates.couponCode !== undefined && { code: updates.couponCode }),
        ...(updates.discountText !== undefined && { text: updates.discountText }),
      };
    }
    const currentPrimary = (config.ads?.primary || {}) as Record<string, unknown>;
    next.ads = {
      ...(config.ads || {}),
      primary: {
        ...currentPrimary,
        ...(updates.discountEnabled !== undefined && { enabled: updates.discountEnabled }),
        ...(updates.couponCode !== undefined && { couponCode: updates.couponCode }),
        ...(updates.discountText !== undefined && { text: updates.discountText }),
        ...(updates.promoTitle !== undefined && { title: updates.promoTitle }),
      },
    };
  }

  if (updates.theme === "custom-rewa") {
    const existing = Array.isArray(next.customThemes) ? next.customThemes : [];
    if (!existing.some((theme) => theme.id === "custom-rewa")) {
      next.customThemes = [
        {
          id: "custom-rewa",
          name: "هوية رواء",
          accentColor: "#1A3F66",
          badgeBg: "#C4A35A",
          bgGradient: "#0D2136",
        },
        ...existing,
      ];
    }
  }

  if (updates.phone !== undefined) next.phone = updates.phone;
  if (updates.location !== undefined) next.location = updates.location;
  if (updates.locationConfig !== undefined) next.locationConfig = updates.locationConfig;
  if (updates.subtitle !== undefined) next.subtitle = updates.subtitle;
  if (updates.commercialRegistryName !== undefined) {
    next.commercialRegistryName = String(updates.commercialRegistryName || "").trim();
  }
  if (updates.commercialRegistryNumber !== undefined) {
    const raw = String(updates.commercialRegistryNumber || "").trim();
    const digits = raw.replace(/\D/g, "");
    next.commercialRegistryNumber = digits || raw;
  }
  if (updates.heroImage !== undefined) next.heroImage = updates.heroImage;
  if (updates.rating !== undefined) next.rating = updates.rating;
  if (updates.reviewsCount !== undefined) next.reviewsCount = updates.reviewsCount;
  if (updates.demoNotice !== undefined) next.demoNotice = updates.demoNotice;
  if (updates.adminEmail !== undefined) next.adminEmail = updates.adminEmail;

  next.updatedAt = new Date().toISOString();
  return next;
}

/** Only columns that exist on every live schema of this table. */
const TENANT_COLUMNS = "tenant_slug, config_data";
/** Preferred projection when the optional `type` column exists. */
const TENANT_COLUMNS_WITH_TYPE = "tenant_slug, type, config_data";

function isMissingColumnError(error: { message?: string; code?: string } | null | undefined): boolean {
  if (!error) return false;
  const msg = error.message || "";
  return (
    error.code === "PGRST204" ||
    error.code === "42703" ||
    /does not exist/i.test(msg) ||
    /schema cache/i.test(msg)
  );
}

const MEMORY_TENANT_CONFIG: Record<string, MkenConfig> = {};

function formatTenantWriteError(error: { code?: string; message?: string } | null): string {
  const msg = (error?.message || "").trim();
  if (/row-level security|permission denied|42501/i.test(msg)) {
    return "تعذّر الحفظ بسبب صلاحيات قاعدة البيانات. أضف SUPABASE_SERVICE_ROLE_KEY في Vercel ثم أعد النشر.";
  }
  if (/null value|not-null|23502/i.test(msg)) {
    return "تعذّر إنشاء صف المنشأة لأن حقولاً مطلوبة ناقصة في قاعدة البيانات.";
  }
  if (/duplicate|23505/i.test(msg)) {
    return "تعذّر الحفظ: تكرار معرف المنشأة أو البريد في قاعدة البيانات.";
  }
  if (msg) return `تعذّر حفظ بيانات المنشأة: ${msg.slice(0, 180)}`;
  return "تعذّر حفظ بيانات المنشأة";
}

export async function writeTenantConfig(
  slug: string,
  config: MkenConfig
): Promise<{ row?: TenantRow; error?: string }> {
  slug = canonicalTenantSlug(slug);
  MEMORY_TENANT_CONFIG[slug] = config;
  const db = getServiceRoleDb() || getTenantDb();
  if (!db) {
    return {
      row: {
        tenant_slug: slug,
        config_data: config,
        subscription_status: "active",
      },
    };
  }

  let lastError: { code?: string; message?: string } | null = null;
  const now = new Date().toISOString();
  const patches: Record<string, unknown>[] = [
    { config_data: config, updated_at: now },
    { config_data: config },
  ];

  for (const patch of patches) {
    const { data, error } = await db
      .from(TENANT_TABLE)
      .update(patch)
      .eq("tenant_slug", slug)
      .select(TENANT_COLUMNS);
    if (error) {
      lastError = error;
      if (isMissingColumnError(error)) continue;
      break;
    }
    if (data?.length) return { row: data[0] as TenantRow };
  }

  const seed = DEFAULT_CLIENTS.find((client) => client.slug === slug);
  const businessName = config.brand?.name || seed?.name || slug;
  const email = config.adminEmail || seed?.adminEmail || seed?.email || `${slug}@clients.mken.live`;
  const phone = String(config.phone || seed?.phone || "0000000000");
  const upserts: Record<string, unknown>[] = [
    {
      tenant_slug: slug,
      business_name: businessName,
      email,
      phone,
      subscription_status: "active",
      subscription_end: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
      config_data: config,
      updated_at: now,
    },
    {
      tenant_slug: slug,
      config_data: config,
      subscription_status: "active",
      updated_at: now,
    },
    { tenant_slug: slug, config_data: config, subscription_status: "active" },
    { tenant_slug: slug, config_data: config },
  ];
  for (const payload of upserts) {
    const { data, error } = await db
      .from(TENANT_TABLE)
      .upsert(payload, { onConflict: "tenant_slug" })
      .select(TENANT_COLUMNS);
    if (error) {
      lastError = error;
      if (isMissingColumnError(error)) continue;
      continue;
    }
    if (data?.length) return { row: data[0] as TenantRow };
  }

  console.error("writeTenantConfig failed", slug, lastError?.code, lastError?.message);
  return { error: formatTenantWriteError(lastError) };
}

export interface SitemapTenantRow extends TenantRow {
  claim_status?: string | null;
  updated_at?: string | null;
}

/**
 * Fetches tenant rows with status/claim columns for sitemap filtering,
 * gracefully falling back to narrower column sets if older schemas lack columns.
 */
export async function fetchSitemapTenantRows(): Promise<SitemapTenantRow[]> {
  const db = getTenantDb();
  if (!db) {
    return DEFAULT_CLIENTS.map((seed) => ({
      tenant_slug: seed.slug,
      business_name: seed.name,
      subscription_status: seed.active ? "active" : "inactive",
      claim_status: seed.claimStatus || "claimed",
      config_data: mergeIntoConfig({}, seed),
      created_at: seed.createdAt,
    }));
  }

  const selects = [
    "tenant_slug, business_name, subscription_status, subscription_end, claim_status, config_data, created_at, updated_at",
    "tenant_slug, business_name, subscription_status, subscription_end, config_data, created_at",
    TENANT_COLUMNS,
  ];

  for (const cols of selects) {
    const { data, error } = await db.from(TENANT_TABLE).select(cols);
    if (!error && Array.isArray(data)) {
      return (data as unknown as SitemapTenantRow[]).filter((row) => !isPlatformSlug(row.tenant_slug));
    }
    if (error && !isMissingColumnError(error)) break;
  }

  return DEFAULT_CLIENTS.map((seed) => ({
    tenant_slug: seed.slug,
    business_name: seed.name,
    subscription_status: seed.active ? "active" : "inactive",
    claim_status: seed.claimStatus || "claimed",
    config_data: mergeIntoConfig({}, seed),
    created_at: seed.createdAt,
  }));
}

export async function fetchTenants(): Promise<ClientRecord[] | null> {
  const db = getTenantDb();
  if (!db) {
    return DEFAULT_CLIENTS.map((seed) => {
      const mem = MEMORY_TENANT_CONFIG[seed.slug];
      if (mem) {
        return toClientRecord({
          tenant_slug: seed.slug,
          config_data: mem,
          subscription_status: "active",
        });
      }
      return seed;
    });
  }

  try {
    const { data, error } = await db.from(TENANT_TABLE).select(TENANT_COLUMNS);
    if (error || !data) {
      return DEFAULT_CLIENTS;
    }
    const out: ClientRecord[] = [];
    for (const row of data as TenantRow[]) {
      if (!row || typeof row.tenant_slug !== "string" || !row.tenant_slug.trim()) continue;
      if (isPlatformSlug(row.tenant_slug)) continue;
      try {
        out.push(toClientRecord(row));
      } catch (rowErr) {
        console.error("toClientRecord skipped malformed row", row.tenant_slug, rowErr);
      }
    }
    return out;
  } catch (err) {
    console.error("fetchTenants failed", err);
    return DEFAULT_CLIENTS;
  }
}

export async function fetchTenantRow(slug: string): Promise<TenantRow | null> {
  const result = await fetchTenantRowResult(slug);
  return result.row ?? null;
}

export async function fetchTenantRowResult(
  slug: string
): Promise<{ row?: TenantRow; error?: string }> {
  slug = canonicalTenantSlug(slug);
  const mem = MEMORY_TENANT_CONFIG[slug];
  const db = getTenantDb();
  if (!db) {
    if (mem) {
      return { row: { tenant_slug: slug, config_data: mem, subscription_status: "active" } };
    }
    const seed = DEFAULT_CLIENTS.find((c) => c.slug === slug);
    if (seed) {
      return {
        row: {
          tenant_slug: slug,
          type: seed.type,
          config_data: mergeIntoConfig({}, seed),
          subscription_status: "active",
        },
      };
    }
    return {};
  }

  let data: unknown = null;
  let error: { message?: string; code?: string } | null = null;
  try {
    const res = await db
      .from(TENANT_TABLE)
      .select(TENANT_COLUMNS_WITH_TYPE)
      .eq("tenant_slug", slug)
      .maybeSingle();
    if (res.error && isMissingColumnError(res.error)) {
      const fallbackRes = await db
        .from(TENANT_TABLE)
        .select(TENANT_COLUMNS)
        .eq("tenant_slug", slug)
        .maybeSingle();
      data = fallbackRes.data;
      error = fallbackRes.error;
    } else {
      data = res.data;
      error = res.error;
    }
  } catch (err) {
    error = { message: err instanceof Error ? err.message : String(err) };
  }

  if (error) {
    if (mem) return { row: { tenant_slug: slug, config_data: mem, subscription_status: "active" } };
    const seed = DEFAULT_CLIENTS.find((c) => c.slug === slug);
    if (seed) {
      return {
        row: {
          tenant_slug: slug,
          type: seed.type,
          config_data: mergeIntoConfig({}, seed),
          subscription_status: "active",
        },
      };
    }
    return { error: error.message || "supabase_error" };
  }
  if (!data) {
    if (mem) return { row: { tenant_slug: slug, config_data: mem, subscription_status: "active" } };
    const seed = DEFAULT_CLIENTS.find((c) => c.slug === slug);
    if (seed) {
      return {
        row: {
          tenant_slug: slug,
          type: seed.type,
          config_data: mergeIntoConfig({}, seed),
          subscription_status: "active",
        },
      };
    }
    return {};
  }
  return { row: data as TenantRow };
}

export async function ensureTenantRow(slug: string): Promise<{ row?: TenantRow; error?: string }> {
  const existing = await fetchTenantRowResult(slug);
  if (existing.row) return { row: existing.row };

  const seed = DEFAULT_CLIENTS.find((client) => client.slug === slug);
  const config: MkenConfig = seed
    ? mergeIntoConfig({}, seed)
    : {
        brand: { name: slug, tagline: "", logo: "" },
        phone: "",
        social: {},
        emails: {},
      };
  MEMORY_TENANT_CONFIG[slug] = config;

  const db = getTenantDb();
  if (!db) {
    return { row: { tenant_slug: slug, config_data: config, subscription_status: "active" } };
  }

  const payloads: Record<string, unknown>[] = [
    {
      tenant_slug: slug,
      email: seed?.adminEmail || seed?.email || "",
      phone: seed?.phone || "",
      subscription_status: seed?.active === false ? "inactive" : "active",
      config_data: config,
    },
    { tenant_slug: slug, config_data: config },
  ];

  for (const payload of payloads) {
    const { error } = await db.from(TENANT_TABLE).insert(payload);
    if (!error) {
      const created = await fetchTenantRowResult(slug);
      if (created.row) return { row: created.row };
    }
  }

  return { row: { tenant_slug: slug, config_data: config, subscription_status: "active" } };
}

export async function updateTenant(
  slug: string,
  updates: Partial<ClientRecord>
): Promise<{ client?: ClientRecord; error?: string }> {
  if (isPlatformSlug(slug)) return { error: "المنشأة غير موجودة" };

  const ensured = await ensureTenantRow(slug);
  if (ensured.error || !ensured.row) return { error: ensured.error || "المنشأة غير موجودة" };

  const written = await writeTenantConfig(slug, mergeIntoConfig(ensured.row.config_data || {}, updates));
  if (written.error || !written.row) return { error: written.error || "تعذّر حفظ التغييرات" };
  return { client: toClientRecord(written.row) };
}

export async function findTenantByAdminEmail(email: string): Promise<TenantRow | null> {
  const db = getTenantDb();
  if (!db) return null;

  const { data } = await db
    .from(TENANT_TABLE)
    .select(TENANT_COLUMNS)
    .or(`email.ilike.${email},config_data->>adminEmail.ilike.${email}`)
    .limit(1);

  const row = data?.length ? (data[0] as TenantRow) : null;
  if (row && isPlatformSlug(row.tenant_slug)) return null;
  return row;
}

export async function findTenantByOwnerId(ownerId: string): Promise<TenantRow | null> {
  const db = getTenantDb();
  if (!db || !/^[0-9a-f-]{36}$/i.test(ownerId)) return null;

  const { data, error } = await db
    .from(TENANT_TABLE)
    .select(TENANT_COLUMNS)
    .eq("owner_id", ownerId)
    .limit(1)
    .maybeSingle();

  if (error || !data) return null;
  const row = data as TenantRow;
  if (isPlatformSlug(row.tenant_slug)) return null;
  return row;
}

export async function fetchPlatformOccasion(): Promise<string | null> {
  const row = await fetchTenantRow(PLATFORM_SLUG);
  const theme = row?.config_data?.occasionPack?.forceId;
  return isOccasionTheme(theme) ? theme : null;
}

export async function fetchPlatformBrand(): Promise<{ theme: string; logo: string }> {
  const row = await fetchTenantRow(PLATFORM_SLUG);
  const theme = row?.config_data?.occasionPack?.forceId;
  const logo = typeof row?.config_data?.brand?.logo === "string" ? row.config_data.brand.logo : "";
  return {
    theme: isOccasionTheme(theme) ? theme : "none",
    logo: !logo.trim() || isStaleSeedLogo(logo) ? publicBrandSrc("mken.png") : logo.trim(),
  };
}

export async function upsertPlatformLogo(logo: string): Promise<{ logo?: string; error?: string }> {
  const invalid = logoValidationError(logo);
  if (invalid) return { error: invalid };

  const db = getTenantDb();
  const row = await fetchTenantRow(PLATFORM_SLUG);
  const config: MkenConfig = {
    ...(row?.config_data || {}),
    brand: { ...(row?.config_data?.brand || {}), logo },
  };
  MEMORY_TENANT_CONFIG[PLATFORM_SLUG] = config;

  if (!db) return { logo };

  if (row) {
    const { data, error } = await db
      .from(TENANT_TABLE)
      .update({ config_data: config, updated_at: new Date().toISOString() })
      .eq("tenant_slug", PLATFORM_SLUG)
      .select("tenant_slug");
    if (error) {
      await db.from(TENANT_TABLE).update({ config_data: config }).eq("tenant_slug", PLATFORM_SLUG);
    } else if (!data?.length) {
      const { error: insertError } = await db.from(TENANT_TABLE).insert({
        tenant_slug: PLATFORM_SLUG,
        business_name: "منصة مكّن",
        subscription_status: "internal",
        config_data: config,
      });
      if (insertError) return { logo };
    }
    return { logo };
  }

  const { error } = await db.from(TENANT_TABLE).insert({
    tenant_slug: PLATFORM_SLUG,
    business_name: "منصة مكّن",
    subscription_status: "internal",
    config_data: config,
  });
  if (error) return { logo };
  return { logo };
}

export async function upsertPlatformOccasion(
  theme: string
): Promise<{ theme?: string; error?: string }> {
  if (!isOccasionTheme(theme)) return { error: "ثيم غير صالح" };

  const db = getTenantDb();
  if (!db) return { error: "قاعدة البيانات غير مهيأة على الخادم" };

  const row = await fetchTenantRow(PLATFORM_SLUG);
  const config = mergeIntoConfig(row?.config_data || {}, { theme });

  if (row) {
    const { data, error } = await db
      .from(TENANT_TABLE)
      .update({ config_data: config, updated_at: new Date().toISOString() })
      .eq("tenant_slug", PLATFORM_SLUG)
      .select("tenant_slug");
    if (error) return { error: error.message };
    if (!data?.length) return { error: "تعذّر حفظ الثيم" };
    return { theme };
  }

  const { error } = await db.from(TENANT_TABLE).insert({
    tenant_slug: PLATFORM_SLUG,
    business_name: "منصة مكّن",
    subscription_status: "internal",
    config_data: config,
  });
  if (error) return { error: error.message };
  return { theme };
}
