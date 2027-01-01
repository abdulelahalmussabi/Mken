"use client";

import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { Route } from "next";
import {
  Inbox,
  RefreshCw,
  Search,
  Building2,
  ExternalLink,
  Plus,
  Save,
  CheckCircle2,
  Clock,
  AlertTriangle,
  MapPin,
  Mail,
  Phone,
  Sparkles,
  FileText,
  Settings,
  LayoutGrid,
  X,
  UserCheck,
} from "lucide-react";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import { useLanguage } from "@/context/LanguageContext";
import { clientAdminHome } from "@/lib/mken/saas";
import { buildRequestsApiUrl, consumeAdminJson } from "@/lib/mken/admin-prefetch";
import {
  buildActivityApprovalHref,
  findTenantsWithoutApprovedActivities,
} from "@/lib/mken/activity-status";
import {
  ONBOARDING_STATUSES,
  ONBOARDING_STATUS_LABELS,
  REQUEST_SOURCE_TYPES,
  SATISFACTION_STATUSES,
  SATISFACTION_STATUS_LABELS,
  SOURCE_LABELS,
  readRequestsStatusFromSearchParams,
  type AccountRequestItem,
  type OnboardingStatus,
  type PublishedTenantItem,
  type RequestSourceType,
  type RequestsStatusFilter,
  type RequestsSummary,
  type SatisfactionStatus,
} from "@/lib/mken/onboarding-requests";
import type { ClientType } from "@/types/database";
import type { TranslationKey } from "@/lib/i18n";

interface WorkflowDraft {
  onboardingStatus: OnboardingStatus;
  satisfactionStatus: SatisfactionStatus;
  satisfactionNote: string;
  assignedTo: string;
}

const SOURCE_BADGE_STYLES: Record<RequestSourceType, string> = {
  order: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  contact_message: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  preview: "bg-purple-500/15 text-purple-300 border-purple-500/30",
  trial: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
};

const ONBOARDING_BADGE_STYLES: Record<OnboardingStatus, string> = {
  new: "bg-blue-500/15 text-blue-300 border-blue-500/30",
  in_progress: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  awaiting_client_review: "bg-purple-500/15 text-purple-300 border-purple-500/30",
  approved: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  needs_changes: "bg-rose-500/15 text-rose-300 border-rose-500/30",
};

const SATISFACTION_BADGE_STYLES: Record<SatisfactionStatus, string> = {
  pending: "bg-slate-800 text-slate-300 border-slate-700",
  satisfied: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  needs_followup: "bg-rose-500/15 text-rose-300 border-rose-500/30",
};

const BUSINESS_TYPES: { id: ClientType; labelKey: TranslationKey }[] = [
  { id: "other", labelKey: "admin.clientType.other" },
  { id: "hotel", labelKey: "admin.clientType.hotel" },
  { id: "salon", labelKey: "admin.clientType.salon" },
  { id: "restaurant", labelKey: "admin.clientType.restaurant" },
  { id: "cafe", labelKey: "admin.clientType.cafe" },
  { id: "commerce", labelKey: "admin.clientType.commerce" },
];

function AdminAccountRequestsContent() {
  const { session, authLoading, isSuperAdmin, clients, saas, addClient } = useAdmin();
  const { showToast } = useApp();
  const { locale, dir, t } = useLanguage();
  const router = useRouter();
  const searchParams = useSearchParams();
  const isEn = locale === "en";
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  const [requests, setRequests] = useState<AccountRequestItem[]>([]);
  const [publishedTenants, setPublishedTenants] = useState<PublishedTenantItem[]>([]);
  const [publishedCount, setPublishedCount] = useState<number>(0);
  const [summary, setSummary] = useState<RequestsSummary | null>(null);
  const [migrationPending, setMigrationPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [hasLoadedRequests, setHasLoadedRequests] = useState(false);
  const [hasLoadedPublished, setHasLoadedPublished] = useState(false);
  const [error, setError] = useState("");
  const lastFetchedUrlRef = useRef("");
  const authLoadingRef = useRef(authLoading);
  useEffect(() => {
    authLoadingRef.current = authLoading;
  }, [authLoading]);

  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<RequestsStatusFilter>(() =>
    readRequestsStatusFromSearchParams(searchParams)
  );
  const [satisfactionFilter, setSatisfactionFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchQuery.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const searchParamsKey = searchParams.toString();
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) setStatusFilter(readRequestsStatusFromSearchParams(searchParams));
    });
    return () => {
      active = false;
    };
  }, [searchParams, searchParamsKey]);

  const handleStatusFilterChange = (nextStatus: RequestsStatusFilter) => {
    setStatusFilter(nextStatus);
    const params = new URLSearchParams(searchParams.toString());
    params.delete("onboardingStatus");
    params.delete("filter");
    if (nextStatus === "all") {
      params.delete("status");
    } else if (nextStatus === "approved") {
      params.set("status", "published");
    } else {
      params.set("status", nextStatus);
    }
    const qs = params.toString();
    router.replace((qs ? `/admin/requests?${qs}` : "/admin/requests") as Route);
  };

  const [drafts, setDrafts] = useState<Record<string, WorkflowDraft>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [creatingId, setCreatingId] = useState<string | null>(null);

  const [showNewModal, setShowNewModal] = useState(false);
  const [newBizBusy, setNewBizBusy] = useState(false);
  const [newBiz, setNewBiz] = useState({
    slug: "",
    name: "",
    tagline: "",
    type: "other" as ClientType,
    phone: "",
    whatsapp: "",
    email: "",
    location: "",
  });

  useEffect(() => {
    if (authLoading) return;
    if (session?.role === "client") {
      router.replace(
        (session.access === "sales" ? "/admin/sales" : clientAdminHome(saas)) as Route
      );
    }
  }, [authLoading, session, saas, router]);

  const loadRequests = useCallback(
    async (forceFresh = false) => {
      if (session?.role === "client") return;
      if (!authLoadingRef.current && !session) return;
      const url = buildRequestsApiUrl({
        source: sourceFilter,
        status: statusFilter,
        satisfactionStatus: satisfactionFilter,
        q: debouncedQuery,
      });
      if (!forceFresh && lastFetchedUrlRef.current === url) return;
      lastFetchedUrlRef.current = url;
      setLoading(true);
      setError("");
      try {
        const res = await consumeAdminJson<{
          success?: boolean;
          message?: string;
          requests?: AccountRequestItem[];
          publishedTenants?: PublishedTenantItem[];
          publishedCount?: number;
          summary?: RequestsSummary;
          migrationPending?: boolean;
        }>(url, { forceFresh });
        if (res.status === 401 && authLoadingRef.current) {
          lastFetchedUrlRef.current = "";
          return;
        }
        const data = res.data;
        if (!res.ok || !data?.success) {
          setError(data?.message || tRef.current("admin.requests.loadFailed"));
          if (!hasLoadedRequests && statusFilter !== "approved") setRequests([]);
          if (!hasLoadedPublished && statusFilter === "approved") setPublishedTenants([]);
          return;
        }
        const list = (data.requests || []) as AccountRequestItem[];
        setRequests(list);
        if (Array.isArray(data.publishedTenants)) {
          setPublishedTenants(data.publishedTenants as PublishedTenantItem[]);
          setHasLoadedPublished(true);
        } else if (statusFilter === "approved") {
          setPublishedTenants([]);
          setHasLoadedPublished(true);
        }
        if (typeof data.publishedCount === "number") {
          setPublishedCount(data.publishedCount);
        } else if (typeof data.summary?.publishedCount === "number") {
          setPublishedCount(data.summary.publishedCount);
        } else if (Array.isArray(data.publishedTenants)) {
          setPublishedCount(data.publishedTenants.length);
        }
        if (statusFilter !== "approved") {
          setHasLoadedRequests(true);
        }
        setSummary(data.summary || null);
        setMigrationPending(Boolean(data.migrationPending));
        setDrafts(
          Object.fromEntries(
            list.map((item) => [
              item.id,
              {
                onboardingStatus: item.onboardingStatus,
                satisfactionStatus: item.satisfactionStatus,
                satisfactionNote: item.satisfactionNote,
                assignedTo: item.assignedTo,
              },
            ])
          )
        );
      } catch {
        setError(tRef.current("admin.requests.serverError"));
      } finally {
        setLoading(false);
      }
    },
    [
      session,
      sourceFilter,
      statusFilter,
      satisfactionFilter,
      debouncedQuery,
      hasLoadedRequests,
      hasLoadedPublished,
    ]
  );

  useEffect(() => {
    void loadRequests(false);
  }, [loadRequests, authLoading]);

  if (session?.role === "client") return null;

  const isPublishedView = statusFilter === "approved";
  const tenantsWithoutActivities = findTenantsWithoutApprovedActivities(clients);

  const patchDraft = (id: string, partial: Partial<WorkflowDraft>) => {
    setDrafts((prev) => ({
      ...prev,
      [id]: {
        ...(prev[id] || {
          onboardingStatus: "new",
          satisfactionStatus: "pending",
          satisfactionNote: "",
          assignedTo: "",
        }),
        ...partial,
      },
    }));
  };

  const handleSaveWorkflow = async (item: AccountRequestItem) => {
    const draft = drafts[item.id];
    if (!draft) return;
    setSavingId(item.id);
    try {
      const res = await fetch("/api/admin/requests", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceType: item.sourceType,
          sourceId: item.sourceId,
          onboardingStatus: draft.onboardingStatus,
          satisfactionStatus: draft.satisfactionStatus,
          satisfactionNote: draft.satisfactionNote,
          assignedTo: draft.assignedTo,
          clientSlug: item.clientSlug || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || t("admin.requests.saveFailed"), "error");
        return;
      }
      showToast(t("admin.requests.statusUpdated"), "success");
      await loadRequests(true);
    } catch {
      showToast(t("admin.requests.serverError"), "error");
    } finally {
      setSavingId(null);
    }
  };

  const handleCreateBusinessFromRequest = async (item: AccountRequestItem) => {
    setCreatingId(item.id);
    try {
      const res = await fetch("/api/admin/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceType: item.sourceType,
          sourceId: item.sourceId,
          slug: item.suggestedSlug,
          name: item.businessName,
          phone: item.phone,
          whatsapp: item.phone,
          email: item.email,
          mapsUrl: item.mapsUrl,
          type: item.businessType,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || t("admin.requests.createFailed"), "error");
        return;
      }
      const createdSlug = data.client?.slug || item.suggestedSlug;
      showToast(
        data.existing
          ? t("admin.requests.linkedExisting", { slug: createdSlug })
          : t("admin.requests.createdWebPage", { slug: createdSlug }),
        "success"
      );
      await loadRequests(true);
    } catch {
      showToast(t("admin.requests.serverError"), "error");
    } finally {
      setCreatingId(null);
    }
  };

  const handleCreateDirectBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBiz.slug.trim() || !newBiz.name.trim()) return;
    setNewBizBusy(true);
    try {
      const slug = newBiz.slug.trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
      const res = await addClient({
        slug,
        name: newBiz.name.trim(),
        tagline: newBiz.tagline.trim() || `الصفحة الرسمية لـ ${newBiz.name.trim()}`,
        subtitle: "",
        type: newBiz.type,
        phone: newBiz.phone.trim(),
        whatsapp: newBiz.whatsapp.trim() || newBiz.phone.trim(),
        email: newBiz.email.trim() || undefined,
        location: newBiz.location.trim() || "المملكة العربية السعودية",
        rating: "",
        reviewsCount: "",
        heroImage: "",
        demoNotice: `✨ موقع ${newBiz.name.trim()} على منصة مكّن`,
        adminEmail: newBiz.email.trim() || `${slug}@onboarding.mken.live`,
        theme: "none",
        active: true,
        createdAt: new Date().toISOString(),
      });
      if (!res.success) {
        showToast(res.message || t("admin.requests.createFailed"), "error");
        return;
      }
      showToast(t("admin.requests.createdWebPage", { slug }), "success");
      setShowNewModal(false);
      setNewBiz({
        slug: "",
        name: "",
        tagline: "",
        type: "other",
        phone: "",
        whatsapp: "",
        email: "",
        location: "",
      });
      router.push(`/admin/settings?client=${encodeURIComponent(slug)}` as Route);
    } finally {
      setNewBizBusy(false);
    }
  };

  return (
    <div dir={dir} className="space-y-6 text-start">
      {/* Header */}
      <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs font-bold">
              {isPublishedView ? (
                <CheckCircle2 className="w-3.5 h-3.5" />
              ) : (
                <Inbox className="w-3.5 h-3.5" />
              )}
              <span>{t("admin.requests.badge")}</span>
            </div>
            <h1 className="text-2xl font-extrabold text-white">
              {isPublishedView
                ? t("admin.requests.publishedTitle")
                : t("admin.requests.title")}
            </h1>
            <p className="text-xs text-slate-400">
              {isPublishedView
                ? t("admin.requests.publishedSubtitle")
                : t("admin.requests.subtitle")}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadRequests(true)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs rounded-xl transition-all disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>{t("admin.requests.refresh")}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowNewModal(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl shadow-md transition-all"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t("admin.requests.newBusinessBtn")}</span>
            </button>
          </div>
        </div>

        {/* Summary KPIs */}
        {summary && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              {
                label: t("admin.requests.statTotal"),
                value: summary.total,
                icon: Inbox,
                color: "text-slate-200",
              },
              {
                label: t("admin.requests.statNew"),
                value: summary.byOnboardingStatus.new,
                icon: Sparkles,
                color: "text-blue-400",
              },
              {
                label: t("admin.requests.statInProgress"),
                value: summary.byOnboardingStatus.in_progress,
                icon: Clock,
                color: "text-amber-400",
              },
              {
                label: t("admin.requests.statAwaitingReview"),
                value: summary.byOnboardingStatus.awaiting_client_review,
                icon: UserCheck,
                color: "text-purple-400",
              },
              {
                label: t("admin.requests.statApprovedFollowup"),
                value: (
                  <bdi dir="ltr" className="tabular-nums">
                    {summary.byOnboardingStatus.approved} / {summary.bySatisfactionStatus.needs_followup}
                  </bdi>
                ),
                icon: CheckCircle2,
                color: "text-emerald-400",
              },
            ].map((stat) => (
              <div
                key={stat.label}
                className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-1"
              >
                <stat.icon className={`w-4 h-4 ${stat.color}`} />
                <p className="text-lg font-black text-white">{stat.value}</p>
                <p className="text-[11px] text-slate-400">{stat.label}</p>
              </div>
            ))}
            <Link
              href={"/admin/requests?status=published" as Route}
              data-testid="stat-published-counter"
              className={`p-3.5 rounded-2xl border space-y-1 transition-colors block ${
                isPublishedView
                  ? "bg-emerald-950/50 border-emerald-500/50"
                  : "bg-slate-950/70 border-slate-800 hover:border-emerald-500/40"
              }`}
            >
              <Building2 className="w-4 h-4 text-emerald-400" />
              <p className="text-lg font-black text-white">{publishedCount}</p>
              <p className="text-[11px] text-emerald-300 font-bold">
                {t("admin.requests.statPublished")}
              </p>
            </Link>
          </div>
        )}

        {migrationPending && (
          <div className="p-3.5 rounded-2xl bg-amber-950/40 border border-amber-500/40 text-amber-200 text-xs flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>{t("admin.requests.migrationPending")}</span>
          </div>
        )}
      </div>

      {/* Filters */}
      <div className="p-4 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-3">
        {!isPublishedView && (
          <div dir={dir} className="flex flex-wrap gap-2">
            <button
              type="button"
              dir={dir}
              onClick={() => setSourceFilter("all")}
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${
                sourceFilter === "all"
                  ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                  : "bg-slate-950 text-slate-400 border-slate-800 hover:text-white"
              }`}
            >
              <span>{t("admin.requests.allSources")}</span>
              {summary ? (
                <bdi dir="ltr" className="tabular-nums">
                  ({summary.total})
                </bdi>
              ) : null}
            </button>
            {REQUEST_SOURCE_TYPES.map((src) => (
              <button
                key={src}
                type="button"
                dir={dir}
                onClick={() => setSourceFilter(src)}
                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${
                  sourceFilter === src
                    ? SOURCE_BADGE_STYLES[src]
                    : "bg-slate-950 text-slate-400 border-slate-800 hover:text-white"
                }`}
              >
                <span>{isEn ? SOURCE_LABELS[src].en : SOURCE_LABELS[src].ar}</span>
                {summary ? (
                  <bdi dir="ltr" className="tabular-nums">
                    ({summary.bySource[src]})
                  </bdi>
                ) : null}
              </button>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-500 absolute start-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("admin.requests.searchPlaceholder")}
              className="w-full ps-9 pe-3 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-amber-500"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => handleStatusFilterChange(e.target.value as RequestsStatusFilter)}
            className="px-3 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-100 focus:outline-none focus:border-amber-500"
          >
            <option value="all">{t("admin.requests.allStatuses")}</option>
            {ONBOARDING_STATUSES.map((st) => (
              <option key={st} value={st}>
                {st === "approved"
                  ? t("admin.nav.operatorPublished")
                  : isEn
                    ? ONBOARDING_STATUS_LABELS[st].en
                    : ONBOARDING_STATUS_LABELS[st].ar}
              </option>
            ))}
            <option value="pending_activities">{t("admin.nav.operatorPendingActivities")}</option>
          </select>

          <select
            value={satisfactionFilter}
            onChange={(e) => setSatisfactionFilter(e.target.value)}
            disabled={isPublishedView}
            className="px-3 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-100 focus:outline-none focus:border-amber-500 disabled:opacity-50"
          >
            <option value="all">{t("admin.requests.allSatisfaction")}</option>
            {SATISFACTION_STATUSES.map((st) => (
              <option key={st} value={st}>
                {isEn ? SATISFACTION_STATUS_LABELS[st].en : SATISFACTION_STATUS_LABELS[st].ar}
              </option>
            ))}
          </select>
        </div>
      </div>

      {statusFilter === "pending_activities" && (
        <div className="p-4 sm:p-5 rounded-3xl bg-amber-950/30 border border-amber-500/35 text-amber-100 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="space-y-0.5 text-xs">
              <p className="font-extrabold text-amber-300">
                {t("admin.requests.pendingActivitiesNoticeTitle")}
              </p>
              <p className="text-[11px] text-slate-300 leading-relaxed">
                {t("admin.requests.pendingActivitiesNoticeDesc")}
              </p>
            </div>
            <Link
              href={"/admin/services" as Route}
              className="shrink-0 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold transition-colors"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>{t("admin.requests.openServicesBtn")}</span>
            </Link>
          </div>

          {tenantsWithoutActivities.length > 0 && (
            <div className="pt-3 border-t border-amber-500/25 space-y-3">
              <div className="space-y-0.5">
                <h2 className="text-xs font-extrabold text-amber-200 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
                  <span>
                    {t("admin.requests.zeroActivitiesHeading", {
                      count: tenantsWithoutActivities.length,
                    })}
                  </span>
                </h2>
                <p className="text-[11px] text-amber-100/75 leading-relaxed">
                  {t("admin.requests.zeroActivitiesDesc")}
                </p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {tenantsWithoutActivities.map((client) => (
                  <div
                    key={client.slug}
                    className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-2xl bg-slate-950/75 border border-amber-500/30"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-extrabold text-white truncate">
                        {client.name || client.slug}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 mt-0.5">
                        <code className="text-[10px] font-mono text-amber-300/80" dir="ltr">
                          /{client.slug}
                        </code>
                        {!isSuperAdmin && (
                          <span className="text-[10px] font-bold text-amber-300/90">
                            {t("admin.requests.zeroActivitiesOperatorNote")}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Link
                        href={`/admin/client/${encodeURIComponent(client.slug)}` as Route}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-bold"
                      >
                        <Building2 className="w-3 h-3" />
                        <span>{t("admin.nav.businessProfile")}</span>
                      </Link>
                      <Link
                        href={buildActivityApprovalHref(client.slug) as Route}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-[11px] font-extrabold transition-colors"
                      >
                        <LayoutGrid className="w-3 h-3" />
                        <span>
                          {isSuperAdmin
                            ? t("admin.activitiesAlert.approveAction")
                            : t("admin.nav.services")}
                        </span>
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Published Tenants View (`?status=published`) */}
      {isPublishedView ? (
        loading && !hasLoadedPublished ? (
          <div className="space-y-3">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="h-28 rounded-3xl bg-slate-900/60 border border-slate-800 animate-pulse"
              />
            ))}
          </div>
        ) : error ? (
          <div className="p-6 rounded-3xl bg-rose-950/30 border border-rose-800/50 text-rose-300 text-sm font-bold text-center">
            {error}
          </div>
        ) : publishedTenants.length === 0 ? (
          <div
            data-testid="published-tenants-empty"
            className="p-12 rounded-3xl bg-slate-900/70 border border-slate-800 text-center space-y-2"
          >
            <Building2 className="w-10 h-10 text-slate-600 mx-auto" />
            <p className="text-sm font-bold text-slate-300">
              {t("admin.requests.publishedEmpty")}
            </p>
          </div>
        ) : (
          <section
            data-testid="published-tenants-list"
            className={`space-y-4 transition-opacity ${loading ? "opacity-75" : ""}`}
          >
            <div className="flex items-center justify-between gap-2 px-1">
              <h2 className="text-sm font-extrabold text-emerald-300 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  {t("admin.requests.publishedHeading", { count: publishedTenants.length })}
                </span>
              </h2>
            </div>

            <div className="space-y-3">
              {publishedTenants.map((tenant) => {
                const planLabel = isEn ? tenant.planNameEn : tenant.planNameAr;
                const activityLabel = tenant.hasApprovedActivities
                  ? tenant.approvedActivitiesCount === 1
                    ? t("admin.requests.publishedActivitiesSingle")
                    : t("admin.requests.publishedActivitiesApproved", {
                        count: tenant.approvedActivitiesCount,
                      })
                  : t("admin.requests.publishedActivitiesPending");

                return (
                  <article
                    key={tenant.slug}
                    className="p-5 rounded-3xl bg-slate-900/85 border border-slate-800 shadow-lg flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4"
                  >
                    <div className="space-y-2 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-extrabold text-white truncate">
                          {tenant.name}
                        </h3>
                        <code
                          dir="ltr"
                          className="px-2.5 py-0.5 rounded-full bg-slate-950 border border-slate-800 text-xs font-mono font-bold text-emerald-300"
                        >
                          /{tenant.slug}
                        </code>
                        {planLabel && (
                          <span className="px-2.5 py-0.5 rounded-full bg-sky-500/15 border border-sky-500/30 text-sky-300 text-[11px] font-bold">
                            {t("admin.requests.publishedPlan", { plan: planLabel })}
                          </span>
                        )}
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                            tenant.hasApprovedActivities && !tenant.hasPendingActivities
                              ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                              : "bg-amber-500/15 text-amber-300 border-amber-500/30"
                          }`}
                        >
                          {activityLabel}
                        </span>
                      </div>

                      {(tenant.phone || tenant.email) && (
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
                          {tenant.phone && (
                            <span className="inline-flex items-center gap-1 font-mono" dir="ltr">
                              <Phone className="w-3.5 h-3.5 text-slate-500" />
                              {tenant.phone}
                            </span>
                          )}
                          {tenant.email && (
                            <span className="inline-flex items-center gap-1 font-mono" dir="ltr">
                              <Mail className="w-3.5 h-3.5 text-slate-500" />
                              {tenant.email}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <Link
                        href={`/admin/client/${encodeURIComponent(tenant.slug)}` as Route}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition-colors"
                      >
                        <Building2 className="w-3.5 h-3.5" />
                        <span>{t("admin.requests.publishedLinkProfile")}</span>
                      </Link>
                      <Link
                        href={`/admin/settings?client=${encodeURIComponent(tenant.slug)}` as Route}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition-colors"
                      >
                        <Settings className="w-3.5 h-3.5" />
                        <span>{t("admin.requests.publishedLinkSettings")}</span>
                      </Link>
                      <Link
                        href={`/admin/interface/identity?client=${encodeURIComponent(tenant.slug)}` as Route}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-emerald-300 text-xs font-bold transition-colors"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>{t("admin.requests.publishedLinkIdentity")}</span>
                      </Link>
                      <Link
                        href={`/subscriber/${encodeURIComponent(tenant.slug)}` as Route}
                        target="_blank"
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-xs font-bold transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>{t("admin.requests.publishedLinkStorefront")}</span>
                      </Link>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )
      ) : loading && !hasLoadedRequests ? (
        <div className="space-y-4">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-44 rounded-3xl bg-slate-900/60 border border-slate-800 animate-pulse"
            />
          ))}
        </div>
      ) : error ? (
        <div className="p-6 rounded-3xl bg-rose-950/30 border border-rose-800/50 text-rose-300 text-sm font-bold text-center">
          {error}
        </div>
      ) : requests.length === 0 ? (
        statusFilter === "pending_activities" && tenantsWithoutActivities.length > 0 ? null : (
          <div className="p-12 rounded-3xl bg-slate-900/70 border border-slate-800 text-center space-y-2">
            <Inbox className="w-10 h-10 text-slate-600 mx-auto" />
            <p className="text-sm font-bold text-slate-300">
              {t("admin.requests.empty")}
            </p>
          </div>
        )
      ) : (
        <div className={`space-y-4 transition-opacity ${loading ? "opacity-75" : ""}`}>
          {requests.map((item) => {
            const draft = drafts[item.id] || {
              onboardingStatus: item.onboardingStatus,
              satisfactionStatus: item.satisfactionStatus,
              satisfactionNote: item.satisfactionNote,
              assignedTo: item.assignedTo,
            };
            const isSaving = savingId === item.id;
            const isCreating = creatingId === item.id;

            return (
              <article
                key={item.id}
                className="p-5 rounded-3xl bg-slate-900/85 border border-slate-800 shadow-lg space-y-4"
              >
                {/* Top Row */}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${SOURCE_BADGE_STYLES[item.sourceType]}`}
                      >
                        {isEn ? SOURCE_LABELS[item.sourceType].en : SOURCE_LABELS[item.sourceType].ar}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${ONBOARDING_BADGE_STYLES[item.onboardingStatus]}`}
                      >
                        {isEn
                          ? ONBOARDING_STATUS_LABELS[item.onboardingStatus].en
                          : ONBOARDING_STATUS_LABELS[item.onboardingStatus].ar}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${SATISFACTION_BADGE_STYLES[item.satisfactionStatus]}`}
                      >
                        {isEn
                          ? SATISFACTION_STATUS_LABELS[item.satisfactionStatus].en
                          : SATISFACTION_STATUS_LABELS[item.satisfactionStatus].ar}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {new Date(item.createdAt).toLocaleString(isEn ? "en-US" : "ar-SA")}
                      </span>
                    </div>

                    <h2 className="text-base font-extrabold text-white truncate">
                      {item.businessName}
                    </h2>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
                      {item.contactName && item.contactName !== item.businessName && (
                        <span>{item.contactName}</span>
                      )}
                      {item.email && (
                        <span className="inline-flex items-center gap-1 font-mono" dir="ltr">
                          <Mail className="w-3.5 h-3.5 text-slate-500" />
                          {item.email}
                        </span>
                      )}
                      {item.phone && (
                        <span className="inline-flex items-center gap-1 font-mono" dir="ltr">
                          <Phone className="w-3.5 h-3.5 text-slate-500" />
                          {item.phone}
                        </span>
                      )}
                      {item.mapsUrl && (
                        <a
                          href={item.mapsUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 underline"
                        >
                          <MapPin className="w-3.5 h-3.5" />
                          <span>{t("admin.requests.googleMapsLink")}</span>
                        </a>
                      )}
                    </div>

                    {item.notes && (
                      <p className="text-xs text-slate-300 bg-slate-950/70 border border-slate-800/80 rounded-xl p-3 leading-relaxed whitespace-pre-wrap">
                        {item.notes}
                      </p>
                    )}
                  </div>

                  {/* Business Action / Quick Links */}
                  <div className="flex flex-col items-stretch sm:items-end gap-2 shrink-0">
                    {item.clientSlug ? (
                      <>
                        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs font-mono font-bold">
                          <Building2 className="w-3.5 h-3.5" />
                          <span>/{item.clientSlug}</span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <Link
                            href={`/admin/client/${encodeURIComponent(item.clientSlug)}` as Route}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-bold"
                          >
                            <Building2 className="w-3 h-3" />
                            <span>{t("admin.requests.linkProfile")}</span>
                          </Link>
                          <Link
                            href={`/admin/settings?client=${encodeURIComponent(item.clientSlug)}` as Route}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-bold"
                          >
                            <Settings className="w-3 h-3" />
                            <span>{t("admin.requests.linkSettings")}</span>
                          </Link>
                          <Link
                            href={`/admin/interface/pages?client=${encodeURIComponent(item.clientSlug)}` as Route}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-bold"
                          >
                            <FileText className="w-3 h-3" />
                            <span>{t("admin.requests.linkPages")}</span>
                          </Link>
                          <Link
                            href={`/admin/services?client=${encodeURIComponent(item.clientSlug)}` as Route}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-bold"
                          >
                            <LayoutGrid className="w-3 h-3" />
                            <span>{t("admin.nav.services")}</span>
                          </Link>
                          <Link
                            href={`/subscriber/${encodeURIComponent(item.clientSlug)}` as Route}
                            target="_blank"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-[11px] font-bold"
                          >
                            <ExternalLink className="w-3 h-3" />
                            <span>{t("admin.requests.linkPreview")}</span>
                          </Link>
                        </div>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={isCreating}
                        onClick={() => void handleCreateBusinessFromRequest(item)}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs shadow-md transition-all disabled:opacity-50"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>
                          {isCreating
                            ? t("admin.requests.creating")
                            : t("admin.requests.createFromRequest")}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Onboarding & Satisfaction Controls */}
                <div className="pt-3 border-t border-slate-800/80 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-bold text-slate-400">
                      {t("admin.requests.fieldOnboardingStatus")}
                    </label>
                    <select
                      value={draft.onboardingStatus}
                      onChange={(e) =>
                        patchDraft(item.id, { onboardingStatus: e.target.value as OnboardingStatus })
                      }
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                    >
                      {ONBOARDING_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {isEn ? ONBOARDING_STATUS_LABELS[st].en : ONBOARDING_STATUS_LABELS[st].ar}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] font-bold text-slate-400">
                      {t("admin.requests.fieldSatisfactionStatus")}
                    </label>
                    <select
                      value={draft.satisfactionStatus}
                      onChange={(e) =>
                        patchDraft(item.id, {
                          satisfactionStatus: e.target.value as SatisfactionStatus,
                        })
                      }
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                    >
                      {SATISFACTION_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {isEn
                            ? SATISFACTION_STATUS_LABELS[st].en
                            : SATISFACTION_STATUS_LABELS[st].ar}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] font-bold text-slate-400">
                      {t("admin.requests.fieldAssignedTo")}
                    </label>
                    <input
                      type="text"
                      value={draft.assignedTo}
                      onChange={(e) => patchDraft(item.id, { assignedTo: e.target.value })}
                      placeholder={session?.email || t("admin.requests.assignedToPlaceholder")}
                      className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                    />
                  </div>

                  <div className="flex items-end gap-2">
                    <div className="flex-1 space-y-1">
                      <label className="block text-[11px] font-bold text-slate-400">
                        {t("admin.requests.fieldSatisfactionNote")}
                      </label>
                      <input
                        type="text"
                        value={draft.satisfactionNote}
                        onChange={(e) => patchDraft(item.id, { satisfactionNote: e.target.value })}
                        placeholder={t("admin.requests.satisfactionNotePlaceholder")}
                        className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={isSaving || migrationPending}
                      onClick={() => void handleSaveWorkflow(item)}
                      className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs disabled:opacity-50"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{isSaving ? "..." : t("admin.requests.saveBtn")}</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Direct New Web-Page Business Modal (no password field for operator) */}
      {showNewModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-md p-4">
          <form
            onSubmit={handleCreateDirectBusiness}
            className="bg-slate-900 border border-emerald-500/30 rounded-3xl p-6 max-w-lg w-full space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-extrabold text-white flex items-center gap-2 text-base">
                <Building2 className="w-5 h-5 text-emerald-400" />
                <span>{t("admin.requests.newModalTitle")}</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowNewModal(false)}
                className="text-slate-500 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-400">
              {t("admin.requests.newModalDesc")}
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-300">
                  {t("admin.requests.fieldSlug")} *
                </label>
                <input
                  required
                  dir="ltr"
                  value={newBiz.slug}
                  onChange={(e) => setNewBiz((p) => ({ ...p, slug: e.target.value }))}
                  placeholder={t("admin.requests.slugPlaceholder")}
                  className="w-full px-3 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-300">
                  {t("admin.requests.fieldBusinessName")} *
                </label>
                <input
                  required
                  value={newBiz.name}
                  onChange={(e) => setNewBiz((p) => ({ ...p, name: e.target.value }))}
                  placeholder={t("admin.requests.businessNamePlaceholder")}
                  className="w-full px-3 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-300">
                  {t("admin.requests.fieldBusinessType")}
                </label>
                <select
                  value={newBiz.type}
                  onChange={(e) => setNewBiz((p) => ({ ...p, type: e.target.value as ClientType }))}
                  className="w-full px-3 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
                >
                  {BUSINESS_TYPES.map((bt) => (
                    <option key={bt.id} value={bt.id}>
                      {t(bt.labelKey)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-300">
                  {t("admin.requests.fieldEmail")}
                </label>
                <input
                  type="email"
                  dir="ltr"
                  value={newBiz.email}
                  onChange={(e) => setNewBiz((p) => ({ ...p, email: e.target.value }))}
                  placeholder={t("admin.requests.emailPlaceholder")}
                  className="w-full px-3 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-300">
                  {t("admin.requests.fieldPhone")}
                </label>
                <input
                  dir="ltr"
                  value={newBiz.phone}
                  onChange={(e) => setNewBiz((p) => ({ ...p, phone: e.target.value }))}
                  placeholder="05XXXXXXXX"
                  className="w-full px-3 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-300">
                  {t("admin.requests.fieldWhatsapp")}
                </label>
                <input
                  dir="ltr"
                  value={newBiz.whatsapp}
                  onChange={(e) => setNewBiz((p) => ({ ...p, whatsapp: e.target.value }))}
                  placeholder="9665XXXXXXXX"
                  className="w-full px-3 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <label className="block text-xs font-bold text-slate-300">
                  {t("admin.requests.fieldTagline")}
                </label>
                <input
                  value={newBiz.tagline}
                  onChange={(e) => setNewBiz((p) => ({ ...p, tagline: e.target.value }))}
                  className="w-full px-3 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <label className="block text-xs font-bold text-slate-300">
                  {t("admin.requests.fieldLocation")}
                </label>
                <input
                  value={newBiz.location}
                  onChange={(e) => setNewBiz((p) => ({ ...p, location: e.target.value }))}
                  placeholder={t("admin.requests.locationPlaceholder")}
                  className="w-full px-3 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div className="flex items-center gap-3 pt-2">
              <button
                type="submit"
                disabled={newBizBusy || !newBiz.slug.trim() || !newBiz.name.trim()}
                className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs rounded-xl transition-all disabled:opacity-50"
              >
                {newBizBusy
                  ? t("admin.requests.creating")
                  : t("admin.requests.createBusinessBtn")}
              </button>
              <button
                type="button"
                onClick={() => setShowNewModal(false)}
                className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs rounded-xl"
              >
                {t("admin.requests.cancelBtn")}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export default function AdminAccountRequestsPage() {
  return (
    <Suspense fallback={null}>
      <AdminAccountRequestsContent />
    </Suspense>
  );
}
