"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { useApp } from "@/context/AppContext";
import { signInMerchant, signUpMerchant } from "@/lib/auth/email-auth";
import { authRegisterSchema, type AuthRegisterFormValues } from "@/lib/auth/register-schema";
import { continueAfterMerchantSignup } from "@/lib/auth/signup-trial";
import { supabase } from "@/lib/supabase/client";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  User,
  Mail,
  Lock,
  Phone,
  AlertCircle,
  Loader2,
  LogIn,
  UserPlus,
  Briefcase,
} from "lucide-react";
import SocialAuthButtons from "@/components/auth/SocialAuthButtons";
import ActivityCombobox from "@/components/auth/ActivityCombobox";

// Login Schema
const loginSchema = z.object({
  email: z.string().email({ message: "يرجى إدخال بريد إلكتروني صحيح" }),
  password: z.string().min(6, { message: "كلمة المرور يجب أن تتكون من 6 خانات على الأقل" }),
});

type LoginFormValues = z.infer<typeof loginSchema>;
type RegisterFormValues = AuthRegisterFormValues;

export default function AuthPage() {
  const [activeTab, setActiveTab] = useState<"login" | "register">("login");
  const [authError, setAuthError] = useState<string | null>(null);
  const [confirmMessage, setConfirmMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const { showToast } = useApp();
  const router = useRouter();

  // Login Form
  const {
    register: registerLogin,
    handleSubmit: handleSubmitLogin,
    formState: { errors: loginErrors },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
  });

  // Register Form
  const {
    register: registerSignup,
    control: controlSignup,
    handleSubmit: handleSubmitSignup,
    formState: { errors: registerErrors },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(authRegisterSchema),
    defaultValues: { activity_id: "" },
  });

  const onLoginSubmit = async (data: LoginFormValues) => {
    setSubmitting(true);
    setAuthError(null);
    try {
      const result = await signInMerchant(data.email, data.password);
      if (!result.ok) {
        setAuthError(result.message);
        return;
      }
      showToast("تم تسجيل الدخول بنجاح.", "success");
      router.push("/dashboard");
    } catch {
      setAuthError("تعذّر الاتصال بالخادم. تحقق من الشبكة ثم أعد المحاولة.");
    } finally {
      setSubmitting(false);
    }
  };

  const onRegisterSubmit = async (data: RegisterFormValues) => {
    setSubmitting(true);
    setAuthError(null);
    setConfirmMessage(null);
    try {
      const activityId = data.activity_id?.trim() || "";
      const result = await signUpMerchant({
        email: data.email,
        password: data.password,
        fullName: data.full_name,
        phone: data.phone,
        businessName: data.business_name,
        ...(activityId ? { activityId } : {}),
        origin: window.location.origin,
      });
      if (!result.ok) {
        setAuthError(result.message);
        return;
      }
      const next = await continueAfterMerchantSignup({
        result,
        activityId,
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
      showToast("تم إنشاء حسابك بنجاح! أهلاً بك في منصة مكّن.", "success");
      if (next.kind === "redirect") {
        window.location.assign(next.url);
        return;
      }
      router.push("/dashboard");
    } catch {
      setAuthError("تعذّر الاتصال بالخادم. تحقق من الشبكة ثم أعد المحاولة.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground font-sans">
      <Navbar />

      <main className="flex-1 flex items-center justify-center py-12 px-4 sm:px-6">
        <div className="w-full max-w-md bg-slate-900/90 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6">
          {/* Header */}
          <div className="text-center space-y-2">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-orange-600 to-amber-500 flex items-center justify-center font-extrabold text-2xl text-white mx-auto shadow-lg shadow-orange-500/20">
              م
            </div>
            <h1 className="text-2xl font-extrabold text-white">حساب العميل في منصة مكّن</h1>
            <p className="text-slate-400 text-xs">
              ادخل بحساب جوجل أو آبل لمتابعة طلباتك، أو أنشئ حساباً بالبريد
            </p>
          </div>

          <SocialAuthButtons onError={setAuthError} />

          <div className="flex items-center gap-3 text-[11px] text-slate-500">
            <span className="flex-1 h-px bg-slate-800" />
            أو بالبريد
            <span className="flex-1 h-px bg-slate-800" />
          </div>

          {/* Auth Tabs */}
          <div className="grid grid-cols-2 p-1.5 bg-slate-950 rounded-2xl border border-slate-800 text-xs font-bold">
            <button
              onClick={() => {
                setActiveTab("login");
                setAuthError(null);
              }}
              className={`py-2.5 rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer ${
                activeTab === "login"
                  ? "bg-orange-500 text-white shadow-md shadow-orange-500/20"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <LogIn className="w-4 h-4" />
              تسجيل الدخول
            </button>

            <button
              onClick={() => {
                setActiveTab("register");
                setAuthError(null);
              }}
              className={`py-2.5 rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer ${
                activeTab === "register"
                  ? "bg-orange-500 text-white shadow-md shadow-orange-500/20"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <UserPlus className="w-4 h-4" />
              حساب جديد
            </button>
          </div>

          {/* Auth Error Banner */}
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

          {/* LOGIN FORM */}
          {activeTab === "login" && (
            <form onSubmit={handleSubmitLogin(onLoginSubmit)} className="space-y-4">
              <div>
                <label htmlFor="email" className="block text-xs font-bold text-slate-300 mb-1">
                  البريد الإلكتروني
                </label>
                <div className="relative">
                  <input
                    id="email"
                    type="email"
                    placeholder="example@domain.com"
                    {...registerLogin("email")}
                    disabled={submitting}
                    className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent transition-all text-sm dir-ltr text-right"
                  />
                </div>
                {loginErrors.email && (
                  <p className="flex items-center gap-1 text-xs text-rose-400 mt-1 font-medium">
                    <AlertCircle className="w-3.5 h-3.5" />
                    {loginErrors.email.message}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="password" className="block text-xs font-bold text-slate-300 mb-1">
                  كلمة المرور
                </label>
                <input
                  id="password"
                  type="password"
                  placeholder="••••••••"
                  {...registerLogin("password")}
                  disabled={submitting}
                  className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent transition-all text-sm dir-ltr text-right"
                />
                {loginErrors.password && (
                  <p className="flex items-center gap-1 text-xs text-rose-400 mt-1 font-medium">
                    <AlertCircle className="w-3.5 h-3.5" />
                    {loginErrors.password.message}
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full flex items-center justify-center gap-2 py-3 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-white font-bold text-sm rounded-xl shadow-lg shadow-orange-500/20 disabled:opacity-50 cursor-pointer transition-all mt-2"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    جاري التحقق...
                  </>
                ) : (
                  <>
                    <LogIn className="w-4 h-4" />
                    تسجيل الدخول الآن
                  </>
                )}
              </button>
            </form>
          )}

          {/* REGISTER FORM */}
          {activeTab === "register" && (
            <form onSubmit={handleSubmitSignup(onRegisterSubmit)} className="space-y-4">
              <div>
                <label htmlFor="full_name" className="block text-xs font-bold text-slate-300 mb-1">
                  الاسم الكامل
                </label>
                <input
                  id="full_name"
                  type="text"
                  placeholder="مثال: نورة السعد"
                  {...registerSignup("full_name")}
                  disabled={submitting}
                  className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent transition-all text-sm"
                />
                {registerErrors.full_name && (
                  <p className="flex items-center gap-1 text-xs text-rose-400 mt-1 font-medium">
                    <AlertCircle className="w-3.5 h-3.5" />
                    {registerErrors.full_name.message}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="business_name" className="block text-xs font-bold text-slate-300 mb-1">
                  اسم النشاط التجاري
                </label>
                <input
                  id="business_name"
                  type="text"
                  placeholder="مثال: متجر النخبة"
                  {...registerSignup("business_name")}
                  disabled={submitting}
                  className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent transition-all text-sm"
                />
                {registerErrors.business_name && (
                  <p className="flex items-center gap-1 text-xs text-rose-400 mt-1 font-medium">
                    <AlertCircle className="w-3.5 h-3.5" />
                    {registerErrors.business_name.message}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="activity_id" className="block text-xs font-bold text-slate-300 mb-1 flex items-center gap-1.5">
                  <Briefcase className="w-3.5 h-3.5 text-orange-400" />
                  نوع النشاط التجاري
                </label>
                <Controller
                  name="activity_id"
                  control={controlSignup}
                  render={({ field }) => (
                    <ActivityCombobox
                      id="activity_id"
                      tone="dark"
                      value={field.value || ""}
                      onChange={field.onChange}
                      onBlur={field.onBlur}
                      disabled={submitting}
                      includeOther
                      allowEmpty
                      emptyLabel="بدون تحديد الآن"
                      placeholder="ابحث عن نشاطك أو تخطَّ الاختيار..."
                    />
                  )}
                />
                <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
                  اختياري. إن اخترت نشاطاً وبدأ حسابك بجلسة فورية تُفتح التجربة المجانية مباشرة. بدون اختيار، أو عند الدخول بجوجل أو آبل، تكمل لاحقاً من لوحة التحكم.
                </p>
              </div>

              <div>
                <label htmlFor="reg_email" className="block text-xs font-bold text-slate-300 mb-1">
                  البريد الإلكتروني
                </label>
                <input
                  id="reg_email"
                  type="email"
                  placeholder="example@domain.com"
                  {...registerSignup("email")}
                  disabled={submitting}
                  className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent transition-all text-sm dir-ltr text-right"
                />
                {registerErrors.email && (
                  <p className="flex items-center gap-1 text-xs text-rose-400 mt-1 font-medium">
                    <AlertCircle className="w-3.5 h-3.5" />
                    {registerErrors.email.message}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="phone" className="block text-xs font-bold text-slate-300 mb-1">
                  رقم الجوال
                </label>
                <input
                  id="phone"
                  type="text"
                  dir="ltr"
                  placeholder="0551234567"
                  {...registerSignup("phone")}
                  disabled={submitting}
                  className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent transition-all text-sm dir-ltr text-right"
                />
                {registerErrors.phone && (
                  <p className="flex items-center gap-1 text-xs text-rose-400 mt-1 font-medium">
                    <AlertCircle className="w-3.5 h-3.5" />
                    {registerErrors.phone.message}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="reg_password" className="block text-xs font-bold text-slate-300 mb-1">
                  كلمة المرور
                </label>
                <input
                  id="reg_password"
                  type="password"
                  placeholder="••••••••"
                  {...registerSignup("password")}
                  disabled={submitting}
                  className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent transition-all text-sm dir-ltr text-right"
                />
                {registerErrors.password && (
                  <p className="flex items-center gap-1 text-xs text-rose-400 mt-1 font-medium">
                    <AlertCircle className="w-3.5 h-3.5" />
                    {registerErrors.password.message}
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full flex items-center justify-center gap-2 py-3 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-white font-bold text-sm rounded-xl shadow-lg shadow-orange-500/20 disabled:opacity-50 cursor-pointer transition-all mt-2"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    جاري إنشاء الحساب...
                  </>
                ) : (
                  <>
                    <UserPlus className="w-4 h-4" />
                    إنشاء الحساب الآن
                  </>
                )}
              </button>
            </form>
          )}

          <div className="pt-4 border-t border-slate-800 text-center text-xs text-slate-500">
            بتسجيلك فإنك توافق على شروط خدمة وتدابير حماية البيانات في منصة مكّن.
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
