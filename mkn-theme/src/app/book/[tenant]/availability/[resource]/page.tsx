"use client";

import React, { Suspense, useCallback, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import Link from "next/link";
import type { Route } from "next";
import { CalendarDays, CheckCircle2, Clock, Loader2, Users, XCircle } from "lucide-react";
import { riyadhDateOffset } from "@/lib/calendar/riyadh-date";

interface PublicAvailabilityPayload {
  resourceSlug: string;
  unitName?: string;
  available: boolean;
  nights: number;
  minStay: number;
  maxStay: number | null;
  closedToArrival: boolean;
  closedToDeparture: boolean;
  stopSell: boolean;
  lastSyncAt: string | null;
  lodgingType?: string;
  licenseNumber?: string | null;
  classification?: string | null;
  directBookingAllowed?: boolean;
  onlinePaymentAllowed?: boolean;
  bookingGateMessage?: string | null;
}

function defaultDateOffset(days: number): string {
  return riyadhDateOffset(days);
}

function UnitAvailabilityContent() {
  const params = useParams<{ tenant: string; resource: string }>();
  const searchParams = useSearchParams();

  const tenant = String(params?.tenant || "").trim().toLowerCase();
  const resource = String(params?.resource || "").trim().toLowerCase();
  const refCode = (searchParams.get("ref") || "").trim().toLowerCase();

  const [checkin, setCheckin] = useState(
    () => searchParams.get("checkin") || defaultDateOffset(1)
  );
  const [checkout, setCheckout] = useState(
    () => searchParams.get("checkout") || defaultDateOffset(2)
  );
  const [guests, setGuests] = useState(() => searchParams.get("guests") || "1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<PublicAvailabilityPayload | null>(null);

  const handleCheck = useCallback(
    async (e?: React.FormEvent) => {
      if (e) e.preventDefault();
      if (!tenant || !resource) return;
      setBusy(true);
      setError("");
      try {
        const qs = new URLSearchParams({
          checkin,
          checkout,
          guests: String(Math.max(1, Number(guests) || 1)),
        });
        const res = await fetch(
          `/api/public/availability/${encodeURIComponent(tenant)}/${encodeURIComponent(resource)}?${qs.toString()}`
        );
        if (res.status === 404) {
          setResult(null);
          setError("الوحدة غير موجودة أو غير مفعّلة حالياً");
          return;
        }
        if (res.status === 429) {
          setResult(null);
          setError("تم تجاوز حد الاستعلام المؤقت، يرجى المحاولة بعد دقيقة");
          return;
        }
        if (!res.ok) {
          setResult(null);
          setError("يرجى التحقق من تواريخ الوصول والمغادرة وعدد الضيوف");
          return;
        }
        const data = (await res.json()) as PublicAvailabilityPayload;
        setResult(data);
      } catch {
        setError("تعذّر الاتصال بالخادم");
      } finally {
        setBusy(false);
      }
    },
    [tenant, resource, checkin, checkout, guests]
  );

  const directBookQuery = new URLSearchParams({ checkin, checkout, guests });
  if (refCode) directBookQuery.set("ref", refCode);
  const directBookHref =
    `/book/${encodeURIComponent(tenant)}/${encodeURIComponent(resource)}?${directBookQuery.toString()}` as Route;

  return (
    <div dir="rtl" className="min-h-screen bg-slate-950 text-slate-100 p-4 sm:p-8">
      <div className="max-w-xl mx-auto space-y-6">
        <header className="space-y-2">
          <div className="inline-flex items-center gap-2 text-xs text-sky-400">
            <CalendarDays className="w-4 h-4" />
            <span>استعلام التوافر المباشر</span>
          </div>
          <h1 className="text-2xl font-bold text-white">التحقق من توافر الوحدة</h1>
          <p className="text-sm text-slate-400">
            اختر تواريخ الوصول والمغادرة للتحقق من التوافر الفوري والحجز المباشر مع المنشأة دون عمولة منصات خارجية.
          </p>
        </header>

        <form
          onSubmit={handleCheck}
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
            <span className="inline-flex items-center gap-1.5 text-slate-300">
              <Users className="w-4 h-4" /> عدد الضيوف
            </span>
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

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 font-semibold py-2.5 flex items-center justify-center gap-2 transition"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
            <span>فحص التوافر</span>
          </button>
        </form>

        {error ? (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200">
            {error}
          </div>
        ) : null}

        {result ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5 space-y-4">
            <div className="flex items-center gap-2.5">
              {result.available ? (
                <CheckCircle2 className="w-6 h-6 text-emerald-400" />
              ) : (
                <XCircle className="w-6 h-6 text-rose-400" />
              )}
              <div>
                <h2 className="font-bold text-lg text-white">
                  {result.available ? "الوحدة متاحة للتواريخ المختارة" : "الوحدة غير متاحة للتواريخ المختارة"}
                </h2>
                <p className="text-xs text-slate-400">عدد الليالي: {result.nights}</p>
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-3 text-xs text-slate-300 border-t border-slate-800 pt-3">
              <div>
                <dt className="text-slate-500">الحد الأدنى للإقامة</dt>
                <dd className="font-medium">{result.minStay} ليلة</dd>
              </div>
              <div>
                <dt className="text-slate-500">الحد الأقصى للإقامة</dt>
                <dd className="font-medium">
                  {result.maxStay !== null ? `${result.maxStay} ليلة` : "غير محدد"}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">قيود الوصول / المغادرة</dt>
                <dd className="font-medium">
                  {result.closedToArrival
                    ? "مغلق للوصول"
                    : result.closedToDeparture
                      ? "مغلق للمغادرة"
                      : result.stopSell
                        ? "موقوف مؤقتاً"
                        : "لا توجد قيود"}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 inline-flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" /> آخر مزامنة تقويم
                </dt>
                <dd className="font-medium">
                  {result.lastSyncAt
                    ? new Date(result.lastSyncAt).toLocaleString("ar-SA")
                    : "مباشر من تقويم المنشأة"}
                </dd>
              </div>
            </dl>

            {result.licenseNumber || result.classification ? (
              <div className="flex flex-wrap gap-3 text-xs text-slate-300 border-t border-slate-800 pt-3">
                {result.licenseNumber ? (
                  <span>
                    رقم الترخيص: <strong className="font-mono text-white">{result.licenseNumber}</strong>
                  </span>
                ) : null}
                {result.classification ? (
                  <span>
                    التصنيف: <strong className="text-white">{result.classification}</strong>
                  </span>
                ) : null}
              </div>
            ) : null}

            {result.available ? (
              result.directBookingAllowed === false ? (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200 text-center font-medium">
                  {result.lodgingType === "private_hospitality"
                    ? "الحجز متاح عبر المنصات المرخّصة"
                    : result.bookingGateMessage || "الحجز المباشر غير متاح لهذه الوحدة حالياً"}
                </div>
              ) : (
                <Link
                  href={directBookHref}
                  className="block w-full text-center rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold py-2.5 transition"
                >
                  المتابعة للحجز المباشر
                </Link>
              )
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default function UnitAvailabilityPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-950 text-slate-300 flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin" />
        </div>
      }
    >
      <UnitAvailabilityContent />
    </Suspense>
  );
}
