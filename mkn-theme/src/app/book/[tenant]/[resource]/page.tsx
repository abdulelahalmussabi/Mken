"use client";

import React, { Suspense, useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import Link from "next/link";
import type { Route } from "next";
import {
  AlertTriangle,
  Award,
  CalendarDays,
  CheckCircle2,
  Clock,
  FileText,
  Loader2,
  ShieldCheck,
} from "lucide-react";
import { riyadhDateOffset } from "@/lib/calendar/riyadh-date";
import {
  LODGING_TYPE_LABELS_AR,
  LODGING_TYPE_LABELS_EN,
  PRIVATE_HOSPITALITY_BOOKING_NOTE_AR,
  type LodgingType,
  type NightlyBookingConfirmationSummary,
  type NightlyHospitalityPolicies,
} from "@/lib/calendar/types";
import { useLanguage } from "@/context/LanguageContext";
import { useStorefrontColorSchemeSync } from "@/context/ColorSchemeContext";
import { LocalizedDateInput } from "@/components/ui/LocalizedDateInput";
import { BookingUnavailableView } from "@/components/storefront/BookingUnavailableView";
import {
  normalizeTenantDisplayName,
  resolveBookHeaderCopy,
} from "@/lib/mken/book-page-data";
import { normalizeClickPhone } from "@/lib/mken/wa-click";
import type { TenantTranslations } from "@/lib/i18n";
import {
  adaptResolvedTenantTheme,
  resolveTenantTheme,
  tenantThemeCssVars,
  type ResolvedTenantTheme,
} from "@/lib/mken/theme";

interface PublicUnitBookingInfo {
  resourceSlug: string;
  unitName?: string;
  tradeNameAr?: string;
  tradeNameEn?: string;
  available: boolean;
  nights: number;
  lodgingType?: LodgingType;
  licenseNumber?: string | null;
  classification?: string | null;
  directBookingAllowed?: boolean;
  onlinePaymentAllowed?: boolean;
  bookingGateReason?: string;
  bookingGateMessage?: string | null;
  nightlyRate?: number | null;
  totalPrice?: number | null;
  subtotal?: number | null;
  vatRegistered?: boolean;
  pricesIncludeVat?: boolean;
  vatRate?: number;
  vatPercent?: number;
  vatAmount?: number | null;
  totalInclVat?: number | null;
  currency?: string;
  policies?: NightlyHospitalityPolicies;
}

function defaultDateOffset(days: number): string {
  return riyadhDateOffset(days);
}

function UnitDirectBookingContent() {
  const { locale, t: _t } = useLanguage();
  const params = useParams<{ tenant: string; resource: string }>();
  const searchParams = useSearchParams();

  const tenant = String(params?.tenant || "").trim().toLowerCase();
  const resource = String(params?.resource || "").trim().toLowerCase();
  const rawRef = (searchParams.get("ref") || "").trim().toLowerCase();
  const safeRef = /^[a-z0-9_-]{2,64}$/.test(rawRef) ? rawRef : "";

  const [bookingEnabled, setBookingEnabled] = useState(true);
  const [tenantTheme, setTenantTheme] = useState<ResolvedTenantTheme | null>(null);
  const [darkModeEnabled, setDarkModeEnabled] = useState(true);
  const [tenantBrand, setTenantBrand] = useState<{
    name: string;
    logo: string;
    tagline: string;
    whatsapp: string;
    accentColor: string;
    translations?: TenantTranslations;
  }>({ name: "", logo: "", tagline: "", whatsapp: "", accentColor: "" });

  useEffect(() => {
    if (!tenant) return;
    let cancelled = false;
    fetch(`/api/clients/${encodeURIComponent(tenant)}`, { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => {
        if (cancelled || !data?.success || !data.client) return;
        setBookingEnabled(data.contactExtras?.bookingEnabled !== false);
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
        const waEnabled = data.contactExtras?.whatsappEnabled !== false;
        setTenantBrand({
          name: normalizeTenantDisplayName(tenant, data.client.name),
          logo: typeof data.client.logo === "string" ? data.client.logo : "",
          tagline: typeof data.client.tagline === "string" ? data.client.tagline.trim() : "",
          whatsapp:
            waEnabled && typeof data.client.whatsapp === "string"
              ? normalizeClickPhone(data.client.whatsapp)
              : "",
          accentColor:
            data.appearance?.themeKind === "custom" &&
            typeof data.appearance?.customTheme?.accentColor === "string"
              ? data.appearance.customTheme.accentColor.trim()
              : "",
          translations: data.translations,
        });
      })
      .catch(() => {
        /* keep default when network fails */
      });
    return () => {
      cancelled = true;
    };
  }, [tenant]);

  const [checkin, setCheckin] = useState(
    () => searchParams.get("checkin") || defaultDateOffset(1)
  );
  const [checkout, setCheckout] = useState(
    () => searchParams.get("checkout") || defaultDateOffset(2)
  );
  const [guests, setGuests] = useState(() => searchParams.get("guests") || "1");
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [marketingOptIn, setMarketingOptIn] = useState(false);

  const [unitInfo, setUnitInfo] = useState<PublicUnitBookingInfo | null>(null);
  const [loadingUnit, setLoadingUnit] = useState(true);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState<NightlyBookingConfirmationSummary | null>(null);

  useEffect(() => {
    if (!tenant || !resource || !checkin || !checkout) return;
    let cancelled = false;
    const qs = new URLSearchParams({
      checkin,
      checkout,
      guests: String(Math.max(1, Number(guests) || 1)),
    });
    const load = async () => {
      try {
        const res = await fetch(
          `/api/public/availability/${encodeURIComponent(tenant)}/${encodeURIComponent(resource)}?${qs.toString()}`
        );
        if (!res.ok) return;
        const data = (await res.json()) as PublicUnitBookingInfo;
        if (!cancelled && data) setUnitInfo(data);
      } catch {
        /* keep previous state if transient network issue */
      } finally {
        if (!cancelled) setLoadingUnit(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [tenant, resource, checkin, checkout, guests]);

  const isPrivateHospitality = unitInfo?.lodgingType === "private_hospitality";
  const directBookingBlocked = unitInfo !== null && unitInfo.directBookingAllowed === false;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (directBookingBlocked) {
      setError(
        unitInfo?.bookingGateMessage ||
          (isPrivateHospitality
            ? PRIVATE_HOSPITALITY_BOOKING_NOTE_AR
            : "الحجز المباشر غير متاح لهذه الوحدة حالياً")
      );
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/public/calendar/nightly-book", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenant,
          resource,
          checkin,
          checkout,
          guests: Math.max(1, Number(guests) || 1),
          customerName,
          customerEmail,
          customerPhone: customerPhone || null,
          ref: safeRef || null,
          marketingOptIn,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.message || "تعذّر إتمام الحجز المباشر");
        return;
      }
      if (data.confirmation) {
        setConfirmation(data.confirmation as NightlyBookingConfirmationSummary);
      } else {
        const lType: LodgingType = unitInfo?.lodgingType || "unset";
        setConfirmation({
          bookingId: String(data.bookingId || ""),
          source: data.source === "referral" ? "referral" : "direct",
          referralCode: data.referralCode || null,
          tradeNameAr: unitInfo?.tradeNameAr || tenant,
          tradeNameEn: unitInfo?.tradeNameEn || unitInfo?.tradeNameAr || tenant,
          unitName: unitInfo?.unitName || resource,
          licenseNumber: unitInfo?.licenseNumber || null,
          classificationAr: unitInfo?.classification || LODGING_TYPE_LABELS_AR[lType],
          classificationEn: unitInfo?.classification || LODGING_TYPE_LABELS_EN[lType],
          checkinDate: checkin,
          checkoutDate: checkout,
          nights: unitInfo?.nights || 1,
          currency: unitInfo?.currency || "SAR",
          vatRegistered: Boolean(unitInfo?.vatRegistered),
          pricesIncludeVat: unitInfo?.pricesIncludeVat !== false,
          vatRate: unitInfo?.vatRegistered ? 0.15 : 0,
          vatPercent: unitInfo?.vatRegistered ? 15 : 0,
          subtotal: unitInfo?.subtotal ?? null,
          vatAmount: unitInfo?.vatAmount ?? null,
          totalInclVat: unitInfo?.totalInclVat ?? null,
          policies: unitInfo?.policies || {
            cancellationPolicyAr:
              "إلغاء مجاني قبل 24 ساعة من موعد تسجيل الدخول مع استرداد كامل المبلغ؛ بعد ذلك يُخصم رسم ليلة واحدة.",
            cancellationPolicyEn:
              "Free cancellation up to 24 hours before check-in with a full refund; thereafter, one night's charge applies.",
            checkinTime: "15:00",
            checkoutTime: "12:00",
            checkinTimeAr: "3:00 مساءً (15:00)",
            checkinTimeEn: "3:00 PM (15:00)",
            checkoutTimeAr: "12:00 ظهراً (12:00)",
            checkoutTimeEn: "12:00 PM (12:00)",
          },
        });
      }
    } catch {
      setError(_t("ui.s0948"));
    } finally {
      setBusy(false);
    }
  };

  const effectiveScheme = useStorefrontColorSchemeSync({
    defaultScheme: tenantTheme?.defaultMode ?? tenantTheme?.mode ?? "light",
    darkEnabled: darkModeEnabled,
    active: Boolean(tenant && tenantTheme),
  });
  const activeTheme = tenantTheme ? adaptResolvedTenantTheme(tenantTheme, effectiveScheme) : null;
  const themeVars = activeTheme ? tenantThemeCssVars(activeTheme) : undefined;
  const isDark = activeTheme ? activeTheme.isDark : effectiveScheme === "dark";

  const availabilityHref = `/book/${encodeURIComponent(tenant)}/availability/${encodeURIComponent(resource)}` as Route;

  if (tenant && !bookingEnabled) {
    const headerCopy = resolveBookHeaderCopy({
      rawTenantName: tenantBrand.name,
      rawTenantTagline: tenantBrand.tagline,
      tenantSlug: tenant,
      locale,
      translations: tenantBrand.translations,
      brandName: _t("brand.name"),
      bookingTitle: _t("storefront.booking.title"),
    });
    return (
      <BookingUnavailableView
        tenantSlug={tenant}
        tenantName={headerCopy.tenantName}
        tenantLogo={tenantBrand.logo}
        tenantTagline={headerCopy.tenantTagline}
        tenantHome={`/subscriber/${tenant}`}
        accentColor={tenantBrand.accentColor || undefined}
        theme={tenantTheme}
        darkModeEnabled={darkModeEnabled}
        whatsappHref={tenantBrand.whatsapp ? `https://wa.me/${tenantBrand.whatsapp}` : ""}
      />
    );
  }

  return (
    <div
      data-storefront-theme={activeTheme?.mode ?? effectiveScheme}
      data-storefront-custom-bg={activeTheme?.hasCustomBackground ? "true" : undefined}
      data-storefront-custom-surface={activeTheme?.hasCustomSurface ? "true" : undefined}
      className={`min-h-screen bg-theme-main text-foreground p-4 sm:p-8 transition-colors duration-300${isDark ? " dark" : ""}`}
      style={themeVars as React.CSSProperties | undefined}
    >
      <div className="max-w-xl mx-auto space-y-6">
        <header className="space-y-2">
          <div className="inline-flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400">
            <ShieldCheck className="w-4 h-4" />
            <span>
              {isPrivateHospitality
                ? PRIVATE_HOSPITALITY_BOOKING_NOTE_AR
                : _t("ui.s1239")}
            </span>
          </div>
          <h1 className="text-2xl font-bold text-foreground">
            {unitInfo?.unitName || _t("ui.s1233")}
          </h1>
          {unitInfo?.tradeNameAr ? (
            <div className="text-xs text-foreground/85">
              <span>{unitInfo.tradeNameAr}</span>
              {unitInfo.tradeNameEn && unitInfo.tradeNameEn !== unitInfo.tradeNameAr ? (
                <span className="text-muted"> • {unitInfo.tradeNameEn}</span>
              ) : null}
            </div>
          ) : null}
          <div className="flex items-center justify-between text-xs text-muted">
            <span>{_t("ui.s1437")} {resource}</span>
            <Link href={availabilityHref} className="text-sky-700 dark:text-sky-400 hover:underline inline-flex items-center gap-1">
              <CalendarDays className="w-3.5 h-3.5" />
              <span>{_t("ui.s1628")}</span>
            </Link>
          </div>
          {safeRef ? (
            <p className="text-xs text-sky-700 dark:text-sky-300 bg-sky-500/10 border border-sky-500/30 rounded-lg px-3 py-2">
              {_t("ui.s1480")} <span className="font-mono">{safeRef}</span>
            </p>
          ) : null}
        </header>

        {/* Price (incl. 15% VAT) + Ministry of Tourism License Number & Classification Card */}
        <section
          aria-label={_t("ui.s0638")}
          className="rounded-2xl border border-line bg-surface p-4 space-y-3 shadow-sm"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <div className="text-xs text-muted">
                {unitInfo?.vatRegistered
                  ? _t("ui.s0636")
                  : _t("ui.s0635")}
              </div>
              {loadingUnit && !unitInfo ? (
                <div className="text-sm text-muted inline-flex items-center gap-1.5 mt-0.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{_t("ui.s1174")}</span>
                </div>
              ) : unitInfo?.totalInclVat !== null && unitInfo?.totalInclVat !== undefined ? (
                <div className="space-y-0.5">
                  <div className="text-xl font-bold text-foreground">
                    {unitInfo.totalInclVat.toFixed(2)} {unitInfo.currency || "SAR"}{" "}
                    <span className="text-xs font-normal text-muted">
                      ({unitInfo.nights} {unitInfo.nights === 1 ? _t("ui.s1791") : _t("ui.s1789")}
                      {unitInfo.vatRegistered ? _t("ui.s2112") : ""})
                    </span>
                  </div>
                  {unitInfo.vatRegistered &&
                  unitInfo.subtotal !== null &&
                  unitInfo.subtotal !== undefined &&
                  unitInfo.vatAmount !== null &&
                  unitInfo.vatAmount !== undefined ? (
                    <div className="text-[11px] text-muted">
                      {_t("ui.s0721")} {unitInfo.subtotal.toFixed(2)} {unitInfo.currency || "SAR"} {_t("ui.s0010")} {unitInfo.vatAmount.toFixed(2)} {unitInfo.currency || "SAR"}
                    </div>
                  ) : null}
                </div>
              ) : unitInfo?.nightlyRate !== null && unitInfo?.nightlyRate !== undefined ? (
                <div className="text-xl font-bold text-foreground">
                  {unitInfo.nightlyRate.toFixed(2)} {unitInfo.currency || "SAR"}{" "}
                  <span className="text-xs font-normal text-muted">
                    {unitInfo.vatRegistered
                      ? unitInfo.pricesIncludeVat === false
                        ? _t("ui.s0018")
                        : _t("ui.s0019")
                      : _t("ui.s0017")}
                  </span>
                </div>
              ) : (
                <div className="text-sm font-medium text-foreground/85">
                  {unitInfo?.vatRegistered
                    ? _t("ui.s2100")
                    : _t("ui.s2099")}
                </div>
              )}
            </div>

            {unitInfo?.lodgingType && unitInfo.lodgingType !== "unset" ? (
              <span className="text-xs px-2.5 py-1 rounded-full bg-surface-2 border border-line text-foreground">
                {LODGING_TYPE_LABELS_AR[unitInfo.lodgingType]}
              </span>
            ) : null}
          </div>

          {(unitInfo?.licenseNumber || unitInfo?.classification) ? (
            <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-line text-xs text-muted">
              {unitInfo.licenseNumber ? (
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>{_t("ui.s1421")}</span>
                  <strong className="font-mono text-foreground">{unitInfo.licenseNumber}</strong>
                </span>
              ) : null}
              {unitInfo.classification ? (
                <span className="inline-flex items-center gap-1.5">
                  <Award className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  <span>{_t("ui.s0531")}</span>
                  <strong className="text-foreground">{unitInfo.classification}</strong>
                </span>
              ) : null}
            </div>
          ) : null}
        </section>

        {confirmation ? (
          <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-6 space-y-5">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-bold text-lg">
                <CheckCircle2 className="w-6 h-6" />
                <span>{_t("ui.s0869")}</span>
              </div>
              <p className="text-xs text-muted">
                {_t("ui.s1414")}{" "}
                <span className="font-mono text-foreground">{confirmation.bookingId}</span>
              </p>
            </div>

            {/* Bilingual (AR + EN) Compliance Details */}
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs border-t border-emerald-500/20 pt-4">
              <div className="rounded-xl bg-surface border border-line p-3 space-y-0.5">
                <dt className="text-muted">{_t("ui.s0483")}</dt>
                <dd className="font-semibold text-foreground">{confirmation.tradeNameAr}</dd>
                {confirmation.tradeNameEn !== confirmation.tradeNameAr ? (
                  <dd dir="ltr" className="text-muted text-end">{confirmation.tradeNameEn}</dd>
                ) : null}
              </div>

              <div className="rounded-xl bg-surface border border-line p-3 space-y-0.5">
                <dt className="text-muted">{_t("ui.s1400")}</dt>
                <dd className="font-mono font-semibold text-foreground">
                  {confirmation.licenseNumber || "—"}
                </dd>
              </div>

              <div className="rounded-xl bg-surface border border-line p-3 space-y-0.5">
                <dt className="text-muted">{_t("ui.s0530")}</dt>
                <dd className="font-semibold text-foreground">{confirmation.classificationAr}</dd>
                <dd dir="ltr" className="text-muted text-end">{confirmation.classificationEn}</dd>
              </div>

              <div className="rounded-xl bg-surface border border-line p-3 space-y-0.5">
                <dt className="text-muted">{_t("ui.s1108")}</dt>
                <dd className="font-mono font-semibold text-foreground">
                  {confirmation.checkinDate} → {confirmation.checkoutDate}
                </dd>
                <dd className="text-muted">
                  {confirmation.nights} {confirmation.nights === 1 ? _t("ui.s1791") : _t("ui.s1789")} / {confirmation.nights}{" "}
                  {confirmation.nights === 1 ? "night" : "nights"}
                </dd>
              </div>

              <div className="sm:col-span-2 rounded-xl bg-surface border border-line p-3 space-y-1">
                <dt className="text-muted">
                  {confirmation.vatRegistered
                    ? _t("ui.s0463")
                    : _t("ui.s0461")}
                </dt>
                {confirmation.totalInclVat !== null ? (
                  <>
                    <dd className="text-base font-bold text-emerald-700 dark:text-emerald-300">
                      {confirmation.totalInclVat.toFixed(2)} {confirmation.currency}
                    </dd>
                    {confirmation.vatRegistered &&
                    confirmation.subtotal !== null &&
                    confirmation.vatAmount !== null ? (
                      <dd className="text-[11px] text-muted">
                        {_t("ui.s0720")} {confirmation.subtotal.toFixed(2)} {confirmation.currency} {_t("ui.s2115")} {confirmation.vatAmount.toFixed(2)} {confirmation.currency}
                      </dd>
                    ) : null}
                  </>
                ) : (
                  <>
                    <dd className="font-semibold text-foreground">
                      {confirmation.vatRegistered
                        ? _t("ui.s2102")
                        : _t("ui.s2101")}
                    </dd>
                    <dd dir="ltr" className="text-muted text-end">
                      {confirmation.vatRegistered
                        ? "Confirmed by property (inclusive of 15% VAT)"
                        : "Confirmed by property"}
                    </dd>
                  </>
                )}
              </div>

              <div className="sm:col-span-2 rounded-xl bg-surface border border-line p-3 space-y-1.5">
                <dt className="text-muted">
                  {_t("ui.s0168")}
                </dt>
                <dd className="text-foreground">
                  {_t("ui.s0923")} {confirmation.policies.checkinTimeAr} {_t("ui.s2117")}{" "}
                  {confirmation.policies.checkoutTimeAr}
                </dd>
                <dd dir="ltr" className="text-muted text-end">
                  Check-in: {confirmation.policies.checkinTimeEn} • Check-out:{" "}
                  {confirmation.policies.checkoutTimeEn}
                </dd>
              </div>

              <div className="sm:col-span-2 rounded-xl bg-surface border border-line p-3 space-y-1.5">
                <dt className="text-muted">
                  {_t("ui.s1473")}
                </dt>
                <dd className="text-foreground">{confirmation.policies.cancellationPolicyAr}</dd>
                <dd dir="ltr" className="text-muted text-end">
                  {confirmation.policies.cancellationPolicyEn}
                </dd>
              </div>
            </dl>

            <p className="text-xs text-muted">
              {_t("ui.s0751")} {confirmation.source === "referral" ? _t("ui.s0191") : _t("ui.s1237")}
              {confirmation.referralCode ? ` (${confirmation.referralCode})` : ""}
            </p>
          </div>
        ) : directBookingBlocked ? (
          <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-6 space-y-3">
            <div className="flex items-center gap-2 text-amber-800 dark:text-amber-300 font-bold text-base">
              <AlertTriangle className="w-5 h-5" />
              <span>
                {isPrivateHospitality
                  ? PRIVATE_HOSPITALITY_BOOKING_NOTE_AR
                  : _t("ui.s0568")}
              </span>
            </div>
            <p className="text-sm text-foreground/85">
              {isPrivateHospitality
                ? _t("ui.s2068")
                : unitInfo?.bookingGateMessage || _t("ui.s2086")}
            </p>
            <Link
              href={availabilityHref}
              className="inline-flex items-center gap-1.5 text-xs text-sky-700 dark:text-sky-300 hover:underline"
            >
              <CalendarDays className="w-4 h-4" />
              <span>{_t("ui.s0685")}</span>
            </Link>
          </div>
        ) : loadingUnit ? (
          <div className="rounded-2xl border border-line bg-surface p-8 flex items-center justify-center gap-2 text-sm text-muted">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>{_t("storefront.booking.checkingAvailability")}</span>
          </div>
        ) : (
          <form
            onSubmit={handleSubmit}
            className="rounded-2xl border border-line bg-surface p-5 space-y-4 shadow-sm"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block space-y-1 text-sm">
                <span className="text-foreground/85">{_t("ui.s0885")}</span>
                <LocalizedDateInput
                  value={checkin}
                  onChange={setCheckin}
                  required
                  className="w-full rounded-xl bg-background border border-line px-3 py-2 text-foreground"
                />
              </label>
              <label className="block space-y-1 text-sm">
                <span className="text-foreground/85">{_t("ui.s0882")}</span>
                <LocalizedDateInput
                  value={checkout}
                  onChange={setCheckout}
                  required
                  className="w-full rounded-xl bg-background border border-line px-3 py-2 text-foreground"
                />
              </label>
            </div>

            <label className="block space-y-1 text-sm">
              <span className="text-foreground/85">{_t("ui.s1564")}</span>
              <input
                type="number"
                min={1}
                max={50}
                value={guests}
                onChange={(e) => setGuests(e.target.value)}
                required
                className="w-full rounded-xl bg-background border border-line px-3 py-2 text-foreground"
              />
            </label>

            <label className="block space-y-1 text-sm">
              <span className="text-foreground/85">{_t("ui.s0485")}</span>
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                required
                className="w-full rounded-xl bg-background border border-line px-3 py-2 text-foreground"
              />
            </label>

            <label className="block space-y-1 text-sm">
              <span className="text-foreground/85">{_t("ui.s0507")}</span>
              <input
                type="email"
                value={customerEmail}
                onChange={(e) => setCustomerEmail(e.target.value)}
                required
                className="w-full rounded-xl bg-background border border-line px-3 py-2 text-foreground"
              />
            </label>

            <label className="block space-y-1 text-sm">
              <span className="text-foreground/85">{_t("ui.s1403")}</span>
              <input
                type="tel"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                className="w-full rounded-xl bg-background border border-line px-3 py-2 text-foreground"
              />
            </label>

            {/* Pre-Payment Disclosure: Cancellation/Refund & Check-in/Check-out Policies (AR + EN) */}
            {unitInfo?.policies ? (
              <section
                aria-label={_t("ui.s1471")}
                className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-3.5 space-y-2.5 text-xs"
              >
                <div className="font-semibold text-sky-800 dark:text-sky-200 flex items-center gap-1.5">
                  <FileText className="w-4 h-4" />
                  <span>{_t("ui.s0643")}</span>
                </div>
                <div className="space-y-1 text-foreground/85">
                  <div className="inline-flex items-center gap-1.5 font-medium text-foreground">
                    <Clock className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                    <span>{_t("ui.s0169")}</span>
                  </div>
                  <p>
                    {_t("ui.s0596")} {unitInfo.policies.checkinTimeAr} {_t("ui.s2116")} {unitInfo.policies.checkoutTimeAr}
                  </p>
                  <p dir="ltr" className="text-muted text-end">
                    Check-in: {unitInfo.policies.checkinTimeEn} • Check-out: {unitInfo.policies.checkoutTimeEn}
                  </p>
                </div>
                <div className="space-y-1 text-foreground/85 border-t border-line pt-2">
                  <div className="font-medium text-foreground">
                    {_t("ui.s1474")}
                  </div>
                  <p>{unitInfo.policies.cancellationPolicyAr}</p>
                  <p dir="ltr" className="text-muted text-end">
                    {unitInfo.policies.cancellationPolicyEn}
                  </p>
                </div>
              </section>
            ) : null}

            <label className="flex items-start gap-2.5 text-xs text-muted pt-1">
              <input
                type="checkbox"
                checked={marketingOptIn}
                onChange={(e) => setMarketingOptIn(e.target.checked)}
                className="mt-0.5 rounded border-line bg-background"
              />
              <span>
                {_t("ui.s0164")}
              </span>
            </label>

            {error ? (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-700 dark:text-rose-200">
                {error}
              </div>
            ) : null}

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 font-semibold py-2.5 flex items-center justify-center gap-2 transition cursor-pointer"
              style={
                activeTheme?.hasBrandColors
                  ? { backgroundColor: "var(--tenant-primary)", color: "var(--tenant-primary-fg)" }
                  : undefined
              }
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              <span>{_t("ui.s0871")}</span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

export default function UnitDirectBookingPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-theme-main text-muted flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin" />
        </div>
      }
    >
      <UnitDirectBookingContent />
    </Suspense>
  );
}
