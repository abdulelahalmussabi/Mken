"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import Link from "next/link";
import type { Route } from "next";
import { usePathname } from "next/navigation";
import { useApp } from "@/context/AppContext";
import { useAdmin } from "@/context/AdminContext";
import { useOccasion } from "@/context/OccasionContext";
import { OccasionThemeSelector } from "@/components/occasions/OccasionThemeSelector";
import { PlatformMark } from "@/components/PlatformMark";
import { ColorSchemeToggle } from "@/components/ColorSchemeToggle";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { useLanguage } from "@/context/LanguageContext";
import {
  Menu,
  X,
  LayoutDashboard,
  LogOut,
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  Sparkles,
  UsersRound,
  Home,
  MapPin,
  MessageSquare,
  type LucideIcon,
} from "lucide-react";

const MOBILE_NAV_PANEL_ID = "mobile-nav-panel";

export default function Navbar() {
  const pathname = usePathname();
  const [openMenuPathname, setOpenMenuPathname] = useState<string | null>(null);
  const [openUserDropdownPathname, setOpenUserDropdownPathname] = useState<string | null>(null);
  const [isScrolled, setIsScrolled] = useState(false);
  const mobileMenuOpen = openMenuPathname === pathname;
  const userDropdownOpen = openUserDropdownPathname === pathname;
  const { user, logout, ownedTenants } = useApp();
  const { isAdmin } = useAdmin();
  const { activeOccasion, occasionDetails } = useOccasion();
  const { t } = useLanguage();

  const headerRef = useRef<HTMLElement>(null);
  const mobileMenuButtonRef = useRef<HTMLButtonElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const userDropdownRef = useRef<HTMLDivElement>(null);

  const closeMobileMenu = useCallback((restoreFocus = false) => {
    setOpenMenuPathname(null);
    if (restoreFocus) {
      mobileMenuButtonRef.current?.focus();
    }
  }, []);

  useEffect(() => {
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 20);
    };
    handleScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  useEffect(() => {
    if (!mobileMenuOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeMobileMenu(true);
      }
    };

    const handlePointerDown = (event: PointerEvent | MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (headerRef.current?.contains(target)) return;
      if (backdropRef.current?.contains(target)) return;
      closeMobileMenu(true);
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [mobileMenuOpen, closeMobileMenu]);

  useEffect(() => {
    if (!userDropdownOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpenUserDropdownPathname(null);
      }
    };

    const handlePointerDown = (event: PointerEvent | MouseEvent) => {
      const target = event.target as Node | null;
      if (!target || userDropdownRef.current?.contains(target)) return;
      setOpenUserDropdownPathname(null);
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [userDropdownOpen]);

  const navLinks: {
    id: string;
    name: string;
    description: string;
    href: Route;
    icon: LucideIcon;
  }[] = [
    {
      id: "home",
      name: t("nav.home"),
      description: t("nav.homeDesc"),
      href: "/",
      icon: Home,
    },
    {
      id: "services",
      name: t("nav.services"),
      description: t("nav.servicesDesc"),
      href: "/#services" as Route,
      icon: MapPin,
    },
    {
      id: "features",
      name: t("nav.whyMken"),
      description: t("nav.whyMkenDesc"),
      href: "/#features" as Route,
      icon: Sparkles,
    },
    {
      id: "contact",
      name: t("nav.contact"),
      description: t("nav.contactDesc"),
      href: "/#contact" as Route,
      icon: MessageSquare,
    },
  ];

  return (
    <>
      <header
        ref={headerRef}
        className={`sticky top-0 z-50 transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ${
          isScrolled || mobileMenuOpen
            ? "bg-white/95 dark:bg-[#09090B]/92 backdrop-blur-xl border-b border-slate-200/80 dark:border-emerald-500/15 shadow-lg shadow-slate-900/5 dark:shadow-2xl dark:shadow-black/50"
            : "bg-white/85 dark:bg-[#09090B]/80 backdrop-blur-md border-b border-slate-200/60 dark:border-white/10 shadow-none"
        }`}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-20 flex items-center justify-between gap-2">
          {/* Logo */}
          <Link href="/" className="flex items-center gap-3 group">
            <PlatformMark
              className="w-10 h-10"
              fallback={
                <div
                  className="w-10 h-10 rounded-xl flex items-center justify-center font-extrabold text-xl text-white shadow-lg transition-transform group-hover:scale-105 motion-reduce:transition-none motion-reduce:transform-none"
                  style={{
                    backgroundColor:
                      activeOccasion === "none" ? "var(--primary-accent)" : occasionDetails.accentColor,
                  }}
                >
                  م
                </div>
              }
            />
            <div className="flex flex-col">
              <span className="font-extrabold text-2xl tracking-tight text-foreground flex items-center gap-1.5">
                {t("brand.name")}
                <span
                  className="inline-block w-2 h-2 rounded-full animate-pulse motion-reduce:animate-none"
                  style={{
                    backgroundColor:
                      activeOccasion === "none" ? "var(--primary-accent)" : occasionDetails.accentColor,
                  }}
                />
              </span>
              <span className="text-[10px] font-medium text-muted -mt-1 tracking-wide">
                {t("brand.tagline")}
              </span>
            </div>
          </Link>

          {/* Occasion Active Pill Badge (if occasion active) */}
          {activeOccasion !== "none" && (
            <div className="hidden lg:flex items-center gap-1.5 px-3 py-1 bg-surface border border-line rounded-full text-xs font-bold text-foreground">
              <Sparkles className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
              <span className="max-w-[14rem] truncate">{occasionDetails.slogan}</span>
            </div>
          )}

          {/* Desktop Navigation Links */}
          <nav
            aria-label={t("nav.menu")}
            className="hidden md:flex items-center gap-1 bg-surface/80 p-1.5 rounded-full border border-line"
          >
            {navLinks.map((link) => {
              const isActive = pathname === link.href;
              return (
                <Link
                  key={link.id}
                  href={link.href}
                  aria-current={isActive ? "page" : undefined}
                  className={`px-4 py-2 text-sm font-medium rounded-full transition-all motion-reduce:transition-none ${
                    isActive
                      ? "bg-surface-2 text-foreground shadow-md border border-line font-bold"
                      : "text-slate-600 dark:text-muted hover:text-foreground hover:bg-surface-2/60"
                  }`}
                >
                  {link.name}
                </Link>
              );
            })}
          </nav>

          {/* Theme Selector & Actions */}
          <div className="flex items-center gap-2 sm:gap-3">
            <LanguageSwitcher variant="compact" />
            <ColorSchemeToggle />
            {isAdmin && <OccasionThemeSelector />}

            {/* User Auth Buttons */}
            <div className="hidden md:flex items-center gap-3">
              {user ? (
                <div className="relative" ref={userDropdownRef}>
                  <button
                    type="button"
                    aria-expanded={userDropdownOpen}
                    onClick={() => setOpenUserDropdownPathname((prev) => (prev === pathname ? null : pathname))}
                    className="flex items-center gap-2 px-3.5 py-2 bg-surface border border-line hover:border-emerald-500/50 rounded-xl text-sm font-medium text-foreground transition-all cursor-pointer focus:outline-none"
                  >
                    <div
                      className="w-7 h-7 rounded-lg text-white flex items-center justify-center font-bold text-xs"
                      style={{
                        backgroundColor:
                          activeOccasion === "none" ? "var(--primary-accent)" : occasionDetails.accentColor,
                      }}
                    >
                      {user.full_name.charAt(0)}
                    </div>
                    <span className="max-w-[120px] truncate">{user.full_name}</span>
                    <ChevronDown className="w-4 h-4 text-muted" aria-hidden="true" />
                  </button>

                  {userDropdownOpen && (
                    <div className="absolute end-0 mt-2 w-56 bg-surface border border-line rounded-2xl shadow-2xl p-2 space-y-1 z-50 animate-in fade-in slide-in-from-top-2">
                      <div className="px-3 py-2 border-b border-line mb-1">
                        <p className="text-xs text-muted">{t("nav.dashboard")}</p>
                        <p className="text-sm font-bold text-foreground truncate">{user.full_name}</p>
                      </div>
                      <Link
                        href="/dashboard"
                        onClick={() => setOpenUserDropdownPathname(null)}
                        className="flex items-center gap-2.5 px-3 py-2 text-sm text-muted hover:text-foreground hover:bg-surface-2 rounded-xl transition-all"
                      >
                        <LayoutDashboard className="w-4 h-4" aria-hidden="true" />
                        {t("dashboard.title")}
                      </Link>
                      {ownedTenants.map((tenant) => (
                        <a
                          key={tenant.slug}
                          href={`/queue.html?tenant=${encodeURIComponent(tenant.slug)}`}
                          onClick={() => setOpenUserDropdownPathname(null)}
                          className="flex items-center gap-2.5 px-3 py-2 text-sm text-muted hover:text-emerald-400 hover:bg-surface-2 rounded-xl transition-all"
                        >
                          <UsersRound className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                          {t("storefront.nav.queue")} — {tenant.name}
                        </a>
                      ))}
                      <button
                        type="button"
                        onClick={() => {
                          setOpenUserDropdownPathname(null);
                          logout();
                        }}
                        className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-rose-400 hover:bg-rose-950/30 rounded-xl transition-all text-start cursor-pointer"
                      >
                        <LogOut className="w-4 h-4" aria-hidden="true" />
                        {t("nav.logout")}
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <Link
                    href="/login"
                    className="px-3 py-2 text-sm font-medium text-muted hover:text-foreground transition-colors"
                  >
                    {t("nav.login")}
                  </Link>
                  <Link
                    href={"/preview" as Route}
                    className="flex items-center gap-1.5 px-4 py-2 bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 text-white font-bold text-sm rounded-xl shadow-lg shadow-emerald-500/20 transition-all active:scale-95"
                  >
                    <span>{t("nav.register")}</span>
                    <ArrowLeft className="w-4 h-4 ltr:rotate-180" aria-hidden="true" />
                  </Link>
                </div>
              )}
            </div>

            {/* Mobile Hamburger Button */}
            <div className="md:hidden flex items-center gap-2">
              {user && (
                <Link
                  href="/dashboard"
                  aria-label={t("dashboard.title")}
                  className="p-2 bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 rounded-xl text-xs font-bold flex items-center gap-1"
                >
                  <LayoutDashboard className="w-4 h-4" aria-hidden="true" />
                </Link>
              )}
              <button
                ref={mobileMenuButtonRef}
                type="button"
                onClick={() => setOpenMenuPathname((prev) => (prev === pathname ? null : pathname))}
                aria-expanded={mobileMenuOpen}
                aria-controls={MOBILE_NAV_PANEL_ID}
                aria-label={t("nav.menu")}
                className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-slate-100/90 dark:bg-white/[0.06] border border-slate-300/90 dark:border-white/15 text-slate-800 dark:text-zinc-100 hover:bg-slate-200/80 dark:hover:bg-white/[0.12] active:scale-95 transition-all duration-150 motion-reduce:transition-none motion-reduce:transform-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-[#09090B]"
              >
                {mobileMenuOpen ? (
                  <X className="w-5 h-5" aria-hidden="true" />
                ) : (
                  <Menu className="w-5 h-5" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Mobile Dropdown Panel */}
        <div
          id={MOBILE_NAV_PANEL_ID}
          data-testid="mobile-nav-panel"
          data-state={mobileMenuOpen ? "open" : "closed"}
          aria-hidden={!mobileMenuOpen}
          className={`md:hidden absolute inset-x-0 top-full z-50 px-3 pt-2 pb-3 transition-[opacity,transform,visibility] duration-200 ease-out origin-top motion-reduce:transition-none motion-reduce:transform-none ${
            mobileMenuOpen
              ? "opacity-100 translate-y-0 scale-100 visible pointer-events-auto"
              : "opacity-0 -translate-y-2 scale-[0.98] invisible pointer-events-none"
          }`}
        >
          <div className="max-h-[calc(100dvh-6rem)] overflow-y-auto rounded-2xl border border-slate-200/95 dark:border-white/12 bg-white/98 dark:bg-[#141418]/98 backdrop-blur-2xl shadow-[0_24px_50px_-12px_rgba(15,23,42,0.18)] dark:shadow-[0_24px_60px_-15px_rgba(0,0,0,0.85)] p-3 space-y-3">
            <nav aria-label={t("nav.menu")} className="space-y-1">
              {navLinks.map((link) => {
                const Icon = link.icon;
                const isActive = pathname === link.href;
                return (
                  <Link
                    key={link.id}
                    href={link.href}
                    tabIndex={mobileMenuOpen ? 0 : -1}
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => closeMobileMenu(false)}
                    className={`group flex items-center gap-3.5 px-3.5 py-3 rounded-xl border transition-all duration-150 motion-reduce:transition-none motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-[#141418] active:scale-[0.99] ${
                      isActive
                        ? "bg-emerald-50/90 dark:bg-emerald-500/12 border-emerald-200/90 dark:border-emerald-500/25 text-emerald-950 dark:text-white"
                        : "bg-transparent border-transparent text-slate-800 dark:text-zinc-100 hover:bg-slate-100/90 dark:hover:bg-white/[0.07] hover:border-slate-200/80 dark:hover:border-white/10 active:bg-slate-200/80 dark:active:bg-white/[0.11]"
                    }`}
                  >
                    <span
                      className={`flex items-center justify-center w-10 h-10 shrink-0 rounded-xl border transition-colors duration-150 motion-reduce:transition-none ${
                        isActive
                          ? "bg-emerald-600 text-white border-emerald-600 shadow-sm shadow-emerald-600/20"
                          : "bg-slate-100 dark:bg-white/[0.06] border-slate-200/80 dark:border-white/10 text-emerald-700 dark:text-emerald-400 group-hover:bg-emerald-600 group-hover:text-white group-hover:border-emerald-600"
                      }`}
                    >
                      <Icon className="w-5 h-5" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1 text-start">
                      <span className="block text-sm font-bold leading-snug text-slate-900 dark:text-zinc-50 group-hover:text-emerald-700 dark:group-hover:text-emerald-300 transition-colors">
                        {link.name}
                      </span>
                      <span className="block text-xs leading-snug whitespace-normal text-slate-600 dark:text-zinc-400 mt-0.5">
                        {link.description}
                      </span>
                    </span>
                    <ChevronLeft
                      className="w-4 h-4 shrink-0 text-slate-400 dark:text-zinc-500 ltr:rotate-180 transition-transform duration-150 rtl:group-hover:-translate-x-1 ltr:group-hover:translate-x-1 group-hover:text-emerald-600 dark:group-hover:text-emerald-400 motion-reduce:transition-none motion-reduce:transform-none"
                      aria-hidden="true"
                    />
                  </Link>
                );
              })}
            </nav>

            <div className="pt-3 border-t border-slate-200/80 dark:border-white/10 space-y-2">
              {user ? (
                <>
                  <div className="px-3 py-1 text-xs font-medium text-slate-600 dark:text-zinc-400">
                    {t("dashboard.welcome", { name: user.full_name })}
                  </div>
                  <Link
                    href="/dashboard"
                    tabIndex={mobileMenuOpen ? 0 : -1}
                    onClick={() => closeMobileMenu(false)}
                    className="flex items-center justify-center gap-2 w-full py-3.5 px-4 bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-500 hover:to-emerald-400 text-white font-extrabold text-sm rounded-xl shadow-lg shadow-emerald-600/20 transition-all active:scale-[0.99] motion-reduce:transition-none motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-[#141418]"
                  >
                    <LayoutDashboard className="w-4 h-4" aria-hidden="true" />
                    <span>{t("dashboard.title")}</span>
                  </Link>
                  {ownedTenants.map((tenant) => (
                    <a
                      key={tenant.slug}
                      href={`/queue.html?tenant=${encodeURIComponent(tenant.slug)}`}
                      tabIndex={mobileMenuOpen ? 0 : -1}
                      onClick={() => closeMobileMenu(false)}
                      className="flex items-center justify-center gap-2 w-full py-2.5 px-4 bg-slate-100 dark:bg-white/[0.06] border border-slate-200 dark:border-white/10 text-slate-800 dark:text-zinc-100 hover:bg-slate-200/80 dark:hover:bg-white/[0.1] font-bold text-sm rounded-xl transition-colors"
                    >
                      <UsersRound className="w-4 h-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                      <span>
                        {t("storefront.nav.queue")} — {tenant.name}
                      </span>
                    </a>
                  ))}
                  <button
                    type="button"
                    tabIndex={mobileMenuOpen ? 0 : -1}
                    onClick={() => {
                      closeMobileMenu(false);
                      logout();
                    }}
                    className="w-full py-2.5 text-center text-sm font-semibold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/30 hover:bg-rose-100 dark:hover:bg-rose-950/50 border border-rose-200 dark:border-rose-900/40 rounded-xl transition-colors cursor-pointer"
                  >
                    {t("nav.logout")}
                  </button>
                </>
              ) : (
                <div className="space-y-2">
                  <Link
                    href={"/preview" as Route}
                    tabIndex={mobileMenuOpen ? 0 : -1}
                    onClick={() => closeMobileMenu(false)}
                    className="flex items-center justify-center gap-2 w-full py-3.5 px-5 text-sm font-extrabold text-white bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-500 hover:to-emerald-400 active:scale-[0.99] rounded-xl shadow-lg shadow-emerald-600/25 transition-all duration-150 motion-reduce:transition-none motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-[#141418]"
                  >
                    <span>{t("nav.register")}</span>
                    <ArrowLeft className="w-4 h-4 ltr:rotate-180" aria-hidden="true" />
                  </Link>
                  <Link
                    href="/login"
                    tabIndex={mobileMenuOpen ? 0 : -1}
                    onClick={() => closeMobileMenu(false)}
                    className="flex items-center justify-center w-full py-3 px-4 text-sm font-bold text-slate-800 dark:text-zinc-200 bg-slate-100/90 dark:bg-white/[0.06] hover:bg-slate-200/80 dark:hover:bg-white/[0.1] active:scale-[0.99] border border-slate-200/90 dark:border-white/10 rounded-xl transition-all duration-150 motion-reduce:transition-none motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-[#141418]"
                  >
                    {t("nav.login")}
                  </Link>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Dimmed Backdrop behind Mobile Menu */}
      <div
        ref={backdropRef}
        data-testid="mobile-nav-backdrop"
        aria-hidden="true"
        onClick={() => closeMobileMenu(true)}
        className={`md:hidden fixed inset-0 z-40 bg-slate-950/45 dark:bg-black/70 backdrop-blur-sm transition-[opacity,visibility] duration-200 ease-out motion-reduce:transition-none ${
          mobileMenuOpen ? "opacity-100 visible pointer-events-auto" : "opacity-0 invisible pointer-events-none"
        }`}
      />
    </>
  );
}
