"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { Route } from "next";
import { useApp } from "@/context/AppContext";
import { useAdminTenant } from "@/components/AdminPageTabs";
import { resolveAdminClient, writeStoredAdminClient } from "@/lib/mken/admin-client";
import { consumeAdminJson } from "@/lib/mken/admin-prefetch";
import type { ResolvedActivity, ResolvedService } from "@/lib/mken/catalog";
import {
  LayoutGrid,
  RefreshCw,
  Save,
  Star,
  Tag,
  Check,
  X,
  ExternalLink,
  Globe,
  Clock,
  AlertTriangle,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";

function AdminServicesContent() {
  const { t: _t } = useLanguage();
  const tRef = useRef(_t);
  tRef.current = _t;
  const {
    tenant,
    query,
    isSuperAdmin,
    isOperator,
    canPickAnyClient,
    clients,
    authLoading,
  } = useAdminTenant();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { showToast } = useApp();

  const [activities, setActivities] = useState<ResolvedActivity[]>([]);
  const [services, setServices] = useState<ResolvedService[]>([]);
  const [featuredActivity, setFeaturedActivity] = useState("");
  const [featured, setFeatured] = useState("");
  const [openActivity, setOpenActivity] = useState("");
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [loadedTenant, setLoadedTenant] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const lastFetchedTenantRef = useRef("");
  const authLoadingRef = useRef(authLoading);
  authLoadingRef.current = authLoading;

  useEffect(() => {
    if (!canPickAnyClient || !clients.length) return;
    if (searchParams.get("client")) return;
    const stored = resolveAdminClient(
      "",
      clients.map((c) => c.slug)
    );
    if (!stored) return;
    const params = new URLSearchParams(searchParams.toString());
    params.set("client", stored);
    router.replace(`/admin/services?${params.toString()}` as Route);
  }, [canPickAnyClient, clients, searchParams, router]);

  const applyCatalog = useCallback(
    (data: {
      activities: ResolvedActivity[];
      services: ResolvedService[];
      featuredActivity: string;
      featuredService: string;
    }) => {
      setActivities(data.activities);
      setServices(data.services);
      setFeaturedActivity(data.featuredActivity);
      setFeatured(data.featuredService);
      setPrices(
        Object.fromEntries(
          data.services.map((s) => [s.id, s.overrides.price ?? s.price ?? ""])
        )
      );
      setOpenActivity((current) => {
        if (current && data.activities.some((a) => a.id === current)) return current;
        const first = data.activities.find((a) => a.enabled);
        return first?.id || "";
      });
    },
    []
  );

  const load = useCallback(
    async (forceFresh = false) => {
      if (!tenant) {
        if (authLoadingRef.current) return;
        lastFetchedTenantRef.current = "";
        setActivities([]);
        setServices([]);
        setLoadedTenant("");
        setLoading(false);
        return;
      }
      if (!forceFresh && lastFetchedTenantRef.current === tenant) return;
      lastFetchedTenantRef.current = tenant;
      setLoading(true);
      setError("");

      try {
        const res = await consumeAdminJson<{
          success?: boolean;
          message?: string;
          activities?: ResolvedActivity[];
          services?: ResolvedService[];
          featuredActivity?: string;
          featuredService?: string;
        }>(`/api/services${query}`, { expectedTenant: tenant, forceFresh });
        if (res.status === 401 && authLoadingRef.current) {
          lastFetchedTenantRef.current = "";
          return;
        }

        if (!res.ok || !res.data?.success) {
          setError(res.data?.message || "تعذّر تحميل الكتالوج");
          if (loadedTenant !== tenant) {
            setActivities([]);
            setServices([]);
          }
        } else {
          applyCatalog({
            activities: res.data.activities || [],
            services: res.data.services || [],
            featuredActivity: res.data.featuredActivity || "",
            featuredService: res.data.featuredService || "",
          });
          setLoadedTenant(tenant);
        }
      } catch {
        setError(tRef.current("ui.s0948"));
      } finally {
        setLoading(false);
      }
    },
    [tenant, query, applyCatalog, loadedTenant]
  );

  useEffect(() => {
    void load(false);
  }, [load, authLoading]);

  const showInitialSkeleton = loading && loadedTenant !== tenant;

  const save = async (payload: Record<string, unknown>, message: string) => {
    setSaving(true);
    try {
      const res = await fetch(`/api/services${query}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();

      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر الحفظ", "error");
        return;
      }

      applyCatalog(data);
      if (typeof window !== "undefined" && tenant && Array.isArray(data.activities)) {
        const nextEnabledActivities = (data.activities as ResolvedActivity[])
          .filter((a) => a.enabled)
          .map((a) => a.id);
        window.dispatchEvent(
          new CustomEvent("mken-tenant-activities-updated", {
            detail: { slug: tenant, enabledActivities: nextEnabledActivities },
          })
        );
      }
      showToast(message, "success");
    } catch {
      showToast(_t("ui.s0948"), "error");
    } finally {
      setSaving(false);
    }
  };

  const enabledActivityIds = useMemo(
    () => activities.filter((a) => a.enabled).map((a) => a.id),
    [activities]
  );
  const enabledServiceIds = useMemo(
    () => services.filter((s) => s.enabled).map((s) => s.id),
    [services]
  );

  const toggleActivity = (id: string, locked?: boolean) => {
    if (!isSuperAdmin || locked) return;
    const next = enabledActivityIds.includes(id)
      ? enabledActivityIds.filter((a) => a !== id)
      : [...enabledActivityIds, id];
    save({ enabledActivities: next, enabled: enabledServiceIds }, "تم تحديث الأنشطة");
  };

  const toggleService = (id: string) => {
    const next = enabledServiceIds.includes(id)
      ? enabledServiceIds.filter((s) => s !== id)
      : [...enabledServiceIds, id];
    save({ enabled: next }, "تم تحديث الخدمات");
  };

  const savePrice = (id: string) => {
    save({ serviceOverrides: { [id]: { price: prices[id]?.trim() ?? "" } } }, "تم حفظ السعر");
  };

  const activeActivity = activities.find((a) => a.id === openActivity);
  const activityServices = services.filter((s) => s.activityId === openActivity);

  return (
    <>
      <div className="space-y-8 text-start">
        <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl space-y-4">
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <button
              type="button"
              onClick={() => void load(true)}
              disabled={loading || saving}
              className="flex items-center gap-1.5 px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs rounded-xl transition-all disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              {_t("ui.s0896")}
            </button>
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-bold">
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>{_t("ui.s0583")}</span>
            </div>
          </div>

          <div>
            <h1 className="text-2xl font-extrabold text-white">{_t("ui.s0156")}</h1>
            <p className="text-xs text-slate-400 mt-1">
              {_t("ui.s0533")}
            </p>
          </div>

          {canPickAnyClient && (
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-300">{_t("ui.s0769")}</label>
              <select
                value={
                  clients.find((c) => c.slug.toLowerCase() === tenant.toLowerCase())?.slug || tenant
                }
                onChange={(e) => {
                  const slug = e.target.value;
                  writeStoredAdminClient(slug);
                  const params = new URLSearchParams(searchParams.toString());
                  if (slug) params.set("client", slug);
                  else params.delete("client");
                  const qs = params.toString();
                  router.replace((qs ? `/admin/services?${qs}` : "/admin/services") as Route);
                }}
                className="px-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 focus:outline-none focus:border-amber-500"
              >
                <option value="">{_t("ui.s0353")}</option>
                {tenant && !clients.some((c) => c.slug.toLowerCase() === tenant.toLowerCase()) && (
                  <option value={tenant}>{tenant}</option>
                )}
                {clients.map((c) => (
                  <option key={c.slug} value={c.slug}>
                    {c.name} ({c.slug})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {showInitialSkeleton ? (
          <div className="space-y-3">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="h-24 rounded-3xl bg-slate-900/60 border border-slate-800 animate-pulse"
              />
            ))}
          </div>
        ) : !tenant ? (
          <div className="p-6 rounded-3xl bg-slate-900/60 border border-slate-800 text-slate-400 text-sm text-center">
            {_t("admin.services.selectTenantFirst")}
          </div>
        ) : error ? (
          <div className="p-6 rounded-3xl bg-rose-950/30 border border-rose-800/50 text-rose-300 text-sm font-bold text-center">
            {error}
          </div>
        ) : !isSuperAdmin && activities.length === 0 ? (
          <section
            role="status"
            data-testid="no-approved-activities-state"
            className="p-6 sm:p-8 rounded-3xl bg-amber-950/30 border border-amber-500/35 shadow-xl text-center space-y-4"
          >
            <div className="mx-auto w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center text-amber-300">
              <Clock className="w-7 h-7" aria-hidden="true" />
            </div>
            <div className="space-y-2 max-w-lg mx-auto">
              <h2 className="text-lg sm:text-xl font-extrabold text-amber-200">
                {isOperator
                  ? _t("admin.services.noApprovedActivitiesOperatorTitle")
                  : _t("admin.services.noApprovedActivitiesTitle")}
              </h2>
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                {_t("admin.services.noApprovedActivitiesDesc")}
              </p>
            </div>
            {!isOperator ? (
              <div className="pt-2">
                <a
                  href="/dashboard/requests"
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-sm shadow-lg shadow-amber-500/20 transition-all"
                >
                  <span>{_t("admin.services.requestActivityApprovalCta")}</span>
                  <ExternalLink className="w-4 h-4" aria-hidden="true" />
                </a>
              </div>
            ) : (
              <div className="max-w-lg mx-auto p-3.5 rounded-2xl bg-slate-950/75 border border-amber-500/30 text-amber-200 text-xs flex items-start gap-2.5 text-start">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <p className="leading-relaxed">
                  {_t("admin.services.operatorNeedsSuperApprovalNote")}
                </p>
              </div>
            )}
          </section>
        ) : (
          <>
            {/* Activities */}
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <h2 className="text-sm font-bold text-slate-300">
                  {isSuperAdmin
                    ? `الأنشطة — صلاحية السوبر أدمن (${enabledActivityIds.length} من ${activities.length})`
                    : isOperator
                      ? _t("admin.services.operatorActivitiesTitle", { count: activities.length })
                      : `النشاط المعتمد لحسابك (${activities.length})`}
                </h2>
                {!isSuperAdmin && !isOperator && (
                  <a
                    href="/dashboard/requests"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-300 hover:bg-amber-500/25 text-xs font-bold transition-all"
                  >
                    <span>{_t("ui.s1541")}</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
              {!isSuperAdmin && (
                <p className="text-xs text-slate-400 bg-slate-900/60 border border-slate-800 rounded-2xl px-4 py-3 leading-relaxed">
                  {isOperator ? _t("admin.services.operatorActivitiesHint") : _t("ui.s2092")}
                </p>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {activities.map((activity) => {
                  const title = activity.overrides.title || activity.title;
                  const isOpen = openActivity === activity.id;

                  return (
                    <div
                      key={activity.id}
                      className={`p-4 rounded-3xl border transition-all ${
                        activity.enabled
                          ? "bg-slate-900/80 border-amber-500/40"
                          : "bg-slate-900/40 border-slate-800"
                      } ${isOpen ? "ring-1 ring-amber-500/40" : ""}`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        {isSuperAdmin ? (
                          <button
                            type="button"
                            onClick={() => toggleActivity(activity.id, activity.locked)}
                            disabled={saving || activity.locked}
                            className={`shrink-0 w-9 h-9 rounded-xl flex items-center justify-center border transition-all disabled:opacity-50 ${
                              activity.enabled
                                ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-400"
                                : "bg-slate-800 border-slate-700 text-slate-500"
                            }`}
                            title={
                              activity.locked
                                ? _t("admin.services.requiresPro")
                                : activity.enabled
                                  ? _t("ui.s0974")
                                  : _t("ui.s1099")
                            }
                          >
                            {activity.enabled ? (
                              <Check className="w-4 h-4" />
                            ) : (
                              <X className="w-4 h-4" />
                            )}
                          </button>
                        ) : (
                          <span className="shrink-0 px-2.5 py-1 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] font-bold">
                            {_t("ui.s1890")}
                          </span>
                        )}

                        <button
                          type="button"
                          onClick={() => setOpenActivity(activity.id)}
                          className="flex-1 text-start"
                        >
                          <p className="font-bold text-white text-sm flex items-center gap-1.5 justify-end">
                            {activity.locked && (
                              <span className="text-[10px] px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-300 border border-rose-500/30">
                                {_t("admin.services.requiresProBadge")}
                              </span>
                            )}
                            {title}
                            <span>{activity.overrides.icon || activity.icon}</span>
                          </p>
                          <p className="text-[11px] text-slate-400 mt-1">
                            {activity.enabledServiceCount} / {activity.serviceCount} {_t("ui.s1320")}
                          </p>
                        </button>
                      </div>

                      {isSuperAdmin && activity.enabled && (
                        <button
                          type="button"
                          onClick={() =>
                            save({ featuredActivity: activity.id }, _t("ui.s1039"))
                          }
                          disabled={saving || activity.featured || activity.locked}
                          className={`mt-3 w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-bold border transition-all disabled:opacity-60 ${
                            featuredActivity === activity.id
                              ? "bg-amber-500/15 border-amber-500/40 text-amber-300"
                              : "bg-slate-800/60 border-slate-700 text-slate-400 hover:text-amber-300"
                          }`}
                        >
                          <Star className="w-3 h-3" />
                          {featuredActivity === activity.id ? _t("ui.s0787") : _t("ui.s0979")}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Services of selected activity */}
            {activeActivity && (
              <section className="space-y-3">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <h2 className="text-sm font-bold text-slate-300 flex items-center gap-2">
                    <Tag className="w-4 h-4 text-amber-400" />
                    <span>
                      {_t("ui.s1314")} {activeActivity.overrides.title || activeActivity.title}
                    </span>
                  </h2>
                  <Link
                    href={`/admin/interface/pages${query}#home-featured-services` as Route}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 text-xs font-bold transition-colors"
                  >
                    <Star className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{_t("admin.services.orderFeaturedHomeCta")}</span>
                  </Link>
                </div>

                {!activeActivity.enabled && (
                  <p className="p-4 rounded-2xl bg-amber-950/20 border border-amber-800/40 text-amber-300 text-xs font-bold">
                    {_t("ui.s0788")}
                  </p>
                )}

                <div className="space-y-2">
                  {activityServices.map((service) => (
                    <div
                      key={service.id}
                      className={`p-4 rounded-3xl border flex items-start gap-4 flex-wrap ${
                        service.enabled
                          ? "bg-slate-900/80 border-slate-700"
                          : "bg-slate-900/40 border-slate-800"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleService(service.id)}
                        disabled={saving || Boolean(activeActivity.locked)}
                        className={`shrink-0 w-9 h-9 rounded-xl flex items-center justify-center border transition-all disabled:opacity-50 ${
                          service.enabled
                            ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-400"
                            : "bg-slate-800 border-slate-700 text-slate-500"
                        }`}
                        title={service.enabled ? _t("ui.s0973") : _t("ui.s1098")}
                      >
                        {service.enabled ? <Check className="w-4 h-4" /> : <X className="w-4 h-4" />}
                      </button>

                      <div className="flex-1 min-w-[200px] text-start">
                        <p className="font-bold text-white text-sm flex items-center gap-1.5 justify-end">
                          {service.overrides.title || service.title}
                          <span>{service.overrides.icon || service.icon}</span>
                        </p>
                        <p className="text-[11px] text-slate-400 mt-1 line-clamp-2">
                          {service.overrides.description || service.description}
                        </p>
                        {featured === service.id && (
                          <span className="inline-flex items-center gap-1 mt-2 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/40 text-amber-300 text-[10px] font-bold">
                            <Star className="w-2.5 h-2.5" />
                            {_t("ui.s0585")}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <input
                          value={prices[service.id] ?? ""}
                          onChange={(e) =>
                            setPrices((prev) => ({ ...prev, [service.id]: e.target.value }))
                          }
                          placeholder={_t("ui.s0633")}
                          className="w-28 px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-100 text-start focus:outline-none focus:border-amber-500"
                        />
                        <button
                          type="button"
                          onClick={() => savePrice(service.id)}
                          disabled={saving}
                          className="p-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl transition-all disabled:opacity-50"
                          title={_t("ui.s1281")}
                        >
                          <Save className="w-3.5 h-3.5" />
                        </button>
                        {service.enabled && featured !== service.id && (
                          <button
                            type="button"
                            onClick={() => save({ featured: service.id }, _t("ui.s1038"))}
                            disabled={saving}
                            className="p-2 bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-amber-300 rounded-xl transition-all disabled:opacity-50"
                            title={_t("ui.s0976")}
                          >
                            <Star className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {/* مؤشر جاهزية صفحة الخدمة لمحركات البحث (Sprint 6 Anti-Doorway) */}
                      {service.enabled && (
                        <div className="w-full flex items-center justify-between pt-2.5 mt-1 border-t border-slate-800/80 text-[11px]">
                          <div className="flex items-center gap-1.5">
                            {Boolean(prices[service.id]?.trim() || service.price?.trim()) ? (
                              <span className="inline-flex items-center gap-1 text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-full font-medium">
                                <Globe className="w-3 h-3" />
                                {_t("ui.s1512")}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-amber-300 bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 rounded-full font-medium">
                                {_t("ui.s1303")}
                              </span>
                            )}
                          </div>

                          <a
                            href={`/subscriber/${tenant}/services/${service.id}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-slate-400 hover:text-amber-400 transition"
                          >
                            <span>{_t("ui.s1883")}</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </>
  );
}

export default function AdminServicesPage() {
  const { t: _t } = useLanguage();
  return (
    <Suspense fallback={<div className="text-slate-400 text-sm">{_t("ui.s1155")}</div>}>
      <AdminServicesContent />
    </Suspense>
  );
}
