"use client";

import React, { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import type { Route } from "next";
import { useAdmin } from "@/context/AdminContext";
import { resolveAdminClient, withAdminClientHref, writeStoredAdminClient } from "@/lib/mken/admin-client";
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
} from "lucide-react";
import { PlatformMark } from "@/components/PlatformMark";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { useLanguage } from "@/context/LanguageContext";
import { applyDocumentIcon, brandIconPath } from "@/lib/mken/logo-crop";
import { salesScopedPageAllowed } from "@/lib/mken/admin-landing";
import { OPERATOR_HOME_PATH, operatorScopedPageAllowed } from "@/lib/auth/operator-scope";
import { clientAdminHome } from "@/lib/mken/saas";

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const { session, authLoading, isSuperAdmin, isOperator, logoutAdmin, saas, subscriptionNotice, clients } = useAdmin();
  const { t } = useLanguage();
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const isLogin = pathname === "/admin/login" || pathname.startsWith("/admin/login/");
  const canPickAnyClient = isSuperAdmin || isOperator;
  const routeClientMatch = pathname.match(/^\/admin\/client\/([^/]+)/);
  const urlClient = searchParams.get("client") || routeClientMatch?.[1] || "";
  const activeClient = canPickAnyClient
    ? resolveAdminClient(urlClient, clients.map((client) => client.slug))
    : session?.clientSlug || "";

  React.useEffect(() => {
    if (canPickAnyClient && activeClient) writeStoredAdminClient(activeClient);
  }, [canPickAnyClient, activeClient]);

  React.useEffect(() => {
    applyDocumentIcon(brandIconPath(activeClient || undefined));
  }, [activeClient]);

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
      <div className="min-h-screen bg-slate-950 text-slate-400 flex items-center justify-center text-sm">
        {t("admin.opening")}
      </div>
    );
  }

  const isPageOnlySaver = !isSuperAdmin && !isOperator && saas.pageOnly;

  const operationsLinks = [
    { name: t("admin.nav.sales"), href: "/admin/sales" as Route, icon: ShoppingCart, feature: "invoices" as const },
    { name: t("admin.nav.today"), href: "/admin/home" as Route, icon: Sun, feature: "booking" as const },
    { name: t("admin.nav.customers"), href: "/admin/customers" as Route, icon: Contact, feature: "crm" as const },
    { name: t("admin.nav.calendar"), href: "/admin/calendar" as Route, icon: CalendarDays, feature: "booking" as const },
    { name: t("admin.nav.appointments"), href: "/admin/appointments" as Route, icon: CalendarDays, feature: "booking" as const },
    ...(activeClient
      ? [{
          name: t("admin.nav.queue"),
          href: `/queue.html?tenant=${encodeURIComponent(activeClient)}` as Route,
          icon: UsersRound,
          feature: "queue" as const,
        }]
      : []),
    { name: t("admin.nav.queueStaff"), href: "/admin/queue/staff" as Route, icon: KeyRound, feature: "queue" as const },
    { name: t("admin.nav.orders"), href: "/admin/orders" as Route, icon: Inbox, feature: "orders" as const },
    { name: t("admin.nav.delivery"), href: "/admin/delivery" as Route, icon: Bike, feature: "orders" as const },
    { name: t("admin.nav.services"), href: "/admin/services" as Route, icon: LayoutGrid },
    { name: t("admin.nav.messages"), href: "/admin/messages" as Route, icon: MessageCircle, feature: "whatsapp" as const },
    { name: t("admin.nav.invoices"), href: "/admin/invoices" as Route, icon: Receipt, feature: "invoices" as const },
    { name: t("admin.nav.staff"), href: "/admin/staff" as Route, icon: UsersRound, feature: "staff" as const },
    { name: t("admin.nav.inventory"), href: "/admin/inventory" as Route, icon: Package, feature: "invoices" as const },
    { name: t("admin.nav.purchases"), href: "/admin/purchases" as Route, icon: ShoppingBag, feature: "invoices" as const },
    { name: t("admin.nav.cash"), href: "/admin/cash" as Route, icon: Wallet, feature: "invoices" as const },
    { name: t("admin.nav.stocktaking"), href: "/admin/stocktaking" as Route, icon: ClipboardCheck, feature: "invoices" as const },
    { name: t("admin.nav.reports"), href: "/admin/reports" as Route, icon: BarChart3, feature: "invoices" as const },
  ].filter((link) => {
    if (isSuperAdmin || !link.feature) return true;
    if (isPageOnlySaver) return false;
    if (link.feature === "whatsapp") return saas.hasWhatsApp;
    if (link.feature === "booking") return saas.hasBooking;
    if (link.feature === "queue") return saas.hasQueue;
    if (link.feature === "orders") return saas.hasOrders;
    if (link.feature === "crm") return saas.hasCrm;
    if (link.feature === "staff") return saas.hasStaffPortal;
    if (link.feature === "invoices") {
      const href = String(link.href);
      if (href === "/admin/sales" || href === "/admin/invoices") return true;
      return saas.hasInvoices;
    }
    return true;
  });

  const superAdminGroups = [
    {
      title: t("admin.superAdmin"),
      links: [
        { name: t("admin.title"), href: "/admin" as Route, icon: LayoutDashboard },
        { name: t("admin.nav.requests"), href: "/admin/requests" as Route, icon: Inbox },
        { name: t("admin.nav.theme"), href: "/admin#clients" as Route, icon: Palette },
        { name: t("admin.nav.clients"), href: "/admin#manage" as Route, icon: Users },
        { name: t("admin.nav.licenses"), href: "/admin/licenses" as Route, icon: KeyRound },
        { name: t("admin.nav.deliveryOps"), href: "/admin/delivery/ops" as Route, icon: Bike },
        { name: t("admin.nav.settings"), href: "/admin#settings" as Route, icon: Settings },
      ],
    },
    {
      title: t("admin.section.operations"),
      links: operationsLinks,
    },
    {
      title: t("admin.section.catalog"),
      links: [
        { name: t("admin.nav.theme"), href: "/admin/theme" as Route, icon: Palette },
        { name: t("admin.nav.interface"), href: "/admin/interface" as Route, icon: Type },
        { name: t("admin.nav.ads"), href: "/admin/ads" as Route, icon: Megaphone },
      ],
    },
    {
      title: t("admin.section.settings"),
      links: [
        { name: t("admin.settings.title"), href: "/admin/settings" as Route, icon: Building2 },
        { name: t("admin.nav.payments"), href: "/admin/payments" as Route, icon: KeyRound },
        { name: t("admin.nav.billing"), href: "/admin/billing" as Route, icon: CreditCard },
      ],
    },
  ];

  const clientAdminGroups = [
    ...(operationsLinks.length > 0
      ? [
          {
            title: t("admin.section.operations"),
            links: operationsLinks,
          },
        ]
      : []),
    {
      title: t("admin.section.catalog"),
      links: [
        { name: t("admin.nav.theme"), href: "/admin/theme" as Route, icon: Palette },
        { name: t("admin.nav.interface"), href: "/admin/interface" as Route, icon: Type },
        ...(!isPageOnlySaver
          ? [{ name: t("admin.nav.ads"), href: "/admin/ads" as Route, icon: Megaphone }]
          : []),
      ],
    },
    {
      title: t("admin.section.settings"),
      links: [
        { name: t("admin.settings.title"), href: "/admin/settings" as Route, icon: Building2 },
        { name: t("admin.nav.clients"), href: "/admin/client" as Route, icon: LayoutDashboard },
        ...(!isPageOnlySaver
          ? [{ name: t("admin.nav.payments"), href: "/admin/payments" as Route, icon: KeyRound }]
          : []),
        { name: t("admin.nav.billing"), href: "/admin/billing" as Route, icon: CreditCard },
      ],
    },
  ];

  const operatorAdminGroups = [
    {
      title: t("admin.section.onboarding"),
      links: [
        { name: t("admin.nav.requests"), href: "/admin/requests" as Route, icon: Inbox },
      ],
    },
    {
      title: t("admin.section.catalog"),
      links: [
        ...(activeClient
          ? [{ name: t("admin.nav.businessProfile"), href: `/admin/client/${encodeURIComponent(activeClient)}` as Route, icon: LayoutDashboard }]
          : []),
        { name: t("admin.settings.title"), href: "/admin/settings" as Route, icon: Building2 },
        { name: t("admin.nav.pages"), href: "/admin/interface/pages" as Route, icon: Type },
        { name: t("admin.nav.services"), href: "/admin/interface/services" as Route, icon: LayoutGrid },
      ],
    },
  ];

  const groups = isSuperAdmin
    ? superAdminGroups
    : isOperator
      ? operatorAdminGroups
      : clientAdminGroups;
  const salesOnly = session.access === "sales";
  const visibleGroups = salesOnly
    ? [
        {
          title: t("admin.nav.sales"),
          links: [
            ...operationsLinks.filter((link) => {
              const href = String(link.href);
              return href === "/admin/sales" || href === "/admin/home" || href === "/admin/invoices";
            }),
            { name: t("admin.nav.billing"), href: "/admin/billing" as Route, icon: CreditCard },
          ],
        },
      ]
    : groups;
  const invoicesLocked = !isSuperAdmin && !saas.hasInvoices;
  const newInvoiceHref = (
    invoicesLocked ? "/admin/billing" : withAdminClientHref("/admin/sales", activeClient)
  ) as Route;
  const showNewInvoice = !isOperator && !isPageOnlySaver && pathname !== "/admin/sales";
  const mobileLinks = isPageOnlySaver
    ? [
        { name: t("admin.nav.interface"), href: withAdminClientHref("/admin/interface", activeClient) as Route },
        { name: t("admin.nav.theme"), href: withAdminClientHref("/admin/theme", activeClient) as Route },
        { name: t("admin.settings.title"), href: withAdminClientHref("/admin/settings", activeClient) as Route },
        { name: t("admin.nav.billing"), href: withAdminClientHref("/admin/billing", activeClient) as Route },
      ]
    : [
        { name: t("admin.nav.sales"), href: withAdminClientHref("/admin/sales", activeClient) as Route },
        { name: t("admin.nav.today"), href: withAdminClientHref("/admin/home", activeClient) as Route },
        { name: t("admin.nav.invoices"), href: withAdminClientHref("/admin/invoices", activeClient) as Route },
        { name: t("admin.nav.billing"), href: withAdminClientHref("/admin/billing", activeClient) as Route },
      ];

  const handleLogout = async () => {
    await logoutAdmin();
    router.push("/admin/login");
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-950 text-slate-100 font-sans">
      {/* Admin Top Bar */}
      <div className="sticky top-0 z-50 bg-slate-950/95 border-b border-emerald-500/20 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between gap-4">
          {/* Logo + Admin Badge */}
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSidebarOpen(!sidebarOpen)}
              className="lg:hidden p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300"
            >
              {sidebarOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
            <Link
              href={
                isSuperAdmin
                  ? "/admin"
                  : isOperator
                    ? (OPERATOR_HOME_PATH as Route)
                    : clientAdminHome(saas)
              }
              className="flex items-center gap-2"
            >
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
                {visibleGroups.map((group) => (
                  <div key={group.title} className="space-y-1">
                    <p className="px-4 pt-1 text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                      {group.title}
                    </p>
                    {group.links.map((item) => {
                      const Icon = item.icon;
                      const [path, hash] = String(item.href).split("#");
                      const isActive = hash
                        ? false
                        : path === "/admin"
                          ? pathname === "/admin"
                          : pathname === path || (path !== "/" && pathname.startsWith(`${path}/`));
                      const className = `flex items-center justify-between px-4 py-3 rounded-2xl text-xs font-bold transition-all ${
                        isActive
                          ? "bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-lg shadow-emerald-500/20"
                          : "text-slate-400 hover:text-emerald-400 hover:bg-slate-800/60"
                      }`;
                      if (String(item.href).includes("queue.html")) {
                        return (
                          <a key={item.href} href={String(item.href)} onClick={() => setSidebarOpen(false)} className={className}>
                            <div className="flex items-center gap-3">
                              <Icon className="w-4 h-4" />
                              <span>{item.name}</span>
                            </div>
                            <ChevronLeft className="w-3.5 h-3.5 opacity-50 ltr:rotate-180" />
                          </a>
                        );
                      }
                      return (
                        <Link
                          key={item.href}
                          href={withAdminClientHref(item.href, activeClient) as Route}
                          onClick={() => setSidebarOpen(false)}
                          className={className}
                        >
                          <div className="flex items-center gap-3">
                            <Icon className="w-4 h-4" />
                            <span>{item.name}</span>
                          </div>
                          <ChevronLeft className="w-3.5 h-3.5 opacity-50 ltr:rotate-180" />
                        </Link>
                      );
                    })}
                  </div>
                ))}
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
            {isPageOnlySaver && (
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
            {!isSuperAdmin &&
              !isOperator &&
              subscriptionNotice &&
              (subscriptionNotice.phase === "grace" || subscriptionNotice.phase === "pre_expiry") && (
                <div
                  className={`p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
                    subscriptionNotice.phase === "grace"
                      ? "bg-rose-950/50 border-rose-500/40 text-rose-100"
                      : "bg-amber-950/40 border-amber-500/40 text-amber-100"
                  }`}
                >
                  <div className="flex items-start gap-2.5 text-xs">
                    <AlertTriangle
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        subscriptionNotice.phase === "grace" ? "text-rose-400" : "text-amber-400"
                      }`}
                    />
                    <div className="space-y-0.5">
                      <p className="font-extrabold">
                        {subscriptionNotice.phase === "grace"
                          ? t("admin.subscription.graceHeading", { days: subscriptionNotice.graceDaysLeft ?? 1 })
                          : t("admin.subscription.preExpiryHeading", { days: subscriptionNotice.daysLeft ?? 1 })}
                      </p>
                      <p className="text-[11px] opacity-85">
                        {subscriptionNotice.phase === "grace"
                          ? t("admin.subscription.graceDesc")
                          : t("admin.subscription.preExpiryDesc")}
                      </p>
                    </div>
                  </div>
                  <Link
                    href={withAdminClientHref("/admin/billing", activeClient) as Route}
                    className={`shrink-0 px-4 py-2 rounded-xl text-xs font-extrabold text-center transition-colors ${
                      subscriptionNotice.phase === "grace"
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
          {mobileLinks.map((item) => {
            const path = String(item.href).split("?")[0];
            const active = pathname === path;
            return (
              <Link
                key={item.name}
                href={item.href}
                className={`flex min-h-16 flex-1 items-center justify-center px-2 text-center text-xs font-black ${
                  active ? "text-amber-300" : "text-slate-400"
                }`}
              >
                {item.name}
              </Link>
            );
          })}
        </nav>
      )}
    </div>
  );
}
