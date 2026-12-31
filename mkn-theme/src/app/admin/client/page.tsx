"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import { useAdmin } from "@/context/AdminContext";
import { consumeAdminJson } from "@/lib/mken/admin-prefetch";
import {
  formatCommercialRegistrySummary,
  readCommercialRegistry,
} from "@/lib/mken/commercial-registry";
import { canonicalTenantSlug } from "@/lib/mken/tenant-slug";
import type { TenantSettings } from "@/lib/mken/settings";
import {
  ExternalLink,
  ShieldCheck,
  Building2,
  Phone,
  MapPin,
  Tag,
  Palette,
  Type,
  Megaphone,
  FileBadge,
  CreditCard,
  Sparkles,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";

export default function ClientAdminPage() {
  const { t: _t } = useLanguage();
  const { session, authLoading, clients, isSuperAdmin, saas, patchClientLocal } = useAdmin();
  const [liveSettings, setLiveSettings] = useState<TenantSettings | null>(null);

  const clientSlug = canonicalTenantSlug(session?.clientSlug);
  const myClient = clients.find((c) => canonicalTenantSlug(c.slug) === clientSlug);
  const lastFetchedSlugRef = useRef("");
  const myClientRef = useRef(myClient);
  myClientRef.current = myClient;

  useEffect(() => {
    if (authLoading || isSuperAdmin || !session || !clientSlug) return;
    if (lastFetchedSlugRef.current === clientSlug) return;
    lastFetchedSlugRef.current = clientSlug;
    let cancelled = false;
    let completed = false;
    consumeAdminJson<{
      success?: boolean;
      settings?: TenantSettings;
    }>("/api/settings", { expectedTenant: clientSlug })
      .then((res) => {
        if (cancelled) return;
        completed = true;
        if (!res.ok || !res.data?.success || !res.data.settings) return;
        const s = res.data.settings as TenantSettings;
        setLiveSettings(s);
        const currentClient = myClientRef.current;
        patchClientLocal(currentClient?.slug || clientSlug, {
          phone: s.phone || currentClient?.phone || "",
          commercialRegistryName: s.commercialRegistryName,
          commercialRegistryNumber: s.commercialRegistryNumber,
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (!completed && lastFetchedSlugRef.current === clientSlug) {
        lastFetchedSlugRef.current = "";
      }
    };
  }, [authLoading, isSuperAdmin, session, clientSlug, patchClientLocal]);

  if (isSuperAdmin) {
    return (
      <div className="text-center py-20 space-y-4">
        <ShieldCheck className="w-12 h-12 text-amber-400 mx-auto" />
        <p className="text-slate-300 font-bold">{_t("ui.s0152")}</p>
        <Link
          href="/admin"
          className="inline-flex items-center gap-2 px-6 py-3 bg-amber-500 hover:bg-amber-600 text-slate-950 font-extrabold rounded-2xl transition-all shadow-lg"
        >
          {_t("ui.s1780")}
        </Link>
      </div>
    );
  }

  if (!myClient) {
    return (
      <div className="text-center py-20 text-slate-400">
        <p>{_t("ui.s1770")}</p>
      </div>
    );
  }

  const resolvedCr = readCommercialRegistry(liveSettings ?? myClient);
  const crDisplay = formatCommercialRegistrySummary(resolvedCr);
  const phoneDisplay = liveSettings?.phone || myClient.phone;
  const locationDisplay =
    liveSettings?.locationConfig?.primaryLocation?.address ||
    liveSettings?.locationConfig?.primaryLocation?.city ||
    myClient.location;

  return (
    <div className="space-y-6 text-start">
      {/* Header */}
      <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl space-y-2">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <Link
            href={`/subscriber/${myClient.slug}`}
            target="_blank"
            className="flex items-center gap-1.5 px-4 py-2 bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs rounded-xl shadow-lg transition-all"
          >
            <ExternalLink className="w-4 h-4" />
            <span>{_t("ui.s1887")}</span>
          </Link>
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-blue-500/10 border border-blue-500/30 text-blue-300 text-xs font-bold">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>{_t("ui.s1785")}</span>
          </div>
        </div>
        <h1 className="text-2xl font-extrabold text-white">{myClient.name}</h1>
        <p className="text-slate-400 text-xs">
          {_t("ui.s0310")} <code className="text-blue-400 font-mono">{session?.email}</code>
          {" · "}
          {_t("ui.s0748")} <code className="text-slate-300 font-mono">/subscriber/{myClient.slug}</code>
        </p>
        <div className="flex flex-wrap gap-2 pt-2">
          <Link
            href={"/admin/theme" as Route}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 text-[11px] font-bold text-slate-200"
          >
            <Palette className="w-3.5 h-3.5 text-amber-400" />
            <span>{_t("ui.s0546")}</span>
          </Link>
          <Link
            href={"/admin/interface" as Route}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 text-[11px] font-bold text-slate-200"
          >
            <Type className="w-3.5 h-3.5 text-amber-400" />
            <span>{_t("ui.s1593")}</span>
          </Link>
          <Link
            href={"/admin/ads" as Route}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 text-[11px] font-bold text-slate-200"
          >
            <Megaphone className="w-3.5 h-3.5 text-amber-400" />
            <span>{_t("ui.s0472")}</span>
          </Link>
          <Link
            href={"/admin/billing" as Route}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-[11px] font-bold text-amber-300"
          >
            <CreditCard className="w-3.5 h-3.5 text-amber-400" />
            <span>{_t("admin.client.billingPlanLink", { plan: saas.name })}</span>
          </Link>
        </div>
      </div>

      {/* Unified Summary & Direct Navigation Card */}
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
              {myClient.discountEnabled
                ? myClient.couponCode || _t("admin.client.summaryPromoActive")
                : _t("admin.client.summaryPromoInactive")}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-3 pt-2">
          <Link
            href={"/admin/interface/identity" as Route}
            className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-extrabold text-xs shadow-lg transition-all"
          >
            <Sparkles className="w-4 h-4" />
            <span>{_t("admin.client.openIdentityBtn")}</span>
          </Link>
          <Link
            href={"/admin/settings" as Route}
            className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 font-extrabold text-xs transition-all"
          >
            <Building2 className="w-4 h-4 text-emerald-400" />
            <span>{_t("admin.client.openSettingsBtn")}</span>
          </Link>
        </div>
      </section>
    </div>
  );
}
