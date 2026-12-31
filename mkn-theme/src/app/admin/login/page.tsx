"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { Route } from "next";
import { useAdmin } from "@/context/AdminContext";
import { Shield, Eye, EyeOff, LogIn, ArrowRight } from "lucide-react";
import { PlatformMark } from "@/components/PlatformMark";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { useLanguage } from "@/context/LanguageContext";
import { adminReturnPath } from "@/lib/mken/admin-landing";

export default function AdminLoginPage() {
  const { t: _t } = useLanguage();
  const { loginAdmin, isAdmin, session, saas } = useAdmin();
  const { t } = useLanguage();
  const router = useRouter();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  React.useEffect(() => {
    if (isAdmin) {
      router.push(
        adminReturnPath(session?.role, saas, window.location.search, session?.access) as Route
      );
    }
  }, [isAdmin, session, saas, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      const result = await loginAdmin(email.trim(), password);
      if (!result.success) {
        setError(result.message);
        setLoading(false);
        return;
      }

      const next = adminReturnPath(
        result.role,
        result.features ?? (result.hasInvoices === true),
        window.location.search,
        result.access
      );
      window.location.assign(next);
    } catch {
      setError(_t("ui.s0948"));
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-950 relative overflow-hidden px-4">
      {/* Background glow */}
      <div className="absolute top-1/4 left-1/2 -translate-x-1/2 w-96 h-96 rounded-full bg-amber-500/5 blur-3xl pointer-events-none" />
      <div className="absolute bottom-1/4 right-1/4 w-64 h-64 rounded-full bg-orange-500/5 blur-3xl pointer-events-none" />

      <div className="absolute top-5 end-5 z-20">
        <LanguageSwitcher variant="pill" />
      </div>

      <main className="w-full max-w-md space-y-8 relative z-10">
        {/* Header */}
        <div className="text-center space-y-4">
          <div className="inline-flex items-center justify-center mx-auto">
            <PlatformMark
              className="w-16 h-16"
              fallback={
                <div className="inline-flex items-center justify-center w-16 h-16 rounded-3xl bg-gradient-to-br from-amber-500 to-orange-600 shadow-2xl shadow-amber-500/30">
                  <Shield className="w-8 h-8 text-slate-950" />
                </div>
              }
            />
          </div>
          <div>
            <h1 className="text-3xl font-black text-white">{t("admin.login.title")}</h1>
            <p className="text-slate-400 text-sm mt-1">
              {t("admin.login.subtitle")}
            </p>
          </div>
        </div>

        {/* Login Card */}
        <div className="p-8 rounded-3xl bg-slate-900/90 border border-slate-800 shadow-2xl space-y-6">
          <form onSubmit={handleSubmit} className="space-y-5">
            {/* Email */}
            <div className="space-y-1.5">
              <label htmlFor="admin-email" className="block text-xs font-bold text-slate-300">
                {t("field.email")}
              </label>
              <input
                id="admin-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={t("admin.login.emailPlaceholder")}
                autoComplete="username"
                dir="ltr"
                className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 placeholder-slate-600 focus:outline-none focus:border-amber-500 transition-colors font-mono"
              />
            </div>

            {/* Password */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="admin-password" className="block text-xs font-bold text-slate-300">
                  {_t("ui.s1689")}
                </label>
                <Link
                  href={{ pathname: "/forgot-password", query: { from: "admin" } }}
                  className="text-xs text-amber-400 hover:underline font-medium"
                >
                  {_t("ui.s1985")}
                </Link>
              </div>
              <div className="relative">
                <input
                  id="admin-password"
                  type={showPass ? "text" : "password"}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  autoComplete="current-password"
                  dir="ltr"
                  className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-100 placeholder-slate-600 focus:outline-none focus:border-amber-500 transition-colors font-mono ps-11"
                />
                <button
                  type="button"
                  onClick={() => setShowPass(!showPass)}
                  aria-label={showPass ? _t("ui.s0199") : _t("ui.s0266")}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 transition-colors"
                >
                  {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Error */}
            {error && (
              <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-800/50 text-rose-400 text-xs font-medium text-center">
                {error}
              </div>
            )}

            {/* Submit */}
            <button
              id="admin-login-btn"
              type="submit"
              disabled={loading}
              className="w-full py-3.5 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-slate-950 font-extrabold text-sm rounded-xl shadow-xl transition-all hover:scale-105 active:scale-95 flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed disabled:hover:scale-100"
            >
              {loading ? (
                <span className="animate-pulse">{_t("ui.s1154")}</span>
              ) : (
                <>
                  <LogIn className="w-4 h-4" />
                  <span>{_t("ui.s1349")}</span>
                </>
              )}
            </button>
          </form>
        </div>

        {/* Back to Site */}
        <div className="text-center space-y-2">
          <Link
            href="/staff/login"
            className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:text-sky-300 transition-colors"
          >
            {_t("ui.s0854")}
          </Link>
          <br />
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-300 transition-colors"
          >
            <ArrowRight className="w-3.5 h-3.5" />
            {_t("ui.s0688")}
          </Link>
        </div>
      </main>
    </div>
  );
}
