"use client";

import React, { useState, useMemo } from "react";
import { Reveal } from "@/components/storefront/Reveal";
import { REVEAL_STAGGER } from "@/lib/mken/storefront-reveal";
import {
  MapPin,
  Navigation,
  Clock,
  Phone,
  MessageCircle,
  ExternalLink,
  CheckCircle2,
  Check,
  Building2,
  Truck,
  Zap,
} from "lucide-react";
import type { TenantLocationConfig, TenantBranch } from "@/types/database";
import { useStorefront } from "@/components/storefront/StorefrontFrame";
import { buildWhatsappClickUrl, openWhatsappClick } from "@/lib/mken/wa-click";
import { getContrastTextColor, readableFillWithContrast } from "@/lib/mken/theme";

import {
  extractCoordinatesFromMapsUrl,
  extractPlaceIdFromMapsUrl,
  getCleanBusinessName,
  resolveCoordinates,
  resolveValidCoordinates,
  resolveMapEmbedSrc,
  resolveGoogleMapsUrl,
  type LocationTarget,
  type LocationMapCoordinates,
} from "@/lib/mken/location-resolver";
import { useLanguage } from "@/context/LanguageContext";
import {
  getTenantTranslationEntry,
  resolveMerchantText,
} from "@/lib/i18n/tenant-content";
import type { TenantTranslations } from "@/lib/i18n/config";
import type { TranslationKey } from "@/lib/i18n";
import {
  formatWorkingHoursRows,
  getOpenStatusNow,
  hasAnyConfiguredHours,
  isLodgingTenant,
} from "@/lib/mken/booking-slots";

export {
  extractCoordinatesFromMapsUrl,
  extractPlaceIdFromMapsUrl,
  getCleanBusinessName,
  resolveCoordinates,
  resolveMapEmbedSrc,
  resolveGoogleMapsUrl,
  type LocationTarget,
  type LocationMapCoordinates,
};

interface SaudiRegionGroup {
  nameKey: TranslationKey;
  cities: string[];
}

const SAUDI_REGIONS: SaudiRegionGroup[] = [
  {
    nameKey: "storefront.location.regionWest",
    cities: ["المدينة المنورة", "مكة المكرمة", "جدة", "الطائف", "ينبع", "رابغ"],
  },
  {
    nameKey: "storefront.location.regionCentral",
    cities: ["الرياض", "الخرج", "القصيم", "بريدة", "عنيزة", "الدرعية", "المجمعة"],
  },
  {
    nameKey: "storefront.location.regionEast",
    cities: ["الدمام", "الخبر", "الظهران", "الجبيل", "الأحساء", "الهفوف", "القطيف", "حفر الباطن"],
  },
  {
    nameKey: "storefront.location.regionSouth",
    cities: ["أبها", "خميس مشيط", "جازان", "نجران", "صبيا", "بيشة", "الباحة"],
  },
  {
    nameKey: "storefront.location.regionNorth",
    cities: ["تبوك", "حائل", "عرعر", "سكاكا", "الجوف", "القريات"],
  },
];

export interface TenantLocationSectionProps {
  locationConfig?: TenantLocationConfig | null;
  storeInfo?: {
    name: string;
    location: string;
    phone?: string;
    whatsapp?: string;
    rating?: string;
    reviewsCount?: string;
  };
  accentColor?: string;
  className?: string;
  translations?: TenantTranslations;
  whatsappEnabled?: boolean;
}

export function TenantLocationSection(props: TenantLocationSectionProps) {
  const { locale, t: _t } = useLanguage();
  // Pull from Storefront Context if props are omitted
  const storefront = useStorefront();
  const storeInfo = props.storeInfo || storefront.storeInfo;
  const accentColor = props.accentColor || storefront.accentColor || "#10B981";
  const theme = storefront.theme;
  const hasBrandColors = Boolean(theme?.hasBrandColors);
  const useCustomSurface = Boolean(theme?.isDark || theme?.hasCustomSurface);
  const badgeBrandFill =
    hasBrandColors && theme ? readableFillWithContrast(theme.secondaryColor) : null;
  const primaryCtaFill = readableFillWithContrast(accentColor);
  const customHeadingColor =
    theme?.hasCustomBackground ? getContrastTextColor(theme.backgroundColor) : undefined;
  const locationConfig = props.locationConfig !== undefined ? props.locationConfig : storefront.storeClient?.locationConfig;
  const translations = props.translations !== undefined ? props.translations : storefront.tenantTranslations;
  const enTr = useMemo(
    () => getTenantTranslationEntry(translations, locale),
    [translations, locale]
  );

  const configuredWorkingHours = storefront.contactExtras?.workingHours;
  const hasConfiguredHours = hasAnyConfiguredHours(configuredWorkingHours);
  const isLodging = useMemo(() => {
    if (typeof storefront.contactExtras?.isLodging === "boolean") {
      return storefront.contactExtras.isLodging;
    }
    return (
      storefront.isHotel ||
      isLodgingTenant({
        tenantType: storefront.storeClient?.type,
        storefrontKind: storefront.kind,
      })
    );
  }, [
    storefront.contactExtras?.isLodging,
    storefront.isHotel,
    storefront.storeClient?.type,
    storefront.kind,
  ]);
  const showOpenStatus = useMemo(() => {
    if (typeof storefront.contactExtras?.showOpenStatus === "boolean") {
      return storefront.contactExtras.showOpenStatus;
    }
    return !isLodging;
  }, [storefront.contactExtras?.showOpenStatus, isLodging]);
  const resolvedHoursNote = useMemo(
    () =>
      resolveMerchantText(
        storefront.pages?.contact?.hoursNote || "",
        locale,
        enTr?.hoursNote
      ).trim(),
    [storefront.pages?.contact?.hoursNote, locale, enTr?.hoursNote]
  );
  const useLodgingHoursNote = isLodging && Boolean(resolvedHoursNote);
  const workingHoursRows = useMemo(
    () => (hasConfiguredHours ? formatWorkingHoursRows(configuredWorkingHours, locale) : []),
    [hasConfiguredHours, configuredWorkingHours, locale]
  );
  const openStatusNow = useMemo(
    () => (showOpenStatus && hasConfiguredHours ? getOpenStatusNow(configuredWorkingHours) : null),
    [showOpenStatus, hasConfiguredHours, configuredWorkingHours]
  );

  // Normalized location config fallback
  const config = useMemo<TenantLocationConfig>(() => {
    if (locationConfig && locationConfig.mode) {
      return {
        ...locationConfig,
        branches: Array.isArray(locationConfig.branches) ? locationConfig.branches : [],
        coverageRegions: Array.isArray(locationConfig.coverageRegions)
          ? locationConfig.coverageRegions
          : [],
      };
    }
    const rawLoc = storeInfo.location || "المملكة العربية السعودية";
    const isMultiRegion = /المنطقة الغربية|مناطق|فروع|ومكة|وجدة/.test(rawLoc);

    if (isMultiRegion) {
      return {
        mode: "coverage",
        primaryLocation: {
          name: storeInfo.name,
          city: "المدينة المنورة",
          district: "",
          address: rawLoc,
          workingHours: "السبت - الخميس: ٩:٠٠ ص - ١١:٠٠ م",
          isOpen: true,
        },
        branches: [],
        coverageRegions: ["المدينة المنورة", "مكة المكرمة", "جدة", "الطائف", "الرياض"],
        coverageNote: "نغطي كافة أحياء ومدن المنطقة المحددة مع سرعة استجابة ميدانية مباشرة",
      };
    }

    return {
      mode: "single",
      primaryLocation: {
        name: storeInfo.name,
        city: rawLoc.split(/[-–,]/)[0]?.trim() || "المدينة المنورة",
        district: rawLoc.split(/[-–,]/)[1]?.trim() || "",
        address: rawLoc,
        workingHours: "السبت - الخميس: ٩:٠٠ ص - ١١:٠٠ م",
        isOpen: true,
      },
      branches: [],
      coverageRegions: [],
    };
  }, [locationConfig, storeInfo.location, storeInfo.name]);

  const branches = useMemo<TenantBranch[]>(
    () => (Array.isArray(config?.branches) ? config.branches : []),
    [config?.branches]
  );
  const coverageRegions = useMemo<string[]>(
    () => (Array.isArray(config?.coverageRegions) ? config.coverageRegions : []),
    [config?.coverageRegions]
  );

  const mode = config.mode || "single";
  const isMultipleBranches = (mode === "multiple" || (mode as string) === "branches") && branches.length > 0;
  const isCoverage = mode === "coverage";

  // Active branch in multi-branch mode
  const [activeBranchId, setActiveBranchId] = useState<string>(() => {
    if (branches.length > 0) {
      const main = branches.find((b) => b.isMain) || branches[0];
      return main?.id || "";
    }
    return "";
  });

  // Selected city in coverage mode
  const [selectedCoverageCity, setSelectedCoverageCity] = useState<string>(() => {
    return coverageRegions[0] || config.primaryLocation?.city || "الرياض";
  });

  // Filter city in multi-branch mode
  const [cityFilter, setCityFilter] = useState<string>("all");

  // Get active branch object
  const activeBranch = useMemo<TenantBranch | undefined>(() => {
    if (isMultipleBranches && branches.length > 0) {
      return branches.find((b) => b.id === activeBranchId) || branches[0];
    }
    return undefined;
  }, [isMultipleBranches, branches, activeBranchId]);

  // Unique cities for multi-branch filtering
  const branchCities = useMemo(() => {
    if (!isMultipleBranches) return [];
    const set = new Set<string>();
    branches.forEach((b) => {
      if (b.city) set.add(b.city.trim());
    });
    return Array.from(set);
  }, [isMultipleBranches, branches]);

  // Filtered branches
  const filteredBranches = useMemo(() => {
    if (!isMultipleBranches) return [];
    if (cityFilter === "all") return branches;
    return branches.filter((b) => b.city === cityFilter);
  }, [isMultipleBranches, branches, cityFilter]);

  // Regional grouping for Coverage mode
  const coverageGroupedRegions = useMemo(() => {
    if (!isCoverage) return [];
    const coveredSet = new Set(coverageRegions);
    const result: { name: string; cities: string[] }[] = [];
    const assignedCities = new Set<string>();

    SAUDI_REGIONS.forEach((region) => {
      const matching = region.cities.filter((c) => coveredSet.has(c));
      if (matching.length > 0) {
        result.push({ name: _t(region.nameKey), cities: matching });
        matching.forEach((c) => assignedCities.add(c));
      }
    });

    const leftover = coverageRegions.filter((c) => !assignedCities.has(c));
    if (leftover.length > 0) {
      result.push({ name: _t("storefront.location.regionAdditional"), cities: leftover });
    }

    if (result.length === 0 && coverageRegions.length > 0) {
      result.push({ name: _t("storefront.location.regionCertified"), cities: coverageRegions });
    }

    return result;
  }, [isCoverage, coverageRegions, _t]);

  // Dynamic headings and subtitles
  const sectionHeading = useMemo(() => {
    if (isCoverage) return _t("storefront.location.headingCoverage");
    if (isMultipleBranches) return _t("storefront.location.headingBranches");
    return _t("storefront.location.headingSingle");
  }, [isCoverage, isMultipleBranches, _t]);

  const sectionSubtitle = useMemo(() => {
    if (isCoverage) {
      return _t("storefront.location.subtitleCoverage");
    }
    if (isMultipleBranches) {
      return _t("storefront.location.subtitleBranches");
    }
    return _t("storefront.location.subtitleSingle");
  }, [isCoverage, isMultipleBranches, _t]);

  const primaryCityAr = (config.primaryLocation?.city || storefront.contactExtras?.map?.city || "").trim();
  const primaryDistrictAr = (config.primaryLocation?.district || "").replace(/^حي\s+/, "").trim();

  const translateCity = (cityName: string): string => {
    const trimmed = (cityName || "").trim();
    if (!trimmed) return "";
    if (locale !== "ar" && enTr?.city && (!primaryCityAr || trimmed === primaryCityAr)) {
      return enTr.city;
    }
    return trimmed;
  };

  const translateDistrict = (districtName: string): string => {
    const clean = (districtName || "").replace(/^حي\s+/, "").trim();
    if (!clean) return "";
    if (locale !== "ar" && enTr?.district && (!primaryDistrictAr || clean === primaryDistrictAr)) {
      return enTr.district;
    }
    return clean;
  };

  // Resolved active map location metadata
  const activeMapLocation = useMemo(() => {
    const businessName = storeInfo.name || (locale === "en" ? "Business" : "المنشأة");

    if (isMultipleBranches && activeBranch) {
      const branchTitle = `${businessName} — ${activeBranch.name}`;
      const cleanDistrict = translateDistrict(activeBranch.district || "");
      const city = translateCity(activeBranch.city || "");
      const branchAddrOverride = branches.length === 1 ? enTr?.location : undefined;
      const resolvedBranchAddress = resolveMerchantText(
        activeBranch.address,
        locale,
        branchAddrOverride
      );
      const displayLocation = cleanDistrict && city
        ? `${cleanDistrict}, ${city}`
        : cleanDistrict || city || resolvedBranchAddress || _t("storefront.location.defaultCountry");

      return {
        name: branchTitle,
        shortName: activeBranch.name,
        businessName,
        city,
        district: cleanDistrict,
        address: resolvedBranchAddress || `${displayLocation}, ${_t("storefront.location.defaultCountry")}`,
        displayLocation,
        googleMapsUrl: activeBranch.googleMapsUrl,
        latitude: activeBranch.latitude,
        longitude: activeBranch.longitude,
        placeId: activeBranch.placeId,
      };
    }

    if (isCoverage) {
      const displayCity = translateCity(selectedCoverageCity);
      const coverageTitle = `${businessName} — ${displayCity}`;
      return {
        name: coverageTitle,
        shortName: displayCity,
        businessName,
        city: displayCity,
        district: "",
        address: _t("storefront.location.coverageAddress", { city: displayCity }),
        displayLocation: displayCity,
        googleMapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(displayCity + " Saudi Arabia")}`,
        latitude: undefined,
        longitude: undefined,
        placeId: undefined,
      };
    }

    const prim = config.primaryLocation || {};
    const singleTitle = businessName;
    const contactMap = storefront.contactExtras?.map;

    const rawDistrict = prim.district || (prim.address ? prim.address.split(/[-–,]/)[1]?.trim() : "") || "";
    const cleanDistrict = rawDistrict.replace(/^حي\s+/, "").trim();
    const resolvedDistrict = resolveMerchantText(cleanDistrict, locale, enTr?.district);
    const rawCity = prim.city || contactMap?.city || "المدينة المنورة";
    const resolvedCity = resolveMerchantText(rawCity, locale, enTr?.city);
    const resolvedAddress = resolveMerchantText(prim.address, locale, enTr?.location);
    const displayLocation = resolvedDistrict && resolvedCity
      ? `${resolvedDistrict}, ${resolvedCity}`
      : resolvedDistrict || resolvedCity || resolvedAddress || storeInfo.location || _t("storefront.location.defaultCountry");

    const resolvedCoords =
      resolveValidCoordinates(prim.latitude ?? prim.lat, prim.longitude ?? prim.lng) ||
      resolveValidCoordinates(contactMap?.lat, contactMap?.lng);
    const latitude = resolvedCoords?.lat;
    const longitude = resolvedCoords?.lng;
    const googleMapsUrl = prim.googleMapsUrl || contactMap?.mapsUrl || storefront.storeClient?.socialLinks?.map;

    return {
      name: singleTitle,
      shortName: singleTitle,
      businessName,
      city: resolvedCity,
      district: resolvedDistrict,
      address:
        resolvedAddress ||
        (resolvedDistrict && resolvedCity
          ? `${_t("storefront.location.districtPrefix", { district: resolvedDistrict })}, ${resolvedCity}`
          : storeInfo.location || `${resolvedCity}, ${_t("storefront.location.defaultCountry")}`),
      displayLocation,
      googleMapsUrl,
      latitude,
      longitude,
      placeId: prim.placeId,
    };
  }, [
    isMultipleBranches,
    activeBranch,
    isCoverage,
    selectedCoverageCity,
    config.primaryLocation,
    branches.length,
    storeInfo.name,
    storeInfo.location,
    storefront.contactExtras?.map,
    storefront.storeClient?.socialLinks?.map,
    locale,
    enTr,
    primaryCityAr,
    primaryDistrictAr,
    _t,
  ]);

  const mapEmbedSrc = useMemo(() => {
    return resolveMapEmbedSrc(activeMapLocation, storeInfo.name);
  }, [activeMapLocation, storeInfo.name]);

  const directionsUrl = useMemo(() => {
    return resolveGoogleMapsUrl(activeMapLocation, storeInfo.name);
  }, [activeMapLocation, storeInfo.name]);

  // Tenant-only WhatsApp click handler (never falls back to Mken's own number)
  const whatsappEnabled =
    props.whatsappEnabled !== undefined
      ? props.whatsappEnabled
      : storefront.contactExtras?.whatsappEnabled !== false;
  const singleWaNumber = storeInfo.whatsapp || storeInfo.phone || "";
  const hasSingleWhatsapp = whatsappEnabled && Boolean(buildWhatsappClickUrl(singleWaNumber, ""));
  const activeBranchWaNumber =
    activeBranch?.whatsapp || activeBranch?.phone || storeInfo.whatsapp || storeInfo.phone || "";
  const hasActiveBranchWhatsapp =
    whatsappEnabled && Boolean(buildWhatsappClickUrl(activeBranchWaNumber, ""));
  const coverageWaNumber = storeInfo.whatsapp || storeInfo.phone || "";
  const hasCoverageWhatsapp =
    whatsappEnabled && Boolean(buildWhatsappClickUrl(coverageWaNumber, ""));

  const handleWhatsapp = (customMessage: string, explicitNumber?: string) => {
    if (!whatsappEnabled) return;
    const rawNumber = explicitNumber || storeInfo.whatsapp || storeInfo.phone || "";
    if (!rawNumber.trim()) return;
    const url = buildWhatsappClickUrl(rawNumber, customMessage);
    if (url) openWhatsappClick(url);
  };

  if (storefront.contactExtras?.showLocation === false) {
    return null;
  }

  return (
    <section
      id="tenant-locations"
      className={`py-16 sm:py-20 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 w-full space-y-10 scroll-mt-24 ${props.className || ""}`}
    >
      {/* 1. SECTION HEADER */}
      <Reveal className="text-center space-y-3 max-w-2xl mx-auto">
        <div
          className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60 shadow-xs"
          style={
            badgeBrandFill
              ? {
                  backgroundColor: badgeBrandFill.backgroundColor,
                  color: badgeBrandFill.color,
                  borderColor: "transparent",
                }
              : undefined
          }
        >
          <MapPin className="w-3.5 h-3.5" />
          <span>{_t("ui.s1954")}</span>
        </div>
        <h2
          className="text-2xl sm:text-4xl font-extrabold text-slate-900 dark:text-white leading-[1.35]"
          style={customHeadingColor ? { color: customHeadingColor } : undefined}
        >
          {sectionHeading}
        </h2>
        <p className="text-sm text-slate-600 dark:text-zinc-300 leading-relaxed">
          {sectionSubtitle}
        </p>
      </Reveal>

      {/* 2-COLUMN BENTO SPLIT (RTL: Col 1 is Right 60%, Col 2 is Left 40%) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* RIGHT COLUMN: Interactive Selector (60% width on desktop = lg:col-span-7) */}
        <Reveal className="lg:col-span-7 h-full">
        <div
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            e.currentTarget.style.setProperty("--mouse-x", `${e.clientX - rect.left}px`);
            e.currentTarget.style.setProperty("--mouse-y", `${e.clientY - rect.top}px`);
          }}
          className="h-full bg-white/90 dark:bg-[#141417]/85 backdrop-blur-2xl border-t border-emerald-400/35 border-x border-b border-slate-200/80 dark:border-white/10 rounded-3xl p-6 sm:p-8 shadow-xl shadow-slate-900/[0.03] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.95)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.15)] flex flex-col justify-between space-y-6 spotlight-card overflow-hidden"
          style={{
            ...(useCustomSurface
              ? { backgroundColor: "var(--tenant-surface)", borderColor: "var(--tenant-border)" }
              : {}),
            borderTopColor: `${accentColor}55`,
            "--spotlight-color": `${accentColor}18`,
          } as React.CSSProperties}
        >
          {/* CASE A: SINGLE BRANCH MODE */}
          {!isMultipleBranches && !isCoverage ? (
            <div className="space-y-6 flex-1 flex flex-col justify-between">
              <div className="space-y-5">
                {/* Header line with real business name and status badge */}
                <div className="flex items-start justify-between gap-4 flex-wrap pb-4 border-b border-slate-100 dark:border-white/5">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Building2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                      <h3 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white">
                        {activeMapLocation.name}
                      </h3>
                    </div>
                    <p className="text-xs sm:text-sm text-slate-600 dark:text-zinc-400 flex items-center gap-1.5">
                      <MapPin className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span>{activeMapLocation.displayLocation}</span>
                    </p>
                  </div>
                  {openStatusNow ? (
                    <span
                      className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-bold border shadow-xs ${
                        openStatusNow.isOpen
                          ? "bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60"
                          : "bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/50"
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${
                          openStatusNow.isOpen ? "bg-emerald-500 animate-pulse" : "bg-rose-500"
                        }`}
                      />
                      <span>{locale === "en" ? openStatusNow.labelEn : openStatusNow.labelAr}</span>
                    </span>
                  ) : null}
                </div>

                {/* Detailed Address Card */}
                <div className="flex items-start gap-3 p-4 rounded-2xl bg-slate-50 dark:bg-zinc-900/60 border border-slate-200/70 dark:border-white/5">
                  <MapPin className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="font-bold text-slate-900 dark:text-white text-xs sm:text-sm">{_t("ui.s0678")}</p>
                    <p className="text-slate-600 dark:text-zinc-400 text-xs sm:text-sm leading-relaxed">
                      {activeMapLocation.address}
                    </p>
                  </div>
                </div>

                {/* Direct Phone Line */}
                {storeInfo.phone ? (
                  <div className="flex items-center justify-between p-4 rounded-2xl bg-slate-50 dark:bg-zinc-900/60 border border-slate-200/70 dark:border-white/5">
                    <div className="flex items-center gap-3">
                      <Phone className="w-5 h-5 text-emerald-500 shrink-0" />
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white text-xs sm:text-sm">{_t("ui.s0478")}</p>
                        <p className="text-slate-600 dark:text-zinc-400 text-xs font-mono" dir="ltr">
                          {storeInfo.phone}
                        </p>
                      </div>
                    </div>
                    <a
                      href={`tel:${storeInfo.phone.replace(/[^0-9+]/g, "")}`}
                      className="px-3.5 py-1.5 rounded-xl bg-white dark:bg-zinc-800 border border-slate-200 dark:border-white/10 text-xs font-bold text-slate-800 dark:text-zinc-200 hover:border-emerald-500 transition-colors shadow-xs"
                    >
                      {_t("ui.s0325")}
                    </a>
                  </div>
                ) : null}

                {/* Working hours / Lodging check-in box: lodging hoursNote -> configured weekly schedule -> saved location string -> fallback */}
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-zinc-900/60 border border-slate-200/70 dark:border-white/5 space-y-3">
                  <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                    <Clock className="w-4 h-4 text-amber-500" />
                    <span>{isLodging ? _t("storefront.contact.checkInTime") : _t("ui.s0167")}</span>
                  </div>
                  {useLodgingHoursNote ? (
                    <p className="text-xs text-slate-700 dark:text-zinc-200 font-medium leading-relaxed pt-1">
                      {resolvedHoursNote}
                    </p>
                  ) : hasConfiguredHours && workingHoursRows.length > 0 ? (
                    <div className="flex flex-col space-y-2 text-xs text-slate-600 dark:text-zinc-400 pt-1">
                      {workingHoursRows.map((row, idx) => (
                        <div
                          key={row.daysLabel}
                          className={`flex items-center justify-between gap-3 ${
                            idx < workingHoursRows.length - 1
                              ? "border-b border-slate-200/40 dark:border-white/5 pb-2"
                              : "pt-0.5"
                          }`}
                        >
                          <span className="font-medium text-slate-700 dark:text-zinc-300">{row.daysLabel}</span>
                          <span
                            className={`font-bold text-end ${
                              row.closed
                                ? "text-rose-600 dark:text-rose-400"
                                : "text-slate-900 dark:text-zinc-100"
                            }`}
                          >
                            {row.hoursLabel}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : config.primaryLocation?.workingHours?.trim() ? (
                    <div className="flex flex-col space-y-1.5 text-xs text-slate-700 dark:text-zinc-200 font-medium pt-1">
                      {config.primaryLocation.workingHours
                        .split("|")
                        .map((part) => part.trim())
                        .filter(Boolean)
                        .map((part, idx) => (
                          <p key={idx} className="leading-relaxed">
                            {part}
                          </p>
                        ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-600 dark:text-zinc-400 font-medium pt-1">
                      {storefront.contactExtras?.hoursStart && storefront.contactExtras?.hoursEnd
                        ? _t("storefront.contact.hoursRange", {
                            start: storefront.contactExtras.hoursStart,
                            end: storefront.contactExtras.hoursEnd,
                          })
                        : _t("ui.s1950")}
                    </p>
                  )}
                </div>
              </div>

              {/* Two prominent action buttons */}
              <div
                className={`grid grid-cols-1 ${hasSingleWhatsapp ? "sm:grid-cols-2" : ""} gap-3 pt-4 border-t border-slate-100 dark:border-white/5`}
              >
                <a
                  href={directionsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full py-3.5 px-4 rounded-2xl font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-lg hover:opacity-95 active:scale-98 transition-all text-center"
                  style={{ backgroundColor: primaryCtaFill.backgroundColor, color: primaryCtaFill.color }}
                >
                  <Navigation className="w-4 h-4" />
                  <span>{_t("ui.s0477")}</span>
                </a>
                {hasSingleWhatsapp ? (
                  <button
                    type="button"
                    onClick={() =>
                      handleWhatsapp(
                        `السلام عليكم ورحمة الله، أود الاستفسار عن تفاصيل الزيارة في موقع ${activeMapLocation.name}.`,
                        singleWaNumber
                      )
                    }
                    className="w-full py-3.5 px-4 rounded-2xl font-bold text-xs sm:text-sm text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-500/40 hover:bg-emerald-500/10 flex items-center justify-center gap-2 transition-all cursor-pointer"
                  >
                    <MessageCircle className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <span>{_t("ui.s1110")}</span>
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* CASE B: MULTIPLE BRANCHES MODE */}
          {isMultipleBranches ? (
            <div className="space-y-5 flex-1 flex flex-col justify-between">
              <div className="space-y-4">
                {/* Horizontal City Filter Pills */}
                {branchCities.length > 1 ? (
                  <div className="flex items-center gap-2 overflow-x-auto pb-2 border-b border-slate-100 dark:border-white/5">
                    <button
                      type="button"
                      onClick={() => setCityFilter("all")}
                      className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-all shrink-0 cursor-pointer ${
                        cityFilter === "all"
                          ? "bg-slate-900 dark:bg-white text-white dark:text-slate-950 shadow-sm"
                          : "bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-700"
                      }`}
                    >
                      {_t("ui.s0707")}{branches.length})
                    </button>
                    {branchCities.map((city) => (
                      <button
                        key={city}
                        type="button"
                        onClick={() => setCityFilter(city)}
                        className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-all shrink-0 cursor-pointer ${
                          cityFilter === city
                            ? "bg-slate-900 dark:bg-white text-white dark:text-slate-950 shadow-sm"
                            : "bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-700"
                        }`}
                      >
                        {translateCity(city)}
                      </button>
                    ))}
                  </div>
                ) : null}

                {/* Interactive Branches Stack */}
                <div className="space-y-3 max-h-[380px] overflow-y-auto ps-1">
                  {filteredBranches.map((branch) => {
                    const isSelected = branch.id === (activeBranch?.id || "");
                    const branchMapUrl = resolveGoogleMapsUrl(branch, storeInfo.name);
                    return (
                      <div
                        key={branch.id}
                        onClick={() => setActiveBranchId(branch.id)}
                        className={`p-4 rounded-2xl border transition-all cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                          isSelected
                            ? "border-emerald-500 ring-2 ring-emerald-500/30 bg-emerald-50/40 dark:bg-emerald-950/20 shadow-md"
                            : "border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-zinc-900/40 hover:border-slate-300 dark:hover:border-white/20"
                        }`}
                      >
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <h4 className="font-extrabold text-sm sm:text-base text-slate-900 dark:text-white">
                              {branch.name}
                            </h4>
                            {branch.isMain ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20">
                                {_t("ui.s0695")}
                              </span>
                            ) : null}
                          </div>
                          <p className="text-xs text-slate-600 dark:text-zinc-400 flex items-center gap-1.5">
                            <MapPin className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                            <span>
                              {translateCity(branch.city)}{" "}
                              {branch.district
                                ? `• ${_t("storefront.location.districtPrefix", { district: translateDistrict(branch.district) })}`
                                : ""}
                            </span>
                          </p>
                          {showOpenStatus ? (
                            <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium flex items-center gap-1">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                              <span>{_t("ui.s1910")}{branch.workingHours || _t("ui.s1950")})</span>
                            </p>
                          ) : branch.workingHours ? (
                            <p className="text-[11px] text-slate-600 dark:text-zinc-400 font-medium flex items-center gap-1">
                              <Clock className="w-3 h-3 text-amber-500 shrink-0" />
                              <span>{branch.workingHours}</span>
                            </p>
                          ) : null}
                        </div>

                        <div className="flex items-center gap-2 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-200/40 dark:border-white/5">
                          <a
                            href={branchMapUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white dark:bg-zinc-800 border border-slate-200 dark:border-white/10 text-xs font-bold text-slate-800 dark:text-zinc-200 hover:border-emerald-500 transition-colors shadow-xs"
                          >
                            <Navigation className="w-3.5 h-3.5 text-emerald-500" />
                            <span>{_t("ui.s1622")}</span>
                          </a>
                          {branch.phone ? (
                            <a
                              href={`tel:${branch.phone.replace(/[^0-9+]/g, "")}`}
                              onClick={(e) => e.stopPropagation()}
                              className="p-2 rounded-xl bg-white dark:bg-zinc-800 border border-slate-200 dark:border-white/10 text-slate-600 dark:text-zinc-300 hover:text-emerald-500 transition-colors shadow-xs"
                              title={_t("ui.s0324")}
                            >
                              <Phone className="w-3.5 h-3.5" />
                            </a>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Multi-branch footer action */}
              <div className="pt-4 border-t border-slate-100 dark:border-white/5 flex flex-col sm:flex-row items-center justify-between gap-3">
                <p className="text-xs text-slate-600 dark:text-zinc-300">
                  {_t("ui.s0819")}
                </p>
                {hasActiveBranchWhatsapp ? (
                  <button
                    type="button"
                    onClick={() =>
                      handleWhatsapp(
                        `السلام عليكم ورحمة الله، أود الاستفسار عن فرع (${activeBranch?.name || _t("ui.s0603")}) في ${storeInfo.name}.`,
                        activeBranchWaNumber
                      )
                    }
                    className="w-full sm:w-auto py-2.5 px-5 rounded-xl text-xs font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-500/40 hover:bg-emerald-500/10 flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>{_t("ui.s1109")}</span>
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* CASE C: MULTI-REGION / SERVICE AREA BUSINESS */}
          {isCoverage ? (
            <div className="space-y-6 flex-1 flex flex-col justify-between">
              <div className="space-y-5">
                {/* Notice Badge */}
                <div className="flex items-center gap-3 p-4 rounded-2xl bg-amber-50/80 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/40 text-amber-900 dark:text-amber-200 text-xs sm:text-sm">
                  <Zap className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
                  <p className="leading-relaxed">
                    {resolveMerchantText(config.coverageNote, locale, enTr?.coverageNote) || _t("ui.s2120")}
                  </p>
                </div>

                {/* Regional Grouping Grid */}
                <div className="space-y-4">
                  {coverageGroupedRegions.map((region) => (
                    <div key={region.name} className="space-y-2">
                      <p className="text-xs font-extrabold text-slate-700 dark:text-zinc-300 flex items-center gap-1.5">
                        <Truck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        <span>{region.name}</span>
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {region.cities.map((city) => {
                          const isSelected = selectedCoverageCity === city;
                          return (
                            <button
                              key={city}
                              type="button"
                              onClick={() => setSelectedCoverageCity(city)}
                              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                                isSelected
                                  ? "bg-emerald-600 text-white shadow-md shadow-emerald-600/20 scale-[1.02] border border-emerald-600"
                                  : "bg-slate-50 dark:bg-zinc-900/60 border border-slate-200 dark:border-white/10 text-slate-700 dark:text-zinc-300 hover:border-emerald-500/50"
                              }`}
                              style={
                                isSelected && badgeBrandFill
                                  ? {
                                      backgroundColor: badgeBrandFill.backgroundColor,
                                      color: badgeBrandFill.color,
                                      borderColor: "transparent",
                                    }
                                  : undefined
                              }
                            >
                              {isSelected ? (
                                <CheckCircle2
                                  className="w-3.5 h-3.5 text-white"
                                  style={badgeBrandFill ? { color: badgeBrandFill.color } : undefined}
                                />
                              ) : (
                                <Check className="w-3.5 h-3.5 text-emerald-500 opacity-60" />
                              )}
                              <span>{translateCity(city)}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Dynamic Action Button Pre-filling Selected City */}
              {hasCoverageWhatsapp ? (
                <div className="pt-4 border-t border-slate-100 dark:border-white/5 space-y-2">
                  <button
                    type="button"
                    onClick={() =>
                      handleWhatsapp(
                        `السلام عليكم ورحمة الله، أود طلب الخدمة في مدينة (${selectedCoverageCity}) من مؤسسة ${storeInfo.name}.`,
                        coverageWaNumber
                      )
                    }
                    className="w-full py-4 px-6 rounded-2xl font-black text-sm flex items-center justify-center gap-2 shadow-xl hover:scale-[1.01] active:scale-95 transition-all cursor-pointer"
                    style={{ backgroundColor: primaryCtaFill.backgroundColor, color: primaryCtaFill.color }}
                  >
                    <MessageCircle className="w-5 h-5" />
                    <span>{_t("ui.s0427")} {translateCity(selectedCoverageCity)} {_t("ui.s1559")}</span>
                  </button>
                  <p className="text-center text-[11px] text-slate-600 dark:text-zinc-300">
                    {_t("ui.s1477")}
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
        </Reveal>

        {/* LEFT COLUMN: Luxury Google Maps Local Pack Preview Card (40% width on desktop = lg:col-span-5) */}
        <Reveal
          delay={REVEAL_STAGGER}
          className="lg:col-span-5 bg-white/90 dark:bg-[#141417]/85 backdrop-blur-2xl border-t border-emerald-400/35 border-x border-b border-slate-200/80 dark:border-white/10 rounded-3xl overflow-hidden shadow-xl shadow-slate-900/[0.03] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.95)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.15)] flex flex-col relative min-h-[440px] lg:min-h-[520px]"
          style={{
            ...(useCustomSurface
              ? { backgroundColor: "var(--tenant-surface)", borderColor: "var(--tenant-border)" }
              : {}),
            borderTopColor: `${accentColor}55`,
          }}
        >
          {/* Map Preview Iframe: Real Business Coordinates / Clean Address Query */}
          <div className="absolute inset-0 w-full h-full bg-slate-100 dark:bg-zinc-900">
            <iframe
              key={mapEmbedSrc}
              title={_t("storefront.location.mapTitle", { name: activeMapLocation.name })}
              src={mapEmbedSrc}
              className="w-full h-full border-0 filter contrast-[1.05] opacity-90 hover:opacity-100 transition-opacity"
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
            />
          </div>

          {/* Top Floating Badge */}
          <div className="absolute top-4 right-4 z-20 backdrop-blur-md bg-white/90 dark:bg-[#09090B]/90 px-3 py-1.5 rounded-full border border-slate-200 dark:border-white/10 text-xs font-bold text-slate-800 dark:text-zinc-200 shadow-md flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
            <span>{_t("ui.s1325")}</span>
          </div>

          {/* Bottom Floating Glassmorphism Overlay Card (PDPL Compliant - No fake review metrics) */}
          <div className="mt-auto relative z-20 m-3 sm:m-4 p-4 sm:p-5 rounded-2xl backdrop-blur-xl bg-white/92 dark:bg-[#09090B]/92 border border-slate-200/80 dark:border-white/10 shadow-2xl space-y-3 text-start">
            {/* Real Business / Branch Name */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <h4 className="font-extrabold text-sm sm:text-base text-slate-900 dark:text-white truncate">
                  {activeMapLocation.name}
                </h4>
              </div>
            </div>

            {/* Actual Neighborhood & City */}
            <p className="text-xs text-slate-600 dark:text-zinc-300 truncate flex items-center gap-1.5 font-medium">
              <MapPin className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>{activeMapLocation.displayLocation}</span>
            </p>

            {/* Prominent Get Directions Button */}
            <a
              href={directionsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full py-2.5 px-4 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-xs font-black flex items-center justify-center gap-2 hover:opacity-90 active:scale-98 transition-all shadow-md"
            >
              <Navigation className="w-4 h-4 text-emerald-400 dark:text-emerald-600" />
              <span>{_t("ui.s0337")}</span>
              <ExternalLink className="w-3.5 h-3.5 opacity-60" />
            </a>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
