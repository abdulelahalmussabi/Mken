"use client";

import React, { useEffect } from "react";
import { useLanguage } from "@/context/LanguageContext";

export default function SubscriberError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const { t: _t } = useLanguage();
  useEffect(() => {
    console.error("Subscriber page error:", error);
  }, [error]);

  return (
    <div className="min-h-screen bg-theme-main text-foreground flex flex-col items-center justify-center p-6 text-center space-y-4">
      <div className="w-16 h-16 rounded-full bg-rose-500/10 border border-rose-500/30 flex items-center justify-center text-rose-600 dark:text-rose-400 text-2xl font-bold">
        ⚠️
      </div>
      <h2 className="text-2xl font-bold text-rose-600 dark:text-rose-400">{_t("ui.s1245")}</h2>
      <p className="text-muted text-sm max-w-md">
        {error?.message || _t("ui.s1568")}
      </p>
      <button
        onClick={reset}
        className="px-6 py-3 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-slate-950 font-extrabold text-sm rounded-xl shadow-lg transition-all cursor-pointer"
      >
        {_t("ui.s0269")}
      </button>
    </div>
  );
}
