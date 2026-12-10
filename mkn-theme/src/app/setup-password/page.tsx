"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Building2,
  Mail,
  ArrowLeft,
} from "lucide-react";

type PageState = "verifying" | "ready" | "invalid" | "success";

interface InviteMeta {
  slug: string;
  businessName: string;
  adminEmail: string;
  expiresAt?: string;
}

export default function SetupPasswordPage() {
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

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const qSlug = (params.get("slug") || "").trim();
    const qToken = (params.get("token") || "").trim();

    if (window.location.search) {
      window.history.replaceState(null, "", window.location.pathname);
    }

    if (!qSlug || !qToken) {
      setErrorMsg("رابط تعيين كلمة المرور غير مكتمل. يرجى فتح الرابط الكامل المُرسل لك.");
      setStatus("invalid");
      return;
    }

    setSlug(qSlug);
    setToken(qToken);

    let cancelled = false;
    void fetch(
      `/api/auth/setup-password?slug=${encodeURIComponent(qSlug)}&token=${encodeURIComponent(qToken)}`,
      { cache: "no-store" }
    )
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok || !data.valid) {
          setErrorMsg(data.message || "رابط تعيين كلمة المرور غير صالح أو منتهي الصلاحية.");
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
          setErrorMsg("تعذّر الاتصال بالخادم للتحقق من الرابط. حاول مرة أخرى.");
          setStatus("invalid");
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const hasMinLen = password.trim().length >= 8;
  const hasLetterAndDigit = /[A-Za-z\u0600-\u06FF]/.test(password) && /\d/.test(password);
  const passwordsMatch = password.length > 0 && password === confirmPassword;
  const canSubmit = hasMinLen && hasLetterAndDigit && passwordsMatch && !submitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!canSubmit) return;

    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/setup-password", {
        method: "POST",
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
        setErrorMsg(data.message || "تعذّر حفظ كلمة المرور. يرجى المحاولة مرة أخرى.");
        return;
      }
      setRedirectPath(typeof data.redirect === "string" ? data.redirect : "/admin/client");
      setStatus("success");
    } catch {
      setErrorMsg("تعذّر الاتصال بالخادم. تحقق من الشبكة ثم حاول مرة أخرى.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground font-sans" dir="rtl">
      <Navbar />

      <main className="flex-1 flex items-center justify-center py-12 px-4 sm:px-6">
        <div className="w-full max-w-md bg-slate-900/95 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6">
          <div className="text-center space-y-2">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-400 flex items-center justify-center mx-auto shadow-lg">
              <KeyRound className="w-6 h-6" />
            </div>
            <h1 className="text-2xl font-extrabold text-white">تعيين كلمة المرور وتفعيل الحساب</h1>
            <p className="text-slate-400 text-xs">
              اختر كلمة مرور خاصة بك للدخول إلى لوحة تحكم منشأتك في منصة مكّن.
            </p>
          </div>

          {status === "verifying" && (
            <div className="py-8 flex flex-col items-center justify-center gap-3 text-slate-300 text-xs">
              <Loader2 className="w-7 h-7 animate-spin text-amber-400" />
              <p>جاري التحقق من رابط التفعيل...</p>
            </div>
          )}

          {status === "invalid" && (
            <div className="p-4 bg-rose-950/60 border border-rose-800/80 rounded-2xl text-rose-200 text-xs space-y-4">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                <p className="leading-relaxed font-medium">
                  {errorMsg || "رابط تعيين كلمة المرور غير صالح أو منتهي الصلاحية."}
                </p>
              </div>
              <Link
                href="/admin/login"
                className="block text-center w-full py-2.5 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-xl transition-all"
              >
                الانتقال إلى تسجيل الدخول
              </Link>
            </div>
          )}

          {status === "success" && (
            <div className="p-5 bg-emerald-950/60 border border-emerald-800/80 rounded-2xl text-emerald-200 text-xs space-y-4">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-extrabold text-sm text-white">تم تفعيل حسابك بنجاح!</p>
                  <p className="leading-relaxed">
                    تم حفظ كلمة المرور الجديدة لحساب <strong className="text-white">{meta?.businessName}</strong> وتسجيل دخولك تلقائياً.
                  </p>
                </div>
              </div>
              <Link
                href={redirectPath as "/admin/client"}
                className="flex items-center justify-center gap-2 w-full py-3 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold rounded-xl transition-all"
              >
                <span>الدخول إلى لوحة التحكم</span>
                <ArrowLeft className="w-4 h-4" />
              </Link>
            </div>
          )}

          {status === "ready" && meta && (
            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Client Summary Card */}
              <div className="p-3.5 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-1.5 text-xs">
                <div className="flex items-center gap-2 text-white font-bold">
                  <Building2 className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>{meta.businessName}</span>
                </div>
                {meta.adminEmail && (
                  <div className="flex items-center gap-2 text-slate-400">
                    <Mail className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <code className="font-mono text-[11px]">{meta.adminEmail}</code>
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
                <label htmlFor="password" className="block text-xs font-bold text-slate-300 mb-1 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-amber-400" />
                  كلمة المرور الجديدة
                </label>
                <div className="relative">
                  <input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    dir="ltr"
                    placeholder="مثال: Coffee@2026"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={submitting}
                    className="w-full px-4 py-3 pl-11 bg-slate-950 border border-slate-800 rounded-xl text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-500 text-sm text-right"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((p) => !p)}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                    aria-label={showPassword ? "إخفاء" : "إظهار"}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="confirmPassword" className="block text-xs font-bold text-slate-300 mb-1 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-amber-400" />
                  تأكيد كلمة المرور
                </label>
                <div className="relative">
                  <input
                    id="confirmPassword"
                    type={showConfirm ? "text" : "password"}
                    autoComplete="new-password"
                    dir="ltr"
                    placeholder="أعد إدخال كلمة المرور"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    disabled={submitting}
                    className="w-full px-4 py-3 pl-11 bg-slate-950 border border-slate-800 rounded-xl text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-500 text-sm text-right"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirm((p) => !p)}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                    aria-label={showConfirm ? "إخفاء" : "إظهار"}
                  >
                    {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {/* Live checklist */}
              <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800/80 space-y-1.5 text-[11px]">
                <p className={hasMinLen ? "text-emerald-400 font-bold" : "text-slate-400"}>
                  {hasMinLen ? "✓" : "•"} 8 خانات على الأقل
                </p>
                <p className={hasLetterAndDigit ? "text-emerald-400 font-bold" : "text-slate-400"}>
                  {hasLetterAndDigit ? "✓" : "•"} تحتوي على حروف وأرقام
                </p>
                <p className={passwordsMatch ? "text-emerald-400 font-bold" : "text-slate-400"}>
                  {passwordsMatch ? "✓" : "•"} تطابق تأكيد كلمة المرور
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
                    جاري حفظ كلمة المرور...
                  </>
                ) : (
                  <>
                    <KeyRound className="w-4 h-4" />
                    حفظ كلمة المرور والدخول
                  </>
                )}
              </button>
            </form>
          )}
        </div>
      </main>

      <Footer />
    </div>
  );
}
