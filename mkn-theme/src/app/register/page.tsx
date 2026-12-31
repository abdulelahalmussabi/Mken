"use client";

import React, { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { useApp } from "@/context/AppContext";
import { signUpMerchant } from "@/lib/auth/email-auth";
import { registerSchema, type RegisterFormValues } from "@/lib/auth/register-schema";
import { continueAfterMerchantSignup } from "@/lib/auth/signup-trial";
import { supabase } from "@/lib/supabase/client";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { UserPlus, User, Mail, Lock, Phone, AlertCircle, Loader2, Building2, Briefcase, Eye, EyeOff } from "lucide-react";
import SocialAuthButtons from "@/components/auth/SocialAuthButtons";
import ActivityCombobox from "@/components/auth/ActivityCombobox";
import { useLanguage } from "@/context/LanguageContext";
import {
  getPlanById,
  isPlanId,
  parseBillingCycle,
  resolvePlanSlug,
  type PlanId,
} from "@/lib/mken/plans";
import { formatCurrency } from "@/lib/i18n/format";

function RegisterPageInner() {
  const { locale, t: _t } = useLanguage();
  const searchParams = useSearchParams();
  const rawPlanParam = (searchParams.get("plan") || "").trim().toLowerCase();
  const hasExplicitPlan = Boolean(rawPlanParam);
  const selectedPlanId: PlanId | null = hasExplicitPlan
    ? isPlanId(rawPlanParam)
      ? rawPlanParam
      : resolvePlanSlug(rawPlanParam)
    : null;
  const selectedPlan = selectedPlanId ? getPlanById(selectedPlanId) : null;
  const selectedCycle = selectedPlan
    ? selectedPlan.annualOnly
      ? "annual"
      : parseBillingCycle(searchParams.get("cycle"), "annual")
    : "annual";
  const [authError, setAuthError] = useState<string | null>(null);
  const [confirmMessage, setConfirmMessage] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const { showToast } = useApp();
  const router = useRouter();

  const {
    register,
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: { activity_id: "" },
  });

  const onSubmit = async (data: RegisterFormValues) => {
    setAuthError(null);
    setConfirmMessage(null);
    try {
      const result = await signUpMerchant({
        email: data.email,
        password: data.password,
        fullName: data.full_name,
        phone: data.phone,
        businessName: data.business_name,
        activityId: data.activity_id,
        planId: selectedPlanId || undefined,
        origin: window.location.origin,
      });
      if (!result.ok) {
        setAuthError(result.message);
        return;
      }
      const next = await continueAfterMerchantSignup({
        result,
        activityId: data.activity_id,
        planId: selectedPlanId || undefined,
        getAccessToken: async () => {
          const { data: sessionData } = await supabase.auth.getSession();
          return sessionData.session?.access_token || "";
        },
      });
      if (next.kind === "error") {
        setAuthError(next.message);
        return;
      }
      if (next.kind === "confirm") {
        setConfirmMessage(next.message);
        showToast(next.message, "info");
        return;
      }
      showToast(_t("ui.s1017"), "success");
      if (next.kind === "redirect") {
        window.location.assign(next.url);
        return;
      }
      router.push("/dashboard");
    } catch {
      setAuthError("تعذّر الاتصال بالخادم. تحقق من الشبكة ثم أعد المحاولة.");
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground font-sans">
      <Navbar />

      <main className="flex-1 flex items-center justify-center py-12 px-4 sm:px-6">
        <div className="w-full max-w-md bg-surface/90 border border-line rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6">
          {/* Header */}
          <div className="text-center space-y-2">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-orange-600 to-amber-500 flex items-center justify-center font-extrabold text-2xl text-slate-950 mx-auto shadow-lg shadow-orange-500/20">
              {_t("ui.s1792")}
            </div>
            <h1 className="text-2xl font-extrabold text-foreground">{_t("ui.s0300")}</h1>
            <p className="text-muted text-xs">
              {_t("ui.s0818")}
            </p>
          </div>

          {/* Selected Plan Banner */}
          {selectedPlan && (
            <div
              data-testid="selected-plan-banner"
              className="p-4 rounded-2xl border border-emerald-500/30 bg-emerald-950/30 space-y-1.5 text-xs"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="font-extrabold text-emerald-300 flex items-center gap-1.5 flex-wrap">
                  <span>{_t("public.register.selectedPlanLabel")}</span>
                  <span>{locale === "en" ? selectedPlan.englishLabel : selectedPlan.nameAr}</span>
                  {selectedPlan.capabilities.pageOnly && (
                    <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-200 text-[10px] font-bold">
                      {_t("public.pricing.saverBadge")}
                    </span>
                  )}
                </div>
                <Link href="/pricing" className="text-[11px] font-bold text-amber-300 hover:underline">
                  {_t("public.register.changePlan")}
                </Link>
              </div>
              <p className="font-bold text-foreground tabular-nums">
                {selectedPlan.annualOnly
                  ? _t("public.pricing.saverPrice")
                  : `${formatCurrency(
                      selectedCycle === "annual"
                        ? selectedPlan.annualPriceSar
                        : selectedPlan.monthlyPriceSar ?? selectedPlan.annualPriceSar,
                      locale
                    )} / ${
                      selectedCycle === "annual"
                        ? _t("public.pricing.perYear")
                        : _t("public.pricing.perMonth")
                    }`}
              </p>
              {selectedPlan.capabilities.pageOnly && (
                <p className="text-[11px] text-muted leading-relaxed">
                  {_t("public.register.saverScopeNote")}
                </p>
              )}
            </div>
          )}

          <SocialAuthButtons onError={setAuthError} />

          <div className="flex items-center gap-3 text-[11px] text-muted">
            <span className="flex-1 h-px bg-line" />
            {_t("ui.s0161")}
            <span className="flex-1 h-px bg-line" />
          </div>

          {authError && (
            <div className="p-3.5 bg-rose-950/60 border border-rose-800/80 rounded-xl text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{authError}</span>
            </div>
          )}

          {confirmMessage && (
            <div className="p-3.5 bg-emerald-950/60 border border-emerald-800/80 rounded-xl text-emerald-200 text-xs leading-relaxed">
              {confirmMessage}
            </div>
          )}

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div>
              <label htmlFor="full_name" className="block text-xs font-bold text-muted mb-1 flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-orange-400" />
                {_t("ui.s0485")}
              </label>
              <input
                id="full_name"
                type="text"
                placeholder={_t("ui.s0110")}
                {...register("full_name")}
                disabled={isSubmitting}
                className="w-full px-4 py-3 bg-background border border-line rounded-xl text-foreground placeholder-muted focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent transition-all text-sm"
              />
              {errors.full_name && (
                <p className="flex items-center gap-1 text-xs text-rose-400 mt-1 font-medium">
                  <AlertCircle className="w-3.5 h-3.5" />
                  {errors.full_name.message}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="business_name" className="block text-xs font-bold text-muted mb-1 flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5 text-orange-400" />
                {_t("ui.s0417")}
              </label>
              <input
                id="business_name"
                type="text"
                placeholder={_t("ui.s1827")}
                {...register("business_name")}
                disabled={isSubmitting}
                className="w-full px-4 py-3 bg-background border border-line rounded-xl text-foreground placeholder-muted focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent transition-all text-sm"
              />
              {errors.business_name && (
                <p className="flex items-center gap-1 text-xs text-rose-400 mt-1 font-medium">
                  <AlertCircle className="w-3.5 h-3.5" />
                  {errors.business_name.message}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="activity_id" className="block text-xs font-bold text-muted mb-1 flex items-center gap-1.5">
                <Briefcase className="w-3.5 h-3.5 text-orange-400" />
                {_t("ui.s2029")}
              </label>
              <Controller
                name="activity_id"
                control={control}
                render={({ field }) => (
                  <ActivityCombobox
                    id="activity_id"
                    value={field.value || ""}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                    disabled={isSubmitting}
                    includeOther
                    placeholder={_t("ui.s0318")}
                  />
                )}
              />
              <p className="text-[11px] text-muted mt-1 leading-relaxed">
                {_t("ui.s2105")}
              </p>
              {errors.activity_id && (
                <p className="flex items-center gap-1 text-xs text-rose-400 mt-1 font-medium">
                  <AlertCircle className="w-3.5 h-3.5" />
                  {errors.activity_id.message}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="email" className="block text-xs font-bold text-muted mb-1 flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5 text-orange-400" />
                {_t("ui.s0507")}
              </label>
              <input
                id="email"
                type="email"
                placeholder="example@domain.com"
                {...register("email")}
                disabled={isSubmitting}
                className="w-full px-4 py-3 bg-background border border-line rounded-xl text-foreground placeholder-muted focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent transition-all text-sm dir-ltr text-start"
              />
              {errors.email && (
                <p className="flex items-center gap-1 text-xs text-rose-400 mt-1 font-medium">
                  <AlertCircle className="w-3.5 h-3.5" />
                  {errors.email.message}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="phone" className="block text-xs font-bold text-muted mb-1 flex items-center gap-1.5">
                <Phone className="w-3.5 h-3.5 text-orange-400" />
                {_t("ui.s1402")}
              </label>
              <input
                id="phone"
                type="text"
                dir="ltr"
                placeholder="0551234567"
                {...register("phone")}
                disabled={isSubmitting}
                className="w-full px-4 py-3 bg-background border border-line rounded-xl text-foreground placeholder-muted focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent transition-all text-sm dir-ltr text-start"
              />
              {errors.phone && (
                <p className="flex items-center gap-1 text-xs text-rose-400 mt-1 font-medium">
                  <AlertCircle className="w-3.5 h-3.5" />
                  {errors.phone.message}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="password" className="block text-xs font-bold text-muted mb-1 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-orange-400" />
                {_t("ui.s1689")}
              </label>
              <div className="relative">
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  placeholder="••••••••"
                  {...register("password")}
                  disabled={isSubmitting}
                  className="w-full px-4 py-3 pe-11 bg-background border border-line rounded-xl text-foreground placeholder-muted focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent transition-all text-sm dir-ltr text-start"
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
              className="w-full flex items-center justify-center gap-2 py-3.5 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-slate-950 font-bold text-sm rounded-xl shadow-lg shadow-orange-500/20 disabled:opacity-50 cursor-pointer transition-all mt-2"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {_t("ui.s1144")}
                </>
              ) : (
                <>
                  <UserPlus className="w-4 h-4" />
                  {_t("ui.s0295")}
                </>
              )}
            </button>
          </form>

          <div className="pt-4 border-t border-line text-center text-xs text-muted">
            {_t("ui.s1761")}{" "}
            <Link href="/login" className="text-orange-800 dark:text-orange-200 font-bold hover:underline">
              {_t("ui.s0919")}
            </Link>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}

export default function RegisterPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-background" />}>
      <RegisterPageInner />
    </Suspense>
  );
}
