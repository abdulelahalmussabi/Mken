"use client";

import { useState, useEffect } from "react";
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
  Sparkles,
  UsersRound,
} from "lucide-react";

export default function Navbar() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [userDropdownOpen, setUserDropdownOpen] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);
  const { user, logout, ownedTenants } = useApp();
  const { isAdmin } = useAdmin();
  const { activeOccasion, occasionDetails } = useOccasion();
  const { t } = useLanguage();
  const pathname = usePathname();

  useEffect(() => {
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 20);
    };
    handleScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  const navLinks: { name: string; href: Route }[] = [
    { name: t("nav.home"), href: "/" },
    { name: t("nav.services"), href: "/#services" as Route },
    { name: t("nav.whyMken"), href: "/#features" as Route },
    { name: t("nav.contact"), href: "/#contact" as Route },
  ];

  return (
    <header
      className={`sticky top-0 z-50 transition-all duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] ${
        isScrolled
          ? "bg-[#09090B]/85 backdrop-blur-xl border-b border-emerald-500/15 shadow-2xl shadow-black/50"
          : "bg-transparent border-b border-transparent shadow-none"
      }`}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-20 flex items-center justify-between gap-2">
        {/* Logo */}
        <Link href="/" className="flex items-center gap-3 group">
          <PlatformMark
            className="w-10 h-10"
            fallback={
              <div
                className="w-10 h-10 rounded-xl flex items-center justify-center font-extrabold text-xl text-white shadow-lg transition-transform group-hover:scale-105"
                style={{ backgroundColor: activeOccasion === "none" ? "var(--primary-accent)" : occasionDetails.accentColor }}
              >
                م
              </div>
            }
          />
          <div className="flex flex-col">
            <span className="font-extrabold text-2xl tracking-tight text-foreground flex items-center gap-1.5">
              {t("brand.name")}
              <span
                className="inline-block w-2 h-2 rounded-full animate-pulse"
                style={{ backgroundColor: activeOccasion === "none" ? "var(--primary-accent)" : occasionDetails.accentColor }}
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
            <Sparkles className="w-3.5 h-3.5 text-amber-400" />
            <span className="max-w-[14rem] truncate">{occasionDetails.slogan}</span>
          </div>
        )}

        {/* Desktop Navigation Links */}
        <nav className="hidden md:flex items-center gap-1 bg-surface/80 p-1.5 rounded-full border border-line">
          {navLinks.map((link) => {
            const isActive = pathname === link.href;
            return (
              <Link
                key={link.name}
                href={link.href}
                className={`px-4 py-2 text-sm font-medium rounded-full transition-all ${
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
              <div className="relative">
                <button
                  onClick={() => setUserDropdownOpen(!userDropdownOpen)}
                  className="flex items-center gap-2 px-3.5 py-2 bg-surface border border-line hover:border-emerald-500/50 rounded-xl text-sm font-medium text-foreground transition-all cursor-pointer focus:outline-none"
                >
                  <div
                    className="w-7 h-7 rounded-lg text-white flex items-center justify-center font-bold text-xs"
                    style={{ backgroundColor: activeOccasion === "none" ? "var(--primary-accent)" : occasionDetails.accentColor }}
                  >
                    {user.full_name.charAt(0)}
                  </div>
                  <span className="max-w-[120px] truncate">{user.full_name}</span>
                  <ChevronDown className="w-4 h-4 text-muted" />
                </button>

                {userDropdownOpen && (
                  <div className="absolute end-0 mt-2 w-56 bg-surface border border-line rounded-2xl shadow-2xl p-2 space-y-1 z-50 animate-in fade-in slide-in-from-top-2">
                    <div className="px-3 py-2 border-b border-line mb-1">
                      <p className="text-xs text-muted">{t("nav.dashboard")}</p>
                      <p className="text-sm font-bold text-foreground truncate">{user.full_name}</p>
                    </div>
                    <Link
                      href="/dashboard"
                      onClick={() => setUserDropdownOpen(false)}
                      className="flex items-center gap-2.5 px-3 py-2 text-sm text-muted hover:text-foreground hover:bg-surface-2 rounded-xl transition-all"
                    >
                      <LayoutDashboard className="w-4 h-4" />
                      {t("dashboard.title")}
                    </Link>
                    {ownedTenants.map((tenant) => (
                      <a
                        key={tenant.slug}
                        href={`/queue.html?tenant=${encodeURIComponent(tenant.slug)}`}
                        onClick={() => setUserDropdownOpen(false)}
                        className="flex items-center gap-2.5 px-3 py-2 text-sm text-muted hover:text-emerald-400 hover:bg-surface-2 rounded-xl transition-all"
                      >
                        <UsersRound className="w-4 h-4 text-emerald-400" />
                        {t("storefront.nav.queue")} — {tenant.name}
                      </a>
                    ))}
                    <button
                      onClick={() => {
                        setUserDropdownOpen(false);
                        logout();
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-rose-400 hover:bg-rose-950/30 rounded-xl transition-all text-start cursor-pointer"
                    >
                      <LogOut className="w-4 h-4" />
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
                  <ArrowLeft className="w-4 h-4 ltr:rotate-180" />
                </Link>
              </div>
            )}
          </div>

          {/* Mobile Hamburger Button */}
          <div className="md:hidden flex items-center gap-2">
            {user && (
              <Link
                href="/dashboard"
                className="p-2 bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 rounded-xl text-xs font-bold flex items-center gap-1"
              >
                <LayoutDashboard className="w-4 h-4" />
              </Link>
            )}
            <button
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="p-2 rounded-xl bg-surface border border-line text-muted hover:text-foreground"
              aria-label={t("nav.menu")}
            >
              {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
            </button>
          </div>
        </div>
      </div>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="md:hidden border-b border-line bg-background/95 backdrop-blur-xl px-4 pt-2 pb-6 space-y-4 animate-in slide-in-from-top duration-200">
          <nav className="space-y-1">
            {navLinks.map((link) => (
              <Link
                key={link.name}
                href={link.href}
                onClick={() => setMobileMenuOpen(false)}
                className="block px-4 py-3 text-base font-medium rounded-xl text-slate-700 dark:text-muted hover:bg-surface hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors"
              >
                {link.name}
              </Link>
            ))}
          </nav>

          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-bold text-slate-700 dark:text-muted">{t("theme.toggle")}</span>
            <div className="flex items-center gap-2">
              <LanguageSwitcher variant="compact" />
              <ColorSchemeToggle />
            </div>
          </div>

          <div className="pt-4 border-t border-line space-y-2">
            {user ? (
              <>
                <div className="px-4 py-2 text-xs text-muted">
                  {t("dashboard.welcome", { name: user.full_name })}
                </div>
                <Link
                  href="/dashboard"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center justify-center gap-2 w-full py-3 bg-emerald-500 hover:bg-emerald-600 text-white font-bold rounded-xl shadow-lg"
                >
                  <LayoutDashboard className="w-4 h-4" />
                  {t("dashboard.title")}
                </Link>
                {ownedTenants.map((tenant) => (
                  <a
                    key={tenant.slug}
                    href={`/queue.html?tenant=${encodeURIComponent(tenant.slug)}`}
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center justify-center gap-2 w-full py-2.5 bg-surface border border-line text-foreground hover:text-emerald-400 font-bold rounded-xl transition-colors"
                  >
                    <UsersRound className="w-4 h-4 text-emerald-400" />
                    {t("storefront.nav.queue")} — {tenant.name}
                  </a>
                ))}
                <button
                  onClick={() => {
                    setMobileMenuOpen(false);
                    logout();
                  }}
                  className="w-full py-2.5 text-center text-sm font-semibold text-rose-400 bg-rose-950/20 border border-rose-900/40 rounded-xl"
                >
                  {t("nav.logout")}
                </button>
              </>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <Link
                  href="/login"
                  onClick={() => setMobileMenuOpen(false)}
                  className="py-3 text-center text-sm font-bold text-slate-700 dark:text-muted bg-surface border border-line rounded-xl hover:text-foreground"
                >
                  {t("nav.login")}
                </Link>
                <Link
                  href={"/preview" as Route}
                  onClick={() => setMobileMenuOpen(false)}
                  className="py-3 text-center text-sm font-bold text-white bg-emerald-500 hover:bg-emerald-600 rounded-xl shadow-md"
                >
                  {t("nav.register")}
                </Link>
              </div>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
