"use client";

import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import { usePathname } from "next/navigation";
import type { ClientRecord } from "@/types/database";
import type { OccasionId } from "@/context/OccasionContext";
import {
  SAAS_FEATURES_LOCKED,
  SAAS_FEATURES_UNLIMITED,
  type SaasFeatures,
} from "@/lib/mken/saas";
import type { SubscriptionNotice } from "@/lib/mken/subscription-state";
import { boundTenantFromHostname } from "@/lib/mken/tenant-host";
import { publicBrandSrc } from "@/lib/mken/logo-crop";
import { clearStoredAdminClient } from "@/lib/mken/admin-client";
import { clearAdminPrefetchCache } from "@/lib/mken/admin-prefetch";
import {
  fetchPlatformTheme,
  updateCachedPlatformTheme,
} from "@/lib/mken/platform-theme-client";
import { hasExplicitClientLocaleChoice, useLanguage } from "@/context/LanguageContext";
import { normalizeLocale } from "@/lib/i18n/config";

// ─── Types ──────────────────────────────────────────────────────────────────
export type AdminRole = "super" | "operator" | "client" | null;

export interface AdminSession {
  email: string;
  role: AdminRole;
  clientSlug?: string;
  access?: "sales";
  queueRole?: "admin" | "receptionist" | "counter_agent";
}

interface AdminContextType {
  // Auth
  session: AdminSession | null;
  authLoading: boolean;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  isOperator: boolean;
  loginAdmin: (
    email: string,
    password: string
  ) => Promise<{
    success: boolean;
    message: string;
    role?: AdminRole;
    clientSlug?: string;
    access?: AdminSession["access"];
    hasInvoices?: boolean;
    features?: SaasFeatures | null;
  }>;
  logoutAdmin: () => Promise<void>;
  saas: SaasFeatures;
  subscriptionNotice: SubscriptionNotice | null;

  // Global Platform Theme (Super Admin only)
  globalTheme: OccasionId;
  platformLogo: string;
  setGlobalTheme: (id: OccasionId) => Promise<SaveResult>;
  setPlatformLogo: (logo: string) => Promise<SaveResult>;

  // Per-Client Themes
  getClientTheme: (slug: string) => string | null;
  setClientTheme: (slug: string, theme: string) => Promise<SaveResult>;

  // Clients Management
  clients: ClientRecord[];
  clientsLoading: boolean;
  clientsError: string | null;
  addClient: (client: ClientRecord) => Promise<SaveResult>;
  updateClient: (slug: string, updates: Partial<ClientRecord>) => Promise<SaveResult>;
  patchClientLocal: (slug: string, updates: Partial<ClientRecord>) => void;
  refreshClients: () => Promise<void>;
  removeClient: (slug: string) => void;
}

export interface SaveResult {
  success: boolean;
  message?: string;
}

// ─── Context ────────────────────────────────────────────────────────────────
const AdminContext = createContext<AdminContextType | undefined>(undefined);

const PLATFORM_DEFAULT: OccasionId = "none";

export const AdminProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { setLocale } = useLanguage();
  // The session lives in an HttpOnly cookie; the browser only mirrors what the server reports.
  const [session, setSession] = useState<AdminSession | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [saas, setSaas] = useState<SaasFeatures | null>(null);
  const [subscriptionNotice, setSubscriptionNotice] = useState<SubscriptionNotice | null>(null);

  const [globalTheme, setGlobalThemeState] = useState<OccasionId>(PLATFORM_DEFAULT);
  const [platformLogo, setPlatformLogoState] = useState(publicBrandSrc("mken.png"));

  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [clientsLoading, setClientsLoading] = useState(true);
  const [clientsError, setClientsError] = useState<string | null>(null);
  const [clientsRetryTick, setClientsRetryTick] = useState(0);

  const sessionGen = React.useRef(0);
  const clientsStartedForGen = React.useRef<number | null>(null);
  const pathname = usePathname() || "";
  const needsAdminSession = pathname.startsWith("/admin") || pathname.startsWith("/dashboard/themes");
  const isAdminLoginPath = pathname === "/admin/login" || pathname.startsWith("/admin/login/");
  const needsAdminClients = needsAdminSession && !isAdminLoginPath;
  const authLoadingForPath = needsAdminSession && authLoading;

  // Public pages do not probe the admin session. /admin and the themes redirect do.
  // Start /api/clients in parallel with /api/admin/session on admin routes to eliminate
  // the session -> clients waterfall; /api/clients enforces auth server-side (401 if
  // unauthenticated) and any clients result is discarded if the session is missing.
  useEffect(() => {
    try {
      localStorage.removeItem("mkn_admin_clients");
    } catch {
      // ignore
    }

    if (!needsAdminSession) return;
    let cancelled = false;
    const gen = sessionGen.current;
    const fetchClientsNow = needsAdminClients;
    if (fetchClientsNow) {
      clientsStartedForGen.current = gen;
    }

    const sessionPromise = fetch("/api/admin/session", { cache: "no-store" })
      .then((res) => res.json())
      .catch(() => null);

    type ClientsFetchOutcome =
      | { ok: true; clients: ClientRecord[] }
      | { ok: false; status: number; message: string };

    const clientsPromise: Promise<ClientsFetchOutcome> | null = fetchClientsNow
      ? fetch("/api/clients", { cache: "no-store" })
          .then(async (res): Promise<ClientsFetchOutcome> => {
            const data = await res.json().catch(() => null);
            if (res.ok && data?.success && Array.isArray(data.clients)) {
              return { ok: true, clients: data.clients as ClientRecord[] };
            }
            return {
              ok: false,
              status: res.status,
              message:
                typeof data?.message === "string" && data.message.trim()
                  ? data.message
                  : "clients_load_failed",
            };
          })
          .catch((): ClientsFetchOutcome => ({
            ok: false,
            status: 0,
            message: "clients_load_failed",
          }))
      : null;

    let sessionResolved = false;
    let resolvedSession: AdminSession | null = null;
    let clientsResolved = false;
    let resolvedClientsOutcome: ClientsFetchOutcome | null = null;

    const applyClientsOutcome = (outcome: ClientsFetchOutcome | null) => {
      if (!outcome) {
        setClients([]);
        setClientsError(null);
        setClientsLoading(false);
        return;
      }
      if (outcome.ok) {
        setClients(outcome.clients);
        setClientsError(null);
        setClientsLoading(false);
        return;
      }
      // If parallel /api/clients raced ahead of session cookie propagation (401)
      // while /api/admin/session succeeded, release the generation lock so Effect 2
      // retries cleanly once.
      if (outcome.status === 401 && clientsStartedForGen.current === gen) {
        clientsStartedForGen.current = null;
        setClientsError(null);
        setClientsLoading(true);
        setClientsRetryTick((n) => n + 1);
        return;
      }
      setClients([]);
      setClientsError(outcome.message || "clients_load_failed");
      setClientsLoading(false);
    };

    sessionPromise.then((data) => {
      if (cancelled || sessionGen.current !== gen) return;
      sessionResolved = true;
      resolvedSession = data?.session ?? null;
      setSession(resolvedSession);
      setSaas(data?.features ?? null);
      setSubscriptionNotice(data?.subscriptionNotice ?? null);
      const pref = normalizeLocale(data?.preferredLocale);
      if (pref && typeof window !== "undefined" && !hasExplicitClientLocaleChoice()) {
        setLocale(pref, { skipAccountSync: true });
      }
      setAuthLoading(false);

      if (!resolvedSession) {
        clearAdminPrefetchCache();
        setClients([]);
        setClientsError(null);
        setClientsLoading(false);
      } else if (clientsResolved) {
        applyClientsOutcome(resolvedClientsOutcome);
      } else if (!fetchClientsNow) {
        setClientsLoading(false);
      }
    });

    if (clientsPromise) {
      clientsPromise.then((outcome) => {
        if (cancelled || sessionGen.current !== gen) return;
        clientsResolved = true;
        resolvedClientsOutcome = outcome;
        if (!sessionResolved) return;
        if (!resolvedSession) {
          setClients([]);
          setClientsError(null);
          setClientsLoading(false);
          return;
        }
        applyClientsOutcome(outcome);
      });
    }

    return () => {
      cancelled = true;
      if (!clientsResolved && clientsStartedForGen.current === gen) {
        clientsStartedForGen.current = null;
      }
    };
  }, [needsAdminSession]);

  // Directory is admin-only. Visitors never receive or cache the full tenant list.
  // Handles post-login, SPA transition away from /admin/login, or retry after a cancelled bootstrap fetch.
  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    if (!session) {
      Promise.resolve().then(() => {
        if (cancelled) return;
        setClients([]);
        setClientsError(null);
        setClientsLoading(false);
      });
      return () => {
        cancelled = true;
      };
    }

    if (!needsAdminClients) return;
    const gen = sessionGen.current;
    if (clientsStartedForGen.current === gen) return;
    clientsStartedForGen.current = gen;
    let completed = false;

    Promise.resolve().then(() => {
      if (!cancelled) {
        setClientsLoading(true);
        setClientsError(null);
      }
    });
    fetch("/api/clients", { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (cancelled || sessionGen.current !== gen) return;
        completed = true;
        if (res.ok && data?.success && Array.isArray(data.clients)) {
          setClients(data.clients as ClientRecord[]);
          setClientsError(null);
        } else {
          setClients([]);
          setClientsError(
            typeof data?.message === "string" && data.message.trim()
              ? data.message
              : "clients_load_failed"
          );
        }
      })
      .catch(() => {
        if (!cancelled && sessionGen.current === gen) {
          completed = true;
          setClients([]);
          setClientsError("clients_load_failed");
        }
      })
      .finally(() => {
        if (!cancelled && sessionGen.current === gen) setClientsLoading(false);
      });

    return () => {
      cancelled = true;
      if (!completed && clientsStartedForGen.current === gen) {
        clientsStartedForGen.current = null;
      }
    };
  }, [authLoading, session, needsAdminClients, clientsRetryTick]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onActivitiesUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ slug?: string; enabledActivities?: string[] }>).detail;
      const targetSlug = (detail?.slug || "").trim().toLowerCase();
      if (!targetSlug || !Array.isArray(detail?.enabledActivities)) return;
      const nextActivities = detail.enabledActivities.filter(
        (id): id is string => typeof id === "string" && id.trim().length > 0
      );
      setClients((prev) =>
        prev.map((client) =>
          client.slug.toLowerCase() === targetSlug
            ? { ...client, enabledActivities: nextActivities }
            : client
        )
      );
    };
    window.addEventListener("mken-tenant-activities-updated", onActivitiesUpdated);
    return () => {
      window.removeEventListener("mken-tenant-activities-updated", onActivitiesUpdated);
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.removeItem("mkn_admin_global_theme");
    } catch {
      // ignore
    }

    let cancelled = false;
    fetchPlatformTheme()
      .then((data) => {
        if (cancelled || !data?.success) return;
        if (typeof data.theme === "string") setGlobalThemeState(data.theme as OccasionId);
        if (typeof data.logo === "string" && data.logo.trim()) setPlatformLogoState(data.logo);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // ── Auth ──────────────────────────────────────────────────────────────────
  const loginAdmin = useCallback(
    async (
      email: string,
      password: string
    ): Promise<{
      success: boolean;
      message: string;
      role?: AdminRole;
      clientSlug?: string;
      access?: AdminSession["access"];
      hasInvoices?: boolean;
      features?: SaasFeatures | null;
    }> => {
      try {
        const res = await fetch("/api/admin/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: email.trim(), password }),
          signal: AbortSignal.timeout(15000),
        });

        const data = await res.json();

        if (!res.ok || !data.success) {
          return { success: false, message: data.message || "تعذّر تسجيل الدخول" };
        }

        clearAdminPrefetchCache();
        sessionGen.current += 1;
        clientsStartedForGen.current = null;
        setClientsError(null);
        setSession({
          email: data.email,
          role: data.role,
          clientSlug: data.clientSlug,
          access: data.access,
        });
        setSaas(data.features ?? null);
        setSubscriptionNotice(data.subscriptionNotice ?? null);
        setAuthLoading(false);
        return {
          success: true,
          message: data.message,
          role: data.role,
          clientSlug: data.clientSlug,
          access: data.access,
          hasInvoices: data.features?.hasInvoices === true,
          features: data.features ?? null,
        };
      } catch (err) {
        const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
        return {
          success: false,
          message: timedOut ? "انتهت مهلة الاتصال بالخادم، حاول مرة أخرى" : "تعذّر الاتصال بالخادم",
        };
      }
    },
    []
  );

  const logoutAdmin = useCallback(async () => {
    sessionGen.current += 1;
    clientsStartedForGen.current = null;
    clearAdminPrefetchCache();
    clearStoredAdminClient();
    await fetch("/api/admin/session", { method: "DELETE" }).catch(() => {});
    setSession(null);
    setSaas(null);
    setSubscriptionNotice(null);
    setClients([]);
    setClientsError(null);
    setClientsLoading(false);
  }, []);

  // ── Global Theme ──────────────────────────────────────────────────────────
  const setGlobalTheme = useCallback(
    async (id: OccasionId): Promise<SaveResult> => {
      if (session?.role !== "super") return { success: false, message: "غير مصرح" };

      const previous = globalTheme;
      setGlobalThemeState(id);

      try {
        const res = await fetch("/api/platform/theme", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ theme: id }),
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          setGlobalThemeState(previous);
          return { success: false, message: data.message || "تعذّر حفظ الثيم" };
        }
        updateCachedPlatformTheme({ theme: id });
        try {
          window.dispatchEvent(new CustomEvent("mken-platform-theme", { detail: id }));
        } catch {
          // ignore
        }
        return { success: true };
      } catch {
        setGlobalThemeState(previous);
        return { success: false, message: "تعذّر الاتصال بالخادم" };
      }
    },
    [session, globalTheme]
  );

  const setPlatformLogo = useCallback(
    async (logo: string): Promise<SaveResult> => {
      if (session?.role !== "super") return { success: false, message: "غير مصرح" };
      const previous = platformLogo;
      setPlatformLogoState(logo);
      try {
        const res = await fetch("/api/platform/theme", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ logo }),
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          setPlatformLogoState(previous);
          return { success: false, message: data.message || "تعذّر حفظ شعار المنصة" };
        }
        if (typeof data.logo === "string") {
          setPlatformLogoState(data.logo);
          updateCachedPlatformTheme({ logo: data.logo });
        }
        return { success: true };
      } catch {
        setPlatformLogoState(previous);
        return { success: false, message: "تعذّر الاتصال بالخادم" };
      }
    },
    [session, platformLogo]
  );

  // ── Client Themes ─────────────────────────────────────────────────────────
  const getClientTheme = useCallback(
    (slug: string): string | null => {
      const target = slug.toLowerCase();
      const client = clients.find((c) => c.slug.toLowerCase() === target);
      return client?.theme || null;
    },
    [clients]
  );

  // ── Client CRUD ───────────────────────────────────────────────────────────
  const patchClientLocal = useCallback((slug: string, updates: Partial<ClientRecord>) => {
    const target = slug.trim().toLowerCase();
    if (!target) return;
    setClients((prev) =>
      prev.map((c) => (c.slug.toLowerCase() === target ? { ...c, ...updates } : c))
    );
  }, []);

  const refreshClients = useCallback(async () => {
    if (!session) return;
    const gen = sessionGen.current;
    setClientsLoading(true);
    setClientsError(null);
    try {
      const res = await fetch("/api/clients", { cache: "no-store" });
      const data = await res.json().catch(() => null);
      if (sessionGen.current !== gen) return;
      if (res.ok && data?.success && Array.isArray(data.clients)) {
        setClients(data.clients as ClientRecord[]);
        setClientsError(null);
      } else {
        setClientsError(
          typeof data?.message === "string" && data.message.trim()
            ? data.message
            : "clients_load_failed"
        );
      }
    } catch {
      if (sessionGen.current === gen) {
        setClientsError("clients_load_failed");
      }
    } finally {
      if (sessionGen.current === gen) {
        setClientsLoading(false);
      }
    }
  }, [session]);

  /** Local state follows the server: nothing is shown as saved until it is. */
  const updateClient = useCallback(
    async (slug: string, updates: Partial<ClientRecord>): Promise<SaveResult> => {
      const canEdit =
        session?.role === "super" ||
        session?.role === "operator" ||
        (session?.role === "client" && session.clientSlug === slug);
      if (!canEdit) return { success: false, message: "غير مصرح بتعديل هذه المنشأة" };

      try {
        const res = await fetch(`/api/clients/${slug}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(updates),
        });
        const data = await res.json();

        if (!res.ok || !data.success) {
          return { success: false, message: data.message || "تعذّر حفظ التغييرات" };
        }

        const target = slug.toLowerCase();
        setClients((prev) =>
          prev.map((c) => (c.slug.toLowerCase() === target ? { ...c, ...data.client } : c))
        );
        return { success: true };
      } catch {
        return { success: false, message: "تعذّر الاتصال بالخادم" };
      }
    },
    [session]
  );

  const setClientTheme = useCallback(
    (slug: string, theme: string) => updateClient(slug, { theme }),
    [updateClient]
  );

  const addClient = useCallback(
    async (client: ClientRecord): Promise<SaveResult> => {
      if (session?.role !== "super" && session?.role !== "operator") {
        return { success: false, message: "غير مصرح" };
      }

      try {
        const res = await fetch("/api/clients", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(client),
        });
        const data = await res.json();

        if (!res.ok || !data.success) {
          return { success: false, message: data.message || "تعذّر إضافة المنشأة" };
        }

        setClients((prev) => [...prev.filter((c) => c.slug !== data.client.slug), data.client]);
        return { success: true };
      } catch {
        return { success: false, message: "تعذّر الاتصال بالخادم" };
      }
    },
    [session]
  );

  const removeClient = useCallback(
    (slug: string) => {
      if (session?.role !== "super") return;
      setClients((prev) => prev.filter((c) => c.slug !== slug));
    },
    [session]
  );

  const hostBound =
    typeof window !== "undefined" ? boundTenantFromHostname(window.location.hostname) : null;
  const scopedSession = React.useMemo<AdminSession | null>(() => {
    if (!session) return null;
    if (!hostBound) return session;
    if (session.role === "operator") return null;
    if (session.role === "client" && session.clientSlug && session.clientSlug !== hostBound) {
      return null;
    }
    return { ...session, role: "client", clientSlug: hostBound };
  }, [session, hostBound]);

  const isAdmin = !!scopedSession;
  const isSuperAdmin = scopedSession?.role === "super";
  const isOperator = scopedSession?.role === "operator";
  const saasFeatures = saas ?? (isSuperAdmin ? SAAS_FEATURES_UNLIMITED : SAAS_FEATURES_LOCKED);

  return (
    <AdminContext.Provider
      value={{
        session: scopedSession,
        authLoading: authLoadingForPath,
        isAdmin,
        isSuperAdmin,
        isOperator,
        loginAdmin,
        logoutAdmin,
        saas: saasFeatures,
        subscriptionNotice,
        globalTheme,
        platformLogo,
        setGlobalTheme,
        setPlatformLogo,
        getClientTheme,
        setClientTheme,
        clients,
        clientsLoading,
        clientsError,
        addClient,
        updateClient,
        patchClientLocal,
        refreshClients,
        removeClient,
      }}
    >
      {children}
    </AdminContext.Provider>
  );
};

export const useAdmin = () => {
  const context = useContext(AdminContext);
  if (!context) throw new Error("useAdmin must be used within an AdminProvider");
  return context;
};
