import {
  ensureTenantRow,
  mergeIntoConfig,
  writeTenantConfig,
  type MkenConfig,
} from "@/lib/mken/tenant";
import { DEFAULT_CLIENTS } from "@/data/default-clients";
import { logoValidationError } from "@/lib/mken/logo-crop";
import { applyAlmahrusaDefaults } from "@/lib/mken/almahrusa-content";
import { applyRewaqDefaults } from "@/lib/mken/rewaq-content";
import { applyRewaDefaults } from "@/lib/mken/rewa-content";
import type { TenantLocationConfig, TenantBranch, LocationMode } from "@/types/database";
import { normalizeTenantI18n } from "@/lib/i18n/resolve";
import { sanitizeTenantTranslations } from "@/lib/i18n/tenant-content";
import type { TenantI18nConfig, TenantTranslations } from "@/lib/i18n/config";
import {
  normalizeWorkingHours,
  resolveBookingEnabled,
  resolveShowOpenStatus,
  validateWorkingHours,
  type TenantWorkingHoursConfig,
} from "@/lib/mken/booking-slots";
import {
  resolveShowLocation,
  resolveValidCoordinates,
} from "@/lib/mken/location-resolver";
import {
  mergeTenantTheme,
  normalizeTenantTheme,
  validateTenantThemeUpdate,
  type TenantThemeConfig,
} from "@/lib/mken/theme";
import {
  readCommercialRegistry,
  type CommercialRegistrySeed,
} from "@/lib/mken/commercial-registry";

/**
 * Tenant identity settings stored in `config_data`: brand, phone, social
 * handles, contact emails and the service area. Field names, normalisation and
 * link building mirror js/services-store.js + js/social-catalog.js so the
 * legacy site renders the values written here without any adaptation.
 */

export interface SocialPlatform {
  id: string;
  name: string;
  icon: string;
  placeholder: string;
  hint: string;
  inputMode?: "tel" | "text";
}

export const SOCIAL_PLATFORMS: SocialPlatform[] = [
  { id: "whatsapp", name: "واتساب", icon: "💬", placeholder: "966148462524", hint: "رقم الواتساب بصيغة دولية بدون + أو صفر (جوال أو هاتف ثابت)", inputMode: "tel" },
  { id: "instagram", name: "إنستغرام", icon: "📷", placeholder: "mkenalkhayal", hint: "اسم المستخدم فقط أو الرابط الكامل" },
  { id: "twitter", name: "إكس (تويتر)", icon: "𝕏", placeholder: "mkenalkhayal", hint: "اسم المستخدم فقط أو الرابط الكامل" },
  { id: "facebook", name: "فيسبوك", icon: "👤", placeholder: "mkenalkhayal", hint: "اسم الصفحة أو الرابط الكامل" },
  { id: "tiktok", name: "تيك توك", icon: "🎵", placeholder: "mkenalkhayal", hint: "اسم المستخدم مع أو بدون @" },
  { id: "snapchat", name: "سناب شات", icon: "👻", placeholder: "mkenalkhayal", hint: "اسم المستخدم فقط" },
  { id: "telegram", name: "تيليجرام", icon: "✈️", placeholder: "mkenalkhayal", hint: "اسم المستخدم مع أو بدون @" },
  { id: "youtube", name: "يوتيوب", icon: "▶️", placeholder: "@mkenalkhayal", hint: "اسم القناة أو الرابط الكامل" },
  { id: "linkedin", name: "لينكدإن", icon: "💼", placeholder: "company/mkenalkhayal", hint: "in/username أو company/name أو الرابط الكامل" },
];

export interface EmailType {
  id: string;
  name: string;
  icon: string;
  placeholder: string;
  hint: string;
}

export const EMAIL_TYPES: EmailType[] = [
  { id: "inquiries", name: "الاستفسارات", icon: "✉️", placeholder: "info@mken.live", hint: "استفسارات عامة وطلبات معلومات" },
  { id: "sales", name: "المبيعات", icon: "🛒", placeholder: "sales@mken.live", hint: "عروض الأسعار والخدمات التجارية" },
  { id: "support", name: "خدمة العملاء", icon: "🎧", placeholder: "CS@mken.live", hint: "متابعة الطلبات والدعم الفني" },
];

export interface Toggle {
  enabled: boolean;
  value: string;
}

export interface ServiceArea {
  enabled: boolean;
  displayOnHomepage: boolean;
  city: string;
  center: { lat: number; lng: number };
  radiusKm: number;
  coverageNote: string;
  showAsFullCity: boolean;
}

export interface TenantSettings {
  brand: { name: string; tagline: string; logo: string };
  phone: string;
  heroImage: string;
  commercialRegistryName: string;
  commercialRegistryNumber: string;
  social: Record<string, Toggle>;
  emails: Record<string, Toggle>;
  serviceArea: ServiceArea;
  locationConfig: TenantLocationConfig;
  /** Explicit override stored at `config_data.pages.home.showLocation` (`undefined` = automatic). */
  showLocation?: boolean | null;
  /** Effective location/map visibility after applying automatic detection when unset. */
  effectiveShowLocation: boolean;
  /** What automatic mode evaluates to for this tenant (used when resetting to automatic). */
  autoShowLocation: boolean;
  /** Storefront booking toggle stored at `config_data.booking.enabled` (defaults to `true`). */
  bookingEnabled: boolean;
  bookingWorkingHours?: TenantWorkingHoursConfig;
  /** Explicit override stored at `config_data.booking.showOpenStatus` (`undefined` when using default). */
  bookingShowOpenStatus?: boolean | null;
  /** Effective state after applying tenant-type defaults (OFF for lodging, ON for others). */
  effectiveShowOpenStatus: boolean;
  /** Whether this tenant is detected as hotel/lodging. */
  isLodging: boolean;
  /** Storefront theme mode (light/dark) and custom brand colors stored at `config_data.theme`. */
  theme: TenantThemeConfig;
  i18n: TenantI18nConfig;
  translations?: TenantTranslations;
  updatedAt: string;
}

const DEFAULT_SERVICE_AREA: ServiceArea = {
  enabled: true,
  displayOnHomepage: true,
  city: "جدة",
  center: { lat: 21.485811, lng: 39.192505 },
  radiusKm: 25,
  coverageNote: "نصل إلى جميع أحياء جدة خلال ساعتين",
  showAsFullCity: true,
};

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value.trim() : fallback;
}

export function isSocialToggleEnabled(rawEntry: unknown): boolean {
  if (typeof rawEntry === "string") {
    return Boolean(str(rawEntry));
  }
  const entry = (rawEntry || {}) as { enabled?: unknown };
  return (
    entry.enabled === true ||
    entry.enabled === "true" ||
    entry.enabled === 1
  );
}

export function resolveWhatsappEnabled(
  config: Pick<MkenConfig, "social"> | null | undefined
): boolean {
  const social = config?.social as Record<string, unknown> | undefined;
  return isSocialToggleEnabled(social?.whatsapp);
}

function toggleMap(raw: unknown, ids: string[]): Record<string, Toggle> {
  const incoming = (raw || {}) as Record<string, unknown>;
  const out: Record<string, Toggle> = {};
  for (const id of ids) {
    const rawEntry = incoming[id];
    if (typeof rawEntry === "string") {
      const value = str(rawEntry);
      out[id] = { enabled: Boolean(value), value };
      continue;
    }
    const entry = (rawEntry || {}) as { enabled?: unknown; value?: unknown };
    out[id] = { enabled: isSocialToggleEnabled(entry), value: str(entry.value) };
  }
  return out;
}

export function digitsOnly(value: string): string {
  return (value || "").replace(/\D/g, "");
}

function stripAt(value: string): string {
  return (value || "").trim().replace(/^@+/, "");
}

/** Mirrors MkenSocialCatalog.buildUrl so previews match the public site. */
export function buildSocialUrl(platformId: string, rawValue: string): string {
  const value = (rawValue || "").trim();
  if (!value) return "";
  if (/^https?:\/\//i.test(value)) return value;

  switch (platformId) {
    case "whatsapp": {
      let digits = digitsOnly(value);
      if (digits.startsWith("00966")) digits = digits.slice(2);
      else if (digits.startsWith("0")) digits = `966${digits.slice(1)}`;
      else if (digits.length === 9) digits = `966${digits}`;
      return digits ? `https://wa.me/${digits}` : "";
    }
    case "instagram":
      return `https://instagram.com/${encodeURIComponent(stripAt(value))}`;
    case "twitter":
      return `https://x.com/${encodeURIComponent(stripAt(value))}`;
    case "facebook":
      return `https://facebook.com/${encodeURIComponent(stripAt(value))}`;
    case "tiktok":
      return `https://www.tiktok.com/@${encodeURIComponent(stripAt(value))}`;
    case "snapchat":
      return `https://www.snapchat.com/add/${encodeURIComponent(stripAt(value))}`;
    case "telegram":
      return `https://t.me/${encodeURIComponent(stripAt(value))}`;
    case "youtube": {
      const handle = stripAt(value);
      if (/^(channel|c|user)\//i.test(handle)) return `https://www.youtube.com/${handle}`;
      return `https://www.youtube.com/@${encodeURIComponent(handle)}`;
    }
    case "linkedin": {
      if (/^(in|company)\//i.test(value)) {
        return `https://www.linkedin.com/${value.replace(/^\/+/, "")}`;
      }
      return `https://www.linkedin.com/in/${encodeURIComponent(stripAt(value))}`;
    }
    default:
      return "";
  }
}

export function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test((value || "").trim());
}

function normalizeServiceArea(raw: unknown): ServiceArea {
  const incoming = (raw || {}) as Record<string, unknown>;
  const center = (incoming.center || {}) as { lat?: unknown; lng?: unknown };
  const lat = Number(center.lat);
  const lng = Number(center.lng);
  const radius = Number(incoming.radiusKm);

  return {
    enabled: incoming.enabled !== false,
    displayOnHomepage: incoming.displayOnHomepage !== false,
    city: str(incoming.city, DEFAULT_SERVICE_AREA.city) || DEFAULT_SERVICE_AREA.city,
    center: {
      lat: Number.isFinite(lat) ? lat : DEFAULT_SERVICE_AREA.center.lat,
      lng: Number.isFinite(lng) ? lng : DEFAULT_SERVICE_AREA.center.lng,
    },
    radiusKm: Number.isFinite(radius) && radius > 0 ? Math.min(500, radius) : DEFAULT_SERVICE_AREA.radiusKm,
    coverageNote: str(incoming.coverageNote),
    showAsFullCity: incoming.showAsFullCity !== false,
  };
}

export function normalizeLocationConfig(raw: unknown, fallbackCity = "الرياض", fallbackBusinessName = ""): TenantLocationConfig {
  const incoming = (raw || {}) as Partial<TenantLocationConfig>;
  const mode: LocationMode =
    incoming.mode === "multiple" || incoming.mode === "coverage" || incoming.mode === "single"
      ? incoming.mode
      : "single";

  const defaultName = fallbackBusinessName.trim() || "الفرع الرئيسي";
  const primary = incoming.primaryLocation || {
    name: defaultName,
    city: fallbackCity,
    district: "",
    address: "",
    googleMapsUrl: "",
    workingHours: "09:00 ص - 10:00 م",
    isOpen: true,
  };

  const branches: TenantBranch[] = Array.isArray(incoming.branches)
    ? incoming.branches.map((b, idx) => {
        const coords = resolveValidCoordinates(b.latitude ?? b.lat, b.longitude ?? b.lng);
        return {
          id: b.id || `branch-${idx + 1}`,
          name: str(b.name, `فرع ${idx + 1}`),
          city: str(b.city, fallbackCity),
          district: str(b.district),
          address: str(b.address),
          googleMapsUrl: str(b.googleMapsUrl),
          latitude: coords?.lat,
          longitude: coords?.lng,
          placeId: str(b.placeId),
          phone: str(b.phone),
          whatsapp: str(b.whatsapp),
          workingHours: str(b.workingHours, "09:00 ص - 10:00 م"),
          isOpen: b.isOpen !== false,
          isMain: Boolean(b.isMain || idx === 0),
        };
      })
    : [];

  const coverageRegions = Array.isArray(incoming.coverageRegions)
    ? incoming.coverageRegions.map((r) => String(r).trim()).filter(Boolean)
    : mode === "coverage"
      ? [fallbackCity, "جدة", "مكة المكرمة", "الدمام"].filter(Boolean)
      : [];

  const primaryName = str(primary.name);
  const resolvedPrimaryName = (primaryName === "الفرع الرئيسي" && fallbackBusinessName.trim())
    ? fallbackBusinessName.trim()
    : (primaryName || defaultName);
  const primaryCoords = resolveValidCoordinates(
    primary.latitude ?? primary.lat,
    primary.longitude ?? primary.lng
  );

  return {
    mode,
    primaryLocation: {
      name: resolvedPrimaryName,
      city: str(primary.city, fallbackCity),
      district: str(primary.district),
      address: str(primary.address),
      googleMapsUrl: str(primary.googleMapsUrl),
      latitude: primaryCoords?.lat,
      longitude: primaryCoords?.lng,
      placeId: str(primary.placeId),
      workingHours: str(primary.workingHours, "09:00 ص - 10:00 م"),
      isOpen: primary.isOpen !== false,
    },
    branches,
    coverageRegions,
    coverageNote: str(incoming.coverageNote, "خدمة معتمدة وتغطية لجميع الأحياء"),
  };
}

export function resolveSettings(
  config: MkenConfig,
  options?: {
    tenantType?: string | null;
    seedLocationConfig?: TenantLocationConfig | null;
    seedLocation?: string | null;
    seed?: CommercialRegistrySeed | null;
  }
): TenantSettings {
  const brand = (config.brand || {}) as Record<string, unknown>;
  const cr = readCommercialRegistry(config, { seed: options?.seed });
  const openStatus = resolveShowOpenStatus({
    config,
    tenantType: options?.tenantType,
  });
  const locationVisibility = resolveShowLocation({
    config: config as Parameters<typeof resolveShowLocation>[0]["config"],
    seedLocationConfig: options?.seedLocationConfig,
    seedLocation: options?.seedLocation,
  });
  const bookingEnabled = resolveBookingEnabled(config);

  return {
    brand: {
      name: str(brand.name),
      tagline: str(brand.tagline),
      logo: str(brand.logo),
    },
    phone: str(config.phone),
    heroImage: str(config.heroImage),
    commercialRegistryName: cr.commercialRegistryName,
    commercialRegistryNumber: cr.commercialRegistryNumber,
    social: toggleMap(config.social, SOCIAL_PLATFORMS.map((p) => p.id)),
    emails: toggleMap(config.emails, EMAIL_TYPES.map((t) => t.id)),
    serviceArea: normalizeServiceArea(config.serviceArea),
    locationConfig: normalizeLocationConfig(
      config.locationConfig,
      config.serviceArea?.city || (typeof (config as Record<string, unknown>).location === "string" ? String((config as Record<string, unknown>).location) : "الرياض"),
      str(brand.name)
    ),
    showLocation: locationVisibility.explicit,
    effectiveShowLocation: locationVisibility.showLocation,
    autoShowLocation: locationVisibility.autoShowLocation,
    bookingEnabled,
    bookingWorkingHours: normalizeWorkingHours(config.booking?.workingHours),
    bookingShowOpenStatus: openStatus.explicit,
    effectiveShowOpenStatus: openStatus.showOpenStatus,
    isLodging: openStatus.isLodging,
    theme: normalizeTenantTheme(config.theme),
    i18n: normalizeTenantI18n(config.i18n),
    translations: sanitizeTenantTranslations(config.translations),
    updatedAt: str(config.updatedAt),
  };
}

export async function fetchTenantSettings(
  slug: string
): Promise<{ settings?: TenantSettings; error?: string }> {
  const ensured = await ensureTenantRow(slug);
  const seed = DEFAULT_CLIENTS.find((c) => c.slug === slug);
  if (ensured.error || !ensured.row) {
    if (seed) {
      const seedBase = mergeIntoConfig({}, seed);
      const seedConfig =
        slug === "rewa"
          ? applyRewaDefaults(seedBase)
          : slug === "almahrusa"
            ? applyAlmahrusaDefaults(seedBase)
            : slug === "rewaq"
              ? applyRewaqDefaults(seedBase)
              : seedBase;
      return {
        settings: resolveSettings(seedConfig, {
          tenantType: seed.type,
          seedLocationConfig: seed.locationConfig,
          seedLocation: seed.location,
          seed,
        }),
      };
    }
    return { error: ensured.error || "المنشأة غير موجودة" };
  }
  const config =
    slug === "rewa"
      ? applyRewaDefaults(ensured.row.config_data || {})
      : slug === "almahrusa"
        ? applyAlmahrusaDefaults(ensured.row.config_data || {})
        : slug === "rewaq"
          ? applyRewaqDefaults(ensured.row.config_data || {})
          : ensured.row.config_data || {};
  return {
    settings: resolveSettings(config, { tenantType: ensured.row.type || seed?.type, seed }),
  };
}

export interface SettingsUpdate {
  brand?: { name?: string; tagline?: string; logo?: string };
  phone?: string;
  heroImage?: string;
  commercialRegistryName?: string;
  commercialRegistryNumber?: string;
  social?: Record<string, Partial<Toggle>>;
  emails?: Record<string, Partial<Toggle>>;
  serviceArea?: Partial<Omit<ServiceArea, "center">> & {
    center?: { lat?: number; lng?: number };
  };
  locationConfig?: TenantLocationConfig;
  showLocation?: boolean | null;
  bookingEnabled?: boolean;
  bookingWorkingHours?: TenantWorkingHoursConfig | null;
  bookingShowOpenStatus?: boolean | null;
  theme?: Partial<Record<keyof TenantThemeConfig, string | null | undefined>> | null;
  i18n?: Partial<TenantI18nConfig>;
  translations?: TenantTranslations | null;
}

export function validateSettings(update: SettingsUpdate): string | null {
  if (update.brand?.name !== undefined && !update.brand.name.trim()) {
    return "اسم المنشأة مطلوب";
  }

  const logoError = logoValidationError(update.brand?.logo);
  if (logoError) return logoError;

  if (update.phone !== undefined && update.phone.trim()) {
    const digits = digitsOnly(update.phone);
    if (digits.length < 9 || digits.length > 15) return "رقم الهاتف غير صحيح";
  }

  if (update.commercialRegistryNumber !== undefined && update.commercialRegistryNumber.trim()) {
    const digits = digitsOnly(update.commercialRegistryNumber);
    if (digits.length < 7 || digits.length > 15) return "رقم السجل التجاري غير صحيح";
  }

  for (const [id, entry] of Object.entries(update.emails || {})) {
    const value = str(entry.value);
    if (entry.enabled && !value) return `البريد (${id}) مطلوب عند تمكينه`;
    if (value && !isValidEmail(value)) return `البريد (${id}) غير صحيح`;
  }

  for (const [id, entry] of Object.entries(update.social || {})) {
    if (entry.enabled && !str(entry.value)) return `حساب (${id}) مطلوب عند تمكينه`;
  }

  const area = update.serviceArea;
  if (area) {
    if (area.radiusKm !== undefined && (!Number.isFinite(area.radiusKm) || area.radiusKm <= 0)) {
      return "نطاق التغطية يجب أن يكون رقمًا أكبر من صفر";
    }
    const lat = area.center?.lat;
    const lng = area.center?.lng;
    if (lat !== undefined && (!Number.isFinite(lat) || lat < -90 || lat > 90)) {
      return "خط العرض غير صحيح";
    }
    if (lng !== undefined && (!Number.isFinite(lng) || lng < -180 || lng > 180)) {
      return "خط الطول غير صحيح";
    }
  }

  if (update.bookingWorkingHours !== undefined) {
    const whError = validateWorkingHours(update.bookingWorkingHours);
    if (whError) return whError;
  }

  if (
    update.bookingShowOpenStatus !== undefined &&
    update.bookingShowOpenStatus !== null &&
    typeof update.bookingShowOpenStatus !== "boolean"
  ) {
    return "قيمة إظهار حالة المفتوح/المغلق يجب أن تكون منطقية (true أو false) أو null";
  }

  if (
    update.showLocation !== undefined &&
    update.showLocation !== null &&
    typeof update.showLocation !== "boolean"
  ) {
    return "قيمة إظهار قسم الموقع والخريطة يجب أن تكون منطقية (true أو false) أو null";
  }

  if (
    update.bookingEnabled !== undefined &&
    typeof update.bookingEnabled !== "boolean"
  ) {
    return "قيمة تفعيل الحجز في الموقع يجب أن تكون منطقية (true أو false)";
  }

  if (update.theme !== undefined) {
    const themeError = validateTenantThemeUpdate(update.theme);
    if (themeError) return themeError;
  }

  return null;
}

export async function updateTenantSettings(
  slug: string,
  update: SettingsUpdate
): Promise<{ settings?: TenantSettings; error?: string }> {
  const ensured = await ensureTenantRow(slug);
  const seed = DEFAULT_CLIENTS.find((c) => c.slug === slug);
  const tenantType = ensured.row?.type || seed?.type;
  const base = ensured.row?.config_data || {};
  const config: MkenConfig = {
    ...(slug === "rewa"
      ? applyRewaDefaults(base)
      : slug === "almahrusa"
        ? applyAlmahrusaDefaults(base)
        : slug === "rewaq"
          ? applyRewaqDefaults(base)
          : base),
  };
  const current = resolveSettings(config, { tenantType, seed });

  if (update.brand) {
    config.brand = {
      ...(config.brand || {}),
      name: update.brand.name !== undefined ? update.brand.name.trim() : current.brand.name,
      tagline: update.brand.tagline !== undefined ? update.brand.tagline.trim() : current.brand.tagline,
      logo: update.brand.logo !== undefined ? update.brand.logo.trim() : current.brand.logo,
    };
  }

  if (update.phone !== undefined) config.phone = update.phone.trim();
  if (update.heroImage !== undefined) config.heroImage = update.heroImage.trim();
  if (update.locationConfig !== undefined) config.locationConfig = update.locationConfig;
  if (update.showLocation !== undefined) {
    const currentPages =
      config.pages && typeof config.pages === "object" && !Array.isArray(config.pages)
        ? { ...(config.pages as Record<string, unknown>) }
        : {};
    const currentHome =
      currentPages.home && typeof currentPages.home === "object" && !Array.isArray(currentPages.home)
        ? { ...(currentPages.home as Record<string, unknown>) }
        : {};
    if (update.showLocation === null) {
      delete currentHome.showLocation;
    } else {
      currentHome.showLocation = update.showLocation;
    }
    currentPages.home = currentHome;
    config.pages = currentPages;
  }
  if (
    update.bookingWorkingHours !== undefined ||
    update.bookingShowOpenStatus !== undefined ||
    update.bookingEnabled !== undefined
  ) {
    const currentBooking =
      config.booking && typeof config.booking === "object" && !Array.isArray(config.booking)
        ? { ...config.booking }
        : {};
    if (update.bookingEnabled !== undefined) {
      currentBooking.enabled = update.bookingEnabled;
    }
    if (update.bookingWorkingHours !== undefined) {
      if (update.bookingWorkingHours === null) {
        delete currentBooking.workingHours;
      } else {
        const normalized = normalizeWorkingHours(update.bookingWorkingHours);
        if (normalized) {
          currentBooking.workingHours = normalized;
        } else {
          delete currentBooking.workingHours;
        }
      }
    }
    if (update.bookingShowOpenStatus !== undefined) {
      if (update.bookingShowOpenStatus === null) {
        delete currentBooking.showOpenStatus;
      } else {
        currentBooking.showOpenStatus = update.bookingShowOpenStatus;
      }
    }
    config.booking = currentBooking;
  }
  if (update.commercialRegistryName !== undefined) {
    config.commercialRegistryName = update.commercialRegistryName.trim();
  }
  if (update.commercialRegistryNumber !== undefined) {
    config.commercialRegistryNumber = digitsOnly(update.commercialRegistryNumber) || update.commercialRegistryNumber.trim();
  }

  if (update.social) {
    const next = { ...current.social };
    for (const platform of SOCIAL_PLATFORMS) {
      const incoming = update.social[platform.id];
      if (!incoming) continue;
      const value = incoming.value !== undefined ? str(incoming.value) : next[platform.id].value;
      const enabled =
        incoming.enabled !== undefined
          ? incoming.enabled
          : Boolean(value) || next[platform.id].enabled;
      next[platform.id] = { enabled, value };
    }
    // The legacy site falls back to config.phone when WhatsApp has no number.
    if (next.whatsapp.enabled && !next.whatsapp.value) {
      let phoneDigits = digitsOnly(str(config.phone));
      if (phoneDigits.startsWith("00966")) phoneDigits = phoneDigits.slice(2);
      else if (phoneDigits.startsWith("0")) phoneDigits = `966${phoneDigits.slice(1)}`;
      else if (phoneDigits.length === 9) phoneDigits = `966${phoneDigits}`;
      next.whatsapp.value = phoneDigits;
    }
    config.social = next;
  }

  if (update.emails) {
    const next = { ...current.emails };
    for (const type of EMAIL_TYPES) {
      const incoming = update.emails[type.id];
      if (!incoming) continue;
      next[type.id] = {
        enabled: incoming.enabled ?? next[type.id].enabled,
        value: incoming.value !== undefined ? str(incoming.value) : next[type.id].value,
      };
    }
    config.emails = next;
  }

  if (update.serviceArea) {
    const area = update.serviceArea;
    config.serviceArea = {
      ...current.serviceArea,
      ...(area.enabled !== undefined && { enabled: area.enabled }),
      ...(area.displayOnHomepage !== undefined && { displayOnHomepage: area.displayOnHomepage }),
      ...(area.city !== undefined && { city: area.city.trim() }),
      ...(area.radiusKm !== undefined && { radiusKm: area.radiusKm }),
      ...(area.coverageNote !== undefined && { coverageNote: area.coverageNote.trim() }),
      ...(area.showAsFullCity !== undefined && { showAsFullCity: area.showAsFullCity }),
      center: {
        lat: area.center?.lat ?? current.serviceArea.center.lat,
        lng: area.center?.lng ?? current.serviceArea.center.lng,
      },
    };
  }

  if (update.theme !== undefined) {
    const mergedTheme = mergeTenantTheme(config.theme, update.theme);
    if (mergedTheme === undefined) {
      delete config.theme;
    } else {
      config.theme = mergedTheme;
    }
  }

  if (update.i18n !== undefined) {
    config.i18n = normalizeTenantI18n({
      ...current.i18n,
      ...update.i18n,
    });
  }

  if (update.translations !== undefined) {
    config.translations =
      update.translations === null ? undefined : sanitizeTenantTranslations(update.translations);
  }

  config.updatedAt = new Date().toISOString();

  const written = await writeTenantConfig(slug, config);
  const updatedRow = written.row || { tenant_slug: slug, type: tenantType, config_data: config };
  return {
    settings: resolveSettings(updatedRow.config_data || config, {
      tenantType: updatedRow.type || tenantType,
      seed,
    }),
  };
}
