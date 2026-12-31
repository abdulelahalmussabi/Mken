"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import {
  Bike,
  CheckCircle2,
  Clock,
  Loader2,
  MessageCircle,
  PackageCheck,
  RefreshCw,
  ShieldCheck,
  AlertTriangle,
} from "lucide-react";
import type { DeliveryStatus, PodType } from "@/lib/mken/ronaq-delivery-types";
import { useLanguage } from "@/context/LanguageContext";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { formatDateTime, formatNumber } from "@/lib/i18n/format";
import type { Locale } from "@/lib/i18n/config";
import type { TranslationKey } from "@/lib/i18n";

interface TrackingResponse {
  merchant: {
    slug: string;
    name: string;
    logo: string;
    whatsapp: string;
    phone: string;
  };
  orderId: string;
  status: DeliveryStatus;
  statusLabelAr: string;
  etaAt: string | null;
  estimatedMinutes: number | null;
  riderDisplayName: string | null;
  podConfirmed: boolean;
  podType: PodType | null;
  podCapturedAt: string | null;
  updatedAt: string;
  timeline: Array<{
    status: DeliveryStatus;
    statusLabelAr: string;
    occurredAt: string;
  }>;
}

const ORDERED_STEPS: Array<{ status: DeliveryStatus; key: TranslationKey }> = [
  { status: "created", key: "storefront.track.step.created" },
  { status: "rider_assigned", key: "storefront.track.step.rider_assigned" },
  { status: "picked_up", key: "storefront.track.step.picked_up" },
  { status: "en_route_dropoff", key: "storefront.track.step.en_route_dropoff" },
  { status: "delivered", key: "storefront.track.step.delivered" },
];

function formatTime(iso: string | null, locale: Locale): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return formatDateTime(d, locale);
}

function waHref(raw: string, inquiryText: string): string {
  let digits = (raw || "").replace(/\D/g, "");
  if (digits.startsWith("00966")) digits = digits.slice(2);
  else if (digits.startsWith("0")) digits = `966${digits.slice(1)}`;
  else if (digits.length === 9) digits = `966${digits}`;
  if (!digits) return "";
  return `https://wa.me/${digits}?text=${encodeURIComponent(inquiryText)}`;
}

export default function CustomerDeliveryTrackingPage() {
  const { locale, dir, t } = useLanguage();
  const params = useParams<{ token: string }>();
  const token = String(params?.token || "");

  const [data, setData] = useState<TrackingResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const fetchTracking = useCallback(async (signal?: AbortSignal) => {
    if (!token) return;
    try {
      const res = await fetch(`/api/public/delivery/track?token=${encodeURIComponent(token)}`, {
        cache: "no-store",
        signal,
      });
      const json = (await res.json()) as {
        success?: boolean;
        message?: string;
        tracking?: TrackingResponse;
      };
      if (!res.ok || !json.success || !json.tracking) {
        setData(null);
        setError(json.message || t("storefront.track.notFound"));
      } else {
        setError("");
        setData(json.tracking);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError(t("storefront.track.serverError"));
    } finally {
      setLoading(false);
    }
  }, [token, t]);

  const handleManualRefresh = () => {
    setLoading(true);
    void fetchTracking();
  };

  useEffect(() => {
    const controller = new AbortController();
    const initial = setTimeout(() => void fetchTracking(controller.signal), 0);
    const timer = setInterval(() => void fetchTracking(controller.signal), 30000);
    return () => {
      controller.abort();
      clearTimeout(initial);
      clearInterval(timer);
    };
  }, [fetchTracking]);

  if (loading && !data) {
    return (
      <div dir={dir} className="min-h-screen bg-slate-950 text-slate-200 flex items-center justify-center gap-2 p-6">
        <Loader2 className="w-5 h-5 animate-spin text-emerald-400" />
        <span className="text-sm font-bold">{t("storefront.track.loading")}</span>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div dir={dir} className="min-h-screen bg-slate-950 text-slate-200 flex items-center justify-center p-6">
        <div className="max-w-md w-full p-6 rounded-3xl bg-slate-900 border border-slate-800 text-center space-y-3">
          <div className="flex justify-end">
            <LanguageSwitcher variant="pill" />
          </div>
          <AlertTriangle className="w-10 h-10 text-amber-400 mx-auto" />
          <h1 className="text-lg font-extrabold text-white">{t("storefront.track.errorTitle")}</h1>
          <p className="text-xs text-slate-400">{error || t("storefront.track.errorFallback")}</p>
        </div>
      </div>
    );
  }

  const merchantWa = waHref(
    data.merchant.whatsapp || data.merchant.phone,
    t("storefront.track.waInquiry", { orderId: data.orderId })
  );
  const completedStatuses = new Set(data.timeline.map((item) => item.status));

  return (
    <div dir={dir} className="min-h-screen bg-slate-950 text-slate-100 py-8 px-4">
      <div className="max-w-xl mx-auto space-y-5">
        {/* Merchant Identity Header */}
        <header className="p-5 rounded-3xl bg-slate-900/90 border border-slate-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {data.merchant.logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={data.merchant.logo}
                alt={data.merchant.name}
                className="w-12 h-12 rounded-2xl object-cover border border-slate-700"
              />
            ) : (
              <div className="w-12 h-12 rounded-2xl bg-emerald-600/20 border border-emerald-500/40 flex items-center justify-center font-black text-emerald-300">
                {data.merchant.name.slice(0, 1)}
              </div>
            )}
            <div>
              <h1 className="text-base font-extrabold text-white">{data.merchant.name}</h1>
              <p className="text-xs text-slate-400 font-mono" dir="ltr">
                #{data.orderId}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <LanguageSwitcher variant="pill" />
            <button
              type="button"
              onClick={handleManualRefresh}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              {t("storefront.track.refresh")}
            </button>
          </div>
        </header>

        {/* Live Status & ETA Card */}
        <section className="p-6 rounded-3xl bg-slate-900/90 border border-emerald-500/30 space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs font-extrabold">
              <Bike className="w-4 h-4" />
              {data.statusLabelAr}
            </span>
            <span className="text-[11px] text-slate-400">
              {t("storefront.track.lastUpdated", { time: formatTime(data.updatedAt, locale) })}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-1">
              <div className="flex items-center gap-1.5 text-slate-400">
                <Clock className="w-3.5 h-3.5 text-amber-400" />
                <span>{t("storefront.track.etaTitle")}</span>
              </div>
              <p className="text-sm font-extrabold text-white">
                {data.etaAt
                  ? formatTime(data.etaAt, locale)
                  : data.estimatedMinutes
                    ? t("storefront.track.withinMinutes", {
                        minutes: formatNumber(data.estimatedMinutes, locale),
                      })
                    : t("storefront.track.updating")}
              </p>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-1">
              <div className="flex items-center gap-1.5 text-slate-400">
                <PackageCheck className="w-3.5 h-3.5 text-emerald-400" />
                <span>{t("storefront.track.riderTitle")}</span>
              </div>
              <p className="text-sm font-extrabold text-white">
                {data.riderDisplayName || t("storefront.track.assigningRider")}
              </p>
            </div>
          </div>

          {data.podConfirmed && (
            <div className="p-3.5 rounded-2xl bg-emerald-950/40 border border-emerald-700/50 flex items-center gap-2 text-xs text-emerald-200 font-bold">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                {t("storefront.track.podConfirmed")}
                {data.podType ? ` (${data.podType.toUpperCase()})` : ""}
                {data.podCapturedAt ? ` · ${formatTime(data.podCapturedAt, locale)}` : ""}
              </span>
            </div>
          )}
        </section>

        {/* Progress Steps */}
        <section className="p-6 rounded-3xl bg-slate-900/90 border border-slate-800 space-y-4">
          <h2 className="text-sm font-extrabold text-white">{t("storefront.track.stepsTitle")}</h2>
          <ol className="space-y-3">
            {ORDERED_STEPS.map((step) => {
              const done = completedStatuses.has(step.status) || data.status === step.status;
              const ev = data.timeline.find((item) => item.status === step.status);
              return (
                <li
                  key={step.status}
                  className={`flex items-center justify-between p-3 rounded-2xl border text-xs ${
                    done
                      ? "bg-emerald-950/30 border-emerald-700/40 text-emerald-100"
                      : "bg-slate-950/40 border-slate-800/80 text-slate-500"
                  }`}
                >
                  <div className="flex items-center gap-2.5 font-bold">
                    <CheckCircle2
                      className={`w-4 h-4 ${done ? "text-emerald-400" : "text-slate-700"}`}
                    />
                    <span>{t(step.key)}</span>
                  </div>
                  <span className="text-[11px]">{ev ? formatTime(ev.occurredAt, locale) : "—"}</span>
                </li>
              );
            })}
          </ol>
        </section>

        {/* Merchant Contact CTA */}
        {merchantWa && (
          <a
            href={merchantWa}
            target="_blank"
            rel="noreferrer"
            className="w-full py-3.5 px-5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-sm flex items-center justify-center gap-2 transition-colors"
          >
            <MessageCircle className="w-4 h-4" />
            <span>{t("storefront.track.contactWhatsapp", { name: data.merchant.name })}</span>
          </a>
        )}
      </div>
    </div>
  );
}
