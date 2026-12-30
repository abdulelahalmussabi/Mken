"use client";

import React, { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { AvailableSlot } from "@/lib/calendar/types";
import { riyadhTodayIsoDate } from "@/lib/calendar/riyadh-date";
import { Calendar, CheckCircle2, Clock, Loader2, XCircle } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { LocalizedDateInput } from "@/components/ui/LocalizedDateInput";

function ManageBookingContent() {
  const { t: _t } = useLanguage();
  const searchParams = useSearchParams();
  const tenant = (searchParams.get("tenant") || "").trim().toLowerCase();
  const token = (searchParams.get("token") || "").trim();

  const [loading, setLoading] = useState(() => Boolean(tenant && token));
  const [error, setError] = useState(() =>
    tenant && token ? "" : "رابط إدارة الموعد غير صالح"
  );
  const [message, setMessage] = useState("");
  const [appointment, setAppointment] = useState<{
    id: string;
    serviceId?: string | null;
    staffId?: string | null;
    startAt: string;
    endAt: string;
    status: string;
  } | null>(null);

  const [newDate, setNewDate] = useState(() => riyadhTodayIsoDate());
  const [slots, setSlots] = useState<AvailableSlot[]>([]);
  const [loadedSlotsKey, setLoadedSlotsKey] = useState("");
  const [selectedStart, setSelectedStart] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!tenant || !token) return;
    let cancelled = false;
    fetch(`/api/public/calendar/manage?tenant=${encodeURIComponent(tenant)}&token=${encodeURIComponent(token)}`)
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        if (!data.success) setError(data.message || "الموعد غير موجود");
        else setAppointment(data.appointment);
      })
      .catch(() => {
        if (!cancelled) setError(_t("ui.s0948"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tenant, token]);

  const activeSlotsKey =
    appointment?.serviceId && newDate ? `${tenant}|${appointment.serviceId}|${newDate}` : "";
  const slotsLoading = Boolean(activeSlotsKey) && loadedSlotsKey !== activeSlotsKey;

  useEffect(() => {
    if (!activeSlotsKey || !appointment?.serviceId) return;
    let cancelled = false;
    fetch(
      `/api/public/calendar/availability?tenant=${encodeURIComponent(tenant)}&date=${encodeURIComponent(newDate)}&serviceId=${encodeURIComponent(appointment.serviceId)}`
    )
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled) setSlots(data.success ? data.slots || [] : []);
      })
      .catch(() => {
        if (!cancelled) setSlots([]);
      })
      .finally(() => {
        if (!cancelled) setLoadedSlotsKey(activeSlotsKey);
      });
    return () => {
      cancelled = true;
    };
  }, [activeSlotsKey, tenant, appointment?.serviceId, newDate]);

  const handleAction = async (action: "cancel" | "reschedule") => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/public/calendar/manage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenant,
          token,
          action,
          ...(action === "reschedule" ? { date: newDate, startAt: selectedStart } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.message || "تعذّر تنفيذ الطلب");
        return;
      }
      setAppointment(data.appointment);
      setMessage(action === "cancel" ? "تم إلغاء الموعد بنجاح" : "تمت إعادة جدولة الموعد بنجاح");
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-theme-main text-muted flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-theme-main text-foreground flex items-center justify-center p-4 transition-colors duration-300">
      <div className="max-w-md w-full rounded-3xl bg-surface border border-line p-6 space-y-5 shadow-xl">
        <h1 className="text-xl font-bold text-foreground">{_t("ui.s0214")}</h1>

        {error && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-200 p-3 text-sm flex items-center gap-2">
            <XCircle className="w-4 h-4 shrink-0" />
            {error}
          </div>
        )}
        {message && (
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-200 p-3 text-sm flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {message}
          </div>
        )}

        {appointment && (
          <>
            <div className="rounded-2xl bg-background border border-line p-4 text-sm space-y-1.5">
              <div className="flex items-center gap-2 text-foreground">
                <Calendar className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                {new Date(appointment.startAt).toLocaleDateString("ar-SA")}
              </div>
              <div className="flex items-center gap-2 text-foreground">
                <Clock className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                {new Date(appointment.startAt).toLocaleTimeString("ar-SA", {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </div>
              <div className="text-xs text-muted">
                {_t("ui.s0565")}{" "}
                {appointment.status === "booked"
                  ? _t("storefront.booking.status.booked")
                  : appointment.status === "confirmed"
                    ? _t("storefront.booking.status.confirmed")
                    : appointment.status === "completed"
                      ? _t("storefront.booking.status.completed")
                      : appointment.status === "cancelled"
                        ? _t("storefront.booking.status.cancelled")
                        : appointment.status === "no_show"
                          ? _t("storefront.booking.status.no_show")
                          : appointment.status}
              </div>
            </div>

            {(appointment.status === "booked" || appointment.status === "confirmed") && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-foreground">{_t("ui.s0272")}</div>
                  <LocalizedDateInput
                    value={newDate}
                    min={riyadhTodayIsoDate()}
                    onChange={setNewDate}
                    className="w-full bg-background border border-line rounded-xl px-3 py-2 text-sm text-foreground"
                  />
                  {slotsLoading ? (
                    <div className="text-xs text-muted py-2">{_t("storefront.booking.checkingSlots")}</div>
                  ) : slots.length === 0 ? (
                    <div className="text-xs text-amber-700 dark:text-amber-300 py-2">{_t("storefront.booking.noSlotsForDate")}</div>
                  ) : (
                    <div className="grid grid-cols-3 gap-1.5 max-h-36 overflow-y-auto">
                      {slots.map((s) => (
                        <button
                          key={s.startAt}
                          type="button"
                          onClick={() => setSelectedStart(s.startAt)}
                          className={`py-1.5 px-2 rounded-lg border text-xs cursor-pointer ${
                            selectedStart === s.startAt
                              ? "bg-sky-500 text-slate-950 border-sky-400 font-semibold"
                              : "bg-background border-line text-foreground"
                          }`}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={busy || !selectedStart}
                    onClick={() => handleAction("reschedule")}
                    className="w-full py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-bold text-sm cursor-pointer"
                  >
                    {_t("ui.s0865")}
                  </button>
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleAction("cancel")}
                  className="w-full py-2.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-rose-700 dark:text-rose-200 font-semibold text-sm cursor-pointer"
                >
                  {_t("ui.s0292")}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default function PublicManageBookingPage() {
  const { t: _t } = useLanguage();
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-theme-main text-muted flex items-center justify-center">
          {_t("ui.s1155")}
        </div>
      }
    >
      <ManageBookingContent />
    </Suspense>
  );
}
