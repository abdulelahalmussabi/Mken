"use client";

import { readStoredAdminClient } from "@/lib/mken/admin-client";
import {
  readRequestsStatusFromSearchParams,
  type RequestsStatusFilter,
} from "@/lib/mken/onboarding-requests";
import { boundTenantFromHostname } from "@/lib/mken/tenant-host";
import { canonicalTenantSlug } from "@/lib/mken/tenant-slug";

export interface AdminJsonResult<T = Record<string, unknown>> {
  ok: boolean;
  status: number;
  data: T | null;
}

interface PrefetchEntry {
  at: number;
  result: AdminJsonResult;
}

const PREFETCH_TTL_MS = 15_000;
const inFlight = new Map<string, Promise<AdminJsonResult>>();
const prefetched = new Map<string, PrefetchEntry>();
let cacheEpoch = 0;

/**
 * Clears all in-memory prefetched responses (called on logout, login, or missing session).
 * Data is kept strictly in tab memory and never persisted across sessions.
 */
export function clearAdminPrefetchCache(): void {
  cacheEpoch += 1;
  inFlight.clear();
  prefetched.clear();
}

export function buildRequestsApiUrl(opts: {
  source?: string;
  status?: RequestsStatusFilter;
  satisfactionStatus?: string;
  q?: string;
}): string {
  const params = new URLSearchParams();
  if (opts.source && opts.source !== "all") params.set("source", opts.source);
  if (opts.status && opts.status !== "all") params.set("onboardingStatus", opts.status);
  if (opts.satisfactionStatus && opts.satisfactionStatus !== "all") {
    params.set("satisfactionStatus", opts.satisfactionStatus);
  }
  const q = (opts.q || "").trim();
  if (q) params.set("q", q);
  const qs = params.toString();
  return `/api/admin/requests${qs ? `?${qs}` : ""}`;
}

export function resolveEarlyAdminTenant(
  pathname: string,
  searchParams: URLSearchParams | { get(name: string): string | null } | null
): string {
  const routeMatch = pathname.match(/^\/admin\/client\/([^/]+)/);
  const fromRoute = canonicalTenantSlug(routeMatch?.[1] || "");
  if (fromRoute) return fromRoute;

  const fromQuery = canonicalTenantSlug(searchParams?.get("client") || "");
  if (fromQuery) return fromQuery;

  const fromStorage = canonicalTenantSlug(readStoredAdminClient());
  if (fromStorage) return fromStorage;

  if (typeof window !== "undefined") {
    const fromHost = canonicalTenantSlug(boundTenantFromHostname(window.location.hostname) || "");
    if (fromHost) return fromHost;
  }

  return "";
}

function matchesExpectedTenant(data: Record<string, unknown> | null, expectedTenant?: string): boolean {
  if (!expectedTenant) return true;
  if (!data || typeof data.tenant !== "string") return true;
  return canonicalTenantSlug(data.tenant) === canonicalTenantSlug(expectedTenant);
}

function candidateKeys(url: string, expectedTenant?: string): string[] {
  const keys = [url];
  if (expectedTenant && !url.includes("?")) {
    keys.push(`${url}?client=${encodeURIComponent(expectedTenant)}`);
  }
  return keys;
}

/**
 * Starts a cookie-authenticated GET request early (in parallel with /api/admin/session)
 * and holds a single-use result in memory. Errors and 401/403 responses are never cached
 * as successful data.
 */
export function prefetchAdminJson(url: string): void {
  if (typeof window === "undefined" || !url) return;
  if (inFlight.has(url)) return;
  const existing = prefetched.get(url);
  if (existing && Date.now() - existing.at < PREFETCH_TTL_MS) return;

  const myEpoch = cacheEpoch;
  const req: Promise<AdminJsonResult> = fetch(url, { cache: "no-store" })
    .then(async (res) => {
      const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      const result: AdminJsonResult = { ok: res.ok, status: res.status, data };
      if (cacheEpoch === myEpoch && result.ok && result.data?.success === true) {
        prefetched.set(url, { at: Date.now(), result });
      }
      return result;
    })
    .catch(() => ({ ok: false, status: 0, data: null }))
    .finally(() => {
      if (inFlight.get(url) === req) inFlight.delete(url);
    });

  inFlight.set(url, req);
}

/**
 * Consumes a prefetched/in-flight GET result if fresh and matching the expected tenant;
 * otherwise performs a fresh `no-store` fetch (deduplicated while in-flight).
 */
export async function consumeAdminJson<T = Record<string, unknown>>(
  url: string,
  opts?: { expectedTenant?: string; forceFresh?: boolean }
): Promise<AdminJsonResult<T>> {
  const expectedTenant = opts?.expectedTenant ? canonicalTenantSlug(opts.expectedTenant) : undefined;

  if (!opts?.forceFresh) {
    for (const key of candidateKeys(url, expectedTenant)) {
      const entry = prefetched.get(key);
      if (entry) {
        prefetched.delete(key);
        if (
          Date.now() - entry.at < PREFETCH_TTL_MS &&
          entry.result.ok &&
          entry.result.data?.success === true &&
          matchesExpectedTenant(entry.result.data, expectedTenant)
        ) {
          return entry.result as AdminJsonResult<T>;
        }
      }

      const pending = inFlight.get(key);
      if (pending) {
        const res = await pending;
        prefetched.delete(key);
        if (
          res.ok &&
          res.data?.success === true &&
          matchesExpectedTenant(res.data, expectedTenant)
        ) {
          return res as AdminJsonResult<T>;
        }
        // Preserve exact 401/403 responses for matching URL so auth errors behave identically.
        if (key === url && (res.status === 401 || res.status === 403)) {
          return res as AdminJsonResult<T>;
        }
      }
    }
  }

  const myEpoch = cacheEpoch;
  const req: Promise<AdminJsonResult> = fetch(url, { cache: "no-store" })
    .then(async (res) => {
      const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      return { ok: res.ok, status: res.status, data };
    })
    .finally(() => {
      if (inFlight.get(url) === req) inFlight.delete(url);
    });

  if (!opts?.forceFresh && cacheEpoch === myEpoch) {
    inFlight.set(url, req);
  }

  return (await req) as AdminJsonResult<T>;
}

/**
 * Prefetches cookie-authorized GET data for the active admin route while /api/admin/session
 * is still resolving, collapsing session + page-data round-trips into one parallel step.
 */
export function prefetchAdminRouteData(
  pathname: string,
  searchParams: URLSearchParams | { get(name: string): string | null } | null
): void {
  if (typeof window === "undefined") return;
  const cleanPath = (pathname || "").split("?")[0].replace(/\/+$/, "") || "/";
  if (cleanPath === "/admin/login" || cleanPath.startsWith("/admin/login/")) return;

  if (cleanPath === "/admin/requests") {
    const status = readRequestsStatusFromSearchParams(searchParams);
    prefetchAdminJson(buildRequestsApiUrl({ status }));
    return;
  }

  const earlyTenant = resolveEarlyAdminTenant(cleanPath, searchParams);
  if (!earlyTenant) return;
  const qs = `?client=${encodeURIComponent(earlyTenant)}`;

  if (cleanPath === "/admin/settings") {
    prefetchAdminJson(`/api/settings${qs}`);
  } else if (cleanPath === "/admin/services") {
    prefetchAdminJson(`/api/services${qs}`);
  } else if (cleanPath === "/admin/interface") {
    prefetchAdminJson(`/api/settings${qs}`);
  } else if (cleanPath === "/admin/interface/identity") {
    prefetchAdminJson(`/api/settings${qs}`);
    prefetchAdminJson(`/api/services${qs}`);
    prefetchAdminJson(`/api/pages${qs}`);
  } else if (cleanPath === "/admin/interface/pages") {
    prefetchAdminJson(`/api/pages${qs}`);
    prefetchAdminJson(`/api/services${qs}`);
  } else if (cleanPath === "/admin/interface/services") {
    prefetchAdminJson(`/api/services${qs}`);
  } else if (
    cleanPath === "/admin/interface/phrases" ||
    cleanPath === "/admin/theme" ||
    cleanPath === "/admin/theme/custom"
  ) {
    prefetchAdminJson(`/api/appearance${qs}`);
  } else if (/^\/admin\/client\/[^/]+$/.test(cleanPath)) {
    prefetchAdminJson(`/api/settings${qs}`);
  }
}
