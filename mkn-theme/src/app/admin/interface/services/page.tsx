"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, ImageIcon, LayoutGrid, Link2, Save } from "lucide-react";
import { useApp } from "@/context/AppContext";
import { ADMIN_INPUT, useAdminTenant } from "@/components/AdminPageTabs";
import { MediaUploadButton } from "@/components/admin/MediaUploadButton";
import { consumeAdminJson } from "@/lib/mken/admin-prefetch";
import type { ResolvedActivity, ResolvedService } from "@/lib/mken/catalog";
import { formatMediaShortLabel, resolvePreviewImageSrc } from "@/lib/mken/media-label";
import { useLanguage } from "@/context/LanguageContext";

interface CardDraft {
  title: string;
  shortTitle: string;
  description: string;
  heroImage: string;
  features: string;
}

export default function InterfaceServicesPage() {
  const { t: _t } = useLanguage();
  const tRef = useRef(_t);
  tRef.current = _t;
  const { tenant, query, authLoading } = useAdminTenant();
  const { showToast } = useApp();
  const [services, setServices] = useState<ResolvedService[]>([]);
  const [activities, setActivities] = useState<ResolvedActivity[]>([]);
  const [drafts, setDrafts] = useState<Record<string, CardDraft>>({});
  const [editingUrlIds, setEditingUrlIds] = useState<Record<string, boolean>>({});
  const [brokenImages, setBrokenImages] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [loadedTenant, setLoadedTenant] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState("");
  const lastFetchedTenantRef = useRef("");
  const authLoadingRef = useRef(authLoading);
  authLoadingRef.current = authLoading;

  const load = useCallback(async () => {
    if (!tenant) return;
    if (lastFetchedTenantRef.current === tenant) return;
    lastFetchedTenantRef.current = tenant;
    setLoading(true);
    setError("");
    try {
      const res = await consumeAdminJson<{
        success?: boolean;
        message?: string;
        services?: ResolvedService[];
        activities?: ResolvedActivity[];
      }>(`/api/services${query}`, { expectedTenant: tenant });
      if (res.status === 401 && authLoadingRef.current) {
        lastFetchedTenantRef.current = "";
        return;
      }
      if (!res.ok || !res.data?.success) {
        setError(res.data?.message || tRef.current("admin.services.cardImage.loadFailed"));
        if (loadedTenant !== tenant) setServices([]);
        return;
      }
      const list = ((res.data.services || []) as ResolvedService[]).filter((s) => s.enabled && s.available);
      setActivities(res.data.activities || []);
      setServices(list);
      setLoadedTenant(tenant);
      setBrokenImages({});
      setDrafts(
        Object.fromEntries(
          list.map((service) => [
            service.id,
            {
              title: service.overrides.title || service.title || "",
              shortTitle: service.overrides.shortTitle || service.shortTitle || "",
              description: service.overrides.description || service.description || "",
              heroImage: service.overrides.heroImage || "",
              features: (service.overrides.features || service.features || []).join("\n"),
            },
          ])
        )
      );
    } catch {
      setError(tRef.current("ui.s0948"));
    } finally {
      setLoading(false);
    }
  }, [tenant, query, loadedTenant]);

  useEffect(() => {
    void load();
  }, [load, authLoading]);

  const showInitialSkeleton = loading && loadedTenant !== tenant;

  const patch = (id: string, field: keyof CardDraft, value: string) => {
    setDrafts((prev) => ({ ...prev, [id]: { ...prev[id], [field]: value } }));
    if (field === "heroImage") {
      setBrokenImages((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }
  };

  const toggleUrlEditor = (id: string) => {
    setEditingUrlIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const copyImageUrl = async (id: string, url: string) => {
    const clean = url.trim();
    if (!clean) return;
    try {
      await navigator.clipboard.writeText(clean);
      setCopiedId(id);
      showToast(_t("admin.services.cardImage.copied"), "success");
      window.setTimeout(() => {
        setCopiedId((curr) => (curr === id ? null : curr));
      }, 2000);
    } catch {
      showToast(_t("admin.services.cardImage.copyFailed"), "error");
    }
  };

  const saveCard = async (id: string) => {
    const draft = drafts[id];
    if (!draft) return;
    setSaving(id);
    try {
      const res = await fetch(`/api/services${query}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          serviceOverrides: {
            [id]: {
              title: draft.title,
              shortTitle: draft.shortTitle,
              description: draft.description,
              heroImage: draft.heroImage,
              features: draft.features
                .split("\n")
                .map((line) => line.trim())
                .filter(Boolean),
            },
          },
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || _t("admin.services.cardImage.saveFailed"), "error");
      } else {
        showToast(_t("ui.s1068"), "success");
      }
    } catch {
      showToast(_t("ui.s0948"), "error");
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2">
        <LayoutGrid className="w-5 h-5 text-amber-400" />
        <div>
          <h1 className="text-lg font-extrabold text-white">{_t("ui.s0838")}</h1>
          <p className="text-xs text-slate-400 mt-0.5">{_t("ui.s0941")}</p>
        </div>
      </div>

      {showInitialSkeleton ? (
        <div className="h-40 rounded-3xl bg-slate-900/60 border border-slate-800 animate-pulse" />
      ) : error ? (
        <div className="p-6 rounded-3xl bg-rose-950/30 border border-rose-800/50 text-rose-300 text-sm font-bold text-center">
          {error}
        </div>
      ) : services.length === 0 ? (
        <p className="text-sm text-slate-400">{_t("ui.s1717")}</p>
      ) : (
        <div className="space-y-4">
          {services.map((service) => {
            const draft = drafts[service.id];
            const activity = activities.find((a) => a.id === service.activityId);
            if (!draft) return null;

            const previewSrc = resolvePreviewImageSrc(draft.heroImage);
            const isBroken = Boolean(previewSrc && brokenImages[service.id] === previewSrc);
            const shortLabel = formatMediaShortLabel(
              draft.heroImage,
              _t("admin.services.cardImage.uploadedFallback"),
              _t("admin.services.cardImage.noImage")
            );
            const isUrlOpen = Boolean(editingUrlIds[service.id]);
            const isCopied = copiedId === service.id;

            return (
              <section key={service.id} className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-3">
                <p className="text-[11px] font-bold text-amber-300">
                  {activity?.overrides.title || activity?.title || service.activityId}
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-bold text-slate-300">{_t("ui.s0397")}</label>
                    <input className={ADMIN_INPUT} value={draft.title} onChange={(e) => patch(service.id, "title", e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-bold text-slate-300">{_t("ui.s0645")}</label>
                    <input className={ADMIN_INPUT} value={draft.shortTitle} onChange={(e) => patch(service.id, "shortTitle", e.target.value)} />
                  </div>
                  <div className="space-y-2 md:col-span-2">
                    <label className="block text-xs font-bold text-slate-300">{_t("ui.s1370")}</label>
                    <div className="p-3 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div className="w-14 h-14 rounded-xl overflow-hidden border border-slate-800 bg-slate-900 flex items-center justify-center shrink-0">
                            {previewSrc && !isBroken ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={previewSrc}
                                alt={draft.title || service.title}
                                className="w-full h-full object-cover"
                                onError={() =>
                                  setBrokenImages((prev) => ({ ...prev, [service.id]: previewSrc }))
                                }
                              />
                            ) : (
                              <ImageIcon className="w-5 h-5 text-slate-500" aria-hidden="true" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-slate-100 truncate">
                              {shortLabel}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <MediaUploadButton
                            tenantSlug={tenant}
                            accept="image"
                            slot="service"
                            disabled={saving === service.id}
                            onUploaded={(url) => patch(service.id, "heroImage", url)}
                          />
                          <button
                            type="button"
                            onClick={() => void copyImageUrl(service.id, draft.heroImage)}
                            disabled={!draft.heroImage.trim()}
                            aria-label={_t("admin.services.cardImage.copyUrl")}
                            title={_t("admin.services.cardImage.copyUrl")}
                            className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                          >
                            {isCopied ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                            <span>
                              {isCopied
                                ? _t("admin.services.cardImage.copied")
                                : _t("admin.services.cardImage.copyUrl")}
                            </span>
                          </button>
                          <button
                            type="button"
                            aria-expanded={isUrlOpen}
                            onClick={() => toggleUrlEditor(service.id)}
                            className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-bold transition-colors cursor-pointer"
                          >
                            <Link2 className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                            <span>
                              {isUrlOpen
                                ? _t("admin.services.cardImage.hideUrl")
                                : _t("admin.services.cardImage.editUrl")}
                            </span>
                          </button>
                        </div>
                      </div>

                      {isUrlOpen && (
                        <input
                          className={ADMIN_INPUT}
                          dir="ltr"
                          value={draft.heroImage}
                          onChange={(e) => patch(service.id, "heroImage", e.target.value)}
                          placeholder="https://..."
                        />
                      )}
                    </div>
                  </div>
                  <div className="space-y-1.5 md:col-span-2">
                    <label className="block text-xs font-bold text-slate-300">{_t("ui.s0746")}</label>
                    <textarea className={ADMIN_INPUT} rows={3} value={draft.features} onChange={(e) => patch(service.id, "features", e.target.value)} />
                  </div>
                </div>
                <button
                  type="button"
                  disabled={saving === service.id}
                  onClick={() => saveCard(service.id)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-amber-500 text-slate-950 font-bold text-xs rounded-xl disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {saving === service.id ? _t("ui.s1159") : _t("ui.s1272")}
                </button>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
