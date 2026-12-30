"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import { useOccasion } from "@/context/OccasionContext";
import { useAdmin } from "@/context/AdminContext";
import { isolateTenantHref } from "@/lib/mken/tenant-host";
import { isAdLive, type AppearancePublic } from "@/lib/mken/appearance";
import { isBookingCtaHref } from "@/lib/mken/booking-slots";
import { Megaphone, X, Star, Gift, Copy, Check, ArrowLeft, Pencil } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";

export interface TenantPublicAd {
  id: string;
  title: string;
  subtitle: string;
  href: string;
  ctaLabel: string;
  couponCode: string;
  image: string;
}

export function adsFromAppearance(
  appearance: AppearancePublic | null,
  slug: string,
  occasionFallback?: { title: string; subtitle: string; couponCode: string } | null,
  options?: { bookingEnabled?: boolean }
): TenantPublicAd[] {
  if (!slug) return [];
  const bookingEnabled = options?.bookingEnabled !== false;
  const items: TenantPublicAd[] = [];
  const primary = appearance?.ads.primary;
  const primaryEnabled = primary ? isAdLive(primary) : Boolean(occasionFallback);
  if (primaryEnabled) {
    const title = (primary?.title || "").trim() || occasionFallback?.title || "";
    const subtitle = (primary?.text || "").trim() || occasionFallback?.subtitle || "";
    const couponCode = (primary?.couponCode || "").trim() || occasionFallback?.couponCode || "";
    if (title || subtitle || couponCode) {
      const rawHref = primary?.ctaHref || (bookingEnabled ? `/book?tenant=${slug}` : "");
      const safeHref = rawHref && (bookingEnabled || !isBookingCtaHref(rawHref))
        ? isolateTenantHref(rawHref, slug)
        : "";
      items.push({
        id: "primary",
        title: title || "عرض المنشأة",
        subtitle,
        href: safeHref,
        ctaLabel: primary?.ctaLabel || "الاستفادة من العرض الآن",
        couponCode,
        image: primary?.image || "",
      });
    }
  }
  for (const ad of appearance?.ads.secondary || []) {
    if (!isAdLive(ad) || !ad.title.trim()) continue;
    const rawAdHref = ad.href || "";
    const safeAdHref = rawAdHref && (bookingEnabled || !isBookingCtaHref(rawAdHref))
      ? isolateTenantHref(rawAdHref, slug)
      : "";
    items.push({
      id: ad.id,
      title: ad.title,
      subtitle: ad.text,
      href: safeAdHref,
      ctaLabel: ad.ctaLabel || "احجز هذه الخدمة الآن",
      couponCode: "",
      image: ad.image,
    });
  }
  return items;
}

export function useTenantPublicAds(slug: string | null): TenantPublicAd[] {
  const { occasionDetails, activeOccasion } = useOccasion();
  const [tenantAds, setTenantAds] = useState<TenantPublicAd[] | null>(null);

  useEffect(() => {
    if (!slug) {
      setTenantAds(null);
      return;
    }
    let cancelled = false;
    fetch(`/api/clients/${encodeURIComponent(slug)}`)
      .then((res) => res.json())
      .then((data) => {
        if (cancelled || !data?.success) return;
        setTenantAds(
          adsFromAppearance(
            data.appearance || null,
            slug,
            {
              title: occasionDetails.slogan,
              subtitle: occasionDetails.discountText,
              couponCode: occasionDetails.couponCode,
            },
            { bookingEnabled: data.contactExtras?.bookingEnabled !== false }
          )
        );
      })
      .catch(() => {
        if (!cancelled) setTenantAds([]);
      });
    return () => {
      cancelled = true;
    };
  }, [slug, occasionDetails.slogan, occasionDetails.discountText, occasionDetails.couponCode]);

  if (!slug) return [];
  if (tenantAds) return tenantAds;
  if (activeOccasion === "none") return [];
  return adsFromAppearance(null, slug, {
    title: occasionDetails.slogan,
    subtitle: occasionDetails.discountText,
    couponCode: occasionDetails.couponCode,
  });
}

export const AdsShowcaseModal: React.FC<{
  open: boolean;
  onClose: () => void;
  ads: TenantPublicAd[];
}> = ({ open, onClose, ads }) => {
  const { t: _t } = useLanguage();
  const { copyCoupon, occasionDetails } = useOccasion();
  const { isAdmin } = useAdmin();
  const [index, setIndex] = useState(0);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open) setIndex(0);
  }, [open]);

  if (!open || ads.length === 0) return null;

  const current = ads[Math.min(index, ads.length - 1)] || ads[0];
  const coupon = current.couponCode || occasionDetails.couponCode;

  const handleCopy = () => {
    if (!coupon) return;
    copyCoupon(coupon);
    setCopied(true);
    setTimeout(() => setCopied(false), 3000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/80 backdrop-blur-md animate-in fade-in duration-200 text-start font-sans">
      <div className="relative w-full max-w-2xl bg-slate-900 border border-amber-500/40 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between p-4 sm:p-6 border-b border-slate-800 bg-slate-900/90">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-amber-500/10 border border-amber-500/30 rounded-2xl">
              <Megaphone className="w-5 h-5 text-amber-400" />
            </div>
            <div>
              <h2 className="text-lg font-black text-white flex items-center gap-2">
                <span>{_t("ui.s0667")}</span>
                <span className="text-xs px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-mono">
                  {ads.length} {ads.length === 1 ? _t("ui.s0280") : _t("ui.s0281")}
                </span>
              </h2>
              <p className="text-xs text-slate-400">{_t("ui.s1583")}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {ads.length > 1 && (
          <div className="flex items-center gap-2 overflow-x-auto p-3 bg-slate-950/60 border-b border-slate-800 no-scrollbar">
            {ads.map((ad, i) => (
              <button
                key={ad.id}
                type="button"
                onClick={() => setIndex(i)}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all shrink-0 max-w-[14rem] truncate ${
                  index === i
                    ? "bg-amber-500 text-slate-950 shadow-lg shadow-amber-500/20"
                    : "bg-slate-800/60 text-slate-300 hover:bg-slate-800 hover:text-white"
                }`}
              >
                {ad.title}
              </button>
            ))}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {current.image ? (
            <img src={current.image} alt={current.title} className="w-full h-40 object-cover rounded-2xl" />
          ) : null}
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-[11px] font-bold text-amber-300">
              <Star className="w-3.5 h-3.5" />
              <span>{_t("ui.s1577")}</span>
            </div>
            <h3 className="text-xl font-black text-white">{current.title}</h3>
            {current.subtitle ? <p className="text-sm text-slate-300 leading-relaxed">{current.subtitle}</p> : null}
          </div>

          {coupon ? (
            <div className="flex items-center justify-between gap-3 p-3 rounded-2xl bg-slate-950 border border-slate-800">
              <div className="flex items-center gap-2 min-w-0">
                <Gift className="w-4 h-4 text-amber-400 shrink-0" />
                <span className="text-xs text-slate-400 truncate">{_t("ui.s1696")} {current.subtitle || occasionDetails.discountText}</span>
              </div>
              <button
                type="button"
                onClick={handleCopy}
                className="flex items-center gap-1.5 shrink-0 px-3 py-1.5 rounded-xl bg-slate-800 text-amber-300 text-xs font-black"
              >
                <code className="font-mono">{coupon}</code>
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
          ) : null}

          {current.href ? (
            <a
              href={current.href}
              className="w-full py-3.5 px-6 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-black text-xs sm:text-sm rounded-2xl shadow-xl transition-all flex items-center justify-center gap-2 hover:scale-[1.02] active:scale-95"
            >
              <span>{current.ctaLabel}</span>
              <ArrowLeft className="w-4 h-4" />
            </a>
          ) : null}
        </div>

        <div className="p-4 bg-slate-950 border-t border-slate-800 flex items-center justify-between gap-3">
          {isAdmin ? (
            <Link
              href={(current.id === "primary" ? "/admin/ads" : "/admin/ads/secondary") as Route}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-200 text-xs font-bold hover:bg-amber-500/25"
            >
              <Pencil className="w-3.5 h-3.5" />
              {_t("ui.s0940")}
            </Link>
          ) : (
            <span className="text-[11px] text-slate-500">{_t("ui.s1582")}</span>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-semibold"
          >
            {_t("ui.s0282")}
          </button>
        </div>
      </div>
    </div>
  );
};
