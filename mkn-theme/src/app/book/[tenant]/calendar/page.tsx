"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import type { Route } from "next";
import { supabase } from "@/lib/supabase/client";
import type { AvailableSlot, CalendarAppointment } from "@/lib/calendar/types";
import { riyadhTodayIsoDate } from "@/lib/calendar/riyadh-date";
import {
  CalendarDays,
  CheckCircle2,
  Clock,
  Edit3,
  Loader2,
  LogOut,
  Mail,
  MapPin,
  Trash2,
  User,
  X,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { LocalizedDateInput } from "@/components/ui/LocalizedDateInput";

interface CatalogService {
  id: string;
  name: string;
  durationMinutes: number;
  price: number;
  currency: string;
}

interface CatalogStaff {
  id: string;
  name: string;
  serviceIds: string[];
}

const STATUS_LABELS: Record<string, { label: string; cls: string }> = {
  booked: { label: "محجوز", cls: "bg-amber-500/15 border-amber-500/40 text-amber-800 dark:text-amber-200" },
  confirmed: { label: "مؤكد", cls: "bg-emerald-500/15 border-emerald-500/40 text-emerald-800 dark:text-emerald-200" },
  completed: { label: "مكتمل", cls: "bg-sky-500/15 border-sky-500/40 text-sky-800 dark:text-sky-200" },
  cancelled: { label: "ملغي", cls: "bg-rose-500/15 border-rose-500/40 text-rose-700 dark:text-rose-300" },
  no_show: { label: "لم يحضر", cls: "bg-zinc-500/20 border-zinc-500/40 text-zinc-700 dark:text-zinc-300" },
};

const REFUND_LABELS: Record<string, string> = {
  none: "",
  pending_refund: "العربون: بانتظار الاسترداد الكامل",
  partial_refund_pending: "العربون: بانتظار الاسترداد الجزئي",
  non_refundable: "العربون: غير مسترد حسب سياسة الخدمة",
  refunded: "العربون: تم الاسترداد",
};

export default function CustomerTenantCalendarPage() {
  const { t: _t } = useLanguage();
  const params = useParams<{ tenant: string }>();
  const tenant = String(params?.tenant || "").trim().toLowerCase();

  const [authChecking, setAuthChecking] = useState(true);
  const [signedInEmail, setSignedInEmail] = useState<string | null>(null);

  // Magic-link / Email OTP login state (no password system)
  const [emailInput, setEmailInput] = useState("");
  const [otpInput, setOtpInput] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState("");
  const [authNotice, setAuthNotice] = useState("");

  // Calendar data
  const [appointments, setAppointments] = useState<CalendarAppointment[]>([]);
  const [services, setServices] = useState<CatalogService[]>([]);
  const [staff, setStaff] = useState<CatalogStaff[]>([]);
  const [bookingEnabled, setBookingEnabled] = useState(true);
  const [loading, setLoading] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [filter, setFilter] = useState<"upcoming" | "past" | "cancelled">("upcoming");
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Edit modal state
  const [editing, setEditing] = useState<CalendarAppointment | null>(null);
  const [editServiceId, setEditServiceId] = useState("");
  const [editStaffId, setEditStaffId] = useState("any");
  const [editDate, setEditDate] = useState("");
  const [editSlots, setEditSlots] = useState<AvailableSlot[]>([]);
  const [editStartAt, setEditStartAt] = useState("");
  const [editBusy, setEditBusy] = useState(false);

  // Cancel modal state
  const [cancelling, setCancelling] = useState<CalendarAppointment | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelBusy, setCancelBusy] = useState(false);

  const loadCustomerCalendar = useCallback(async () => {
    if (!tenant) return;
    setLoading(true);
    try {
      const [calRes, catRes] = await Promise.all([
        fetch(`/api/customer/calendar/${encodeURIComponent(tenant)}`),
        fetch(`/api/public/calendar/catalog?tenant=${encodeURIComponent(tenant)}`),
      ]);
      const calJson = await calRes.json();
      const catJson = await catRes.json();

      if (catJson.success) {
        setBookingEnabled(catJson.bookingEnabled !== false);
        setServices(catJson.services || []);
        setStaff(catJson.staff || []);
      } else if (catRes.status === 403) {
        setBookingEnabled(false);
      }

      if (calRes.status === 401) {
        setSignedInEmail(null);
        setAppointments([]);
        return;
      }
      if (calJson.success) {
        setSignedInEmail(calJson.customerEmail);
        setAppointments(calJson.appointments || []);
        setNowMs(Date.now());
      }
    } finally {
      setLoading(false);
      setAuthChecking(false);
    }
  }, [tenant]);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) void loadCustomerCalendar();
    });
    return () => {
      cancelled = true;
    };
  }, [loadCustomerCalendar]);

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = emailInput.trim().toLowerCase();
    if (!cleanEmail) return;
    setAuthBusy(true);
    setAuthError("");
    setAuthNotice("");
    try {
      const redirectTo =
        typeof window !== "undefined"
          ? `${window.location.origin}/auth/callback?next=${encodeURIComponent(`/book/${tenant}/calendar`)}`
          : undefined;
      const { error } = await supabase.auth.signInWithOtp({
        email: cleanEmail,
        options: { emailRedirectTo: redirectTo },
      });
      if (error) {
        setAuthError("تعذّر إرسال رمز التحقق إلى بريدك الإلكتروني");
        return;
      }
      setOtpSent(true);
      setAuthNotice("أرسلنا رابط دخول ورمز تحقق إلى بريدك الإلكتروني.");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError("");
    try {
      const { error } = await supabase.auth.verifyOtp({
        email: emailInput.trim().toLowerCase(),
        token: otpInput.trim(),
        type: "email",
      });
      if (error) {
        setAuthError("رمز التحقق غير صحيح أو منتهي الصلاحية");
        return;
      }
      await loadCustomerCalendar();
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    setSignedInEmail(null);
    setAppointments([]);
  };

  // Load real available slots inside edit modal
  useEffect(() => {
    if (!editing || !editServiceId || !editDate) return;
    fetch(
      `/api/public/calendar/availability?tenant=${encodeURIComponent(tenant)}&date=${encodeURIComponent(editDate)}&serviceId=${encodeURIComponent(editServiceId)}&staffId=${encodeURIComponent(editStaffId)}`
    )
      .then((r) => r.json())
      .then((data) => setEditSlots(data.success ? data.slots || [] : []))
      .catch(() => setEditSlots([]));
  }, [editing, tenant, editServiceId, editStaffId, editDate]);

  const openEditModal = (appt: CalendarAppointment) => {
    setEditing(appt);
    setEditServiceId(appt.serviceId || "");
    setEditStaffId(appt.staffId || "any");
    setEditDate(new Date(Date.parse(appt.startAt) + 180 * 60_000).toISOString().slice(0, 10));
    setEditStartAt(appt.startAt);
    setFeedback(null);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || !editStartAt) return;
    setEditBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/customer/calendar/${encodeURIComponent(tenant)}/${encodeURIComponent(editing.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            date: editDate,
            startAt: editStartAt,
            serviceId: editServiceId || undefined,
            staffId: editStaffId === "any" ? null : editStaffId,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok || !data.success) {
        setFeedback({ type: "err", text: data.message || "تعذّر تعديل الموعد" });
        return;
      }
      setFeedback({ type: "ok", text: "تم تعديل موعدك بنجاح" });
      setEditing(null);
      await loadCustomerCalendar();
    } finally {
      setEditBusy(false);
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelling) return;
    setCancelBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/customer/calendar/${encodeURIComponent(tenant)}/${encodeURIComponent(cancelling.id)}`,
        {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: cancelReason || "إلغاء من العميل" }),
        }
      );
      const data = await res.json();
      if (!res.ok || !data.success) {
        setFeedback({ type: "err", text: data.message || "تعذّر إلغاء الموعد" });
        return;
      }
      const refundMsg = REFUND_LABELS[data.refundStatus || "none"];
      setFeedback({
        type: "ok",
        text: refundMsg ? `تم إلغاء الموعد (${refundMsg})` : "تم إلغاء الموعد وتحرير الفترة بنجاح",
      });
      setCancelling(null);
      setCancelReason("");
      await loadCustomerCalendar();
    } finally {
      setCancelBusy(false);
    }
  };

  const filtered = useMemo(() => {
    return appointments.filter((a) => {
      const startMs = Date.parse(a.startAt);
      if (filter === "cancelled") return a.status === "cancelled" || a.status === "no_show";
      if (filter === "past") {
        return a.status === "completed" || (a.status !== "cancelled" && startMs <= nowMs);
      }
      return (a.status === "booked" || a.status === "confirmed") && startMs > nowMs;
    });
  }, [appointments, filter, nowMs]);

  if (authChecking) {
    return (
      <div className="min-h-screen bg-theme-main text-muted flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin" />
      </div>
    );
  }

  // Unauthenticated view: Passwordless Magic Link / Email OTP sign-in
  if (!signedInEmail) {
    return (
      <div className="min-h-screen bg-theme-main text-foreground flex items-center justify-center p-4 transition-colors duration-300">
        <div className="max-w-md w-full rounded-3xl bg-surface border border-line p-6 space-y-5 shadow-xl">
          <div className="text-center space-y-1.5">
            <CalendarDays className="w-10 h-10 text-sky-600 dark:text-sky-400 mx-auto" />
            <h1 className="text-xl font-bold text-foreground">{_t("ui.s1002")}</h1>
            <p className="text-xs text-muted">
              {_t("ui.s1461")}
            </p>
          </div>

          {authError && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-200 p-3 text-xs">
              {authError}
            </div>
          )}
          {authNotice && (
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-200 p-3 text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              {authNotice}
            </div>
          )}

          {!otpSent ? (
            <form onSubmit={handleSendOtp} className="space-y-3">
              <div className="relative">
                <Mail className="w-4 h-4 text-muted absolute right-3 top-3" />
                <input
                  type="email"
                  required
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="name@example.com"
                  className="w-full bg-background border border-line rounded-xl ps-10 pe-3 py-2.5 text-sm text-foreground placeholder:text-muted"
                />
              </div>
              <button
                type="submit"
                disabled={authBusy}
                className="w-full py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-bold text-sm cursor-pointer"
              >
                {authBusy ? _t("ui.s1146") : _t("ui.s0222")}
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} className="space-y-3">
              <input
                value={otpInput}
                onChange={(e) => setOtpInput(e.target.value)}
                placeholder={_t("ui.s0119")}
                required
                className="w-full bg-background border border-line rounded-xl px-3 py-2.5 text-sm text-foreground text-center tracking-widest font-mono"
              />
              <button
                type="submit"
                disabled={authBusy}
                className="w-full py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-bold text-sm cursor-pointer"
              >
                {authBusy ? _t("ui.s1154") : _t("ui.s1343")}
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-theme-main text-foreground py-8 px-4 transition-colors duration-300">
      <div className="max-w-3xl mx-auto space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
          <div>
            <h1 className="text-xl font-bold flex items-center gap-2 text-foreground">
              <CalendarDays className="w-5 h-5 text-sky-600 dark:text-sky-400" />
              {_t("ui.s1951")} {tenant}
            </h1>
            <p className="text-xs text-muted mt-0.5">{signedInEmail}</p>
          </div>
          <div className="flex items-center gap-2">
            {bookingEnabled ? (
              <Link
                href={`/book/calendar?tenant=${encodeURIComponent(tenant)}` as Route}
                className="px-3.5 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs"
              >
                {_t("ui.s0009")}
              </Link>
            ) : null}
            <button
              type="button"
              onClick={handleSignOut}
              className="px-3 py-2 rounded-xl border border-line hover:bg-surface-2 text-xs text-foreground flex items-center gap-1 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" /> {_t("ui.s1323")}
            </button>
          </div>
        </header>

        {feedback && (
          <div
            className={`rounded-xl border p-3 text-sm ${
              feedback.type === "ok"
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-200"
                : "bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-200"
            }`}
          >
            {feedback.text}
          </div>
        )}

        {/* Filter tabs: Upcoming / Past / Cancelled */}
        <div className="flex gap-2">
          {(
            [
              { id: "upcoming", label: _t("ui.s0700") },
              { id: "past", label: _t("ui.s0623") },
              { id: "cancelled", label: _t("ui.s0763") },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilter(t.id)}
              className={`px-4 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
                filter === t.id
                  ? "bg-sky-500/15 border-sky-500/50 text-sky-800 dark:text-sky-200"
                  : "bg-surface border-line text-muted"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Appointment cards */}
        <div className="space-y-3">
          {loading ? (
            <div className="py-10 text-center text-xs text-muted">{_t("ui.s1178")}</div>
          ) : filtered.length === 0 ? (
            <div className="rounded-2xl border border-line bg-surface p-8 text-center text-sm text-muted">
              {_t("ui.s1740")}
            </div>
          ) : (
            filtered.map((appt) => {
              const isEditable =
                (appt.status === "booked" || appt.status === "confirmed") &&
                Date.parse(appt.startAt) > nowMs;
              const meta = STATUS_LABELS[appt.status] || STATUS_LABELS.booked;
              return (
                <div
                  key={appt.id}
                  className="rounded-2xl border border-line bg-surface p-4 flex flex-wrap items-center justify-between gap-4 shadow-sm"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm text-foreground">{appt.serviceName || _t("ui.s1317")}</span>
                      <span className={`px-2 py-0.5 rounded-full border text-[11px] ${meta.cls}`}>
                        {meta.label}
                      </span>
                    </div>
                    <div className="text-xs text-muted flex flex-wrap items-center gap-3">
                      <span className="flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                        {new Date(appt.startAt).toLocaleDateString("ar-SA")} —{" "}
                        {new Date(appt.startAt).toLocaleTimeString("ar-SA", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                      {appt.staffName && (
                        <span className="flex items-center gap-1">
                          <User className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                          {appt.staffName}
                        </span>
                      )}
                      {appt.branchName && (
                        <span className="flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                          {appt.branchName}
                        </span>
                      )}
                    </div>
                    {appt.refundStatus && appt.refundStatus !== "none" && (
                      <div className="text-[11px] text-amber-700 dark:text-amber-300">
                        {REFUND_LABELS[appt.refundStatus]}
                      </div>
                    )}
                  </div>

                  {isEditable && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openEditModal(appt)}
                        className="px-3 py-1.5 rounded-xl bg-surface-2 hover:bg-background border border-line text-foreground text-xs flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" /> {_t("ui.s0939")}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCancelling(appt);
                          setCancelReason("");
                        }}
                        className="px-3 py-1.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-700 dark:text-rose-200 hover:bg-rose-500/25 text-xs flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> {_t("ui.s0288")}
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Edit Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEdit}
            className="w-full max-w-md rounded-2xl bg-surface border border-line p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base text-foreground">{_t("ui.s0943")}</h3>
              <button type="button" onClick={() => setEditing(null)}>
                <X className="w-5 h-5 text-muted hover:text-foreground" />
              </button>
            </div>
            <div className="space-y-3 text-sm">
              <select
                value={editServiceId}
                onChange={(e) => setEditServiceId(e.target.value)}
                className="w-full bg-background border border-line rounded-xl px-3 py-2 text-foreground"
              >
                {services.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.price} {s.currency})
                  </option>
                ))}
              </select>
              <select
                value={editStaffId}
                onChange={(e) => setEditStaffId(e.target.value)}
                className="w-full bg-background border border-line rounded-xl px-3 py-2 text-foreground"
              >
                <option value="any">{_t("ui.s0170")}</option>
                {staff.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.name}
                  </option>
                ))}
              </select>
              <LocalizedDateInput
                value={editDate}
                min={riyadhTodayIsoDate()}
                onChange={setEditDate}
                className="w-full bg-background border border-line rounded-xl px-3 py-2 text-foreground"
              />
              <div className="grid grid-cols-3 gap-1.5 max-h-36 overflow-y-auto">
                {editSlots.map((slot) => (
                  <button
                    key={slot.startAt}
                    type="button"
                    onClick={() => setEditStartAt(slot.startAt)}
                    className={`py-1.5 px-2 rounded-lg border text-xs cursor-pointer ${
                      editStartAt === slot.startAt
                        ? "bg-sky-500 text-slate-950 border-sky-400 font-semibold"
                        : "bg-background border-line text-foreground"
                    }`}
                  >
                    {slot.label}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="submit"
              disabled={editBusy || !editStartAt}
              className="w-full py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-bold text-sm cursor-pointer"
            >
              {editBusy ? _t("ui.s1159") : _t("ui.s1273")}
            </button>
          </form>
        </div>
      )}

      {/* Cancel Modal */}
      {cancelling && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-surface border border-line p-5 space-y-4 shadow-2xl">
            <h3 className="font-bold text-base text-foreground">{_t("ui.s0866")}</h3>
            <input
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder={_t("ui.s1448")}
              className="w-full bg-background border border-line rounded-xl px-3 py-2 text-sm text-foreground placeholder:text-muted"
            />
            <div className="flex gap-2">
              <button
                type="button"
                disabled={cancelBusy}
                onClick={handleConfirmCancel}
                className="flex-1 py-2.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-white font-bold text-sm cursor-pointer"
              >
                {cancelBusy ? _t("ui.s1148") : _t("ui.s2010")}
              </button>
              <button
                type="button"
                onClick={() => setCancelling(null)}
                className="px-4 py-2.5 rounded-xl bg-surface-2 border border-line text-foreground text-sm cursor-pointer"
              >
                {_t("ui.s0913")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
