"use client";

import React, { useState, useRef, useEffect } from "react";
import { usePathname } from "next/navigation";
import { useOccasion, getLocalizedOccasion, getLocalizedOccasions, OccasionId } from "@/context/OccasionContext";
import { useAdmin } from "@/context/AdminContext";
import { Sparkles, Palette, ChevronDown, Check, Info } from "lucide-react";
import { isAdminPathname } from "@/lib/mken/admin-path";
import { useLanguage } from "@/context/LanguageContext";
import type { TranslationKey } from "@/lib/i18n";

const GROUP_LABEL_KEY: Record<string, TranslationKey> = {
  national: "system.occasion.group.national",
  religious: "system.occasion.group.religious",
  commercial: "system.occasion.group.commercial",
  base: "system.occasion.group.base",
};

export const OccasionThemeSelector: React.FC = () => {
  const { locale, t: _t } = useLanguage();
  const { activeOccasion, setOccasion, openModal, isMounted, currentSlug } = useOccasion();
  const { isAdmin, session, setClientTheme, setGlobalTheme } = useAdmin();
  const pathname = usePathname();
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  if (!isMounted || !isAdmin || !isAdminPathname(pathname)) return null;

  const persistTheme = (id: OccasionId) => {
    setOccasion(id);
    if (currentSlug) {
      void setClientTheme(currentSlug, id);
      return;
    }
    if (session?.role === "client" && session.clientSlug) {
      void setClientTheme(session.clientSlug, id);
      return;
    }
    if (session?.role === "super") setGlobalTheme(id);
  };

  const occasionsList = getLocalizedOccasions(locale);
  const activeDetails = getLocalizedOccasion(activeOccasion, locale);

  return (
    <div className="relative" ref={dropdownRef}>
      {/* Trigger Button */}
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center gap-2 bg-slate-800/80 hover:bg-slate-700/90 border border-slate-700 px-3 py-1.5 rounded-xl text-xs sm:text-sm font-medium text-slate-200 hover:text-white transition-all shadow-md active:scale-95"
        title={_t("ui.s0375")}
      >
        <span className="w-2.5 h-2.5 rounded-full animate-pulse" style={{ backgroundColor: activeDetails.accentColor || "#10B981" }} />
        <Palette className="w-4 h-4 text-emerald-400" />
        <span className="hidden sm:inline font-bold">{_t("ui.s1137")}</span>
        <span className="text-slate-400 text-xs hidden md:inline">({activeDetails.shortName})</span>
        <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${isOpen ? "rotate-180" : ""}`} />
      </button>

      {/* Dropdown Menu */}
      {isOpen && (
        <div className="absolute end-0 mt-2 w-72 sm:w-80 bg-[#09090B]/95 border border-white/10 rounded-2xl shadow-2xl backdrop-blur-xl p-2 z-50 animate-in fade-in zoom-in-95 duration-200">
          <div className="flex items-center justify-between px-3 py-2 border-b border-white/8 mb-1">
            <div className="flex items-center gap-1.5 text-slate-200 font-bold text-xs">
              <Sparkles className="w-4 h-4 text-emerald-400" />
              <span>{_t("ui.s1256")}</span>
            </div>
            <button
              onClick={() => {
                setIsOpen(false);
                openModal();
              }}
              className="text-xs text-emerald-400 hover:text-emerald-300 flex items-center gap-1 font-semibold"
            >
              <Info className="w-3.5 h-3.5" />
              <span>{_t("ui.s0987")}</span>
            </button>
          </div>

          <div className="space-y-1 max-h-80 overflow-y-auto ps-1">
            {occasionsList.map((occ) => {
              const isSelected = activeOccasion === occ.id;
              return (
                <button
                  key={occ.id}
                  onClick={() => {
                    persistTheme(occ.id as OccasionId);
                    setIsOpen(false);
                  }}
                  className={`w-full text-start flex items-center justify-between p-2.5 rounded-xl text-xs transition-all ${
                    isSelected
                      ? "bg-slate-800/90 border border-emerald-500/40 text-white font-bold shadow-sm"
                      : "hover:bg-white/5 text-slate-300 hover:text-white"
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      className="w-3.5 h-3.5 rounded-full border border-white/20 shrink-0"
                      style={{ backgroundColor: occ.accentColor }}
                    />
                    <div>
                      <div className="font-bold text-slate-100">{occ.name}</div>
                      <div className="text-[11px] text-slate-400 font-normal line-clamp-1">{occ.slogan}</div>
                      {occ.group !== "base" && (
                        <div className="text-[10px] text-emerald-400/80 mt-0.5">{_t(GROUP_LABEL_KEY[occ.group])}</div>
                      )}
                    </div>
                  </div>
                  {isSelected && <Check className="w-4 h-4 text-emerald-400 shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
