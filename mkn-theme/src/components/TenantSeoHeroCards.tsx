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
import { useLanguage } from "@/context/LanguageContext";
import { formatDateTime, formatNumber } from "@/lib/i18n/format";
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
  const { locale, t } = useLanguage();
  const formattedSync = (() => {
    if (!lastSync) return t("admin.gbp.neverSynced");
    const d = new Date(lastSync);
    if (Number.isNaN(d.getTime())) return t("admin.gbp.unavailable");
    return formatDateTime(d, locale);
  })();

  return (
    <div className="pt-2 border-t border-slate-800/70 text-[10px] text-slate-400 space-y-0.5 leading-4">
      <p>
        <span className="text-slate-500">{t("admin.gbp.sourceLabel")}</span>
        <span className="text-slate-300 font-medium">{sourceLabel}</span>
      </p>
      <p>
        <span className="text-slate-500">{t("admin.gbp.periodLabel")}</span>
        <span className="text-slate-300">
          {periodLabel} ({periodStart} → {periodEnd})
        </span>
      </p>
      <p>
        <span className="text-slate-500">{t("admin.gbp.lastSyncLabel")}</span>
        <span className="text-slate-300">{formattedSync}</span>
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
  const { locale, dir, t } = useLanguage();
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
    <section className="space-y-4" aria-label={t("admin.gbp.heroAria")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Sparkles className="w-5 h-5 text-amber-400" />
          <h2 className="text-sm font-extrabold text-white">
            {t("admin.gbp.heroHeading")}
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
                  {key === "7d"
                    ? t("admin.gbp.period7d")
                    : key === "30d"
                      ? t("admin.gbp.period30d")
                      : t("admin.gbp.period90d")}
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
              {syncing ? t("admin.gbp.syncing") : t("admin.gbp.refreshMetrics")}
            </button>
          ) : null}
        </div>
      </div>

      {metrics && !metrics.tableReady ? (
        <p className="text-[11px] text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-2xl px-3.5 py-2">
          {t("admin.gbp.tableNotReadyNote")}
        </p>
      ) : null}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4" dir={dir}>
        {/* Card 1: Google Search & Maps Visibility */}
        <div className="rounded-3xl bg-slate-900/90 border border-slate-800 p-5 flex flex-col justify-between space-y-4 shadow-xl">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-amber-500/10 text-amber-400">
                  <MapPin className="w-4 h-4" />
                </div>
                <span className="text-xs font-bold text-slate-200">{t("admin.gbp.card.perfTitle")}</span>
              </div>
              <span
                className={`text-[10px] font-extrabold px-2 py-0.5 rounded-lg border ${
                  perf?.available
                    ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                    : "bg-slate-800 text-slate-300 border-slate-700"
                }`}
              >
                {perf?.available ? t("admin.gbp.synced") : t("admin.gbp.pending")}
              </span>
            </div>

            {perf?.available && perf.value ? (
              <div className="space-y-2">
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl font-black text-white tabular-nums">
                    {totalImpressions != null ? formatNumber(totalImpressions, locale) : "0"}
                  </span>
                  <span className="text-xs text-slate-400">{t("admin.gbp.card.impressionsUnit")}</span>
                </div>
                <div className="grid grid-cols-3 gap-1.5 text-[10px] text-center">
                  <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-1.5">
                    <p className="text-slate-400">{t("admin.gbp.card.calls")}</p>
                    <p className="text-xs font-extrabold text-white tabular-nums">
                      {formatNumber(perf.value.callClicks, locale)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-1.5">
                    <p className="text-slate-400">{t("admin.gbp.card.website")}</p>
                    <p className="text-xs font-extrabold text-white tabular-nums">
                      {formatNumber(perf.value.websiteClicks, locale)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-1.5">
                    <p className="text-slate-400">{t("admin.gbp.card.directions")}</p>
                    <p className="text-xs font-extrabold text-white tabular-nums">
                      {formatNumber(perf.value.directionRequests, locale)}
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <span className="text-2xl font-black text-slate-400">{t("admin.gbp.unavailable")}</span>
                <p className="text-[11px] text-slate-400 leading-5">
                  {perf?.reasonIfUnavailable || t("admin.gbp.card.perfUnavailable")}
                </p>
              </div>
            )}

            {geo?.available && geo.value && geo.value.averageRank != null ? (
              <p className="text-[11px] text-sky-300">
                {t("admin.gbp.card.lastGeoGrid", {
                  rank: geo.value.averageRank.toFixed(1),
                  top3: geo.value.top3Percentage != null ? `${geo.value.top3Percentage}%` : "—",
                })}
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
            className="w-full group flex items-start gap-2 p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-amber-500/40 text-start transition-colors"
          >
            <TrendingUp className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-[10px] text-amber-300 font-bold">{t("admin.gbp.nextAction")}</p>
              <p className="text-[11px] text-slate-300 group-hover:text-white leading-5 truncate">
                {metrics?.gbpConnected || metrics?.mapsBound
                  ? t("admin.gbp.card.openGeoGrid")
                  : t("admin.gbp.card.connectGbp")}
              </p>
            </div>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-500 group-hover:text-amber-400 shrink-0 mt-0.5" />
          </button>
        </div>

        {/* Card 2: Reputation & Ratings */}
        <div className="rounded-3xl bg-slate-900/90 border border-slate-800 p-5 flex flex-col justify-between space-y-4 shadow-xl">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-sky-500/10 text-sky-400">
                  <Star className="w-4 h-4" />
                </div>
                <span className="text-xs font-bold text-slate-200">{t("admin.gbp.card.repTitle")}</span>
              </div>
              <span
                className={`text-[10px] font-extrabold px-2 py-0.5 rounded-lg border ${
                  rep?.available
                    ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                    : "bg-slate-800 text-slate-300 border-slate-700"
                }`}
              >
                {rep?.available ? t("admin.gbp.synced") : t("admin.gbp.pending")}
              </span>
            </div>

            {rep?.available && rep.value ? (
              <div>
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl font-black text-white tabular-nums">
                    {rep.value.rating.toFixed(1)} ★
                  </span>
                  <span className="text-xs text-slate-400">
                    {t("admin.gbp.card.reviewsCount", {
                      count: formatNumber(rep.value.reviewsCount, locale),
                    })}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1 leading-5">
                  {t("admin.gbp.card.repDesc")}
                </p>
              </div>
            ) : (
              <div className="space-y-1.5">
                <span className="text-2xl font-black text-slate-400">{t("admin.gbp.unavailable")}</span>
                <p className="text-[11px] text-slate-400 leading-5">
                  {rep?.reasonIfUnavailable || t("admin.gbp.card.repUnavailable")}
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
            className="w-full group flex items-start gap-2 p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-sky-500/40 text-start transition-colors"
          >
            <CheckCircle2 className="w-4 h-4 text-sky-400 mt-0.5 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-[10px] text-sky-300 font-bold">{t("admin.gbp.nextAction")}</p>
              <p className="text-[11px] text-slate-300 group-hover:text-white leading-5 truncate">
                {t("admin.gbp.card.shareReviewLink")}
              </p>
            </div>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-500 group-hover:text-sky-400 shrink-0 mt-0.5" />
          </button>
        </div>

        {/* Card 3: Profile Completeness & NAP */}
        <div className="rounded-3xl bg-slate-900/90 border border-slate-800 p-5 flex flex-col justify-between space-y-4 shadow-xl">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-400">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <span className="text-xs font-bold text-slate-200">{t("ui.s0447")}</span>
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
                  : t("admin.gbp.pending")}
              </span>
            </div>

            {comp?.available && comp.value ? (
              <div className="space-y-2">
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl font-black text-white tabular-nums">
                    {comp.value.score}%
                  </span>
                  <span className="text-xs text-slate-400">{t("admin.gbp.card.compUnit")}</span>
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
                    ? t("admin.gbp.card.napScoreMsg", { score: napScore })
                    : t("admin.gbp.card.napHint")}
                </p>
              </div>
            ) : (
              <div className="space-y-1.5">
                <span className="text-2xl font-black text-slate-400">{t("admin.gbp.unavailable")}</span>
                <p className="text-[11px] text-slate-400 leading-5">
                  {comp?.reasonIfUnavailable || t("admin.gbp.card.compUnavailable")}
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
            className="w-full group flex items-start gap-2 p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-emerald-500/40 text-start transition-colors"
          >
            <Sparkles className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-[10px] text-emerald-300 font-bold">{t("admin.gbp.nextAction")}</p>
              <p className="text-[11px] text-slate-300 group-hover:text-white leading-5 truncate">
                {t("admin.gbp.card.checkNap")}
              </p>
            </div>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-500 group-hover:text-emerald-400 shrink-0 mt-0.5" />
          </button>
        </div>

        {/* Card 4: Compliant Review Requests */}
        <div className="rounded-3xl bg-slate-900/90 border border-slate-800 p-5 flex flex-col justify-between space-y-4 shadow-xl">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-400">
                  <MessageCircleHeart className="w-4 h-4" />
                </div>
                <span className="text-xs font-bold text-slate-200">{t("admin.gbp.card.funnelTitle")}</span>
              </div>
              <span
                className={`text-[10px] font-extrabold px-2 py-0.5 rounded-lg border ${
                  funnel?.available
                    ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                    : "bg-slate-800 text-slate-300 border-slate-700"
                }`}
              >
                {funnel?.available ? t("admin.gbp.available") : t("admin.gbp.pending")}
              </span>
            </div>

            {funnel?.available && funnel.value ? (
              <div>
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl font-black text-white tabular-nums">
                    {formatNumber(funnel.value.sent, locale)}
                  </span>
                  <span className="text-xs text-slate-400">{t("admin.gbp.card.sentUnit")}</span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1 leading-5">
                  {t("admin.gbp.card.funnelBreakdown", {
                    total: formatNumber(funnel.value.total, locale),
                    failed: formatNumber(funnel.value.failed, locale),
                    skipped: formatNumber(funnel.value.skipped, locale),
                  })}
                </p>
              </div>
            ) : (
              <div className="space-y-1.5">
                <span className="text-2xl font-black text-slate-400">{t("admin.gbp.unavailable")}</span>
                <p className="text-[11px] text-slate-400 leading-5">
                  {funnel?.reasonIfUnavailable || t("admin.gbp.card.funnelUnavailable")}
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
            className="w-full group flex items-start gap-2 p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 hover:border-emerald-500/40 text-start transition-colors"
          >
            <MessageCircleHeart className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-[10px] text-emerald-300 font-bold">{t("admin.gbp.nextAction")}</p>
              <p className="text-[11px] text-slate-300 group-hover:text-white leading-5 truncate">
                {t("admin.gbp.card.manageReviews")}
              </p>
            </div>
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-500 group-hover:text-emerald-400 shrink-0 mt-0.5" />
          </button>
        </div>
      </div>
    </section>
  );
}
