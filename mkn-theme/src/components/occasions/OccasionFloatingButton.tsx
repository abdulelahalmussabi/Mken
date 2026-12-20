"use client";

import React from "react";
import { usePathname } from "next/navigation";
import { useOccasion } from "@/context/OccasionContext";
import { useAdmin } from "@/context/AdminContext";
import { Palette, Sparkles } from "lucide-react";
import { isAdminPathname } from "@/lib/mken/admin-path";
import { useLanguage } from "@/context/LanguageContext";

export const OccasionFloatingButton: React.FC = () => {
  const { t: _t } = useLanguage();
  const { occasionDetails, openModal, isMounted } = useOccasion();
  const { isAdmin } = useAdmin();
  const pathname = usePathname();

  if (!isMounted || !isAdmin || !isAdminPathname(pathname) || !pathname?.startsWith("/admin/theme")) return null;

  return (
    <div className="fixed bottom-6 left-6 z-50 animate-bounce" style={{ animationDuration: "3s" }}>
      <button
        onClick={openModal}
        className="flex items-center gap-2.5 px-4 py-3 bg-[#09090B]/95 hover:bg-[#141417] border-2 border-emerald-500 text-white rounded-2xl shadow-2xl shadow-emerald-500/20 backdrop-blur-xl transition-all hover:scale-110 active:scale-95 group cursor-pointer"
        title={_t("ui.s0986")}
      >
        <div className="relative">
          <span
            className="w-3.5 h-3.5 rounded-full block animate-ping absolute inset-0"
            style={{ backgroundColor: occasionDetails.accentColor }}
          />
          <span
            className="w-3.5 h-3.5 rounded-full block relative"
            style={{ backgroundColor: occasionDetails.accentColor }}
          />
        </div>
        <Palette className="w-5 h-5 text-emerald-400 group-hover:rotate-45 transition-transform" />
        <div className="text-start hidden sm:block">
          <div className="text-xs font-black text-white flex items-center gap-1">
            <span>{_t("ui.s0982")}</span>
            <Sparkles className="w-3 h-3 text-emerald-400" />
          </div>
          <div className="text-[10px] text-emerald-300 font-semibold">{occasionDetails.shortName}</div>
        </div>
      </button>
    </div>
  );
};
