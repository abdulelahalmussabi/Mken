"use client";

import React from "react";
import {
  MapPin,
  Star,
  CheckCircle2,
  AlertTriangle,
  ArrowUpRight,
  TrendingUp,
  Sparkles,
  RefreshCw,
  MessageCircleHeart,
} from "lucide-react";
import type {
  MerchantLocalVisibilityMetrics,
  VisibilityPeriodKey,
} from "@/lib/mken/gbp-metrics";

export interface TenantSeoHeroCardsProps {
  metrics: MerchantLocalVisibilityMetrics | null;
  period: VisibilityPeriodKey;
  syncing?: boolean;
  napScore?: number | null;
  onPeriodChange?: (period: VisibilityPeriodKey) => void;
  onSync?: () => void;
  onActionClick?: (actionId: "connect" | "geogrid" | "reviews" | "nap" | "services") => void;
}

function formatSyncTime(iso: string | null | undefined): string {
  if (!iso) return "لم تتم المزامنة بعد";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "غير متاح";
  return d.toLocaleString("ar-SA");
}

function MetricFooterMeta({
  sourceLabel,
  periodLabel,
  periodStart,
  periodEnd,
  lastSync,
}: {
  sourceLabel: string;
  periodLabel: string;
  periodStart: string;
  periodEnd: string;
  lastSync: string | null;
}) {
  return (
    <div className="pt-2 border-t border-slate-800/70 text-[10px] text-slate-400 space-y-0.5 leading-4">
      <p>
        <span className="text-slate-500">المصدر: </span>
        <span className="text-slate-300 font-medium">{sourceLabel}</span>
      </p>
      <p>
        <span className="text-slate-500">الفترة: </span>
        <span className="text-slate-300">
          {periodLabel} ({periodStart} → {periodEnd})
        </span>
      </p>
      <p>
        <span className="text-slate-500">آخر مزامنة: </span>
        <span className="text-slate-300">{formatSyncTime(lastSync)}</span>
      </p>
    </div>
  );
}

export default function TenantSeoHeroCards({
  metrics,
  period,
  syncing = false,
  napScore = null,
  onPeriodChange,
  onSync,
  onActionClick,
}: TenantSeoHeroCardsProps) {
  const perf = metrics?.performance;
  const rep = metrics?.reputation;
  const comp = metrics?.completeness;
  const funnel = metrics?.reviewFunnel;
  const geo = metrics?.geoGrid;
  const activePeriod = metrics?.period;

  const totalImpressions = perf?.available && perf.value
    ? perf.value.searchImpressions + perf.value.mapsImpressions
    : null;

  return (
    <section className="space-y-4" aria-label="لوحة السيو المحلي والمقاييس الموثقة">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Sparkles className="w-5 h-5 text-amber-400" />
          <h2 className="text-sm font-extrabold text-white">
            مقاييس الظهور المحلي المحسوبة من المصادر المربوطة
          </h2>
        </div>

        <div className="flex items-center gap-2">
          {onPeriodChange ? (
            <div className="inline-flex rounded-xl bg-slate-900 border border-slate-800 p-0.5 text-[11px]">
              {(["7d", "30d", "90d"] as VisibilityPeriodKey[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => onPeriodChange(key)}
                  className={`px-2.5 py-1 rounded-lg font-bold transition ${
                    period === key
                      ? "bg-amber-500 text-slate-950"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  {key === "7d" ? "7 أيام" : key === "30d" ? "30 يوماً" : "90 يوماً"}
                </button>
              ))}
            </div>
          ) : null}

          {onSync ? (
            <button
              type="button"
              disabled={syncing}
              onClick={onSync}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-bold text-slate-100 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`} />
              {syncing ? "جاري المزامنة…" : "تحديث المقاييس"}
            </button>
          ) : null}
        </div>
      </div>

      {metrics && !metrics.tableReady ? (
        <p className="text-[11px] text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-2xl px-3.5 py-2">
          ملاحظة: جدول تخزين مقاييس الظهور المحلي قيد التجهيز في قاعدة البيانات؛ المقاييس التي تتطلب تخزيناً تاريخياً معلّقة حتى تطبيق الهجرة، بينما تعمل المقاييس المحسوبة مباشرة من الجداول المربوطة.
        </p>
      ) : null}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4" dir="rtl">
        {/* ==================== البطاقة 1: أداء الظهور على خرائط وبحث Google ==================== */}
        <div className="rounded-3xl bg-slate-900/90 border border-slate-800 p-5 flex flex-col justify-between space-y-4 shadow-xl">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-amber-500/10 text-amber-400">
                  <MapPin className="w-4 h-4" />
                </div>
                <span className="text-xs font-bold text-slate-200">الظهور والتفاعل على Google</span>
              </div>
              <span
                className={`text-[10px] font-extrabold px-2 py-0.5 rounded-lg border ${
                  perf?.available
                    ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                    : "bg-slate-800 text-slate-300 border-slate-700"
                }`}
              >
                {perf?.available ? "متزامن" : "معلّق"}
              </span>
            </div>

            {perf?.available && perf.value ? (
              <div className="space-y-2">
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl font-black text-white tabular-nums">
                    {totalImpressions?.toLocaleString("en-US")}
                  </span>
                  <span className="text-xs text-slate-400">ظهور (بحث + خرائط)</span>
                </div>
                <div className="grid grid-cols-3 gap-1.5 text-[10px] text-center">
                  <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-1.5">
                    <p className="text-slate-400">اتصالات</p>
                    <p className="text-xs font-extrabold text-white tabular-nums">
                      {perf.value.callClicks.toLocaleString("en-US")}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-1.5">
                    <p className="text-slate-400">موقع</p>
                    <p className="text-xs font-extrabold text-white tabular-nums">
                      {perf.value.websiteClicks.toLocaleString("en-US")}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-1.5">
                    <p className="text-slate-400">اتجاهات</p>
                    <p className="text-xs font-extrabold text-white tabular-nums">
                      {perf.value.directionRequests.toLocaleString("en-US")}
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <span className="text-2xl font-black text-slate-400">غير متاح</span>
                <p className="text-[11px] text-slate-400 leading-5">
                  {perf?.reasonIfUnavailable || "بانتظار ربط Google Business Profile ومزامنة البيانات."}
                </p>
              </div>
            )}

            {geo?.available && geo.value && geo.value.averageRank != null ? (
              <p className="text-[11px] text-sky-300">
                آخر فحص Geo-Grid: متوسط #{geo.value.averageRank.toFixed(1)} · الحزمة الثلاثية{" "}
                {geo.value.top3Percentage != null ? `${geo.value.top3Percentage}%` : "—"}
              </p>
            ) : null}

            {perf && activePeriod ? (
              <MetricFooterMeta
                sourceLabel={perf.sourceLabel}
                periodLabel={perf.period.label}
                periodStart={perf.period.start}
                periodEnd={perf.period.end}
                lastSync={perf.lastSync}
              />
            ) : null}
          </div>

          <button
            type="button"
            onClick={() => onActionClick?.(metrics?.gbpConnected || metrics?.mapsBound ? "geogrid" : "connect")}
            className="w-full group flex items-start gap-2 p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-amber-500/40 text-right transition-colors"
          >
            <TrendingUp className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-[10px] text-amber-300 font-bold">الإجراء التالي:</p>
              <p className="text-[11px] text-slate-300 group-hover:text-white leading-5 truncate">
                {metrics?.gbpConnected || metrics?.mapsBound
                  ? "افتح فحص الترتيب الجغرافي (Geo-Grid)"
                  : "اربط حساب Google Business أو رابط الخرائط"}
              </p>
            </div>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-500 group-hover:text-amber-400 shrink-0 mt-0.5" />
          </button>
        </div>

        {/* ==================== البطاقة 2: السمعة والتقييم على خرائط Google ==================== */}
        <div className="rounded-3xl bg-slate-900/90 border border-slate-800 p-5 flex flex-col justify-between space-y-4 shadow-xl">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-sky-500/10 text-sky-400">
                  <Star className="w-4 h-4" />
                </div>
                <span className="text-xs font-bold text-slate-200">السمعة والتقييمات</span>
              </div>
              <span
                className={`text-[10px] font-extrabold px-2 py-0.5 rounded-lg border ${
                  rep?.available
                    ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                    : "bg-slate-800 text-slate-300 border-slate-700"
                }`}
              >
                {rep?.available ? "متزامن" : "معلّق"}
              </span>
            </div>

            {rep?.available && rep.value ? (
              <div>
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl font-black text-white tabular-nums">
                    {rep.value.rating.toFixed(1)} ★
                  </span>
                  <span className="text-xs text-slate-400">
                    ({rep.value.reviewsCount.toLocaleString("en-US")} تقييم)
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1 leading-5">
                  تقييم فعلي مسحوب من صفحة منشأتك المربوطة على خرائط Google.
                </p>
              </div>
            ) : (
              <div className="space-y-1.5">
                <span className="text-2xl font-black text-slate-400">غير متاح</span>
                <p className="text-[11px] text-slate-400 leading-5">
                  {rep?.reasonIfUnavailable || "اربط صفحة خرائط Google لمزامنة التقييم الفعلي."}
                </p>
              </div>
            )}

            {rep && activePeriod ? (
              <MetricFooterMeta
                sourceLabel={rep.sourceLabel}
                periodLabel={rep.period.label}
                periodStart={rep.period.start}
                periodEnd={rep.period.end}
                lastSync={rep.lastSync}
              />
            ) : null}
          </div>

          <button
            type="button"
            onClick={() => onActionClick?.("reviews")}
            className="w-full group flex items-start gap-2 p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-sky-500/40 text-right transition-colors"
          >
            <CheckCircle2 className="w-4 h-4 text-sky-400 mt-0.5 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-[10px] text-sky-300 font-bold">الإجراء التالي:</p>
              <p className="text-[11px] text-slate-300 group-hover:text-white leading-5 truncate">
                شارك رابط التقييم المباشر مع عملائك بدون تصفية
              </p>
            </div>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-500 group-hover:text-sky-400 shrink-0 mt-0.5" />
          </button>
        </div>

        {/* ==================== البطاقة 3: اكتمال الملف وتطابق NAP ==================== */}
        <div className="rounded-3xl bg-slate-900/90 border border-slate-800 p-5 flex flex-col justify-between space-y-4 shadow-xl">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-400">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <span className="text-xs font-bold text-slate-200">اكتمال الملف وتطابق NAP</span>
              </div>
              <span
                className={`text-[10px] font-extrabold px-2 py-0.5 rounded-lg border ${
                  comp?.available && comp.value && comp.value.score >= 80
                    ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                    : "bg-amber-500/20 text-amber-300 border-amber-500/40"
                }`}
              >
                {comp?.available && comp.value
                  ? `${comp.value.completed}/${comp.value.total}`
                  : "معلّق"}
              </span>
            </div>

            {comp?.available && comp.value ? (
              <div className="space-y-2">
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl font-black text-white tabular-nums">
                    {comp.value.score}%
                  </span>
                  <span className="text-xs text-slate-400">اكتمال ملف المنشأة</span>
                </div>
                <div className="w-full bg-slate-950 rounded-full h-1.5 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      comp.value.score >= 80
                        ? "bg-emerald-500"
                        : comp.value.score >= 50
                          ? "bg-amber-500"
                          : "bg-rose-500"
                    }`}
                    style={{ width: `${comp.value.score}%` }}
                  />
                </div>
                <p className="text-[11px] text-slate-400 leading-5">
                  {napScore != null
                    ? `نسبة تطابق NAP في آخر فحص: ${napScore}%`
                    : "تطابق NAP: اضغط «فحص NAP» أدناه لحساب التطابق المباشر مع خرائط Google."}
                </p>
              </div>
            ) : (
              <div className="space-y-1.5">
                <span className="text-2xl font-black text-slate-400">غير متاح</span>
                <p className="text-[11px] text-slate-400 leading-5">
                  {comp?.reasonIfUnavailable || "تعذّر حساب اكتمال الملف."}
                </p>
              </div>
            )}

            {comp && activePeriod ? (
              <MetricFooterMeta
                sourceLabel={comp.sourceLabel}
                periodLabel={comp.period.label}
                periodStart={comp.period.start}
                periodEnd={comp.period.end}
                lastSync={comp.lastSync}
              />
            ) : null}
          </div>

          <button
            type="button"
            onClick={() => onActionClick?.("nap")}
            className="w-full group flex items-start gap-2 p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-emerald-500/40 text-right transition-colors"
          >
            <Sparkles className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-[10px] text-emerald-300 font-bold">الإجراء التالي:</p>
              <p className="text-[11px] text-slate-300 group-hover:text-white leading-5 truncate">
                افحص تطابق الاسم والهاتف والعنوان (NAP)
              </p>
            </div>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-500 group-hover:text-emerald-400 shrink-0 mt-0.5" />
          </button>
        </div>

        {/* ==================== البطاقة 4: طلبات التقييم المتوافقة ==================== */}
        <div className="rounded-3xl bg-slate-900/90 border border-slate-800 p-5 flex flex-col justify-between space-y-4 shadow-xl">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-400">
                  <MessageCircleHeart className="w-4 h-4" />
                </div>
                <span className="text-xs font-bold text-slate-200">طلبات التقييم المرسلة</span>
              </div>
              <span
                className={`text-[10px] font-extrabold px-2 py-0.5 rounded-lg border ${
                  funnel?.available
                    ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                    : "bg-slate-800 text-slate-300 border-slate-700"
                }`}
              >
                {funnel?.available ? "متاح" : "معلّق"}
              </span>
            </div>

            {funnel?.available && funnel.value ? (
              <div>
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl font-black text-white tabular-nums">
                    {funnel.value.sent.toLocaleString("en-US")}
                  </span>
                  <span className="text-xs text-slate-400">طلب مرسل</span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1 leading-5">
                  الإجمالي: {funnel.value.total} · فشل: {funnel.value.failed} · تخطّي: {funnel.value.skipped}
                </p>
              </div>
            ) : (
              <div className="space-y-1.5">
                <span className="text-2xl font-black text-slate-400">غير متاح</span>
                <p className="text-[11px] text-slate-400 leading-5">
                  {funnel?.reasonIfUnavailable || "تعذّر قراءة سجل طلبات التقييم."}
                </p>
              </div>
            )}

            {funnel && activePeriod ? (
              <MetricFooterMeta
                sourceLabel={funnel.sourceLabel}
                periodLabel={funnel.period.label}
                periodStart={funnel.period.start}
                periodEnd={funnel.period.end}
                lastSync={funnel.lastSync}
              />
            ) : null}
          </div>

          <button
            type="button"
            onClick={() => onActionClick?.("reviews")}
            className="w-full group flex items-start gap-2 p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-emerald-500/40 text-right transition-colors"
          >
            <MessageCircleHeart className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-[10px] text-emerald-300 font-bold">الإجراء التالي:</p>
              <p className="text-[11px] text-slate-300 group-hover:text-white leading-5 truncate">
                إدارة وإرسال طلبات التقييم المتوافقة
              </p>
            </div>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-500 group-hover:text-emerald-400 shrink-0 mt-0.5" />
          </button>
        </div>
      </div>
    </section>
  );
}
