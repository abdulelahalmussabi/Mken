"use client";

import React, { useState } from "react";
import Link from "next/link";
import DashboardLayout from "@/components/DashboardLayout";
import { useApp } from "@/context/AppContext";
import { useOccasion } from "@/context/OccasionContext";
import { supabase } from "@/lib/supabase/client";
import { OrderStatus } from "@/types/database";
import ActivityCombobox from "@/components/auth/ActivityCombobox";
import {
  Store,
  Clock,
  CheckCircle2,
  Hourglass,
  MessageSquare,
  ChevronLeft,
  Sparkles,
  Gift,
  Calendar,
  Zap,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";

export default function DashboardOverviewPage() {
  const { t: _t } = useLanguage();
  const { user, authReady, portalLoading, orders, messages, ownedTenants } = useApp();
  const { activeOccasion, occasionDetails, openModal } = useOccasion();
  const [startingTrial, setStartingTrial] = useState(false);
  const [trialError, setTrialError] = useState("");
  const [selectedActivityId, setSelectedActivityId] = useState("");

  const startTrial = async () => {
    setStartingTrial(true);
    setTrialError("");
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token || "";
      const metaActivity =
        (sessionData.session?.user?.user_metadata as Record<string, unknown> | undefined)?.activity_id;
      const chosenActivity =
        selectedActivityId || (typeof metaActivity === "string" ? metaActivity.trim() : "");
      if (!chosenActivity) {
        setTrialError(_t("dashboard.overview.chooseActivityError"));
        setStartingTrial(false);
        return;
      }
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
      const res = await fetch("/api/merchant/start-trial", {
        method: "POST",
        headers,
        body: JSON.stringify({ activityId: chosenActivity }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setTrialError(data.message || _t("dashboard.overview.createStoreFailed"));
        setStartingTrial(false);
        return;
      }
      window.location.assign(data.redirect || "/admin/sales");
    } catch {
      setTrialError(_t("error.network"));
      setStartingTrial(false);
    }
  };

  if (!authReady || !user) {
    return <DashboardLayout>{null}</DashboardLayout>;
  }

  const totalOrders = orders.length;
  const inProgressCount = orders.filter((o) => o.status === "in_progress").length;
  const completedCount = orders.filter((o) => o.status === "completed").length;

  const totalMessagesCount = Object.values(messages).reduce(
    (acc, msgList) => acc + msgList.length,
    0
  );

  const getStatusBadge = (status: OrderStatus) => {
    switch (status) {
      case "pending":
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-amber-950/60 border border-amber-800/80 text-amber-300 text-[11px] font-bold rounded-full">
            <Hourglass className="w-3 h-3" />
            {_t("ui.s1671")}
          </span>
        );
      case "in_progress":
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-sky-950/60 border border-sky-800/80 text-sky-300 text-[11px] font-bold rounded-full animate-pulse">
            <Clock className="w-3 h-3" />
            {_t("ui.s1672")}
          </span>
        );
      case "completed":
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-emerald-950/60 border border-emerald-800/80 text-emerald-300 text-[11px] font-bold rounded-full">
            <CheckCircle2 className="w-3 h-3" />
            {_t("ui.s1920")}
          </span>
        );
      default:
        return null;
    }
  };

  return (
    <DashboardLayout>
      <div className="space-y-6">
        {/* Occasion Welcome Banner */}
        <div className={`p-6 sm:p-8 rounded-3xl border ${activeOccasion !== "none" ? occasionDetails.badgeBg : "bg-surface border-line"} shadow-xl space-y-3 relative overflow-hidden`}>
          <div className="flex items-center justify-between">
            <div className="inline-flex items-center gap-2 text-xs font-bold px-3 py-1 rounded-full bg-slate-900/80 text-amber-300 border border-amber-500/30">
              <Sparkles className="w-3.5 h-3.5" />
              <span>{activeOccasion === "none" ? _t("ui.s2009") : _t("dashboard.overview.themeBadge", { name: occasionDetails.shortName })}</span>
            </div>

            <button
              onClick={openModal}
              className="text-xs font-bold text-slate-200 hover:text-white bg-slate-900/80 px-3 py-1 rounded-xl border border-slate-700 flex items-center gap-1"
            >
              <Calendar className="w-3.5 h-3.5 text-amber-400" />
              <span>{_t("ui.s0945")}</span>
            </button>
          </div>

          <h1 className="text-2xl sm:text-3xl font-extrabold text-foreground">
            {occasionDetails.greetingTemplate(user.full_name)}
          </h1>
          <p className="text-slate-600 dark:text-slate-300 text-xs sm:text-sm">
            {occasionDetails.slogan} {_t("ui.s2111")}
          </p>

          {/* Special Occasion Discount Offer Pill */}
          {activeOccasion !== "none" && (
            <div className="pt-2 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-3 bg-slate-950/60 rounded-2xl border border-white/10 text-xs">
              <div className="flex items-center gap-2">
                <Gift className="w-4 h-4 text-amber-400" />
                <span>{_t("ui.s1695")} <code className="font-mono text-amber-300 font-bold">{occasionDetails.couponCode}</code> ({occasionDetails.discountText})</span>
              </div>
              <span className="text-[11px] text-slate-400 flex items-center gap-1">
                <Zap className="w-3.5 h-3.5 text-emerald-400" />
                {_t("ui.s1879")}
              </span>
            </div>
          )}
        </div>

        {!portalLoading && ownedTenants.length === 0 && (
          <div className="p-6 rounded-3xl border border-amber-500/40 bg-amber-500/10 space-y-3">
            <h2 className="text-lg font-black text-foreground">{_t("ui.s1808")}</h2>
            <p className="text-sm text-muted">
              {_t("ui.s0372")}
            </p>
            <div className="max-w-md">
              <label htmlFor="trial_activity_id" className="block text-xs font-bold text-muted mb-1">
                {_t("ui.s0786")}
              </label>
              <ActivityCombobox
                id="trial_activity_id"
                value={selectedActivityId}
                onChange={setSelectedActivityId}
                disabled={startingTrial}
                includeOther
                allowEmpty
                emptyLabel={_t("ui.s0385")}
                placeholder={_t("ui.s0320")}
              />
            </div>
            {trialError && <p className="text-sm text-rose-500">{trialError}</p>}
            <button
              type="button"
              onClick={startTrial}
              disabled={startingTrial}
              className="min-h-12 px-5 rounded-2xl bg-amber-500 text-slate-950 font-black text-sm disabled:opacity-60 cursor-pointer"
            >
              {startingTrial ? _t("ui.s1190") : _t("ui.s0155")}
            </button>
          </div>
        )}

        {/* Summary Metric Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="p-5 rounded-2xl bg-surface border border-line space-y-2">
            <div className="flex items-center justify-between text-slate-600 dark:text-slate-400 text-xs">
              <span>{_t("ui.s0186")}</span>
              <Store className="w-4 h-4" style={{ color: occasionDetails.accentColor }} />
            </div>
            <div className="text-2xl font-black text-foreground">{totalOrders}</div>
            <p className="text-[10px] text-slate-500">{_t("ui.s1548")}</p>
          </div>

          <div className="p-5 rounded-2xl bg-surface border border-line space-y-2">
            <div className="flex items-center justify-between text-slate-600 dark:text-slate-400 text-xs">
              <span>{_t("ui.s1672")}</span>
              <Clock className="w-4 h-4 text-sky-500" />
            </div>
            <div className="text-2xl font-black text-sky-500">{inProgressCount}</div>
            <p className="text-[10px] text-slate-500">{_t("ui.s1163")}</p>
          </div>

          <div className="p-5 rounded-2xl bg-surface border border-line space-y-2">
            <div className="flex items-center justify-between text-slate-600 dark:text-slate-400 text-xs">
              <span>{_t("ui.s1552")}</span>
              <CheckCircle2 className="w-4 h-4 text-emerald-500" />
            </div>
            <div className="text-2xl font-black text-emerald-500">{completedCount}</div>
            <p className="text-[10px] text-slate-500">{_t("ui.s1023")}</p>
          </div>

          <div className="p-5 rounded-2xl bg-surface border border-line space-y-2">
            <div className="flex items-center justify-between text-slate-600 dark:text-slate-400 text-xs">
              <span>{_t("ui.s0606")}</span>
              <MessageSquare className="w-4 h-4 text-amber-500" />
            </div>
            <div className="text-2xl font-black text-amber-500">{totalMessagesCount}</div>
            <p className="text-[10px] text-slate-500">{_t("ui.s1460")}</p>
          </div>
        </div>

        {/* Recent Orders Overview */}
        <div className="p-6 rounded-3xl bg-surface border border-line shadow-xl space-y-4">
          <div className="flex items-center justify-between border-b border-line pb-4">
            <div>
              <h2 className="font-extrabold text-foreground text-base">{_t("ui.s0102")}</h2>
              <p className="text-xs text-muted">{_t("ui.s1658")}</p>
            </div>
            <Link
              href="/dashboard/requests"
              className="text-xs font-bold text-amber-600 dark:text-amber-400 hover:underline flex items-center gap-1"
            >
              {_t("ui.s1572")}{totalOrders})
              <ChevronLeft className="w-3.5 h-3.5 ltr:rotate-180" />
            </Link>
          </div>

          {portalLoading ? (
            <p className="text-center py-8 text-muted text-xs">{_t("ui.s1177")}</p>
          ) : orders.length === 0 ? (
            <div className="text-center py-8 space-y-2 text-muted text-xs">
              <p>{_t("ui.s1763")}</p>
              <Link
                href="/dashboard/requests"
                className="inline-block text-amber-600 dark:text-amber-400 font-bold hover:underline"
              >
                {_t("ui.s1664")}
              </Link>
            </div>
          ) : (
            <div className="space-y-3">
              {orders.slice(0, 3).map((order) => (
                <div
                  key={order.id}
                  className="p-4 rounded-2xl bg-surface-2 border border-line hover:border-orange-500/50 transition-all flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-foreground text-sm">{order.store_name}</span>
                      {getStatusBadge(order.status)}
                    </div>
                    <p className="text-xs text-muted font-mono dir-ltr text-start">
                      {order.maps_url}
                    </p>
                  </div>

                  <Link
                    href={`/orders/${order.id}`}
                    className="flex items-center gap-1 px-3.5 py-1.5 bg-surface hover:bg-surface-2 text-foreground font-bold text-xs rounded-xl border border-line transition-all shrink-0"
                  >
                    <span>{_t("ui.s0729")}</span>
                    <ChevronLeft className="w-3.5 h-3.5 ltr:rotate-180" />
                  </Link>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </DashboardLayout>
  );
}
