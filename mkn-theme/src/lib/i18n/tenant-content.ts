import type {
  Locale,
  TenantAboutTranslation,
  TenantAboutValueTranslation,
  TenantGalleryItemTranslation,
  TenantLocaleTranslation,
  TenantServiceTranslation,
  TenantTranslations,
} from "./config";

function nonEmpty(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const t = value.trim();
  return t.length > 0 ? t : undefined;
}

function clip(value: unknown, max: number): string | undefined {
  const cleaned = nonEmpty(value);
  return cleaned ? cleaned.slice(0, max) : undefined;
}

export const TRANSLATION_LIMITS = {
  name: 140,
  tagline: 200,
  subtitle: 260,
  description: 600,
  demoNotice: 240,
  location: 240,
  district: 120,
  city: 120,
  coverageNote: 400,
  hoursNote: 400,
  aboutStory: 4000,
  aboutVision: 2000,
  aboutMission: 2000,
  aboutValuesMax: 12,
  aboutValueTitle: 140,
  aboutValueDesc: 600,
  galleryMax: 24,
  galleryCaption: 200,
  serviceName: 140,
  serviceShortTitle: 80,
  serviceCategory: 100,
  serviceDescription: 500,
  serviceFeaturesMax: 20,
  serviceFeatureItem: 200,
} as const;

/**
 * Resolves merchant-entered content for the active locale.
 * - Never machine-translates merchant content.
 * - Uses manual per-language override only when the merchant explicitly provided one.
 * - Falls back verbatim to the merchant's primary entered text.
 */
export function resolveMerchantText(
  primary: string | undefined | null,
  locale: Locale,
  override?: string | undefined | null
): string {
  if (locale !== "ar") {
    const manual = nonEmpty(override);
    if (manual) return manual;
  }
  return primary ?? "";
}

export function getTenantTranslationEntry(
  translations: TenantTranslations | undefined | null,
  locale: Locale
): TenantLocaleTranslation | undefined {
  if (!translations || locale === "ar") return undefined;
  return translations[locale];
}

export interface MerchantServiceInput {
  id: string;
  name: string;
  shortTitle?: string;
  badge?: string;
  category?: string;
  description?: string;
  features?: string[];
}

export interface ResolvedMerchantService {
  name: string;
  shortTitle: string;
  badge: string;
  category: string;
  description: string;
  features: string[];
}

export function resolveMerchantService(
  service: MerchantServiceInput,
  locale: Locale,
  translations?: TenantTranslations | null
): ResolvedMerchantService {
  const entry = getTenantTranslationEntry(translations, locale);
  const svc = entry?.services?.[service.id];
  const primaryShort = service.shortTitle ?? service.badge ?? "";
  const primaryBadge = service.badge ?? service.shortTitle ?? "";
  const translatedFeatures =
    locale !== "ar" && Array.isArray(svc?.features)
      ? svc.features.map(nonEmpty).filter((item): item is string => Boolean(item))
      : [];

  return {
    name: resolveMerchantText(service.name, locale, svc?.name),
    shortTitle: resolveMerchantText(primaryShort, locale, svc?.shortTitle),
    badge: resolveMerchantText(primaryBadge, locale, svc?.shortTitle),
    category: resolveMerchantText(service.category, locale, svc?.category),
    description: resolveMerchantText(service.description, locale, svc?.description),
    features: translatedFeatures.length > 0 ? translatedFeatures : service.features ?? [],
  };
}

export function resolveMerchantServiceText(
  service: MerchantServiceInput,
  locale: Locale,
  translations?: TenantTranslations | null
): ResolvedMerchantService {
  return resolveMerchantService(service, locale, translations);
}

export function resolveGalleryCaption(
  primaryCaption: string | undefined | null,
  index: number,
  locale: Locale,
  translations?: TenantTranslations | null
): string {
  const entry = getTenantTranslationEntry(translations, locale);
  const override = index >= 0 ? entry?.gallery?.[index]?.caption : undefined;
  return resolveMerchantText(primaryCaption, locale, override);
}

export interface MerchantAboutInput {
  story?: string;
  vision?: string;
  mission?: string;
  values?: Array<{ title: string; text?: string; desc?: string }>;
}

export interface ResolvedMerchantAbout {
  story: string;
  vision: string;
  mission: string;
  values: Array<{ title: string; text: string }>;
}

export function resolveAboutTranslations(
  about: MerchantAboutInput,
  locale: Locale,
  translations?: TenantTranslations | null
): ResolvedMerchantAbout {
  const entry = getTenantTranslationEntry(translations, locale)?.about;
  const primaryValues = about.values ?? [];
  const resolvedValues =
    primaryValues.length > 0
      ? primaryValues.map((val, idx) => {
          const trVal = entry?.values?.[idx];
          return {
            title: resolveMerchantText(val.title, locale, trVal?.title),
            text: resolveMerchantText(val.text ?? val.desc, locale, trVal?.desc),
          };
        })
      : locale !== "ar" && Array.isArray(entry?.values)
        ? entry.values
            .map((trVal) => ({
              title: nonEmpty(trVal?.title) ?? "",
              text: nonEmpty(trVal?.desc) ?? "",
            }))
            .filter((val) => val.title.length > 0)
        : [];

  return {
    story: resolveMerchantText(about.story, locale, entry?.story),
    vision: resolveMerchantText(about.vision, locale, entry?.vision),
    mission: resolveMerchantText(about.mission, locale, entry?.mission),
    values: resolvedValues,
  };
}

const EMAIL_TYPE_LABELS: Record<string, { ar: string; en: string }> = {
  inquiries: { ar: "الاستفسارات", en: "Inquiries" },
  sales: { ar: "المبيعات", en: "Sales" },
  support: { ar: "خدمة العملاء", en: "Support" },
  bookings: { ar: "الحجوزات", en: "Bookings" },
  reservations: { ar: "الحجوزات", en: "Bookings" },
  general: { ar: "عام", en: "General" },
  info: { ar: "المعلومات", en: "Info" },
  billing: { ar: "الفوترة", en: "Billing" },
  management: { ar: "الإدارة", en: "Management" },
};

const EMAIL_AR_LABEL_TO_ID: Record<string, string> = {
  "الاستفسارات": "inquiries",
  "استفسارات": "inquiries",
  "المبيعات": "sales",
  "مبيعات": "sales",
  "خدمة العملاء": "support",
  "الدعم": "support",
  "الدعم الفني": "support",
  "الحجوزات": "bookings",
  "حجوزات": "bookings",
  "الإدارة": "management",
  "الفوترة": "billing",
  "المعلومات": "info",
  "عام": "general",
};

/**
 * Localizes contact email type labels (e.g. "inquiries" / "الاستفسارات" -> "Inquiries" in en).
 * Falls back to `fallbackName` or `idOrLabel` for custom/unknown labels.
 */
export function resolveEmailTypeLabel(
  idOrLabel: string | undefined | null,
  locale: Locale,
  fallbackName?: string | undefined | null
): string {
  const raw = nonEmpty(idOrLabel) ?? nonEmpty(fallbackName) ?? "";
  if (!raw) return "";
  const lower = raw.toLowerCase();
  const byId = EMAIL_TYPE_LABELS[lower];
  if (byId) {
    if (locale === "ar") {
      return nonEmpty(fallbackName) ?? byId.ar;
    }
    return byId.en;
  }
  const mappedId =
    EMAIL_AR_LABEL_TO_ID[raw] ??
    (fallbackName ? EMAIL_AR_LABEL_TO_ID[fallbackName.trim()] : undefined);
  if (mappedId) {
    const entry = EMAIL_TYPE_LABELS[mappedId];
    if (locale === "ar") {
      return nonEmpty(fallbackName) ?? raw;
    }
    return entry.en;
  }
  return nonEmpty(fallbackName) ?? raw;
}

function sanitizeAbout(raw: unknown): TenantAboutTranslation | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const out: TenantAboutTranslation = {};

  const story = clip(obj.story, TRANSLATION_LIMITS.aboutStory);
  const vision = clip(obj.vision, TRANSLATION_LIMITS.aboutVision);
  const mission = clip(obj.mission, TRANSLATION_LIMITS.aboutMission);
  if (story) out.story = story;
  if (vision) out.vision = vision;
  if (mission) out.mission = mission;

  if (Array.isArray(obj.values)) {
    const mapped: TenantAboutValueTranslation[] = obj.values
      .slice(0, TRANSLATION_LIMITS.aboutValuesMax)
      .map((item) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) return {};
        const v = item as Record<string, unknown>;
        const title = clip(v.title, TRANSLATION_LIMITS.aboutValueTitle);
        const desc = clip(v.desc ?? v.text, TRANSLATION_LIMITS.aboutValueDesc);
        return {
          ...(title ? { title } : {}),
          ...(desc ? { desc } : {}),
        };
      });

    while (mapped.length > 0 && Object.keys(mapped[mapped.length - 1]).length === 0) {
      mapped.pop();
    }
    if (mapped.length > 0) {
      out.values = mapped;
    }
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

function sanitizeGallery(raw: unknown): TenantGalleryItemTranslation[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const mapped: TenantGalleryItemTranslation[] = raw
    .slice(0, TRANSLATION_LIMITS.galleryMax)
    .map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return {};
      const g = item as Record<string, unknown>;
      const caption = clip(g.caption, TRANSLATION_LIMITS.galleryCaption);
      return caption ? { caption } : {};
    });

  while (mapped.length > 0 && Object.keys(mapped[mapped.length - 1]).length === 0) {
    mapped.pop();
  }
  return mapped.length > 0 ? mapped : undefined;
}

function sanitizeServices(raw: unknown): Record<string, TenantServiceTranslation> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const servicesOut: Record<string, TenantServiceTranslation> = {};

  for (const [svcId, svcVal] of Object.entries(raw as Record<string, unknown>)) {
    const id = svcId.trim();
    if (!id || !svcVal || typeof svcVal !== "object" || Array.isArray(svcVal)) continue;
    const s = svcVal as Record<string, unknown>;
    const name = clip(s.name, TRANSLATION_LIMITS.serviceName);
    const shortTitle = clip(s.shortTitle, TRANSLATION_LIMITS.serviceShortTitle);
    const category = clip(s.category, TRANSLATION_LIMITS.serviceCategory);
    const description = clip(s.description, TRANSLATION_LIMITS.serviceDescription);
    const features = Array.isArray(s.features)
      ? s.features
          .map((f) => clip(f, TRANSLATION_LIMITS.serviceFeatureItem))
          .filter((f): f is string => Boolean(f))
          .slice(0, TRANSLATION_LIMITS.serviceFeaturesMax)
      : [];

    const cleaned: TenantServiceTranslation = {
      ...(name ? { name } : {}),
      ...(shortTitle ? { shortTitle } : {}),
      ...(category ? { category } : {}),
      ...(description ? { description } : {}),
      ...(features.length > 0 ? { features } : {}),
    };

    if (Object.keys(cleaned).length > 0) {
      servicesOut[id] = cleaned;
    }
  }

  return Object.keys(servicesOut).length > 0 ? servicesOut : undefined;
}

export function sanitizeTenantTranslations(raw: unknown): TenantTranslations | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const enRaw = obj.en;
  if (!enRaw || typeof enRaw !== "object" || Array.isArray(enRaw)) return undefined;
  const enObj = enRaw as Record<string, unknown>;
  const en: TenantLocaleTranslation = {};

  const name = clip(enObj.name, TRANSLATION_LIMITS.name);
  const tagline = clip(enObj.tagline, TRANSLATION_LIMITS.tagline);
  const subtitle = clip(enObj.subtitle, TRANSLATION_LIMITS.subtitle);
  const description = clip(enObj.description, TRANSLATION_LIMITS.description);
  const demoNotice = clip(enObj.demoNotice, TRANSLATION_LIMITS.demoNotice);
  const location = clip(enObj.location, TRANSLATION_LIMITS.location);
  const district = clip(enObj.district, TRANSLATION_LIMITS.district);
  const city = clip(enObj.city, TRANSLATION_LIMITS.city);
  const coverageNote = clip(enObj.coverageNote, TRANSLATION_LIMITS.coverageNote);
  const hoursNote = clip(enObj.hoursNote, TRANSLATION_LIMITS.hoursNote);

  if (name) en.name = name;
  if (tagline) en.tagline = tagline;
  if (subtitle) en.subtitle = subtitle;
  if (description) en.description = description;
  if (demoNotice) en.demoNotice = demoNotice;
  if (location) en.location = location;
  if (district) en.district = district;
  if (city) en.city = city;
  if (coverageNote) en.coverageNote = coverageNote;
  if (hoursNote) en.hoursNote = hoursNote;

  const about = sanitizeAbout(enObj.about);
  if (about) en.about = about;

  const gallery = sanitizeGallery(enObj.gallery);
  if (gallery) en.gallery = gallery;

  const services = sanitizeServices(enObj.services);
  if (services) en.services = services;

  if (Object.keys(en).length === 0) return undefined;
  return { en };
}
