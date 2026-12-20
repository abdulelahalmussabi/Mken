"use client";

import dynamic from "next/dynamic";
import { MapPin } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";

const MagicPreviewForm = dynamic(() => import("@/components/MagicPreviewForm"), {
  loading: () => <div className="h-64 rounded-2xl bg-white/5" aria-hidden />,
});

export function HomePreviewCard() {
  const { t: _t } = useLanguage();
  return (
    <div className="relative mx-auto max-w-md specular-glass-dark rounded-3xl p-6 shadow-2xl space-y-4">
      <div className="flex items-center justify-between pb-3 border-b border-white/10">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-300 flex items-center justify-center border border-emerald-500/30">
            <MapPin className="w-6 h-6" aria-hidden />
          </div>
          <div>
            <p className="font-bold text-sm text-white">{_t("ui.s1506")}</p>
            <p className="text-xs text-zinc-300">{_t("ui.s0844")}</p>
          </div>
        </div>
        <span className="px-2.5 py-1 bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 rounded-full text-xs font-extrabold">
          PDPL
        </span>
      </div>
      <MagicPreviewForm compact />
    </div>
  );
}
