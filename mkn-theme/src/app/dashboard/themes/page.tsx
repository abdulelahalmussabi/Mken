"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import type { Route } from "next";
import { useAdmin } from "@/context/AdminContext";
import { useLanguage } from "@/context/LanguageContext";

/** Theme editing belongs on /admin — this route only redirects. */
export default function DashboardThemesRedirect() {
  const { t: _t } = useLanguage();
  const router = useRouter();
  const { session, authLoading, isAdmin } = useAdmin();

  useEffect(() => {
    if (authLoading) return;
    if (!isAdmin) {
      router.replace("/admin/login?from=/admin");
      return;
    }
    router.replace((session?.role === "client" ? "/admin/theme" : "/admin#clients") as Route);
  }, [authLoading, isAdmin, session, router]);

  return (
    <div className="min-h-[40vh] flex items-center justify-center text-slate-400 text-sm">
      {_t("ui.s1156")}
    </div>
  );
}
