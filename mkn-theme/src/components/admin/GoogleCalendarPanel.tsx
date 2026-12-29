"use client";

import React from "react";
import {
  AlertTriangle,
  Calendar,
  ExternalLink,
  Link2,
  RefreshCw,
  ShieldCheck,
  Unlink,
  X,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import type { CalendarStaff } from "@/lib/calendar/types";
import type {
  GcalCalendarView,
  GcalConnectionStatus,
  GcalConnectionView,
  GcalEventView,
} from "@/lib/calendar/google-calendar-sync";

interface GoogleCalendarPanelProps {
  migrationPending: boolean;
  oauthConfigured: boolean;
  connections: GcalConnectionView[];
  calendars: GcalCalendarView[];
  staff: CalendarStaff[];
  busy: boolean;
  onConnect: (staffId: string | null) => void;
  onToggleCalendar: (
    connectionId: string,
    calendar: GcalCalendarView,
    patch: { isSelected?: boolean; blockPublicAvailability?: boolean }
  ) => void;
  onSyncNow: (target?: { connectionId?: string; calendarId?: string }) => void;
  onDisconnect: (connectionId: string) => void;
}

function statusBadgeClass(status: GcalConnectionStatus): string {
  if (status === "active") {
    return "bg-emerald-500/15 border-emerald-500/40 text-emerald-200";
  }
  if (status === "reconnect_required") {
    return "bg-amber-500/15 border-amber-500/40 text-amber-200";
  }
  if (status === "error") {
    return "bg-rose-500/15 border-rose-500/40 text-rose-200";
  }
  return "bg-slate-700/40 border-slate-600 text-slate-300";
}

function formatSyncTimestamp(iso: string | null, locale: string): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleString(locale === "en" ? "en-SA" : "ar-SA-u-nu-latn", {
      timeZone: "Asia/Riyadh",
      dateStyle: "short",
      timeStyle: "short",
    });
  } catch {
    return iso;
  }
}

export function GoogleCalendarPanel({
  migrationPending,
  oauthConfigured,
  connections,
  calendars,
  staff,
  busy,
  onConnect,
  onToggleCalendar,
  onSyncNow,
  onDisconnect,
}: GoogleCalendarPanelProps) {
  const { t, locale } = useLanguage();

  const ownerConnection = connections.find((c) => !c.staffId) || null;
  const connectedStaffIds = new Set(
    connections.map((c) => c.staffId).filter((id): id is string => Boolean(id))
  );
  const needsReconnect = connections.some((c) => c.status === "reconnect_required");
  const canConnect = !migrationPending && oauthConfigured && !busy;

  return (
    <div className="space-y-4">
      {/* Header card */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 max-w-2xl">
          <div className="flex items-center gap-2">
            <Calendar className="w-5 h-5 text-violet-400" />
            <h2 className="font-semibold text-base text-slate-100">
              {t("admin.calendar.google.title")}
            </h2>
            <span className="px-2 py-0.5 rounded-full text-[11px] border border-violet-500/40 bg-violet-500/15 text-violet-200">
              {t("admin.calendar.google.readOnlyTag")}
            </span>
          </div>
          <p className="text-xs text-slate-400">{t("admin.calendar.google.subtitle")}</p>
        </div>

        {connections.length > 0 && !migrationPending && (
          <button
            type="button"
            disabled={busy || !oauthConfigured}
            onClick={() => onSyncNow()}
            className="px-3.5 py-2 rounded-xl bg-violet-500 hover:bg-violet-400 disabled:opacity-50 text-slate-950 font-semibold text-xs flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? "animate-spin" : ""}`} />
            {t("admin.calendar.google.syncAll")}
          </button>
        )}
      </div>

      {/* Migration Pending Notice */}
      {migrationPending && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs">
            <div className="font-semibold text-amber-200">
              {t("admin.calendar.google.migrationPendingTitle")}
            </div>
            <p className="text-amber-100/80">{t("admin.calendar.google.migrationPendingDesc")}</p>
          </div>
        </div>
      )}

      {/* OAuth Env Missing Notice */}
      {!migrationPending && !oauthConfigured && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs">
            <div className="font-semibold text-amber-200">
              {t("admin.calendar.google.oauthMissingTitle")}
            </div>
            <p className="text-amber-100/80">{t("admin.calendar.google.oauthMissingDesc")}</p>
          </div>
        </div>
      )}

      {/* Reconnect Required Banner */}
      {needsReconnect && (
        <div className="rounded-2xl border border-amber-500/50 bg-amber-500/15 p-3.5 flex items-center gap-2.5 text-xs text-amber-100">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
          <span>{t("admin.calendar.google.reconnectBanner")}</span>
        </div>
      )}

      {/* Connect Owner or Staff Calendars */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
        <h3 className="font-semibold text-sm text-slate-100">
          {t("admin.calendar.google.connectSectionHeading")}
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {/* Owner / Firm-level calendar card */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 flex items-center justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <div className="font-semibold text-sm text-slate-100">
                {t("admin.calendar.google.ownerCalendar")}
              </div>
              <div className="text-[11px] text-slate-400">
                {t("admin.calendar.google.ownerCalendarDesc")}
              </div>
            </div>
            {ownerConnection ? (
              <span className="px-2.5 py-1 rounded-full text-[11px] border border-emerald-500/40 bg-emerald-500/15 text-emerald-200 shrink-0">
                {t("admin.calendar.google.alreadyConnected")}
              </span>
            ) : (
              <button
                type="button"
                disabled={!canConnect}
                onClick={() => onConnect(null)}
                className="px-3 py-1.5 rounded-xl bg-violet-500 hover:bg-violet-400 disabled:opacity-40 text-slate-950 font-semibold text-xs flex items-center gap-1.5 shrink-0"
              >
                <Link2 className="w-3.5 h-3.5" />
                {t("admin.calendar.google.connectOwner")}
              </button>
            )}
          </div>

          {/* Per-staff / lawyer cards */}
          {staff.length === 0 ? (
            <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-3.5 text-xs text-slate-400 flex items-center">
              {t("admin.calendar.google.noStaffYet")}
            </div>
          ) : (
            staff.map((member) => {
              const isConnected = connectedStaffIds.has(member.id);
              return (
                <div
                  key={member.id}
                  className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 flex items-center justify-between gap-3"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: member.color }}
                      />
                      <span className="font-semibold text-sm text-slate-100 truncate">
                        {member.name}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {t("admin.calendar.google.staffCalendarDesc")}
                    </div>
                  </div>
                  {isConnected ? (
                    <span className="px-2.5 py-1 rounded-full text-[11px] border border-emerald-500/40 bg-emerald-500/15 text-emerald-200 shrink-0">
                      {t("admin.calendar.google.alreadyConnected")}
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={!canConnect}
                      onClick={() => onConnect(member.id)}
                      className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 disabled:opacity-40 text-slate-100 font-semibold text-xs flex items-center gap-1.5 shrink-0"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      {t("admin.calendar.google.connectStaff")}
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Connected Accounts & Per-Calendar Selection */}
      {connections.length > 0 && (
        <div className="space-y-3">
          <h3 className="font-semibold text-sm text-slate-100">
            {t("admin.calendar.google.connectionsHeading", { count: connections.length })}
          </h3>

          {connections.map((conn) => {
            const connCals = calendars.filter((c) => c.connectionId === conn.id);
            const statusKey =
              conn.status === "reconnect_required"
                ? "admin.calendar.google.status.reconnect_required"
                : conn.status === "error"
                  ? "admin.calendar.google.status.error"
                  : conn.status === "disconnected"
                    ? "admin.calendar.google.status.disconnected"
                    : "admin.calendar.google.status.active";
            const formattedSync = conn.lastSyncAt
              ? t("admin.calendar.google.lastSync", {
                  time: formatSyncTimestamp(conn.lastSyncAt, locale),
                })
              : t("admin.calendar.google.neverSynced");

            return (
              <div
                key={conn.id}
                className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-sm text-slate-100">
                        {conn.staffName || t("admin.calendar.google.ownerCalendar")}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full border text-[11px] ${statusBadgeClass(conn.status)}`}
                      >
                        {t(statusKey)}
                      </span>
                    </div>
                    <div className="text-xs text-slate-400 flex flex-wrap items-center gap-2">
                      {conn.googleEmail && <span className="font-mono">{conn.googleEmail}</span>}
                      <span>•</span>
                      <span>{formattedSync}</span>
                    </div>
                    {conn.lastError && (
                      <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-2.5 py-1.5 mt-1">
                        {conn.lastError}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {(conn.status === "reconnect_required" || conn.status === "error") && (
                      <button
                        type="button"
                        disabled={!canConnect}
                        onClick={() => onConnect(conn.staffId)}
                        className="px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-slate-950 font-semibold text-xs flex items-center gap-1.5"
                      >
                        <Link2 className="w-3.5 h-3.5" />
                        {t("admin.calendar.google.reconnect")}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy || !oauthConfigured}
                      onClick={() => onSyncNow({ connectionId: conn.id })}
                      className="px-3 py-1.5 rounded-xl bg-sky-500/20 border border-sky-500/40 hover:bg-sky-500/30 disabled:opacity-50 text-sky-200 text-xs flex items-center gap-1.5"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${busy ? "animate-spin" : ""}`} />
                      {t("admin.calendar.google.syncNow")}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onDisconnect(conn.id)}
                      className="px-3 py-1.5 rounded-xl bg-rose-500/15 border border-rose-500/40 hover:bg-rose-500/25 disabled:opacity-50 text-rose-200 text-xs flex items-center gap-1.5"
                    >
                      <Unlink className="w-3.5 h-3.5" />
                      {t("admin.calendar.google.disconnect")}
                    </button>
                  </div>
                </div>

                {/* Calendars list */}
                {connCals.length === 0 ? (
                  <div className="text-xs text-slate-400">
                    {t("admin.calendar.google.noCalendars")}
                  </div>
                ) : (
                  <div className="divide-y divide-slate-800/80">
                    {connCals.map((cal) => (
                      <div
                        key={cal.id}
                        className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-slate-100">
                              {cal.summary || cal.googleCalendarId}
                            </span>
                            {cal.isPrimary && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] bg-violet-500/15 border border-violet-500/40 text-violet-200">
                                {t("admin.calendar.google.primaryBadge")}
                              </span>
                            )}
                            {cal.pushEnabled && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] bg-emerald-500/15 border border-emerald-500/30 text-emerald-200 flex items-center gap-1">
                                <ShieldCheck className="w-3 h-3" />
                                {t("admin.calendar.google.pushActive")}
                              </span>
                            )}
                          </div>
                          {cal.lastError && (
                            <div className="text-[11px] text-rose-300">{cal.lastError}</div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-4">
                          <label className="inline-flex items-center gap-1.5 text-slate-200 cursor-pointer">
                            <input
                              type="checkbox"
                              disabled={busy}
                              checked={cal.isSelected}
                              onChange={(e) =>
                                onToggleCalendar(conn.id, cal, { isSelected: e.target.checked })
                              }
                            />
                            <span>{t("admin.calendar.google.syncCalendarToggle")}</span>
                          </label>
                          <label className="inline-flex items-center gap-1.5 text-slate-200 cursor-pointer">
                            <input
                              type="checkbox"
                              disabled={busy || !cal.isSelected}
                              checked={cal.blockPublicAvailability}
                              onChange={(e) =>
                                onToggleCalendar(conn.id, cal, {
                                  blockPublicAvailability: e.target.checked,
                                })
                              }
                            />
                            <span className={!cal.isSelected ? "text-slate-500" : ""}>
                              {t("admin.calendar.google.blockBookingToggle")}
                            </span>
                          </label>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="text-[11px] text-slate-500 pt-1">
                  {t("admin.calendar.google.disconnectHint")}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

interface GoogleEventDetailModalProps {
  event: GcalEventView;
  hasOverlap: boolean;
  onClose: () => void;
}

export function GoogleEventDetailModal({
  event,
  hasOverlap,
  onClose,
}: GoogleEventDetailModalProps) {
  const { t, locale } = useLanguage();
  const fmtLocale = locale === "en" ? "en-SA" : "ar-SA-u-nu-latn";

  const timeRangeText = event.isAllDay
    ? `${new Date(event.startAt).toLocaleDateString(fmtLocale, { timeZone: "Asia/Riyadh" })} • ${t("admin.calendar.google.allDay")}`
    : `${new Date(event.startAt).toLocaleDateString(fmtLocale, { timeZone: "Asia/Riyadh" })} • ${new Date(event.startAt).toLocaleTimeString(fmtLocale, {
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
        timeZone: "Asia/Riyadh",
      })} — ${new Date(event.endAt).toLocaleTimeString(fmtLocale, {
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
        timeZone: "Asia/Riyadh",
      })}`;

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-violet-500/50 p-5 space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded-full text-[10px] border border-dashed border-violet-400/70 bg-violet-500/20 text-violet-200">
                {t("admin.calendar.google.readOnlyBadge")}
              </span>
              <span className="px-2 py-0.5 rounded-full text-[10px] bg-slate-800 text-slate-300">
                {t("admin.calendar.google.readOnlyTag")}
              </span>
            </div>
            <h3 className="font-bold text-base text-slate-100">
              {event.summary || t("admin.calendar.google.untitledEvent")}
            </h3>
          </div>
          <button type="button" onClick={onClose} aria-label={t("admin.calendar.google.close")}>
            <X className="w-5 h-5 text-slate-400" />
          </button>
        </div>

        {hasOverlap && (
          <div className="rounded-xl border border-amber-500/50 bg-amber-500/15 p-3 flex items-center gap-2 text-xs text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>{t("admin.calendar.google.overlapNotice")}</span>
          </div>
        )}

        <div className="text-sm space-y-2 text-slate-300">
          <div>
            <span className="text-slate-400">{t("admin.calendar.google.fieldTime")}</span>{" "}
            <span>{timeRangeText}</span>
          </div>
          <div>
            <span className="text-slate-400">{t("admin.calendar.google.fieldCalendar")}</span>{" "}
            <span>{event.calendarSummary || t("admin.calendar.google.readOnlyBadge")}</span>
          </div>
          <div>
            <span className="text-slate-400">{t("admin.calendar.google.fieldAssignee")}</span>{" "}
            <span>{event.staffName || t("admin.calendar.google.ownerCalendar")}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-slate-400">{t("admin.calendar.google.fieldAvailability")}</span>
            <span
              className={`px-2 py-0.5 rounded-full text-xs border ${
                event.isBusy
                  ? "bg-violet-500/15 border-violet-500/40 text-violet-200"
                  : "bg-slate-800 border-slate-700 text-slate-300"
              }`}
            >
              {event.isBusy ? t("admin.calendar.google.busy") : t("admin.calendar.google.free")}
            </span>
            <span className="text-xs text-slate-400">
              {event.blocksAvailability
                ? t("admin.calendar.google.blocksOnlineYes")
                : t("admin.calendar.google.blocksOnlineNo")}
            </span>
          </div>
        </div>

        <p className="text-xs text-slate-400 rounded-xl bg-slate-950/70 border border-slate-800 p-3">
          {t("admin.calendar.google.modalReadOnlyNote")}
        </p>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          {event.htmlLink ? (
            <a
              href={event.htmlLink}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3.5 py-2 rounded-xl bg-violet-500/20 border border-violet-500/40 hover:bg-violet-500/30 text-violet-200 text-xs font-semibold flex items-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              {t("admin.calendar.google.openInGoogle")}
            </a>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 font-semibold"
          >
            {t("admin.calendar.google.close")}
          </button>
        </div>
      </div>
    </div>
  );
}
