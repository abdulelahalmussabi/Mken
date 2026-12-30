"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { Route } from "next";
import Link from "next/link";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import { writeStoredAdminClient } from "@/lib/mken/admin-client";
import {
  buildSocialUrl,
  EMAIL_TYPES,
  SOCIAL_PLATFORMS,
  type TenantSettings,
} from "@/lib/mken/settings";
import { BrandLogoUploader } from "@/components/BrandLogoUploader";
import { MediaUploadButton } from "@/components/admin/MediaUploadButton";
import {
  Building2,
  Save,
  RefreshCw,
  Share2,
  Mail,
  MapPin,
  ExternalLink,
  Phone,
  Globe,
  FileBadge,
  Plus,
  Trash2,
  Truck,
  Check,
} from "lucide-react";
import GoogleContactsSettings from "@/components/GoogleContactsSettings";
import {
  StorefrontLanguageSettingsCard,
  type TranslationAboutSummary,
  type TranslationGallerySummary,
  type TranslationServiceSummary,
} from "@/components/admin/StorefrontLanguageSettingsCard";
import { WorkingHoursEditor } from "@/components/admin/WorkingHoursEditor";
import { StorefrontThemeSettingsCard } from "@/components/admin/StorefrontThemeSettingsCard";
import { useLanguage } from "@/context/LanguageContext";
import { resolveEmailTypeLabel } from "@/lib/i18n";

const SAUDI_MAJOR_CITIES = [
  "الرياض",
  "جدة",
  "مكة المكرمة",
  "المدينة المنورة",
  "الدمام",
  "الخبر",
  "الظهران",
  "الطائف",
  "ينبع",
  "القصيم",
  "تبوك",
  "أبها",
  "حائل",
  "نجران",
  "الجبيل",
  "خميس مشيط",
  "حفر الباطن",
  "الأحساء",
];

const inputClass =
  "w-full px-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 text-start focus:outline-none focus:border-amber-500 transition-colors";

type DomainRow = {
  id: string;
  hostname: string;
  status: string;
  ssl_ready: boolean;
  dns_records?: Array<{ type: string; name: string; value: string; hint: string }>;
  expires_at?: string | null;
};

const DOMAIN_STATUS: Record<string, string> = {
  pending_dns: "بانتظار DNS",
  verified: "تم التحقق",
  active: "نشط",
  suspended: "موقوف",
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
      <span
        className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${
          on ? "start-0.5" : "start-5"
        }`}
      />
    </button>
  );
}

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
        {title}
        <Icon className="w-4 h-4 text-amber-400" />
      </h2>
      {children}
    </section>
  );
}

export default function AdminSettingsPage() {
  const { locale, t: _t } = useLanguage();
  const { session, isSuperAdmin, isOperator, clients } = useAdmin();
  const { showToast } = useApp();
  const searchParams = useSearchParams();
  const router = useRouter();
  const urlClient = (searchParams.get("client") || "").trim().toLowerCase();

  const canPickAnyClient = isSuperAdmin || isOperator;
  const tenant = canPickAnyClient ? urlClient : session?.clientSlug || "";
  const query = canPickAnyClient && tenant ? `?client=${encodeURIComponent(tenant)}` : "";
  const [settings, setSettings] = useState<TenantSettings | null>(null);
  const [enabledServices, setEnabledServices] = useState<TranslationServiceSummary[]>([]);
  const [galleryItems, setGalleryItems] = useState<TranslationGallerySummary[]>([]);
  const [primaryAbout, setPrimaryAbout] = useState<TranslationAboutSummary | undefined>(undefined);
  const [primaryHoursNote, setPrimaryHoursNote] = useState("");
  const [workingHoursTouched, setWorkingHoursTouched] = useState(false);
  const [showOpenStatusTouched, setShowOpenStatusTouched] = useState(false);
  const [showLocationTouched, setShowLocationTouched] = useState(false);
  const [bookingEnabledTouched, setBookingEnabledTouched] = useState(false);
  const [locationConfigTouched, setLocationConfigTouched] = useState(false);
  const [serviceAreaTouched, setServiceAreaTouched] = useState(false);
  const [themeTouched, setThemeTouched] = useState(false);
  const [themeReset, setThemeReset] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [domains, setDomains] = useState<DomainRow[]>([]);
  const [domainEntitled, setDomainEntitled] = useState(false);
  const [domainMessage, setDomainMessage] = useState("");
  const [domainInput, setDomainInput] = useState("");
  const [domainBusy, setDomainBusy] = useState(false);

  useEffect(() => {
    if (canPickAnyClient && tenant) writeStoredAdminClient(tenant);
  }, [canPickAnyClient, tenant]);

  const load = useCallback(async () => {
    if (!tenant) {
      setSettings(null);
      setEnabledServices([]);
      setGalleryItems([]);
      setPrimaryAbout(undefined);
      setPrimaryHoursNote("");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");

    try {
      const [res, servicesRes, pagesRes] = await Promise.all([
        fetch(`/api/settings${query}`),
        fetch(`/api/services${query}`).catch(() => null),
        fetch(`/api/pages${query}`).catch(() => null),
      ]);
      const data = await res.json();

      if (!res.ok || !data.success) {
        setSettings(null);
        setError(data.message || "تعذّر تحميل الإعدادات");
      } else {
        setSettings(data.settings);
        setWorkingHoursTouched(false);
        setShowOpenStatusTouched(false);
        setShowLocationTouched(false);
        setBookingEnabledTouched(false);
        setLocationConfigTouched(false);
        setServiceAreaTouched(false);
        setThemeTouched(false);
        setThemeReset(false);
      }

      if (servicesRes && servicesRes.ok) {
        try {
          const svcData = await servicesRes.json();
          const rawList = Array.isArray(svcData?.services) ? svcData.services : [];
          setEnabledServices(
            rawList
              .filter((s: { enabled?: boolean; available?: boolean }) => s?.enabled && s?.available !== false)
              .map(
                (s: {
                  id: string;
                  title: string;
                  shortTitle?: string;
                  category?: string;
                  description?: string;
                  features?: string[];
                  overrides?: {
                    title?: string;
                    shortTitle?: string;
                    category?: string;
                    description?: string;
                    features?: string[];
                  };
                }) => ({
                  id: s.id,
                  name: s.overrides?.title || s.title,
                  shortTitle: s.overrides?.shortTitle || s.shortTitle || "",
                  category: s.overrides?.category || s.category || "",
                  description: s.overrides?.description || s.description || "",
                  features:
                    s.overrides?.features && s.overrides.features.length > 0
                      ? s.overrides.features
                      : s.features || [],
                })
              )
          );
        } catch {
          setEnabledServices([]);
        }
      } else {
        setEnabledServices([]);
      }

      if (pagesRes && pagesRes.ok) {
        try {
          const pagesData = await pagesRes.json();
          const p = pagesData?.pages;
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
          setPrimaryHoursNote(typeof p?.contact?.hoursNote === "string" ? p.contact.hoursNote : "");
        } catch {
          setGalleryItems([]);
          setPrimaryAbout(undefined);
          setPrimaryHoursNote("");
        }
      } else {
        setGalleryItems([]);
        setPrimaryAbout(undefined);
        setPrimaryHoursNote("");
      }

      if (!isOperator) {
        const domainRes = await fetch(`/api/admin/domains${query}`);
        const domainData = await domainRes.json();
        if (domainRes.ok && domainData.success) {
          setDomains(domainData.domains || []);
          setDomainEntitled(Boolean(domainData.entitled));
          setDomainMessage(domainData.entitledMessage || "");
        } else {
          setDomains([]);
          setDomainEntitled(false);
          setDomainMessage(domainData.message || "");
        }
      } else {
        setDomains([]);
        setDomainEntitled(false);
        setDomainMessage("");
      }
    } catch {
      setError(_t("ui.s0948"));
    } finally {
      setLoading(false);
    }
  }, [tenant, query, isOperator]);

  useEffect(() => {
    load();
  }, [load]);

  const persistSettings = async (next: TenantSettings, toast = true) => {
    setSaving(true);
    try {
      const res = await fetch(`/api/settings${query}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brand: next.brand,
          phone: next.phone,
          heroImage: next.heroImage,
          commercialRegistryName: next.commercialRegistryName,
          commercialRegistryNumber: next.commercialRegistryNumber,
          social: next.social,
          emails: next.emails,
          ...(serviceAreaTouched ? { serviceArea: next.serviceArea } : {}),
          ...(locationConfigTouched ? { locationConfig: next.locationConfig } : {}),
          ...(showLocationTouched
            ? { showLocation: next.showLocation ?? null }
            : {}),
          ...(bookingEnabledTouched
            ? { bookingEnabled: next.bookingEnabled }
            : {}),
          ...(workingHoursTouched || next.bookingWorkingHours !== undefined
            ? { bookingWorkingHours: next.bookingWorkingHours ?? null }
            : {}),
          ...(showOpenStatusTouched
            ? { bookingShowOpenStatus: next.bookingShowOpenStatus ?? null }
            : {}),
          ...(themeTouched
            ? {
                theme: themeReset
                  ? null
                  : {
                      mode: next.theme?.mode === "dark" ? "dark" : "light",
                      primaryColor: next.theme?.primaryColor ?? "",
                      secondaryColor: next.theme?.secondaryColor ?? "",
                      accentColor: next.theme?.accentColor ?? "",
                      backgroundColor: next.theme?.backgroundColor ?? "",
                      surfaceColor: next.theme?.surfaceColor ?? "",
                    },
              }
            : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر الحفظ", "error");
        return;
      }
      setSettings(data.settings);
      setWorkingHoursTouched(false);
      setShowOpenStatusTouched(false);
      setShowLocationTouched(false);
      setBookingEnabledTouched(false);
      setLocationConfigTouched(false);
      setServiceAreaTouched(false);
      setThemeTouched(false);
      setThemeReset(false);
      if (toast) showToast(_t("ui.s1061"), "success");
    } catch {
      showToast(_t("ui.s0948"), "error");
    } finally {
      setSaving(false);
    }
  };

  const save = async () => {
    if (!settings) return;
    await persistSettings(settings);
  };

  const socialSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const patchSocial = (
    id: string,
    partial: Partial<TenantSettings["social"][string]>,
    debounce: boolean
  ) => {
    if (!settings) return;
    const current = settings.social[id] || { enabled: false, value: "" };
    const entry = {
      ...current,
      ...partial,
      ...(typeof partial.value === "string" && partial.value.trim() ? { enabled: true } : {}),
    };
    const next = { ...settings, social: { ...settings.social, [id]: entry } };
    setSettings(next);
    if (!entry.enabled || entry.value.trim()) {
      if (socialSaveTimer.current) clearTimeout(socialSaveTimer.current);
      const run = () => void persistSettings(next, false);
      if (debounce) socialSaveTimer.current = setTimeout(run, 700);
      else run();
    }
  };

  const persistLogo = async (logo: string) => {
    if (!settings) return { success: false, message: "لا توجد إعدادات" };
    const res = await fetch(`/api/settings${query}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ brand: { ...settings.brand, logo } }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      return { success: false, message: data.message || "تعذّر حفظ الشعار" };
    }
    setSettings(data.settings);
    showToast(logo ? "تم حفظ الشعار" : "تم إزالة الشعار", "success");
    return { success: true };
  };

  const addCustomDomain = async () => {
    if (!domainInput.trim()) {
      showToast(_t("ui.s0113"), "error");
      return;
    }
    setDomainBusy(true);
    try {
      const res = await fetch(`/api/admin/domains${query}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hostname: domainInput }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر إضافة النطاق", "error");
        return;
      }
      setDomainInput("");
      showToast(
        data.paired
          ? "أُضيف النطاق مع www تلقائياً — أكمل سجلات DNS ثم اضغط تحقق"
          : "أُضيف النطاق — أكمل سجلات DNS ثم اضغط تحقق",
        "success"
      );
      await load();
    } catch {
      showToast(_t("ui.s0948"), "error");
    } finally {
      setDomainBusy(false);
    }
  };

  const verifyCustomDomain = async (id: string) => {
    setDomainBusy(true);
    try {
      const res = await fetch(`/api/admin/domains${query}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify", id }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || "ما زال DNS غير مكتمل", "error");
        return;
      }
      const status = data.domain?.status;
      showToast(
        status === "active" ? "النطاق نشط" : "سُجّل التحقق — انتظر انتشار DNS ثم أعد المحاولة",
        "success"
      );
      await load();
    } catch {
      showToast(_t("ui.s0948"), "error");
    } finally {
      setDomainBusy(false);
    }
  };

  const removeCustomDomain = async (id: string, hostname: string) => {
    if (!window.confirm(`إزالة ${hostname} من المنشأة؟`)) return;
    setDomainBusy(true);
    try {
      const res = await fetch(`/api/admin/domains?${new URLSearchParams({
        ...(tenant && isSuperAdmin ? { client: tenant } : {}),
        id,
      }).toString()}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر الحذف", "error");
        return;
      }
      showToast(_t("ui.s0174"), "success");
      await load();
    } catch {
      showToast(_t("ui.s0948"), "error");
    } finally {
      setDomainBusy(false);
    }
  };

  const patch = (updates: Partial<TenantSettings>) => {
    if ("locationConfig" in updates) setLocationConfigTouched(true);
    if ("serviceArea" in updates) setServiceAreaTouched(true);
    setSettings((prev) => (prev ? { ...prev, ...updates } : prev));
  };

  return (
    <>
      <div className="space-y-6 text-start">
        <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl space-y-4">
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={load}
                disabled={loading || saving}
                className="flex items-center gap-1.5 px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs rounded-xl transition-all disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
                {_t("ui.s0896")}
              </button>
              <button
                type="button"
                onClick={save}
                disabled={saving || loading || !settings}
                className="flex items-center gap-1.5 px-5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs rounded-xl transition-all disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? _t("ui.s1197") : _t("ui.s1275")}
              </button>
            </div>
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs font-bold">
              <Building2 className="w-3.5 h-3.5" />
              <span>{_t("ui.s0277")}</span>
            </div>
          </div>

          <div>
            <h1 className="text-2xl font-extrabold text-white">{_t("ui.s0799")}</h1>
            {settings?.updatedAt && (
              <p className="text-xs text-slate-500 mt-1">
                {_t("ui.s0089")} {new Date(settings.updatedAt).toLocaleString("ar-SA")}
              </p>
            )}
          </div>

          {canPickAnyClient && (
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-300">{_t("ui.s0769")}</label>
              <select
                value={tenant}
                onChange={(e) => {
                  const slug = e.target.value;
                  writeStoredAdminClient(slug);
                  const params = new URLSearchParams(searchParams.toString());
                  if (slug) params.set("client", slug);
                  else params.delete("client");
                  const qs = params.toString();
                  router.replace((qs ? `/admin/settings?${qs}` : "/admin/settings") as Route);
                }}
                className="px-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 focus:outline-none focus:border-amber-500"
              >
                <option value="">{_t("ui.s0353")}</option>
                {clients.map((c) => (
                  <option key={c.slug} value={c.slug}>
                    {c.name} ({c.slug})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {!isOperator && <GoogleContactsSettings tenant={tenant} query={query} />}

        {loading ? (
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
            <Section title={_t("ui.s2047")} icon={Building2}>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-300">{_t("ui.s0411")}</label>
                  <input
                    value={settings.brand.name}
                    onChange={(e) => patch({ brand: { ...settings.brand, name: e.target.value } })}
                    className={inputClass}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-300">
                    {_t("ui.s0563")}
                  </label>
                  <div className="relative">
                    <input
                      value={settings.phone}
                      onChange={(e) => patch({ phone: e.target.value })}
                      placeholder="966543530333"
                      dir="ltr"
                      className={`${inputClass} text-end pe-10`}
                    />
                    <Phone className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  </div>
                </div>
                <div className="space-y-1.5 md:col-span-2">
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
                  <BrandLogoUploader
                    value={settings.brand.logo}
                    onPersist={persistLogo}
                    disabled={saving}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-300">{_t("ui.s0398")}</label>
                  <input
                    value={settings.commercialRegistryName}
                    onChange={(e) => patch({ commercialRegistryName: e.target.value })}
                    placeholder={_t("ui.s0487")}
                    className={inputClass}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-300">{_t("ui.s1409")}</label>
                  <input
                    value={settings.commercialRegistryNumber}
                    onChange={(e) => patch({ commercialRegistryNumber: e.target.value })}
                    placeholder="7043321418"
                    dir="ltr"
                    className={`${inputClass} text-end`}
                  />
                </div>
                <p className="text-[11px] text-slate-500 md:col-span-2 flex items-center gap-1.5 justify-end">
                  {_t("ui.s2088")}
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
                      placeholder="https://... أو assets/hero.png"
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
                        src={settings.heroImage.startsWith("assets/") ? `/${settings.heroImage}` : settings.heroImage}
                        alt="Hero preview"
                        className="h-24 w-40 object-cover rounded-xl border border-slate-800 bg-slate-950"
                      />
                    </div>
                  )}
                </div>
              </div>
            </Section>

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

            {!isOperator && (
              <Section title={_t("ui.s0601")} icon={Globe}>
                <p className="text-xs text-slate-400">
                  {_t("ui.s0383")} {tenant}{_t("ui.s0014")}
                </p>
                {!domainEntitled ? (
                  <p className="text-xs text-amber-400 font-bold">
                    {domainMessage || _t("ui.s1642")}
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <input
                      value={domainInput}
                      onChange={(e) => setDomainInput(e.target.value)}
                      placeholder="www.example.com"
                      dir="ltr"
                      className={`${inputClass} text-end flex-1 min-w-[200px]`}
                      disabled={domainBusy}
                    />
                    <button
                      type="button"
                      onClick={addCustomDomain}
                      disabled={domainBusy}
                      className="px-4 py-2 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-500 text-white disabled:opacity-50"
                    >
                      {domainBusy ? _t("ui.s1202") : _t("ui.s0241")}
                    </button>
                  </div>
                )}
                {domains.length > 0 && (
                  <div className="space-y-3">
                    {domains.map((row) => (
                      <div
                        key={row.id}
                        className="p-3 rounded-2xl border border-slate-800 bg-slate-950/50 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="text-sm font-bold text-slate-100" dir="ltr">
                            {row.hostname}
                          </span>
                          <span className="text-[11px] text-slate-400">
                            {DOMAIN_STATUS[row.status] || row.status}
                            {row.ssl_ready ? _t("ui.s0063") : ""}
                          </span>
                        </div>
                        {(row.dns_records || []).map((rec) => (
                          <p key={`${rec.type}-${rec.name}`} className="text-[11px] text-slate-500" dir="ltr">
                            {rec.type} {rec.name} → {rec.value}
                          </p>
                        ))}
                        <div className="flex gap-2">
                          {row.status !== "suspended" && (
                            <button
                              type="button"
                              onClick={() => verifyCustomDomain(row.id)}
                              disabled={domainBusy}
                              className="px-3 py-1.5 rounded-lg text-[11px] font-bold border border-slate-700 text-slate-200 hover:bg-slate-900 disabled:opacity-50"
                            >
                              {_t("ui.s0906")}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => removeCustomDomain(row.id, row.hostname)}
                            disabled={domainBusy}
                            className="px-3 py-1.5 rounded-lg text-[11px] font-bold border border-rose-900/50 text-rose-300 hover:bg-rose-950/40 disabled:opacity-50"
                          >
                            {_t("ui.s0227")}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Section>
            )}

            {!isOperator && (
              <Section title={_t("ui.s0543")} icon={MapPin}>
                <p className="text-xs text-slate-400 leading-relaxed">
                  {_t("ui.s1626")}
                </p>
                <Link
                  href={`/admin/ads/local-seo${query}` as Route}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-500 text-white"
                >
                  {_t("ui.s1618")}
                  <ExternalLink className="w-3.5 h-3.5" />
                </Link>
              </Section>
            )}

            <Section title={_t("ui.s1262")} icon={Share2}>
              <p className="text-[11px] text-slate-500 mb-2">
                {_t("ui.s0445")}
              </p>
              <div className="space-y-2">
                {SOCIAL_PLATFORMS.map((platform) => {
                  const entry = settings.social[platform.id];
                  const url = entry.value.trim() ? buildSocialUrl(platform.id, entry.value) : "";

                  return (
                    <div
                      key={platform.id}
                      className={`p-3 rounded-2xl border flex items-center gap-3 flex-wrap ${
                        entry.enabled
                          ? "bg-slate-950/60 border-slate-700"
                          : "bg-slate-950/30 border-slate-800"
                      }`}
                    >
                      <Toggle
                        on={entry.enabled}
                        disabled={saving}
                        onChange={() =>
                          patchSocial(platform.id, { enabled: !entry.enabled }, false)
                        }
                      />
                      <div className="w-28 shrink-0 text-xs font-bold text-slate-200 flex items-center gap-1.5">
                        <span>{platform.icon}</span>
                        {platform.name}
                      </div>
                      <input
                        value={entry.value}
                        onChange={(e) => patchSocial(platform.id, { value: e.target.value }, true)}
                        placeholder={platform.placeholder}
                        inputMode={platform.inputMode === "tel" ? "tel" : "text"}
                        dir="ltr"
                        className="flex-1 min-w-[180px] px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-100 text-end focus:outline-none focus:border-amber-500"
                      />
                      {url && (
                        <a
                          href={url}
                          target="_blank"
                          rel="noreferrer"
                          title={url}
                          className="p-2 text-slate-500 hover:text-amber-300 transition-colors"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                    </div>
                  );
                })}
              </div>
            </Section>

            <Section title={_t("ui.s1594")} icon={Mail}>
              <div className="space-y-2">
                {EMAIL_TYPES.map((type) => {
                  const entry = settings.emails[type.id];

                  return (
                    <div
                      key={type.id}
                      className={`p-3 rounded-2xl border flex items-center gap-3 flex-wrap ${
                        entry.enabled
                          ? "bg-slate-950/60 border-slate-700"
                          : "bg-slate-950/30 border-slate-800"
                      }`}
                    >
                      <Toggle
                        on={entry.enabled}
                        disabled={saving}
                        onChange={() =>
                          patch({
                            emails: {
                              ...settings.emails,
                              [type.id]: { ...entry, enabled: !entry.enabled },
                            },
                          })
                        }
                      />
                      <div className="w-28 shrink-0 text-xs font-bold text-slate-200 flex items-center gap-1.5">
                        <span>{type.icon}</span>
                        {resolveEmailTypeLabel(type.id, locale, type.name)}
                      </div>
                      <input
                        value={entry.value}
                        onChange={(e) =>
                          patch({
                            emails: {
                              ...settings.emails,
                              [type.id]: { ...entry, value: e.target.value },
                            },
                          })
                        }
                        placeholder={type.placeholder}
                        dir="ltr"
                        type="email"
                        className="flex-1 min-w-[180px] px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-100 text-end focus:outline-none focus:border-amber-500"
                      />
                      <span className="text-[11px] text-slate-500 hidden lg:block">{type.hint}</span>
                    </div>
                  );
                })}
              </div>
            </Section>

            <Section title={_t("ui.s1952")} icon={MapPin}>
              <p className="text-xs text-slate-400 leading-relaxed mb-3">
                {_t("ui.s1247")}
              </p>

              {/* Storefront location & map visibility toggle (tri-state: auto / on / off) */}
              {(() => {
                const hasExplicitLocation = typeof settings.showLocation === "boolean";
                const resolvedShowLocation = hasExplicitLocation
                  ? Boolean(settings.showLocation)
                  : settings.effectiveShowLocation;
                const locationStateLabel = hasExplicitLocation
                  ? resolvedShowLocation
                    ? _t("admin.settings.showLocationOn")
                    : _t("admin.settings.showLocationOff")
                  : resolvedShowLocation
                    ? _t("admin.settings.showLocationAutoShown")
                    : _t("admin.settings.showLocationAutoHidden");
                return (
                  <div className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-2 mb-4">
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <div className="flex items-center gap-3 min-w-0">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={resolvedShowLocation}
                          aria-label={_t("admin.settings.showLocationLabel")}
                          disabled={saving}
                          onClick={() => {
                            const nextVal = !resolvedShowLocation;
                            setShowLocationTouched(true);
                            patch({
                              showLocation: nextVal,
                              effectiveShowLocation: nextVal,
                            });
                          }}
                          className={`relative w-11 h-6 rounded-full transition-colors disabled:opacity-50 shrink-0 cursor-pointer ${
                            resolvedShowLocation ? "bg-emerald-500/80" : "bg-slate-700"
                          }`}
                        >
                          <span
                            className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${
                              resolvedShowLocation ? "start-0.5" : "start-5"
                            }`}
                          />
                        </button>
                        <span className="text-xs sm:text-sm font-bold text-slate-100">
                          {_t("admin.settings.showLocationLabel")}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                            resolvedShowLocation
                              ? "bg-emerald-500/15 text-emerald-300"
                              : "bg-slate-800 text-slate-300"
                          }`}
                        >
                          {locationStateLabel}
                        </span>
                        {hasExplicitLocation && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => {
                              setShowLocationTouched(true);
                              patch({
                                showLocation: null,
                                effectiveShowLocation: settings.autoShowLocation,
                              });
                            }}
                            className="text-[11px] font-bold text-amber-300 hover:text-amber-200 underline disabled:opacity-50 cursor-pointer"
                          >
                            {_t("admin.settings.showLocationResetDefault")}
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      {_t("admin.settings.showLocationHint")}
                    </p>
                  </div>
                );
              })()}

              {/* Mode Selection Tabs */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
                <button
                  type="button"
                  onClick={() =>
                    patch({
                      locationConfig: {
                        ...settings.locationConfig,
                        mode: "single",
                      },
                    })
                  }
                  className={`p-3.5 rounded-2xl border text-start transition-all cursor-pointer space-y-1 ${
                    settings.locationConfig.mode === "single"
                      ? "bg-amber-500/10 border-amber-500 text-amber-300 shadow-sm"
                      : "bg-slate-950/40 border-slate-800 text-slate-400 hover:border-slate-700"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-slate-100">{_t("ui.s1633")}</span>
                    <Building2 className="w-4 h-4" />
                  </div>
                  <p className="text-[11px] text-slate-500">{_t("ui.s1965")}</p>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    patch({
                      locationConfig: {
                        ...settings.locationConfig,
                        mode: "multiple",
                        branches:
                          settings.locationConfig.branches.length > 0
                            ? settings.locationConfig.branches
                            : [
                                {
                                  id: "branch-1",
                                  name: _t("ui.s0695"),
                                  city: settings.locationConfig.primaryLocation.city || _t("ui.s0619"),
                                  district: settings.locationConfig.primaryLocation.district || "",
                                  address: settings.locationConfig.primaryLocation.address || "",
                                  phone: settings.phone,
                                  whatsapp: settings.social.whatsapp?.value || "",
                                  googleMapsUrl: settings.locationConfig.primaryLocation.googleMapsUrl || "",
                                  workingHours: _t("ui.s0024"),
                                  isOpen: true,
                                  isMain: true,
                                },
                              ],
                      },
                    })
                  }
                  className={`p-3.5 rounded-2xl border text-start transition-all cursor-pointer space-y-1 ${
                    settings.locationConfig.mode === "multiple"
                      ? "bg-amber-500/10 border-amber-500 text-amber-300 shadow-sm"
                      : "bg-slate-950/40 border-slate-800 text-slate-400 hover:border-slate-700"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-slate-100">{_t("ui.s1635")}</span>
                    <Building2 className="w-4 h-4" />
                  </div>
                  <p className="text-[11px] text-slate-500">{_t("ui.s1560")}</p>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    patch({
                      locationConfig: {
                        ...settings.locationConfig,
                        mode: "coverage",
                        coverageRegions:
                          settings.locationConfig.coverageRegions.length > 0
                            ? settings.locationConfig.coverageRegions
                            : [settings.locationConfig.primaryLocation.city || _t("ui.s0619"), _t("ui.s1204"), _t("ui.s1918"), _t("ui.s0599")],
                      },
                    })
                  }
                  className={`p-3.5 rounded-2xl border text-start transition-all cursor-pointer space-y-1 ${
                    settings.locationConfig.mode === "coverage"
                      ? "bg-amber-500/10 border-amber-500 text-amber-300 shadow-sm"
                      : "bg-slate-950/40 border-slate-800 text-slate-400 hover:border-slate-700"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-slate-100">{_t("ui.s0980")}</span>
                    <Truck className="w-4 h-4" />
                  </div>
                  <p className="text-[11px] text-slate-500">{_t("ui.s1121")}</p>
                </button>
              </div>

              {/* Mode A Details */}
              {settings.locationConfig.mode === "single" && (
                <div className="p-4 rounded-2xl bg-slate-950/50 border border-slate-800 space-y-4 mb-4">
                  <h4 className="text-xs font-bold text-slate-300">{_t("ui.s0860")}</h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <label className="block text-[11px] font-bold text-slate-400">{_t("ui.s0404")}</label>
                      <input
                        value={settings.locationConfig.primaryLocation.name || ""}
                        onChange={(e) =>
                          patch({
                            locationConfig: {
                              ...settings.locationConfig,
                              primaryLocation: {
                                ...settings.locationConfig.primaryLocation,
                                name: e.target.value,
                              },
                            },
                          })
                        }
                        placeholder={_t("ui.s0695")}
                        className={inputClass}
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-bold text-slate-400">{_t("ui.s0739")}</label>
                      <input
                        value={settings.locationConfig.primaryLocation.city}
                        onChange={(e) =>
                          patch({
                            locationConfig: {
                              ...settings.locationConfig,
                              primaryLocation: {
                                ...settings.locationConfig.primaryLocation,
                                city: e.target.value,
                              },
                            },
                          })
                        }
                        placeholder={_t("ui.s0741")}
                        className={inputClass}
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-bold text-slate-400">{_t("ui.s0580")}</label>
                      <input
                        value={settings.locationConfig.primaryLocation.district || ""}
                        onChange={(e) =>
                          patch({
                            locationConfig: {
                              ...settings.locationConfig,
                              primaryLocation: {
                                ...settings.locationConfig.primaryLocation,
                                district: e.target.value,
                              },
                            },
                          })
                        }
                        placeholder={_t("ui.s1307")}
                        className={inputClass}
                      />
                    </div>
                    <div className="space-y-1 md:col-span-2">
                      <label className="block text-[11px] font-bold text-slate-400">{_t("ui.s0674")}</label>
                      <input
                        value={settings.locationConfig.primaryLocation.address || ""}
                        onChange={(e) =>
                          patch({
                            locationConfig: {
                              ...settings.locationConfig,
                              primaryLocation: {
                                ...settings.locationConfig.primaryLocation,
                                address: e.target.value,
                              },
                            },
                          })
                        }
                        placeholder={_t("ui.s1486")}
                        className={inputClass}
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-bold text-slate-400">{_t("ui.s1446")}</label>
                      <input
                        value={settings.locationConfig.primaryLocation.workingHours || ""}
                        onChange={(e) =>
                          patch({
                            locationConfig: {
                              ...settings.locationConfig,
                              primaryLocation: {
                                ...settings.locationConfig.primaryLocation,
                                workingHours: e.target.value,
                              },
                            },
                          })
                        }
                        placeholder={_t("ui.s2098")}
                        className={inputClass}
                      />
                    </div>
                    <div className="space-y-1 md:col-span-3">
                      <label className="block text-[11px] font-bold text-slate-400">{_t("ui.s1374")}</label>
                      <input
                        value={settings.locationConfig.primaryLocation.googleMapsUrl || ""}
                        onChange={(e) =>
                          patch({
                            locationConfig: {
                              ...settings.locationConfig,
                              primaryLocation: {
                                ...settings.locationConfig.primaryLocation,
                                googleMapsUrl: e.target.value,
                              },
                            },
                          })
                        }
                        dir="ltr"
                        placeholder="https://maps.google.com/?q=..."
                        className={`${inputClass} text-end`}
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Mode B Details */}
              {settings.locationConfig.mode === "multiple" && (
                <div className="space-y-4 mb-4">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-slate-300">
                      {_t("ui.s1655")}{settings.locationConfig.branches.length}):
                    </h4>
                    <button
                      type="button"
                      onClick={() => {
                        const newId = `branch-${Date.now()}`;
                        const newBranch = {
                          id: newId,
                          name: `فرع جديد ${settings.locationConfig.branches.length + 1}`,
                          city: _t("ui.s0619"),
                          district: "",
                          address: "",
                          phone: settings.phone,
                          whatsapp: settings.social.whatsapp?.value || "",
                          googleMapsUrl: "",
                          workingHours: _t("ui.s0024"),
                          isOpen: true,
                          isMain: false,
                        };
                        patch({
                          locationConfig: {
                            ...settings.locationConfig,
                            branches: [...settings.locationConfig.branches, newBranch],
                          },
                        });
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-500/40 text-xs font-bold hover:bg-amber-500/30 transition-colors cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{_t("ui.s0250")}</span>
                    </button>
                  </div>

                  <div className="space-y-3">
                    {settings.locationConfig.branches.map((b, idx) => (
                      <div
                        key={b.id || idx}
                        className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-3"
                      >
                        <div className="flex items-center justify-between pb-2 border-b border-slate-800">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-black text-amber-400">#{idx + 1}</span>
                            <span className="text-xs font-bold text-slate-200">{b.name}</span>
                            {b.isMain && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                                {_t("ui.s0695")}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            {!b.isMain && (
                              <button
                                type="button"
                                onClick={() => {
                                  const updated = settings.locationConfig.branches.map((item, i) => ({
                                    ...item,
                                    isMain: i === idx,
                                  }));
                                  patch({
                                    locationConfig: {
                                      ...settings.locationConfig,
                                      branches: updated,
                                    },
                                  });
                                }}
                                className="text-[11px] text-slate-400 hover:text-amber-300 underline"
                              >
                                {_t("ui.s0977")}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                const updated = settings.locationConfig.branches.filter((_, i) => i !== idx);
                                patch({
                                  locationConfig: {
                                    ...settings.locationConfig,
                                    branches: updated,
                                  },
                                });
                              }}
                              className="p-1 rounded-lg hover:bg-rose-500/20 text-slate-500 hover:text-rose-400 transition-colors"
                              title={_t("ui.s1255")}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                          <input
                            value={b.name}
                            onChange={(e) => {
                              const updated = [...settings.locationConfig.branches];
                              updated[idx] = { ...b, name: e.target.value };
                              patch({ locationConfig: { ...settings.locationConfig, branches: updated } });
                            }}
                            placeholder={_t("ui.s0403")}
                            className={inputClass}
                          />
                          <input
                            value={b.city}
                            onChange={(e) => {
                              const updated = [...settings.locationConfig.branches];
                              updated[idx] = { ...b, city: e.target.value };
                              patch({ locationConfig: { ...settings.locationConfig, branches: updated } });
                            }}
                            placeholder={_t("ui.s0740")}
                            className={inputClass}
                          />
                          <input
                            value={b.district || ""}
                            onChange={(e) => {
                              const updated = [...settings.locationConfig.branches];
                              updated[idx] = { ...b, district: e.target.value };
                              patch({ locationConfig: { ...settings.locationConfig, branches: updated } });
                            }}
                            placeholder={_t("ui.s0579")}
                            className={inputClass}
                          />
                          <input
                            value={b.workingHours || ""}
                            onChange={(e) => {
                              const updated = [...settings.locationConfig.branches];
                              updated[idx] = { ...b, workingHours: e.target.value };
                              patch({ locationConfig: { ...settings.locationConfig, branches: updated } });
                            }}
                            placeholder={_t("ui.s1446")}
                            className={inputClass}
                          />
                          <input
                            value={b.phone || ""}
                            onChange={(e) => {
                              const updated = [...settings.locationConfig.branches];
                              updated[idx] = { ...b, phone: e.target.value };
                              patch({ locationConfig: { ...settings.locationConfig, branches: updated } });
                            }}
                            placeholder={_t("ui.s2032")}
                            dir="ltr"
                            className={`${inputClass} text-end`}
                          />
                          <input
                            value={b.whatsapp || ""}
                            onChange={(e) => {
                              const updated = [...settings.locationConfig.branches];
                              updated[idx] = { ...b, whatsapp: e.target.value };
                              patch({ locationConfig: { ...settings.locationConfig, branches: updated } });
                            }}
                            placeholder={_t("ui.s2052")}
                            dir="ltr"
                            className={`${inputClass} text-end`}
                          />
                          <input
                            value={b.googleMapsUrl || ""}
                            onChange={(e) => {
                              const updated = [...settings.locationConfig.branches];
                              updated[idx] = { ...b, googleMapsUrl: e.target.value };
                              patch({ locationConfig: { ...settings.locationConfig, branches: updated } });
                            }}
                            placeholder={_t("ui.s1373")}
                            dir="ltr"
                            className={`${inputClass} text-end sm:col-span-2`}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Mode C Details */}
              {settings.locationConfig.mode === "coverage" && (
                <div className="p-4 rounded-2xl bg-slate-950/50 border border-slate-800 space-y-4 mb-4">
                  <h4 className="text-xs font-bold text-slate-300">
                    {_t("ui.s0738")}{settings.locationConfig.coverageRegions.length}):
                  </h4>
                  <div className="flex flex-wrap gap-2">
                    {SAUDI_MAJOR_CITIES.map((city) => {
                      const isIncluded = settings.locationConfig.coverageRegions.includes(city);
                      return (
                        <button
                          key={city}
                          type="button"
                          onClick={() => {
                            const updated = isIncluded
                              ? settings.locationConfig.coverageRegions.filter((c) => c !== city)
                              : [...settings.locationConfig.coverageRegions, city];
                            patch({
                              locationConfig: {
                                ...settings.locationConfig,
                                coverageRegions: updated,
                              },
                            });
                          }}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                            isIncluded
                              ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                              : "bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200"
                          }`}
                        >
                          {isIncluded && <Check className="w-3 h-3 text-emerald-400" />}
                          <span>{city}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="space-y-1.5 pt-2">
                    <label className="block text-xs font-bold text-slate-300">{_t("ui.s1931")}</label>
                    <input
                      value={settings.locationConfig.coverageNote || ""}
                      onChange={(e) =>
                        patch({
                          locationConfig: {
                            ...settings.locationConfig,
                            coverageNote: e.target.value,
                          },
                        })
                      }
                      placeholder={_t("ui.s2005")}
                      className={inputClass}
                    />
                  </div>
                </div>
              )}

              {/* Geographic Coordinates for Ads & Geo-Grid */}
              <div className="pt-4 border-t border-slate-800/80">
                <p className="text-xs font-bold text-slate-300 mb-2">{_t("ui.s0192")}</p>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-bold text-slate-400">{_t("ui.s1332")}</label>
                    <input
                      type="number"
                      step="0.000001"
                      value={settings.serviceArea.center.lat}
                      onChange={(e) =>
                        patch({
                          serviceArea: {
                            ...settings.serviceArea,
                            center: {
                              ...settings.serviceArea.center,
                              lat: Number(e.target.value),
                            },
                          },
                        })
                      }
                      dir="ltr"
                      className={`${inputClass} text-end`}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-bold text-slate-400">{_t("ui.s1331")}</label>
                    <input
                      type="number"
                      step="0.000001"
                      value={settings.serviceArea.center.lng}
                      onChange={(e) =>
                        patch({
                          serviceArea: {
                            ...settings.serviceArea,
                            center: {
                              ...settings.serviceArea.center,
                              lng: Number(e.target.value),
                            },
                          },
                        })
                      }
                      dir="ltr"
                      className={`${inputClass} text-end`}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-bold text-slate-400">{_t("ui.s2008")}</label>
                    <input
                      type="number"
                      min={1}
                      max={500}
                      value={settings.serviceArea.radiusKm}
                      onChange={(e) =>
                        patch({
                          serviceArea: {
                            ...settings.serviceArea,
                            radiusKm: Number(e.target.value),
                          },
                        })
                      }
                      className={inputClass}
                    />
                  </div>
                </div>
              </div>
            </Section>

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

            <StorefrontLanguageSettingsCard
              tenantSlug={tenant}
              primaryBrandName={settings.brand.name}
              primaryTagline={settings.brand.tagline}
              primaryLocation={settings.locationConfig.primaryLocation.address || settings.serviceArea.city}
              primaryDistrict={settings.locationConfig.primaryLocation.district || ""}
              primaryCity={settings.locationConfig.primaryLocation.city || settings.serviceArea.city || ""}
              primaryCoverageNote={settings.locationConfig.coverageNote || settings.serviceArea.coverageNote || ""}
              primaryHoursNote={primaryHoursNote}
              galleryItems={galleryItems}
              primaryAbout={primaryAbout}
              services={enabledServices}
              initialI18n={settings.i18n}
              initialTranslations={settings.translations}
              onSaved={({ i18n, translations }) =>
                setSettings((prev) => (prev ? { ...prev, i18n, translations } : prev))
              }
            />
          </>
        )}
      </div>
    </>
  );
}
