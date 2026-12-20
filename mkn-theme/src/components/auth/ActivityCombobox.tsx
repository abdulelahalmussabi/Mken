"use client";

import React, { useId, useMemo, useState } from "react";
import { useLanguage } from "@/context/LanguageContext";
import {
  filterSignupActivities,
  signupActivityLabel,
  signupActivityOptions,
  type SignupActivity,
} from "@/lib/mken/signup-activities";

type Tone = "surface" | "dark";

const TONE: Record<
  Tone,
  { input: string; list: string; option: string; active: string; hint: string }
> = {
  surface: {
    input: "bg-background border-line text-foreground placeholder:text-muted",
    list: "bg-surface border-line text-foreground shadow-xl",
    option: "hover:bg-orange-500/10",
    active: "bg-orange-500/15",
    hint: "text-muted",
  },
  dark: {
    input: "bg-slate-950 border-slate-800 text-slate-100 placeholder:text-slate-500",
    list: "bg-slate-950 border-slate-800 text-slate-100 shadow-xl",
    option: "hover:bg-orange-500/10",
    active: "bg-orange-500/20",
    hint: "text-slate-400",
  },
};

export default function ActivityCombobox({
  id,
  value,
  onChange,
  onBlur,
  disabled = false,
  includeOther = true,
  allowEmpty = false,
  emptyLabel = "بدون تحديد",
  placeholder = "ابحث عن النشاط أو اختره...",
  tone = "surface",
}: {
  id: string;
  value: string;
  onChange: (activityId: string) => void;
  onBlur?: () => void;
  disabled?: boolean;
  includeOther?: boolean;
  allowEmpty?: boolean;
  emptyLabel?: string;
  placeholder?: string;
  tone?: Tone;
}) {
  const { t: _t } = useLanguage();
  const { dir } = useLanguage();
  const listId = useId();
  const styles = TONE[tone];
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const options = useMemo(() => {
    const catalog = signupActivityOptions(includeOther);
    if (!allowEmpty) return catalog;
    return [{ id: "", title: emptyLabel }, ...catalog];
  }, [allowEmpty, emptyLabel, includeOther]);

  const selected = options.find((option) => option.id === value) || null;
  const filtered = useMemo(() => filterSignupActivities(options, query), [options, query]);
  const shown = open ? query : selected ? signupActivityLabel(selected) : "";

  const choose = (option: SignupActivity) => {
    onChange(option.id);
    setQuery("");
    setOpen(false);
    setActiveIndex(0);
  };

  const close = () => {
    setOpen(false);
    setQuery("");
    onBlur?.();
  };

  return (
    <div
      className="relative"
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) return;
        if (open) close();
      }}
    >
      <input
        id={id}
        dir={dir}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && filtered[activeIndex] ? `${id}-opt-${activeIndex}` : undefined}
        autoComplete="off"
        placeholder={placeholder}
        disabled={disabled}
        value={shown}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
          setActiveIndex(0);
        }}
        onFocus={() => {
          if (disabled) return;
          setQuery("");
          setOpen(true);
          setActiveIndex(0);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setOpen(true);
            setActiveIndex((index) => Math.min(index + 1, Math.max(filtered.length - 1, 0)));
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setActiveIndex((index) => Math.max(index - 1, 0));
          } else if (event.key === "Enter" && open) {
            event.preventDefault();
            const option = filtered[activeIndex];
            if (option) choose(option);
          } else if (event.key === "Escape") {
            event.preventDefault();
            setOpen(false);
            setQuery("");
          }
        }}
        className={`w-full px-4 py-3 border rounded-xl focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-transparent transition-all text-sm text-start ${styles.input}`}
      />
      {open && !disabled && (
        <ul
          id={listId}
          role="listbox"
          className={`absolute z-30 mt-1 max-h-60 w-full overflow-y-auto rounded-xl border py-1 ${styles.list}`}
        >
          {filtered.length === 0 ? (
            <li className={`px-4 py-3 text-xs ${styles.hint}`}>{_t("ui.s1742")}</li>
          ) : (
            filtered.map((option, index) => {
              const selectedOption = option.id === value;
              return (
                <li key={option.id || "empty"} role="presentation">
                  <button
                    id={`${id}-opt-${index}`}
                    type="button"
                    role="option"
                    aria-selected={selectedOption}
                    data-activity-id={option.id || "empty"}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => choose(option)}
                    className={`flex w-full flex-col items-start gap-0.5 px-4 py-2.5 text-start text-sm ${styles.option} ${
                      index === activeIndex || selectedOption ? styles.active : ""
                    }`}
                  >
                    <span>{signupActivityLabel(option)}</span>
                    {option.tagline ? (
                      <span className={`text-[11px] ${styles.hint}`}>{option.tagline}</span>
                    ) : null}
                  </button>
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}
