"use client";

import React from "react";
import { Clock, Plus, RotateCcw, Trash2 } from "lucide-react";
import {
  DAY_KEYS,
  formatWorkingHoursRows,
  hasAnyConfiguredHours,
  resolveShiftsForDay,
  type DayKey,
  type TenantWorkingHoursConfig,
  type WorkingShift,
} from "@/lib/mken/booking-slots";
import { useLanguage } from "@/context/LanguageContext";
import type { TranslationKey } from "@/lib/i18n";

type WeekScheduleMap = Record<DayKey, WorkingShift[]>;

const DEFAULT_SHIFT: WorkingShift = { start: "09:00", end: "17:00" };
const DEFAULT_SECOND_SHIFT: WorkingShift = { start: "16:00", end: "22:00" };

function buildWeekMap(wh?: TenantWorkingHoursConfig | null): WeekScheduleMap {
  const configured = hasAnyConfiguredHours(wh);
  const map = {} as WeekScheduleMap;
  for (const day of DAY_KEYS) {
    if (!configured) {
      map[day] = day === "friday" ? [] : [{ start: "09:00", end: "21:00" }];
      continue;
    }
    const resolved = resolveShiftsForDay(wh, day);
    map[day] = resolved.closed ? [] : resolved.shifts.map((s) => ({ ...s }));
  }
  return map;
}

function toWorkingHoursConfig(week: WeekScheduleMap): TenantWorkingHoursConfig {
  const days: Partial<Record<DayKey, WorkingShift[]>> = {};
  for (const day of DAY_KEYS) {
    days[day] = week[day].map((s) => ({ start: s.start, end: s.end }));
  }
  return {
    days,
    ...(week.friday.length === 0 ? { friday: { closed: true } } : {}),
  };
}

function buildPresetSunThu(): TenantWorkingHoursConfig {
  return {
    days: {
      sunday: [{ start: "09:00", end: "17:00" }],
      monday: [{ start: "09:00", end: "17:00" }],
      tuesday: [{ start: "09:00", end: "17:00" }],
      wednesday: [{ start: "09:00", end: "17:00" }],
      thursday: [{ start: "09:00", end: "17:00" }],
      friday: [],
      saturday: [],
    },
    friday: { closed: true },
  };
}

function buildPresetSatThu(): TenantWorkingHoursConfig {
  return {
    days: {
      sunday: [{ start: "09:00", end: "22:00" }],
      monday: [{ start: "09:00", end: "22:00" }],
      tuesday: [{ start: "09:00", end: "22:00" }],
      wednesday: [{ start: "09:00", end: "22:00" }],
      thursday: [{ start: "09:00", end: "22:00" }],
      friday: [],
      saturday: [{ start: "09:00", end: "22:00" }],
    },
    friday: { closed: true },
  };
}

function buildPresetDaily(): TenantWorkingHoursConfig {
  return {
    days: {
      sunday: [{ start: "09:00", end: "23:00" }],
      monday: [{ start: "09:00", end: "23:00" }],
      tuesday: [{ start: "09:00", end: "23:00" }],
      wednesday: [{ start: "09:00", end: "23:00" }],
      thursday: [{ start: "09:00", end: "23:00" }],
      friday: [{ start: "09:00", end: "23:00" }],
      saturday: [{ start: "09:00", end: "23:00" }],
    },
  };
}

export interface WorkingHoursEditorProps {
  value: TenantWorkingHoursConfig | undefined;
  onChange: (next: TenantWorkingHoursConfig | undefined) => void;
  bookingEnabled?: boolean;
  onBookingEnabledChange?: (next: boolean) => void;
  showOpenStatus?: boolean | null;
  effectiveShowOpenStatus?: boolean;
  isLodging?: boolean;
  onShowOpenStatusChange?: (next: boolean | null) => void;
  disabled?: boolean;
}

export function WorkingHoursEditor({
  value,
  onChange,
  bookingEnabled = true,
  onBookingEnabledChange,
  showOpenStatus,
  effectiveShowOpenStatus,
  isLodging = false,
  onShowOpenStatusChange,
  disabled,
}: WorkingHoursEditorProps) {
  const { locale, t } = useLanguage();
  const isConfigured = hasAnyConfiguredHours(value);
  const week = buildWeekMap(value);
  const previewRows = isConfigured ? formatWorkingHoursRows(value, locale) : [];
  const hasExplicitOpenStatus = typeof showOpenStatus === "boolean";
  const resolvedShowOpenStatus =
    typeof showOpenStatus === "boolean"
      ? showOpenStatus
      : typeof effectiveShowOpenStatus === "boolean"
        ? effectiveShowOpenStatus
        : !isLodging;
  const openStatusStateLabel = hasExplicitOpenStatus
    ? resolvedShowOpenStatus
      ? t("admin.settings.showOpenStatusOn")
      : t("admin.settings.showOpenStatusOff")
    : resolvedShowOpenStatus
      ? t("admin.settings.showOpenStatusDefaultOn")
      : t("admin.settings.showOpenStatusDefaultOff");

  const commitWeek = (updater: (current: WeekScheduleMap) => WeekScheduleMap) => {
    const nextWeek = updater(buildWeekMap(value));
    onChange(toWorkingHoursConfig(nextWeek));
  };

  const toggleDay = (day: DayKey) => {
    commitWeek((current) => ({
      ...current,
      [day]: current[day].length > 0 ? [] : [{ ...DEFAULT_SHIFT }],
    }));
  };

  const updateShift = (day: DayKey, idx: number, field: "start" | "end", nextVal: string) => {
    commitWeek((current) => {
      const nextShifts = current[day].map((s, i) => (i === idx ? { ...s, [field]: nextVal } : s));
      return { ...current, [day]: nextShifts };
    });
  };

  const addSecondShift = (day: DayKey) => {
    commitWeek((current) => {
      if (current[day].length >= 2) return current;
      const firstEnd = current[day][0]?.end;
      const secondStart = firstEnd && firstEnd < "16:00" ? "16:00" : DEFAULT_SECOND_SHIFT.start;
      return {
        ...current,
        [day]: [...current[day], { start: secondStart, end: DEFAULT_SECOND_SHIFT.end }],
      };
    });
  };

  const removeShift = (day: DayKey, idx: number) => {
    commitWeek((current) => ({
      ...current,
      [day]: current[day].filter((_, i) => i !== idx),
    }));
  };

  return (
    <section className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-lg space-y-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="space-y-0.5">
          <h2 className="text-sm font-bold text-slate-200 flex items-center gap-2">
            <Clock className="w-4 h-4 text-amber-400" />
            <span>{t("admin.settings.workingHoursSection")}</span>
          </h2>
          <p className="text-xs text-slate-400">{t("admin.settings.workingHoursDesc")}</p>
        </div>
        {isConfigured && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChange(undefined)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-bold transition-colors disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{t("admin.settings.workingHoursClear")}</span>
          </button>
        )}
      </div>

      {/* Storefront booking enabled toggle */}
      {onBookingEnabledChange && (
        <div className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-2">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                role="switch"
                aria-checked={bookingEnabled}
                aria-label={t("admin.settings.bookingEnabledLabel")}
                disabled={disabled}
                onClick={() => onBookingEnabledChange(!bookingEnabled)}
                className={`relative w-11 h-6 rounded-full transition-colors disabled:opacity-50 shrink-0 cursor-pointer ${
                  bookingEnabled ? "bg-emerald-500/80" : "bg-slate-700"
                }`}
              >
                <span
                  className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${
                    bookingEnabled ? "start-0.5" : "start-5"
                  }`}
                />
              </button>
              <span className="text-xs sm:text-sm font-bold text-slate-100">
                {t("admin.settings.bookingEnabledLabel")}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span
                className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                  bookingEnabled
                    ? "bg-emerald-500/15 text-emerald-300"
                    : "bg-slate-800 text-slate-300"
                }`}
              >
                {bookingEnabled
                  ? t("admin.settings.bookingEnabledOn")
                  : t("admin.settings.bookingEnabledOff")}
              </span>
            </div>
          </div>
          <p className="text-[11px] text-slate-400 leading-relaxed">
            {t("admin.settings.bookingEnabledHint")}
          </p>
        </div>
      )}

      {/* Live Open/Closed status badge visibility toggle */}
      {onShowOpenStatusChange && (
        <div className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-2">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                role="switch"
                aria-checked={resolvedShowOpenStatus}
                aria-label={t("admin.settings.showOpenStatusLabel")}
                disabled={disabled}
                onClick={() => onShowOpenStatusChange(!resolvedShowOpenStatus)}
                className={`relative w-11 h-6 rounded-full transition-colors disabled:opacity-50 shrink-0 cursor-pointer ${
                  resolvedShowOpenStatus ? "bg-emerald-500/80" : "bg-slate-700"
                }`}
              >
                <span
                  className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${
                    resolvedShowOpenStatus ? "start-0.5" : "start-5"
                  }`}
                />
              </button>
              <span className="text-xs sm:text-sm font-bold text-slate-100">
                {t("admin.settings.showOpenStatusLabel")}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span
                className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                  resolvedShowOpenStatus
                    ? "bg-emerald-500/15 text-emerald-300"
                    : "bg-slate-800 text-slate-300"
                }`}
              >
                {openStatusStateLabel}
              </span>
              {hasExplicitOpenStatus && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onShowOpenStatusChange(null)}
                  className="text-[11px] font-bold text-amber-300 hover:text-amber-200 underline disabled:opacity-50 cursor-pointer"
                >
                  {t("admin.settings.showOpenStatusResetDefault")}
                </button>
              )}
            </div>
          </div>
          <p className="text-[11px] text-slate-400 leading-relaxed">
            {t("admin.settings.showOpenStatusHint")}
          </p>
        </div>
      )}

      {/* Quick Presets */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange(buildPresetSunThu())}
          className="px-3 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
        >
          {t("admin.settings.workingHoursPresetSunThu")}
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange(buildPresetSatThu())}
          className="px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
        >
          {t("admin.settings.workingHoursPresetSatThu")}
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange(buildPresetDaily())}
          className="px-3 py-1.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/30 text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
        >
          {t("admin.settings.workingHoursPresetDaily")}
        </button>
      </div>

      {!isConfigured && (
        <p className="text-xs text-slate-400 bg-slate-950/50 border border-slate-800 rounded-xl px-3.5 py-2.5">
          {t("admin.settings.workingHoursUnsetNote")}
        </p>
      )}

      {/* 7-day weekly rows */}
      <div className="space-y-2">
        {DAY_KEYS.map((day) => {
          const shifts = week[day];
          const isOpen = shifts.length > 0;
          const dayLabel = t(`admin.settings.day.${day}` as TranslationKey);

          return (
            <div
              key={day}
              className={`p-3 rounded-2xl border transition-colors ${
                isOpen
                  ? "bg-slate-950/60 border-slate-700/80"
                  : "bg-slate-950/30 border-slate-800/80 opacity-80"
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-[140px]">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isOpen}
                    aria-label={dayLabel}
                    disabled={disabled}
                    onClick={() => toggleDay(day)}
                    className={`relative w-11 h-6 rounded-full transition-colors disabled:opacity-50 shrink-0 ${
                      isOpen ? "bg-emerald-500/80" : "bg-slate-700"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${
                        isOpen ? "start-0.5" : "start-5"
                      }`}
                    />
                  </button>
                  <span className="text-xs font-extrabold text-slate-100">{dayLabel}</span>
                  <span
                    className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                      isOpen
                        ? "bg-emerald-500/15 text-emerald-300"
                        : "bg-rose-500/15 text-rose-300"
                    }`}
                  >
                    {isOpen ? t("admin.settings.workingHoursOpen") : t("admin.settings.workingHoursClosed")}
                  </span>
                </div>

                {isOpen && (
                  <div className="flex-1 flex flex-col gap-2">
                    {shifts.slice(0, 2).map((shift, idx) => (
                      <div key={idx} className="flex items-center gap-2 flex-wrap">
                        <span className="text-[11px] text-slate-400">
                          {t("admin.settings.workingHoursFrom")}
                        </span>
                        <input
                          type="time"
                          disabled={disabled}
                          value={shift.start}
                          onChange={(e) => updateShift(day, idx, "start", e.target.value)}
                          dir="ltr"
                          className="px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-xl text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                        />
                        <span className="text-[11px] text-slate-400">
                          {t("admin.settings.workingHoursTo")}
                        </span>
                        <input
                          type="time"
                          disabled={disabled}
                          value={shift.end}
                          onChange={(e) => updateShift(day, idx, "end", e.target.value)}
                          dir="ltr"
                          className="px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-xl text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                        />
                        {idx === 0 && shifts.length < 2 && (
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={() => addSecondShift(day)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 text-[11px] font-bold transition-colors disabled:opacity-50"
                          >
                            <Plus className="w-3 h-3" />
                            <span>{t("admin.settings.workingHoursAddShift")}</span>
                          </button>
                        )}
                        {idx > 0 && (
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={() => removeShift(day, idx)}
                            title={t("admin.settings.workingHoursRemoveShift")}
                            aria-label={t("admin.settings.workingHoursRemoveShift")}
                            className="p-1.5 rounded-lg hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 transition-colors disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Live Preview */}
      {previewRows.length > 0 && (
        <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-2">
          <p className="text-[11px] font-bold text-slate-400">{t("admin.settings.workingHoursPreview")}</p>
          <div className="space-y-1.5 text-xs">
            {previewRows.map((row) => (
              <div key={row.daysLabel} className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-200">{row.daysLabel}</span>
                <span className={row.closed ? "font-bold text-rose-400" : "font-bold text-emerald-300"}>
                  {row.hoursLabel}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
