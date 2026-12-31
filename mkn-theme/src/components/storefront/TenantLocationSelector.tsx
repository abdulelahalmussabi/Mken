"use client";

import React, { useState, useRef, useEffect, useMemo } from "react";
import {
  MapPin,
  ChevronDown,
  Navigation,
  Clock,
  Phone,
  MessageCircle,
  ExternalLink,
  Check,
  X,
  Sparkles,
  Building2,
  Truck,
} from "lucide-react";
import type { TenantLocationConfig, TenantBranch } from "@/types/database";
import { buildWhatsappClickUrl, openWhatsappClick } from "@/lib/mken/wa-click";
import { resolveGoogleMapsUrl } from "@/components/storefront/TenantLocationSection";
import { useOptionalStorefront } from "@/components/storefront/StorefrontFrame";
import { useLanguage } from "@/context/LanguageContext";
import {
  getTenantTranslationEntry,
  resolveMerchantText,
} from "@/lib/i18n/tenant-content";
import type { TenantTranslations } from "@/lib/i18n/config";

interface TenantLocationSelectorProps {
  locationConfig?: TenantLocationConfig | null;
  storeInfo: {
    name: string;
    location: string;
    phone?: string;
    whatsapp?: string;
  };
  accentColor: string;
  variant?: "navbar" | "hero";
  className?: string;
  translations?: TenantTranslations;
  whatsappEnabled?: boolean;
}

export function TenantLocationSelector({
  locationConfig,
  storeInfo,
  accentColor,
  variant = "navbar",
  className = "",
  translations,
  whatsappEnabled,
}: TenantLocationSelectorProps) {
  const { locale, t: _t } = useLanguage();
  const optionalStorefront = useOptionalStorefront();
  const effectiveTranslations =
    translations !== undefined ? translations : optionalStorefront?.tenantTranslations;
  const enTr = useMemo(
    () => getTenantTranslationEntry(effectiveTranslations, locale),
    [effectiveTranslations, locale]
  );
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // Derived location config fallback
  const config = useMemo<TenantLocationConfig>(() => {
    if (locationConfig && locationConfig.mode) {
      return Array.isArray(locationConfig.branches)
        ? locationConfig
        : { ...locationConfig, branches: [] };
    }
    // Fallback if no locationConfig is explicitly defined on the client
    const rawLoc = storeInfo.location || "المملكة العربية السعودية";
    const isMultiRegion = /المنطقة الغربية|مناطق|فروع|ومكة|وجدة/.test(rawLoc);

    if (isMultiRegion) {
      return {
        mode: "coverage",
        primaryLocation: {
          city: "المدينة المنورة",
          district: "",
          address: rawLoc,
          workingHours: "08:00 ص - 10:00 م",
          isOpen: true,
        },
        branches: [],
        coverageRegions: ["المدينة المنورة", "مكة المكرمة", "جدة", "الطائف", "الرياض"],
        coverageNote: "نغطي كافة أحياء ومدن المنطقة المحددة",
      };
    }

    return {
      mode: "single",
      primaryLocation: {
        city: rawLoc.split(/[-–,]/)[0]?.trim() || "المدينة المنورة",
        district: rawLoc.split(/[-–,]/)[1]?.trim() || "",
        address: rawLoc,
        workingHours: "مفتوح الآن — مواعيد عمل مرنة",
        isOpen: true,
      },
      branches: [],
      coverageRegions: [],
    };
  }, [locationConfig, storeInfo.location]);

  // Selected branch in multi-branch mode
  const [activeBranchId, setActiveBranchId] = useState<string>(() => {
    if (config.branches && config.branches.length > 0) {
      const main = config.branches.find((b) => b.isMain) || config.branches[0];
      return main?.id || "";
    }
    return "";
  });

  // Selected city in coverage mode
  const [selectedCoverageCity, setSelectedCoverageCity] = useState<string>(() => {
    return config.coverageRegions?.[0] || config.primaryLocation?.city || "الرياض";
  });

  // Selected city filter for multi-branch (>3 branches)
  const [branchCityFilter, setBranchCityFilter] = useState<string>("all");

  // Close on click outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isOpen]);

  const activeBranch: TenantBranch | undefined = useMemo(() => {
    if (config.branches && config.branches.length > 0) {
      return config.branches.find((b) => b.id === activeBranchId) || config.branches[0];
    }
    return undefined;
  }, [config.branches, activeBranchId]);

  // Cities list for multi-branch filter
  const branchCities = useMemo(() => {
    if (!config.branches) return [];
    const set = new Set<string>();
    config.branches.forEach((b) => {
      if (b.city) set.add(b.city.trim());
    });
    return Array.from(set);
  }, [config.branches]);

  const filteredBranches = useMemo(() => {
    if (!config.branches) return [];
    if (branchCityFilter === "all") return config.branches;
    return config.branches.filter((b) => b.city.trim() === branchCityFilter);
  }, [config.branches, branchCityFilter]);

  const primaryCityAr = (config.primaryLocation?.city || "").trim();
  const translateCity = (cityName: string): string => {
    const trimmed = (cityName || "").trim();
    if (!trimmed) return "";
    if (locale !== "ar" && enTr?.city && (!primaryCityAr || trimmed === primaryCityAr)) {
      return enTr.city;
    }
    return trimmed;
  };

  const resolvedPrimaryCity = resolveMerchantText(
    config.primaryLocation?.city,
    locale,
    enTr?.city
  );
  const resolvedPrimaryDistrict = resolveMerchantText(
    config.primaryLocation?.district,
    locale,
    enTr?.district
  );
  const resolvedPrimaryAddress = resolveMerchantText(
    config.primaryLocation?.address || storeInfo.location,
    locale,
    enTr?.location
  );
  const resolvedCoverageNote = resolveMerchantText(
    config.coverageNote,
    locale,
    enTr?.coverageNote
  );

  // Pill Label Computation
  const pillLabel = useMemo(() => {
    if (config.mode === "multiple") {
      const count = config.branches?.length || 0;
      if (activeBranch) {
        const city = translateCity(activeBranch.city);
        return locale === "en" ? `${city} (${count} branches)` : `${city} (${count} فروع)`;
      }
      return locale === "en" ? `${count} verified branches` : `${count} فروع معتمدة`;
    }
    if (config.mode === "coverage") {
      const count = config.coverageRegions?.length || 0;
      if (selectedCoverageCity) {
        const city = translateCity(selectedCoverageCity);
        return locale === "en" ? `Coverage: ${city} (${count} areas)` : `نغطي: ${city} (${count} مناطق)`;
      }
      return locale === "en" ? `Covering ${count} areas` : `نغطي ${count} مناطق`;
    }
    // Single
    if (resolvedPrimaryCity && resolvedPrimaryDistrict) {
      return `${resolvedPrimaryCity} - ${resolvedPrimaryDistrict}`;
    }
    if (resolvedPrimaryCity) {
      return resolvedPrimaryCity;
    }
    return (
      resolveMerchantText(storeInfo.location, locale, enTr?.location) ||
      _t("storefront.location.defaultCountry")
    );
  }, [
    config.mode,
    config.branches?.length,
    config.coverageRegions?.length,
    activeBranch,
    selectedCoverageCity,
    resolvedPrimaryCity,
    resolvedPrimaryDistrict,
    storeInfo.location,
    locale,
    enTr,
    primaryCityAr,
    _t,
  ]);

  // WhatsApp CTA for coverage mode (tenant-only, never falls back to Mken's number)
  const effectiveWhatsappEnabled =
    whatsappEnabled !== undefined
      ? whatsappEnabled
      : optionalStorefront?.contactExtras?.whatsappEnabled !== false;
  const singleWaHref = effectiveWhatsappEnabled
    ? buildWhatsappClickUrl(
        storeInfo.whatsapp || storeInfo.phone || "",
        `السلام عليكم، أود الاستفسار عن موقع ${storeInfo.name}`
      )
    : "";
  const activeBranchWaHref =
    effectiveWhatsappEnabled && activeBranch
      ? buildWhatsappClickUrl(
          activeBranch.whatsapp || activeBranch.phone || storeInfo.whatsapp || storeInfo.phone || "",
          `السلام عليكم، أود التواصل مع ${activeBranch.name}`
        )
      : "";
  const coverageWaNumber = activeBranch?.whatsapp || storeInfo.whatsapp || storeInfo.phone || "";
  const hasCoverageWhatsapp =
    effectiveWhatsappEnabled && Boolean(buildWhatsappClickUrl(coverageWaNumber, ""));

  const handleCoverageWhatsApp = (city: string) => {
    if (!effectiveWhatsappEnabled) return;
    const text = `السلام عليكم، أود الاستفسار وطلب الخدمة من ${storeInfo.name} في منطقة ${city}.`;
    const url = buildWhatsappClickUrl(coverageWaNumber, text);
    if (url) {
      openWhatsappClick(url);
    }
  };

  if (optionalStorefront?.contactExtras?.showLocation === false) {
    return null;
  }

  return (
    <div ref={containerRef} className={`relative inline-block text-start ${className}`}>
      {/* Location Trigger Button / Pill */}
      {variant === "navbar" ? (
        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold bg-slate-100 hover:bg-slate-200 dark:bg-[#1E1E24] dark:hover:bg-zinc-800 text-slate-800 dark:text-zinc-200 border border-slate-200 dark:border-white/10 transition-all cursor-pointer shadow-xs group"
          title={_t("ui.s1573")}
          aria-expanded={isOpen}
        >
          <MapPin
            className="w-3.5 h-3.5 transition-transform group-hover:scale-110"
            style={{ color: accentColor }}
          />
          <span className="truncate max-w-[130px] sm:max-w-[170px]">{pillLabel}</span>
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-200 ${
              isOpen ? "rotate-180" : ""
            }`}
          />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-semibold bg-white/90 dark:bg-[#141417]/90 text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-white/10 hover:border-emerald-500/50 shadow-sm transition-all cursor-pointer group"
          aria-expanded={isOpen}
        >
          <span className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-bold">
            <MapPin className="w-3.5 h-3.5" style={{ color: accentColor }} />
            <span>{_t("ui.s0783")}</span>
          </span>
          <span className="truncate font-medium">{pillLabel}</span>
          <ChevronDown
            className={`w-3 h-3 text-slate-400 group-hover:text-foreground transition-transform ${
              isOpen ? "rotate-180" : ""
            }`}
          />
        </button>
      )}

      {/* Expanded Dropdown Popover */}
      {isOpen && (
        <div className="absolute right-0 top-full mt-2 w-[calc(100vw-2rem)] sm:w-auto min-w-[320px] sm:min-w-[380px] max-w-[420px] bg-white dark:bg-[#141417] border border-slate-200 dark:border-white/10 rounded-3xl p-5 shadow-2xl z-50 text-start space-y-4 animate-in fade-in zoom-in-95 duration-200">
          {/* Popover Header */}
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-white/10">
            <div className="flex items-center gap-2">
              <div
                className="w-8 h-8 rounded-xl flex items-center justify-center text-white text-xs font-bold shadow-sm"
                style={{ backgroundColor: accentColor }}
              >
                {config.mode === "coverage" ? (
                  <Truck className="w-4 h-4" />
                ) : config.mode === "multiple" ? (
                  <Building2 className="w-4 h-4" />
                ) : (
                  <MapPin className="w-4 h-4" />
                )}
              </div>
              <div>
                <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  {config.mode === "coverage"
                    ? _t("ui.s0766")
                    : config.mode === "multiple"
                    ? _t("ui.s1634")
                    : _t("ui.s1964")}
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  {config.mode === "coverage"
                    ? _t("ui.s2004")
                    : config.mode === "multiple"
                    ? _t("ui.s0350")
                    : _t("ui.s0390")}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-400 hover:text-slate-600 dark:hover:text-white transition-colors cursor-pointer"
              aria-label={_t("ui.s0282")}
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* MODE A: Single Physical Branch */}
          {config.mode === "single" && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-zinc-900/70 border border-slate-200 dark:border-white/10 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Navigation className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>
                      {(!config.primaryLocation?.name || config.primaryLocation.name === _t("ui.s0695"))
                        ? storeInfo.name
                        : config.primaryLocation.name}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    {config.primaryLocation?.isOpen !== false ? _t("ui.s1909") : _t("ui.s1446")}
                  </span>
                </div>

                <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">
                  {resolvedPrimaryAddress}
                </p>

                {config.primaryLocation?.workingHours && (
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-zinc-400 pt-1 border-t border-slate-200/60 dark:border-white/5">
                    <Clock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span>{config.primaryLocation.workingHours}</span>
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="flex items-center gap-2">
                <a
                  href={resolveGoogleMapsUrl(config.primaryLocation || {}, storeInfo.name)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-md flex items-center justify-center gap-1.5 transition-all"
                >
                  <Navigation className="w-3.5 h-3.5" />
                  <span>{_t("ui.s1623")}</span>
                  <ExternalLink className="w-3 h-3 opacity-80" />
                </a>

                {singleWaHref && (
                  <a
                    href={singleWaHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-2.5 bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-200 rounded-xl transition-colors"
                    title={_t("ui.s1832")}
                  >
                    <MessageCircle className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  </a>
                )}

                {storeInfo.phone && (
                  <a
                    href={`tel:${storeInfo.phone}`}
                    className="p-2.5 bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-200 rounded-xl transition-colors"
                    title={_t("ui.s0326")}
                  >
                    <Phone className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                  </a>
                )}
              </div>
            </div>
          )}

          {/* MODE B: Multiple Physical Branches */}
          {config.mode === "multiple" && (
            <div className="space-y-3">
              {/* Optional City Filter Tabs if >3 branches */}
              {branchCities.length > 1 && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs">
                  <button
                    type="button"
                    onClick={() => setBranchCityFilter("all")}
                    className={`px-3 py-1 rounded-full text-xs font-bold transition-colors cursor-pointer shrink-0 ${
                      branchCityFilter === "all"
                        ? "bg-slate-900 text-white dark:bg-white dark:text-slate-950"
                        : "bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 hover:bg-slate-200"
                    }`}
                  >
                    {_t("ui.s0707")}{config.branches?.length || 0})
                  </button>
                  {branchCities.map((city) => (
                    <button
                      key={city}
                      type="button"
                      onClick={() => setBranchCityFilter(city)}
                      className={`px-3 py-1 rounded-full text-xs font-bold transition-colors cursor-pointer shrink-0 ${
                        branchCityFilter === city
                          ? "bg-slate-900 text-white dark:bg-white dark:text-slate-950"
                          : "bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 hover:bg-slate-200"
                      }`}
                    >
                      {translateCity(city)}
                    </button>
                  ))}
                </div>
              )}

              {/* Branch Cards List */}
              <div className="space-y-2.5 max-h-[260px] overflow-y-auto ps-0.5">
                {filteredBranches.map((branch) => {
                  const isSelected = branch.id === activeBranchId;
                  return (
                    <div
                      key={branch.id}
                      onClick={() => setActiveBranchId(branch.id)}
                      className={`p-3.5 rounded-2xl border transition-all cursor-pointer space-y-2 ${
                        isSelected
                          ? "bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-500 shadow-sm"
                          : "bg-slate-50 dark:bg-zinc-900/60 border-slate-200 dark:border-white/10 hover:border-slate-300 dark:hover:border-white/20"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <div
                            className={`w-6 h-6 rounded-lg flex items-center justify-center text-xs ${
                              isSelected
                                ? "bg-emerald-600 text-white"
                                : "bg-slate-200 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300"
                            }`}
                          >
                            {isSelected ? <Check className="w-3.5 h-3.5" /> : <Building2 className="w-3.5 h-3.5" />}
                          </div>
                          <span className="text-xs font-bold text-slate-900 dark:text-white">
                            {branch.name}
                          </span>
                        </div>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-200/80 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300">
                          {translateCity(branch.city)}
                        </span>
                      </div>

                      {branch.address && (
                        <p className="text-[11px] text-slate-600 dark:text-zinc-400 leading-snug">
                          {branch.address}
                        </p>
                      )}

                      <div className="flex items-center justify-between pt-1 text-[11px] text-slate-500 dark:text-zinc-400 border-t border-slate-200/50 dark:border-white/5">
                        <span className="flex items-center gap-1">
                          <Clock className="w-3 h-3 text-amber-500" />
                          <span>{branch.workingHours || _t("ui.s1805")}</span>
                        </span>

                        <a
                          href={resolveGoogleMapsUrl(branch, storeInfo.name)}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="text-emerald-700 dark:text-emerald-400 font-bold hover:underline flex items-center gap-1"
                        >
                          <span>{_t("ui.s0476")}</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Active branch footer summary */}
              {activeBranch && (
                <div className="pt-2 flex items-center gap-2 border-t border-slate-100 dark:border-white/10">
                  <a
                    href={resolveGoogleMapsUrl(activeBranch, storeInfo.name)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 py-2.5 px-3 bg-slate-900 dark:bg-white text-white dark:text-slate-950 font-bold text-xs rounded-xl shadow-sm flex items-center justify-center gap-1.5 transition-transform active:scale-95"
                  >
                    <Navigation className="w-3.5 h-3.5" />
                    <span>{_t("ui.s1322")}{translateCity(activeBranch.city)})</span>
                  </a>
                  {activeBranchWaHref ? (
                    <a
                      href={activeBranchWaHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl transition-colors"
                      title={_t("ui.s2053")}
                    >
                      <MessageCircle className="w-4 h-4" />
                    </a>
                  ) : null}
                </div>
              )}
            </div>
          )}

          {/* MODE C: Multi-Region / Service-Area Business */}
          {config.mode === "coverage" && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-2xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/40 text-amber-950 dark:text-amber-200 text-xs leading-relaxed flex items-start gap-2">
                <Truck className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <strong className="block font-bold">{_t("ui.s1321")}</strong>
                  <span className="text-[11px] opacity-90">
                    {resolvedCoverageNote || _t("ui.s2018")}
                  </span>
                </div>
              </div>

              {/* Regions Pills */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-slate-700 dark:text-zinc-300">
                  {_t("ui.s0369")}
                </label>
                <div className="flex flex-wrap gap-2">
                  {(config.coverageRegions || []).map((region) => {
                    const isSelected = selectedCoverageCity === region;
                    return (
                      <button
                        key={region}
                        type="button"
                        onClick={() => setSelectedCoverageCity(region)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                          isSelected
                            ? "bg-emerald-600 text-white shadow-md shadow-emerald-600/20 scale-105"
                            : "bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-white/10"
                        }`}
                      >
                        {isSelected && <Check className="w-3 h-3" />}
                        <span>{translateCity(region)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* WhatsApp CTA with pre-filled selected city */}
              {hasCoverageWhatsapp ? (
                <button
                  type="button"
                  onClick={() => handleCoverageWhatsApp(selectedCoverageCity)}
                  className="w-full py-3 px-4 bg-emerald-600 hover:bg-emerald-700 active:scale-98 text-white font-bold text-xs rounded-xl shadow-lg shadow-emerald-600/20 flex items-center justify-center gap-2 transition-all cursor-pointer"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>{_t("ui.s0428")}{translateCity(selectedCoverageCity)}{_t("ui.s0005")}</span>
                </button>
              ) : null}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
