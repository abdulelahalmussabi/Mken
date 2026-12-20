"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import { SAUDI_OCCASIONS, VISITOR_PROMO_HINT, getLocalizedOccasion, type OccasionId } from "@/context/OccasionContext";
import {
  ExternalLink,
  ShieldCheck,
  Building2,
  Phone,
  MessageCircle,
  MapPin,
  Save,
  Tag,
  Palette,
  Type,
  Megaphone,
  FileBadge,
  CreditCard,
} from "lucide-react";
import { BrandLogoUploader } from "@/components/BrandLogoUploader";
import { useLanguage } from "@/context/LanguageContext";

export default function ClientAdminPage() {
  const { locale, t: _t } = useLanguage();
  const { session, clients, getClientTheme, updateClient, isSuperAdmin, saas } = useAdmin();
  const { showToast } = useApp();

  // Get the client for this admin
  const myClient = clients.find((c) => c.slug === session?.clientSlug);
  const currentTheme = getClientTheme(session?.clientSlug || "") || "none";
  const currentOcc = getLocalizedOccasion(
    currentTheme in SAUDI_OCCASIONS ? (currentTheme as OccasionId) : "none",
    locale
  );

  // Editable Form State
  const [phone, setPhone] = useState(myClient?.phone || "");
  const [whatsapp, setWhatsapp] = useState(myClient?.whatsapp || "");
  const [location, setLocation] = useState(myClient?.location || "");
  const [couponCode, setCouponCode] = useState(myClient?.couponCode || "");
  const [discountText, setDiscountText] = useState(myClient?.discountText || "");
  const [promoTitle, setPromoTitle] = useState(myClient?.promoTitle || "");
  const [discountEnabled, setDiscountEnabled] = useState(myClient?.discountEnabled ?? true);
  const [commercialRegistryName, setCommercialRegistryName] = useState(myClient?.commercialRegistryName || "");
  const [commercialRegistryNumber, setCommercialRegistryNumber] = useState(myClient?.commercialRegistryNumber || "");
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!myClient) return;
    setPhone(myClient.phone || "");
    setWhatsapp(myClient.whatsapp || "");
    setLocation(myClient.location || "");
    setCouponCode(myClient.couponCode || "");
    setDiscountText(myClient.discountText || "");
    setPromoTitle(myClient.promoTitle || "");
    setDiscountEnabled(myClient.discountEnabled ?? true);
    setCommercialRegistryName(myClient.commercialRegistryName || "");
    setCommercialRegistryNumber(myClient.commercialRegistryNumber || "");
  }, [myClient]);

  if (isSuperAdmin) {
    return (
      <>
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
      </>
    );
  }

  if (!myClient) {
    return (
      <>
        <div className="text-center py-20 text-slate-400">
          <p>{_t("ui.s1770")}</p>
        </div>
      </>
    );
  }

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);

    const result = await updateClient(myClient.slug, {
      phone,
      whatsapp,
      location,
      couponCode,
      discountText,
      promoTitle,
      discountEnabled,
      commercialRegistryName,
      commercialRegistryNumber,
    });

    setIsSaving(false);
    if (result.success) {
      showToast(_t("ui.s1077"), "success");
    } else {
      showToast(result.message || "تعذّر حفظ التغييرات", "error");
    }
  };

  return (
    <>
      <div className="space-y-8 text-start">
        {/* Header */}
        <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl space-y-2">
          <div className="flex items-center justify-between">
            <Link
              href={`/subscriber/${myClient.slug}`}
              target="_blank"
              className="flex items-center gap-1.5 px-4 py-2 bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs rounded-xl shadow-lg transition-all"
            >
              <ExternalLink className="w-4 h-4" />
              {_t("ui.s1887")}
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
            <Link href={"/admin/theme" as Route} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 text-[11px] font-bold text-slate-200">
              <Palette className="w-3.5 h-3.5 text-amber-400" />
              {_t("ui.s0546")}
            </Link>
            <Link href={"/admin/interface" as Route} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 text-[11px] font-bold text-slate-200">
              <Type className="w-3.5 h-3.5 text-amber-400" />
              {_t("ui.s1593")}
            </Link>
            <Link href={"/admin/ads" as Route} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 text-[11px] font-bold text-slate-200">
              <Megaphone className="w-3.5 h-3.5 text-amber-400" />
              {_t("ui.s0472")}
            </Link>
            <Link href={"/admin/billing" as Route} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-[11px] font-bold text-amber-300">
              <CreditCard className="w-3.5 h-3.5 text-amber-400" />
              {_t("admin.client.billingPlanLink", { plan: saas.name })}
            </Link>
          </div>
        </div>

        {/* Store Settings Form */}
        <form onSubmit={handleSaveSettings} className="p-6 rounded-3xl bg-slate-900/90 border border-slate-800 shadow-xl space-y-6">
          <div className="flex items-center gap-2 pb-4 border-b border-slate-800">
            <Building2 className="w-5 h-5 text-amber-400" />
            <h2 className="text-lg font-extrabold text-white">{_t("ui.s0278")}</h2>
          </div>

          <BrandLogoUploader
            value={myClient.logo || ""}
            onPersist={async (logo) => {
              const result = await updateClient(myClient.slug, { logo });
              if (result.success) showToast(logo ? _t("ui.s1065") : _t("ui.s1007"), "success");
              else showToast(result.message || _t("ui.s0967"), "error");
              return result;
            }}
          />

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-300 flex items-center gap-1">
                <Phone className="w-3.5 h-3.5 text-emerald-400" />
                <span>{_t("ui.s1416")}</span>
              </label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="05XXXXXXXX"
                dir="ltr"
                className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 focus:outline-none focus:border-amber-500 font-mono"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-300 flex items-center gap-1">
                <MessageCircle className="w-3.5 h-3.5 text-sky-400" />
                <span>{_t("ui.s1419")}</span>
              </label>
              <input
                type="text"
                value={whatsapp}
                onChange={(e) => setWhatsapp(e.target.value)}
                placeholder="966XXXXXXXXX"
                dir="ltr"
                className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 focus:outline-none focus:border-amber-500 font-mono"
              />
            </div>

            <div className="md:col-span-2 space-y-1.5">
              <label className="block text-xs font-bold text-slate-300 flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5 text-amber-400" />
                <span>{_t("ui.s0677")}</span>
              </label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder={_t("ui.s1818")}
                className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          <div className="pt-2 border-t border-slate-800 space-y-4">
            <div className="flex items-center gap-2">
              <FileBadge className="w-5 h-5 text-amber-400" />
              <h3 className="text-base font-extrabold text-white">{_t("ui.s0626")}</h3>
            </div>
            <p className="text-[11px] text-slate-500">
              {_t("ui.s2089")}
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-300">{_t("ui.s0398")}</label>
                <input
                  type="text"
                  value={commercialRegistryName}
                  onChange={(e) => setCommercialRegistryName(e.target.value)}
                  placeholder={_t("ui.s0487")}
                  className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 focus:outline-none focus:border-amber-500"
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-300">{_t("ui.s1409")}</label>
                <input
                  type="text"
                  value={commercialRegistryNumber}
                  onChange={(e) => setCommercialRegistryNumber(e.target.value)}
                  placeholder="7043321418"
                  dir="ltr"
                  className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 focus:outline-none focus:border-amber-500 font-mono"
                />
              </div>
            </div>
          </div>

          {/* Coupon and Discount Management */}
          <div className="pt-6 border-t border-slate-800 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Tag className="w-5 h-5 text-emerald-400" />
                <h3 className="text-base font-extrabold text-white">{_t("ui.s0207")}</h3>
              </div>
              <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-slate-300">
                <input
                  type="checkbox"
                  checked={discountEnabled}
                  onChange={(e) => setDiscountEnabled(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-700 text-amber-500 focus:ring-amber-500 bg-slate-950"
                />
                <span>{_t("ui.s0998")}</span>
              </label>
            </div>

            {discountEnabled && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 rounded-2xl bg-slate-950/70 border border-slate-800">
                <div className="space-y-1.5 md:col-span-2">
                  <label className="block text-xs font-bold text-slate-300">{_t("ui.s1599")}</label>
                  <input
                    type="text"
                    value={promoTitle}
                    onChange={(e) => setPromoTitle(e.target.value)}
                    placeholder={currentTheme === "none" ? VISITOR_PROMO_HINT.title : currentOcc.slogan}
                    className="w-full px-4 py-2.5 bg-slate-900 border border-slate-800 rounded-xl text-sm text-slate-100 focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-300">{_t("ui.s1699")}</label>
                  <input
                    type="text"
                    value={couponCode}
                    onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                    placeholder={_t("ui.s1815")}
                    dir="ltr"
                    className="w-full px-4 py-2.5 bg-slate-900 border border-slate-800 rounded-xl text-sm text-amber-300 font-mono focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-300">{_t("ui.s1995")}</label>
                  <input
                    type="text"
                    value={discountText}
                    onChange={(e) => setDiscountText(e.target.value)}
                    placeholder={VISITOR_PROMO_HINT.text}
                    className="w-full px-4 py-2.5 bg-slate-900 border border-slate-800 rounded-xl text-sm text-slate-100 focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={isSaving}
              className="px-6 py-3.5 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-slate-950 font-extrabold text-sm rounded-xl shadow-xl transition-all flex items-center justify-center gap-2"
            >
              <Save className="w-4 h-4" />
              <span>{isSaving ? _t("ui.s1159") : _t("ui.s1276")}</span>
            </button>
          </div>
        </form>
      </div>
    </>
  );
}
