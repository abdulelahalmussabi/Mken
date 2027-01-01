"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { Route } from "next";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import { readStoredAdminClient, resolveAdminClient, writeStoredAdminClient } from "@/lib/mken/admin-client";
import { consumeAdminJson } from "@/lib/mken/admin-prefetch";
import { boundTenantFromHostname } from "@/lib/mken/tenant-host";
import { canonicalTenantSlug } from "@/lib/mken/tenant-slug";
import type { AppearancePublic, AppearanceUpdate } from "@/lib/mken/appearance";
import { useLanguage } from "@/context/LanguageContext";

export const ADMIN_INPUT =
  "w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 text-start focus:outline-none focus:border-emerald-500";

export interface AdminTab {
  href: Route;
  label: string;
}

export function useAdminTenant() {
  const {
    isSuperAdmin,
    isOperator,
    clients,
    clientsLoading,
    clientsError,
    refreshClients,
    session,
    authLoading,
  } = useAdmin();
  const canPickAnyClient = isSuperAdmin || isOperator;
  const searchParams = useSearchParams();
  const param = searchParams.get("client") || "";
  const slugs = clients.map((client) => client.slug);
  const urlTenant = canonicalTenantSlug(param);
  const hostTenant =
    typeof window !== "undefined"
      ? canonicalTenantSlug(boundTenantFromHostname(window.location.hostname) || "")
      : "";
  const earlyTenant = urlTenant || canonicalTenantSlug(readStoredAdminClient()) || hostTenant;
  const tenant = authLoading
    ? earlyTenant
    : canPickAnyClient
      ? resolveAdminClient(param, slugs)
      : canonicalTenantSlug(session?.clientSlug || "");
  const query =
    (canPickAnyClient || authLoading) && tenant ? `?client=${encodeURIComponent(tenant)}` : "";
  useEffect(() => {
    if (canPickAnyClient && tenant) writeStoredAdminClient(tenant);
  }, [canPickAnyClient, tenant]);
  return {
    tenant,
    query,
    isSuperAdmin,
    isOperator,
    canPickAnyClient,
    clients,
    clientsLoading,
    clientsError,
    refreshClients,
    authLoading,
  };
}

export function useAppearanceEditor() {
  const { tenant, query, authLoading } = useAdminTenant();
  const { showToast } = useApp();
  const [appearance, setAppearance] = useState<AppearancePublic | null>(null);
  const [loadedTenant, setLoadedTenant] = useState("");
  const [fetching, setFetching] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const lastFetchedTenantRef = useRef("");
  const authLoadingRef = useRef(authLoading);
  useEffect(() => {
    authLoadingRef.current = authLoading;
  }, [authLoading]);

  const load = useCallback(
    async (forceFresh = false) => {
      if (!tenant) {
        if (authLoadingRef.current) return;
        lastFetchedTenantRef.current = "";
        setAppearance(null);
        setLoadedTenant("");
        setFetching(false);
        setError("اختر المنشأة أولاً");
        return;
      }
      if (!forceFresh && lastFetchedTenantRef.current === tenant) return;
      lastFetchedTenantRef.current = tenant;
      setFetching(true);
      setError("");
      try {
        const res = await consumeAdminJson<{
          success?: boolean;
          message?: string;
          appearance?: AppearancePublic;
        }>(`/api/appearance${query}`, { expectedTenant: tenant, forceFresh });
        if (res.status === 401 && authLoadingRef.current) {
          lastFetchedTenantRef.current = "";
          return;
        }
        if (!res.ok || !res.data?.success || !res.data.appearance) {
          if (loadedTenant !== tenant) setAppearance(null);
          setError(res.data?.message || "تعذّر تحميل المظهر");
        } else {
          setAppearance(res.data.appearance);
          setLoadedTenant(tenant);
        }
      } catch {
        if (loadedTenant !== tenant) setAppearance(null);
        setError("تعذّر الاتصال بالخادم");
      } finally {
        setFetching(false);
      }
    },
    [tenant, query, loadedTenant]
  );

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void load(false);
    });
    return () => {
      active = false;
    };
  }, [load, authLoading]);

  const loading = fetching && loadedTenant !== tenant;

  const save = async (payload: AppearanceUpdate, message: string) => {
    setSaving(true);
    try {
      const res = await fetch(`/api/appearance${query}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر الحفظ", "error");
        return false;
      }
      setAppearance(data.appearance);
      showToast(message, "success");
      return true;
    } catch {
      showToast("تعذّر الاتصال بالخادم", "error");
      return false;
    } finally {
      setSaving(false);
    }
  };

  return { tenant, appearance, loading, saving, error, save, load: () => load(true) };
}

function withClient(href: string, query: string): Route {
  return `${href}${query}` as Route;
}

export function AdminPageTabs({ tabs, query }: { tabs: AdminTab[]; query: string }) {
  const pathname = usePathname();

  return (
    <div className="flex gap-1 overflow-x-auto border-b border-slate-800">
      {tabs.map((tab) => {
        const active =
          pathname === tab.href ||
          (tab.href !== "/admin/ads" &&
            tab.href !== "/admin/interface" &&
            pathname.startsWith(`${tab.href}/`));
        return (
          <Link
            key={tab.href}
            href={withClient(tab.href, query)}
            className={`shrink-0 px-4 py-2.5 text-xs font-bold rounded-t-xl border-b-2 transition-colors ${
              active
                ? "text-emerald-300 border-emerald-400 bg-emerald-500/10"
                : "text-slate-400 border-transparent hover:text-white hover:bg-slate-800/50"
            }`}
          >
            {tab.label}
          </Link>
        );
      })}
    </div>
  );
}

export function AdminSectionLayout({
  tabs,
  children,
}: {
  tabs: AdminTab[];
  children: React.ReactNode;
}) {
  const { t: _t } = useLanguage();
  const {
    tenant,
    query,
    isOperator,
    canPickAnyClient,
    clients,
    clientsLoading,
    clientsError,
    refreshClients,
  } = useAdminTenant();
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (!canPickAnyClient || !clients.length) return;
    const params = new URLSearchParams(typeof window !== "undefined" ? window.location.search : "");
    if (params.get("client")) return;
    const stored = resolveAdminClient("", clients.map((client) => client.slug));
    if (!stored) return;
    params.set("client", stored);
    const qs = params.toString();
    router.replace((qs ? `${pathname}?${qs}` : pathname) as Route);
  }, [canPickAnyClient, clients, query, pathname, router]);

  return (
    <div className="space-y-6 text-start">
      {canPickAnyClient && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s0769")}</label>
            {clientsLoading && clients.length === 0 ? (
              <span className="text-[11px] text-slate-400 font-medium">
                {_t("admin.clients.loadingList")}
              </span>
            ) : null}
          </div>
          <select
            value={
              clients.find((c) => c.slug.toLowerCase() === tenant.toLowerCase())?.slug || tenant
            }
            disabled={clientsLoading && clients.length === 0}
            onChange={(e) => {
              const slug = e.target.value;
              writeStoredAdminClient(slug);
              router.replace(
                (slug ? `${pathname}?client=${encodeURIComponent(slug)}` : pathname) as Route
              );
            }}
            className={`${ADMIN_INPUT} disabled:opacity-60`}
          >
            <option value="">
              {clientsLoading && clients.length === 0
                ? _t("admin.clients.loadingList")
                : _t("ui.s0353")}
            </option>
            {tenant && !clients.some((c) => c.slug.toLowerCase() === tenant.toLowerCase()) && (
              <option value={tenant}>{tenant}</option>
            )}
            {clients.map((client) => (
              <option key={client.slug} value={client.slug}>
                {client.name} ({client.slug})
              </option>
            ))}
          </select>

          {!clientsLoading && clientsError && clients.length === 0 ? (
            <div
              role="alert"
              data-testid="admin-clients-error"
              className="p-3 rounded-2xl bg-rose-950/40 border border-rose-800/60 text-rose-200 text-xs flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" aria-hidden="true" />
                <span className="font-bold">{_t("admin.clients.loadError")}</span>
              </div>
              <button
                type="button"
                onClick={() => void refreshClients()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-100 font-bold cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{_t("admin.clients.retryBtn")}</span>
              </button>
            </div>
          ) : !clientsLoading && !clientsError && clients.length === 0 ? (
            <div
              data-testid="admin-clients-empty"
              className="p-3 rounded-2xl bg-amber-950/30 border border-amber-500/35 text-amber-100 text-xs flex flex-wrap items-center justify-between gap-3"
            >
              <span className="font-bold">
                {isOperator ? _t("admin.clients.emptyOperatorHint") : _t("admin.clients.emptyList")}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void refreshClients()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 font-bold cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{_t("admin.clients.retryBtn")}</span>
                </button>
                {isOperator ? (
                  <Link
                    href={"/admin/requests" as Route}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold"
                  >
                    {_t("admin.clients.openRequestsBtn")}
                  </Link>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      )}
      <AdminPageTabs tabs={tabs} query={query} />
      {children}
    </div>
  );
}
