"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { useApp } from "@/context/AppContext";
import { signUpMerchant } from "@/lib/auth/email-auth";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { UserPlus, User, Mail, Lock, Phone, AlertCircle, Loader2, Building2, Briefcase, Eye, EyeOff } from "lucide-react";
import SocialAuthButtons from "@/components/auth/SocialAuthButtons";
import ActivitySelect from "@/components/auth/ActivitySelect";
import { startTrialRequest } from "@/lib/mken/start-trial-client";

const registerSchema = z.object({
  full_name: z.string().min(3, { message: "الاسم الكامل يجب أن يتكون من 3 حروف على الأقل" }),
  business_name: z.string().min(2, { message: "اسم النشاط التجاري يجب أن يتكون من حرفين على الأقل" }),
  activity_id: z.string().min(2, { message: "يرجى اختيار نوع النشاط التجاري" }),
  email: z.string().email({ message: "يرجى إدخال بريد إلكتروني صحيح" }),
  password: z.string().min(8, { message: "كلمة المرور يجب أن تكون 8 خانات على الأقل" }),
  phone: z
    .string()
    .min(9, { message: "يرجى إدخال رقم جوال صحيح (مثال: 0551234567)" }),
});

type RegisterFormValues = z.infer<typeof registerSchema>;

export default function RegisterPage() {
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
        origin: window.location.origin,
      });
      if (!result.ok) {
        setAuthError(result.message);
        return;
      }
      if (result.needsConfirmation) {
        setConfirmMessage(result.message);
        showToast(result.message, "info");
        return;
      }
      const trial = await startTrialRequest({
        activityId: data.activity_id,
        accessToken: result.accessToken,
      });
      if (trial.ok) {
        showToast(trial.message || "تم إنشاء حسابك وبدأت تجربتك المجانية!", "success");
        window.location.assign(trial.redirect);
        return;
      }
      showToast("تم إنشاء حسابك بنجاح! يمكنك إكمال تفعيل التجربة من لوحة التحكم.", "info");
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
              م
            </div>
            <h1 className="text-2xl font-extrabold text-foreground">إنشاء حساب جديد</h1>
            <p className="text-muted text-xs">
              انضم بحساب جوجل أو آبل، أو أنشئ حساباً بالبريد
            </p>
          </div>

          <SocialAuthButtons onError={setAuthError} />

          <div className="flex items-center gap-3 text-[11px] text-muted">
            <span className="flex-1 h-px bg-line" />
            أو بالبريد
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
                الاسم الكامل
              </label>
              <input
                id="full_name"
                type="text"
                placeholder="أدخل اسمك الكريم"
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
                اسم النشاط التجاري
              </label>
              <input
                id="business_name"
                type="text"
                placeholder="مثال: متجر النخبة"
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
                نوع النشاط التجاري
              </label>
              <Controller
                name="activity_id"
                control={control}
                render={({ field }) => (
                  <ActivitySelect
                    id="activity_id"
                    value={field.value || ""}
                    onChange={field.onChange}
                    disabled={isSubmitting}
                    placeholder="اختر نشاط منشأتك الرئيسي..."
                  />
                )}
              />
              <p className="text-[11px] text-muted mt-1 leading-relaxed">
                يُهيّأ حسابك وموقعك وخدماتك على هذا النشاط فقط بلا فوضى. لإضافة أو تعديل الأنشطة لاحقاً يتم ذلك عبر إدارة المنصة.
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
                البريد الإلكتروني
              </label>
              <input
                id="email"
                type="email"
                placeholder="example@domain.com"
                {...register("email")}
                disabled={isSubmitting}
                className="w-full px-4 py-3 bg-background border border-line rounded-xl text-foreground placeholder-muted focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent transition-all text-sm dir-ltr text-right"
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
                رقم الجوال
              </label>
              <input
                id="phone"
                type="text"
                dir="ltr"
                placeholder="0551234567"
                {...register("phone")}
                disabled={isSubmitting}
                className="w-full px-4 py-3 bg-background border border-line rounded-xl text-foreground placeholder-muted focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent transition-all text-sm dir-ltr text-right"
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
                كلمة المرور
              </label>
              <div className="relative">
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  placeholder="••••••••"
                  {...register("password")}
                  disabled={isSubmitting}
                  className="w-full px-4 py-3 pl-11 bg-background border border-line rounded-xl text-foreground placeholder-muted focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent transition-all text-sm dir-ltr text-right"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"}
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

          <div className="pt-4 border-t border-line text-center text-xs text-muted">
            لديك حساب بالفعل؟{" "}
            <Link href="/login" className="text-orange-800 dark:text-orange-200 font-bold hover:underline">
              تسجيل الدخول
            </Link>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
