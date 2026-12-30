"use client";

import React, { useRef } from "react";
import { Calendar } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import {
  formatLocalizedGregorianDate,
  formatNumericGregorianDate,
  getLocalizedDatePlaceholder,
} from "@/lib/i18n/date-display";

export interface LocalizedDateInputProps {
  id?: string;
  name?: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  disabled?: boolean;
  min?: string;
  max?: string;
  placeholder?: string;
  "aria-label"?: string;
  className?: string;
  locale?: "ar" | "en";
  /** Display style for the overlay text: default localized month name, or numeric dd/mm/yyyy. */
  displayFormat?: "localized" | "numeric";
}

export function LocalizedDateInput({
  id,
  name,
  value,
  onChange,
  required,
  disabled,
  min,
  max,
  placeholder,
  "aria-label": ariaLabel,
  className = "w-full px-4 py-3 bg-background border border-line rounded-xl text-sm text-foreground",
  locale: localeOverride,
  displayFormat = "localized",
}: LocalizedDateInputProps) {
  const { locale: contextLocale } = useLanguage();
  const locale = localeOverride || contextLocale;
  const inputRef = useRef<HTMLInputElement>(null);

  const formatted =
    displayFormat === "numeric"
      ? formatNumericGregorianDate(value)
      : formatLocalizedGregorianDate(value, locale);
  const placeholderText = placeholder || getLocalizedDatePlaceholder(locale);

  const openPicker = () => {
    if (disabled) return;
    try {
      inputRef.current?.showPicker?.();
    } catch {
      // Native input click/touch handles picker activation when showPicker is unsupported
    }
  };

  return (
    <span
      onClick={openPicker}
      className={`relative flex items-center justify-between gap-2 select-none transition-colors focus-within:outline-none focus-within:border-amber-500 focus-within:ring-2 focus-within:ring-amber-500/30 ${
        disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"
      } ${className}`}
    >
      <span
        dir={displayFormat === "numeric" && formatted ? "ltr" : undefined}
        className={`pointer-events-none truncate ${
          formatted ? "font-medium" : "opacity-60"
        }`}
      >
        {formatted || placeholderText}
      </span>
      <Calendar className="w-4 h-4 shrink-0 opacity-70 pointer-events-none" aria-hidden="true" />
      <input
        ref={inputRef}
        id={id}
        name={name}
        type="date"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required={required}
        disabled={disabled}
        min={min}
        max={max}
        aria-label={ariaLabel || (!id ? placeholderText : undefined)}
        className={`absolute inset-0 w-full h-full opacity-0 ${
          disabled ? "cursor-not-allowed" : "cursor-pointer"
        }`}
      />
    </span>
  );
}

export default LocalizedDateInput;
