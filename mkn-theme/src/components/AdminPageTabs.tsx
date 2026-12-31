"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { Route } from "next";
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
  const { isSuperAdmin, isOperator, clients, session, authLoading } = useAdmin();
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
  return { tenant, query, isSuperAdmin, isOperator, canPickAnyClient, clients, authLoading };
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
  authLoadingRef.current = authLoading;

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
    void load(false);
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
  const { tenant, query, canPickAnyClient, clients } = useAdminTenant();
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
        <div className="space-y-1.5">
          <label className="block text-xs font-bold text-slate-300">{_t("ui.s0769")}</label>
          <select
            value={
              clients.find((c) => c.slug.toLowerCase() === tenant.toLowerCase())?.slug || tenant
            }
            onChange={(e) => {
              const slug = e.target.value;
              writeStoredAdminClient(slug);
              router.replace(`${pathname}?client=${encodeURIComponent(slug)}` as Route);
            }}
            className={ADMIN_INPUT}
          >
            <option value="">{_t("ui.s0353")}</option>
            {tenant && !clients.some((c) => c.slug.toLowerCase() === tenant.toLowerCase()) && (
              <option value={tenant}>{tenant}</option>
            )}
            {clients.map((client) => (
              <option key={client.slug} value={client.slug}>
                {client.name} ({client.slug})
              </option>
            ))}
          </select>
        </div>
      )}
      <AdminPageTabs tabs={tabs} query={query} />
      {children}
    </div>
  );
}
