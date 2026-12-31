"use client";

import React, { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { MotionConfig } from "framer-motion";
import Link from "next/link";
import type { Route } from "next";
import { usePathname } from "next/navigation";
import { useOccasion } from "@/context/OccasionContext";
import { useApp } from "@/context/AppContext";
import { UnclaimedClaimBanner } from "@/components/MagicPreviewForm";
import {
  STOREFRONT_PAGE_IDS,
  STOREFRONT_PAGE_META,
  emptyPages,
  normalizeHeaderSize,
  resolvePageLabel,
  storefrontPageHref,
  type StorefrontContactPublic,
  type StorefrontPageId,
  type StorefrontPagesPublic,
} from "@/lib/mken/pages";
import { buildBookingSlotsForDate, isLodgingTenant } from "@/lib/mken/booking-slots";
import {
  getServiceSelectorMode,
  resolveInitialBookingService,
  validateBookingModalForm,
} from "@/lib/mken/booking-service-selection";
import { LocalizedDateInput } from "@/components/ui/LocalizedDateInput";
import type { AppearancePublic } from "@/lib/mken/appearance";
import type {
  StorefrontCatalog,
  StorefrontCatalogService,
  StorefrontClient,
  StorefrontKind,
} from "@/types/database";
import { DEFAULT_CLIENTS } from "@/data/default-clients";
import { publicHeroSrc, publicStoreName } from "@/lib/mken/public-name";
import { ColorSchemeToggle } from "@/components/ColorSchemeToggle";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { useLanguage } from "@/context/LanguageContext";
import {
  getTenantTranslationEntry,
  resolveMerchantService,
  resolveMerchantText,
} from "@/lib/i18n/tenant-content";
import type { Locale, TenantTranslations } from "@/lib/i18n/config";
import type { TranslationKey } from "@/lib/i18n";
import { BrandCutout } from "@/components/PlatformMark";
import { useStorefrontColorSchemeSync } from "@/context/ColorSchemeContext";
import { applyDocumentIcon, brandIconPath, isUsableLogoSrc, publicMediaSrc, resolveLogoRenderSrc } from "@/lib/mken/logo-crop";
import { NeonSocialGlyph, WhatsappCta, WhatsappMark, type SocialPlatform } from "@/components/social/NeonSocialIcons";
import { Reveal } from "@/components/storefront/Reveal";
import {
  HEADER_SOLID_AFTER_PX,
  brandTaglineClass,
  brandTitleClass,
  desktopNavBookLinkClass,
  desktopNavLinkClass,
  desktopNavShellClass,
  headerBarContainerClass,
  headerBookCtaSizeClass,
  headerBrandClusterClass,
  headerBrandLinkClass,
  headerLogoClass,
  headerLogoFallbackClass,
  headerOverlayActive,
  headerUtilityActionsClass,
  isFullBleedHero,
  largeDesktopNavRowClass,
  mobileNavLinkClass,
  mobileNavShellClass,
  storefrontHeaderClass,
  visitorLoginClass,
} from "@/lib/mken/hero-presentation";
import NeonSocialRow from "@/components/social/NeonSocialRow";
import {
  buildBookingWhatsappText,
  buildInquiryWhatsappText,
  buildWhatsappClickUrl,
  openWhatsappClick,
} from "@/lib/mken/wa-click";
import { newBookingId, submitPublicBooking } from "@/lib/mken/book-request";
import SocialAuthButtons from "@/components/auth/SocialAuthButtons";
import type { StorefrontSsrSummary } from "@/lib/mken/storefront-ssr";
import {
  adaptResolvedTenantTheme,
  getContrastTextColor,
  hexToRgba,
  normalizeTenantTheme,
  readableAccentOnSurface,
  resolveTenantTheme,
  tenantThemeCssVars,
  type ResolvedTenantTheme,
  type TenantThemeConfig,
} from "@/lib/mken/theme";
import {
  CalendarCheck,
  Loader2,
  LogIn,
  LogOut,
  MapPin,
  Phone,
  X,
  Zap,
} from "lucide-react";

const SOCIAL_GLYPH_IDS = new Set<string>([
  "twitter",
  "tiktok",
  "instagram",
  "snapchat",
  "whatsapp",
  "youtube",
  "facebook",
  "linkedin",
  "telegram",
]);

function isSocialPlatform(id: string): id is SocialPlatform {
  return SOCIAL_GLYPH_IDS.has(id);
}

export function StorefrontSocialLinks({
  items,
  size = "sm",
  excludeWhatsapp = true,
}: {
  items: StorefrontContactPublic["social"];
  size?: "sm" | "md";
  excludeWhatsapp?: boolean;
}) {
  const { t: _t } = useLanguage();
  const rows = items.filter((row) => row.url && (excludeWhatsapp ? row.id !== "whatsapp" : true));
  if (!rows.length) return null;
  const box = size === "md" ? "w-12 h-12" : "w-10 h-10";
  const glyph = size === "md" ? 28 : 22;
  return (
    <nav className="flex flex-wrap items-center gap-2" aria-label={_t("ui.s1262")}>
      {rows.map((row) => {
        const label = isSocialPlatform(row.id)
          ? _t(`system.social.${row.id}` as TranslationKey)
          : row.name;
        return (
          <a
            key={row.id}
            href={row.url}
            target="_blank"
            rel="noopener noreferrer"
            title={label}
            aria-label={label}
            className={`inline-flex items-center justify-center rounded-2xl bg-surface-2 border border-line hover:border-amber-500/50 hover:bg-surface transition ${box}`}
          >
            {isSocialPlatform(row.id) ? (
              <NeonSocialGlyph platform={row.id} size={glyph} />
            ) : (
              <span className="text-base" aria-hidden>
                {row.icon || label}
              </span>
            )}
            <span className="sr-only">{label}</span>
          </a>
        );
      })}
    </nav>
  );
}

export interface StorefrontServiceOption {
  id: string;
  name: string;
  badge: string;
  price: string;
  features: string[];
  image: string;
  description: string;
  popular?: boolean;
  category?: string;
}

type LoadState = "loading" | "ready" | "missing";

export interface StorefrontContextValue {
  slug: string;
  pathname: string;
  storeClient: StorefrontClient;
  catalog: StorefrontCatalog;
  appearance: AppearancePublic | null;
  pages: StorefrontPagesPublic;
  contactExtras: StorefrontContactPublic;
  tenantTranslations?: TenantTranslations;
  kind: StorefrontKind;
  isSalon: boolean;
  isHotel: boolean;
  isCommerce: boolean;
  accentColor: string;
  theme: ResolvedTenantTheme;
  servicesNavLabel: string;
  currentServices: StorefrontServiceOption[];
  storeInfo: {
    name: string;
    tagline: string;
    subtitle: string;
    location: string;
    phone: string;
    whatsapp: string;
    rating: string;
    reviewsCount: string;
    heroImage: string;
    logo: string;
    demoNotice: string;
    discountEnabled?: boolean;
    commercialRegistryName?: string;
    commercialRegistryNumber?: string;
  };
  href: (page: StorefrontPageId) => string;
  whatsappHref: string;
  whatsappEnabled: boolean;
  showLocation: boolean;
  bookingEnabled: boolean;
  openBooking: (srv?: StorefrontServiceOption) => void;
}

const StorefrontContext = createContext<StorefrontContextValue | null>(null);

export function useStorefront(): StorefrontContextValue {
  const ctx = useContext(StorefrontContext);
  if (!ctx) throw new Error("useStorefront must be used inside StorefrontFrame");
  return ctx;
}

export function useOptionalStorefront(): StorefrontContextValue | null {
  return useContext(StorefrontContext);
}

function catalogServiceToOption(
  service: StorefrontCatalogService,
  priceFallback: string,
  locale: Locale,
  translations?: TenantTranslations
): StorefrontServiceOption {
  const resolved = resolveMerchantService(service, locale, translations);
  return {
    id: service.id,
    name: resolved.name,
    badge: resolved.badge,
    price: service.price || priceFallback,
    features: resolved.features,
    image: service.image,
    description: resolved.description,
    popular: service.popular,
    category: resolved.category,
  };
}

export function localizeKnownStorefrontCta(
  rawLabel: string | undefined,
  opts: { isCommerce: boolean; isHotel: boolean; locale: Locale; t: (key: TranslationKey) => string }
): string {
  const trimmed = (rawLabel || "").trim();
  if (!trimmed) {
    return opts.isCommerce
      ? opts.t("storefront.cta.orderNow")
      : opts.isHotel
        ? opts.t("storefront.cta.bookStay")
        : opts.t("storefront.cta.bookNow");
  }
  if (opts.locale === "en") {
    if (trimmed === "احجز موعدك") return opts.t("storefront.cta.bookNow");
    if (trimmed === "احجز إقامتك") return opts.t("storefront.cta.bookStay");
    if (trimmed === "اطلب الآن") return opts.t("storefront.cta.orderNow");
    if (trimmed === "احجز هذه الخدمة الآن") return opts.t("storefront.cta.bookServiceNow");
  }
  return trimmed;
}

export function StorefrontFrame({
  slug,
  ssrSummary,
  children,
}: {
  slug: string;
  ssrSummary?: StorefrontSsrSummary | null;
  children: React.ReactNode;
}) {
  const { t: _t } = useLanguage();
  const pathname = usePathname() || "/";
  const { occasionDetails } = useOccasion();
  const { showToast, user, logout } = useApp();
  const { locale, t, setStorefrontLocaleScope } = useLanguage();
  const [tenantTranslations, setTenantTranslations] = useState<TenantTranslations | undefined>(undefined);
  const [storeClient, setStoreClient] = useState<StorefrontClient | null>(null);
  const [catalog, setCatalog] = useState<StorefrontCatalog | null>(null);
  const [appearance, setAppearance] = useState<AppearancePublic | null>(null);
  const [tenantTheme, setTenantTheme] = useState<TenantThemeConfig | undefined>(
    () => ssrSummary?.theme
  );
  const [pages, setPages] = useState<StorefrontPagesPublic>(emptyPages());
  const [contactExtras, setContactExtras] = useState<StorefrontContactPublic>({
    emails: [],
    social: [],
    hoursStart: "",
    hoursEnd: "",
    map: null,
  });
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [bookingOpen, setBookingOpen] = useState(false);
  const [selectedService, setSelectedService] = useState<StorefrontServiceOption | null>(null);
  const [clientName, setClientName] = useState("");
  const [clientPhone, setClientPhone] = useState("");
  const [bookingDate, setBookingDate] = useState("");
  const [bookingTime, setBookingTime] = useState("16:00");
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!user) return;
    setClientName((current) => current || user.full_name || "");
    setClientPhone((current) => current || user.phone || "");
  }, [user]);

  // Live Preview Event Listener (Micro-Reconciler connection)
  useEffect(() => {
    const handlePreviewPatch = (e: Event) => {
      const patches = (e as CustomEvent).detail;
      if (!Array.isArray(patches)) return;
      setStoreClient((prev) => {
        const base = prev || ({
          slug: slug || "demo",
          name: "متجر مكّن التجريبي",
          tagline: "أشهى المأكولات والمنتجات بجودة عالية",
          subtitle: "مرحباً بك في المتجر التجريبي",
          type: "restaurant",
          phone: "+966501234567",
          whatsapp: "966501234567",
          location: "الرياض - المملكة العربية السعودية",
          rating: "",
          reviewsCount: "",
          heroImage: "",
          logo: "",
          commercialRegistryName: "مؤسسة المتجر التجريبي",
          commercialRegistryNumber: "1010998877",
          demoNotice: "معاينة تجريبية مؤمنة - غير صالحة للأغراض التجارية أو الضريبية",
          theme: "emerald",
          couponCode: "",
          discountText: "",
          promoTitle: "",
        } as StorefrontClient);
        const copy = { ...base };
        for (const p of patches) {
          if (p.path === "/client/name") copy.name = p.value;
          if (p.path === "/client/tagline") copy.tagline = p.value;
          if (p.path === "/client/subtitle") copy.subtitle = p.value;
        }
        return copy;
      });
      setLoadState("ready");
    };

    window.addEventListener("mken-preview-patch", handlePreviewPatch);
    return () => window.removeEventListener("mken-preview-patch", handlePreviewPatch);
  }, [slug]);

  useEffect(() => {
    if (!slug) {
      setLoadState("missing");
      return;
    }
    let cancelled = false;
    setLoadState("loading");
    setTenantTheme(ssrSummary?.theme);

    const initSyntheticStore = () => {
      const foundClient = DEFAULT_CLIENTS.find((c) => c.slug === slug);
      if (foundClient) {
        setStoreClient({
          slug: foundClient.slug,
          name: foundClient.name,
          tagline: foundClient.tagline || "",
          subtitle: foundClient.subtitle || "",
          type: foundClient.type,
          phone: foundClient.phone || "+966501234567",
          whatsapp: foundClient.whatsapp || "966501234567",
          location: foundClient.location || "المملكة العربية السعودية",
          rating: foundClient.rating || "",
          reviewsCount: foundClient.reviewsCount || "",
          heroImage: foundClient.heroImage || "",
          logo: foundClient.logo || "",
          commercialRegistryName: foundClient.commercialRegistryName || "",
          commercialRegistryNumber: foundClient.commercialRegistryNumber || "",
          demoNotice: foundClient.demoNotice || "معاينة تجريبية مؤمنة - منصة مكّن",
          theme: foundClient.theme || "emerald",
          couponCode: foundClient.couponCode || "",
          discountText: foundClient.discountText || "",
          promoTitle: foundClient.promoTitle || "",
        });

        if (slug === "qasr-najd") {
          setCatalog({
            kind: "generic",
            featuredActivity: "restaurant",
            activities: [],
            services: [
              {
                id: "qn-01",
                activityId: "restaurant",
                duration: "",
                name: "كبسة حاشي بلدي طازج",
                badge: "الأكثر طلباً",
                price: "75 ر.س",
                features: ["لحم حاشي بلدي طازج", "أرز بشاور فاخر", "سلطة حارة ومخلل"],
                image: "https://images.unsplash.com/photo-1541544741938-0af808871cc0?auto=format&fit=crop&w=600&q=80",
                description: "مطهو على الطريقة النجدية الأصيلة مع بهارات قصر نجد الخاصة وتوابل الزعفران.",
                popular: true,
                category: "الأطباق الرئيسية",
              },
              {
                id: "qn-02",
                activityId: "restaurant",
                duration: "",
                name: "جريش نجدي بالمسمنة والسمن البري",
                badge: "طبق تراثي",
                price: "35 ر.س",
                features: ["قمح حب مجروش", "مسمنة بصل مكرمل", "سمن بري غنم"],
                image: "https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=600&q=80",
                description: "مطهو على نار هادئة لساعات طويلة حتى يكتسب القوام الكريمي والمذاق الغني.",
                popular: true,
                category: "شعبيات نجد",
              },
              {
                id: "qn-03",
                activityId: "restaurant",
                duration: "",
                name: "قرصان نجد باللحم البلدي والخضار",
                badge: "مميز",
                price: "30 ر.س",
                features: ["رقاق قمح مسبك", "خضار مشكلة طازجة", "مرق لحم غني"],
                image: "https://images.unsplash.com/photo-1512621776951-a57141f2eefd?auto=format&fit=crop&w=600&q=80",
                description: "طبقات من رقاق القرصان المسقي بمرق اللحم والخضار النجدية الشهية.",
                popular: false,
                category: "شعبيات نجد",
              },
              {
                id: "qn-04",
                activityId: "restaurant",
                duration: "",
                name: "دلة قهوة سعودية مع خلاص القصيم الفاخر",
                badge: "ضيافة ملكية",
                price: "45 ر.س",
                features: ["بن هرري محمص بدرجة شقراء", "هيل وزعفران سوبر نقيل", "تمر خلاص مكنوز"],
                image: "https://images.unsplash.com/photo-1514432324607-a09d9b4aefdd?auto=format&fit=crop&w=600&q=80",
                description: "رمز الكرم والضيافة السعودية تُقدم ساخنة في دلة رسلان مع الفنجان والتمر الفاخر.",
                popular: true,
                category: "المشروبات والضيافة",
              },
            ],
          });
        } else if (slug === "arkan-spa") {
          setCatalog({
            kind: "salon",
            featuredActivity: "spa-wellness",
            activities: [],
            services: [
              {
                id: "ark-01",
                activityId: "spa-wellness",
                duration: "",
                name: "باقة العريس الملكية المتكاملة VIP",
                badge: "باقة النخبة",
                price: "650 ر.س",
                features: ["حلاقة ملكية وتحديد لحية", "تنظيف بشرة هيدرافاشيل", "مساج استرخائي 45 دقيقة", "بديكير ومناكير سبا"],
                image: "https://images.unsplash.com/photo-1503951914875-452162b0f3f1?auto=format&fit=crop&w=600&q=80",
                description: "عناية متكاملة قبل المناسبات الكبرى في جناح خاص بأعلى معايير التعقيم والخصوصية.",
                popular: true,
                category: "باقات المناسبات",
              },
              {
                id: "ark-02",
                activityId: "spa-wellness",
                duration: "",
                name: "حلاقة ملكية وتحديد اللحية بالموس الإيطالي",
                badge: "الأكثر طلباً",
                price: "85 ر.س",
                features: ["فوطة بخار ساخنة مهدئة", "تحديد دقيق للشوارب واللحية", "سيروم مغذي بالزيوت الطبيعية"],
                image: "https://images.unsplash.com/photo-1621605815971-fbc98d665033?auto=format&fit=crop&w=600&q=80",
                description: "تجربة حلاقة دقيقة تمنحك إطلالة مهندمة وتغذي مسامات الجلد وبصيلات اللحية.",
                popular: true,
                category: "الحلاقة والتشذيب",
              },
              {
                id: "ark-03",
                activityId: "spa-wellness",
                duration: "",
                name: "جلسة تنظيف بشرة هيدرافاشيل عميق",
                badge: "عناية طبية",
                price: "220 ر.س",
                features: ["إزالة الرؤوس السوداء والشوائب", "تقشير مائي غير جراحي", "حقن سيروم حمض الهيالورونيك"],
                image: "https://images.unsplash.com/photo-1570172619644-dfd03ed5d881?auto=format&fit=crop&w=600&q=80",
                description: "تجديد شباب البشرة والتخلص من علامات الإرهاق وأشعة الشمس في 45 دقيقة.",
                popular: false,
                category: "العناية بالبشرة",
              },
              {
                id: "ark-04",
                activityId: "spa-wellness",
                duration: "",
                name: "مساج الأحجار البركانية الساخنة (Hot Stone)",
                badge: "استرخاء عميق",
                price: "280 ر.س",
                features: ["أحجار بازلتية دافئة", "زيوت لافندر وإكليل الجبل", "إرخاء العضلات المتشنجة"],
                image: "https://images.unsplash.com/photo-1544161515-4ab6ce6db874?auto=format&fit=crop&w=600&q=80",
                description: "جلسة علاجية تزيل الضغوط وتنشط الدورة الدموية بإشراف أخصائي مساج محترف.",
                popular: true,
                category: "السبا والمساج",
              },
            ],
          });
        } else if (slug === "dar-maysan") {
          setCatalog({
            kind: "commerce",
            featuredActivity: "commerce",
            activities: [],
            services: [
              {
                id: "dm-01",
                activityId: "commerce",
                duration: "",
                name: "دهن عود براشين ملكي قديم (ربع تولة)",
                badge: "نادر ومميز",
                price: "420 ر.س",
                features: ["تقطير حطبي تقليدي", "نكهة سويتية بخورية فواحة", "ثبات على الشماغ لأكثر من 48 ساعة"],
                image: "https://images.unsplash.com/photo-1592945403244-b3fbafd7f539?auto=format&fit=crop&w=600&q=80",
                description: "دهن عود معتق مستخرج من غابات براشين التايلندية العريقة، مصفى ومحفوظ في قنينة كريستال فاخرة.",
                popular: true,
                category: "أدهان العود الفاخرة",
              },
              {
                id: "dm-02",
                activityId: "commerce",
                duration: "",
                name: "بخور مروكي دبل سوبر محسن فاخر (أوقية)",
                badge: "الأكثر مبيعاً",
                price: "290 ر.س",
                features: ["كسر مباخر كبيرة", "زبد كثيف مستمر", "خالي من رائحة المستكة أو الاحتراق"],
                image: "https://images.unsplash.com/photo-1608571423902-eed4a5ad8108?auto=format&fit=crop&w=600&q=80",
                description: "رائحة باردة فخمة تملأ أرجاء المجالس وصالات المناسبات والضيافة برائحة العود الأصيل.",
                popular: true,
                category: "أخشاب العود والبخور",
              },
              {
                id: "dm-03",
                activityId: "commerce",
                duration: "",
                name: "عطر ميسان رويال نيش (Extrait de Parfum 100ml)",
                badge: "إصدار حصري",
                price: "380 ر.س",
                features: ["تركيز عطري 35%", "مزيج العود والعنبر والزعفران", "توقيع عطري لا يُنسى"],
                image: "https://images.unsplash.com/photo-1523293182086-7651a899d37f?auto=format&fit=crop&w=600&q=80",
                description: "عطر فاخر يجمع بين دفء الشرق وأناقة العطور العالمية في زجاجة ثقيلة بتصميم مهيب.",
                popular: false,
                category: "عطور النيش",
              },
              {
                id: "dm-04",
                activityId: "commerce",
                duration: "",
                name: "صندوق الإهداء التذكاري دار ميسان VIP",
                badge: "هدايا فاخرة",
                price: "850 ر.س",
                features: ["صندوق خشبي مبطن بالمخمل", "دهن عود + أوقية مروكي + عطر ميسان", "كتابة الاسم بالذهب"],
                image: "https://images.unsplash.com/photo-1549465220-1a8b9238cd48?auto=format&fit=crop&w=600&q=80",
                description: "الهدية المثالية للتعبير عن التقدير في الأعياد والأعراس والمناسبات الرسمية.",
                popular: true,
                category: "بوكسات الإهداء",
              },
            ],
          });
        } else if (slug === "saj") {
          setCatalog({
            kind: "generic",
            featuredActivity: "restaurant",
            activities: [
              {
                id: "restaurant",
                title: "فطائر ومشاوي الصاج",
                shortTitle: "صاج",
                icon: "Utensils",
                tagline: "طازج يومياً",
              },
            ],
            services: [
              {
                id: "saj-01",
                activityId: "restaurant",
                duration: "10-15 دقيقة",
                name: "فطيرة شاورما صاج جامبو بالجبنة السائلة",
                badge: "الأكثر طلباً",
                price: "24 ر.س",
                features: ["دجاج متبل طازج", "خبز صاج رقيق مخبوز طازجاً", "ثومية وجبنة ذائبة ومخلل"],
                image: "https://images.unsplash.com/photo-1561651823-34feb02250e4?auto=format&fit=crop&w=600&q=80",
                description: "شاورما دجاج محضرة على صاج ساخن مع صوص الثومية الخاص والجبنة الموتزاريلا الذائبة.",
                popular: true,
                category: "فطائر وشاورما الصاج",
              },
              {
                id: "saj-02",
                activityId: "restaurant",
                duration: "15-20 دقيقة",
                name: "صحن مشاوي مشكل صاج على الفحم",
                badge: "وجبة عائلية",
                price: "68 ر.س",
                features: ["شيش طاووق وكباب لحم", "خبز صاج ساخن", "حمص ومتبل وبطاطس مقلية"],
                image: "https://images.unsplash.com/photo-1555939594-58d7cb561ad1?auto=format&fit=crop&w=600&q=80",
                description: "تشكيلة من أسياخ المشاوي الطازجة المشوية على الفحم مع خبز الصاج الطازج والمقبلات.",
                popular: true,
                category: "مشاوي الصاج",
              },
              {
                id: "saj-03",
                activityId: "restaurant",
                duration: "10 دقائق",
                name: "فطيرة جبنة حلوم وزعتر بلدي على الصاج",
                badge: "فطور ومساء",
                price: "16 ر.س",
                features: ["جبنة حلوم قبرصي مشوية", "زعتر فلسطيني بالسمسم", "طماطم ونعناع طازج"],
                image: "https://images.unsplash.com/photo-1509722747041-616f39b57569?auto=format&fit=crop&w=600&q=80",
                description: "فطيرة صاج مقرمشة محشوة بقطع الحلوم المشوي وزيت الزيتون البكر والنعناع.",
                popular: false,
                category: "معجنات وفطائر",
              },
              {
                id: "saj-04",
                activityId: "restaurant",
                duration: "5 دقائق",
                name: "عصير صاج عوار قلب طازج (لتر عائلي)",
                badge: "طازج 100%",
                price: "28 ر.س",
                features: ["مانجو وفراولة طبيعية", "آيس كريم فانيلا", "قطع موز ومكسرات"],
                image: "https://images.unsplash.com/photo-1553530666-ba11a7da3888?auto=format&fit=crop&w=600&q=80",
                description: "خلطة صاج المنعشة من الفواكه الطبيعية الطازجة مع الآيس كريم لترطيب وانتعاش يدوم.",
                popular: true,
                category: "المشروبات والعصائر",
              },
            ],
          } as unknown as StorefrontCatalog);
        }
        setLoadState("ready");
        return;
      }

      setStoreClient({
        slug: slug || "demo",
        name: "متجر مكّن التجريبي",
        tagline: "أشهى المأكولات والمنتجات بجودة عالية",
        subtitle: "مرحباً بك في المتجر التجريبي، استكشف المنتجات واحجز خدماتك بكل سهولة",
        type: "restaurant",
        phone: "+966501234567",
        whatsapp: "966501234567",
        location: "الرياض - المملكة العربية السعودية",
        rating: "",
        reviewsCount: "",
        heroImage: "",
        logo: "",
        commercialRegistryName: "مؤسسة المتجر التجريبي",
        commercialRegistryNumber: "1010998877",
        demoNotice: "معاينة تجريبية مؤمنة - غير صالحة للأغراض التجارية أو الضريبية",
        theme: "emerald",
        couponCode: "",
        discountText: "",
        promoTitle: "",
      });
      setCatalog({
        kind: "generic",
        featuredActivity: "storefront",
        activities: [],
        services: [
          {
            id: "srv-01",
            activityId: "storefront",
            duration: "",
            name: "الخدمة التجريبية الأولى",
            badge: "الأكثر طلباً",
            price: "150 ر.س",
            features: ["جودة استثنائية", "تنفيذ فوري", "دعم متواصل"],
            image: "",
            description: "وصف الخدمة التجريبية لعرض شكل البطاقات في المتجر",
            popular: true,
            category: "خدمات مميزة",
          },
          {
            id: "srv-02",
            activityId: "storefront",
            duration: "",
            name: "الخدمة التجريبية الثانية",
            badge: "عرض خاص",
            price: "95 ر.س",
            features: ["خدمة سريعة", "ضمان معتمد"],
            image: "",
            description: "وصف توضيحي للخدمة الثانية لاختبار تجربة المستخدم والتنسيق",
            popular: false,
            category: "خدمات عامة",
          },
        ],
      });
      setLoadState("ready");
    };

    const path = `/api/clients/${encodeURIComponent(slug)}`;
    const platformUrl = `https://www.mken.live${path}`;
    const readJson = (res: Response) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status))));
    const isStorefrontPayload = (data: { success?: boolean; client?: unknown; catalog?: unknown } | null) =>
      Boolean(data?.success && data.client && data.catalog);
    const fetchOpts: RequestInit = { cache: "no-store" };
    fetch(path, fetchOpts)
      .then(readJson)
      .then((data) => (isStorefrontPayload(data) ? data : Promise.reject(new Error("incomplete"))))
      .catch(() => fetch(platformUrl, fetchOpts).then(readJson))
      .then((data) => {
        if (cancelled) return;
        if (data?.success && data.client && data.catalog) {
          setStoreClient({
            ...data.client,
            heroImage: publicMediaSrc(data.client.heroImage || ""),
            logo: publicMediaSrc(data.client.logo || "") || data.client.logo,
          });
          setCatalog({
            ...data.catalog,
            services: (data.catalog.services || []).map((service: StorefrontCatalogService) => ({
              ...service,
              image: publicMediaSrc(service.image || ""),
            })),
          });
          setAppearance(
            data.appearance
              ? {
                  ...data.appearance,
                  ads: {
                    primary: {
                      ...data.appearance.ads.primary,
                      image: publicMediaSrc(data.appearance.ads.primary?.image || ""),
                    },
                    secondary: (data.appearance.ads.secondary || []).map((ad: { image?: string }) => ({
                      ...ad,
                      image: publicMediaSrc(ad.image || ""),
                    })),
                  },
                }
              : null
          );
          if (data.theme || data.appearance?.theme) {
            setTenantTheme(normalizeTenantTheme(data.theme ?? data.appearance?.theme));
          } else {
            setTenantTheme(undefined);
          }
          const nextPages = data.pages || emptyPages();
          setPages({
            ...nextPages,
            home: {
              ...nextPages.home,
              partners: (nextPages.home?.partners || []).map((partner: { image?: string }) => ({
                ...partner,
                image: publicMediaSrc(partner.image || ""),
              })),
            },
            about: {
              ...nextPages.about,
              team: (nextPages.about?.team || []).map((person: { image?: string }) => ({
                ...person,
                image: publicMediaSrc(person.image || ""),
              })),
            },
            work: {
              ...nextPages.work,
              gallery: (nextPages.work?.gallery || []).map((item: { image?: string }) => ({
                ...item,
                image: publicMediaSrc(item.image || ""),
              })),
            },
          });
          setContactExtras(
            data.contactExtras || {
              emails: [],
              social: [],
              hoursStart: "",
              hoursEnd: "",
              map: null,
            }
          );
          if (data.i18n) {
            setStorefrontLocaleScope(data.i18n);
          }
          setTenantTranslations(data.translations);
          setLoadState("ready");
        } else {
          if (slug === "demo" || (typeof window !== "undefined" && window.location.search.includes("preview=true"))) {
            initSyntheticStore();
          } else {
            setLoadState("missing");
          }
        }
      })
      .catch(() => {
        if (!cancelled) {
          if (slug === "demo" || (typeof window !== "undefined" && window.location.search.includes("preview=true"))) {
            initSyntheticStore();
          } else {
            setLoadState("missing");
          }
        }
      });
    return () => {
      cancelled = true;
      setStorefrontLocaleScope(null);
    };
  }, [slug]);

  const kind: StorefrontKind = catalog?.kind || "generic";
  const isSalon = kind === "salon";
  const isHotel = kind === "hotel";
  const isCommerce = kind === "commerce";
  const tenantThemeConfig = tenantTheme ?? appearance?.theme ?? ssrSummary?.theme;
  const tenantDefaultMode = useMemo(
    () =>
      resolveTenantTheme({
        theme: tenantThemeConfig,
        customThemes: appearance?.customThemes,
        forceId: appearance?.resolvedTheme,
        activeCustomTheme: appearance?.customTheme,
        fallbackPrimary: occasionDetails.accentColor,
      }).defaultMode,
    [
      tenantThemeConfig,
      appearance?.customThemes,
      appearance?.resolvedTheme,
      appearance?.customTheme,
      occasionDetails.accentColor,
    ]
  );
  const darkModeAllowed = appearance
    ? appearance.darkModeEnabled !== false
    : ssrSummary?.darkModeEnabled !== false;
  const effectiveScheme = useStorefrontColorSchemeSync({
    defaultScheme: tenantDefaultMode,
    darkEnabled: darkModeAllowed,
    active: true,
  });
  const resolvedTheme = useMemo(
    () =>
      resolveTenantTheme({
        theme: tenantThemeConfig,
        customThemes: appearance?.customThemes,
        forceId: appearance?.resolvedTheme,
        activeCustomTheme: appearance?.customTheme,
        fallbackPrimary: occasionDetails.accentColor,
        displayMode: effectiveScheme,
      }),
    [
      tenantThemeConfig,
      appearance?.customThemes,
      appearance?.resolvedTheme,
      appearance?.customTheme,
      occasionDetails.accentColor,
      effectiveScheme,
    ]
  );
  const accentColor = resolvedTheme.hasBrandColors
    ? resolvedTheme.primaryColor
    : appearance?.customTheme?.accentColor || occasionDetails.accentColor;
  const priceFallback = t("storefront.services.priceOnRequest");
  const enTr = useMemo(
    () => getTenantTranslationEntry(tenantTranslations, locale),
    [tenantTranslations, locale]
  );
  const currentServices = useMemo(
    () =>
      (catalog?.services || []).map((svc) =>
        catalogServiceToOption(svc, priceFallback, locale, tenantTranslations)
      ),
    [catalog?.services, priceFallback, locale, tenantTranslations]
  );
  const servicesNavLabel = isSalon
    ? t("storefront.nav.salonServices")
    : isHotel
      ? t("storefront.nav.hotelOptions")
      : isCommerce
        ? t("storefront.nav.products")
        : t("storefront.nav.ourServices");

  const storeInfo = useMemo(() => {
    if (!storeClient) return null;
    const primaryName = publicStoreName(slug, storeClient.name);
    const resolvedName = resolveMerchantText(primaryName, locale, enTr?.name);
    const primaryTagline =
      storeClient.tagline ||
      (isCommerce ? t("storefront.tagline.commerce") : t("storefront.tagline.default"));
    const primaryLocation = storeClient.location || t("storefront.location.defaultCountry");
    const primaryDemoNotice =
      storeClient.demoNotice || t("storefront.demoNotice", { name: resolvedName });

    return {
      name: resolvedName,
      tagline: resolveMerchantText(primaryTagline, locale, enTr?.tagline),
      subtitle: resolveMerchantText(storeClient.subtitle || "", locale, enTr?.subtitle),
      location: resolveMerchantText(primaryLocation, locale, enTr?.location),
      phone: storeClient.phone || "",
      whatsapp: storeClient.whatsapp || "",
      rating: storeClient.rating || "",
      reviewsCount: storeClient.reviewsCount || "",
      heroImage: publicHeroSrc(
        slug,
        appearance?.ads?.primary?.image || storeClient.heroImage || catalog?.services[0]?.image || ""
      ),
      logo: storeClient.logo || "",
      demoNotice: resolveMerchantText(primaryDemoNotice, locale, enTr?.demoNotice),
      discountEnabled: storeClient.discountEnabled,
      commercialRegistryName: storeClient.commercialRegistryName || "",
      commercialRegistryNumber: storeClient.commercialRegistryNumber || "",
    };
  }, [slug, storeClient, locale, enTr, isCommerce, t, appearance?.ads?.primary?.image, catalog?.services]);

  const href = (page: StorefrontPageId) => storefrontPageHref(slug, page, pathname);

  const homeHref = href("home");
  const onHome = pathname === homeHref || pathname === `${homeHref}/`;
  const fullBleedHome = Boolean(
    storeInfo &&
      isFullBleedHero({
        heroStyle: pages.home.heroStyle,
        heroVideoAsBackground: pages.home.heroVideoAsBackground,
        isHome: onHome,
        heroVideoUrl: pages.home.heroVideoUrl,
        heroPosterUrl: pages.home.heroPosterUrl,
        heroVideoMobileUrl: pages.home.heroVideoMobileUrl,
        heroImage: storeInfo.heroImage,
      })
  );
  const noticeRef = useRef<HTMLDivElement>(null);
  const claimRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const [chromeH, setChromeH] = useState<number | null>(null);
  const [pastHeaderThreshold, setPastHeaderThreshold] = useState(false);
  const headerOverlay = headerOverlayActive(
    fullBleedHome,
    pastHeaderThreshold ? HEADER_SOLID_AFTER_PX + 1 : 0
  );

  useEffect(() => {
    if (!fullBleedHome) return;
    const onScroll = () => {
      const next = window.scrollY > HEADER_SOLID_AFTER_PX;
      setPastHeaderThreshold((prev) => (prev === next ? prev : next));
    };
    const frameId = window.requestAnimationFrame(onScroll);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.cancelAnimationFrame(frameId);
      window.removeEventListener("scroll", onScroll);
    };
  }, [fullBleedHome]);

  useLayoutEffect(() => {
    if (loadState !== "ready") return;
    const measure = () => {
      const next = Math.ceil(
        (noticeRef.current?.offsetHeight ?? 0) +
          (claimRef.current?.offsetHeight ?? 0) +
          (headerRef.current?.offsetHeight ?? 0)
      );
      if (next <= 0) return;
      setChromeH((prev) => (prev === next ? prev : next));
    };
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    if (noticeRef.current) ro?.observe(noticeRef.current);
    if (claimRef.current) ro?.observe(claimRef.current);
    if (headerRef.current) ro?.observe(headerRef.current);
    window.addEventListener("resize", measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [loadState, fullBleedHome]);

  const whatsappEnabled = contactExtras.whatsappEnabled !== false;

  const inquiryWaHref = useMemo(
    () =>
      whatsappEnabled && storeInfo?.whatsapp
        ? buildWhatsappClickUrl(storeInfo.whatsapp, buildInquiryWhatsappText(storeInfo.name))
        : "",
    [whatsappEnabled, storeInfo?.whatsapp, storeInfo?.name]
  );

  useEffect(() => {
    applyDocumentIcon(brandIconPath(slug));
  }, [slug]);

  const isLodging = useMemo(() => {
    if (typeof contactExtras.isLodging === "boolean") return contactExtras.isLodging;
    return (
      isHotel ||
      isLodgingTenant({
        tenantType: storeClient?.type,
        storefrontKind: kind,
      })
    );
  }, [contactExtras.isLodging, isHotel, storeClient?.type, kind]);

  const bookingSchedule = useMemo(
    () => buildBookingSlotsForDate(contactExtras.workingHours, bookingDate, 60, locale, { isLodging }),
    [contactExtras.workingHours, bookingDate, locale, isLodging]
  );
  const effectiveBookingTime = bookingSchedule.slots.some((slot) => slot.value === bookingTime)
    ? bookingTime
    : bookingSchedule.slots[0]?.value || "";

  useEffect(() => {
    const nextTime = bookingSchedule.slots.some((slot) => slot.value === bookingTime)
      ? bookingTime
      : bookingSchedule.slots[0]?.value || "";
    if (nextTime !== bookingTime) {
      setBookingTime(nextTime);
    }
  }, [bookingSchedule, bookingTime]);

  const bookingValidation = useMemo(
    () =>
      validateBookingModalForm({
        services: currentServices,
        selectedService,
        customerName: clientName,
        customerPhone: clientPhone,
        date: bookingDate,
        time: effectiveBookingTime,
        closed: bookingSchedule.closed,
        locale,
      }),
    [
      currentServices,
      selectedService,
      clientName,
      clientPhone,
      bookingDate,
      effectiveBookingTime,
      bookingSchedule.closed,
      locale,
    ]
  );

  const showLocation = contactExtras.showLocation !== false;
  const bookingEnabled = contactExtras.bookingEnabled !== false;

  useEffect(() => {
    if (!bookingEnabled && bookingOpen) {
      setBookingOpen(false);
    }
  }, [bookingEnabled, bookingOpen]);

  const openBooking = (srv?: StorefrontServiceOption) => {
    if (!bookingEnabled) return;
    setSelectedService(resolveInitialBookingService(currentServices, srv));
    setBookingOpen(true);
  };

  const value = useMemo<StorefrontContextValue | null>(() => {
    if (!storeClient || !catalog || !storeInfo) return null;
    return {
      slug,
      pathname,
      storeClient,
      catalog,
      appearance,
      pages,
      contactExtras,
      tenantTranslations,
      kind,
      isSalon,
      isHotel,
      isCommerce,
      accentColor,
      theme: resolvedTheme,
      servicesNavLabel,
      currentServices,
      storeInfo,
      href,
      whatsappHref: inquiryWaHref,
      whatsappEnabled,
      showLocation,
      bookingEnabled,
      openBooking,
    };
  }, [
    slug,
    pathname,
    storeClient,
    catalog,
    appearance,
    pages,
    contactExtras,
    tenantTranslations,
    kind,
    isSalon,
    isHotel,
    isCommerce,
    accentColor,
    resolvedTheme,
    servicesNavLabel,
    currentServices,
    storeInfo,
    inquiryWaHref,
    whatsappEnabled,
    showLocation,
    bookingEnabled,
  ]);

  const handleBookingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!storeInfo || isSubmitting) return;
    if (bookingSchedule.closed || !effectiveBookingTime) {
      showToast(_t("ui.s0772"), "error");
      return;
    }
    const validation = validateBookingModalForm({
      services: currentServices,
      selectedService,
      customerName: clientName,
      customerPhone: clientPhone,
      date: bookingDate,
      time: effectiveBookingTime,
      closed: bookingSchedule.closed,
      locale,
    });
    if (!validation.valid) {
      showToast(validation.error || _t("ui.s2087"), "error");
      return;
    }

    const activeService = validation.service;
    const trimmedDate = bookingDate.trim();
    const trimmedName = clientName.trim();
    const trimmedPhone = clientPhone.trim();
    setIsSubmitting(true);
    const appointmentId = newBookingId();
    const fields = {
      businessName: storeInfo.name,
      customerName: trimmedName,
      customerPhone: trimmedPhone,
      serviceName: activeService?.name || t("storefront.services.generalService"),
      servicePrice: activeService?.price,
      date: trimmedDate,
      time: effectiveBookingTime,
      appointmentId,
    };
    const result = await submitPublicBooking({
      id: appointmentId,
      tenant: slug,
      customerName: trimmedName,
      customerPhone: trimmedPhone,
      date: trimmedDate,
      time: effectiveBookingTime.slice(0, 5),
      serviceId: activeService?.id,
      serviceName: activeService?.name,
      servicePrice: activeService?.price,
    });
    setIsSubmitting(false);
    if (result.error) {
      showToast(result.error, "error");
      return;
    }

    setBookingOpen(false);
    const href = whatsappEnabled
      ? buildWhatsappClickUrl(storeInfo.whatsapp, buildBookingWhatsappText(fields))
      : "";
    if (href) {
      showToast(t("storefront.booking.savedWa", { name: storeInfo.name }), "success");
      openWhatsappClick(href);
      return;
    }
    showToast(t("storefront.booking.savedSoon", { name: storeInfo.name }), "success");
  };

  if (loadState === "loading" || !storeInfo || !value) {
    const loadingTheme = ssrSummary?.resolvedTheme
      ? adaptResolvedTenantTheme(ssrSummary.resolvedTheme, effectiveScheme)
      : resolvedTheme;
    const loadingCssVars = tenantThemeCssVars(loadingTheme);
    return (
      <div
        data-storefront-theme={loadingTheme.mode}
        data-storefront-custom-bg={loadingTheme.hasCustomBackground ? "true" : undefined}
        data-storefront-custom-surface={loadingTheme.hasCustomSurface ? "true" : undefined}
        className={`min-h-screen flex flex-col items-center justify-center gap-3 bg-background text-foreground${loadingTheme.isDark ? " dark" : ""}`}
        style={loadingCssVars as React.CSSProperties}
      >
        {loadState === "missing" ? (
          <>
            <p className="text-lg font-bold">{_t("ui.s0770")}</p>
            <p className="text-sm text-muted">{_t("ui.s1711")} {slug || "—"}</p>
          </>
        ) : (
          <>
            <Loader2 className="w-8 h-8 animate-spin text-amber-400" />
            <p className="text-sm">{_t("ui.s1173")}</p>
            {ssrSummary ? (
              <main className="sr-only" data-ssr-storefront-summary="true">
                <h1>{ssrSummary.name}</h1>
                {ssrSummary.tagline ? <p>{ssrSummary.tagline}</p> : null}
                {ssrSummary.description ? <p>{ssrSummary.description}</p> : null}
                {ssrSummary.address || ssrSummary.phone ? (
                  <address>
                    {ssrSummary.address ? <p>{ssrSummary.address}</p> : null}
                    {ssrSummary.phone ? <p>{ssrSummary.phone}</p> : null}
                  </address>
                ) : null}
                {ssrSummary.openingHours ? (
                  <section>
                    <h2>{_t("storefront.contact.workingHours")}</h2>
                    <p>{ssrSummary.openingHours}</p>
                  </section>
                ) : null}
                {ssrSummary.services.length > 0 ? (
                  <section>
                    <h2>{_t("storefront.services.title")}</h2>
                    <ul>
                      {ssrSummary.services.map((srv) => (
                        <li key={srv.id}>
                          <span>{srv.name}</span>
                          {srv.price ? <span> — {srv.price}</span> : null}
                          {srv.description ? <p>{srv.description}</p> : null}
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}
              </main>
            ) : null}
          </>
        )}
      </div>
    );
  }

  const localizedNavLabel = (id: StorefrontPageId): string => {
    if (locale === "en") {
      if (id === "home") return t("storefront.nav.home");
      if (id === "about") return t("storefront.nav.about");
      if (id === "services") return servicesNavLabel;
      if (id === "work") return t("storefront.nav.work");
      if (id === "contact") return t("storefront.nav.contactUs");
    }
    return resolvePageLabel(pages, id, id === "services" ? servicesNavLabel : undefined);
  };

  const navItems = STOREFRONT_PAGE_IDS.filter((id) => pages.enabled[id]).map((id) => ({
    id,
    label: localizedNavLabel(id),
    href: href(id),
  }));

  const isActive = (page: StorefrontPageId) => {
    const target = href(page);
    if (page === "home") {
      return pathname === target || pathname === `${target}/`;
    }
    return pathname === target || pathname.endsWith(`/${STOREFRONT_PAGE_META[page].path}`);
  };

  const primaryCta = localizeKnownStorefrontCta(pages.home.ctaLabel, {
    isCommerce,
    isHotel,
    locale,
    t,
  });
  const bookHref = `/book?tenant=${slug}`;
  const dynamicAccent = accentColor || "#10B981";
  const hasBrandColors = resolvedTheme.hasBrandColors;
  const isDarkStorefront = resolvedTheme.isDark;
  const themeCssVars = tenantThemeCssVars(resolvedTheme);
  const primaryBtnBg = hasBrandColors ? "var(--tenant-primary)" : dynamicAccent;
  const primaryBtnFg = hasBrandColors ? "var(--tenant-primary-fg)" : "#ffffff";
  const modalSubmitFg = hasBrandColors
    ? "var(--tenant-primary-fg)"
    : getContrastTextColor(dynamicAccent);
  const readableAccent = readableAccentOnSurface(
    resolvedTheme.accentColor,
    resolvedTheme.surfaceColor
  );
  const darkHeaderStyle: React.CSSProperties | undefined = isDarkStorefront
    ? headerOverlay
      ? {
          backgroundColor: hexToRgba(resolvedTheme.backgroundColor, 0.78),
          backdropFilter: "blur(14px)",
          WebkitBackdropFilter: "blur(14px)",
          borderBottomColor: resolvedTheme.borderColor,
          color: resolvedTheme.textColor,
        }
      : {
          backgroundColor: hexToRgba(resolvedTheme.backgroundColor, 0.94),
          borderBottomColor: resolvedTheme.borderColor,
          color: resolvedTheme.textColor,
        }
    : undefined;
  const headerSize = normalizeHeaderSize(pages.home.headerSize);
  const largeHeader = headerSize === "large";
  const serviceSelectorMode = getServiceSelectorMode(currentServices);

  return (
    <MotionConfig reducedMotion="user">
    <StorefrontContext.Provider value={value}>
      <div
        data-storefront-theme={resolvedTheme.mode}
        data-storefront-custom-bg={resolvedTheme.hasCustomBackground ? "true" : undefined}
        data-storefront-custom-surface={resolvedTheme.hasCustomSurface ? "true" : undefined}
        className={`min-h-screen flex flex-col bg-theme-main text-foreground font-sans transition-colors duration-500 relative overflow-x-clip${isDarkStorefront ? " dark" : ""}`}
        data-fullbleed={fullBleedHome ? "true" : "false"}
        style={{
          ...themeCssVars,
          ...(hasBrandColors ? { "--primary-accent": resolvedTheme.primaryColor } : {}),
          "--specular-top": `${dynamicAccent}55`,
          "--specular-top-light": `${dynamicAccent}40`,
          "--spotlight-color": `${dynamicAccent}20`,
          "--storefront-chrome-h": chromeH != null ? `${chromeH}px` : "13.5rem",
        } as React.CSSProperties}
      >
        {/* Subtle Frosted Noise Texture Overlay */}
        <div className="fixed inset-0 frosted-noise pointer-events-none opacity-[0.025] z-0" />

        <div
          ref={noticeRef}
          className={`w-full py-2 ${
            hasBrandColors || isDarkStorefront
              ? ""
              : "bg-gradient-to-r from-cyan-600 via-sky-600 to-blue-700 text-white"
          } text-xs font-bold text-center flex items-center justify-center gap-2 px-4 shadow-md relative ${fullBleedHome ? "z-40" : "z-10"}`}
          style={
            hasBrandColors
              ? {
                  backgroundColor: "var(--tenant-secondary)",
                  color: "var(--tenant-secondary-fg)",
                }
              : isDarkStorefront
                ? {
                    backgroundColor: "var(--tenant-surface)",
                    color: "var(--tenant-text)",
                    borderBottom: "1px solid var(--tenant-border)",
                  }
                : undefined
          }
        >
          <span>{storeInfo.demoNotice}</span>
        </div>
        {value.storeClient.claimStatus === "unclaimed" || value.storeClient.claimStatus === "pending" ? (
          <div ref={claimRef} className={`relative ${fullBleedHome ? "z-40" : "z-10"}`}>
            <UnclaimedClaimBanner slug={slug} accentColor={dynamicAccent} />
          </div>
        ) : null}

        <header
          ref={headerRef}
          data-header-overlay={headerOverlay ? "true" : "false"}
          data-header-size={headerSize}
          className={storefrontHeaderClass(fullBleedHome, pastHeaderThreshold ? HEADER_SOLID_AFTER_PX + 1 : 0)}
          style={darkHeaderStyle}
        >
          <div className={headerBarContainerClass(headerSize)}>
            <div className={headerBrandClusterClass(headerSize)}>
              <Link href={href("home") as Route} className={headerBrandLinkClass(headerSize)}>
                {isUsableLogoSrc(storeInfo.logo) ? (
                  largeHeader ? (
                    <BrandCutout
                      src={resolveLogoRenderSrc(storeInfo.logo, slug)}
                      alt={storeInfo.name}
                      className={`${headerLogoClass("large")}${headerOverlay ? " drop-shadow-[0_2px_10px_rgba(0,0,0,0.72)]" : ""}`}
                    />
                  ) : (
                    <BrandCutout
                      src={resolveLogoRenderSrc(storeInfo.logo, slug)}
                      alt={storeInfo.name}
                      className={`h-10 sm:h-11 max-w-[5.5rem] sm:max-w-[7rem] shrink-0${headerOverlay ? " drop-shadow-[0_2px_10px_rgba(0,0,0,0.72)]" : ""}`}
                    />
                  )
                ) : (
                  <div
                    className={headerLogoFallbackClass(headerSize)}
                    style={{ backgroundColor: primaryBtnBg, color: primaryBtnFg }}
                  >
                    {isSalon ? "💈" : isCommerce ? "📦" : "🏢"}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <h1 className={brandTitleClass(headerOverlay, headerSize)}>
                    {storeInfo.name}
                  </h1>
                  <p className={brandTaglineClass(headerOverlay, headerSize)}>
                    {storeInfo.tagline}
                  </p>
                </div>
              </Link>
              {!largeHeader ? (
                <>
                  <LanguageSwitcher
                    variant={headerOverlay ? "pill" : "compact"}
                    iconOnlyOnMobile
                  />
                  <ColorSchemeToggle overlay={headerOverlay} />
                </>
              ) : null}
            </div>

            {!largeHeader ? (
              <nav className={desktopNavShellClass(headerOverlay)}>
                {navItems.map((item) => (
                  <Link
                    key={item.id}
                    href={item.href as Route}
                    className={desktopNavLinkClass(headerOverlay, isActive(item.id), headerSize)}
                  >
                    {item.label}
                  </Link>
                ))}
                {bookingEnabled ? (
                  <Link
                    href={bookHref as Route}
                    className={desktopNavBookLinkClass(headerSize)}
                    style={
                      hasBrandColors
                        ? {
                            backgroundColor: "var(--tenant-secondary)",
                            color: "var(--tenant-secondary-fg)",
                            borderColor: "transparent",
                          }
                        : undefined
                    }
                  >
                    <CalendarCheck className="w-3.5 h-3.5" />
                    {t("storefront.cta.bookNow")}
                  </Link>
                ) : null}
              </nav>
            ) : null}

            <div className={headerUtilityActionsClass(headerSize)}>
              {largeHeader ? (
                <>
                  <LanguageSwitcher
                    variant={headerOverlay ? "pill" : "compact"}
                    iconOnlyOnMobile
                    tightMobile
                    labelFrom="md"
                    className="whitespace-nowrap"
                  />
                  <ColorSchemeToggle tightMobile overlay={headerOverlay} />
                </>
              ) : null}
              {user ? (
                <div className={`hidden sm:flex items-center gap-1.5${largeHeader ? " shrink-0" : ""}`}>
                  <span className={`${largeHeader ? "hidden xl:inline " : ""}max-w-[7rem] truncate text-[11px] font-bold ${headerOverlay ? "text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)]" : "text-foreground"}`}>
                    {user.full_name}
                  </span>
                  <button
                    type="button"
                    onClick={logout}
                    className={`${largeHeader ? "w-10 h-10 inline-flex items-center justify-center shrink-0" : "p-2"} rounded-xl border cursor-pointer ${headerOverlay ? "bg-white/10 border-white/30 text-white" : "bg-surface border-line text-muted hover:text-foreground"}`}
                    aria-label={t("nav.logout")}
                    title={t("nav.logout")}
                  >
                    <LogOut className="w-4 h-4 shrink-0" />
                  </button>
                </div>
              ) : (
                <Link
                  href={`/login?next=${encodeURIComponent("/")}` as Route}
                  aria-label={largeHeader ? t("nav.login") : undefined}
                  title={largeHeader ? t("nav.login") : undefined}
                  className={visitorLoginClass(headerOverlay, headerSize)}
                >
                  <LogIn className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className={largeHeader ? "hidden xl:inline" : undefined}>{t("nav.login")}</span>
                </Link>
              )}
              {bookingEnabled ? (
                <Link
                  href={bookHref as Route}
                  aria-label={_t("ui.s0333")}
                  title={_t("ui.s0333")}
                  className={
                    largeHeader
                      ? `${headerBookCtaSizeClass("large")} text-xs font-bold rounded-xl shadow-lg ring-1 ring-white/20 transition-transform hover:scale-105 inline-flex items-center justify-center gap-1.5 shrink-0`
                      : "w-10 h-10 sm:w-auto sm:h-auto sm:px-4 sm:py-2 text-xs font-bold rounded-xl shadow-lg ring-1 ring-white/20 transition-transform hover:scale-105 inline-flex items-center justify-center gap-1.5 shrink-0"
                  }
                  style={{ backgroundColor: primaryBtnBg, color: primaryBtnFg }}
                >
                  <CalendarCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className={largeHeader ? "hidden lg:inline" : "hidden sm:inline"}>{_t("ui.s0333")}</span>
                </Link>
              ) : null}
              {inquiryWaHref ? (
                <WhatsappCta
                  href={inquiryWaHref}
                  size="sm"
                  compactOnMobile
                  tightMobile={largeHeader}
                  labelFrom={largeHeader ? "xl" : "sm"}
                  className={largeHeader ? "whitespace-nowrap" : ""}
                />
              ) : null}
            </div>
          </div>
          {largeHeader ? (
            <div className={largeDesktopNavRowClass(headerOverlay)} data-large-desktop-nav-row="true">
              <div className="max-w-7xl mx-auto px-6 lg:px-8 py-2 flex items-center justify-center">
                <nav className={desktopNavShellClass(headerOverlay, headerSize)}>
                  {navItems.map((item) => (
                    <Link
                      key={item.id}
                      href={item.href as Route}
                      className={desktopNavLinkClass(headerOverlay, isActive(item.id), headerSize)}
                    >
                      {item.label}
                    </Link>
                  ))}
                  {bookingEnabled ? (
                    <Link
                      href={bookHref as Route}
                      className={desktopNavBookLinkClass(headerSize)}
                      style={
                        hasBrandColors
                          ? {
                              backgroundColor: "var(--tenant-secondary)",
                              color: "var(--tenant-secondary-fg)",
                              borderColor: "transparent",
                            }
                          : undefined
                      }
                    >
                      <CalendarCheck className="w-3.5 h-3.5 shrink-0" />
                      {t("storefront.cta.bookNow")}
                    </Link>
                  ) : null}
                </nav>
              </div>
            </div>
          ) : null}
          <nav className={mobileNavShellClass(headerOverlay, headerSize)}>
            {navItems.map((item) => (
              <Link
                key={item.id}
                href={item.href as Route}
                className={mobileNavLinkClass(headerOverlay, isActive(item.id), headerSize)}
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </header>

        {children}

        {bookingEnabled || inquiryWaHref || pages.enabled.contact ? (
          <Reveal as="section" disabled={!onHome} className="mt-auto border-t border-line bg-surface/70">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 flex flex-wrap items-center justify-center gap-3">
              {bookingEnabled ? (
                <>
                  <button
                    type="button"
                    onClick={() => openBooking()}
                    className="px-6 py-3 font-extrabold text-sm rounded-2xl shadow-lg flex items-center gap-2 cursor-pointer"
                    style={{ backgroundColor: primaryBtnBg, color: primaryBtnFg }}
                  >
                    <CalendarCheck className="w-4 h-4" />
                    {primaryCta}
                  </button>
                  <Link
                    href={bookHref as Route}
                    className="px-5 py-3 bg-background border border-line text-foreground font-bold text-sm rounded-2xl"
                  >
                    {_t("ui.s0332")}
                  </Link>
                </>
              ) : null}
              {inquiryWaHref ? <WhatsappCta href={inquiryWaHref} size="md" /> : null}
              {pages.enabled.contact ? (
                <Link
                  href={href("contact") as Route}
                  className="px-5 py-3 bg-surface-2 text-foreground font-bold text-sm rounded-2xl"
                >
                  {_t("ui.s1113")}
                </Link>
              ) : null}
            </div>
          </Reveal>
        ) : null}

        <Reveal as="footer" disabled={!onHome} className="bg-background border-t border-line pt-12 pb-8 text-start">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-8 pb-8 border-b border-line">
              <div className="space-y-3">
                <div className="flex items-center gap-2.5">
                  {isUsableLogoSrc(storeInfo.logo) ? (
                    <BrandCutout src={resolveLogoRenderSrc(storeInfo.logo, slug)} alt="" className="h-9 max-w-[3.5rem]" />
                  ) : null}
                  <h3 className="font-extrabold text-lg text-foreground">{storeInfo.name}</h3>
                </div>
                <p className="text-xs text-muted leading-relaxed">{storeInfo.tagline}</p>
                <div className="flex flex-wrap gap-2 pt-1">
                  {navItems.map((item) => (
                    <Link
                      key={item.id}
                      href={item.href as Route}
                      className="text-[11px] text-muted hover:text-foreground"
                    >
                      {item.label}
                    </Link>
                  ))}
                </div>
              </div>
              <div className="space-y-3">
                <h4 className="text-xs font-extrabold text-foreground">{_t("ui.s1113")}</h4>
                <ul className="space-y-2 text-xs text-muted">
                  {showLocation && storeInfo.location ? (
                    <li className="flex items-center gap-2">
                      <MapPin
                        className="w-4 h-4 text-amber-400 shrink-0"
                        style={hasBrandColors ? { color: readableAccent } : undefined}
                      />
                      <span>{storeInfo.location}</span>
                    </li>
                  ) : null}
                  {storeInfo.phone ? (
                    <li className="flex items-center gap-2">
                      <Phone
                        className="w-4 h-4 text-emerald-400 shrink-0"
                        style={hasBrandColors ? { color: readableAccent } : undefined}
                      />
                      <span dir="ltr">{storeInfo.phone}</span>
                    </li>
                  ) : null}
                  {inquiryWaHref ? (
                    <li className="flex items-center gap-2">
                      <WhatsappMark size={18} />
                      <a href={inquiryWaHref} target="_blank" rel="noreferrer">
                        {_t("ui.s1833")}
                      </a>
                    </li>
                  ) : null}
                </ul>
                {contactExtras.social.some((row) => row.url) || storeClient?.socialLinks ? (
                  <div className="pt-1 space-y-2">
                    <p className="text-[11px] font-bold text-foreground">{_t("ui.s0879")}</p>
                    <NeonSocialRow
                      socialLinks={
                        storeClient?.socialLinks && Object.values(storeClient.socialLinks).some(Boolean)
                          ? storeClient.socialLinks
                          : Object.fromEntries(
                              contactExtras.social
                                .filter((row) => row.url)
                                .map((row) => [row.id === "twitter" ? "twitter" : row.id, row.url])
                            )
                      }
                      size="md"
                      align="right"
                    />
                  </div>
                ) : null}
              </div>
              <div className="space-y-3">
                <h4 className="text-xs font-extrabold text-foreground">{_t("ui.s0209")}</h4>
                <Link
                  href={`/admin/login?client=${slug}` as Route}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-surface hover:bg-surface-2 border border-line text-amber-700 dark:text-amber-300 text-xs font-bold"
                  style={hasBrandColors ? { color: readableAccent } : undefined}
                >
                  <Zap className="w-4 h-4" />
                  {_t("ui.s0924")}
                </Link>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-muted">
              <div className="space-y-1">
                <div>
                  {_t("ui.s1221")} {new Date().getFullYear()}{" "}
                  {locale !== "ar" && enTr?.name
                    ? storeInfo.name
                    : storeInfo.commercialRegistryName || storeInfo.name}
                </div>
                {storeInfo.commercialRegistryNumber ? (
                  <div className="flex items-center gap-2">
                    <span>{_t("ui.s0631")}</span>
                    <span dir="ltr" className="font-mono font-bold text-foreground">
                      {storeInfo.commercialRegistryNumber}
                    </span>
                  </div>
                ) : null}
              </div>
              <div className="flex items-center gap-4 text-[11px]">
                <Link href={"/privacy" as Route} className="hover:text-foreground transition-colors">
                  {_t("ui.s1476")}
                </Link>
                <span>•</span>
                <Link href={"/terms" as Route} className="hover:text-foreground transition-colors">
                  {_t("ui.s0647")}
                </Link>
                <span>•</span>
                <Link href={"/" as Route} className="text-muted hover:text-foreground font-bold">
                  {_t("ui.s1873")}
                </Link>
              </div>
            </div>
          </div>
        </Reveal>

        {inquiryWaHref ? <WhatsappCta href={inquiryWaHref} floating /> : null}

        {bookingEnabled && bookingOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-md p-4">
            <div className="bg-surface border border-line rounded-3xl max-w-lg w-full p-6 space-y-6 shadow-2xl text-start relative">
              <button
                type="button"
                onClick={() => setBookingOpen(false)}
                className="absolute top-5 end-5 text-muted hover:text-foreground"
              >
                <X className="w-5 h-5" />
              </button>
              <h3 className="text-xl font-extrabold text-foreground flex items-center gap-2 pe-10">
                <CalendarCheck
                  className="w-5 h-5 text-amber-400 shrink-0"
                  style={hasBrandColors ? { color: readableAccent } : undefined}
                />
                {_t("ui.s1241")} {storeInfo.name}
              </h3>
              <form onSubmit={handleBookingSubmit} className="space-y-4">
                {!user ? (
                  <div className="space-y-2">
                    <p className="text-[11px] text-muted font-medium">{_t("ui.s1348")}</p>
                    <SocialAuthButtons compact nextPath="/" />
                    <div className="flex items-center gap-3 text-[11px] text-muted">
                      <span className="flex-1 h-px bg-line" />
                      {_t("ui.s0163")}
                      <span className="flex-1 h-px bg-line" />
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-bold">
                    {_t("ui.s1862")} {user.full_name}
                    {user.provider === "google" ? _t("ui.s1557") : user.provider === "apple" ? _t("ui.s1555") : ""}
                  </p>
                )}
                {serviceSelectorMode === "select" ? (
                  <div>
                    <label htmlFor="storefront-booking-service" className="block text-xs font-bold text-muted mb-1">
                      {locale === "en" ? "Service *" : "الخدمة *"}
                    </label>
                    <select
                      id="storefront-booking-service"
                      required
                      value={selectedService?.id || ""}
                      onChange={(e) => {
                        const picked = currentServices.find((item) => item.id === e.target.value) || null;
                        setSelectedService(picked);
                      }}
                      className="w-full px-4 py-3 bg-background border border-line rounded-xl text-sm text-foreground"
                    >
                      <option value="">{locale === "en" ? "Select a service" : "اختر الخدمة"}</option>
                      {currentServices.map((srv) => (
                        <option key={srv.id} value={srv.id}>
                          {srv.price ? `${srv.name} — ${srv.price}` : srv.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : serviceSelectorMode === "single" ? (
                  <div className="px-4 py-2.5 bg-background border border-line rounded-xl flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-muted">{locale === "en" ? "Service" : "الخدمة"}</span>
                    <span className="font-extrabold text-foreground truncate">
                      {(selectedService || currentServices[0]).name}
                    </span>
                  </div>
                ) : null}
                <div>
                  <label className="block text-xs font-bold text-muted mb-1">{_t("ui.s0486")}</label>
                  <input
                    required
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    className="w-full px-4 py-3 bg-background border border-line rounded-xl text-sm text-foreground"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-muted mb-1">{_t("ui.s1406")}</label>
                  <input
                    type="tel"
                    required
                    value={clientPhone}
                    onChange={(e) => setClientPhone(e.target.value)}
                    className="w-full px-4 py-3 bg-background border border-line rounded-xl text-sm text-foreground"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="storefront-booking-date" className="block text-xs font-bold text-muted mb-1">
                      {_t("ui.s0883")}
                    </label>
                    <LocalizedDateInput
                      id="storefront-booking-date"
                      required
                      displayFormat="numeric"
                      value={bookingDate}
                      onChange={setBookingDate}
                      className="w-full px-4 py-3 bg-background border border-line rounded-xl text-sm text-foreground"
                    />
                  </div>
                  <div>
                    <label htmlFor="storefront-booking-time" className="block text-xs font-bold text-muted mb-1">
                      {_t("ui.s0809")}
                    </label>
                    {bookingSchedule.closed ? (
                      <p className="px-4 py-3 bg-rose-500/10 border border-rose-500/30 rounded-xl text-xs font-bold text-rose-600 dark:text-rose-400">
                        {_t("ui.s2036")}
                      </p>
                    ) : (
                      <select
                        id="storefront-booking-time"
                        value={effectiveBookingTime}
                        onChange={(e) => setBookingTime(e.target.value)}
                        className="w-full px-4 py-3 bg-background border border-line rounded-xl text-sm text-foreground"
                      >
                        {bookingSchedule.slots.map((slot) => (
                          <option key={slot.value} value={slot.value}>
                            {slot.label}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={
                    isSubmitting ||
                    bookingSchedule.closed ||
                    !effectiveBookingTime ||
                    !bookingValidation.valid
                  }
                  className="w-full py-3.5 font-extrabold text-sm rounded-xl disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
                  style={{ backgroundColor: primaryBtnBg, color: modalSubmitFg }}
                >
                  {isSubmitting
                    ? _t("ui.s1184")
                    : whatsappEnabled
                      ? _t("ui.s0872")
                      : _t("storefront.booking.confirmNoWhatsapp")}
                </button>
              </form>
            </div>
          </div>
        )}
      </div>
    </StorefrontContext.Provider>
    </MotionConfig>
  );
}
