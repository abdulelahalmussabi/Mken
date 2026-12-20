"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import { useApp } from "@/context/AppContext";
import { changeMerchantPassword, updateMerchantProfile } from "@/lib/auth/email-auth";
import { profileFromAuthUser } from "@/lib/auth/visitor-oauth";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  User,
  Phone,
  Lock,
  Save,
  CheckCircle2,
  AlertCircle,
  Loader2,
  KeyRound,
  ShieldCheck,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";

type ProfileFormValues = {
  full_name: string;
  business_name: string;
  phone: string;
};
type PasswordFormValues = {
  current_password: string;
  new_password: string;
  confirm_password: string;
};

export default function ProfilePage() {
  const { t: _t } = useLanguage();
  const { user, authReady, setUser, showToast } = useApp();
  const [profileSuccess, setProfileSuccess] = useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const profileSchema = useMemo(
    () =>
      z.object({
        full_name: z.string().min(3, { message: _t("dashboard.profile.nameMin") }),
        business_name: z
          .string()
          .refine((value) => value.trim().length === 0 || value.trim().length >= 2, {
            message: _t("dashboard.profile.businessNameMin"),
          }),
        phone: z.string().min(9, { message: _t("dashboard.profile.phoneMin") }),
      }),
    [_t]
  );

  const passwordSchema = useMemo(
    () =>
      z
        .object({
          current_password: z.string().min(6, { message: _t("dashboard.profile.currentPasswordMin") }),
          new_password: z.string().min(6, { message: _t("dashboard.profile.newPasswordMin") }),
          confirm_password: z.string().min(6, { message: _t("dashboard.profile.confirmPasswordReq") }),
        })
        .refine((data) => data.new_password === data.confirm_password, {
          message: _t("dashboard.profile.passwordsMismatch"),
          path: ["confirm_password"],
        }),
    [_t]
  );

  const {
    register: registerProfile,
    handleSubmit: handleSubmitProfile,
    reset: resetProfile,
    formState: { errors: profileErrors, isSubmitting: isSubmittingProfile },
  } = useForm<ProfileFormValues>({
    resolver: zodResolver(profileSchema),
    defaultValues: {
      full_name: user?.full_name || "",
      business_name: user?.business_name || "",
      phone: user?.phone || "",
    },
  });

  const {
    register: registerPassword,
    handleSubmit: handleSubmitPassword,
    reset: resetPassword,
    formState: { errors: passwordErrors, isSubmitting: isSubmittingPassword },
  } = useForm<PasswordFormValues>({
    resolver: zodResolver(passwordSchema),
  });

  const hydratedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!user || hydratedFor.current === user.id) return;
    hydratedFor.current = user.id;
    resetProfile({
      full_name: user.full_name || "",
      business_name: user.business_name || "",
      phone: user.phone || "",
    });
  }, [user, resetProfile]);

  if (!authReady || !user) {
    return <DashboardLayout>{null}</DashboardLayout>;
  }

  const onUpdateProfile = async (data: ProfileFormValues) => {
    setProfileSuccess(null);
    const result = await updateMerchantProfile({
      fullName: data.full_name,
      phone: data.phone,
      businessName: data.business_name,
    });
    if (!result.ok) {
      showToast(result.message, "error");
      return;
    }
    setUser(profileFromAuthUser(result.user));
    setProfileSuccess(_t("dashboard.profile.updatedSuccess"));
    showToast(_t("ui.s1034"), "success");
  };

  const onChangePassword = async (data: PasswordFormValues) => {
    setPasswordSuccess(null);
    setPasswordError(null);
    if (!user.email || user.provider === "google" || user.provider === "apple") {
      const message = _t("dashboard.profile.oauthPasswordHint");
      setPasswordError(message);
      showToast(message, "info");
      return;
    }
    const result = await changeMerchantPassword(user.email, data.current_password, data.new_password);
    if (!result.ok) {
      setPasswordError(result.message);
      showToast(result.message, "error");
      return;
    }
    resetPassword();
    setPasswordSuccess(_t("dashboard.profile.passwordChangedSuccess"));
    showToast(_t("ui.s1040"), "success");
  };

  return (
    <DashboardLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="p-6 sm:p-8 rounded-3xl bg-surface border border-line shadow-xl space-y-1">
          <div className="inline-flex items-center gap-2 text-xs font-bold text-orange-600 dark:text-orange-400 bg-orange-500/10 dark:bg-orange-950/40 px-3 py-1 rounded-full border border-orange-500/30 dark:border-orange-800/40">
            <User className="w-3.5 h-3.5" />
            {_t("ui.s0276")}
          </div>
          <h1 className="text-2xl font-extrabold text-foreground">{_t("ui.s0205")}</h1>
          <p className="text-muted text-xs">
            {_t("ui.s0898")}
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* PROFILE EDIT FORM */}
          <div className="p-6 sm:p-8 rounded-3xl bg-surface border border-line shadow-xl space-y-6">
            <div className="flex items-center gap-2 border-b border-line pb-4">
              <User className="w-5 h-5 text-orange-500" />
              <h2 className="font-extrabold text-foreground text-base">{_t("ui.s0516")}</h2>
            </div>

            {profileSuccess && (
              <div className="p-3.5 bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-emerald-700 dark:text-emerald-300 text-xs flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>{profileSuccess}</span>
              </div>
            )}

            <form onSubmit={handleSubmitProfile(onUpdateProfile)} className="space-y-4">
              <div>
                <label htmlFor="full_name" className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5 text-orange-500" />
                  {_t("ui.s0485")}
                </label>
                <input
                  id="full_name"
                  type="text"
                  {...registerProfile("full_name")}
                  disabled={isSubmittingProfile}
                  className="w-full px-4 py-3 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-slate-900 dark:text-slate-100 placeholder:text-slate-400 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
                {profileErrors.full_name && (
                  <p className="flex items-center gap-1 text-xs text-rose-500 mt-1 font-medium">
                    <AlertCircle className="w-3.5 h-3.5" />
                    {profileErrors.full_name.message}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="business_name" className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5 text-orange-500" />
                  {_t("ui.s0417")}
                </label>
                <input
                  id="business_name"
                  type="text"
                  {...registerProfile("business_name")}
                  disabled={isSubmittingProfile}
                  className="w-full px-4 py-3 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-slate-900 dark:text-slate-100 placeholder:text-slate-400 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
                {profileErrors.business_name && (
                  <p className="flex items-center gap-1 text-xs text-rose-500 mt-1 font-medium">
                    <AlertCircle className="w-3.5 h-3.5" />
                    {profileErrors.business_name.message}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="phone" className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center gap-1.5">
                  <Phone className="w-3.5 h-3.5 text-orange-500" />
                  {_t("ui.s1402")}
                </label>
                <input
                  id="phone"
                  type="text"
                  dir="ltr"
                  {...registerProfile("phone")}
                  disabled={isSubmittingProfile}
                  className="w-full px-4 py-3 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-slate-900 dark:text-slate-100 placeholder:text-slate-400 text-sm dir-ltr text-start focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
                {profileErrors.phone && (
                  <p className="flex items-center gap-1 text-xs text-rose-500 mt-1 font-medium">
                    <AlertCircle className="w-3.5 h-3.5" />
                    {profileErrors.phone.message}
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={isSubmittingProfile}
                className="w-full flex items-center justify-center gap-2 py-3 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-white font-bold text-xs rounded-xl shadow-lg shadow-orange-500/20 disabled:opacity-50 cursor-pointer transition-all"
              >
                {isSubmittingProfile ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    {_t("ui.s1159")}
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4" />
                    {_t("ui.s1275")}
                  </>
                )}
              </button>
            </form>
          </div>

          {/* CHANGE PASSWORD FORM */}
          <div className="p-6 sm:p-8 rounded-3xl bg-surface border border-line shadow-xl space-y-6">
            <div className="flex items-center gap-2 border-b border-line pb-4">
              <KeyRound className="w-5 h-5 text-orange-500" />
              <h2 className="font-extrabold text-foreground text-base">{_t("ui.s0985")}</h2>
            </div>

            {passwordSuccess && (
              <div className="p-3.5 bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-emerald-700 dark:text-emerald-300 text-xs flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>{passwordSuccess}</span>
              </div>
            )}

            {passwordError && (
              <div className="p-3.5 bg-rose-500/10 border border-rose-500/30 rounded-xl text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{passwordError}</span>
              </div>
            )}

            <form onSubmit={handleSubmitPassword(onChangePassword)} className="space-y-4">
              <div>
                <label htmlFor="current_password" className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-orange-500" />
                  {_t("ui.s1691")}
                </label>
                <input
                  id="current_password"
                  type="password"
                  placeholder="••••••••"
                  {...registerPassword("current_password")}
                  disabled={isSubmittingPassword}
                  className="w-full px-4 py-3 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-slate-900 dark:text-slate-100 placeholder:text-slate-400 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500 dir-ltr text-start"
                />
                {passwordErrors.current_password && (
                  <p className="flex items-center gap-1 text-xs text-rose-500 mt-1 font-medium">
                    <AlertCircle className="w-3.5 h-3.5" />
                    {passwordErrors.current_password.message}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="new_password" className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-orange-500" />
                  {_t("ui.s1690")}
                </label>
                <input
                  id="new_password"
                  type="password"
                  placeholder="••••••••"
                  {...registerPassword("new_password")}
                  disabled={isSubmittingPassword}
                  className="w-full px-4 py-3 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-slate-900 dark:text-slate-100 placeholder:text-slate-400 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500 dir-ltr text-start"
                />
                {passwordErrors.new_password && (
                  <p className="flex items-center gap-1 text-xs text-rose-500 mt-1 font-medium">
                    <AlertCircle className="w-3.5 h-3.5" />
                    {passwordErrors.new_password.message}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="confirm_password" className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-orange-500" />
                  {_t("ui.s0875")}
                </label>
                <input
                  id="confirm_password"
                  type="password"
                  placeholder="••••••••"
                  {...registerPassword("confirm_password")}
                  disabled={isSubmittingPassword}
                  className="w-full px-4 py-3 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-xl text-slate-900 dark:text-slate-100 placeholder:text-slate-400 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500 dir-ltr text-start"
                />
                {passwordErrors.confirm_password && (
                  <p className="flex items-center gap-1 text-xs text-rose-500 mt-1 font-medium">
                    <AlertCircle className="w-3.5 h-3.5" />
                    {passwordErrors.confirm_password.message}
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={isSubmittingPassword}
                className="w-full flex items-center justify-center gap-2 py-3 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold text-xs rounded-xl disabled:opacity-50 cursor-pointer transition-all border border-slate-300 dark:border-slate-700"
              >
                {isSubmittingPassword ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    {_t("ui.s1150")}
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4" />
                    {_t("ui.s0902")}
                  </>
                )}
              </button>
            </form>
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
}
