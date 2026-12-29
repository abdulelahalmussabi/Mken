"use client";

import { Moon, Sun } from "lucide-react";
import { useColorScheme } from "@/context/ColorSchemeContext";
import { useLanguage } from "@/context/LanguageContext";

export function ColorSchemeToggle({
  className = "",
  variant = "default",
}: {
  className?: string;
  variant?: "default" | "overlay";
}) {
  const { t: _t } = useLanguage();
  const { scheme, darkEnabled, toggleScheme } = useColorScheme();

  if (!darkEnabled) return null;

  const dark = scheme === "dark";
  const isOverlay = variant === "overlay";
  const surfaceClasses = isOverlay
    ? "border-white/30 bg-slate-950/55 text-white hover:bg-slate-950/75 hover:border-white/50 backdrop-blur-md shadow-[0_2px_8px_rgba(0,0,0,0.35)] cursor-pointer"
    : "border-slate-300 dark:border-emerald-500/40 bg-white dark:bg-emerald-500/10 text-slate-800 dark:text-emerald-400 hover:bg-slate-100 dark:hover:bg-emerald-500/20 shadow-sm";

  return (
    <button
      type="button"
      onClick={toggleScheme}
      className={`inline-flex shrink-0 items-center justify-center w-10 h-10 rounded-xl border transition-colors ${surfaceClasses} ${className}`}
      aria-label={dark ? _t("ui.s0997") : _t("ui.s0996")}
      title={dark ? _t("ui.s0554") : _t("ui.s0550")}
    >
      {dark ? (
        <Sun className={`w-4 h-4 ${isOverlay ? "text-amber-300" : "text-amber-400"}`} aria-hidden="true" />
      ) : (
        <Moon className={`w-4 h-4 ${isOverlay ? "text-white" : "text-slate-800"}`} aria-hidden="true" />
      )}
    </button>
  );
}
