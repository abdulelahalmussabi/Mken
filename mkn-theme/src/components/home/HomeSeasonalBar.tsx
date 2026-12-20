"use client";

import { useState } from "react";
import { Check, Copy, Gift, Sparkles } from "lucide-react";
import { useOccasion, type OccasionId } from "@/context/OccasionContext";
import { useLanguage } from "@/context/LanguageContext";

const seasonalTabs = [
  { id: "none" as OccasionId, labelKey: "system.occasion.tab.none" as const, icon: "✨" },
  { id: "founding_day" as OccasionId, labelKey: "system.occasion.tab.founding_day" as const, icon: "🐎" },
  { id: "national_day" as OccasionId, labelKey: "system.occasion.tab.national_day" as const, icon: "🇸🇦" },
  { id: "ramadan" as OccasionId, labelKey: "system.occasion.tab.ramadan" as const, icon: "🌙" },
];

export function HomeSeasonalBar() {
  const { t: _t } = useLanguage();
  const { activeOccasion, occasionDetails, openModal, copyCoupon, setOccasion } = useOccasion();
  const [copiedCode, setCopiedCode] = useState(false);

  return (
    <div className="space-y-4">
      <div className="inline-flex items-center gap-1.5 p-1.5 bg-[#141417]/90 border border-white/10 rounded-2xl shadow-2xl backdrop-blur-2xl max-w-full overflow-x-auto">
        {seasonalTabs.map((tab) => {
          const isActive =
            activeOccasion === tab.id ||
            (tab.id === "ramadan" &&
              (activeOccasion === "ramadan" || activeOccasion === "eid_fitr" || activeOccasion === "eid_adha"));
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setOccasion(tab.id)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer shrink-0 ${
                isActive ? "bg-emerald-600 text-white" : "text-zinc-300 hover:text-white"
              }`}
            >
              <span className="me-1">{tab.icon}</span>
              {_t(tab.labelKey)}
            </button>
          );
        })}
      </div>

      {activeOccasion !== "none" ? (
        <div className={`p-4 rounded-2xl border flex flex-col sm:flex-row items-center justify-between gap-3 ${occasionDetails.badgeBg}`}>
          <div className="flex items-center gap-3 text-start">
            <Gift className="w-5 h-5 text-amber-200" />
            <div>
              <div className="text-xs font-bold text-white">{_t("ui.s1570")} {occasionDetails.shortName}</div>
              <div className="text-xs text-zinc-100">{occasionDetails.discountText}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              copyCoupon(occasionDetails.couponCode);
              setCopiedCode(true);
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold bg-slate-950 text-amber-100 border border-white/20"
          >
            <code>{occasionDetails.couponCode}</code>
            {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
        </div>
      ) : null}

      <button
        type="button"
        onClick={openModal}
        className="inline-flex items-center justify-center gap-2 px-6 py-4 bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 rounded-2xl text-white text-sm font-bold cursor-pointer"
      >
        <Sparkles className="w-4 h-4 text-emerald-300" />
        {_t("ui.s1354")}
      </button>
    </div>
  );
}
