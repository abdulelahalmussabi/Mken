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
  Clock,
  FileText,
  Loader2,
  ShieldCheck,
} from "lucide-react";
import { riyadhDateOffset } from "@/lib/calendar/riyadh-date";
import {
  LODGING_TYPE_LABELS_AR,
  LODGING_TYPE_LABELS_EN,
  PRIVATE_HOSPITALITY_BOOKING_NOTE_AR,
  type LodgingType,
  type NightlyBookingConfirmationSummary,
  type NightlyHospitalityPolicies,
} from "@/lib/calendar/types";

interface PublicUnitBookingInfo {
  resourceSlug: string;
  unitName?: string;
  tradeNameAr?: string;
  tradeNameEn?: string;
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
  subtotal?: number | null;
  vatRegistered?: boolean;
  pricesIncludeVat?: boolean;
  vatRate?: number;
  vatPercent?: number;
  vatAmount?: number | null;
  totalInclVat?: number | null;
  currency?: string;
  policies?: NightlyHospitalityPolicies;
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
  const [confirmation, setConfirmation] = useState<NightlyBookingConfirmationSummary | null>(null);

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
      if (data.confirmation) {
        setConfirmation(data.confirmation as NightlyBookingConfirmationSummary);
      } else {
        const lType: LodgingType = unitInfo?.lodgingType || "unset";
        setConfirmation({
          bookingId: String(data.bookingId || ""),
          source: data.source === "referral" ? "referral" : "direct",
          referralCode: data.referralCode || null,
          tradeNameAr: unitInfo?.tradeNameAr || tenant,
          tradeNameEn: unitInfo?.tradeNameEn || unitInfo?.tradeNameAr || tenant,
          unitName: unitInfo?.unitName || resource,
          licenseNumber: unitInfo?.licenseNumber || null,
          classificationAr: unitInfo?.classification || LODGING_TYPE_LABELS_AR[lType],
          classificationEn: unitInfo?.classification || LODGING_TYPE_LABELS_EN[lType],
          checkinDate: checkin,
          checkoutDate: checkout,
          nights: unitInfo?.nights || 1,
          currency: unitInfo?.currency || "SAR",
          vatRegistered: Boolean(unitInfo?.vatRegistered),
          pricesIncludeVat: unitInfo?.pricesIncludeVat !== false,
          vatRate: unitInfo?.vatRegistered ? 0.15 : 0,
          vatPercent: unitInfo?.vatRegistered ? 15 : 0,
          subtotal: unitInfo?.subtotal ?? null,
          vatAmount: unitInfo?.vatAmount ?? null,
          totalInclVat: unitInfo?.totalInclVat ?? null,
          policies: unitInfo?.policies || {
            cancellationPolicyAr:
              "إلغاء مجاني قبل 24 ساعة من موعد تسجيل الدخول مع استرداد كامل المبلغ؛ بعد ذلك يُخصم رسم ليلة واحدة.",
            cancellationPolicyEn:
              "Free cancellation up to 24 hours before check-in with a full refund; thereafter, one night's charge applies.",
            checkinTime: "15:00",
            checkoutTime: "12:00",
            checkinTimeAr: "3:00 مساءً (15:00)",
            checkinTimeEn: "3:00 PM (15:00)",
            checkoutTimeAr: "12:00 ظهراً (12:00)",
            checkoutTimeEn: "12:00 PM (12:00)",
          },
        });
      }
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
          {unitInfo?.tradeNameAr ? (
            <div className="text-xs text-slate-300">
              <span>{unitInfo.tradeNameAr}</span>
              {unitInfo.tradeNameEn && unitInfo.tradeNameEn !== unitInfo.tradeNameAr ? (
                <span className="text-slate-400"> • {unitInfo.tradeNameEn}</span>
              ) : null}
            </div>
          ) : null}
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

        {/* Price (incl. 15% VAT) + Ministry of Tourism License Number & Classification Card */}
        <section
          aria-label="السعر وبيانات الترخيص السياحي"
          className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 space-y-3"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <div className="text-xs text-slate-400">
                {unitInfo?.vatRegistered
                  ? "السعر الإجمالي شامل ضريبة القيمة المضافة 15%"
                  : "السعر الإجمالي"}
              </div>
              {loadingUnit && !unitInfo ? (
                <div className="text-sm text-slate-400 inline-flex items-center gap-1.5 mt-0.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>جاري تحميل تفاصيل الوحدة...</span>
                </div>
              ) : unitInfo?.totalInclVat !== null && unitInfo?.totalInclVat !== undefined ? (
                <div className="space-y-0.5">
                  <div className="text-xl font-bold text-white">
                    {unitInfo.totalInclVat.toFixed(2)} {unitInfo.currency || "SAR"}{" "}
                    <span className="text-xs font-normal text-slate-400">
                      ({unitInfo.nights} {unitInfo.nights === 1 ? "ليلة" : "ليالٍ"}
                      {unitInfo.vatRegistered ? " — شامل ضريبة 15%" : ""})
                    </span>
                  </div>
                  {unitInfo.vatRegistered &&
                  unitInfo.subtotal !== null &&
                  unitInfo.subtotal !== undefined &&
                  unitInfo.vatAmount !== null &&
                  unitInfo.vatAmount !== undefined ? (
                    <div className="text-[11px] text-slate-400">
                      المبلغ قبل الضريبة: {unitInfo.subtotal.toFixed(2)} {unitInfo.currency || "SAR"} + ضريبة القيمة المضافة (15%): {unitInfo.vatAmount.toFixed(2)} {unitInfo.currency || "SAR"}
                    </div>
                  ) : null}
                </div>
              ) : unitInfo?.nightlyRate !== null && unitInfo?.nightlyRate !== undefined ? (
                <div className="text-xl font-bold text-white">
                  {unitInfo.nightlyRate.toFixed(2)} {unitInfo.currency || "SAR"}{" "}
                  <span className="text-xs font-normal text-slate-400">
                    {unitInfo.vatRegistered
                      ? unitInfo.pricesIncludeVat === false
                        ? "/ ليلة (+ 15% ضريبة القيمة المضافة)"
                        : "/ ليلة (شامل ضريبة القيمة المضافة 15%)"
                      : "/ ليلة"}
                  </span>
                </div>
              ) : (
                <div className="text-sm font-medium text-slate-300">
                  {unitInfo?.vatRegistered
                    ? "يُحدَّد السعر حسب التواريخ المختارة (شامل ضريبة القيمة المضافة 15%)"
                    : "يُحدَّد السعر حسب التواريخ المختارة"}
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
          <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-6 space-y-5">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-emerald-300 font-bold text-lg">
                <CheckCircle2 className="w-6 h-6" />
                <span>تأكيد الحجز / Booking Confirmation</span>
              </div>
              <p className="text-xs text-slate-300">
                رقم المرجع / Booking Reference:{" "}
                <span className="font-mono text-white">{confirmation.bookingId}</span>
              </p>
            </div>

            {/* Bilingual (AR + EN) Compliance Details */}
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs border-t border-emerald-500/20 pt-4">
              <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-3 space-y-0.5">
                <dt className="text-slate-400">الاسم التجاري / Trade Name</dt>
                <dd className="font-semibold text-white">{confirmation.tradeNameAr}</dd>
                {confirmation.tradeNameEn !== confirmation.tradeNameAr ? (
                  <dd dir="ltr" className="text-slate-300 text-left">{confirmation.tradeNameEn}</dd>
                ) : null}
              </div>

              <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-3 space-y-0.5">
                <dt className="text-slate-400">رقم الترخيص / License Number</dt>
                <dd className="font-mono font-semibold text-white">
                  {confirmation.licenseNumber || "—"}
                </dd>
              </div>

              <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-3 space-y-0.5">
                <dt className="text-slate-400">التصنيف / Classification</dt>
                <dd className="font-semibold text-white">{confirmation.classificationAr}</dd>
                <dd dir="ltr" className="text-slate-300 text-left">{confirmation.classificationEn}</dd>
              </div>

              <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-3 space-y-0.5">
                <dt className="text-slate-400">تواريخ الإقامة / Stay Dates</dt>
                <dd className="font-mono font-semibold text-white">
                  {confirmation.checkinDate} → {confirmation.checkoutDate}
                </dd>
                <dd className="text-slate-300">
                  {confirmation.nights} {confirmation.nights === 1 ? "ليلة" : "ليالٍ"} / {confirmation.nights}{" "}
                  {confirmation.nights === 1 ? "night" : "nights"}
                </dd>
              </div>

              <div className="sm:col-span-2 rounded-xl bg-slate-950/60 border border-slate-800 p-3 space-y-1">
                <dt className="text-slate-400">
                  {confirmation.vatRegistered
                    ? "الإجمالي شامل ضريبة القيمة المضافة 15% / Total incl. 15% VAT"
                    : "الإجمالي / Total"}
                </dt>
                {confirmation.totalInclVat !== null ? (
                  <>
                    <dd className="text-base font-bold text-emerald-300">
                      {confirmation.totalInclVat.toFixed(2)} {confirmation.currency}
                    </dd>
                    {confirmation.vatRegistered &&
                    confirmation.subtotal !== null &&
                    confirmation.vatAmount !== null ? (
                      <dd className="text-[11px] text-slate-400">
                        المبلغ قبل الضريبة / Subtotal: {confirmation.subtotal.toFixed(2)} {confirmation.currency} •
                        ضريبة القيمة المضافة 15% / 15% VAT: {confirmation.vatAmount.toFixed(2)} {confirmation.currency}
                      </dd>
                    ) : null}
                  </>
                ) : (
                  <>
                    <dd className="font-semibold text-white">
                      {confirmation.vatRegistered
                        ? "يُحدَّد عند التأكيد (شامل ضريبة القيمة المضافة 15%)"
                        : "يُحدَّد عند التأكيد"}
                    </dd>
                    <dd dir="ltr" className="text-slate-300 text-left">
                      {confirmation.vatRegistered
                        ? "Confirmed by property (inclusive of 15% VAT)"
                        : "Confirmed by property"}
                    </dd>
                  </>
                )}
              </div>

              <div className="sm:col-span-2 rounded-xl bg-slate-950/60 border border-slate-800 p-3 space-y-1.5">
                <dt className="text-slate-400">
                  أوقات تسجيل الدخول والمغادرة / Check-in &amp; Check-out Times
                </dt>
                <dd className="text-slate-100">
                  تسجيل الدخول: {confirmation.policies.checkinTimeAr} • تسجيل المغادرة:{" "}
                  {confirmation.policies.checkoutTimeAr}
                </dd>
                <dd dir="ltr" className="text-slate-300 text-left">
                  Check-in: {confirmation.policies.checkinTimeEn} • Check-out:{" "}
                  {confirmation.policies.checkoutTimeEn}
                </dd>
              </div>

              <div className="sm:col-span-2 rounded-xl bg-slate-950/60 border border-slate-800 p-3 space-y-1.5">
                <dt className="text-slate-400">
                  سياسة الإلغاء والاسترداد / Cancellation &amp; Refund Policy
                </dt>
                <dd className="text-slate-100">{confirmation.policies.cancellationPolicyAr}</dd>
                <dd dir="ltr" className="text-slate-300 text-left">
                  {confirmation.policies.cancellationPolicyEn}
                </dd>
              </div>
            </dl>

            <p className="text-xs text-slate-400">
              المصدر / Source: {confirmation.source === "referral" ? "إحالة مباشرة / Referral" : "حجز مباشر / Direct"}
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
        ) : loadingUnit ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-8 flex items-center justify-center gap-2 text-sm text-slate-300">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>جاري التحقق من التوافر وتفاصيل الوحدة...</span>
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

            {/* Pre-Payment Disclosure: Cancellation/Refund & Check-in/Check-out Policies (AR + EN) */}
            {unitInfo?.policies ? (
              <section
                aria-label="سياسة الإلغاء وأوقات الدخول والمغادرة قبل الدفع"
                className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-3.5 space-y-2.5 text-xs"
              >
                <div className="font-semibold text-sky-200 flex items-center gap-1.5">
                  <FileText className="w-4 h-4" />
                  <span>السياسات قبل الدفع وتأكيد الحجز / Policies Before Payment</span>
                </div>
                <div className="space-y-1 text-slate-200">
                  <div className="inline-flex items-center gap-1.5 font-medium text-slate-100">
                    <Clock className="w-3.5 h-3.5 text-sky-400" />
                    <span>أوقات تسجيل الدخول والمغادرة / Check-in &amp; Check-out:</span>
                  </div>
                  <p>
                    الدخول: {unitInfo.policies.checkinTimeAr} • المغادرة: {unitInfo.policies.checkoutTimeAr}
                  </p>
                  <p dir="ltr" className="text-slate-400 text-left">
                    Check-in: {unitInfo.policies.checkinTimeEn} • Check-out: {unitInfo.policies.checkoutTimeEn}
                  </p>
                </div>
                <div className="space-y-1 text-slate-200 border-t border-slate-800 pt-2">
                  <div className="font-medium text-slate-100">
                    سياسة الإلغاء والاسترداد / Cancellation &amp; Refund Policy:
                  </div>
                  <p>{unitInfo.policies.cancellationPolicyAr}</p>
                  <p dir="ltr" className="text-slate-400 text-left">
                    {unitInfo.policies.cancellationPolicyEn}
                  </p>
                </div>
              </section>
            ) : null}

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
