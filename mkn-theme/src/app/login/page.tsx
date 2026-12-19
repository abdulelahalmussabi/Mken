"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { useApp } from "@/context/AppContext";
import { signInMerchant, EMAIL_UNCONFIRMED_MESSAGE } from "@/lib/auth/email-auth";
import { supabase } from "@/lib/supabase/client";
import { useOccasion } from "@/context/OccasionContext";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { LogIn, Mail, Lock, AlertCircle, Loader2, Sparkles, Eye, EyeOff } from "lucide-react";
import SocialAuthButtons from "@/components/auth/SocialAuthButtons";
import { useLanguage } from "@/context/LanguageContext";

const loginSchema = z.object({
  email: z.string().email({ message: "يرجى إدخال بريد إلكتروني صحيح" }),
  password: z.string().min(6, { message: "كلمة المرور يجب أن تتكون من 6 خانات على الأقل" }),
});

type LoginFormValues = z.infer<typeof loginSchema>;

export default function LoginPage() {
  const { t: _t } = useLanguage();
  const [authError, setAuthError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendMessage, setResendMessage] = useState<string | null>(null);
  const [lastEmail, setLastEmail] = useState("");
  const { showToast } = useApp();
  const { activeOccasion, occasionDetails } = useOccasion();
  const router = useRouter();

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
  });

  const onSubmit = async (data: LoginFormValues) => {
    setAuthError(null);
    setResendMessage(null);
    setLastEmail(data.email.trim().toLowerCase());
    try {
      const result = await signInMerchant(data.email, data.password);
      if (!result.ok) {
        setAuthError(result.message);
        return;
      }
      showToast(_t("ui.s1035"), "success");
      router.push("/dashboard");
    } catch {
      setAuthError("تعذّر الاتصال بالخادم. تحقق من الشبكة ثم أعد المحاولة.");
    }
  };

  const handleResendConfirmation = async () => {
    if (!lastEmail) return;
    setResending(true);
    setResendMessage(null);
    try {
      const { error } = await supabase.auth.resend({
        type: "signup",
        email: lastEmail,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent("/dashboard")}`,
        },
      });
      if (error) {
        setResendMessage("تعذّر إعادة الإرسال حالياً. حاول بعد دقيقة.");
      } else {
        setResendMessage("تمت إعادة إرسال رابط التأكيد إلى بريدك الإلكتروني.");
      }
    } catch {
      setResendMessage("تعذّر الاتصال بالخادم.");
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground font-sans">
      <Navbar />

      <main className="flex-1 flex items-center justify-center py-12 px-4 sm:px-6">
        <div className={`w-full max-w-md ${activeOccasion !== "none" ? occasionDetails.badgeBg : "bg-surface/90 border-line"} border rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6`}>
          {/* Header */}
          <div className="text-center space-y-2">
            <div
              className="w-12 h-12 rounded-2xl flex items-center justify-center font-extrabold text-2xl text-slate-950 mx-auto shadow-lg"
              style={{ backgroundColor: occasionDetails.accentColor }}
            >
              {_t("ui.s1792")}
            </div>
            {activeOccasion !== "none" && (
              <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-slate-950/80 rounded-full text-xs font-bold text-amber-300 border border-white/20">
                <Sparkles className="w-3.5 h-3.5" />
                <span>{_t("ui.s0157")} {occasionDetails.shortName}</span>
              </div>
            )}
            <h1 className="text-2xl font-extrabold text-foreground">{_t("ui.s0921")}</h1>
            <p className="text-muted text-xs">
              {_t("ui.s0381")}
            </p>
          </div>

          <SocialAuthButtons onError={setAuthError} />

          <div className="flex items-center gap-3 text-[11px] text-muted">
            <span className="flex-1 h-px bg-line" />
            {_t("ui.s0161")}
            <span className="flex-1 h-px bg-line" />
          </div>

          {authError && (
            <div className="p-3.5 bg-rose-950/60 border border-rose-800/80 rounded-xl text-rose-300 text-xs space-y-2">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{authError}</span>
              </div>
              {authError === EMAIL_UNCONFIRMED_MESSAGE && lastEmail && (
                <button
                  type="button"
                  onClick={handleResendConfirmation}
                  disabled={resending}
                  className="text-amber-300 font-bold underline hover:text-amber-200 disabled:opacity-50 cursor-pointer"
                >
                  {resending ? _t("ui.s1189") : _t("ui.s0267")}
                </button>
              )}
              {resendMessage && <p className="text-emerald-300 font-medium">{resendMessage}</p>}
            </div>
          )}

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div>
              <label htmlFor="email" className="block text-xs font-bold text-muted mb-1 flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5 text-amber-400" />
                {_t("ui.s0507")}
              </label>
              <input
                id="email"
                type="email"
                placeholder="example@domain.com"
                {...register("email")}
                disabled={isSubmitting}
                className="w-full px-4 py-3 bg-background border border-line rounded-xl text-foreground placeholder-muted focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent transition-all text-sm dir-ltr text-start"
              />
              {errors.email && (
                <p className="flex items-center gap-1 text-xs text-rose-400 mt-1 font-medium">
                  <AlertCircle className="w-3.5 h-3.5" />
                  {errors.email.message}
                </p>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="password" className="block text-xs font-bold text-muted flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-amber-400" />
                  {_t("ui.s1689")}
                </label>
                <Link
                  href="/forgot-password"
                  className="text-xs text-amber-800 dark:text-amber-200 hover:underline font-medium"
                >
                  {_t("ui.s1985")}
                </Link>
              </div>
              <div className="relative">
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  placeholder="••••••••"
                  {...register("password")}
                  disabled={isSubmitting}
                  className="w-full px-4 py-3 pe-11 bg-background border border-line rounded-xl text-foreground placeholder-muted focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent transition-all text-sm dir-ltr text-start"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? _t("ui.s0199") : _t("ui.s0266")}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-muted hover:text-foreground cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {errors.password && (
                <p className="flex items-center gap-1 text-xs text-rose-400 mt-1 font-medium">
                  <AlertCircle className="w-3.5 h-3.5" />
                  {errors.password.message}
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full flex items-center justify-center gap-2 py-3.5 font-bold text-slate-950 text-sm rounded-xl shadow-lg disabled:opacity-50 cursor-pointer transition-all mt-2 active:scale-95"
              style={{ backgroundColor: occasionDetails.accentColor }}
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {_t("ui.s1181")}
                </>
              ) : (
                <>
                  <LogIn className="w-4 h-4" />
                  {_t("ui.s0919")}
                </>
              )}
            </button>
          </form>

          <div className="pt-4 border-t border-line text-center text-xs text-muted">
            {_t("ui.s1790")}{" "}
            <Link href="/register" className="text-amber-800 dark:text-amber-200 font-bold hover:underline">
              {_t("ui.s0300")}
            </Link>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
