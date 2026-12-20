"use client";

import React, { useState, useEffect } from "react";
import { usePathname } from "next/navigation";
import { useOccasion, getLocalizedOccasion, getLocalizedOccasions, OccasionId, OccasionDetails } from "@/context/OccasionContext";
import { useAdmin } from "@/context/AdminContext";
import { isAdminPathname } from "@/lib/mken/admin-path";
import { X, Sparkles, Check, Copy, Layers, Layout, Palette, Calendar, Gift, History, Lightbulb } from "lucide-react";
import { motion } from "framer-motion";
import { useLanguage } from "@/context/LanguageContext";

export const OccasionShowcaseModal: React.FC = () => {
  const { locale, t: _t } = useLanguage();
  const { showModal, closeModal, activeOccasion, setOccasion, copyCoupon, currentSlug } = useOccasion();
  const { isAdmin, session, setClientTheme, setGlobalTheme } = useAdmin();
  const pathname = usePathname();
  const [selectedTab, setSelectedTab] = useState<OccasionId>(activeOccasion);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  useEffect(() => {
    if (showModal) setSelectedTab(activeOccasion);
  }, [showModal, activeOccasion]);

  if (!showModal || !isAdmin || !isAdminPathname(pathname)) return null;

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

  const currentDetails = getLocalizedOccasion(selectedTab, locale);
  const localizedOccasions = getLocalizedOccasions(locale);

  const handleCopy = (code: string) => {
    copyCoupon(code);
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 3000);
  };

  const handleApplyTheme = () => {
    persistTheme(selectedTab);
    closeModal();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/80 backdrop-blur-md animate-in fade-in duration-200">
      <div className="relative w-full max-w-4xl max-h-[90vh] bg-[#09090B] border border-emerald-500/30 rounded-3xl shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-4 sm:p-6 border-b border-white/8 bg-[#09090B]/90">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-emerald-500/10 border border-emerald-500/30 rounded-2xl">
              <Sparkles className="w-6 h-6 text-emerald-400" />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-bold text-white flex items-center gap-2">
                <span>{_t("ui.s1353")}</span>
              </h2>
              <p className="text-xs text-slate-400">
                {_t("ui.s1358")}
              </p>
            </div>
          </div>
          <button
            onClick={closeModal}
            className="p-2 rounded-full text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Occasion Tabs */}
        <div className="flex items-center gap-2 overflow-x-auto p-3 bg-slate-950/60 border-b border-slate-800 no-scrollbar">
          {localizedOccasions.map((occ: OccasionDetails) => {
            const isActive = selectedTab === occ.id;
            return (
              <button
                key={occ.id}
                onClick={() => {
                  setSelectedTab(occ.id as OccasionId);
                  setOccasion(occ.id as OccasionId);
                }}
                className={`relative flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${
                  isActive
                    ? "text-white"
                    : "bg-slate-800/60 text-slate-300 hover:bg-slate-800 hover:text-white"
                }`}
              >
                {isActive && (
                  <motion.div
                    layoutId="activeModalTabIndicator"
                    className="absolute inset-0 bg-emerald-500 rounded-xl shadow-lg shadow-emerald-500/20"
                    transition={{ type: "spring", stiffness: 380, damping: 30 }}
                  />
                )}
                <span className="relative z-10 flex items-center gap-2">
                  <span
                    className="w-2.5 h-2.5 rounded-full border border-white/30"
                    style={{ backgroundColor: occ.accentColor }}
                  />
                  <span>{occ.shortName}</span>
                </span>
              </button>
            );
          })}
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          {/* Main Showcase Hero for Selected Occasion */}
          <div className={`p-5 rounded-2xl border ${currentDetails.badgeBg} backdrop-blur-sm space-y-3`}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xl font-extrabold">{currentDetails.name}</span>
                </div>
                <p className="text-sm font-semibold mt-1 opacity-90">{currentDetails.slogan}</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={handleApplyTheme}
                  className="bg-white text-slate-950 hover:bg-slate-100 font-bold px-4 py-2 rounded-xl text-xs shadow-md transition-all flex items-center gap-1.5 active:scale-95"
                >
                  <Palette className="w-4 h-4 text-emerald-600" />
                  <span>{_t("ui.s0937")}</span>
                </button>
              </div>
            </div>

            <p className="text-xs leading-relaxed text-slate-200">{currentDetails.description}</p>
            {currentDetails.officialSymbols.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {currentDetails.officialSymbols.map((sym) => (
                  <span
                    key={sym}
                    className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-black/25 border border-white/10"
                  >
                    {sym}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Color & Symbolism Specifications */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 bg-slate-950/60 border border-slate-800 rounded-2xl space-y-3">
              <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                <Palette className="w-4 h-4 text-amber-400" />
                <span>{_t("ui.s1778")}</span>
              </h3>
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between p-2 bg-slate-900 rounded-xl">
                  <span className="text-slate-400">{_t("ui.s0712")}</span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-white">{currentDetails.accentColor}</span>
                    <span className="w-4 h-4 rounded-full border border-white/20" style={{ backgroundColor: currentDetails.accentColor }} />
                  </div>
                </div>
                <div className="flex items-center justify-between p-2 bg-slate-900 rounded-xl">
                  <span className="text-slate-400">{_t("ui.s1698")}</span>
                  <div className="flex items-center gap-1.5">
                    <code className="font-mono font-bold text-amber-300">{currentDetails.couponCode}</code>
                    <button
                      onClick={() => handleCopy(currentDetails.couponCode)}
                      className="p-1 hover:bg-slate-800 rounded text-slate-300"
                    >
                      {copiedCode === currentDetails.couponCode ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
                <div className="p-2 bg-slate-900 rounded-xl">
                  <span className="text-slate-400 block mb-1">{_t("ui.s1576")}</span>
                  <span className="text-amber-300 font-medium">{currentDetails.discountText}</span>
                </div>
              </div>
            </div>

            <div className="p-4 bg-slate-950/60 border border-slate-800 rounded-2xl space-y-3">
              <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                <History className="w-4 h-4 text-emerald-400" />
                <span>{_t("ui.s0514")}</span>
              </h3>
              <p className="text-xs leading-relaxed text-slate-300 bg-slate-900 p-3 rounded-xl border border-slate-800">
                {currentDetails.historicNote}
              </p>
              <div className="space-y-1">
                <span className="text-[11px] text-slate-400 font-bold block">{_t("ui.s1936")}</span>
                <div className="flex flex-wrap gap-1.5">
                  {currentDetails.stickers.map((stk, i) => (
                    <span key={i} className="px-2.5 py-1 bg-slate-800 text-amber-300 rounded-lg text-xs font-medium border border-slate-700">
                      {stk}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Detailed Page-by-Page Integration Study */}
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Layout className="w-4 h-4 text-amber-400" />
              <span>{_t("ui.s0936")}</span>
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              <div className="p-3 bg-slate-950/40 border border-slate-800 rounded-xl space-y-1">
                <div className="font-bold text-amber-400 flex items-center gap-1">
                  <span>{_t("ui.s0027")}</span>
                </div>
                <p className="text-slate-300">{_t("ui.s2048")} {currentDetails.shortName} {_t("ui.s2064")}</p>
              </div>

              <div className="p-3 bg-slate-950/40 border border-slate-800 rounded-xl space-y-1">
                <div className="font-bold text-amber-400 flex items-center gap-1">
                  <span>{_t("ui.s0033")}</span>
                </div>
                <p className="text-slate-300">{_t("ui.s0915")}</p>
              </div>

              <div className="p-3 bg-slate-950/40 border border-slate-800 rounded-xl space-y-1">
                <div className="font-bold text-amber-400 flex items-center gap-1">
                  <span>{_t("ui.s0038")}</span>
                </div>
                <p className="text-slate-300">{_t("ui.s1334")}</p>
              </div>

              <div className="p-3 bg-slate-950/40 border border-slate-800 rounded-xl space-y-1">
                <div className="font-bold text-amber-400 flex items-center gap-1">
                  <span>{_t("ui.s0040")}</span>
                </div>
                <p className="text-slate-300">{_t("ui.s1485")} {currentDetails.shortName} {_t("ui.s2059")}</p>
              </div>

              <div className="p-3 bg-slate-950/40 border border-slate-800 rounded-xl space-y-1">
                <div className="font-bold text-amber-400 flex items-center gap-1">
                  <span>{_t("ui.s0041")}</span>
                </div>
                <p className="text-slate-300">{_t("ui.s0127")} {currentDetails.shortName} {_t("ui.s1341")}</p>
              </div>

              <div className="p-3 bg-slate-950/40 border border-slate-800 rounded-xl space-y-1">
                <div className="font-bold text-amber-400 flex items-center gap-1">
                  <span>{_t("ui.s0042")}</span>
                </div>
                <p className="text-slate-300">{_t("ui.s0916")}</p>
              </div>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="p-4 bg-slate-950 border-t border-slate-800 flex items-center justify-between">
          <div className="text-xs text-slate-400">
            {_t("ui.s1013")}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={closeModal}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-semibold transition-colors"
            >
              {_t("ui.s0282")}
            </button>
            <button
              onClick={handleApplyTheme}
              className="px-5 py-2 bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold rounded-xl text-xs transition-all shadow-lg hover:scale-105 active:scale-95"
            >
              {_t("ui.s0935")}{currentDetails.shortName})
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
