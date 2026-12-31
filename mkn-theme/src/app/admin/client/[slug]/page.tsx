"use client";

import React, { useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import type { Route } from "next";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import { SAUDI_OCCASIONS } from "@/context/OccasionContext";
import { consumeAdminJson } from "@/lib/mken/admin-prefetch";
import {
  formatCommercialRegistrySummary,
  readCommercialRegistry,
} from "@/lib/mken/commercial-registry";
import { canonicalTenantSlug } from "@/lib/mken/tenant-slug";
import type { TenantSettings } from "@/lib/mken/settings";
import {
  Palette,
  Check,
  ExternalLink,
  Gift,
  Info,
  ShieldCheck,
  Building2,
  Phone,
  MapPin,
  Tag,
  ArrowRight,
  FileBadge,
  Sparkles,
} from "lucide-react";
import { TenantAdminInviteCard } from "@/components/admin/TenantAdminInviteCard";
import { useLanguage } from "@/context/LanguageContext";

const occasionsList = Object.values(SAUDI_OCCASIONS);

type ThemePick = {
  id: string;
  name: string;
  description: string;
  accentColor: string;
  coupon?: string;
};

function themePicksForClient(
  client?: { customThemes?: { id: string; name: string; accentColor: string }[] } | null
): ThemePick[] {
  const custom = (client?.customThemes || []).map((theme) => ({
    id: theme.id,
    name: theme.name,
    description: "ثيم هوية المنشأة — ألوان الشعار بدل مظهر مكّن القياسي.",
    accentColor: theme.accentColor,
  }));
  const occasions = occasionsList.map((occ) => ({
    id: occ.id,
    name: occ.name,
    description: occ.description,
    accentColor: occ.accentColor,
    coupon: occ.couponCode,
  }));
  return [...custom, ...occasions];
}

export default function ClientDetailPage() {
  const { t: _t } = useLanguage();
  const params = useParams();
  const slug = (params?.slug as string) || "";

  const {
    clients,
    clientsLoading,
    getClientTheme,
    setClientTheme,
    patchClientLocal,
    session,
    authLoading,
    isSuperAdmin,
  } = useAdmin();
  const { showToast } = useApp();
  const router = useRouter();
  const [liveSettings, setLiveSettings] = useState<{
    slug: string;
    settings: TenantSettings;
  } | null>(null);

  const normalizedSlug = canonicalTenantSlug(slug);
  const targetClient = clients.find(
    (c) => canonicalTenantSlug(c.slug) === normalizedSlug
  );
  const currentTheme = getClientTheme(targetClient?.slug || slug) || "none";
  const themePicks = themePicksForClient(targetClient);
  const activeSettings =
    liveSettings?.slug === normalizedSlug ? liveSettings.settings : null;
  const lastFetchedSlugRef = useRef("");
  const authLoadingRef = useRef(authLoading);
  authLoadingRef.current = authLoading;
  const targetClientRef = useRef(targetClient);
  targetClientRef.current = targetClient;

  useEffect(() => {
    if (!normalizedSlug) return;
    if (
      session?.role === "client" &&
      session.clientSlug &&
      canonicalTenantSlug(session.clientSlug) !== normalizedSlug
    ) {
      return;
    }
    if (lastFetchedSlugRef.current === normalizedSlug) return;
    lastFetchedSlugRef.current = normalizedSlug;
    let cancelled = false;
    let completed = false;
    const qs =
      !session || session.role === "super" || session.role === "operator"
        ? `?client=${encodeURIComponent(normalizedSlug)}`
        : "";
    consumeAdminJson<{
      success?: boolean;
      settings?: TenantSettings;
    }>(`/api/settings${qs}`, { expectedTenant: normalizedSlug })
      .then((res) => {
        if (cancelled) return;
        if (res.status === 401 && authLoadingRef.current) {
          lastFetchedSlugRef.current = "";
          return;
        }
        completed = true;
        if (!res.ok || !res.data?.success || !res.data.settings) return;
        const s = res.data.settings as TenantSettings;
        setLiveSettings({ slug: normalizedSlug, settings: s });
        const currentClient = targetClientRef.current;
        patchClientLocal(currentClient?.slug || normalizedSlug, {
          phone: s.phone || currentClient?.phone || "",
          commercialRegistryName: s.commercialRegistryName,
          commercialRegistryNumber: s.commercialRegistryNumber,
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (!completed && lastFetchedSlugRef.current === normalizedSlug) {
        lastFetchedSlugRef.current = "";
      }
    };
  }, [normalizedSlug, session?.role, session?.clientSlug, authLoading, patchClientLocal]);

  useEffect(() => {
    if (authLoading) return;
    if (session?.role === "client" && session.clientSlug && session.clientSlug !== slug) {
      router.replace("/admin/client");
    }
  }, [authLoading, session, slug, router]);

  if (!targetClient && (clientsLoading || authLoading)) {
    return (
      <p className="text-center py-20 text-slate-400 text-sm">{_t("ui.s1173")}</p>
    );
  }

  if (!targetClient) {
    return (
      <div className="text-center py-20 space-y-4">
        <Info className="w-12 h-12 text-slate-500 mx-auto" />
        <p className="text-slate-300 font-bold">
          {_t("ui.s1769")}
          {slug})
        </p>
        <Link
          href={
            (session?.role === "client"
              ? "/admin/client"
              : session?.role === "operator"
                ? "/admin/requests"
                : "/admin") as Route
          }
          className="inline-flex items-center gap-2 px-6 py-3 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold rounded-2xl transition-all"
        >
          <ArrowRight className="w-4 h-4" />
          <span>{_t("ui.s0689")}</span>
        </Link>
      </div>
    );
  }

  const clientQuery = `?client=${encodeURIComponent(targetClient.slug)}`;
  const resolvedCr = readCommercialRegistry(activeSettings ?? targetClient);
  const crDisplay = formatCommercialRegistrySummary(resolvedCr);
  const phoneDisplay = activeSettings?.phone || targetClient.phone;
  const locationDisplay =
    activeSettings?.locationConfig?.primaryLocation?.address ||
    activeSettings?.locationConfig?.primaryLocation?.city ||
    targetClient.location;

  return (
    <div className="space-y-8 text-start">
      {/* Header */}
      <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl space-y-2">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <Link
            href={`/subscriber/${targetClient.slug}`}
            target="_blank"
            className="flex items-center gap-1.5 px-4 py-2 bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs rounded-xl shadow-lg transition-all"
          >
            <ExternalLink className="w-4 h-4" />
            <span>{_t("ui.s1888")}</span>
          </Link>
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-blue-500/10 border border-blue-500/30 text-blue-300 text-xs font-bold">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>
              {_t("ui.s0208")} {targetClient.slug}
            </span>
          </div>
        </div>
        <h1 className="text-2xl font-extrabold text-white">{targetClient.name}</h1>
        <p className="text-slate-400 text-xs">
          {_t("ui.s1893")} <code className="text-blue-400 font-mono">{targetClient.slug}</code>
          {" · "}
          {_t("ui.s0748")}{" "}
          <code className="text-slate-300 font-mono">/subscriber/{targetClient.slug}</code>
        </p>
      </div>

      {/* Super-Admin Only: Tenant Admin Password-Setup Invite */}
      {isSuperAdmin && (
        <TenantAdminInviteCard
          slug={targetClient.slug}
          initialAdminEmail={targetClient.adminEmail}
        />
      )}

      {/* Unified Identity & Settings Shortcuts */}
      <section className="p-6 rounded-3xl bg-slate-900/90 border border-slate-800 shadow-xl space-y-6">
        <div className="space-y-2 pb-4 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-amber-400" />
            <h2 className="text-lg font-extrabold text-white">
              {_t("admin.client.unifiedSummaryTitle")}
            </h2>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            {_t("admin.client.unifiedSummaryDesc")}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-1">
            <span className="text-[11px] font-bold text-slate-400 flex items-center gap-1.5">
              <Phone className="w-3.5 h-3.5 text-emerald-400" />
              <span>{_t("admin.client.summaryPhone")}</span>
            </span>
            <p className="text-sm font-bold text-slate-100 font-mono" dir="ltr">
              {phoneDisplay || _t("admin.client.summaryNotSet")}
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-1">
            <span className="text-[11px] font-bold text-slate-400 flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-amber-400" />
              <span>{_t("admin.client.summaryLocation")}</span>
            </span>
            <p className="text-sm font-bold text-slate-100 truncate">
              {locationDisplay || _t("admin.client.summaryNotSet")}
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-1">
            <span className="text-[11px] font-bold text-slate-400 flex items-center gap-1.5">
              <FileBadge className="w-3.5 h-3.5 text-amber-400" />
              <span>{_t("admin.client.summaryCr")}</span>
            </span>
            <p className="text-sm font-bold text-slate-100 font-mono" dir="ltr">
              {crDisplay || _t("admin.client.summaryNotSet")}
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-1">
            <span className="text-[11px] font-bold text-slate-400 flex items-center gap-1.5">
              <Tag className="w-3.5 h-3.5 text-emerald-400" />
              <span>{_t("admin.client.summaryPromo")}</span>
            </span>
            <p className="text-sm font-bold text-slate-100">
              {targetClient.discountEnabled
                ? targetClient.couponCode || _t("admin.client.summaryPromoActive")
                : _t("admin.client.summaryPromoInactive")}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-3 pt-2">
          <Link
            href={`/admin/interface/identity${clientQuery}` as Route}
            className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-extrabold text-xs shadow-lg transition-all"
          >
            <Sparkles className="w-4 h-4" />
            <span>{_t("admin.client.openIdentityBtn")}</span>
          </Link>
          <Link
            href={`/admin/settings${clientQuery}` as Route}
            className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 font-extrabold text-xs transition-all"
          >
            <Building2 className="w-4 h-4 text-emerald-400" />
            <span>{_t("admin.client.openSettingsBtn")}</span>
          </Link>
        </div>
      </section>

      {/* Theme Selector */}
      <section id="theme" className="space-y-5">
        <div className="flex items-center gap-3">
          <Palette className="w-5 h-5 text-amber-400" />
          <h2 className="text-lg font-extrabold text-white">{_t("ui.s1136")}</h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {themePicks.map((opt) => {
            const isActive = currentTheme === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={async () => {
                  const result = await setClientTheme(targetClient.slug, opt.id);
                  if (result.success) {
                    showToast(`تم تغيير الثيم إلى: ${opt.name}`, "success");
                  } else {
                    showToast(result.message || _t("ui.s0965"), "error");
                  }
                }}
                className={`p-5 rounded-3xl border text-start transition-all relative ${
                  isActive
                    ? "bg-slate-900 border-amber-500 shadow-xl ring-2 ring-amber-500/30"
                    : "bg-slate-900/60 border-slate-800 hover:border-slate-600"
                }`}
              >
                {isActive && (
                  <div className="absolute top-3 left-3 bg-amber-500 text-slate-950 px-2 py-0.5 rounded-full text-[10px] font-black flex items-center gap-1">
                    <Check className="w-3 h-3" />
                    <span>{_t("ui.s1970")}</span>
                  </div>
                )}

                <div className="flex items-center gap-2 mb-3">
                  <span
                    className="w-4 h-4 rounded-full border-2 border-white/20 shrink-0"
                    style={{ backgroundColor: opt.accentColor }}
                  />
                  <span className="font-extrabold text-sm text-white">{opt.name}</span>
                </div>

                <p className="text-[11px] text-slate-400 leading-relaxed line-clamp-2 mb-3">
                  {opt.description}
                </p>

                {opt.coupon ? (
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <Gift className="w-3 h-3 text-amber-400" />
                    <span className="text-slate-500">{_t("ui.s1701")}</span>
                    <code className="font-mono font-bold text-amber-300">
                      {targetClient.couponCode || opt.coupon}
                    </code>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                    <Palette className="w-3 h-3 text-amber-400" />
                    <span className="font-bold">{_t("ui.s2046")}</span>
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
