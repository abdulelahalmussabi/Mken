"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
} from "lucide-react";
import { PlatformMark } from "@/components/PlatformMark";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { useLanguage } from "@/context/LanguageContext";

type PageState = "verifying" | "ready" | "invalid" | "success";

interface InviteMeta {
  slug: string;
  businessName: string;
  adminEmail: string;
  expiresAt?: string;
}

function safeAdminRedirect(candidate: unknown): string {
  if (typeof candidate === "string" && candidate.startsWith("/admin") && !candidate.startsWith("//")) {
    return candidate;
  }
  return "/admin/client";
}

export default function SetupPasswordPage() {
  const { t } = useLanguage();
  const [status, setStatus] = useState<PageState>("verifying");
  const [slug, setSlug] = useState("");
  const [token, setToken] = useState("");
  const [meta, setMeta] = useState<InviteMeta | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [redirectPath, setRedirectPath] = useState("/admin/client");
  const initialCredentialsRef = useRef<{ slug: string; token: string } | null>(null);
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    if (!initialCredentialsRef.current) {
      const params = new URLSearchParams(window.location.search);
      const qSlug = (params.get("slug") || "").trim();
      const qToken = (params.get("token") || "").trim();
      initialCredentialsRef.current = { slug: qSlug, token: qToken };

      // Remove the secret token from the address bar and browser history immediately.
      if (window.location.search) {
        window.history.replaceState(null, "", window.location.pathname);
      }
    }

    const { slug: qSlug, token: qToken } = initialCredentialsRef.current;

    if (!qSlug || !qToken) {
      setErrorMsg(tRef.current("public.setupPassword.incompleteLink"));
      setStatus("invalid");
      return;
    }

    setSlug(qSlug);
    setToken(qToken);

    let cancelled = false;
    // Send token in a custom request header so it stays out of API URL access logs.
    void fetch(`/api/auth/setup-password?slug=${encodeURIComponent(qSlug)}`, {
      method: "GET",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      headers: {
        "X-Setup-Token": qToken,
      },
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok || !data.valid) {
          setErrorMsg(data.message || tRef.current("public.setupPassword.invalidFallback"));
          setStatus("invalid");
          return;
        }
        setMeta({
          slug: data.slug || qSlug,
          businessName: data.businessName || qSlug,
          adminEmail: data.adminEmail || "",
          expiresAt: data.expiresAt,
        });
        setStatus("ready");
      })
      .catch(() => {
        if (!cancelled) {
          setErrorMsg(tRef.current("public.setupPassword.networkError"));
          setStatus("invalid");
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const trimmed = password.trim();
  const hasValidLen = trimmed.length >= 8 && trimmed.length <= 128;
  const hasLetterAndDigit = /[A-Za-z\u0600-\u06FF]/.test(trimmed) && /\d/.test(trimmed);
  const passwordsMatch = password.length > 0 && confirmPassword.length > 0 && password === confirmPassword;
  const canSubmit = hasValidLen && hasLetterAndDigit && passwordsMatch && !submitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!canSubmit) return;

    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/setup-password", {
        method: "POST",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug,
          token,
          password,
          confirmPassword,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setErrorMsg(data.message || t("public.setupPassword.submitError"));
        return;
      }

      const nextPath = safeAdminRedirect(data.redirect);
      setRedirectPath(nextPath);
      setToken("");
      setPassword("");
      setConfirmPassword("");
      setStatus("success");

      if (data.loggedIn) {
        window.setTimeout(() => {
          window.location.assign(nextPath);
        }, 1000);
      }
    } catch {
      setErrorMsg(t("public.setupPassword.networkError"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-950 relative overflow-hidden px-4 py-12">
      <div className="absolute top-1/4 left-1/2 -translate-x-1/2 w-96 h-96 rounded-full bg-amber-500/5 blur-3xl pointer-events-none" />
      <div className="absolute bottom-1/4 right-1/4 w-64 h-64 rounded-full bg-orange-500/5 blur-3xl pointer-events-none" />

      <div className="absolute top-5 end-5 z-20">
        <LanguageSwitcher variant="pill" />
      </div>

      <main className="w-full max-w-md relative z-10">
        <div className="bg-slate-900/95 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6">
          <div className="text-center space-y-3">
            <div className="inline-flex items-center justify-center mx-auto">
              <PlatformMark
                className="w-14 h-14"
                fallback={
                  <div className="w-14 h-14 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-400 flex items-center justify-center shadow-lg">
                    <KeyRound className="w-7 h-7" />
                  </div>
                }
              />
            </div>
            <div className="space-y-1">
              <h1 className="text-2xl font-extrabold text-white">
                {t("public.setupPassword.title")}
              </h1>
              <p className="text-slate-400 text-xs leading-relaxed">
                {t("public.setupPassword.subtitle")}
              </p>
            </div>
          </div>

          {status === "verifying" && (
            <div className="py-8 flex flex-col items-center justify-center gap-3 text-slate-300 text-xs">
              <Loader2 className="w-7 h-7 animate-spin text-amber-400" />
              <p>{t("public.setupPassword.verifying")}</p>
            </div>
          )}

          {status === "invalid" && (
            <div className="p-4 bg-rose-950/60 border border-rose-800/80 rounded-2xl text-rose-200 text-xs space-y-4">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                <p className="leading-relaxed font-medium">
                  {errorMsg || t("public.setupPassword.invalidFallback")}
                </p>
              </div>
              <Link
                href="/admin/login"
                className="block text-center w-full py-2.5 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-xl transition-all"
              >
                {t("public.setupPassword.goToLogin")}
              </Link>
            </div>
          )}

          {status === "success" && (
            <div className="p-5 bg-emerald-950/60 border border-emerald-800/80 rounded-2xl text-emerald-200 text-xs space-y-4">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-extrabold text-sm text-white">
                    {t("public.setupPassword.successTitle")}
                  </p>
                  <p className="leading-relaxed">
                    {t("public.setupPassword.successDesc", {
                      name: meta?.businessName || slug,
                    })}
                  </p>
                </div>
              </div>
              <Link
                href={redirectPath as Route}
                className="flex items-center justify-center gap-2 w-full py-3 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold rounded-xl transition-all"
              >
                <span>{t("public.setupPassword.enterDashboard")}</span>
                <ArrowLeft className="w-4 h-4" />
              </Link>
            </div>
          )}

          {status === "ready" && meta && (
            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Tenant Info Card */}
              <div className="p-3.5 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-1.5 text-xs">
                <div className="flex items-center gap-2 text-white font-bold">
                  <Building2 className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>{meta.businessName}</span>
                </div>
                {meta.adminEmail && (
                  <div className="flex items-center gap-2 text-slate-400 flex-wrap">
                    <Mail className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <span>{t("public.setupPassword.loginEmailHint")}</span>
                    <code className="font-mono text-[11px] text-slate-200" dir="ltr">
                      {meta.adminEmail}
                    </code>
                  </div>
                )}
              </div>

              {errorMsg && (
                <div className="p-3.5 bg-rose-950/60 border border-rose-800/80 rounded-xl text-rose-300 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div>
                <label
                  htmlFor="setup-password-input"
                  className="block text-xs font-bold text-slate-300 mb-1 flex items-center gap-1.5"
                >
                  <Lock className="w-3.5 h-3.5 text-amber-400" />
                  <span>{t("public.setupPassword.newPasswordLabel")}</span>
                </label>
                <div className="relative">
                  <input
                    id="setup-password-input"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    required
                    minLength={8}
                    maxLength={128}
                    dir="ltr"
                    placeholder={t("public.setupPassword.newPasswordPlaceholder")}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={submitting}
                    className="w-full px-4 py-3 ps-11 bg-slate-950 border border-slate-800 rounded-xl text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-500 text-sm font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                    aria-label={
                      showPassword
                        ? t("public.setupPassword.hidePassword")
                        : t("public.setupPassword.showPassword")
                    }
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="setup-password-confirm"
                  className="block text-xs font-bold text-slate-300 mb-1 flex items-center gap-1.5"
                >
                  <Lock className="w-3.5 h-3.5 text-amber-400" />
                  <span>{t("public.setupPassword.confirmPasswordLabel")}</span>
                </label>
                <div className="relative">
                  <input
                    id="setup-password-confirm"
                    type={showConfirm ? "text" : "password"}
                    autoComplete="new-password"
                    required
                    minLength={8}
                    maxLength={128}
                    dir="ltr"
                    placeholder={t("public.setupPassword.confirmPasswordPlaceholder")}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    disabled={submitting}
                    className="w-full px-4 py-3 ps-11 bg-slate-950 border border-slate-800 rounded-xl text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-500 text-sm font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirm((prev) => !prev)}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                    aria-label={
                      showConfirm
                        ? t("public.setupPassword.hidePassword")
                        : t("public.setupPassword.showPassword")
                    }
                  >
                    {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {/* Live Policy Checklist */}
              <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800/80 space-y-1.5 text-[11px]">
                <p className={hasValidLen ? "text-emerald-400 font-bold" : "text-slate-400"}>
                  <span>{hasValidLen ? "✓" : "•"}</span>{" "}
                  <span>{t("public.setupPassword.ruleMinLen")}</span>
                </p>
                <p className={hasLetterAndDigit ? "text-emerald-400 font-bold" : "text-slate-400"}>
                  <span>{hasLetterAndDigit ? "✓" : "•"}</span>{" "}
                  <span>{t("public.setupPassword.ruleLetterDigit")}</span>
                </p>
                <p className={passwordsMatch ? "text-emerald-400 font-bold" : "text-slate-400"}>
                  <span>{passwordsMatch ? "✓" : "•"}</span>{" "}
                  <span>{t("public.setupPassword.ruleMatch")}</span>
                </p>
              </div>

              <button
                type="submit"
                disabled={!canSubmit}
                className="w-full py-3.5 bg-gradient-to-l from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-extrabold text-sm rounded-xl shadow-lg disabled:opacity-40 cursor-pointer transition-all flex items-center justify-center gap-2"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{t("public.setupPassword.submitting")}</span>
                  </>
                ) : (
                  <>
                    <KeyRound className="w-4 h-4" />
                    <span>{t("public.setupPassword.submitBtn")}</span>
                  </>
                )}
              </button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
