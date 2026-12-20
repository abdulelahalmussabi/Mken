"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, Link2 } from "lucide-react";
import GbpSeoPanel from "@/components/GbpSeoPanel";
import GbpAttributesAndCategories from "@/components/GbpAttributesAndCategories";
import TenantSeoHeroCards from "@/components/TenantSeoHeroCards";
import { ADMIN_INPUT, useAdminTenant } from "@/components/AdminPageTabs";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import type { GbpLocation } from "@/lib/mken/gbp";
import { useLanguage } from "@/context/LanguageContext";
import type {
  MerchantLocalVisibilityMetrics,
  VisibilityPeriodKey,
} from "@/lib/mken/gbp-metrics";

function isQuotaMessage(message: string): boolean {
  return /حصّة 0|Basic API Access|quota|RESOURCE_EXHAUSTED|مزامنة فروع حساب بيزنس غير متاحة/i.test(
    message
  );
}

export default function GbpLocalSeoWorkspace() {
  const { t: _t } = useLanguage();
  const { tenant, query, isSuperAdmin, authLoading } = useAdminTenant();
  const { session } = useAdmin();
  const { showToast } = useApp();
  const router = useRouter();
  const [brandName, setBrandName] = useState("");
  const [siteUrl, setSiteUrl] = useState("");
  const [loading, setLoading] = useState(true);
  const [gbpConnected, setGbpConnected] = useState(false);
  const [gbpBusy, setGbpBusy] = useState(false);
  const [gbpLocations, setGbpLocations] = useState<GbpLocation[]>([]);
  const [gbpLocationId, setGbpLocationId] = useState("");
  const [gbpLocationError, setGbpLocationError] = useState("");
  const [mapsUrlInput, setMapsUrlInput] = useState("");
  const [mapsBound, setMapsBound] = useState(false);
  const [mapsListingName, setMapsListingName] = useState("");
  const [quotaBlocked, setQuotaBlocked] = useState(false);
  const [mapsAuditGen, setMapsAuditGen] = useState(0);

  // مؤشرات الظهور المحلي المحسوبة من المصادر المربوطة
  const [visibilityPeriod, setVisibilityPeriod] = useState<VisibilityPeriodKey>("30d");
  const [visibilityMetrics, setVisibilityMetrics] = useState<MerchantLocalVisibilityMetrics | null>(null);
  const [syncingMetrics, setSyncingMetrics] = useState(false);
  const [napScore, setNapScore] = useState<number | null>(null);

  const loadVisibilityMetrics = useCallback(
    async (periodKey: VisibilityPeriodKey) => {
      if (!tenant) return;
      try {
        const res = await fetch(
          `/api/google-business?action=visibility-metrics&period=${encodeURIComponent(periodKey)}${query ? `&${query.slice(1)}` : ""}`
        );
        const data = await res.json();
        if (res.ok && data.success && data.metrics) {
          setVisibilityMetrics(data.metrics as MerchantLocalVisibilityMetrics);
        }
      } catch {
        /* keep previous metrics */
      }
    },
    [tenant, query]
  );

  const syncVisibilityMetrics = async () => {
    if (!tenant) return;
    setSyncingMetrics(true);
    try {
      const res = await fetch(`/api/google-business${query}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sync-visibility-metrics", period: visibilityPeriod }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّرت مزامنة مقاييس الظهور", "error");
        return;
      }
      if (data.metrics) {
        setVisibilityMetrics(data.metrics as MerchantLocalVisibilityMetrics);
      }
      showToast("تم تحديث مقاييس الظهور المحلي من المصادر المربوطة", "success");
    } catch {
      showToast("تعذّر الاتصال بالخادم", "error");
    } finally {
      setSyncingMetrics(false);
    }
  };

  const load = useCallback(async () => {
    if (authLoading) return;
    if (!tenant) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [gbpRes, settingsRes, domainRes, metricsRes] = await Promise.all([
        fetch(`/api/google-business${query}`),
        fetch(`/api/settings${query}`),
        fetch(`/api/admin/domains${query}`),
        fetch(
          `/api/google-business?action=visibility-metrics&period=${encodeURIComponent(visibilityPeriod)}${query ? `&${query.slice(1)}` : ""}`
        ).catch(() => null),
      ]);
      const gbp = await gbpRes.json();
      const connected = Boolean(gbpRes.ok && gbp.success && gbp.connected);
      setGbpConnected(connected);
      setGbpLocations(Array.isArray(gbp.locations) ? gbp.locations : []);
      setGbpLocationId(gbp.selectedLocationId || "");
      setMapsUrlInput(typeof gbp.mapsUrl === "string" ? gbp.mapsUrl : "");
      setMapsBound(Boolean(gbp.mapsUrl || gbp.mapsPlaceId));
      setMapsListingName(typeof gbp.mapsListingName === "string" ? gbp.mapsListingName : "");
      setQuotaBlocked(Boolean(gbp.quotaBlocked));
      if (!connected) {
        setGbpLocationError("");
      } else if (gbp.locations?.length) {
        setGbpLocationError("");
        setQuotaBlocked(false);
      } else if (gbp.mapsUrl || gbp.mapsPlaceId) {
        setGbpLocationError("");
      } else if (!gbp.selectedLocationId) {
        setGbpLocationError("الصق رابط الخرائط لتشغيل السيو المحلي حتى تكتمل مزامنة الفروع.");
      } else {
        setGbpLocationError("");
      }

      if (gbp.report?.summary?.scorePercent != null) {
        setNapScore(gbp.report.summary.scorePercent);
      }

      const settingsData = await settingsRes.json();
      if (settingsRes.ok && settingsData.success) {
        const brand = settingsData.settings?.brand?.name || tenant;
        setBrandName(brand);
      } else {
        setBrandName(tenant);
      }

      if (metricsRes && metricsRes.ok) {
        try {
          const metricsData = await metricsRes.json();
          if (metricsData.success && metricsData.metrics) {
            setVisibilityMetrics(metricsData.metrics as MerchantLocalVisibilityMetrics);
          }
        } catch {}
      }

      const domainData = await domainRes.json();
      const activeHost =
        domainRes.ok && domainData.success
          ? (domainData.domains || []).find((row: { status?: string; hostname?: string }) => row.status === "active")
              ?.hostname
          : "";
      setSiteUrl(activeHost ? `https://${activeHost}/` : `https://${tenant}.mken.live/`);
    } catch {
      setBrandName(tenant);
      setSiteUrl(tenant ? `https://${tenant}.mken.live/` : "");
    } finally {
      setLoading(false);
    }
  }, [authLoading, tenant, query, visibilityPeriod]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const status = params.get("google_connect");
    if (!status) return;
    if (status === "success") {
      showToast(_t("ui.s1025"), "success");
      setGbpConnected(true);
      void load();
    } else {
      showToast(`فشل ربط حساب جوجل: ${params.get("error_desc") || "خطأ غير معروف"}`, "error");
    }
    params.delete("google_connect");
    params.delete("error_desc");
    const next = `${window.location.pathname}${params.toString() ? `?${params}` : ""}`;
    window.history.replaceState({}, "", next);
  }, [load, showToast]);

  const connectGbp = async () => {
    const slug = (
      isSuperAdmin
        ? new URLSearchParams(window.location.search).get("client") || ""
        : session?.clientSlug || ""
    )
      .trim()
      .toLowerCase();
    if (!slug) {
      showToast(_t("ui.s0359"), "error");
      return;
    }
    const label = brandName || slug;
    if (
      !window.confirm(
        `سيتم ربط Google Business بهذه المنشأة فقط:\n${label}\n(${slug})\n\nإذا كنت تقصد منشأة أخرى، اضغط إلغاء ثم اخترها من القائمة.`
      )
    ) {
      return;
    }
    setGbpBusy(true);
    try {
      const res = await fetch(`/api/google-business?action=auth-url&client=${encodeURIComponent(slug)}`);
      const data = await res.json();
      if (!res.ok || !data.success || !data.url) {
        showToast(data.message || "تعذّر توليد رابط الربط", "error");
        return;
      }
      if (data.tenant && data.tenant !== slug) {
        showToast(`رُفض الربط: الخادم جهّز ${data.tenant} بينما الصفحة ${slug}`, "error");
        return;
      }
      window.location.href = data.url;
    } catch {
      showToast(_t("ui.s0948"), "error");
    } finally {
      setGbpBusy(false);
    }
  };

  const disconnectGbp = async () => {
    if (
      !window.confirm(
        _t("ui.s0291")
      )
    ) {
      return;
    }
    if (!window.confirm(_t("ui.s0876"))) return;
    setGbpBusy(true);
    try {
      const res = await fetch(`/api/google-business${query}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "disconnect" }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر إلغاء الربط", "error");
        return;
      }
      setGbpConnected(false);
      setGbpLocations([]);
      setGbpLocationId("");
      showToast(_t("ui.s1016"), "success");
    } catch {
      showToast(_t("ui.s0948"), "error");
    } finally {
      setGbpBusy(false);
    }
  };

  const loadGbpLocations = async (refresh = false) => {
    if (!tenant) return;
    setGbpBusy(true);
    try {
      const locQuery = new URLSearchParams();
      if (isSuperAdmin && tenant) locQuery.set("client", tenant);
      locQuery.set("action", "locations");
      if (refresh) locQuery.set("refresh", "1");
      const locRes = await fetch(`/api/google-business?${locQuery}`);
      const loc = await locRes.json();
      if (locRes.ok && loc.success) {
        setGbpLocations(loc.locations || []);
        if (loc.selectedLocationId) setGbpLocationId(loc.selectedLocationId);
        const message = loc.locations?.length ? "" : loc.message || "لا توجد فروع في الحساب";
        setGbpLocationError(message);
        setQuotaBlocked(Boolean(loc.quotaBlocked) || isQuotaMessage(message));
        if (loc.locations?.length) {
          showToast(_t("ui.s1050"), "success");
          setQuotaBlocked(false);
        } else if (message && !isQuotaMessage(message) && !loc.quotaBlocked) {
          showToast(message, "error");
        }
      } else {
        setGbpLocations([]);
        const message = loc.message || "تعذّر جلب فروع جوجل";
        setGbpLocationError(message);
        setQuotaBlocked(isQuotaMessage(message) || Boolean(loc.quotaBlocked));
        if (!isQuotaMessage(message) && !loc.quotaBlocked) {
          showToast(message, "error");
        }
      }
    } catch {
      setGbpLocationError("تعذّر الاتصال بالخادم");
      showToast(_t("ui.s0948"), "error");
    } finally {
      setGbpBusy(false);
    }
  };

  const saveGbpLocation = async (syncWebsite: boolean) => {
    if (!gbpLocationId) {
      showToast(_t("ui.s0367"), "error");
      return;
    }
    setGbpBusy(true);
    try {
      const res = await fetch(`/api/google-business${query}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "select-location",
          locationId: gbpLocationId,
          syncWebsite,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر حفظ الفرع", "error");
        return;
      }
      showToast(syncWebsite ? "تم حفظ الفرع ومزامنة رابط الموقع" : "تم حفظ الفرع", "success");
    } catch {
      showToast(_t("ui.s0948"), "error");
    } finally {
      setGbpBusy(false);
    }
  };

  const bindMapsUrl = async () => {
    if (!mapsUrlInput.trim()) {
      showToast(_t("ui.s0652"), "error");
      return;
    }
    setGbpBusy(true);
    try {
      const res = await fetch(`/api/google-business${query}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "bind-maps-url", mapsUrl: mapsUrlInput.trim() }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر حفظ رابط الخرائط", "error");
        return;
      }
      setMapsBound(true);
      setMapsAuditGen((n) => n + 1);
      if (typeof data.listingTitle === "string" && data.listingTitle) {
        setMapsListingName(data.listingTitle);
      }
      showToast(data.message || "تم حفظ رابط الخرائط", "success");
    } catch {
      showToast(_t("ui.s0948"), "error");
    } finally {
      setGbpBusy(false);
    }
  };

  const handleCardAction = (actionId: "connect" | "geogrid" | "reviews" | "nap" | "services") => {
    if (actionId === "geogrid") {
      router.push((`/admin/ads/geo-grid${query}`) as any);
      return;
    }
    if (actionId === "reviews") {
      router.push((`/admin/ads/local-seo/reviews${query}`) as any);
      return;
    }
    if (actionId === "connect") {
      void connectGbp();
      return;
    }
    if (actionId === "nap") {
      showToast(_t("ui.s1118"), "success");
      return;
    }
    if (actionId === "services") {
      showToast(_t("ui.s0425"), "success");
    }
  };

  if (authLoading || loading) {
    return <div className="h-40 rounded-3xl bg-slate-900/80 border border-slate-800 animate-pulse" />;
  }

  if (!tenant) {
    return <p className="text-sm text-amber-300 font-bold">{_t("ui.s0355")}</p>;
  }

  return (
    <div className="space-y-6">
      <TenantSeoHeroCards
        metrics={visibilityMetrics}
        period={visibilityPeriod}
        syncing={syncingMetrics}
        napScore={napScore}
        onPeriodChange={(next) => {
          setVisibilityPeriod(next);
          void loadVisibilityMetrics(next);
        }}
        onSync={() => void syncVisibilityMetrics()}
        onActionClick={handleCardAction}
      />

      <section className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4">
        <h1 className="text-lg font-extrabold text-white flex items-center gap-2 justify-end">
          {_t("ui.s0544")}
          <Link2 className="w-5 h-5 text-amber-400" />
        </h1>
      <p className="text-xs font-bold text-amber-300">
        {_t("ui.s0605")} {brandName} ({tenant})
      </p>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          {gbpConnected ? (
            <button
              type="button"
              onClick={() => void disconnectGbp()}
              disabled={gbpBusy}
              className="px-4 py-2 rounded-xl text-xs font-bold border border-rose-900/50 text-rose-300 hover:bg-rose-950/40 disabled:opacity-50"
            >
              {_t("ui.s0290")}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void connectGbp()}
              disabled={gbpBusy || !tenant}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50"
            >
              {gbpBusy ? _t("ui.s1151") : _t("ui.s1383")}
            </button>
          )}
        </div>
        <p className="text-xs text-slate-400">
          {gbpConnected
            ? mapsBound || quotaBlocked
              ? _t("ui.s0644")
              : _t("ui.s0351")
            : _t("ui.s0322")}
        </p>
      </div>
      {gbpConnected ? (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s1632")}</label>
            {mapsBound || quotaBlocked ? (
              <div className="px-3 py-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-100">
                {mapsListingName || brandName} {_t("ui.s2114")}
              </div>
            ) : (
              <select
                value={gbpLocationId}
                onChange={(e) => setGbpLocationId(e.target.value)}
                disabled={gbpBusy || (gbpLocations.length === 0 && !gbpLocationId)}
                className={ADMIN_INPUT}
              >
                <option value="">
                  {gbpLocations.length ? _t("ui.s0366") : _t("ui.s1727")}
                </option>
                {gbpLocationId && !gbpLocations.some((loc) => loc.id === gbpLocationId) ? (
                  <option value={gbpLocationId}>{mapsListingName || brandName} {_t("ui.s2110")}</option>
                ) : null}
                {gbpLocations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.title}
                    {loc.city ? ` — ${loc.city}` : ""}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => void loadGbpLocations(true)}
              disabled={gbpBusy}
              className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-700 text-slate-200 hover:bg-slate-900 disabled:opacity-50"
            >
              {gbpBusy ? _t("ui.s1158") : _t("ui.s1218")}
            </button>
            {quotaBlocked || (mapsBound && !gbpLocations.length) ? (
              <p className="text-[11px] leading-relaxed text-slate-300 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2">
                {_t("ui.s1188")}
              </p>
            ) : gbpLocationError && !isQuotaMessage(gbpLocationError) ? (
              <p className="text-[11px] text-amber-400 font-bold">{gbpLocationError}</p>
            ) : null}
            {/صلاحية ربط جوجل انتهت|GOOGLE_CLIENT_SECRET|سر عميل جوجل/.test(gbpLocationError) ? (
              <div className="p-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 space-y-2 text-[11px] text-rose-100 leading-relaxed">
                <p className="font-bold">{_t("ui.s1124")}</p>
              </div>
            ) : null}
            {isSuperAdmin && quotaBlocked ? (
              <details className="text-[11px] text-slate-400">
                <summary className="cursor-pointer font-bold text-slate-300">{_t("ui.s0989")}</summary>
                <div className="mt-2 p-3 rounded-2xl border border-slate-800 space-y-2 leading-relaxed">
                  <p>
                    {_t("ui.s0575")} <span dir="ltr">529822765960</span> {_t("ui.s2109")}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <a
                      href="https://support.google.com/business/contact/api_default"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-800 text-slate-100 font-bold"
                    >
                      {_t("ui.s2023")}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                    <a
                      href="https://console.cloud.google.com/apis/api/mybusinessbusinessinformation.googleapis.com/quotas?project=529822765960"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-700 font-bold"
                    >
                      {_t("ui.s1629")}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              </details>
            ) : null}
          </div>
          {gbpLocations.length === 0 ? (
            <div className="p-3 rounded-2xl border border-sky-500/30 bg-sky-500/10 space-y-2">
              <p className="text-xs font-bold text-sky-100">{_t("ui.s1384")}</p>
              <p className="text-[11px] text-sky-100/80 leading-relaxed">
                {_t("ui.s0654")}
              </p>
              <input
                value={mapsUrlInput}
                onChange={(e) => setMapsUrlInput(e.target.value)}
                placeholder={_t("ui.s0055")}
                dir="ltr"
                className={ADMIN_INPUT}
              />
              <button
                type="button"
                onClick={() => void bindMapsUrl()}
                disabled={gbpBusy || !mapsUrlInput.trim()}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-sky-600 hover:bg-sky-500 text-white disabled:opacity-50"
              >
                {gbpBusy ? _t("ui.s1160") : _t("ui.s1294")}
              </button>
              {mapsBound ? (
                <p className="text-[11px] font-bold text-emerald-300">
                  {_t("ui.s1029")} {mapsListingName || brandName} {_t("ui.s1556")}
                </p>
              ) : null}
            </div>
          ) : null}
          <p className="text-[11px] text-slate-500" dir="ltr">
            {_t("ui.s0783")} {siteUrl}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void saveGbpLocation(false)}
              disabled={gbpBusy || !gbpLocationId}
              className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-700 text-slate-200 hover:bg-slate-900 disabled:opacity-50"
            >
              {_t("ui.s1284")}
            </button>
            <button
              type="button"
              onClick={() => void saveGbpLocation(true)}
              disabled={gbpBusy || !gbpLocationId}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-500 text-white disabled:opacity-50"
            >
              {_t("ui.s1300")}
            </button>
          </div>
          <GbpSeoPanel
            query={query}
            locationId={gbpLocationId}
            mapsBound={mapsBound}
            mapsUrl={mapsUrlInput}
            auditNonce={mapsAuditGen}
            websiteUrl={siteUrl}
            busy={gbpBusy}
            setBusy={setGbpBusy}
            onToast={showToast}
          />
          <GbpAttributesAndCategories
            query={query}
            locationId={gbpLocationId}
            onToast={showToast}
          />
        </div>
      ) : null}
    </section>
  </div>
);
}
