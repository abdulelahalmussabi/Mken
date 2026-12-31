"use client";

import { Suspense } from "react";
import { AdminSectionLayout } from "@/components/AdminPageTabs";
import type { Route } from "next";
import { useLanguage } from "@/context/LanguageContext";

export default function InterfaceLayout({ children }: { children: React.ReactNode }) {
  const { t: _t } = useLanguage();
  const tabs = [
    { href: "/admin/interface/identity" as Route, label: _t("admin.nav.identity") },
    { href: "/admin/interface" as Route, label: _t("admin.interface.tab.titles") },
    { href: "/admin/interface/pages" as Route, label: _t("admin.interface.tab.pages") },
    { href: "/admin/interface/services" as Route, label: _t("admin.interface.tab.services") },
    { href: "/admin/interface/phrases" as Route, label: _t("admin.interface.tab.phrases") },
  ];
  return (
    <Suspense fallback={<div className="text-slate-400 text-sm">{_t("ui.s1155")}</div>}>
      <AdminSectionLayout tabs={tabs}>{children}</AdminSectionLayout>
    </Suspense>
  );
}
