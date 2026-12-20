"use client";

import { Suspense } from "react";
import { AdminSectionLayout } from "@/components/AdminPageTabs";
import type { Route } from "next";
import { useLanguage } from "@/context/LanguageContext";

const TABS = [
  { href: "/admin/ads" as Route, label: "الإعلان الرئيسي" },
  { href: "/admin/ads/secondary" as Route, label: "الإعلانات الثانوية" },
  { href: "/admin/ads/campaigns" as Route, label: "لوحة الحملات" },
  { href: "/admin/ads/local-seo" as Route, label: "التواجد المحلي" },
  { href: "/admin/ads/gbp-posts" as Route, label: "منشورات الخرائط" },
  { href: "/admin/ads/instagram-posts" as Route, label: "منشورات إنستقرام" },
  { href: "/admin/ads/geo-grid" as Route, label: "تتبع الرانك" },
];

export default function AdsLayout({ children }: { children: React.ReactNode }) {
  const { t: _t } = useLanguage();
  return (
    <Suspense fallback={<div className="text-slate-400 text-sm">{_t("ui.s1155")}</div>}>
      <AdminSectionLayout tabs={TABS}>{children}</AdminSectionLayout>
    </Suspense>
  );
}
