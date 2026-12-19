"use client";

import React from "react";
import { ServiceItem } from "@/types/database";
import { X, CheckCircle2, ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useLanguage } from "@/context/LanguageContext";

interface ServiceDetailModalProps {
  service: ServiceItem | null;
  onClose: () => void;
}

export default function ServiceDetailModal({ service, onClose }: ServiceDetailModalProps) {
  const { t: _t } = useLanguage();
  if (!service) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-200">
      <div className="relative w-full max-w-xl bg-white dark:bg-[#09090B] border border-slate-200 dark:border-white/10 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6 animate-in zoom-in-95 duration-200">
        <button
          onClick={onClose}
          className="absolute top-6 left-6 p-2 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-[#1E1E24] text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors cursor-pointer"
          aria-label={_t("ui.s0282")}
        >
          <X className="w-5 h-5" />
        </button>

        <div className="space-y-2">
          {service.badge && (
            <span
              className={`inline-block px-3 py-1 rounded-full text-xs font-semibold ${
                service.badge === _t("ui.s0455")
                  ? "bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60"
                  : "bg-slate-100 text-slate-700 border border-slate-200 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700"
              }`}
            >
              {service.badge}
            </span>
          )}
          <h3 className="text-2xl font-extrabold text-[#09090B] dark:text-white leading-[1.35]">{service.title}</h3>
          <p className="text-slate-600 dark:text-zinc-400 text-sm leading-relaxed">{service.shortDesc}</p>
        </div>

        <div className="p-4 rounded-2xl bg-slate-50 dark:bg-[#141417] border border-slate-200 dark:border-white/10 text-slate-700 dark:text-zinc-300 text-sm leading-relaxed">
          {service.fullDesc}
        </div>

        <div className="space-y-3">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-400">{_t("ui.s1794")}</h4>
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {service.features.map((feat, idx) => (
              <li key={idx} className="flex items-center gap-2 text-xs text-slate-800 dark:text-zinc-200">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>{feat}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="pt-4 border-t border-slate-200 dark:border-white/10 flex items-center gap-3">
          <Link
            href="/auth"
            onClick={onClose}
            className="flex-1 flex items-center justify-center gap-2 py-3 bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 text-white font-bold text-sm rounded-xl shadow-lg shadow-emerald-500/20"
          >
            <span>{_t("ui.s0429")}</span>
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <button
            onClick={onClose}
            className="px-5 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 hover:text-slate-900 dark:bg-[#1E1E24] dark:text-slate-300 dark:hover:text-white font-semibold text-sm rounded-xl cursor-pointer transition-colors"
          >
            {_t("ui.s0282")}
          </button>
        </div>
      </div>
    </div>
  );
}
