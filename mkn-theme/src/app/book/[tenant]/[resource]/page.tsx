"use client";

import React, { Suspense, useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import Link from "next/link";
import type { Route } from "next";
import {
  AlertTriangle,
  Award,
  CalendarDays,
  CheckCircle2,
  Loader2,
  ShieldCheck,
} from "lucide-react";
import { riyadhDateOffset } from "@/lib/calendar/riyadh-date";
import {
  LODGING_TYPE_LABELS_AR,
  PRIVATE_HOSPITALITY_BOOKING_NOTE_AR,
  type LodgingType,
} from "@/lib/calendar/types";

interface PublicUnitBookingInfo {
  resourceSlug: string;
  unitName?: string;
  available: boolean;
  nights: number;
  lodgingType?: LodgingType;
  licenseNumber?: string | null;
  classification?: string | null;
  directBookingAllowed?: boolean;
  onlinePaymentAllowed?: boolean;
  bookingGateReason?: string;
  bookingGateMessage?: string | null;
  nightlyRate?: number | null;
  totalPrice?: number | null;
  currency?: string;
}

function defaultDateOffset(days: number): string {
  return riyadhDateOffset(days);
}

function UnitDirectBookingContent() {
  const params = useParams<{ tenant: string; resource: string }>();
  const searchParams = useSearchParams();

  const tenant = String(params?.tenant || "").trim().toLowerCase();
  const resource = String(params?.resource || "").trim().toLowerCase();
  const rawRef = (searchParams.get("ref") || "").trim().toLowerCase();
  const safeRef = /^[a-z0-9_-]{2,64}$/.test(rawRef) ? rawRef : "";

  const [checkin, setCheckin] = useState(
    () => searchParams.get("checkin") || defaultDateOffset(1)
  );
  const [checkout, setCheckout] = useState(
    () => searchParams.get("checkout") || defaultDateOffset(2)
  );
  const [guests, setGuests] = useState(() => searchParams.get("guests") || "1");
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [marketingOptIn, setMarketingOptIn] = useState(false);

  const [unitInfo, setUnitInfo] = useState<PublicUnitBookingInfo | null>(null);
  const [loadingUnit, setLoadingUnit] = useState(true);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState<{
    bookingId: string;
    source: string;
    referralCode: string | null;
  } | null>(null);

  useEffect(() => {
    if (!tenant || !resource || !checkin || !checkout) return;
    let cancelled = false;
    const qs = new URLSearchParams({
      checkin,
      checkout,
      guests: String(Math.max(1, Number(guests) || 1)),
    });
    const load = async () => {
      try {
        const res = await fetch(
          `/api/public/availability/${encodeURIComponent(tenant)}/${encodeURIComponent(resource)}?${qs.toString()}`
        );
        if (!res.ok) return;
        const data = (await res.json()) as PublicUnitBookingInfo;
        if (!cancelled && data) setUnitInfo(data);
      } catch {
        /* keep previous state if transient network issue */
      } finally {
        if (!cancelled) setLoadingUnit(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [tenant, resource, checkin, checkout, guests]);

  const isPrivateHospitality = unitInfo?.lodgingType === "private_hospitality";
  const directBookingBlocked = unitInfo !== null && unitInfo.directBookingAllowed === false;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (directBookingBlocked) {
      setError(
        unitInfo?.bookingGateMessage ||
          (isPrivateHospitality
            ? PRIVATE_HOSPITALITY_BOOKING_NOTE_AR
            : "الحجز المباشر غير متاح لهذه الوحدة حالياً")
      );
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/public/calendar/nightly-book", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenant,
          resource,
          checkin,
          checkout,
          guests: Math.max(1, Number(guests) || 1),
          customerName,
          customerEmail,
          customerPhone: customerPhone || null,
          ref: safeRef || null,
          marketingOptIn,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.message || "تعذّر إتمام الحجز المباشر");
        return;
      }
      setConfirmation({
        bookingId: data.bookingId,
        source: data.source,
        referralCode: data.referralCode || null,
      });
    } catch {
      setError("تعذّر الاتصال بالخادم");
    } finally {
      setBusy(false);
    }
  };

  const availabilityHref = `/book/${encodeURIComponent(tenant)}/availability/${encodeURIComponent(resource)}` as Route;

  return (
    <div dir="rtl" className="min-h-screen bg-slate-950 text-slate-100 p-4 sm:p-8">
      <div className="max-w-xl mx-auto space-y-6">
        <header className="space-y-2">
          <div className="inline-flex items-center gap-2 text-xs text-emerald-400">
            <ShieldCheck className="w-4 h-4" />
            <span>
              {isPrivateHospitality
                ? PRIVATE_HOSPITALITY_BOOKING_NOTE_AR
                : "حجز مباشر مع المنشأة دون عمولة منصات"}
            </span>
          </div>
          <h1 className="text-2xl font-bold text-white">
            {unitInfo?.unitName || "حجز الوحدة مباشرة"}
          </h1>
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>رمز الوحدة: {resource}</span>
            <Link href={availabilityHref} className="text-sky-400 hover:underline inline-flex items-center gap-1">
              <CalendarDays className="w-3.5 h-3.5" />
              <span>فحص التوافر</span>
            </Link>
          </div>
          {safeRef ? (
            <p className="text-xs text-sky-300 bg-sky-500/10 border border-sky-500/30 rounded-lg px-3 py-2">
              سيتم نسب الحجز المباشر لرابط الإحالة: <span className="font-mono">{safeRef}</span>
            </p>
          ) : null}
        </header>

        {/* Price + Ministry of Tourism License Number & Classification Card */}
        <section
          aria-label="السعر وبيانات الترخيص السياحي"
          className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 space-y-3"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <div className="text-xs text-slate-400">السعر</div>
              {loadingUnit && !unitInfo ? (
                <div className="text-sm text-slate-400 inline-flex items-center gap-1.5 mt-0.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>جاري تحميل تفاصيل الوحدة...</span>
                </div>
              ) : unitInfo?.totalPrice !== null && unitInfo?.totalPrice !== undefined ? (
                <div className="text-xl font-bold text-white">
                  {unitInfo.totalPrice} {unitInfo.currency || "SAR"}{" "}
                  <span className="text-xs font-normal text-slate-400">
                    ({unitInfo.nights} {unitInfo.nights === 1 ? "ليلة" : "ليالٍ"})
                  </span>
                </div>
              ) : unitInfo?.nightlyRate !== null && unitInfo?.nightlyRate !== undefined ? (
                <div className="text-xl font-bold text-white">
                  {unitInfo.nightlyRate} {unitInfo.currency || "SAR"}{" "}
                  <span className="text-xs font-normal text-slate-400">/ ليلة</span>
                </div>
              ) : (
                <div className="text-sm font-medium text-slate-300">
                  يُحدَّد السعر حسب التواريخ المختارة
                </div>
              )}
            </div>

            {unitInfo?.lodgingType && unitInfo.lodgingType !== "unset" ? (
              <span className="text-xs px-2.5 py-1 rounded-full bg-slate-800 border border-slate-700 text-slate-200">
                {LODGING_TYPE_LABELS_AR[unitInfo.lodgingType]}
              </span>
            ) : null}
          </div>

          {(unitInfo?.licenseNumber || unitInfo?.classification) ? (
            <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-800 text-xs text-slate-300">
              {unitInfo.licenseNumber ? (
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                  <span>رقم ترخيص وزارة السياحة:</span>
                  <strong className="font-mono text-white">{unitInfo.licenseNumber}</strong>
                </span>
              ) : null}
              {unitInfo.classification ? (
                <span className="inline-flex items-center gap-1.5">
                  <Award className="w-3.5 h-3.5 text-amber-400" />
                  <span>التصنيف:</span>
                  <strong className="text-white">{unitInfo.classification}</strong>
                </span>
              ) : null}
            </div>
          ) : null}
        </section>

        {confirmation ? (
          <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-6 space-y-3">
            <div className="flex items-center gap-2 text-emerald-300 font-bold text-lg">
              <CheckCircle2 className="w-6 h-6" />
              <span>تم تسجيل طلب الحجز المباشر بنجاح</span>
            </div>
            <p className="text-sm text-slate-200">
              رقم المرجع: <span className="font-mono">{confirmation.bookingId}</span>
            </p>
            <p className="text-xs text-slate-400">
              المصدر: {confirmation.source === "referral" ? "إحالة مباشرة" : "حجز مباشر"}
              {confirmation.referralCode ? ` (${confirmation.referralCode})` : ""}
            </p>
          </div>
        ) : directBookingBlocked ? (
          <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-6 space-y-3">
            <div className="flex items-center gap-2 text-amber-300 font-bold text-base">
              <AlertTriangle className="w-5 h-5" />
              <span>
                {isPrivateHospitality
                  ? PRIVATE_HOSPITALITY_BOOKING_NOTE_AR
                  : "الحجز المباشر غير متاح حالياً"}
              </span>
            </div>
            <p className="text-sm text-slate-200">
              {isPrivateHospitality
                ? "وفق ضوابط وزارة السياحة لوحدات الإيواء الخاص، لا يتوفر الحجز المباشر أو الدفع الإلكتروني عبر الموقع، ويتم الحجز من خلال المنصات المرخّصة مع استمرار مزامنة التوافر عبر iCal."
                : unitInfo?.bookingGateMessage || "يرجى مراجعة المنشأة للتحقق من حالة الترخيص السياحي."}
            </p>
            <Link
              href={availabilityHref}
              className="inline-flex items-center gap-1.5 text-xs text-sky-300 hover:underline"
            >
              <CalendarDays className="w-4 h-4" />
              <span>العودة لصفحة فحص التوافر</span>
            </Link>
          </div>
        ) : (
          <form
            onSubmit={handleSubmit}
            className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block space-y-1 text-sm">
                <span className="text-slate-300">تاريخ الوصول</span>
                <input
                  type="date"
                  value={checkin}
                  onChange={(e) => setCheckin(e.target.value)}
                  required
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-slate-100"
                />
              </label>
              <label className="block space-y-1 text-sm">
                <span className="text-slate-300">تاريخ المغادرة</span>
                <input
                  type="date"
                  value={checkout}
                  onChange={(e) => setCheckout(e.target.value)}
                  required
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-slate-100"
                />
              </label>
            </div>

            <label className="block space-y-1 text-sm">
              <span className="text-slate-300">عدد الضيوف</span>
              <input
                type="number"
                min={1}
                max={50}
                value={guests}
                onChange={(e) => setGuests(e.target.value)}
                required
                className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-slate-100"
              />
            </label>

            <label className="block space-y-1 text-sm">
              <span className="text-slate-300">الاسم الكامل</span>
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                required
                className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-slate-100"
              />
            </label>

            <label className="block space-y-1 text-sm">
              <span className="text-slate-300">البريد الإلكتروني</span>
              <input
                type="email"
                value={customerEmail}
                onChange={(e) => setCustomerEmail(e.target.value)}
                required
                className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-slate-100"
              />
            </label>

            <label className="block space-y-1 text-sm">
              <span className="text-slate-300">رقم الجوال (اختياري)</span>
              <input
                type="tel"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-slate-100"
              />
            </label>

            <label className="flex items-start gap-2.5 text-xs text-slate-300 pt-1">
              <input
                type="checkbox"
                checked={marketingOptIn}
                onChange={(e) => setMarketingOptIn(e.target.checked)}
                className="mt-0.5 rounded border-slate-600 bg-slate-950"
              />
              <span>
                أوافق اختيارياً على استلام متابعة تسويقية من المنشأة فقط (وفق نظام حماية البيانات الشخصية PDPL، ويمكنني الإلغاء في أي وقت).
              </span>
            </label>

            {error ? (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-200">
                {error}
              </div>
            ) : null}

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 font-semibold py-2.5 flex items-center justify-center gap-2 transition"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              <span>تأكيد الحجز المباشر</span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

export default function UnitDirectBookingPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-950 text-slate-300 flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin" />
        </div>
      }
    >
      <UnitDirectBookingContent />
    </Suspense>
  );
}
