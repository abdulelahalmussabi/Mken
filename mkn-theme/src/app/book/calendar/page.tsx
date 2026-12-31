"use client";

import React, { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { AvailableSlot } from "@/lib/calendar/types";
import { riyadhTodayIsoDate } from "@/lib/calendar/riyadh-date";
import { CheckCircle2, Clock, Loader2, Sparkles, User } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import {
  getTenantTranslationEntry,
  resolveMerchantText,
} from "@/lib/i18n/tenant-content";
import type { TenantTranslations } from "@/lib/i18n/config";
import { normalizeTenantDisplayName } from "@/lib/mken/book-page-data";
import { LocalizedDateInput } from "@/components/ui/LocalizedDateInput";
import { BookingUnavailableView } from "@/components/storefront/BookingUnavailableView";
import { useStorefrontColorSchemeSync } from "@/context/ColorSchemeContext";
import {
  adaptResolvedTenantTheme,
  resolveTenantTheme,
  tenantThemeCssVars,
  type ResolvedTenantTheme,
} from "@/lib/mken/theme";

interface PublicService {
  id: string;
  name: string;
  description?: string | null;
  durationMinutes: number;
  price: number;
  depositAmount: number;
  currency: string;
  staffRequired: boolean;
}

interface PublicStaff {
  id: string;
  name: string;
  role: string;
  color: string;
  serviceIds: string[];
}

function createClientIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `cal-${crypto.randomUUID()}`;
  }
  return `cal-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function computeSecondsRemaining(expiresAtIso: string): number {
  const diff = Math.floor((Date.parse(expiresAtIso) - Date.now()) / 1000);
  return Number.isFinite(diff) ? Math.max(0, diff) : 0;
}

function SelfBookingContent() {
  const { locale, t: _t } = useLanguage();
  const searchParams = useSearchParams();
  const tenant = (
    searchParams.get("tenant") ||
    searchParams.get("client") ||
    ""
  )
    .trim()
    .toLowerCase();

  const [rawTenantName, setRawTenantName] = useState("");
  const [tenantLogo, setTenantLogo] = useState("");
  const [tenantTagline, setTenantTagline] = useState("");
  const [bookingEnabled, setBookingEnabled] = useState(true);
  const [tenantTheme, setTenantTheme] = useState<ResolvedTenantTheme | null>(null);
  const [darkModeEnabled, setDarkModeEnabled] = useState(true);
  const [tenantTranslations, setTenantTranslations] = useState<TenantTranslations | undefined>(
    undefined
  );
  const [services, setServices] = useState<PublicService[]>([]);
  const [staff, setStaff] = useState<PublicStaff[]>([]);
  const [loading, setLoading] = useState(() => Boolean(tenant));
  const [error, setError] = useState(() =>
    tenant ? "" : "يرجى فتح الصفحة من رابط المنشأة الصحيح"
  );

  const [selectedService, setSelectedService] = useState<PublicService | null>(null);
  const [selectedStaffId, setSelectedStaffId] = useState<string>("any");
  const [date, setDate] = useState<string>(() => riyadhTodayIsoDate());
  const [slots, setSlots] = useState<AvailableSlot[]>([]);
  const [loadedSlotsKey, setLoadedSlotsKey] = useState("");
  const [selectedSlot, setSelectedSlot] = useState<AvailableSlot | null>(null);
  const [holdToken, setHoldToken] = useState<string>("");
  const [holdExpiresAt, setHoldExpiresAt] = useState<string>("");
  const [holdSecondsLeft, setHoldSecondsLeft] = useState<number>(0);
  const [idempotencyKey, setIdempotencyKey] = useState<string>("");

  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [whatsappOptIn, setWhatsappOptIn] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [confirmation, setConfirmation] = useState<{
    id: string;
    manageUrl?: string;
    paymentMethod?: string;
    depositAmount?: number;
  } | null>(null);

  const activeSlotsKey =
    tenant && selectedService && date
      ? `${tenant}|${selectedService.id}|${selectedStaffId}|${date}`
      : "";
  const slotsLoading = Boolean(activeSlotsKey) && loadedSlotsKey !== activeSlotsKey;

  useEffect(() => {
    if (!tenant) return;
    let cancelled = false;
    fetch(`/api/clients/${encodeURIComponent(tenant)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data?.success) return;
        setDarkModeEnabled(data.appearance?.darkModeEnabled !== false);
        setTenantTheme(
          data.resolvedTheme ||
            resolveTenantTheme({
              theme: data.theme ?? data.appearance?.theme,
              customThemes: data.appearance?.customThemes,
              forceId: data.appearance?.resolvedTheme,
              activeCustomTheme: data.appearance?.customTheme,
            })
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [tenant]);

  const effectiveScheme = useStorefrontColorSchemeSync({
    defaultScheme: tenantTheme?.defaultMode ?? tenantTheme?.mode ?? "light",
    darkEnabled: darkModeEnabled,
    active: Boolean(tenant && tenantTheme),
  });
  const activeTheme = tenantTheme ? adaptResolvedTenantTheme(tenantTheme, effectiveScheme) : null;
  const themeVars = activeTheme ? tenantThemeCssVars(activeTheme) : undefined;
  const isDark = activeTheme ? activeTheme.isDark : effectiveScheme === "dark";

  useEffect(() => {
    if (!tenant) return;
    let cancelled = false;
    fetch(`/api/public/calendar/catalog?tenant=${encodeURIComponent(tenant)}`)
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        if (!data.success) {
          setError(data.message || "تعذّر تحميل الخدمات");
        } else {
          setRawTenantName(normalizeTenantDisplayName(tenant, data.tenant?.name));
          setTenantLogo(typeof data.tenant?.logo === "string" ? data.tenant.logo : "");
          setTenantTagline(typeof data.tenant?.tagline === "string" ? data.tenant.tagline : "");
          setBookingEnabled(data.bookingEnabled !== false);
          setTenantTranslations(data.tenant?.translations);
          setServices(data.services || []);
          setStaff(data.staff || []);
        }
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
  }, [tenant]);

  useEffect(() => {
    if (!activeSlotsKey || !selectedService) return;
    let cancelled = false;
    fetch(
      `/api/public/calendar/availability?tenant=${encodeURIComponent(tenant)}&date=${encodeURIComponent(date)}&serviceId=${encodeURIComponent(selectedService.id)}&staffId=${encodeURIComponent(selectedStaffId)}`
    )
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        setSelectedSlot(null);
        setHoldToken("");
        setSlots(data.success ? data.slots || [] : []);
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
  }, [activeSlotsKey, tenant, selectedService, selectedStaffId, date]);

  useEffect(() => {
    if (!holdExpiresAt) return;
    const timer = window.setInterval(() => {
      const diffSec = Math.max(0, Math.floor((Date.parse(holdExpiresAt) - Date.now()) / 1000));
      setHoldSecondsLeft(diffSec);
      if (diffSec === 0) {
        setHoldToken("");
        setHoldExpiresAt("");
        setSelectedSlot(null);
        setError("انتهت مهلة الحجز المؤقت للفترة، يرجى اختيار الوقت مرة أخرى.");
        setLoadedSlotsKey("");
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [holdExpiresAt]);

  const handlePickSlot = async (slot: AvailableSlot) => {
    setSelectedSlot(slot);
    setError("");
    setIdempotencyKey(createClientIdempotencyKey());
    if (!selectedService) return;
    // Create 5-minute hold while customer enters name & phone
    try {
      const res = await fetch("/api/public/calendar/hold", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenant,
          date,
          serviceId: selectedService.id,
          startAt: slot.startAt,
          staffId: slot.staffId,
          resourceId: slot.resourceId,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setHoldToken(data.holdToken);
        setHoldExpiresAt(data.expiresAt);
        setHoldSecondsLeft(Math.max(1, computeSecondsRemaining(String(data.expiresAt))));
      } else if (res.status === 409) {
        setSelectedSlot(null);
        setHoldToken("");
        setHoldExpiresAt("");
        setHoldSecondsLeft(0);
        setError(data.message || "الفترة المختارة لم تعد متاحة، يرجى اختيار وقت آخر");
        setLoadedSlotsKey("");
      }
    } catch {
      /* booking endpoint still re-verifies atomically */
    }
  };

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedService || !selectedSlot) return;
    setSubmitting(true);
    setError("");
    const reqKey = idempotencyKey || createClientIdempotencyKey();
    if (!idempotencyKey) setIdempotencyKey(reqKey);
    try {
      const res = await fetch("/api/public/calendar/book", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": reqKey,
        },
        body: JSON.stringify({
          tenant,
          date,
          serviceId: selectedService.id,
          startAt: selectedSlot.startAt,
          staffId: selectedSlot.staffId,
          resourceId: selectedSlot.resourceId,
          customerName,
          customerEmail,
          customerPhone: customerPhone || undefined,
          notes,
          holdToken: holdToken || undefined,
          idempotencyKey: reqKey,
          whatsappOptIn,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.message || "تعذّر تأكيد الحجز");
        return;
      }
      setConfirmation({
        id: data.appointment.id,
        manageUrl: data.manageUrl,
        paymentMethod: data.payment?.method,
        depositAmount: data.appointment.depositAmount,
      });
    } catch {
      setError(_t("ui.s0948"));
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div
        data-storefront-theme={activeTheme?.mode ?? effectiveScheme}
        className={`min-h-screen bg-theme-main text-muted flex items-center justify-center${isDark ? " dark" : ""}`}
        style={themeVars as React.CSSProperties | undefined}
      >
        <Loader2 className="w-6 h-6 animate-spin" />
      </div>
    );
  }

  if (confirmation) {
    return (
      <div
        data-storefront-theme={activeTheme?.mode ?? effectiveScheme}
        data-storefront-custom-bg={activeTheme?.hasCustomBackground ? "true" : undefined}
        data-storefront-custom-surface={activeTheme?.hasCustomSurface ? "true" : undefined}
        className={`min-h-screen bg-theme-main text-foreground flex items-center justify-center p-4${isDark ? " dark" : ""}`}
        style={themeVars as React.CSSProperties | undefined}
      >
        <div className="max-w-md w-full rounded-3xl bg-surface border border-emerald-500/30 p-6 text-center space-y-4 shadow-xl">
          <CheckCircle2 className="w-12 h-12 text-emerald-600 dark:text-emerald-400 mx-auto" />
          <h1 className="text-xl font-bold">{_t("ui.s1028")}</h1>
          <p className="text-sm text-muted">
            {_t("ui.s1006")}
          </p>
          {confirmation.depositAmount ? (
            <div className="text-xs bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-200 rounded-xl p-3">
              {_t("ui.s0665")} {confirmation.depositAmount} {_t("ui.s1440")}{confirmation.paymentMethod === "moyasar" ? _t("ui.s0855") : _t("ui.s0598")})
            </div>
          ) : null}
          {confirmation.manageUrl && (
            <a
              href={confirmation.manageUrl}
              className="block w-full py-2.5 rounded-xl bg-surface-2 hover:bg-background border border-line text-sky-700 dark:text-sky-300 text-sm font-medium"
            >
              {_t("ui.s0211")}
            </a>
          )}
        </div>
      </div>
    );
  }

  const eligibleStaff = selectedService
    ? staff.filter((s) => s.serviceIds.length === 0 || s.serviceIds.includes(selectedService.id))
    : staff;

  const enTr = getTenantTranslationEntry(tenantTranslations, locale);
  const enName = typeof enTr?.name === "string" ? enTr.name.trim() : "";
  const tenantName =
    rawTenantName || enName
      ? resolveMerchantText(rawTenantName || enName, locale, enName || undefined)
      : _t("storefront.booking.title");

  if (tenant && !bookingEnabled) {
    return (
      <BookingUnavailableView
        tenantSlug={tenant}
        tenantName={tenantName}
        tenantLogo={tenantLogo}
        tenantTagline={resolveMerchantText(tenantTagline, locale, enTr?.tagline)}
        tenantHome={`/subscriber/${tenant}`}
        theme={tenantTheme}
        darkModeEnabled={darkModeEnabled}
      />
    );
  }

  return (
    <div
      data-storefront-theme={activeTheme?.mode ?? effectiveScheme}
      data-storefront-custom-bg={activeTheme?.hasCustomBackground ? "true" : undefined}
      data-storefront-custom-surface={activeTheme?.hasCustomSurface ? "true" : undefined}
      className={`min-h-screen bg-theme-main text-foreground py-8 px-4 transition-colors duration-300${isDark ? " dark" : ""}`}
      style={themeVars as React.CSSProperties | undefined}
    >
      <div className="max-w-2xl mx-auto space-y-6">
        <header className="text-center space-y-1">
          <div className="inline-flex items-center gap-1.5 text-xs text-sky-700 dark:text-sky-400 bg-sky-500/10 px-3 py-1 rounded-full">
            <Sparkles className="w-3.5 h-3.5" />
            {_t("ui.s1235")}
          </div>
          <h1 className="text-2xl font-bold text-foreground">{tenantName}</h1>
        </header>

        {error && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-200 p-3 text-sm">
            {error}
          </div>
        )}

        {/* Step 1: Choose Service */}
        <section className="rounded-2xl bg-surface border border-line p-5 space-y-3 shadow-sm">
          <h2 className="font-semibold text-sm flex items-center gap-2 text-foreground">
            <span className="w-6 h-6 rounded-full bg-sky-500/20 text-sky-700 dark:text-sky-300 flex items-center justify-center text-xs">1</span>
            {_t("ui.s0345")}
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {services.length === 0 ? (
              <div className="col-span-full text-xs text-muted py-3">
                {_t("storefront.booking.noBookableServices")}
              </div>
            ) : (
              services.map((svc) => (
                <button
                  key={svc.id}
                  type="button"
                  onClick={() => {
                    setSelectedService(svc);
                    setSelectedStaffId("any");
                  }}
                  className={`text-start p-3.5 rounded-xl border transition cursor-pointer ${
                    selectedService?.id === svc.id
                      ? "bg-sky-500/15 border-sky-500"
                      : "bg-background border-line hover:border-sky-500/40"
                  }`}
                >
                  <div className="font-semibold text-sm text-foreground">{svc.name}</div>
                  <div className="text-xs text-muted mt-1 flex items-center justify-between">
                    <span>{svc.durationMinutes} {_t("ui.s1357")}</span>
                    <span className="text-sky-700 dark:text-sky-300 font-semibold">
                      {svc.price} {svc.currency}
                    </span>
                  </div>
                  {svc.depositAmount > 0 && (
                    <div className="text-[11px] text-amber-700 dark:text-amber-300 mt-1">
                      {_t("ui.s1569")} {svc.depositAmount} {svc.currency}
                    </div>
                  )}
                </button>
              ))
            )}
          </div>
        </section>

        {/* Step 2: Choose Staff (or Any) */}
        {selectedService && selectedService.staffRequired && (
          <section className="rounded-2xl bg-surface border border-line p-5 space-y-3 shadow-sm">
            <h2 className="font-semibold text-sm flex items-center gap-2 text-foreground">
              <span className="w-6 h-6 rounded-full bg-sky-500/20 text-sky-700 dark:text-sky-300 flex items-center justify-center text-xs">2</span>
              {_t("ui.s0352")}
            </h2>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setSelectedStaffId("any")}
                className={`px-3.5 py-2 rounded-xl border text-xs font-medium cursor-pointer ${
                  selectedStaffId === "any"
                    ? "bg-sky-500 text-slate-950 border-sky-400"
                    : "bg-background border-line text-foreground"
                }`}
              >
                {_t("ui.s0170")}
              </button>
              {eligibleStaff.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setSelectedStaffId(st.id)}
                  className={`px-3.5 py-2 rounded-xl border text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                    selectedStaffId === st.id
                      ? "bg-sky-500 text-slate-950 border-sky-400"
                      : "bg-background border-line text-foreground"
                  }`}
                >
                  <User className="w-3.5 h-3.5" />
                  {st.name}
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Step 3: Pick Date & Real Available Slot */}
        {selectedService && (
          <section className="rounded-2xl bg-surface border border-line p-5 space-y-3 shadow-sm">
            <h2 className="font-semibold text-sm flex items-center gap-2 text-foreground">
              <span className="w-6 h-6 rounded-full bg-sky-500/20 text-sky-700 dark:text-sky-300 flex items-center justify-center text-xs">3</span>
              {_t("ui.s0342")}
            </h2>
            <div className="max-w-xs">
              <LocalizedDateInput
                value={date}
                min={riyadhTodayIsoDate()}
                onChange={setDate}
                className="w-full bg-background border border-line rounded-xl px-3 py-2 text-sm text-foreground"
              />
            </div>

            {slotsLoading ? (
              <div className="py-6 text-center text-xs text-muted">{_t("ui.s1187")}</div>
            ) : slots.length === 0 ? (
              <div className="py-4 text-xs text-amber-700 dark:text-amber-300">
                {_t("ui.s1706")}
              </div>
            ) : (
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                {slots.map((slot) => (
                  <button
                    key={slot.startAt}
                    type="button"
                    onClick={() => handlePickSlot(slot)}
                    className={`py-2 px-2.5 rounded-xl border text-xs font-medium flex items-center justify-center gap-1 cursor-pointer ${
                      selectedSlot?.startAt === slot.startAt
                        ? "bg-sky-500 text-slate-950 border-sky-400"
                        : "bg-background border-line text-foreground hover:border-sky-500/50"
                    }`}
                  >
                    <Clock className="w-3 h-3" />
                    {slot.label}
                  </button>
                ))}
              </div>
            )}

            {holdExpiresAt && holdSecondsLeft > 0 && (
              <div className="text-[11px] text-emerald-700 dark:text-emerald-300">
                {_t("storefront.booking.holdRemaining")}{" "}
                <span className="font-mono font-bold">
                  {String(Math.floor(holdSecondsLeft / 60)).padStart(2, "0")}:
                  {String(holdSecondsLeft % 60).padStart(2, "0")}
                </span>
              </div>
            )}
          </section>
        )}

        {/* Step 4: Customer Info & Confirm */}
        {selectedSlot && (
          <form
            onSubmit={handleConfirm}
            className="rounded-2xl bg-surface border border-line p-5 space-y-3 shadow-sm"
          >
            <h2 className="font-semibold text-sm flex items-center gap-2 text-foreground">
              <span className="w-6 h-6 rounded-full bg-sky-500/20 text-sky-700 dark:text-sky-300 flex items-center justify-center text-xs">4</span>
              {_t("ui.s0861")}
            </h2>
            <input
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder={_t("ui.s0485")}
              required
              className="w-full bg-background border border-line rounded-xl px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted"
            />
            <input
              type="email"
              value={customerEmail}
              onChange={(e) => setCustomerEmail(e.target.value)}
              placeholder={_t("ui.s0509")}
              required
              className="w-full bg-background border border-line rounded-xl px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted"
            />
            <input
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value)}
              placeholder={_t("ui.s1408")}
              className="w-full bg-background border border-line rounded-xl px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted"
            />
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={_t("ui.s1927")}
              rows={2}
              className="w-full bg-background border border-line rounded-xl px-3.5 py-2 text-sm text-foreground placeholder:text-muted"
            />
            <label className="flex items-center gap-2 text-xs text-muted">
              <input
                type="checkbox"
                checked={whatsappOptIn}
                onChange={(e) => setWhatsappOptIn(e.target.checked)}
              />
              {_t("ui.s0166")}
            </label>
            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-bold text-sm cursor-pointer"
              style={
                activeTheme?.hasBrandColors
                  ? { backgroundColor: "var(--tenant-primary)", color: "var(--tenant-primary-fg)" }
                  : undefined
              }
            >
              {submitting ? _t("ui.s1166") : _t("ui.s0870")}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

export default function PublicCalendarBookPage() {
  const { t: _t } = useLanguage();
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-theme-main text-muted flex items-center justify-center">
          {_t("ui.s1155")}
        </div>
      }
    >
      <SelfBookingContent />
    </Suspense>
  );
}
