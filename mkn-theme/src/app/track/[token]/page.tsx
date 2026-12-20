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

const ORDERED_STEPS: Array<{ status: DeliveryStatus; label: string }> = [
  { status: "created", label: "تم إنشاء الطلب" },
  { status: "rider_assigned", label: "تعيين المندوب" },
  { status: "picked_up", label: "استلام الطلب من المتجر" },
  { status: "en_route_dropoff", label: "في الطريق إليك" },
  { status: "delivered", label: "تم التسليم" },
];

function formatTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("ar-SA", {
    hour: "2-digit",
    minute: "2-digit",
    day: "numeric",
    month: "short",
  });
}

function waHref(raw: string, orderId: string): string {
  let digits = (raw || "").replace(/\D/g, "");
  if (digits.startsWith("00966")) digits = digits.slice(2);
  else if (digits.startsWith("0")) digits = `966${digits.slice(1)}`;
  else if (digits.length === 9) digits = `966${digits}`;
  if (!digits) return "";
  return `https://wa.me/${digits}?text=${encodeURIComponent(`مرحباً، أستفسر عن توصيل طلبي #${orderId}`)}`;
}

export default function CustomerDeliveryTrackingPage() {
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
        setError(json.message || "تعذّر العثور على بيانات التتبع");
      } else {
        setError("");
        setData(json.tracking);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError("تعذّر الاتصال بالخادم");
    } finally {
      setLoading(false);
    }
  }, [token]);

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
      <div dir="rtl" className="min-h-screen bg-slate-950 text-slate-200 flex items-center justify-center gap-2 p-6">
        <Loader2 className="w-5 h-5 animate-spin text-emerald-400" />
        <span className="text-sm font-bold">جاري تحميل حالة التوصيل...</span>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div dir="rtl" className="min-h-screen bg-slate-950 text-slate-200 flex items-center justify-center p-6">
        <div className="max-w-md w-full p-6 rounded-3xl bg-slate-900 border border-slate-800 text-center space-y-3">
          <AlertTriangle className="w-10 h-10 text-amber-400 mx-auto" />
          <h1 className="text-lg font-extrabold text-white">تعذّر فتح رابط التتبع</h1>
          <p className="text-xs text-slate-400">{error || "رابط التتبع غير صالح أو منتهي الصلاحية"}</p>
        </div>
      </div>
    );
  }

  const merchantWa = waHref(data.merchant.whatsapp || data.merchant.phone, data.orderId);
  const completedStatuses = new Set(data.timeline.map((t) => t.status));

  return (
    <div dir="rtl" className="min-h-screen bg-slate-950 text-slate-100 py-8 px-4">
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

          <button
            type="button"
            onClick={handleManualRefresh}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            تحديث
          </button>
        </header>

        {/* Live Status & ETA Card */}
        <section className="p-6 rounded-3xl bg-slate-900/90 border border-emerald-500/30 space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs font-extrabold">
              <Bike className="w-4 h-4" />
              {data.statusLabelAr}
            </span>
            <span className="text-[11px] text-slate-400">
              آخر تحديث: {formatTime(data.updatedAt)}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-1">
              <div className="flex items-center gap-1.5 text-slate-400">
                <Clock className="w-3.5 h-3.5 text-amber-400" />
                <span>الوقت المتوقع للوصول (ETA)</span>
              </div>
              <p className="text-sm font-extrabold text-white">
                {data.etaAt
                  ? formatTime(data.etaAt)
                  : data.estimatedMinutes
                    ? `خلال ${data.estimatedMinutes} دقيقة`
                    : "قيد التحديث"}
              </p>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-1">
              <div className="flex items-center gap-1.5 text-slate-400">
                <PackageCheck className="w-3.5 h-3.5 text-emerald-400" />
                <span>المندوب</span>
              </div>
              <p className="text-sm font-extrabold text-white">
                {data.riderDisplayName || "جاري التعيين"}
              </p>
            </div>
          </div>

          {data.podConfirmed && (
            <div className="p-3.5 rounded-2xl bg-emerald-950/40 border border-emerald-700/50 flex items-center gap-2 text-xs text-emerald-200 font-bold">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                تم تأكيد التسليم
                {data.podType ? ` (${data.podType.toUpperCase()})` : ""}
                {data.podCapturedAt ? ` · ${formatTime(data.podCapturedAt)}` : ""}
              </span>
            </div>
          )}
        </section>

        {/* Progress Steps */}
        <section className="p-6 rounded-3xl bg-slate-900/90 border border-slate-800 space-y-4">
          <h2 className="text-sm font-extrabold text-white">مراحل التوصيل</h2>
          <ol className="space-y-3">
            {ORDERED_STEPS.map((step) => {
              const done = completedStatuses.has(step.status) || data.status === step.status;
              const ev = data.timeline.find((t) => t.status === step.status);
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
                    <span>{step.label}</span>
                  </div>
                  <span className="text-[11px]">{ev ? formatTime(ev.occurredAt) : "—"}</span>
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
            <span>تواصل مع {data.merchant.name} عبر واتساب</span>
          </a>
        )}
      </div>
    </div>
  );
}
