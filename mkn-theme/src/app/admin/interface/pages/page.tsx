"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import { ArrowDown, ArrowUp, EyeOff, FileText, LayoutGrid, Pencil, RefreshCw, Save, Star, X } from "lucide-react";
import { ADMIN_INPUT, useAdminTenant } from "@/components/AdminPageTabs";
import { MediaUploadButton } from "@/components/admin/MediaUploadButton";
import { useApp } from "@/context/AppContext";
import { consumeAdminJson } from "@/lib/mken/admin-prefetch";
import type { ResolvedService } from "@/lib/mken/catalog";
import type { TranslationKey } from "@/lib/i18n";
import {
  MAX_FEATURED_PICKER_SERVICES,
  moveFeaturedService,
  reconcileFeaturedSelection,
  resolveDisplayedFeaturedSelection,
  toggleFeaturedService,
} from "@/lib/mken/featured-services-picker";
import {
  STOREFRONT_PAGE_IDS,
  STOREFRONT_PAGE_META,
  emptyPages,
  isToggleablePageId,
  normalizeHeaderSize,
  resolvePageLabel,
  type HeaderSize,
  type HeroStyle,
  type StorefrontPageId,
  type StorefrontPagesPublic,
  type ToggleablePageId,
} from "@/lib/mken/pages";
import { useLanguage } from "@/context/LanguageContext";

const PAGE_LABEL_KEYS: Record<StorefrontPageId, TranslationKey> = {
  home: "admin.pages.meta.home.label",
  about: "admin.pages.meta.about.label",
  services: "admin.pages.meta.services.label",
  work: "admin.pages.meta.work.label",
  contact: "admin.pages.meta.contact.label",
};

const PAGE_DESC_KEYS: Record<StorefrontPageId, TranslationKey> = {
  home: "admin.pages.meta.home.desc",
  about: "admin.pages.meta.about.desc",
  services: "admin.pages.meta.services.desc",
  work: "admin.pages.meta.work.desc",
  contact: "admin.pages.meta.contact.desc",
};

function Toggle({
  on,
  onChange,
  disabled,
}: {
  on: boolean;
  onChange: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onChange}
      disabled={disabled}
      role="switch"
      aria-checked={on}
      className={`relative w-11 h-6 rounded-full transition-colors disabled:opacity-50 ${
        on ? "bg-emerald-500/80" : "bg-slate-700"
      }`}
    >
      <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${on ? "right-0.5" : "right-5"}`} />
    </button>
  );
}

function linesOf<T extends object>(items: T[], keys: (keyof T)[]): string {
  return items.map((item) => keys.map((key) => String(item[key] ?? "")).join(" | ")).join("\n");
}

function parseLines(text: string, keys: string[]): Array<Record<string, string>> {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split("|").map((part) => part.trim());
      const row: Record<string, string> = {};
      keys.forEach((key, index) => {
        row[key] = parts[index] || "";
      });
      return row;
    });
}

export default function InterfacePagesPage() {
  const { t: _t } = useLanguage();
  const tRef = useRef(_t);
  useEffect(() => {
    tRef.current = _t;
  }, [_t]);
  const {
    tenant,
    query,
    authLoading,
    clients,
    clientsLoading,
    clientsError,
    refreshClients,
    isOperator,
  } = useAdminTenant();
  const { showToast } = useApp();
  const [pages, setPages] = useState<StorefrontPagesPublic>(emptyPages());
  const [loadedTenant, setLoadedTenant] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState("");
  const [error, setError] = useState("");
  const lastFetchedTenantRef = useRef("");
  const authLoadingRef = useRef(authLoading);
  useEffect(() => {
    authLoadingRef.current = authLoading;
  }, [authLoading]);
  const [heroStyle, setHeroStyle] = useState<HeroStyle>("card");
  const [headerSize, setHeaderSize] = useState<HeaderSize>("default");
  const [heroVideoUrl, setHeroVideoUrl] = useState("");
  const [heroPosterUrl, setHeroPosterUrl] = useState("");
  const [heroVideoMobileUrl, setHeroVideoMobileUrl] = useState("");
  const [ctaLabel, setCtaLabel] = useState("");
  const [ctaHref, setCtaHref] = useState("");
  const [featuredServiceIds, setFeaturedServiceIds] = useState<string[]>([]);
  const [catalogServices, setCatalogServices] = useState<ResolvedService[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState(false);
  const [statsText, setStatsText] = useState("");
  const [partnersText, setPartnersText] = useState("");
  const [story, setStory] = useState("");
  const [vision, setVision] = useState("");
  const [mission, setMission] = useState("");
  const [valuesText, setValuesText] = useState("");
  const [teamText, setTeamText] = useState("");
  const [credentialsText, setCredentialsText] = useState("");
  const [stepsText, setStepsText] = useState("");
  const [showPrices, setShowPrices] = useState(true);
  const [galleryText, setGalleryText] = useState("");
  const [casesText, setCasesText] = useState("");
  const [testimonialsText, setTestimonialsText] = useState("");
  const [formEnabled, setFormEnabled] = useState(true);
  const [mapEnabled, setMapEnabled] = useState(true);
  const [hoursNote, setHoursNote] = useState("");
  const [labelDrafts, setLabelDrafts] = useState<Record<StorefrontPageId, string>>(emptyPages().labels);

  const hydrate = (data: StorefrontPagesPublic) => {
    setPages(data);
    setHeroStyle(data.home.heroStyle === "fullbleed" ? "fullbleed" : "card");
    setHeaderSize(normalizeHeaderSize(data.home.headerSize));
    setHeroVideoUrl(data.home.heroVideoUrl);
    setHeroPosterUrl(data.home.heroPosterUrl);
    setHeroVideoMobileUrl(data.home.heroVideoMobileUrl);
    setCtaLabel(data.home.ctaLabel);
    setCtaHref(data.home.ctaHref);
    setFeaturedServiceIds(Array.isArray(data.home.featuredServiceIds) ? data.home.featuredServiceIds : []);
    setStatsText(linesOf(data.home.stats, ["value", "label"]));
    setPartnersText(linesOf(data.home.partners, ["name", "image"]));
    setStory(data.about.story);
    setVision(data.about.vision);
    setMission(data.about.mission);
    setValuesText(linesOf(data.about.values, ["title", "text"]));
    setTeamText(linesOf(data.about.team, ["name", "role", "image"]));
    setCredentialsText(linesOf(data.about.credentials, ["title", "text"]));
    setStepsText(linesOf(data.services.processSteps, ["title", "text"]));
    setShowPrices(data.services.showPrices);
    setGalleryText(linesOf(data.work.gallery, ["image", "caption"]));
    setCasesText(linesOf(data.work.cases, ["title", "challenge", "solution", "result"]));
    setTestimonialsText(linesOf(data.work.testimonials, ["name", "text", "rating"]));
    setFormEnabled(data.contact.formEnabled);
    setMapEnabled(data.contact.mapEnabled);
    setHoursNote(data.contact.hoursNote);
    const nextLabels = emptyPages().labels;
    for (const id of STOREFRONT_PAGE_IDS) {
      nextLabels[id] = data.labels?.[id]?.trim() || STOREFRONT_PAGE_META[id].label;
    }
    setLabelDrafts(nextLabels);
  };

  const load = useCallback(async () => {
    if (!tenant) {
      if (authLoadingRef.current) return;
      lastFetchedTenantRef.current = "";
      setLoadedTenant("");
      setLoading(false);
      setCatalogLoading(false);
      setError("");
      return;
    }
    if (lastFetchedTenantRef.current === tenant) return;
    lastFetchedTenantRef.current = tenant;
    setLoading(true);
    setCatalogLoading(true);
    setError("");
    setCatalogError(false);

    const [pagesResult, servicesResult] = await Promise.all([
      consumeAdminJson<{
        success?: boolean;
        message?: string;
        pages?: StorefrontPagesPublic;
      }>(`/api/pages${query}`, { expectedTenant: tenant }).catch(() => null),
      consumeAdminJson<{
        success?: boolean;
        services?: ResolvedService[];
      }>(`/api/services${query}`, { expectedTenant: tenant }).catch(() => null),
    ]);

    if (pagesResult && pagesResult.status === 401 && authLoadingRef.current) {
      lastFetchedTenantRef.current = "";
      return;
    }

    if (!pagesResult) {
      setError(tRef.current("ui.s0948"));
    } else if (!pagesResult.ok || !pagesResult.data?.success || !pagesResult.data.pages) {
      setError(pagesResult.data?.message || tRef.current("admin.pages.loadFailed"));
    } else {
      hydrate(pagesResult.data.pages);
      setLoadedTenant(tenant);
    }

    if (servicesResult && servicesResult.ok && servicesResult.data?.success && Array.isArray(servicesResult.data.services)) {
      setCatalogServices(servicesResult.data.services as ResolvedService[]);
    } else if (loadedTenant !== tenant) {
      setCatalogServices([]);
      setCatalogError(true);
    }

    setLoading(false);
    setCatalogLoading(false);
  }, [tenant, query, loadedTenant]);

  const showInitialSkeleton = loading && loadedTenant !== tenant;
  const showCatalogSkeleton = catalogLoading && loadedTenant !== tenant && catalogServices.length === 0;

  const reconciledFeatured = useMemo(
    () => reconcileFeaturedSelection(featuredServiceIds, catalogServices),
    [featuredServiceIds, catalogServices]
  );
  const displayedFeatured = useMemo(
    () => resolveDisplayedFeaturedSelection(reconciledFeatured),
    [reconciledFeatured]
  );
  const displayedOrderById = useMemo(
    () => new Map<string, number>(displayedFeatured.effectiveIds.map((id, idx) => [id, idx])),
    [displayedFeatured.effectiveIds]
  );
  const atFeaturedCapacity =
    displayedFeatured.effectiveIds.length >= MAX_FEATURED_PICKER_SERVICES;

  const handleToggleFeatured = (serviceId: string) => {
    const baseIds = displayedFeatured.usingFallback
      ? displayedFeatured.effectiveIds
      : reconciledFeatured.orderedIds;
    const isSelected = baseIds.includes(serviceId);
    if (!isSelected && baseIds.length >= MAX_FEATURED_PICKER_SERVICES) {
      showToast(
        _t("admin.pages.featuredMaxReached", { max: MAX_FEATURED_PICKER_SERVICES }),
        "error"
      );
      return;
    }
    setFeaturedServiceIds(
      toggleFeaturedService(baseIds, serviceId, MAX_FEATURED_PICKER_SERVICES)
    );
  };

  const handleMoveFeatured = (serviceId: string, direction: "up" | "down") => {
    setFeaturedServiceIds((prev) => {
      const baseIds = prev.length === 0 && displayedFeatured.usingFallback
        ? displayedFeatured.effectiveIds
        : prev;
      return moveFeaturedService(baseIds, serviceId, direction);
    });
  };

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void load();
    });
    return () => {
      active = false;
    };
  }, [load, authLoading]);

  const put = async (payload: unknown, message: string, key: string) => {
    setSaving(key);
    try {
      const res = await fetch(`/api/pages${query}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || tRef.current("admin.pages.saveFailed"), "error");
        return;
      }
      hydrate(data.pages);
      showToast(message, "success");
    } catch {
      showToast(_t("ui.s0948"), "error");
    } finally {
      setSaving("");
    }
  };

  const togglePage = async (id: ToggleablePageId, next: boolean) => {
    const name = resolvePageLabel({ labels: labelDrafts }, id);
    await put(
      { enabled: { [id]: next } },
      next
        ? _t("admin.pages.toastOpened", { name })
        : _t("admin.pages.toastClosed", { name }),
      `toggle-${id}`
    );
  };

  const labelsPayload = () => {
    const labels = emptyPages().labels;
    for (const id of STOREFRONT_PAGE_IDS) {
      const value = (labelDrafts[id] || "").trim();
      labels[id] = value === STOREFRONT_PAGE_META[id].label ? "" : value;
    }
    return labels;
  };

  return (
    <div className="space-y-6">
      <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-5">
        <div className="flex items-center gap-2">
          <FileText className="w-5 h-5 text-amber-400" />
          <div>
            <h1 className="text-lg font-extrabold text-white">{_t("ui.s1507")}</h1>
            <p className="text-xs text-slate-400 mt-0.5">
              {_t("ui.s0434")}
            </p>
          </div>
        </div>

        {!tenant && !authLoading ? (
          clientsLoading ? (
            <div className="h-32 rounded-2xl bg-slate-950 border border-slate-800 animate-pulse" />
          ) : clientsError && clients.length === 0 ? (
            <div className="p-4 rounded-2xl bg-rose-950/30 border border-rose-800/50 text-rose-200 text-xs flex flex-wrap items-center justify-between gap-3">
              <span className="font-bold">{_t("admin.clients.loadError")}</span>
              <button
                type="button"
                onClick={() => void refreshClients()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-100 font-bold cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{_t("admin.clients.retryBtn")}</span>
              </button>
            </div>
          ) : clients.length === 0 ? (
            <p className="text-sm text-amber-200 font-bold">
              {isOperator ? _t("admin.clients.emptyOperatorHint") : _t("admin.clients.emptyList")}
            </p>
          ) : (
            <p className="text-sm text-slate-300 font-bold">{_t("admin.pages.selectTenantHint")}</p>
          )
        ) : !tenant || showInitialSkeleton ? (
          <div className="h-32 rounded-2xl bg-slate-950 border border-slate-800 animate-pulse" />
        ) : error ? (
          <p className="text-sm text-rose-300 font-bold">{error}</p>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void put({ labels: labelsPayload() }, _t("ui.s1059"), "labels");
            }}
            className="space-y-3"
          >
            {STOREFRONT_PAGE_IDS.map((id) => {
              const meta = STOREFRONT_PAGE_META[id];
              const pageLabel = _t(PAGE_LABEL_KEYS[id]);
              const pageDesc = _t(PAGE_DESC_KEYS[id]);
              const on = pages.enabled[id];
              const locked = meta.locked;
              return (
                <div
                  key={id}
                  className="flex items-center justify-between gap-4 p-4 rounded-2xl bg-slate-950 border border-slate-800"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 mb-1.5">
                      <p className="text-[11px] font-bold text-amber-400/90">
                        {_t("admin.pages.menuNameLabel", { page: pageLabel })}
                      </p>
                      <span
                        data-testid={`page-merchant-content-badge-${id}`}
                        className="px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-[10px] font-semibold text-slate-300"
                      >
                        {_t("admin.pages.merchantContentBadge")}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Pencil className="w-4 h-4 text-amber-400 shrink-0" />
                      <input
                        className="w-full flex-1 min-w-0 px-3 py-2 bg-slate-900 border border-amber-500/40 rounded-xl text-sm font-extrabold text-white text-start focus:outline-none focus:border-amber-500"
                        value={labelDrafts[id]}
                        onChange={(e) => setLabelDrafts((prev) => ({ ...prev, [id]: e.target.value }))}
                        placeholder={meta.label}
                        maxLength={40}
                        aria-label={_t("admin.pages.menuNameAria", { page: pageLabel })}
                      />
                      {locked ? <span className="text-[10px] text-slate-500 shrink-0">{_t("ui.s1340")}</span> : null}
                      {!on && !locked ? (
                        <span className="inline-flex items-center gap-1 text-[10px] text-slate-500 shrink-0">
                          <EyeOff className="w-3 h-3" /> {_t("ui.s1904")}
                        </span>
                      ) : null}
                    </div>
                    <p
                      data-testid={`page-meta-desc-${id}`}
                      className="text-[11px] text-slate-400 mt-1"
                    >
                      {pageDesc}
                    </p>
                  </div>
                  <Toggle
                    on={on}
                    disabled={locked || saving === `toggle-${id}`}
                    onChange={() => {
                      if (!isToggleablePageId(id)) return;
                      void togglePage(id, !on);
                    }}
                  />
                </div>
              );
            })}
            <button
              type="submit"
              disabled={saving === "labels"}
              className="inline-flex items-center gap-2 px-5 py-3 bg-amber-500 text-slate-950 font-extrabold text-sm rounded-xl disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {_t("ui.s1265")}
            </button>
          </form>
        )}
      </div>

      {tenant && !showInitialSkeleton && !error ? (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void put(
                {
                  home: {
                    heroStyle,
                    headerSize,
                    heroVideoUrl,
                    heroPosterUrl,
                    heroVideoMobileUrl,
                    ctaLabel,
                    ctaHref,
                    featuredServiceIds: reconciledFeatured.orderedIds,
                    stats: parseLines(statsText, ["value", "label"]).map((row) => ({
                      value: row.value,
                      label: row.label,
                    })),
                    partners: parseLines(partnersText, ["name", "image"]).map((row) => ({
                      name: row.name,
                      image: row.image,
                    })),
                  },
                },
                _t("ui.s1075"),
                "home"
              );
            }}
            className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4"
          >
            <h2 className="text-sm font-extrabold text-white">{_t("ui.s1838")}</h2>
            <label className="block text-xs font-bold text-slate-300" htmlFor="home-hero-style">{_t("ui.s2021")}</label>
            <select
              id="home-hero-style"
              className={ADMIN_INPUT}
              value={heroStyle}
              onChange={(e) => setHeroStyle(e.target.value === "fullbleed" ? "fullbleed" : "card")}
            >
              <option value="card">{_t("ui.s0842")}</option>
              <option value="fullbleed">{_t("ui.s1335")}</option>
            </select>
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-300" htmlFor="home-header-size">
                {_t("admin.pages.headerSize")}
              </label>
              <select
                id="home-header-size"
                className={ADMIN_INPUT}
                value={headerSize}
                onChange={(e) => setHeaderSize(normalizeHeaderSize(e.target.value))}
              >
                <option value="default">{_t("admin.pages.headerSizeDefault")}</option>
                <option value="large">{_t("admin.pages.headerSizeLarge")}</option>
              </select>
              <p className="text-[11px] text-slate-400">{_t("admin.pages.headerSizeHint")}</p>
            </div>
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s1378")}</label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                className={`${ADMIN_INPUT} flex-1 min-w-[220px]`}
                dir="ltr"
                value={heroVideoUrl}
                onChange={(e) => setHeroVideoUrl(e.target.value)}
                placeholder={_t("ui.s0052")}
              />
              <MediaUploadButton
                tenantSlug={tenant}
                accept="video"
                slot="hero-video"
                disabled={saving === "home"}
                onUploaded={(url) => setHeroVideoUrl(url)}
              />
            </div>
            <p className="text-[11px] text-slate-400">
              {_t("admin.pages.heroVideoAutoBackgroundHint")}
            </p>
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s1526")}</label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                className={`${ADMIN_INPUT} flex-1 min-w-[220px]`}
                dir="ltr"
                value={heroPosterUrl}
                onChange={(e) => setHeroPosterUrl(e.target.value)}
                placeholder={_t("ui.s0053")}
              />
              <MediaUploadButton
                tenantSlug={tenant}
                accept="image"
                slot="hero-poster"
                disabled={saving === "home"}
                onUploaded={(url) => setHeroPosterUrl(url)}
              />
            </div>
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s1651")}</label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                className={`${ADMIN_INPUT} flex-1 min-w-[220px]`}
                dir="ltr"
                value={heroVideoMobileUrl}
                onChange={(e) => setHeroVideoMobileUrl(e.target.value)}
                placeholder={_t("ui.s0051")}
              />
              <MediaUploadButton
                tenantSlug={tenant}
                accept="video"
                slot="hero-video-mobile"
                disabled={saving === "home"}
                onUploaded={(url) => setHeroVideoMobileUrl(url)}
              />
            </div>
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s2002")}</label>
            <input className={ADMIN_INPUT} value={ctaLabel} onChange={(e) => setCtaLabel(e.target.value)} placeholder={_t("ui.s0329")} />
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s1369")}</label>
            <input className={ADMIN_INPUT} value={ctaHref} onChange={(e) => setCtaHref(e.target.value)} />
            <div
              id="home-featured-services"
              className="space-y-4 rounded-2xl border border-slate-800 bg-slate-950/70 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <p className="text-xs font-extrabold text-white flex items-center gap-1.5">
                    <Star className="w-4 h-4 text-amber-400" aria-hidden="true" />
                    <span>{_t("admin.pages.featuredPickerTitle")}</span>
                  </p>
                  <p className="text-[11px] text-slate-400">
                    {_t("admin.pages.featuredServicesHint")}
                  </p>
                </div>
                <span className="shrink-0 px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-500/35 text-amber-300 text-[11px] font-extrabold tabular-nums">
                  {_t("admin.pages.featuredCountBadge", {
                    count: displayedFeatured.items.length,
                    max: MAX_FEATURED_PICKER_SERVICES,
                  })}
                </span>
              </div>

              {/* Section A: Selected featured services in order */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-amber-300">
                    {_t("admin.pages.featuredSelectedHeading")}
                  </h3>
                  {displayedFeatured.usingFallback && (
                    <span className="px-2.5 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-slate-300 text-[10px] font-bold">
                      {_t("admin.pages.featuredDefaultOrderBadge")}
                    </span>
                  )}
                </div>

                {displayedFeatured.usingFallback && (
                  <p className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 text-[11px] text-slate-300 leading-relaxed">
                    {_t("admin.pages.featuredDefaultOrderHint", {
                      count: displayedFeatured.items.length,
                    })}
                  </p>
                )}

                {displayedFeatured.items.length === 0 ? (
                  <p className="p-3 rounded-xl bg-slate-900/70 border border-dashed border-slate-800 text-[11px] text-slate-400">
                    {_t("admin.pages.featuredSelectedEmpty")}
                  </p>
                ) : (
                  <ol className="space-y-2.5" data-testid="featured-services-ordered-list">
                    {displayedFeatured.items.map((item, idx) => (
                      <li
                        key={item.id}
                        className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-3.5 rounded-xl bg-slate-900/90 border border-amber-500/30"
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <span className="shrink-0 w-7 h-7 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-300 text-xs font-black flex items-center justify-center tabular-nums">
                            {idx + 1}
                          </span>
                          <Star
                            className="w-3.5 h-3.5 text-amber-400 fill-amber-400 shrink-0"
                            aria-hidden="true"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {item.icon ? <span className="text-sm">{item.icon}</span> : null}
                              <span className="text-xs font-extrabold text-white break-words">
                                {item.title}
                              </span>
                              {item.price ? (
                                <span className="text-[10px] font-bold text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 px-2 py-0.5 rounded-full">
                                  {item.price}
                                </span>
                              ) : null}
                              {item.isLegacy ? (
                                <span className="text-[10px] font-bold text-amber-300 bg-amber-500/10 border border-amber-500/25 px-2 py-0.5 rounded-full">
                                  {_t("admin.pages.featuredLegacyBadge")}
                                </span>
                              ) : !item.enabled ? (
                                <span className="text-[10px] font-bold text-slate-300 bg-slate-800 border border-slate-700 px-2 py-0.5 rounded-full">
                                  {_t("admin.pages.featuredDisabledBadge")}
                                </span>
                              ) : null}
                            </div>
                            {item.isLegacy && (
                              <code className="block text-[10px] font-mono text-slate-400 mt-0.5" dir="ltr">
                                {item.id}
                              </code>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleMoveFeatured(item.id, "up")}
                            disabled={idx === 0}
                            aria-label={`${_t("admin.pages.featuredMoveUp")} — ${item.title}`}
                            title={_t("admin.pages.featuredMoveUp")}
                            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-bold disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                          >
                            <ArrowUp className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>{_t("admin.pages.featuredMoveUpShort")}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleMoveFeatured(item.id, "down")}
                            disabled={idx === displayedFeatured.items.length - 1}
                            aria-label={`${_t("admin.pages.featuredMoveDown")} — ${item.title}`}
                            title={_t("admin.pages.featuredMoveDown")}
                            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-bold disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                          >
                            <ArrowDown className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>{_t("admin.pages.featuredMoveDownShort")}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleFeatured(item.id)}
                            aria-label={`${_t("admin.pages.featuredRemove")} — ${item.title}`}
                            title={_t("admin.pages.featuredRemove")}
                            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-xs font-bold transition-colors cursor-pointer"
                          >
                            <X className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>{_t("admin.pages.featuredRemoveShort")}</span>
                          </button>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </div>

              {/* Section B: Enabled catalog services to star/unstar */}
              <div className="space-y-2 pt-2 border-t border-slate-800/80">
                <h3 className="text-xs font-bold text-slate-300">
                  {_t("admin.pages.featuredCatalogHeading")}
                </h3>
                {showCatalogSkeleton ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {[0, 1, 2, 3].map((i) => (
                      <div
                        key={i}
                        className="h-14 rounded-xl bg-slate-900/70 border border-slate-800 animate-pulse"
                      />
                    ))}
                  </div>
                ) : catalogError ? (
                  <p className="p-3 rounded-xl bg-amber-950/30 border border-amber-500/30 text-[11px] text-amber-200">
                    {_t("admin.pages.featuredCatalogLoadError")}
                  </p>
                ) : reconciledFeatured.availableServices.length === 0 ? (
                  <div className="p-4 rounded-xl bg-slate-900/70 border border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <p className="text-[11px] text-slate-400">
                      {_t("admin.pages.featuredNoEnabledServices")}
                    </p>
                    <Link
                      href={`/admin/services${query}` as Route}
                      className="shrink-0 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 text-[11px] font-bold transition-colors"
                    >
                      <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{_t("admin.pages.openServicesCatalog")}</span>
                    </Link>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {reconciledFeatured.availableServices.map((svc) => {
                      const displayedIdx = displayedOrderById.has(svc.id)
                        ? (displayedOrderById.get(svc.id) as number)
                        : null;
                      const isDisplayed = displayedIdx !== null;
                      const disabledAdd = !isDisplayed && atFeaturedCapacity;
                      return (
                        <button
                          key={svc.id}
                          type="button"
                          aria-pressed={isDisplayed}
                          disabled={disabledAdd}
                          onClick={() => handleToggleFeatured(svc.id)}
                          title={
                            isDisplayed
                              ? _t("admin.pages.featuredToggleRemove")
                              : _t("admin.pages.featuredToggleAdd")
                          }
                          className={`flex items-center justify-between gap-3 p-3 rounded-xl border text-start transition-all ${
                            isDisplayed
                              ? "bg-amber-500/15 border-amber-500/50 text-white shadow-sm"
                              : "bg-slate-900/60 border-slate-800 text-slate-200 hover:border-slate-600"
                          } ${disabledAdd ? "opacity-45 cursor-not-allowed" : "cursor-pointer"}`}
                        >
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold truncate flex items-center gap-1.5">
                              {svc.icon ? <span>{svc.icon}</span> : null}
                              <span className="truncate">{svc.title}</span>
                            </p>
                            {svc.price ? (
                              <p className="text-[10px] text-slate-400 mt-0.5">{svc.price}</p>
                            ) : null}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {displayedIdx !== null && (
                              <span className="px-1.5 py-0.5 rounded-md bg-amber-500 text-slate-950 text-[10px] font-black tabular-nums">
                                #{displayedIdx + 1}
                              </span>
                            )}
                            <Star
                              className={`w-4 h-4 transition-colors ${
                                isDisplayed
                                  ? "text-amber-400 fill-amber-400"
                                  : "text-slate-500"
                              }`}
                              aria-hidden="true"
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s0466")}</label>
            <textarea className={ADMIN_INPUT} rows={3} value={statsText} onChange={(e) => setStatsText(e.target.value)} placeholder={_t("ui.s0030")} />
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s0646")}</label>
            <textarea className={ADMIN_INPUT} rows={3} value={partnersText} onChange={(e) => setPartnersText(e.target.value)} />
            <button disabled={saving === "home"} className="inline-flex items-center gap-2 px-5 py-3 bg-amber-500 text-slate-950 font-extrabold text-sm rounded-xl disabled:opacity-50">
              <Save className="w-4 h-4" />
              {_t("ui.s1279")}
            </button>
          </form>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void put(
                {
                  about: {
                    story,
                    vision,
                    mission,
                    values: parseLines(valuesText, ["title", "text"]).map((row) => ({ title: row.title, text: row.text })),
                    team: parseLines(teamText, ["name", "role", "image"]).map((row) => ({
                      name: row.name,
                      role: row.role,
                      image: row.image,
                    })),
                    credentials: parseLines(credentialsText, ["title", "text"]).map((row) => ({
                      title: row.title,
                      text: row.text,
                    })),
                  },
                },
                _t("ui.s1074"),
                "about"
              );
            }}
            className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4"
          >
            <h2 className="text-sm font-extrabold text-white">{_t("ui.s1839")}</h2>
            <textarea className={ADMIN_INPUT} rows={4} value={story} onChange={(e) => setStory(e.target.value)} placeholder={_t("ui.s1666")} />
            <textarea className={ADMIN_INPUT} rows={3} value={vision} onChange={(e) => setVision(e.target.value)} placeholder={_t("ui.s0602")} />
            <textarea className={ADMIN_INPUT} rows={3} value={mission} onChange={(e) => setMission(e.target.value)} placeholder={_t("ui.s0608")} />
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s0701")}</label>
            <textarea className={ADMIN_INPUT} rows={3} value={valuesText} onChange={(e) => setValuesText(e.target.value)} />
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s0696")}</label>
            <textarea className={ADMIN_INPUT} rows={3} value={teamText} onChange={(e) => setTeamText(e.target.value)} />
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s0494")}</label>
            <textarea className={ADMIN_INPUT} rows={3} value={credentialsText} onChange={(e) => setCredentialsText(e.target.value)} />
            <button disabled={saving === "about"} className="inline-flex items-center gap-2 px-5 py-3 bg-amber-500 text-slate-950 font-extrabold text-sm rounded-xl disabled:opacity-50">
              <Save className="w-4 h-4" />
              {_t("ui.s1299")}
            </button>
          </form>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void put(
                {
                  services: {
                    showPrices,
                    processSteps: parseLines(stepsText, ["title", "text"]).map((row) => ({
                      title: row.title,
                      text: row.text,
                    })),
                  },
                },
                _t("ui.s1073"),
                "services"
              );
            }}
            className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4"
          >
            <h2 className="text-sm font-extrabold text-white">{_t("ui.s1837")}</h2>
            <label className="flex items-center justify-between gap-3 text-sm text-slate-200">
              {_t("ui.s0260")}
              <Toggle on={showPrices} onChange={() => setShowPrices(!showPrices)} />
            </label>
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s1333")}</label>
            <textarea className={ADMIN_INPUT} rows={4} value={stepsText} onChange={(e) => setStepsText(e.target.value)} placeholder={_t("ui.s0426")} />
            <p className="text-[11px] text-slate-500">{_t("ui.s0992")}</p>
            <button disabled={saving === "services"} className="inline-flex items-center gap-2 px-5 py-3 bg-amber-500 text-slate-950 font-extrabold text-sm rounded-xl disabled:opacity-50">
              <Save className="w-4 h-4" />
              {_t("ui.s1277")}
            </button>
          </form>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void put(
                {
                  work: {
                    gallery: parseLines(galleryText, ["image", "caption"]).map((row) => ({
                      image: row.image,
                      caption: row.caption,
                    })),
                    cases: parseLines(casesText, ["title", "challenge", "solution", "result"]).map((row) => ({
                      title: row.title,
                      challenge: row.challenge,
                      solution: row.solution,
                      result: row.result,
                    })),
                    testimonials: parseLines(testimonialsText, ["name", "text", "rating"]).map((row) => ({
                      name: row.name,
                      text: row.text,
                      rating: row.rating,
                    })),
                  },
                },
                _t("ui.s1071"),
                "work"
              );
            }}
            className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4"
          >
            <h2 className="text-sm font-extrabold text-white">{_t("ui.s1835")}</h2>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="block text-xs font-bold text-slate-300">{_t("ui.s0758")}</label>
              <MediaUploadButton
                tenantSlug={tenant}
                accept="image"
                slot="gallery"
                disabled={saving === "work"}
                onUploaded={(url) =>
                  setGalleryText((prev) =>
                    prev.trim() ? `${prev.trim()}\n${url} | ` : `${url} | `
                  )
                }
              />
            </div>
            <textarea className={ADMIN_INPUT} rows={3} value={galleryText} onChange={(e) => setGalleryText(e.target.value)} />
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s1351")}</label>
            <textarea className={ADMIN_INPUT} rows={4} value={casesText} onChange={(e) => setCasesText(e.target.value)} />
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s0093")}</label>
            <textarea className={ADMIN_INPUT} rows={3} value={testimonialsText} onChange={(e) => setTestimonialsText(e.target.value)} />
            <button disabled={saving === "work"} className="inline-flex items-center gap-2 px-5 py-3 bg-amber-500 text-slate-950 font-extrabold text-sm rounded-xl disabled:opacity-50">
              <Save className="w-4 h-4" />
              {_t("ui.s1266")}
            </button>
          </form>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void put(
                { contact: { formEnabled, mapEnabled, hoursNote } },
                _t("ui.s1072"),
                "contact"
              );
            }}
            className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4"
          >
            <h2 className="text-sm font-extrabold text-white">{_t("ui.s1836")}</h2>
            <label className="flex items-center justify-between gap-3 text-sm text-slate-200">
              {_t("ui.s2022")}
              <Toggle on={formEnabled} onChange={() => setFormEnabled(!formEnabled)} />
            </label>
            <label className="flex items-center justify-between gap-3 text-sm text-slate-200">
              {_t("ui.s1324")}
              <Toggle on={mapEnabled} onChange={() => setMapEnabled(!mapEnabled)} />
            </label>
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s1933")}</label>
            <textarea className={ADMIN_INPUT} rows={2} value={hoursNote} onChange={(e) => setHoursNote(e.target.value)} placeholder={_t("ui.s0625")} />
            <p className="text-[11px] text-slate-500">{_t("ui.s0798")}</p>
            <button disabled={saving === "contact"} className="inline-flex items-center gap-2 px-5 py-3 bg-amber-500 text-slate-950 font-extrabold text-sm rounded-xl disabled:opacity-50">
              <Save className="w-4 h-4" />
              {_t("ui.s1268")}
            </button>
          </form>
        </>
      ) : null}
    </div>
  );
}
