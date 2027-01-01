"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import {
  Building2,
  FileBadge,
  RefreshCw,
  Save,
  Sparkles,
  Tag,
} from "lucide-react";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import { useLanguage } from "@/context/LanguageContext";
import {
  SAUDI_OCCASIONS,
  VISITOR_PROMO_HINT,
  getLocalizedOccasion,
  type OccasionId,
} from "@/context/OccasionContext";
import type { TenantSettings } from "@/lib/mken/settings";
import { consumeAdminJson } from "@/lib/mken/admin-prefetch";
import { useAdminTenant } from "@/components/AdminPageTabs";
import { BrandLogoUploader } from "@/components/BrandLogoUploader";
import { MediaUploadButton } from "@/components/admin/MediaUploadButton";
import { StorefrontThemeSettingsCard } from "@/components/admin/StorefrontThemeSettingsCard";
import { WorkingHoursEditor } from "@/components/admin/WorkingHoursEditor";
import {
  StorefrontLanguageSettingsCard,
  type TranslationAboutSummary,
  type TranslationGallerySummary,
  type TranslationServiceSummary,
} from "@/components/admin/StorefrontLanguageSettingsCard";

const inputClass =
  "w-full px-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 placeholder:text-slate-500 text-start focus:outline-none focus:border-amber-500 transition-colors";

function Section({
  title,
  icon: Icon,
  children,
}: {
  title: string;
  icon: React.ElementType;
  children: React.ReactNode;
}) {
  return (
    <section className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-lg space-y-4">
      <h2 className="text-sm font-bold text-slate-200 flex items-center gap-2 justify-end">
        <span>{title}</span>
        <Icon className="w-4 h-4 text-amber-400" />
      </h2>
      {children}
    </section>
  );
}

export default function InterfaceIdentityPage() {
  const { locale, t: _t } = useLanguage();
  const tRef = useRef(_t);
  useEffect(() => {
    tRef.current = _t;
  }, [_t]);
  const {
    tenant,
    query,
    authLoading,
    isOperator,
    clientsLoading,
    clientsError,
    refreshClients,
  } = useAdminTenant();
  const { clients, getClientTheme, updateClient, patchClientLocal } = useAdmin();
  const { showToast } = useApp();

  const targetClient = clients.find(
    (c) => c.slug.toLowerCase() === tenant.toLowerCase()
  );
  const currentTheme = getClientTheme(tenant) || "none";
  const currentOcc = getLocalizedOccasion(
    currentTheme in SAUDI_OCCASIONS ? (currentTheme as OccasionId) : "none",
    locale
  );

  // Settings state (persisted via PUT /api/settings)
  const [settings, setSettings] = useState<TenantSettings | null>(null);
  const [loadedTenant, setLoadedTenant] = useState("");
  const [enabledServices, setEnabledServices] = useState<TranslationServiceSummary[]>([]);
  const [galleryItems, setGalleryItems] = useState<TranslationGallerySummary[]>([]);
  const [primaryAbout, setPrimaryAbout] = useState<TranslationAboutSummary | undefined>(undefined);
  const [primaryHoursNote, setPrimaryHoursNote] = useState("");
  const [workingHoursTouched, setWorkingHoursTouched] = useState(false);
  const [showOpenStatusTouched, setShowOpenStatusTouched] = useState(false);
  const [bookingEnabledTouched, setBookingEnabledTouched] = useState(false);
  const [themeTouched, setThemeTouched] = useState(false);
  const [themeReset, setThemeReset] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const lastFetchedTenantRef = useRef("");
  const authLoadingRef = useRef(authLoading);
  useEffect(() => {
    authLoadingRef.current = authLoading;
  }, [authLoading]);

  // Client-record fields (persisted via PUT /api/clients/[slug] through updateClient)
  const [subtitle, setSubtitle] = useState("");
  const [couponCode, setCouponCode] = useState("");
  const [discountText, setDiscountText] = useState("");
  const [promoTitle, setPromoTitle] = useState("");
  const [discountEnabled, setDiscountEnabled] = useState(false);
  const [clientHydratedFor, setClientHydratedFor] = useState("");
  const [clientFieldsTouched, setClientFieldsTouched] = useState(false);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      if (!tenant || !targetClient) {
        if (!tenant) {
          setSubtitle("");
          setCouponCode("");
          setDiscountText("");
          setPromoTitle("");
          setDiscountEnabled(false);
          setClientHydratedFor("");
          setClientFieldsTouched(false);
        }
        return;
      }
      setSubtitle(targetClient.subtitle || "");
      setCouponCode(targetClient.couponCode || "");
      setDiscountText(targetClient.discountText || "");
      setPromoTitle(targetClient.promoTitle || "");
      setDiscountEnabled(Boolean(targetClient.discountEnabled));
      setClientHydratedFor(tenant);
      setClientFieldsTouched(false);
    });
    return () => {
      active = false;
    };
  }, [tenant, targetClient]);

  const load = useCallback(
    async (forceFresh = false) => {
      if (!tenant) {
        if (authLoadingRef.current) return;
        lastFetchedTenantRef.current = "";
        setSettings(null);
        setLoadedTenant("");
        setEnabledServices([]);
        setGalleryItems([]);
        setPrimaryAbout(undefined);
        setPrimaryHoursNote("");
        setError("");
        setLoading(false);
        return;
      }
      if (!forceFresh && lastFetchedTenantRef.current === tenant) return;
      lastFetchedTenantRef.current = tenant;
      setLoading(true);
      setError("");

      try {
        const [res, servicesRes, pagesRes] = await Promise.all([
          consumeAdminJson<{
            success?: boolean;
            message?: string;
            settings?: TenantSettings;
          }>(`/api/settings${query}`, { expectedTenant: tenant, forceFresh }),
          consumeAdminJson<{
            success?: boolean;
            services?: Array<{
              id: string;
              title: string;
              shortTitle?: string;
              category?: string;
              description?: string;
              features?: string[];
              enabled?: boolean;
              available?: boolean;
              overrides?: {
                title?: string;
                shortTitle?: string;
                category?: string;
                description?: string;
                features?: string[];
              };
            }>;
          }>(`/api/services${query}`, { expectedTenant: tenant, forceFresh }).catch(() => null),
          consumeAdminJson<{
            success?: boolean;
            pages?: {
              work?: { gallery?: TranslationGallerySummary[] };
              about?: {
                story?: string;
                vision?: string;
                mission?: string;
                values?: Array<{ title: string; text: string }>;
              };
              contact?: { hoursNote?: string };
            };
          }>(`/api/pages${query}`, { expectedTenant: tenant, forceFresh }).catch(() => null),
        ]);

        if (res.status === 401 && authLoadingRef.current) {
          lastFetchedTenantRef.current = "";
          return;
        }

        if (!res.ok || !res.data?.success || !res.data.settings) {
          if (loadedTenant !== tenant) setSettings(null);
          setError(res.data?.message || tRef.current("admin.identity.loadFailed"));
        } else {
          setSettings(res.data.settings);
          setLoadedTenant(tenant);
          setWorkingHoursTouched(false);
          setShowOpenStatusTouched(false);
          setBookingEnabledTouched(false);
          setThemeTouched(false);
          setThemeReset(false);
        }

        if (servicesRes && servicesRes.ok && servicesRes.data?.success) {
          const rawList = Array.isArray(servicesRes.data.services) ? servicesRes.data.services : [];
          setEnabledServices(
            rawList
              .filter((s) => s?.enabled && s?.available !== false)
              .map((s) => ({
                id: s.id,
                name: s.overrides?.title || s.title,
                shortTitle: s.overrides?.shortTitle || s.shortTitle || "",
                category: s.overrides?.category || s.category || "",
                description: s.overrides?.description || s.description || "",
                features:
                  s.overrides?.features && s.overrides.features.length > 0
                    ? s.overrides.features
                    : s.features || [],
              }))
          );
        } else if (loadedTenant !== tenant) {
          setEnabledServices([]);
        }

        if (pagesRes && pagesRes.ok && pagesRes.data?.success) {
          const p = pagesRes.data.pages;
          setGalleryItems(Array.isArray(p?.work?.gallery) ? p.work.gallery : []);
          setPrimaryAbout(
            p?.about
              ? {
                  story: p.about.story || "",
                  vision: p.about.vision || "",
                  mission: p.about.mission || "",
                  values: Array.isArray(p.about.values) ? p.about.values : [],
                }
              : undefined
          );
          setPrimaryHoursNote(
            typeof p?.contact?.hoursNote === "string" ? p.contact.hoursNote : ""
          );
        } else if (loadedTenant !== tenant) {
          setGalleryItems([]);
          setPrimaryAbout(undefined);
          setPrimaryHoursNote("");
        }
      } catch {
        setError(tRef.current("ui.s0948"));
      } finally {
        setLoading(false);
      }
    },
    [tenant, query, loadedTenant]
  );

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void load(false);
    });
    return () => {
      active = false;
    };
  }, [load, authLoading]);

  const showInitialSkeleton = loading && (!settings || loadedTenant !== tenant);

  const patch = (updates: Partial<TenantSettings>) => {
    setSettings((prev) => (prev ? { ...prev, ...updates } : prev));
  };

  const persistLogo = async (logo: string) => {
    if (!settings) {
      return { success: false, message: _t("admin.identity.noSettings") };
    }
    const res = await fetch(`/api/settings${query}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ brand: { ...settings.brand, logo } }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      return { success: false, message: data.message || _t("ui.s0967") };
    }
    setSettings(data.settings);
    if (tenant) {
      patchClientLocal(tenant, { logo: data.settings?.brand?.logo ?? logo });
    }
    showToast(logo ? _t("ui.s1065") : _t("ui.s1007"), "success");
    return { success: true };
  };

  const saveAll = async () => {
    if (!settings || !tenant) return;
    setSaving(true);
    try {
      // 1. Persist identity, CR, theme, and working hours via PUT /api/settings
      const res = await fetch(`/api/settings${query}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brand: settings.brand,
          heroImage: settings.heroImage,
          commercialRegistryName: settings.commercialRegistryName,
          commercialRegistryNumber: settings.commercialRegistryNumber,
          ...(bookingEnabledTouched
            ? { bookingEnabled: settings.bookingEnabled }
            : {}),
          ...(workingHoursTouched || settings.bookingWorkingHours !== undefined
            ? { bookingWorkingHours: settings.bookingWorkingHours ?? null }
            : {}),
          ...(showOpenStatusTouched
            ? { bookingShowOpenStatus: settings.bookingShowOpenStatus ?? null }
            : {}),
          ...(themeTouched
            ? {
                theme: themeReset
                  ? null
                  : {
                      mode: settings.theme?.mode === "dark" ? "dark" : "light",
                      primaryColor: settings.theme?.primaryColor ?? "",
                      secondaryColor: settings.theme?.secondaryColor ?? "",
                      accentColor: settings.theme?.accentColor ?? "",
                      backgroundColor: settings.theme?.backgroundColor ?? "",
                      surfaceColor: settings.theme?.surfaceColor ?? "",
                    },
              }
            : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || _t("admin.identity.saveFailed"), "error");
        return;
      }

      setSettings(data.settings);
      setWorkingHoursTouched(false);
      setShowOpenStatusTouched(false);
      setBookingEnabledTouched(false);
      setThemeTouched(false);
      setThemeReset(false);

      // Keep AdminContext.clients immediately in sync with the persisted /api/settings values
      // so Business Profile (/admin/client/[slug]) always shows the same identity & CR number.
      patchClientLocal(tenant, {
        name: data.settings.brand.name,
        tagline: data.settings.brand.tagline,
        logo: data.settings.brand.logo,
        heroImage: data.settings.heroImage,
        commercialRegistryName: data.settings.commercialRegistryName,
        commercialRegistryNumber: data.settings.commercialRegistryNumber,
      });

      // 2. Persist subtitle & offers/coupons via PUT /api/clients/[slug] only when modified,
      //    avoiding a redundant second full-row write on unrelated identity saves.
      if (clientHydratedFor === tenant && clientFieldsTouched) {
        const clientPayload = {
          name: data.settings.brand.name,
          tagline: data.settings.brand.tagline,
          heroImage: data.settings.heroImage,
          commercialRegistryName: data.settings.commercialRegistryName,
          commercialRegistryNumber: data.settings.commercialRegistryNumber,
          subtitle,
          couponCode,
          discountText,
          promoTitle,
          discountEnabled,
        };
        const clientRes = await updateClient(tenant, clientPayload);
        if (!clientRes.success) {
          showToast(clientRes.message || _t("admin.identity.saveFailed"), "error");
          return;
        }
        setClientFieldsTouched(false);
      }

      showToast(_t("admin.identity.saved"), "success");
    } catch {
      showToast(_t("ui.s0948"), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 text-start">
      {/* Page Header */}
      <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl space-y-4">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => void load(true)}
              disabled={loading || saving}
              className="flex items-center gap-1.5 px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs rounded-xl transition-all disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>{_t("ui.s0896")}</span>
            </button>
            <button
              type="button"
              onClick={saveAll}
              disabled={saving || loading || !settings}
              className="flex items-center gap-1.5 px-5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs rounded-xl transition-all disabled:opacity-50 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? _t("ui.s1197") : _t("ui.s1275")}</span>
            </button>
            <Link
              href={`/admin/settings${query}` as Route}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-slate-950/70 hover:bg-slate-800 border border-slate-800 text-slate-300 font-bold text-xs rounded-xl transition-all"
            >
              <Building2 className="w-3.5 h-3.5 text-emerald-400" />
              <span>{_t("admin.identity.contactShortcut")}</span>
            </Link>
          </div>
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs font-bold">
            <Sparkles className="w-3.5 h-3.5" />
            <span>{_t("admin.identity.badge")}</span>
          </div>
        </div>

        <div className="space-y-1">
          <h1 className="text-2xl font-extrabold text-white">{_t("admin.identity.title")}</h1>
          <p className="text-xs text-slate-400 leading-relaxed">{_t("admin.identity.subtitle")}</p>
          {settings?.updatedAt && (
            <p className="text-xs text-slate-500 pt-1">
              {_t("ui.s0089")}{" "}
              {new Date(settings.updatedAt).toLocaleString(locale === "en" ? "en-SA" : "ar-SA")}
            </p>
          )}
        </div>
      </div>

      {!tenant && !authLoading ? (
        clientsLoading ? (
          <div className="space-y-4">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="h-40 rounded-3xl bg-slate-900/60 border border-slate-800 animate-pulse"
              />
            ))}
          </div>
        ) : clientsError && clients.length === 0 ? (
          <div
            role="alert"
            className="p-6 rounded-3xl bg-rose-950/30 border border-rose-800/50 text-rose-200 text-sm font-bold text-center space-y-3"
          >
            <p>{_t("admin.clients.loadError")}</p>
            <button
              type="button"
              onClick={() => void refreshClients()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-100 text-xs font-bold cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{_t("admin.clients.retryBtn")}</span>
            </button>
          </div>
        ) : clients.length === 0 ? (
          <div className="p-6 rounded-3xl bg-amber-950/25 border border-amber-500/35 text-amber-100 text-sm font-bold text-center space-y-3">
            <p>
              {isOperator ? _t("admin.clients.emptyOperatorHint") : _t("admin.clients.emptyList")}
            </p>
            <div className="flex items-center justify-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => void refreshClients()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-bold cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{_t("admin.clients.retryBtn")}</span>
              </button>
              {isOperator ? (
                <Link
                  href={"/admin/requests" as Route}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold"
                >
                  {_t("admin.clients.openRequestsBtn")}
                </Link>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="p-6 rounded-3xl bg-slate-900/60 border border-slate-800 text-slate-300 text-sm font-bold text-center">
            {_t("admin.identity.selectTenantHint")}
          </div>
        )
      ) : !tenant || showInitialSkeleton ? (
        <div className="space-y-4">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-40 rounded-3xl bg-slate-900/60 border border-slate-800 animate-pulse"
            />
          ))}
        </div>
      ) : error || !settings ? (
        <div className="p-6 rounded-3xl bg-rose-950/30 border border-rose-800/50 text-rose-300 text-sm font-bold text-center">
          {error || _t("ui.s1708")}
        </div>
      ) : (
        <>
          {/* 1. الشعار والهوية الأساسية */}
          <Section title={_t("admin.identity.section.brand")} icon={Building2}>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5 md:col-span-2">
                <BrandLogoUploader
                  value={settings.brand.logo}
                  onPersist={persistLogo}
                  disabled={saving}
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-300">
                  {_t("ui.s0411")}
                </label>
                <input
                  value={settings.brand.name}
                  onChange={(e) =>
                    patch({ brand: { ...settings.brand, name: e.target.value } })
                  }
                  className={inputClass}
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-300">
                  {_t("ui.s0805")}
                </label>
                <input
                  value={settings.brand.tagline}
                  onChange={(e) =>
                    patch({ brand: { ...settings.brand, tagline: e.target.value } })
                  }
                  className={inputClass}
                />
              </div>

              <div className="space-y-1.5 md:col-span-2">
                <label className="block text-xs font-bold text-slate-300">
                  {_t("ui.s0806")}
                </label>
                <textarea
                  rows={2}
                  value={subtitle}
                  onChange={(e) => {
                    setSubtitle(e.target.value);
                    setClientFieldsTouched(true);
                  }}
                  className={inputClass}
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-300">
                  {_t("ui.s0398")}
                </label>
                <input
                  value={settings.commercialRegistryName}
                  onChange={(e) =>
                    patch({ commercialRegistryName: e.target.value })
                  }
                  placeholder={_t("ui.s0487")}
                  className={inputClass}
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-300">
                  {_t("ui.s1409")}
                </label>
                <input
                  value={settings.commercialRegistryNumber}
                  onChange={(e) =>
                    patch({ commercialRegistryNumber: e.target.value })
                  }
                  placeholder={_t("admin.identity.crNumberPlaceholder")}
                  dir="ltr"
                  className={`${inputClass} text-end font-mono`}
                />
              </div>

              <p className="text-[11px] text-slate-500 md:col-span-2 flex items-center gap-1.5 justify-end">
                <span>{_t("ui.s2088")}</span>
                <FileBadge className="w-3.5 h-3.5" />
              </p>

              <div className="space-y-1.5 md:col-span-2">
                <label className="block text-xs font-bold text-slate-300">
                  {_t("ui.s1524")}
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    value={settings.heroImage}
                    onChange={(e) => patch({ heroImage: e.target.value })}
                    placeholder="https://..."
                    dir="ltr"
                    className={`${inputClass} text-end flex-1 min-w-[220px]`}
                  />
                  <MediaUploadButton
                    tenantSlug={tenant}
                    accept="image"
                    slot="hero"
                    disabled={saving}
                    onUploaded={(url) => patch({ heroImage: url })}
                  />
                </div>
                {settings.heroImage && (
                  <div className="pt-1">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={
                        settings.heroImage.startsWith("assets/")
                          ? `/${settings.heroImage}`
                          : settings.heroImage
                      }
                      alt={settings.brand.name || tenant}
                      className="h-24 w-40 object-cover rounded-xl border border-slate-800 bg-slate-950"
                    />
                  </div>
                )}
              </div>
            </div>
          </Section>

          {/* 2. ألوان وثيم الموقع */}
          <StorefrontThemeSettingsCard
            value={settings.theme || { mode: "light" }}
            disabled={saving}
            onChange={(nextTheme) => {
              setThemeTouched(true);
              setThemeReset(false);
              patch({ theme: nextTheme });
            }}
            onReset={() => {
              setThemeTouched(true);
              setThemeReset(true);
              patch({ theme: { mode: "light" } });
            }}
          />

          {/* 3. ساعات العمل */}
          <WorkingHoursEditor
            value={settings.bookingWorkingHours}
            bookingEnabled={settings.bookingEnabled}
            showOpenStatus={settings.bookingShowOpenStatus}
            effectiveShowOpenStatus={settings.effectiveShowOpenStatus}
            isLodging={settings.isLodging}
            disabled={saving}
            onChange={(nextWorkingHours) => {
              setWorkingHoursTouched(true);
              patch({ bookingWorkingHours: nextWorkingHours });
            }}
            onBookingEnabledChange={(nextBookingEnabled) => {
              setBookingEnabledTouched(true);
              patch({ bookingEnabled: nextBookingEnabled });
            }}
            onShowOpenStatusChange={(nextShowOpenStatus) => {
              setShowOpenStatusTouched(true);
              patch({
                bookingShowOpenStatus: nextShowOpenStatus,
                effectiveShowOpenStatus:
                  typeof nextShowOpenStatus === "boolean"
                    ? nextShowOpenStatus
                    : !settings.isLodging,
              });
            }}
          />

          {/* 4. لغة الواجهة والترجمات الاختيارية */}
          <StorefrontLanguageSettingsCard
            key={tenant}
            tenantSlug={tenant}
            primaryBrandName={settings.brand.name}
            primaryTagline={settings.brand.tagline}
            primaryLocation={
              settings.locationConfig.primaryLocation.address ||
              settings.serviceArea.city
            }
            primaryDistrict={
              settings.locationConfig.primaryLocation.district || ""
            }
            primaryCity={
              settings.locationConfig.primaryLocation.city ||
              settings.serviceArea.city ||
              ""
            }
            primaryCoverageNote={
              settings.locationConfig.coverageNote ||
              settings.serviceArea.coverageNote ||
              ""
            }
            primaryHoursNote={primaryHoursNote}
            galleryItems={galleryItems}
            primaryAbout={primaryAbout}
            services={enabledServices}
            initialI18n={settings.i18n}
            initialTranslations={settings.translations}
            onSaved={({ i18n, translations }) =>
              setSettings((prev) =>
                prev ? { ...prev, i18n, translations } : prev
              )
            }
          />

          {/* 5. العروض وكوبونات الخصم */}
          <section className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-lg space-y-4">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2">
                <Tag className="w-5 h-5 text-emerald-400" />
                <h2 className="text-sm font-bold text-slate-200">
                  {_t("admin.identity.section.offers")}
                </h2>
              </div>
              <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-slate-300">
                <input
                  type="checkbox"
                  checked={discountEnabled}
                  disabled={saving}
                  onChange={(e) => {
                    setDiscountEnabled(e.target.checked);
                    setClientFieldsTouched(true);
                  }}
                  className="w-4 h-4 rounded border-slate-700 text-amber-500 focus:ring-amber-500 bg-slate-950"
                />
                <span>{_t("ui.s0998")}</span>
              </label>
            </div>

            <p className="text-xs text-slate-400">{_t("admin.identity.offersHint")}</p>

            {discountEnabled && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 rounded-2xl bg-slate-950/70 border border-slate-800">
                <div className="space-y-1.5 md:col-span-2">
                  <label className="block text-xs font-bold text-slate-300">
                    {_t("ui.s1599")}
                  </label>
                  <input
                    type="text"
                    value={promoTitle}
                    disabled={saving}
                    onChange={(e) => {
                      setPromoTitle(e.target.value);
                      setClientFieldsTouched(true);
                    }}
                    placeholder={
                      currentTheme === "none"
                        ? VISITOR_PROMO_HINT.title
                        : currentOcc.slogan
                    }
                    className={inputClass}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-300">
                    {_t("ui.s1699")}
                  </label>
                  <input
                    type="text"
                    value={couponCode}
                    disabled={saving}
                    onChange={(e) => {
                      setCouponCode(e.target.value.toUpperCase());
                      setClientFieldsTouched(true);
                    }}
                    placeholder={_t("ui.s1815")}
                    dir="ltr"
                    className={`${inputClass} text-amber-300 font-mono`}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-300">
                    {_t("ui.s1995")}
                  </label>
                  <input
                    type="text"
                    value={discountText}
                    disabled={saving}
                    onChange={(e) => {
                      setDiscountText(e.target.value);
                      setClientFieldsTouched(true);
                    }}
                    placeholder={VISITOR_PROMO_HINT.text}
                    className={inputClass}
                  />
                </div>
              </div>
            )}

            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={saveAll}
                disabled={saving || loading || !settings}
                className="flex items-center gap-2 px-6 py-3 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-extrabold text-xs rounded-xl shadow-lg transition-all disabled:opacity-50 cursor-pointer"
              >
                <Save className="w-4 h-4" />
                <span>{saving ? _t("ui.s1197") : _t("ui.s1275")}</span>
              </button>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
