"use client";

import { Suspense } from "react";
import { AdminSectionLayout } from "@/components/AdminPageTabs";
import type { Route } from "next";
import { useLanguage } from "@/context/LanguageContext";

const TABS = [
  { href: "/admin/theme" as Route, label: "المكتبة" },
  { href: "/admin/theme/custom" as Route, label: "تخصيص ثيم" },
];

export default function ThemeLayout({ children }: { children: React.ReactNode }) {
  const { t: _t } = useLanguage();
  return (
    <Suspense fallback={<div className="text-slate-400 text-sm">{_t("ui.s1155")}</div>}>
      <AdminSectionLayout tabs={TABS}>{children}</AdminSectionLayout>
    </Suspense>
  );
}
