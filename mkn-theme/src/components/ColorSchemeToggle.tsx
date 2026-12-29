"use client";

import { Moon, Sun } from "lucide-react";
import { useColorScheme } from "@/context/ColorSchemeContext";
import { useLanguage } from "@/context/LanguageContext";

export function ColorSchemeToggle({
  className = "",
  tightMobile = false,
}: {
  className?: string;
  tightMobile?: boolean;
}) {
  const { t: _t } = useLanguage();
  const { scheme, darkEnabled, toggleScheme } = useColorScheme();

  if (!darkEnabled) return null;

  const dark = scheme === "dark";
  const boxSize = tightMobile ? "w-8 h-9 sm:w-10 sm:h-10" : "w-10 h-10";

  return (
    <button
      type="button"
      onClick={toggleScheme}
      className={`inline-flex shrink-0 items-center justify-center ${boxSize} rounded-xl border border-slate-300 dark:border-emerald-500/40 bg-white dark:bg-emerald-500/10 text-slate-800 dark:text-emerald-400 hover:bg-slate-100 dark:hover:bg-emerald-500/20 shadow-sm transition-colors ${className}`}
      aria-label={dark ? _t("ui.s0997") : _t("ui.s0996")}
      title={dark ? _t("ui.s0554") : _t("ui.s0550")}
    >
      {dark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-800" />}
    </button>
  );
}
