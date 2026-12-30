"use client";

import React, { useState, useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import type { Route } from "next";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import { SAUDI_OCCASIONS, VISITOR_PROMO_HINT } from "@/context/OccasionContext";
import {
  Palette,
  Check,
  ExternalLink,
  Gift,
  Info,
  ShieldCheck,
  Building2,
  Phone,
  MessageCircle,
  MapPin,
  Save,
  Tag,
  ArrowRight,
  FileBadge,
} from "lucide-react";
import { BrandLogoUploader } from "@/components/BrandLogoUploader";
import { MediaUploadButton } from "@/components/admin/MediaUploadButton";
import { TenantAdminInviteCard } from "@/components/admin/TenantAdminInviteCard";
import { useLanguage } from "@/context/LanguageContext";

const occasionsList = Object.values(SAUDI_OCCASIONS);

type ThemePick = { id: string; name: string; description: string; accentColor: string; coupon?: string };

function themePicksForClient(client?: { customThemes?: { id: string; name: string; accentColor: string }[] } | null): ThemePick[] {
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

  const { clients, clientsLoading, getClientTheme, setClientTheme, updateClient, session, authLoading, isSuperAdmin } =
    useAdmin();
  const { showToast } = useApp();
  const router = useRouter();

  const targetClient = clients.find((c) => c.slug === slug);
  const currentTheme = getClientTheme(slug) || "none";
  const themePicks = themePicksForClient(targetClient);

  useEffect(() => {
    if (authLoading) return;
    if (session?.role === "client" && session.clientSlug && session.clientSlug !== slug) {
      router.replace("/admin/client");
    }
  }, [authLoading, session, slug, router]);

  // Editable Form State
  const [name, setName] = useState("");
  const [tagline, setTagline] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [phone, setPhone] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [location, setLocation] = useState("");
  const [heroImage, setHeroImage] = useState("");
  const [couponCode, setCouponCode] = useState("");
  const [discountText, setDiscountText] = useState("");
  const [promoTitle, setPromoTitle] = useState("");
  const [discountEnabled, setDiscountEnabled] = useState(true);
  const [commercialRegistryName, setCommercialRegistryName] = useState("");
  const [commercialRegistryNumber, setCommercialRegistryNumber] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (targetClient) {
      setName(targetClient.name || "");
      setTagline(targetClient.tagline || "");
      setSubtitle(targetClient.subtitle || "");
      setPhone(targetClient.phone || "");
      setWhatsapp(targetClient.whatsapp || "");
      setLocation(targetClient.location || "");
      setHeroImage(targetClient.heroImage || "");
      setCouponCode(targetClient.couponCode || "");
      setDiscountText(targetClient.discountText || "");
      setPromoTitle(targetClient.promoTitle || "");
      setDiscountEnabled(targetClient.discountEnabled ?? true);
      setCommercialRegistryName(targetClient.commercialRegistryName || "");
      setCommercialRegistryNumber(targetClient.commercialRegistryNumber || "");
    }
  }, [targetClient]);

  if (clientsLoading || authLoading) {
    return (
      <>
        <p className="text-center py-20 text-slate-400 text-sm">{_t("ui.s1173")}</p>
      </>
    );
  }

  if (!targetClient) {
    return (
      <>
        <div className="text-center py-20 space-y-4">
          <Info className="w-12 h-12 text-slate-500 mx-auto" />
          <p className="text-slate-300 font-bold">{_t("ui.s1769")}{slug})</p>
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
            {_t("ui.s0689")}
          </Link>
        </div>
      </>
    );
  }

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);

    const result = await updateClient(targetClient.slug, {
      name,
      tagline,
      subtitle,
      phone,
      whatsapp,
      location,
      heroImage,
      couponCode,
      discountText,
      promoTitle,
      discountEnabled,
      commercialRegistryName,
      commercialRegistryNumber,
    });

    setIsSaving(false);
    if (result.success) {
      showToast(_t("ui.s1076"), "success");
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
              href={`/subscriber/${targetClient.slug}`}
              target="_blank"
              className="flex items-center gap-1.5 px-4 py-2 bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs rounded-xl shadow-lg transition-all"
            >
              <ExternalLink className="w-4 h-4" />
              {_t("ui.s1888")}
            </Link>
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-blue-500/10 border border-blue-500/30 text-blue-300 text-xs font-bold">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{_t("ui.s0208")} {targetClient.slug}</span>
            </div>
          </div>
          <h1 className="text-2xl font-extrabold text-white">{targetClient.name}</h1>
          <p className="text-slate-400 text-xs">
            {_t("ui.s1893")} <code className="text-blue-400 font-mono">{targetClient.slug}</code>
            {" · "}
            {_t("ui.s0748")} <code className="text-slate-300 font-mono">/subscriber/{targetClient.slug}</code>
          </p>
        </div>

        {/* Super-Admin Only: Tenant Admin Password-Setup Invite */}
        {isSuperAdmin && (
          <TenantAdminInviteCard
            slug={targetClient.slug}
            initialAdminEmail={targetClient.adminEmail}
          />
        )}

        {/* Form Settings */}
        <form onSubmit={handleSaveSettings} className="p-6 rounded-3xl bg-slate-900/90 border border-slate-800 shadow-xl space-y-6">
          <div className="flex items-center gap-2 pb-4 border-b border-slate-800">
            <Building2 className="w-5 h-5 text-amber-400" />
            <h2 className="text-lg font-extrabold text-white">{_t("ui.s0278")}</h2>
          </div>

          <BrandLogoUploader
            value={targetClient.logo || ""}
            onPersist={async (logo) => {
              const result = await updateClient(targetClient.slug, { logo });
              if (result.success) showToast(logo ? _t("ui.s1065") : _t("ui.s1007"), "success");
              else showToast(result.message || _t("ui.s0967"), "error");
              return result;
            }}
          />

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-300">{_t("ui.s0415")}</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 focus:outline-none focus:border-amber-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-300">{_t("ui.s0675")}</label>
              <input
                type="text"
                value={tagline}
                onChange={(e) => setTagline(e.target.value)}
                className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 focus:outline-none focus:border-amber-500"
              />
            </div>

            <div className="md:col-span-2 space-y-1.5">
              <label className="block text-xs font-bold text-slate-300">{_t("ui.s0806")}</label>
              <textarea
                rows={2}
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 focus:outline-none focus:border-amber-500"
              />
            </div>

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
                <span>{_t("ui.s1418")}</span>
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
                placeholder={_t("ui.s1308")}
                className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 focus:outline-none focus:border-amber-500"
              />
            </div>

            <div className="md:col-span-2 space-y-1.5">
              <label className="block text-xs font-bold text-slate-300">{_t("ui.s1524")}</label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={heroImage}
                  onChange={(e) => setHeroImage(e.target.value)}
                  placeholder="https://..."
                  dir="ltr"
                  className="flex-1 min-w-[220px] px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 focus:outline-none focus:border-amber-500 font-mono"
                />
                <MediaUploadButton
                  tenantSlug={targetClient.slug}
                  accept="image"
                  slot="hero"
                  disabled={isSaving}
                  onUploaded={(url) => setHeroImage(url)}
                />
              </div>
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
                    placeholder={VISITOR_PROMO_HINT.title}
                    className="w-full px-4 py-2.5 bg-slate-900 border border-slate-800 rounded-xl text-sm text-slate-100 focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-300">{_t("ui.s1699")}</label>
                  <input
                    type="text"
                    value={couponCode}
                    onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                    placeholder={VISITOR_PROMO_HINT.coupon}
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
                      {_t("ui.s1970")}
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
                      <code className="font-mono font-bold text-amber-300">{couponCode || opt.coupon}</code>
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
    </>
  );
}
