"use client";

import { useEffect, useLayoutEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { useOptionalColorScheme } from "@/context/ColorSchemeContext";
import { useLanguage } from "@/context/LanguageContext";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export function ColorSchemeToggle({
  className = "",
  tightMobile = false,
  overlay = false,
}: {
  className?: string;
  tightMobile?: boolean;
  overlay?: boolean;
}) {
  const { t: _t } = useLanguage();
  const colorScheme = useOptionalColorScheme();
  const [mounted, setMounted] = useState(false);

  useIsomorphicLayoutEffect(() => {
    setMounted(true);
  }, []);

  if (!colorScheme) return null;

  const isDarkAllowed = mounted ? colorScheme.darkEnabled : colorScheme.ssrDarkEnabled;
  if (!isDarkAllowed) return null;

  const displayScheme = mounted ? colorScheme.scheme : colorScheme.ssrScheme;
  const dark = displayScheme === "dark";
  const boxSize = tightMobile ? "w-8 h-9 sm:w-10 sm:h-10" : "w-10 h-10";
  const surfaceClasses = overlay
    ? "border-white/40 bg-black/30 hover:bg-black/45 text-white shadow-[0_1px_4px_rgba(0,0,0,0.35)] backdrop-blur-md"
    : "border-slate-300 dark:border-emerald-500/40 bg-white dark:bg-emerald-500/10 text-slate-800 dark:text-emerald-400 hover:bg-slate-100 dark:hover:bg-emerald-500/20 shadow-sm";

  return (
    <button
      type="button"
      onClick={colorScheme.toggleScheme}
      data-scheme-display={displayScheme}
      className={`inline-flex shrink-0 items-center justify-center ${boxSize} rounded-xl border transition-colors cursor-pointer ${surfaceClasses} ${className}`}
      aria-label={dark ? _t("ui.s0997") : _t("ui.s0996")}
      title={dark ? _t("ui.s0554") : _t("ui.s0550")}
    >
      {dark ? (
        <Sun className={`w-4 h-4 ${overlay ? "text-amber-300" : "text-amber-400"}`} />
      ) : (
        <Moon className={`w-4 h-4 ${overlay ? "text-white" : "text-slate-800 dark:text-slate-200"}`} />
      )}
    </button>
  );
}
