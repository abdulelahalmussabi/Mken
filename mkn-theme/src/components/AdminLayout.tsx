"use client";

import React, { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import type { Route } from "next";
import { useAdmin } from "@/context/AdminContext";
import { resolveAdminClient, withAdminClientHref, writeStoredAdminClient } from "@/lib/mken/admin-client";
import { prefetchAdminRouteData } from "@/lib/mken/admin-prefetch";
import {
  LayoutDashboard,
  Users,
  Palette,
  Settings,
  Building2,
  CalendarDays,
  Inbox,
  LayoutGrid,
  LogOut,
  MessageCircle,
  Receipt,
  ShoppingCart,
  UsersRound,
  Package,
  KeyRound,
  ChevronLeft,
  ChevronDown,
  ArrowLeft,
  Shield,
  ShieldCheck,
  Menu,
  X,
  Type,
  Megaphone,
  CreditCard,
  AlertTriangle,
  Contact,
  Sun,
  ShoppingBag,
  Wallet,
  ClipboardCheck,
  BarChart3,
  Bike,
  Sparkles,
  Clock,
  CheckCircle2,
  ListChecks,
  Lock,
  type LucideIcon,
} from "lucide-react";
import { PlatformMark } from "@/components/PlatformMark";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { useLanguage } from "@/context/LanguageContext";
import { applyDocumentIcon, brandIconPath } from "@/lib/mken/logo-crop";
import { salesScopedPageAllowed } from "@/lib/mken/admin-landing";
import { OPERATOR_HOME_PATH, operatorScopedPageAllowed } from "@/lib/auth/operator-scope";
import { clientAdminHome } from "@/lib/mken/saas";
import { PLANS_BY_ID } from "@/lib/mken/plans";
import { countTenantsWithoutApprovedActivities } from "@/lib/mken/activity-status";
import {
  buildClientAdminGroups,
  buildMobileBottomSlots,
  buildOperatorAdminGroups,
  buildSalesAdminGroups,
  buildSuperAdminGroups,
  DEFAULT_NAV_UPGRADE_HREF,
  isNavGroupExpandedByDefault,
  isNavLinkActive,
  type AdminNavLink,
  type NavIconKey,
} from "@/lib/mken/admin-nav";

const NAV_ICONS: Record<NavIconKey, LucideIcon> = {
  layoutDashboard: LayoutDashboard,
  users: Users,
  palette: Palette,
  settings: Settings,
  building: Building2,
  calendar: CalendarDays,
  inbox: Inbox,
  layoutGrid: LayoutGrid,
  messageCircle: MessageCircle,
  receipt: Receipt,
  shoppingCart: ShoppingCart,
  usersRound: UsersRound,
  package: Package,
  keyRound: KeyRound,
  type: Type,
  megaphone: Megaphone,
  creditCard: CreditCard,
  contact: Contact,
  sun: Sun,
  shoppingBag: ShoppingBag,
  wallet: Wallet,
  clipboardCheck: ClipboardCheck,
  barChart: BarChart3,
  bike: Bike,
  sparkles: Sparkles,
  clock: Clock,
  checkCircle: CheckCircle2,
  listChecks: ListChecks,
};

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const { session, authLoading, isSuperAdmin, isOperator, logoutAdmin, saas, subscriptionNotice, clients } = useAdmin();
  const { t, locale, dir } = useLanguage();
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [groupOpenOverrides, setGroupOpenOverrides] = useState<Record<string, boolean>>({});
  const [lockedModalItem, setLockedModalItem] = useState<AdminNavLink | null>(null);
  const isLogin = pathname === "/admin/login" || pathname.startsWith("/admin/login/");
  const canPickAnyClient = isSuperAdmin || isOperator;
  const routeClientMatch = pathname.match(/^\/admin\/client\/([^/]+)/);
  const urlClient = searchParams.get("client") || routeClientMatch?.[1] || "";
  const activeClient = canPickAnyClient
    ? resolveAdminClient(urlClient, clients.map((client) => client.slug))
    : session?.clientSlug || "";

  const searchParamsKey = searchParams.toString();

  // Start cookie-authorized GET fetches for the active admin route in parallel with
  // /api/admin/session so pages don't wait for authLoading before beginning their fetch.
  React.useEffect(() => {
    if (isLogin || !authLoading) return;
    prefetchAdminRouteData(pathname, searchParams);
  }, [isLogin, authLoading, pathname, searchParams, searchParamsKey]);

  React.useEffect(() => {
    if (canPickAnyClient && activeClient) writeStoredAdminClient(activeClient);
  }, [canPickAnyClient, activeClient]);

  React.useEffect(() => {
    applyDocumentIcon(brandIconPath(activeClient || undefined));
  }, [activeClient]);

  React.useEffect(() => {
    if (typeof document === "undefined") return;
    document.title = `${t("admin.title")} | ${t("brand.name")}`;
  }, [locale, t]);

  React.useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setGroupOpenOverrides({});
      setLockedModalItem(null);
    });
    return () => {
      active = false;
    };
  }, [pathname]);

  React.useEffect(() => {
    if (!lockedModalItem) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setLockedModalItem(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [lockedModalItem]);

  React.useEffect(() => {
    if (sidebarOpen && typeof window !== "undefined" && window.innerWidth < 1024) {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [sidebarOpen]);

  React.useEffect(() => {
    if (isLogin) return;
    if (!authLoading && !session) {
      const params = new URLSearchParams(typeof window !== "undefined" ? window.location.search : "");
      params.set("from", pathname);
      router.push(`/admin/login?${params.toString()}` as Route);
    }
  }, [authLoading, session, router, isLogin, pathname]);

  React.useEffect(() => {
    if (authLoading || !session || session.access !== "sales") return;
    if (!salesScopedPageAllowed(pathname)) router.replace("/admin/sales");
  }, [authLoading, session, pathname, router]);

  React.useEffect(() => {
    if (authLoading || !session || session.role !== "operator") return;
    if (!operatorScopedPageAllowed(pathname)) router.replace(OPERATOR_HOME_PATH as Route);
  }, [authLoading, session, pathname, router]);

  if (isLogin) return <>{children}</>;
  if (authLoading || !session) {
    return (
      <div dir={dir} className="min-h-screen bg-slate-950 text-slate-400 flex items-center justify-center text-sm">
        {t("admin.opening")}
      </div>
    );
  }

  const isPageOnlyPlan = !isSuperAdmin && !isOperator && saas.pageOnly;
  const salesOnly = session.access === "sales";
  const activeClientRecord = clients.find(
    (client) => client.slug.toLowerCase() === activeClient.toLowerCase()
  );
  const pendingActivitiesCount =
    isSuperAdmin || isOperator ? countTenantsWithoutApprovedActivities(clients) : 0;

  const visibleGroups = salesOnly
    ? buildSalesAdminGroups()
    : isSuperAdmin
      ? buildSuperAdminGroups({ saas, activeClient, activitySource: activeClientRecord })
      : isOperator
        ? buildOperatorAdminGroups(activeClient)
        : buildClientAdminGroups({ saas, activeClient, activitySource: activeClientRecord });

  const invoicesLocked = !isSuperAdmin && !saas.hasInvoices;
  const newInvoiceHref = (
    invoicesLocked ? "/admin/billing" : withAdminClientHref("/admin/sales", activeClient)
  ) as Route;
  const showNewInvoice = !isOperator && !isPageOnlyPlan && pathname !== "/admin/sales";
  const mobileSlots = buildMobileBottomSlots({
    saas,
    isSuperAdmin,
    salesOnly,
    activitySource: activeClientRecord,
  });

  const showSubscriptionBanner =
    !isSuperAdmin &&
    !isOperator &&
    Boolean(subscriptionNotice) &&
    (subscriptionNotice?.phase === "grace" ||
      subscriptionNotice?.phase === "pre_expiry" ||
      subscriptionNotice?.phase === "expired");
  const isUrgentNotice =
    subscriptionNotice?.phase === "grace" || subscriptionNotice?.phase === "expired";

  const logoHref: Route = isSuperAdmin
    ? "/admin"
    : isOperator
      ? (OPERATOR_HOME_PATH as Route)
      : salesOnly
        ? "/admin/sales"
        : clientAdminHome(saas);

  const currentPlanDef = PLANS_BY_ID[saas.planId];
  const currentPlanLabel =
    saas.tier === "custom"
      ? t("admin.nav.lockPlan.custom")
      : currentPlanDef
        ? locale === "en"
          ? currentPlanDef.englishLabel
          : currentPlanDef.nameAr
        : saas.name;

  const handleLogout = async () => {
    await logoutAdmin();
    router.push("/admin/login");
  };

  return (
    <div dir={dir} className="min-h-screen flex flex-col bg-slate-950 text-slate-100 font-sans">
      {/* Admin Top Bar */}
      <div className="sticky top-0 z-50 bg-slate-950/95 border-b border-emerald-500/20 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between gap-4">
          {/* Logo + Admin Badge */}
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen((prev) => !prev)}
              aria-expanded={sidebarOpen}
              aria-label={t("admin.nav.menu")}
              className="lg:hidden p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300"
            >
              {sidebarOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
            <Link href={logoHref} className="flex items-center gap-2">
              <PlatformMark
                className="w-9 h-9"
                fallback={
                  <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-500 to-emerald-700 flex items-center justify-center font-black text-white text-lg shadow-lg">
                    م
                  </div>
                }
              />
              <div>
                <span className="font-extrabold text-lg text-white">{t("brand.name")}</span>
                <span className="text-xs text-emerald-400 font-bold ms-1.5">/ {t("admin.title")}</span>
              </div>
            </Link>
          </div>

          {/* Admin Mode Badge */}
          <div className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-full border text-xs font-bold
            bg-emerald-500/10 border-emerald-500/30 text-emerald-300">
            {isSuperAdmin ? (
              <><ShieldCheck className="w-3.5 h-3.5" /> {t("admin.superAdmin")}</>
            ) : isOperator ? (
              <><Shield className="w-3.5 h-3.5" /> {t("admin.operatorRole")}</>
            ) : (
              <><Shield className="w-3.5 h-3.5" /> {t("admin.merchantAdmin")}: {session.clientSlug}</>
            )}
          </div>

          {/* User + Language Switcher + Logout */}
          <div className="flex items-center gap-2 sm:gap-3">
            <LanguageSwitcher variant="pill" />
            <span className="hidden sm:block text-xs text-slate-400 truncate max-w-[180px]">
              {session.email}
            </span>
            <button
              type="button"
              onClick={handleLogout}
              className="flex items-center gap-1.5 px-3 py-2 bg-rose-950/40 border border-rose-800/50 hover:bg-rose-900/50 text-rose-400 rounded-xl text-xs font-bold transition-all cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t("nav.logout")}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Layout */}
      <div className="flex-1 max-w-7xl w-full mx-auto px-4 py-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Sidebar */}
          <aside className={`lg:col-span-3 ${sidebarOpen ? "block" : "hidden lg:block"}`}>
            <div className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl space-y-2 sticky top-24">
              {/* Admin Info */}
              <div className="flex items-center gap-3 pb-4 border-b border-slate-800">
                <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-emerald-600 to-teal-500 flex items-center justify-center font-extrabold text-white text-lg shadow-md shadow-emerald-500/20">
                  {isSuperAdmin ? "🔐" : "👤"}
                </div>
                <div className="flex-1 truncate">
                  <p className="text-[10px] text-emerald-400 font-bold uppercase tracking-wider">
                    {isSuperAdmin
                      ? t("admin.superAdmin")
                      : isOperator
                        ? t("admin.operatorRole")
                        : t("admin.merchantAdmin")}
                  </p>
                  <p className="text-xs font-bold text-slate-200 truncate">{session.email}</p>
                </div>
              </div>

              {/* Nav Links */}
              <nav className="space-y-4">
                {visibleGroups.map((group) => {
                  const isCollapsible = Boolean(group.collapsible || group.defaultCollapsed);
                  const defaultExpanded = isNavGroupExpandedByDefault(group, pathname, searchParams);
                  const isExpanded = !isCollapsible
                    ? true
                    : (groupOpenOverrides[group.id] ?? defaultExpanded);
                  const allGroupLinksLocked =
                    group.links.length > 0 && group.links.every((link) => Boolean(link.locked));

                  return (
                    <div key={group.id} className="space-y-1">
                      {isCollapsible ? (
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          aria-controls={`admin-nav-group-${group.id}`}
                          onClick={() =>
                            setGroupOpenOverrides((prev) => ({
                              ...prev,
                              [group.id]: !isExpanded,
                            }))
                          }
                          className={`w-full flex items-center justify-between px-4 pt-1 pb-1 text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer ${
                            allGroupLinksLocked
                              ? "text-slate-500 hover:text-slate-300"
                              : "text-slate-400 hover:text-slate-200"
                          }`}
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            {allGroupLinksLocked && (
                              <Lock className="w-3 h-3 shrink-0 opacity-70" aria-hidden="true" />
                            )}
                            <span className="truncate">{t(group.titleKey)}</span>
                          </span>
                          <ChevronDown
                            className={`w-3.5 h-3.5 shrink-0 transition-transform duration-200 ${
                              isExpanded ? "rotate-180" : ""
                            }`}
                            aria-hidden="true"
                          />
                        </button>
                      ) : (
                        <p className="px-4 pt-1 text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                          {t(group.titleKey)}
                        </p>
                      )}
                      {isExpanded && (
                        <div id={`admin-nav-group-${group.id}`} className="space-y-1">
                          {group.links.map((item) => {
                            const Icon = NAV_ICONS[item.icon];
                            if (item.locked) {
                              return (
                                <button
                                  key={item.id}
                                  type="button"
                                  data-locked-nav="true"
                                  data-nav-id={item.id}
                                  aria-label={t("admin.nav.lockedItemAria", {
                                    feature: t(item.labelKey),
                                  })}
                                  onClick={() => {
                                    setLockedModalItem(item);
                                    setSidebarOpen(false);
                                  }}
                                  className="w-full flex items-center justify-between gap-2 px-4 py-3 rounded-2xl text-xs font-bold text-slate-500 hover:text-slate-300 hover:bg-slate-800/40 transition-all cursor-pointer text-start"
                                >
                                  <div className="flex items-center gap-3 min-w-0">
                                    <Icon className="w-4 h-4 shrink-0 opacity-60" aria-hidden="true" />
                                    <span className="truncate">{t(item.labelKey)}</span>
                                  </div>
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-800/80 border border-slate-700/70 text-[10px] font-bold text-slate-400 shrink-0">
                                    <Lock className="w-3 h-3 shrink-0" aria-hidden="true" />
                                    <span>{t("admin.nav.lockedBadge")}</span>
                                  </span>
                                </button>
                              );
                            }
                            const isActive = isNavLinkActive(pathname, item.href, searchParams);
                            const className = `flex items-center justify-between px-4 py-3 rounded-2xl text-xs font-bold transition-all ${
                              isActive
                                ? "bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-lg shadow-emerald-500/20"
                                : "text-slate-400 hover:text-emerald-400 hover:bg-slate-800/60"
                            }`;
                            if (item.external || item.href.includes("queue.html")) {
                              return (
                                <a
                                  key={item.id}
                                  href={item.href}
                                  onClick={() => setSidebarOpen(false)}
                                  className={className}
                                >
                                  <div className="flex items-center gap-3">
                                    <Icon className="w-4 h-4" />
                                    <span>{t(item.labelKey)}</span>
                                  </div>
                                  <ChevronLeft className="w-3.5 h-3.5 opacity-50 ltr:rotate-180" />
                                </a>
                              );
                            }
                            const showPendingBadge =
                              pendingActivitiesCount > 0 &&
                              ((isSuperAdmin && item.id === "dashboard") ||
                                (isOperator && item.id === "operatorPendingActivities"));
                            return (
                              <Link
                                key={item.id}
                                href={withAdminClientHref(item.href, activeClient) as Route}
                                onClick={() => setSidebarOpen(false)}
                                className={className}
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <Icon className="w-4 h-4 shrink-0" />
                                  <span className="truncate">{t(item.labelKey)}</span>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  {showPendingBadge && (
                                    <span
                                      data-testid="pending-activities-badge"
                                      title={t("admin.activitiesAlert.navBadgeTitle", {
                                        count: pendingActivitiesCount,
                                      })}
                                      aria-label={t("admin.activitiesAlert.navBadgeTitle", {
                                        count: pendingActivitiesCount,
                                      })}
                                      className={`inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[10px] font-black tabular-nums ${
                                        isActive
                                          ? "bg-amber-400 text-slate-950"
                                          : "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                                      }`}
                                    >
                                      {pendingActivitiesCount}
                                    </span>
                                  )}
                                  <ChevronLeft className="w-3.5 h-3.5 opacity-50 ltr:rotate-180" />
                                </div>
                              </Link>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </nav>

              {/* Back to Site */}
              <div className="pt-4 border-t border-slate-800">
                <Link
                  href="/"
                  className="flex items-center justify-center gap-2 py-2.5 text-xs font-bold text-slate-400 hover:text-white hover:bg-slate-800/60 rounded-xl transition-all"
                >
                  <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" aria-hidden />
                  <span>{t("admin.backToSite")}</span>
                </Link>
              </div>
            </div>
          </aside>

          {/* Main Content */}
          <section className="lg:col-span-9 space-y-6 pb-36 lg:pb-0">
            {isPageOnlyPlan && (
              <div className="p-4 rounded-2xl border border-emerald-500/30 bg-emerald-950/30 text-emerald-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="space-y-0.5 text-xs">
                  <p className="font-extrabold text-emerald-300">{t("public.admin.saverBannerTitle")}</p>
                  <p className="text-[11px] text-slate-300 leading-relaxed">{t("public.admin.saverBannerBody")}</p>
                </div>
                <Link
                  href={withAdminClientHref("/admin/billing?plan=pro", activeClient) as Route}
                  className="shrink-0 px-4 py-2 rounded-xl text-xs font-extrabold text-center bg-amber-500 hover:bg-amber-400 text-slate-950 transition-colors"
                >
                  {t("public.admin.upgradeNow")}
                </Link>
              </div>
            )}
            {showSubscriptionBanner && subscriptionNotice && (
              <div
                className={`p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
                  isUrgentNotice
                    ? "bg-rose-950/50 border-rose-500/40 text-rose-100"
                    : "bg-amber-950/40 border-amber-500/40 text-amber-100"
                }`}
              >
                <div className="flex items-start gap-2.5 text-xs">
                  <AlertTriangle
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      isUrgentNotice ? "text-rose-400" : "text-amber-400"
                    }`}
                  />
                  <div className="space-y-0.5">
                    <p className="font-extrabold">
                      {subscriptionNotice.phase === "grace"
                        ? t("admin.subscription.graceHeading", { days: subscriptionNotice.graceDaysLeft ?? 1 })
                        : subscriptionNotice.phase === "expired"
                          ? t("admin.subscription.expiredHeading")
                          : t("admin.subscription.preExpiryHeading", { days: subscriptionNotice.daysLeft ?? 1 })}
                    </p>
                    <p className="text-[11px] opacity-85">
                      {subscriptionNotice.phase === "grace"
                        ? t("admin.subscription.graceDesc")
                        : subscriptionNotice.phase === "expired"
                          ? t("admin.subscription.expiredDesc")
                          : t("admin.subscription.preExpiryDesc")}
                    </p>
                  </div>
                </div>
                <Link
                  href={withAdminClientHref("/admin/billing", activeClient) as Route}
                  className={`shrink-0 px-4 py-2 rounded-xl text-xs font-extrabold text-center transition-colors ${
                    isUrgentNotice
                      ? "bg-rose-500 hover:bg-rose-400 text-slate-950"
                      : "bg-amber-500 hover:bg-amber-400 text-slate-950"
                  }`}
                >
                  {t("admin.subscription.manageBtn")}
                </Link>
              </div>
            )}
            {children}
          </section>
        </div>
      </div>

      {/* Floating CTA: فاتورة جديدة / New invoice */}
      {showNewInvoice && (
        <Link
          href={newInvoiceHref}
          className="fixed bottom-24 left-4 z-40 inline-flex min-h-14 items-center justify-center rounded-full bg-amber-500 px-5 text-sm font-black text-slate-950 shadow-xl shadow-amber-500/30 lg:bottom-6"
        >
          {invoicesLocked ? t("admin.renewSubscription") : t("admin.newInvoice")}
        </Link>
      )}

      {!isOperator && (
        <nav
          aria-label={t("admin.mobileSalesNav")}
          className="fixed inset-x-0 bottom-0 z-40 flex border-t border-slate-800 bg-slate-950/95 backdrop-blur lg:hidden"
        >
          {mobileSlots.map((slot) => {
            if (slot.kind === "menu") {
              return (
                <button
                  key={slot.id}
                  type="button"
                  aria-expanded={sidebarOpen}
                  onClick={() => setSidebarOpen((prev) => !prev)}
                  className={`flex min-h-16 flex-1 items-center justify-center gap-1.5 px-2 text-center text-xs font-black cursor-pointer ${
                    sidebarOpen ? "text-amber-300" : "text-slate-400"
                  }`}
                >
                  <Menu className="w-4 h-4" aria-hidden="true" />
                  <span>{t(slot.labelKey)}</span>
                </button>
              );
            }
            const href = withAdminClientHref(slot.href, activeClient) as Route;
            const active = isNavLinkActive(pathname, slot.href, searchParams);
            return (
              <Link
                key={slot.id}
                href={href}
                onClick={() => setSidebarOpen(false)}
                className={`flex min-h-16 flex-1 items-center justify-center px-2 text-center text-xs font-black ${
                  active ? "text-amber-300" : "text-slate-400"
                }`}
              >
                {t(slot.labelKey)}
              </Link>
            );
          })}
        </nav>
      )}

      {lockedModalItem && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4"
          onClick={() => setLockedModalItem(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="locked-nav-modal-title"
            aria-describedby="locked-nav-modal-desc"
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-md rounded-3xl bg-slate-900 border border-slate-800 shadow-2xl p-6 space-y-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-11 h-11 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
                  <Lock className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="min-w-0 space-y-0.5">
                  <p className="text-[11px] font-bold text-amber-400">
                    {t("admin.nav.upgradeModal.eyebrow")}
                  </p>
                  <h2
                    id="locked-nav-modal-title"
                    className="text-lg font-extrabold text-white truncate"
                  >
                    {t(lockedModalItem.labelKey)}
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLockedModalItem(null)}
                aria-label={t("admin.nav.upgradeModal.close")}
                className="p-2 rounded-xl bg-slate-800/80 hover:bg-slate-800 text-slate-400 hover:text-white transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div
              id="locked-nav-modal-desc"
              className="rounded-2xl bg-slate-950/70 border border-slate-800 p-4 space-y-3"
            >
              <p className="text-xs text-slate-200 leading-relaxed">
                {t(lockedModalItem.lockReasonKey ?? "admin.nav.lockReason.pro")}
              </p>
              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-800/80 text-[11px]">
                <div className="space-y-0.5">
                  <p className="text-slate-500 font-bold">
                    {t("admin.nav.upgradeModal.currentPlanLabel")}
                  </p>
                  <p className="text-slate-200 font-extrabold">{currentPlanLabel}</p>
                </div>
                <div className="space-y-0.5">
                  <p className="text-slate-500 font-bold">
                    {t("admin.nav.upgradeModal.requiredPlanLabel")}
                  </p>
                  <p className="text-amber-300 font-extrabold">
                    {t(lockedModalItem.requiredPlanKey ?? "admin.nav.lockPlan.pro")}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <Link
                href={
                  withAdminClientHref(
                    lockedModalItem.upgradeHref ?? DEFAULT_NAV_UPGRADE_HREF,
                    activeClient
                  ) as Route
                }
                onClick={() => setLockedModalItem(null)}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-3 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold transition-colors"
              >
                {t("admin.nav.upgradeModal.upgradeCta")}
              </Link>
              <button
                type="button"
                onClick={() => setLockedModalItem(null)}
                className="px-4 py-3 rounded-2xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition-colors cursor-pointer"
              >
                {t("admin.nav.upgradeModal.close")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
