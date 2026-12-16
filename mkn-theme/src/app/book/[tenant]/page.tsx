"use client";

import React, { Suspense } from "react";
import { useParams, useSearchParams } from "next/navigation";
import Link from "next/link";
import type { Route } from "next";
import { CalendarDays, Loader2, ShieldCheck } from "lucide-react";

function TenantDirectReferralBookingContent() {
  const params = useParams<{ tenant: string }>();
  const searchParams = useSearchParams();

  const tenant = String(params?.tenant || "").trim().toLowerCase();
  const rawRef = (searchParams.get("ref") || "").trim().toLowerCase();
  const safeRef = /^[a-z0-9_-]{2,64}$/.test(rawRef) ? rawRef : "";

  const bookSlotsHref = (
    safeRef
      ? `/book/calendar?tenant=${encodeURIComponent(tenant)}&ref=${encodeURIComponent(safeRef)}`
      : `/book/calendar?tenant=${encodeURIComponent(tenant)}`
  ) as Route;

  const customerCalHref = `/book/${encodeURIComponent(tenant)}/calendar` as Route;

  return (
    <div dir="rtl" className="min-h-screen bg-slate-950 text-slate-100 p-4 sm:p-8 flex items-center justify-center">
      <div className="w-full max-w-lg rounded-2xl border border-slate-800 bg-slate-900/80 p-6 space-y-6">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 text-xs text-emerald-400">
            <ShieldCheck className="w-4 h-4" />
            <span>حجز مباشر مع المنشأة بدون عمولة منصات</span>
          </div>
          <h1 className="text-2xl font-bold text-white">الحجز المباشر</h1>
          <p className="text-sm text-slate-400">
            احجز مباشرة عبر نظام مكّن المرتبط بتقويم المنشأة، بدون عمولة وسطاء خارجيين.
          </p>
          {safeRef ? (
            <p className="text-xs text-sky-300 bg-sky-500/10 border border-sky-500/30 rounded-lg px-3 py-2">
              رمز الإحالة المباشر المسجّل للجلسة: <span className="font-mono">{safeRef}</span>
            </p>
          ) : null}
        </div>

        <div className="space-y-3">
          <Link
            href={bookSlotsHref}
            className="w-full rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold py-3 px-4 flex items-center justify-center gap-2 transition"
          >
            <CalendarDays className="w-4 h-4" />
            <span>اختيار الموعد والحجز المباشر</span>
          </Link>

          <Link
            href={customerCalHref}
            className="w-full rounded-xl border border-slate-700 hover:border-slate-500 text-slate-200 font-medium py-2.5 px-4 flex items-center justify-center gap-2 transition text-sm"
          >
            <span>عرض أو تعديل مواعيدي السابقة</span>
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function TenantDirectReferralBookingPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-950 text-slate-300 flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin" />
        </div>
      }
    >
      <TenantDirectReferralBookingContent />
    </Suspense>
  );
}
