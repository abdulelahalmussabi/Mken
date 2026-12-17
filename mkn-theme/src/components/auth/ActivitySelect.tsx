"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search, X } from "lucide-react";
import {
  SIGNUP_ACTIVITIES,
  filterSignupActivities,
  findSignupActivity,
  type SignupActivityOption,
} from "@/lib/mken/signup-activities";

export interface ActivitySelectProps {
  id?: string;
  value: string;
  onChange: (activityId: string) => void;
  disabled?: boolean;
  placeholder?: string;
  options?: SignupActivityOption[];
  variant?: "default" | "dark";
}

export default function ActivitySelect({
  id,
  value,
  onChange,
  disabled = false,
  placeholder = "اختر نشاط منشأتك الرئيسي...",
  options = SIGNUP_ACTIVITIES,
  variant = "default",
}: ActivitySelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listboxId = useId();

  const selected = useMemo(() => findSignupActivity(value, options), [value, options]);
  const filtered = useMemo(() => filterSignupActivities(query, options), [query, options]);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(0);
    const frame = requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        setQuery("");
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const handleSelect = (optionId: string) => {
    onChange(optionId);
    setOpen(false);
    setQuery("");
  };

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (filtered.length ? (prev + 1) % filtered.length : 0));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) =>
        filtered.length ? (prev - 1 + filtered.length) % filtered.length : 0
      );
    } else if (event.key === "Enter" && filtered.length > 0) {
      event.preventDefault();
      const target = filtered[activeIndex] || filtered[0];
      if (target) handleSelect(target.id);
    }
  };

  const isDark = variant === "dark";
  const triggerClass = isDark
    ? "bg-slate-950 border-slate-800 text-slate-100"
    : "bg-background border-line text-foreground";
  const panelClass = isDark
    ? "bg-slate-950 border-slate-800 text-slate-100"
    : "bg-surface border-line text-foreground";
  const inputClass = isDark
    ? "bg-slate-900 border-slate-800 text-slate-100 placeholder-slate-500"
    : "bg-background border-line text-foreground placeholder-muted";
  const mutedClass = isDark ? "text-slate-400" : "text-muted";
  const hoverClass = isDark ? "hover:bg-slate-800/80" : "hover:bg-surface-2";
  const activeClass = isDark ? "bg-slate-800/90" : "bg-surface-2";

  return (
    <div ref={containerRef} className="relative">
      <button
        id={id}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-haspopup="listbox"
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        className={`w-full px-4 py-3 border rounded-xl text-sm text-right flex items-center justify-between gap-2 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent transition-all disabled:opacity-50 cursor-pointer ${triggerClass}`}
      >
        <span className={`truncate ${selected ? "" : mutedClass}`}>
          {selected ? `${selected.icon ? `${selected.icon} ` : ""}${selected.title}` : placeholder}
        </span>
        <ChevronDown
          className={`w-4 h-4 shrink-0 transition-transform ${mutedClass} ${open ? "rotate-180" : ""}`}
          aria-hidden
        />
      </button>

      {open && (
        <div
          className={`absolute z-50 mt-2 w-full rounded-2xl border shadow-2xl overflow-hidden ${panelClass}`}
        >
          <div className="p-2 border-b border-line/60">
            <div className="relative">
              <Search
                className={`w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none ${mutedClass}`}
                aria-hidden
              />
              <input
                ref={searchInputRef}
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder="ابحث عن نشاطك (مثال: مشغل نسائي، مطعم، عيادة)..."
                aria-label="ابحث عن نوع النشاط التجاري"
                className={`w-full pr-9 pl-8 py-2 text-xs rounded-xl border focus:outline-none focus:ring-2 focus:ring-orange-500 ${inputClass}`}
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="مسح البحث"
                  className={`absolute left-2.5 top-1/2 -translate-y-1/2 cursor-pointer ${mutedClass}`}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <ul
            id={listboxId}
            role="listbox"
            className="max-h-60 overflow-y-auto py-1 divide-y divide-line/20"
          >
            {filtered.map((option, idx) => {
              const isSelected = option.id === value;
              const isHighlighted = idx === activeIndex;
              return (
                <li key={option.id} role="option" aria-selected={isSelected}>
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => handleSelect(option.id)}
                    className={`w-full px-3.5 py-2.5 text-right flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-orange-500/15 text-orange-500 font-bold"
                        : isHighlighted
                          ? activeClass
                          : hoverClass
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      {option.icon && <span className="text-base shrink-0">{option.icon}</span>}
                      <span className="flex flex-col items-start min-w-0">
                        <span className="truncate font-semibold">{option.title}</span>
                        {option.tagline && (
                          <span className={`text-[11px] truncate font-normal ${mutedClass}`}>
                            {option.tagline}
                          </span>
                        )}
                      </span>
                    </span>
                    {isSelected && <Check className="w-4 h-4 shrink-0 text-orange-500" aria-hidden />}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
