import type { Metadata } from "next";
import servicesJson from "@/data/catalog/services.json";
import { DEFAULT_CLIENTS, storefrontClient } from "@/data/default-clients";
import { tenantWebsiteUrl, normalizeHostname } from "@/lib/mken/custom-domain";
import { hasVerifiedRating, resolveSafeOgImage } from "@/lib/mken/tenant-health";
import { applyAlmahrusaDefaults } from "@/lib/mken/almahrusa-content";
import { applyRewaqDefaults } from "@/lib/mken/rewaq-content";
import { applyRewaDefaults } from "@/lib/mken/rewa-content";
import { brandIconPath, publicBrandSrc } from "@/lib/mken/logo-crop";
import { publicStoreName } from "@/lib/mken/public-name";
import { fetchTenantRow, isPlatformSlug, toClientRecord } from "@/lib/mken/tenant";
import { sanitizeRequestHostname } from "@/lib/mken/tenant-host";
import type { StorefrontClient } from "@/types/database";
import { localeMeta, type Locale } from "@/lib/i18n/config";
import { PLANS_BY_ID } from "@/lib/mken/plans";

export const SITE_NAME = "مكّن";

export const SITE_DEFAULT_TITLE =
  "منصة مكّن | حزمة واجهات المناسبات السعودية وخدمات Local SEO";

export const SITE_DEFAULT_DESCRIPTION =
  "المنصة المتخصصة لأصحاب الأنشطة التجارية في المملكة العربية السعودية لتحسين الظهور في خرائط Google بحزمة واجهات تفاعلية للمناسبات الوطنية والدينية.";

export const noIndexRobots: Metadata["robots"] = { index: false, follow: false };

const CANONICAL_WWW = "https://www.mken.live";

/** Apex mken.live 308s to www. Canonicals, robots, and the sitemap use www. */
export function siteOrigin(): string {
  const explicit = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/$/, "");
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim().replace(/\/$/, "");
  const raw = explicit || (vercel ? `https://${vercel.replace(/^https?:\/\//, "")}` : CANONICAL_WWW);
  try {
    const url = new URL(raw.includes("://") ? raw : `https://${raw}`);
    if (url.hostname === "mken.live") url.hostname = "www.mken.live";
    return url.origin;
  } catch {
    return CANONICAL_WWW;
  }
}

/** Resolve a sanitized https:// origin from incoming Host / X-Forwarded-Host headers, falling back to siteOrigin(). */
export function originFromRequestHeaders(
  hdrs: { get(name: string): string | null } | null | undefined
): string {
  if (!hdrs) return siteOrigin();
  const raw = hdrs.get("x-forwarded-host") || hdrs.get("host") || "";
  const host = sanitizeRequestHostname(raw);
  return host ? `https://${host}` : siteOrigin();
}

/**
 * Only returns valid https:// image URLs for JSON-LD `image` / `logo` fields.
 * Strips/skips any `data:image/...` base64 data URIs, `blob:`, `http://`, or malformed values.
 */
export function toHttpsSchemaImageUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/^(?:data:|blob:|javascript:)/i.test(trimmed)) return undefined;
  if (/^https:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "https:") return parsed.toString();
    } catch {
      return undefined;
    }
    return undefined;
  }
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    try {
      const parsed = new URL(trimmed, `${siteOrigin()}/`);
      if (parsed.protocol === "https:") return parsed.toString();
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function resolveCanonicalOrigin(
  slug: string,
  opts?: { requestHost?: string | null; activeCustomHost?: string | null }
): string {
  const activeCustom = opts?.activeCustomHost ? normalizeHostname(opts.activeCustomHost) : null;
  if (activeCustom) return `https://${activeCustom}`;
  const reqCustom = opts?.requestHost ? normalizeHostname(opts.requestHost) : null;
  if (reqCustom) return `https://${reqCustom}`;
  return `https://${slug.trim().toLowerCase()}.mken.live`;
}

export async function tenantCanonicalOrigin(slug: string, requestHost?: string | null): Promise<string> {
  try {
    const website = (await tenantWebsiteUrl(slug)).replace(/\/$/, "");
    const activeHost = website.replace(/^https?:\/\//i, "");
    const isCustom = Boolean(normalizeHostname(activeHost));
    if (isCustom) return website;
    return resolveCanonicalOrigin(slug, { requestHost });
  } catch {
    return resolveCanonicalOrigin(slug, { requestHost });
  }
}

export function buildHreflangAlternates(
  canonicalUrl: string,
  enabledLocales: readonly Locale[] = ["ar", "en"]
): Record<string, string> {
  const sep = canonicalUrl.includes("?") ? "&" : "?";
  const langs: Record<string, string> = { "x-default": canonicalUrl };
  if (enabledLocales.includes("ar")) langs.ar = `${canonicalUrl}${sep}lang=ar`;
  if (enabledLocales.includes("en")) langs.en = `${canonicalUrl}${sep}lang=en`;
  return langs;
}

export function marketingPageMeta(
  path: string,
  title: string,
  description: string,
  locale: Locale = "ar"
): Metadata {
  const baseUrl = `${siteOrigin()}${path === "/" ? "" : path}`;
  const canonicalUrl =
    locale === "en"
      ? `${baseUrl}${baseUrl.includes("?") ? "&" : "?"}lang=en`
      : baseUrl;
  const meta = localeMeta(locale);
  const siteName = locale === "en" ? "Mken" : SITE_NAME;
  return {
    title,
    description,
    alternates: {
      canonical: canonicalUrl,
      languages: buildHreflangAlternates(baseUrl),
    },
    openGraph: {
      title,
      description,
      url: canonicalUrl,
      locale: meta.ogLocale,
      alternateLocale: locale === "ar" ? ["en_US"] : ["ar_SA"],
      type: "website",
      siteName,
    },
    twitter: { card: "summary", title, description },
  };
}

/**
 * Clean Organization + SoftwareApplication JSON-LD for the main mken.live marketing homepage.
 * Valid JSON-LD with HTTPS asset URLs only (no base64 data URIs).
 */
export function platformHomeJsonLd(locale: Locale = "ar") {
  const origin = siteOrigin();
  const logoUrl = toHttpsSchemaImageUrl(PLATFORM_ICON) || `${origin}/brand/mken.png`;
  const isEn = locale === "en";

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${origin}/#organization`,
        name: isEn ? "Mken" : "منصة مكّن",
        alternateName: isEn ? ["Mken Platform", "منصة مكّن"] : ["Mken", "Mken Platform"],
        url: origin,
        logo: {
          "@type": "ImageObject",
          url: logoUrl,
        },
        email: "info@mken.live",
        telephone: "+966543530333",
        address: {
          "@type": "PostalAddress",
          addressCountry: "SA",
        },
        contactPoint: [
          {
            "@type": "ContactPoint",
            telephone: "+966543530333",
            email: "info@mken.live",
            contactType: "customer support",
            areaServed: "SA",
            availableLanguage: ["ar", "en"],
          },
        ],
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${origin}/#software`,
        name: isEn ? "Mken Platform" : "منصة مكّن",
        applicationCategory: "BusinessApplication",
        operatingSystem: "Web",
        url: origin,
        image: logoUrl,
        description: isEn
          ? "Local SEO, Google Maps visibility, online booking, storefronts, and Saudi occasion themes for businesses in Saudi Arabia."
          : SITE_DEFAULT_DESCRIPTION,
        inLanguage: ["ar", "en"],
        publisher: {
          "@id": `${origin}/#organization`,
        },
        offers: {
          "@type": "Offer",
          price: String(PLANS_BY_ID.saver.annualPriceSar),
          priceCurrency: "SAR",
          url: `${origin}/pricing`,
        },
      },
    ],
  };
}

export function siteMetadataBase(): URL {
  return new URL(`${siteOrigin()}/`);
}

export const PLATFORM_ICON = publicBrandSrc("mken.png");

export function brandMetadataIcons(slug?: string | null): NonNullable<Metadata["icons"]> {
  const url = brandIconPath(slug);
  return {
    icon: [{ url, type: "image/png" }],
    shortcut: url,
    apple: url,
  };
}

export async function loadStorefrontSeo(slug: string): Promise<StorefrontClient | null> {
  const key = slug.trim().toLowerCase();
  if (!key || isPlatformSlug(key)) return null;
  const row = await fetchTenantRow(key);
  const seed = DEFAULT_CLIENTS.find((client) => client.slug === key);
  const config = row?.config_data || {};
  const overlay =
    key === "rewa"
      ? applyRewaDefaults(config)
      : key === "almahrusa"
        ? applyAlmahrusaDefaults(config)
        : key === "rewaq"
          ? applyRewaqDefaults(config)
          : config;
  const record = row
    ? toClientRecord({ ...row, config_data: overlay })
    : seed;
  return record ? storefrontClient(record) : null;
}

const PAGE_TITLES_AR: Record<string, (name: string) => string> = {
  storefront: (name) => name,
  book: (name) => `حجز موعد — ${name}`,
  about: (name) => `من نحن — ${name}`,
  services: (name) => `خدماتنا — ${name}`,
  work: (name) => `أعمالنا — ${name}`,
  contact: (name) => `اتصل بنا — ${name}`,
};

const PAGE_TITLES_EN: Record<string, (name: string) => string> = {
  storefront: (name) => name,
  book: (name) => `Book Appointment — ${name}`,
  about: (name) => `About — ${name}`,
  services: (name) => `Services — ${name}`,
  work: (name) => `Our Work — ${name}`,
  contact: (name) => `Contact — ${name}`,
};

export function tenantPageMetadata(
  client: StorefrontClient,
  path: string,
  kind: "storefront" | "book" | "about" | "services" | "work" | "contact" = "storefront",
  locale: Locale = "ar",
  enabledLocales: readonly Locale[] = ["ar", "en"]
): Metadata {
  const name = publicStoreName(client.slug, client.name);
  const titleMap = locale === "en" ? PAGE_TITLES_EN : PAGE_TITLES_AR;
  const title = (titleMap[kind] || titleMap.storefront)(name);
  const description =
    client.subtitle ||
    client.tagline ||
    `${name}${client.location ? ` — ${client.location}` : ""}`;
  const safeOgImage = resolveSafeOgImage(client.heroImage, client.logo, client.slug, PLATFORM_ICON);
  const images = [{ url: safeOgImage }];
  const hasRichHeroOg = safeOgImage === client.heroImage;
  const meta = localeMeta(locale);
  const siteName = locale === "en" ? "Mken" : SITE_NAME;

  const localizedKeywords =
    locale === "en"
      ? [
          name,
          client.location ? `${name} ${client.location}` : "",
          `Book ${name}`,
          client.tagline || "",
          client.subtitle || "",
          "Online booking",
          "Saudi Arabia",
        ].filter(Boolean)
      : [
          name,
          client.location ? `${name} ${client.location}` : "",
          client.location ? `خدمات ${name} في ${client.location}` : "",
          `حجز ${name}`,
          `عروض ${name}`,
          client.tagline || "",
          client.subtitle || "",
          "حجز أونلاين",
          "المملكة العربية السعودية",
        ].filter(Boolean);

  return {
    title: { absolute: `${title} | ${siteName}` },
    description,
    keywords: localizedKeywords,
    icons: brandMetadataIcons(client.slug),
    alternates: {
      canonical: path,
      languages: buildHreflangAlternates(path, enabledLocales),
    },
    openGraph: {
      title,
      description,
      url: path,
      locale: meta.ogLocale,
      alternateLocale: locale === "ar" ? ["en_US"] : ["ar_SA"],
      type: "website",
      siteName,
      images,
    },
    twitter: {
      card: hasRichHeroOg ? "summary_large_image" : "summary",
      title,
      description,
      images: images.map((image) => image.url),
    },
  };
}

export const SCHEMA_TYPE: Record<StorefrontClient["type"], string> = {
  salon: "HairSalon",
  hotel: "LodgingBusiness",
  restaurant: "Restaurant",
  cafe: "CafeOrCoffeeShop",
  commerce: "Store",
  other: "LocalBusiness",
};

/**
 * خريطة تصنيفات الأنشطة التجارية المتخصصة في المملكة العربية السعودية
 * متوافقة بدقة مع مفردات Schema.org للأعمال المحلية وخرائط Google
 */
export const SAUDI_SCHEMA_TYPE_MAP: Record<string, string> = {
  // تجميل وعناية شخصية
  salon: "HairSalon",
  "barber-salon": "BarberShop",
  "womens-salon": "BeautySalon",
  barber: "BarberShop",
  "spa-wellness": "DaySpa",
  spa: "DaySpa",

  // ضيافة وشقق مفروشة وفنادق
  hotels: "LodgingBusiness",
  hotel: "LodgingBusiness",
  "furnished-apartments": "LodgingBusiness",

  // أغذية ومشروبات
  restaurant: "Restaurant",
  cafe: "CafeOrCoffeeShop",

  // رعاية صحية وطبية وبيطرية
  healthcare: "MedicalClinic",
  clinic: "MedicalClinic",
  dentist: "Dentist",
  veterinary: "VeterinaryCare",

  // سيارات وورش وصيانة
  "car-care": "AutoRepair",
  "auto-repair": "AutoRepair",
  "car-wash": "AutoWash",
  maintenance: "HomeAndConstructionBusiness",
  cleaning: "HomeAndConstructionBusiness",
  renovation: "GeneralContractor",

  // خدمات مهنية واستشارية وتقنية
  legal: "LegalService",
  consulting: "ProfessionalService",
  "tech-digital": "ProfessionalService",
  "it-support": "ProfessionalService",
  "app-development": "ProfessionalService",
  training: "EducationalOrganization",
  tutoring: "EducationalOrganization",

  // رياضة ولياقة
  fitness: "HealthClub",
  bodybuilding: "HealthClub",

  // تجارة وتجزئة وسياحة
  commerce: "Store",
  store: "Store",
  tailoring: "LocalBusiness",
  photography: "PhotographyBusiness",
  travel: "TravelAgency",
  events: "EntertainmentBusiness",
  security: "SecurityService",
  other: "LocalBusiness",
};

function parseHour(value: unknown): string | null {
  const text = typeof value === "string" ? value.trim() : "";
  if (!/^\d{1,2}:\d{2}$/.test(text)) return null;
  const [h, m] = text.split(":");
  return `${h.padStart(2, "0")}:${m}`;
}

function extractNumericPrice(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") return undefined;
  const match = value.match(/\d+(?:\.\d+)?/);
  return match ? match[0] : undefined;
}

function resolveSchemaType(client: StorefrontClient, config: Record<string, unknown>): string {
  const featured = typeof config.featuredActivity === "string" ? config.featuredActivity.trim().toLowerCase() : "";
  if (featured && SAUDI_SCHEMA_TYPE_MAP[featured]) {
    return SAUDI_SCHEMA_TYPE_MAP[featured];
  }

  const enabledActs = Array.isArray(config.enabledActivities) ? config.enabledActivities : [];
  for (const act of enabledActs) {
    if (typeof act === "string") {
      const key = act.trim().toLowerCase();
      if (SAUDI_SCHEMA_TYPE_MAP[key]) return SAUDI_SCHEMA_TYPE_MAP[key];
    }
  }

  const activity = typeof config.activity === "string" ? config.activity.trim().toLowerCase() : "";
  if (activity && SAUDI_SCHEMA_TYPE_MAP[activity]) {
    return SAUDI_SCHEMA_TYPE_MAP[activity];
  }

  const clientType = String(client.type || "").trim().toLowerCase();
  if (clientType && SAUDI_SCHEMA_TYPE_MAP[clientType]) {
    return SAUDI_SCHEMA_TYPE_MAP[clientType];
  }

  return "LocalBusiness";
}

interface WorkingHoursInput {
  start?: unknown;
  end?: unknown;
  shifts?: Array<{ start?: unknown; end?: unknown }>;
  friday?: { start?: unknown; end?: unknown; closed?: boolean };
  days?: Record<
    string,
    | Array<{ start?: unknown; end?: unknown }>
    | { closed?: boolean; shifts?: Array<{ start?: unknown; end?: unknown }>; start?: unknown; end?: unknown }
  >;
}

interface OpeningHoursSpec {
  "@type": "OpeningHoursSpecification";
  dayOfWeek: string[];
  opens: string;
  closes: string;
}

const SCHEMA_DAY_ORDER: ReadonlyArray<{ key: string; schemaDay: string }> = [
  { key: "saturday", schemaDay: "Saturday" },
  { key: "sunday", schemaDay: "Sunday" },
  { key: "monday", schemaDay: "Monday" },
  { key: "tuesday", schemaDay: "Tuesday" },
  { key: "wednesday", schemaDay: "Wednesday" },
  { key: "thursday", schemaDay: "Thursday" },
  { key: "friday", schemaDay: "Friday" },
];

const ARABIC_DIGITS_MAP: Record<string, string> = {
  "٠": "0",
  "١": "1",
  "٢": "2",
  "٣": "3",
  "٤": "4",
  "٥": "5",
  "٦": "6",
  "٧": "7",
  "٨": "8",
  "٩": "9",
};

function toLatinDigits(text: string): string {
  return text.replace(/[٠-٩]/g, (d) => ARABIC_DIGITS_MAP[d] ?? d);
}

function parseFlexibleTime(raw: string): string | null {
  const cleaned = toLatinDigits(raw).trim().toLowerCase();
  const match = cleaned.match(/^(\d{1,2})(?::(\d{2}))?\s*(ص|م|صباحا|صباحاً|مساء|مساءً|ليلا|ليلاً|am|pm)?$/i);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2] ?? "0");
  const meridiem = (match[3] || "").toLowerCase();
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || minutes > 59) return null;
  if (meridiem === "م" || meridiem === "مساء" || meridiem === "مساءً" || meridiem === "ليلا" || meridiem === "ليلاً" || meridiem === "pm") {
    if (hours < 12) hours += 12;
    else if (hours === 12 && (meridiem === "ليلا" || meridiem === "ليلاً")) hours = 23;
  } else if (meridiem === "ص" || meridiem === "صباحا" || meridiem === "صباحاً" || meridiem === "am") {
    if (hours === 12) hours = 0;
  }
  if (hours === 24 && minutes === 0) return "23:59";
  if (hours < 0 || hours > 23) return null;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function groupDayShifts(entries: Array<{ day: string; opens: string; closes: string }>): OpeningHoursSpec[] {
  const byRange = new Map<string, { days: string[]; opens: string; closes: string }>();
  for (const item of entries) {
    const key = `${item.opens}-${item.closes}`;
    const bucket = byRange.get(key);
    if (bucket) {
      if (!bucket.days.includes(item.day)) bucket.days.push(item.day);
    } else {
      byRange.set(key, { days: [item.day], opens: item.opens, closes: item.closes });
    }
  }
  return Array.from(byRange.values()).map((entry) => ({
    "@type": "OpeningHoursSpecification",
    dayOfWeek: entry.days,
    opens: entry.opens,
    closes: entry.closes,
  }));
}

function parseTextOpeningHours(rawText?: unknown): OpeningHoursSpec[] | undefined {
  if (typeof rawText !== "string" || !rawText.trim()) return undefined;
  const text = toLatinDigits(rawText).trim();
  const allDays = SCHEMA_DAY_ORDER.map((d) => d.schemaDay);

  if (/24\s*(?:ساعة|hours|hrs|\/7)/i.test(text)) {
    return [{ "@type": "OpeningHoursSpecification", dayOfWeek: allDays, opens: "00:00", closes: "23:59" }];
  }

  const fridayClosed = /(?:الجمعة|جمعة|friday)\s*[:\-]?\s*(?:مغلق|closed)/i.test(text);
  const satToThu = ["Saturday", "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday"];
  const rangeRe = /(\d{1,2}(?::\d{2})?\s*(?:ص|م|صباحاً|صباحا|مساءً|مساء|ليلاً|ليلا|am|pm)?)\s*(?:-|–|—|إلى|الى|to)\s*(\d{1,2}(?::\d{2})?\s*(?:ص|م|صباحاً|صباحا|مساءً|مساء|ليلاً|ليلا|am|pm)?)/gi;

  const segments = text.split("|").map((s) => s.trim()).filter(Boolean);
  const dayPairs: Array<{ day: string; opens: string; closes: string }> = [];

  for (const seg of segments) {
    if (/(?:مغلق|closed)/i.test(seg) && !rangeRe.test(seg)) {
      rangeRe.lastIndex = 0;
      continue;
    }
    rangeRe.lastIndex = 0;
    const ranges: Array<{ opens: string; closes: string }> = [];
    let m: RegExpExecArray | null;
    while ((m = rangeRe.exec(seg)) !== null) {
      const opens = parseFlexibleTime(m[1]);
      const closes = parseFlexibleTime(m[2]);
      if (opens && closes) ranges.push({ opens, closes });
    }
    if (!ranges.length) continue;

    let segDays: string[] = [];
    if (/السبت\s*[-–]\s*الأربعاء|السبت\s*[-–]\s*الاربعاء/i.test(seg)) {
      segDays = ["Saturday", "Sunday", "Monday", "Tuesday", "Wednesday"];
    } else if (/السبت\s*[-–]\s*الخميس/i.test(seg)) {
      segDays = satToThu;
    } else if (/الخميس/i.test(seg)) {
      segDays = ["Thursday"];
    } else if (/الجمعة/i.test(seg)) {
      segDays = ["Friday"];
    } else if (/يومياً|يوميا|daily|every\s*day/i.test(seg)) {
      segDays = fridayClosed ? satToThu : allDays;
    } else {
      segDays = fridayClosed ? satToThu : allDays;
    }

    for (const day of segDays) {
      for (const r of ranges) {
        dayPairs.push({ day, opens: r.opens, closes: r.closes });
      }
    }
  }

  const grouped = groupDayShifts(dayPairs);
  return grouped.length > 0 ? grouped : undefined;
}

function buildSaudiOpeningHours(
  workingHours?: WorkingHoursInput,
  fallbackTextHours?: unknown
): OpeningHoursSpec[] | undefined {
  // 1. Per-day structured schedule (e.g., Rewa split shifts & Friday closed)
  if (workingHours?.days && typeof workingHours.days === "object" && Object.keys(workingHours.days).length > 0) {
    const entries: Array<{ day: string; opens: string; closes: string }> = [];
    for (const { key, schemaDay } of SCHEMA_DAY_ORDER) {
      const dayEntry = workingHours.days[key];
      if (!dayEntry) continue;
      if (Array.isArray(dayEntry)) {
        for (const shift of dayEntry) {
          const opens = parseHour(shift?.start);
          const closes = parseHour(shift?.end);
          if (opens && closes) entries.push({ day: schemaDay, opens, closes });
        }
      } else if (typeof dayEntry === "object" && dayEntry.closed !== true) {
        const shifts = Array.isArray(dayEntry.shifts)
          ? dayEntry.shifts
          : dayEntry.start && dayEntry.end
            ? [{ start: dayEntry.start, end: dayEntry.end }]
            : [];
        for (const shift of shifts) {
          const opens = parseHour(shift?.start);
          const closes = parseHour(shift?.end);
          if (opens && closes) entries.push({ day: schemaDay, opens, closes });
        }
      }
    }
    const grouped = groupDayShifts(entries);
    if (grouped.length > 0) return grouped;
  }

  // 2. Shared shifts array
  if (Array.isArray(workingHours?.shifts) && workingHours.shifts.length > 0) {
    const satToThu = ["Saturday", "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday"];
    const specs: OpeningHoursSpec[] = [];
    for (const shift of workingHours.shifts) {
      const opens = parseHour(shift?.start);
      const closes = parseHour(shift?.end);
      if (!opens || !closes) continue;
      specs.push({
        "@type": "OpeningHoursSpecification",
        dayOfWeek: workingHours.friday?.closed ? satToThu : [...satToThu, "Friday"],
        opens,
        closes,
      });
    }
    if (specs.length > 0) return specs;
  }

  // 3. Simple start/end with optional Friday override
  if (workingHours) {
    const opens = parseHour(workingHours.start);
    const closes = parseHour(workingHours.end);
    if (opens && closes) {
      const specifications: OpeningHoursSpec[] = [
        {
          "@type": "OpeningHoursSpecification",
          dayOfWeek: ["Saturday", "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday"],
          opens,
          closes,
        },
      ];

      if (!workingHours.friday?.closed) {
        const friOpens = parseHour(workingHours.friday?.start) || opens;
        const friCloses = parseHour(workingHours.friday?.end) || closes;
        specifications.push({
          "@type": "OpeningHoursSpecification",
          dayOfWeek: ["Friday"],
          opens: friOpens,
          closes: friCloses,
        });
      }

      return specifications;
    }
  }

  // 4. Fallback: parse human-readable workingHours string (locationConfig / pages.contact.hoursNote)
  return parseTextOpeningHours(fallbackTextHours);
}

interface ExtractedOffer {
  "@type": "Offer";
  itemOffered: {
    "@type": "Service";
    name: string;
    description?: string;
    category?: string;
    provider: {
      "@type": string;
      name: string;
    };
  };
  price?: string;
  priceCurrency: string;
  url: string;
}

function extractTenantOffers(
  config: Record<string, unknown>,
  client: StorefrontClient,
  schemaType: string,
  bookUrl: string
): ExtractedOffer[] {
  const offers: ExtractedOffer[] = [];
  const seenIds = new Set<string>();

  const servicesObj = config.services && typeof config.services === "object" ? config.services : {};
  const enabledList = Array.isArray(config.enabled)
    ? config.enabled.map((e) => String(e).trim())
    : null;

  for (const [key, rawSvc] of Object.entries(servicesObj)) {
    if (!rawSvc || typeof rawSvc !== "object") continue;
    const svc = rawSvc as Record<string, unknown>;
    const id = String(svc.id || key).trim();
    if (enabledList && !enabledList.includes(id)) continue;
    if (svc.enabled === false || svc.hidden === true) continue;
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    const title =
      typeof svc.title === "string" && svc.title.trim()
        ? svc.title.trim()
        : typeof svc.name === "string"
          ? svc.name.trim()
          : "";
    if (!title) continue;

    const description = typeof svc.description === "string" && svc.description.trim() ? svc.description.trim() : undefined;
    const category = typeof svc.category === "string" && svc.category.trim() ? svc.category.trim() : undefined;
    const priceStr = extractNumericPrice(svc.price ?? svc.priceLabel);

    offers.push({
      "@type": "Offer",
      itemOffered: {
        "@type": "Service",
        name: title,
        description,
        category,
        provider: {
          "@type": schemaType,
          name: client.name,
        },
      },
      price: priceStr,
      priceCurrency: "SAR",
      url: `${bookUrl}#service-${id}`,
    });
  }

  if (Array.isArray(config.customServices)) {
    const servicesRecord = servicesObj as Record<string, unknown>;
    for (const rawSvc of config.customServices) {
      if (!rawSvc || typeof rawSvc !== "object") continue;
      const svc = rawSvc as Record<string, unknown>;
      const id = String(svc.id || "").trim();
      if (!id || seenIds.has(id)) continue;
      if (enabledList && !enabledList.includes(id)) continue;
      if (svc.enabled === false || svc.hidden === true) continue;
      const override = servicesRecord[id];
      if (
        override &&
        typeof override === "object" &&
        ((override as Record<string, unknown>).enabled === false ||
          (override as Record<string, unknown>).hidden === true)
      ) {
        continue;
      }
      seenIds.add(id);

      const title =
        typeof svc.title === "string" && svc.title.trim()
          ? svc.title.trim()
          : typeof svc.name === "string"
            ? svc.name.trim()
            : "";
      if (!title) continue;

      const description = typeof svc.description === "string" && svc.description.trim() ? svc.description.trim() : undefined;
      const category = typeof svc.category === "string" && svc.category.trim() ? svc.category.trim() : undefined;
      const priceStr = extractNumericPrice(svc.price ?? svc.priceLabel);

      offers.push({
        "@type": "Offer",
        itemOffered: {
          "@type": "Service",
          name: title,
          description,
          category,
          provider: {
            "@type": schemaType,
            name: client.name,
          },
        },
        price: priceStr,
        priceCurrency: "SAR",
        url: `${bookUrl}#service-${id}`,
      });
    }
  }

  // Also include enabled global catalog services that have no per-tenant override object in config.services
  if (enabledList && enabledList.length > 0) {
    const servicesRecord = servicesObj as Record<string, unknown>;
    const globalCatalog = Array.isArray(servicesJson)
      ? (servicesJson as Array<{
          id?: string;
          title?: string;
          description?: string;
          category?: string;
          price?: string;
          priceLabel?: string;
        }>)
      : [];
    const byId = new Map(globalCatalog.map((item) => [String(item.id || "").trim(), item]));
    for (const id of enabledList) {
      if (!id || seenIds.has(id)) continue;
      const override = servicesRecord[id];
      if (
        override &&
        typeof override === "object" &&
        ((override as Record<string, unknown>).enabled === false ||
          (override as Record<string, unknown>).hidden === true)
      ) {
        continue;
      }
      const catalogSvc = byId.get(id);
      if (!catalogSvc?.title) continue;
      seenIds.add(id);
      offers.push({
        "@type": "Offer",
        itemOffered: {
          "@type": "Service",
          name: catalogSvc.title.trim(),
          description: catalogSvc.description?.trim() || undefined,
          category: catalogSvc.category?.trim() || undefined,
          provider: {
            "@type": schemaType,
            name: client.name,
          },
        },
        price: extractNumericPrice(catalogSvc.price ?? catalogSvc.priceLabel),
        priceCurrency: "SAR",
        url: `${bookUrl}#service-${id}`,
      });
    }
  }

  // Also include explicit menu / menuItems arrays when present on restaurant/cafe configs
  const rawMenu = Array.isArray(config.menu)
    ? config.menu
    : Array.isArray(config.menuItems)
      ? config.menuItems
      : [];
  for (let idx = 0; idx < rawMenu.length; idx++) {
    const rawItem = rawMenu[idx];
    if (!rawItem || typeof rawItem !== "object") continue;
    const item = rawItem as Record<string, unknown>;
    if (item.enabled === false || item.hidden === true) continue;
    const id = String(item.id || `menu-${idx + 1}`).trim();
    if (seenIds.has(id)) continue;
    const title =
      typeof item.title === "string" && item.title.trim()
        ? item.title.trim()
        : typeof item.name === "string"
          ? item.name.trim()
          : "";
    if (!title) continue;
    seenIds.add(id);
    offers.push({
      "@type": "Offer",
      itemOffered: {
        "@type": "Service",
        name: title,
        description:
          typeof item.description === "string" && item.description.trim()
            ? item.description.trim()
            : undefined,
        category:
          typeof item.category === "string" && item.category.trim()
            ? item.category.trim()
            : undefined,
        provider: {
          "@type": schemaType,
          name: client.name,
        },
      },
      price: extractNumericPrice(item.price ?? item.priceLabel),
      priceCurrency: "SAR",
      url: `${bookUrl}#service-${id}`,
    });
  }

  return offers;
}

function buildFoodMenuSchema(clientName: string, offers: ExtractedOffer[]) {
  if (!offers.length) return undefined;
  const sections = new Map<string, ExtractedOffer[]>();
  for (const offer of offers) {
    const cat = offer.itemOffered.category?.trim() || "القائمة";
    const list = sections.get(cat) || [];
    list.push(offer);
    sections.set(cat, list);
  }
  return {
    "@type": "Menu",
    name: `قائمة ${clientName}`,
    hasMenuSection: Array.from(sections.entries()).map(([sectionName, items]) => ({
      "@type": "MenuSection",
      name: sectionName,
      hasMenuItem: items.map((offer) => ({
        "@type": "MenuItem",
        name: offer.itemOffered.name,
        description: offer.itemOffered.description,
        offers: {
          "@type": "Offer",
          price: offer.price,
          priceCurrency: offer.priceCurrency,
        },
      })),
    })),
  };
}

interface FaqQuestion {
  "@type": "Question";
  name: string;
  acceptedAnswer: {
    "@type": "Answer";
    text: string;
  };
}

function extractTenantFaqs(config: Record<string, unknown>): FaqQuestion[] {
  const faqs: FaqQuestion[] = [];
  const seenQ = new Set<string>();

  const activities =
    config.activities && typeof config.activities === "object"
      ? (config.activities as Record<string, unknown>)
      : {};
  const featured = typeof config.featuredActivity === "string" ? config.featuredActivity.trim() : "";

  const candidateSources: unknown[] = [
    featured && activities[featured] && typeof activities[featured] === "object"
      ? (activities[featured] as { content?: { faq?: unknown } }).content?.faq
      : null,
    config.faq,
    config.faqs,
  ];

  for (const act of Object.values(activities)) {
    if (act && typeof act === "object") {
      const subContent = (act as { content?: { faq?: unknown } }).content;
      if (subContent && subContent.faq) {
        candidateSources.push(subContent.faq);
      }
    }
  }

  for (const source of candidateSources) {
    if (!Array.isArray(source)) continue;
    for (const item of source) {
      if (!item || typeof item !== "object") continue;
      const q = String(item.q || item.question || "").trim();
      const a = String(item.a || item.answer || "").trim();
      if (q && a && !seenQ.has(q)) {
        seenQ.add(q);
        faqs.push({
          "@type": "Question",
          name: q,
          acceptedAnswer: {
            "@type": "Answer",
            text: a,
          },
        });
      }
    }
  }

  return faqs;
}

interface ExtractedReview {
  "@type": "Review";
  author: {
    "@type": "Person";
    name: string;
  };
  reviewRating: {
    "@type": "Rating";
    ratingValue: number;
    bestRating: 5;
    worstRating: 1;
  };
  reviewBody?: string;
  datePublished?: string;
}

function extractTenantReviews(config: Record<string, unknown>): ExtractedReview[] {
  const reviews: ExtractedReview[] = [];
  const rawList = Array.isArray(config.reviews)
    ? config.reviews
    : Array.isArray(config.testimonials)
      ? config.testimonials
      : [];

  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const authorName = String(r.author || r.name || r.customerName || "").trim();
    if (!authorName) continue;

    const rawRating = Number(r.rating || r.stars || r.score || 5);
    const ratingValue = Math.min(5, Math.max(1, Number.isFinite(rawRating) ? rawRating : 5));
    const reviewBody = String(r.text || r.comment || r.quote || r.body || "").trim() || undefined;
    const datePublished = typeof r.date === "string" && r.date.trim() ? r.date.trim() : undefined;

    reviews.push({
      "@type": "Review",
      author: {
        "@type": "Person",
        name: authorName,
      },
      reviewRating: {
        "@type": "Rating",
        ratingValue,
        bestRating: 5,
        worstRating: 1,
      },
      reviewBody,
      datePublished,
    });

    if (reviews.length >= 10) break;
  }

  return reviews;
}

export async function localBusinessJsonLd(
  client: StorefrontClient,
  opts?: { requestHost?: string | null }
) {
  const key = client.slug.trim().toLowerCase();
  const row = await fetchTenantRow(key);
  const baseConfig = row?.config_data || {};
  const config =
    key === "rewa"
      ? applyRewaDefaults(baseConfig)
      : key === "almahrusa"
        ? applyAlmahrusaDefaults(baseConfig)
        : key === "rewaq"
          ? applyRewaqDefaults(baseConfig)
          : baseConfig;

  const canonicalOrigin = await tenantCanonicalOrigin(client.slug, opts?.requestHost);
  const website = `${canonicalOrigin.replace(/\/$/, "")}/`;
  const area = (config.serviceArea && typeof config.serviceArea === "object" ? config.serviceArea : {}) as {
    center?: { lat?: unknown; lng?: unknown };
  };
  const lat = Number(area.center?.lat);
  const lng = Number(area.center?.lng);
  const booking =
    config.booking && typeof config.booking === "object"
      ? (config.booking as { workingHours?: WorkingHoursInput })
      : {};

  const bookUrl = canonicalOrigin.replace(/\/$/, "");
  const schemaType = resolveSchemaType(client, config);
  const locationConfig = client.locationConfig || (config.locationConfig as import("@/types/database").TenantLocationConfig | undefined);
  const pagesObj = config.pages && typeof config.pages === "object" ? (config.pages as Record<string, unknown>) : {};
  const contactPage = pagesObj.contact && typeof pagesObj.contact === "object" ? (pagesObj.contact as Record<string, unknown>) : {};
  const fallbackHoursText = locationConfig?.primaryLocation?.workingHours || contactPage.hoursNote;

  const safeLogo = toHttpsSchemaImageUrl(client.logo);
  const safeHero = toHttpsSchemaImageUrl(client.heroImage);

  // 1. الكيان الأساسي لنشاط العمل المحلي (LocalBusiness Schema)
  const localBusinessEntity: Record<string, unknown> = {
    "@type": schemaType,
    name: client.name,
    description: client.subtitle || client.tagline || undefined,
    url: website,
    image: safeHero || safeLogo || undefined,
    logo: safeLogo || undefined,
    telephone: client.phone || undefined,
    priceRange: "$$",
    address: locationConfig?.primaryLocation
      ? {
          "@type": "PostalAddress",
          addressCountry: "SA",
          addressLocality: locationConfig.primaryLocation.city || client.location || "المملكة العربية السعودية",
          streetAddress: locationConfig.primaryLocation.address || locationConfig.primaryLocation.district || undefined,
        }
      : client.location
        ? {
            "@type": "PostalAddress",
            addressCountry: "SA",
            addressLocality: client.location,
          }
        : undefined,
    geo:
      Number.isFinite(lat) && Number.isFinite(lng)
        ? { "@type": "GeoCoordinates", latitude: lat, longitude: lng }
        : undefined,
    hasMap: locationConfig?.primaryLocation?.googleMapsUrl || undefined,
    openingHoursSpecification: buildSaudiOpeningHours(booking.workingHours, fallbackHoursText),
    potentialAction: {
      "@type": "ReserveAction",
      target: {
        "@type": "EntryPoint",
        urlTemplate: bookUrl,
        inLanguage: "ar",
        actionPlatform: ["http://schema.org/DesktopWebPlatform", "http://schema.org/MobileWebPlatform"],
      },
      result: { "@type": "Reservation", name: `حجز موعد — ${client.name}` },
    },
  };

  // إدراج نطاق التغطية والمناطق المخدومة (areaServed) لمتاجر الخدمات والمقاولات والتوصيل
  if (locationConfig?.coverageRegions && locationConfig.coverageRegions.length > 0) {
    localBusinessEntity.areaServed = locationConfig.coverageRegions.map((region) => ({
      "@type": "City",
      name: region,
      containedInPlace: {
        "@type": "Country",
        name: "Saudi Arabia",
        alternateName: "المملكة العربية السعودية",
      },
    }));
  }

  // إدراج فروع المنشأة المتعددة (department / subOrganization)
  if (locationConfig?.branches && locationConfig.branches.length > 0) {
    localBusinessEntity.department = locationConfig.branches.map((b) => ({
      "@type": schemaType,
      name: b.name,
      telephone: b.phone || client.phone || undefined,
      address: {
        "@type": "PostalAddress",
        addressLocality: b.city,
        streetAddress: b.address || b.district || undefined,
        addressCountry: "SA",
      },
      hasMap: b.googleMapsUrl || undefined,
    }));
  }

  // 2. إدراج تقييمات العملاء ونجوم الظهور المعتمدة (AggregateRating Schema)
  //    Only emit when both a real numeric rating and positive review count exist.
  const verifiedRating = hasVerifiedRating(client.rating, client.reviewsCount);
  if (verifiedRating.valid && verifiedRating.ratingNum !== null && verifiedRating.countNum !== null) {
    localBusinessEntity.aggregateRating = {
      "@type": "AggregateRating",
      ratingValue: verifiedRating.ratingNum,
      reviewCount: verifiedRating.countNum,
      bestRating: 5,
      worstRating: 1,
    };
  }

  // 3. إدراج مراجعات وتقييمات العملاء الفردية (Review Schema)
  const reviews = extractTenantReviews(config);
  if (reviews.length > 0) {
    localBusinessEntity.review = reviews;
  }

  // 4. إدراج كتالوج الخدمات والأسعار والعروض (OfferCatalog / Menu Schema)
  const offers = extractTenantOffers(config, client, schemaType, bookUrl);
  if (offers.length > 0) {
    localBusinessEntity.hasOfferCatalog = {
      "@type": "OfferCatalog",
      name: `خدمات وعروض ${client.name}`,
      itemListElement: offers,
    };
    if (schemaType === "Restaurant" || schemaType === "CafeOrCoffeeShop") {
      localBusinessEntity.hasMenu = buildFoodMenuSchema(client.name, offers);
    }
  }

  // 5. استخراج الأسئلة الشائعة والأجوبة (FAQPage Schema)
  const faqs = extractTenantFaqs(config);
  const faqEntity =
    faqs.length > 0
      ? {
          "@type": "FAQPage",
          mainEntity: faqs,
        }
      : null;

  // إرجاع بنية الرسم البياني المترابط المعياري (@graph) المعترف بها رسمياً من Google Rich Results
  return {
    "@context": "https://schema.org",
    "@graph": [localBusinessEntity, ...(faqEntity ? [faqEntity] : [])],
  };
}
