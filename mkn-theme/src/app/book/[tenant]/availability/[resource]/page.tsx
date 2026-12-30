"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import Link from "next/link";
import type { Route } from "next";
import { CalendarDays, CheckCircle2, Clock, Loader2, Users, XCircle } from "lucide-react";
import { riyadhDateOffset } from "@/lib/calendar/riyadh-date";
import { useLanguage } from "@/context/LanguageContext";
import { LocalizedDateInput } from "@/components/ui/LocalizedDateInput";
import { BookingUnavailableView } from "@/components/storefront/BookingUnavailableView";
import {
  normalizeTenantDisplayName,
  resolveBookHeaderCopy,
} from "@/lib/mken/book-page-data";
import { normalizeClickPhone } from "@/lib/mken/wa-click";
import type { TenantTranslations } from "@/lib/i18n";

interface PublicAvailabilityPayload {
  resourceSlug: string;
  unitName?: string;
  available: boolean;
  nights: number;
  minStay: number;
  maxStay: number | null;
  closedToArrival: boolean;
  closedToDeparture: boolean;
  stopSell: boolean;
  lastSyncAt: string | null;
  lodgingType?: string;
  licenseNumber?: string | null;
  classification?: string | null;
  directBookingAllowed?: boolean;
  onlinePaymentAllowed?: boolean;
  bookingGateMessage?: string | null;
}

function defaultDateOffset(days: number): string {
  return riyadhDateOffset(days);
}

function UnitAvailabilityContent() {
  const { locale, t: _t } = useLanguage();
  const params = useParams<{ tenant: string; resource: string }>();
  const searchParams = useSearchParams();

  const tenant = String(params?.tenant || "").trim().toLowerCase();
  const resource = String(params?.resource || "").trim().toLowerCase();
  const refCode = (searchParams.get("ref") || "").trim().toLowerCase();

  const [bookingEnabled, setBookingEnabled] = useState(true);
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<PublicAvailabilityPayload | null>(null);

  const handleCheck = useCallback(
    async (e?: React.FormEvent) => {
      if (e) e.preventDefault();
      if (!tenant || !resource) return;
      setBusy(true);
      setError("");
      try {
        const qs = new URLSearchParams({
          checkin,
          checkout,
          guests: String(Math.max(1, Number(guests) || 1)),
        });
        const res = await fetch(
          `/api/public/availability/${encodeURIComponent(tenant)}/${encodeURIComponent(resource)}?${qs.toString()}`
        );
        if (res.status === 404) {
          setResult(null);
          setError(_t("ui.s0802"));
          return;
        }
        if (res.status === 429) {
          setResult(null);
          setError(_t("ui.s1030"));
          return;
        }
        if (!res.ok) {
          setResult(null);
          setError(_t("ui.s2083"));
          return;
        }
        const data = (await res.json()) as PublicAvailabilityPayload;
        setResult(data);
      } catch {
        setError(_t("ui.s0948"));
      } finally {
        setBusy(false);
      }
    },
    [tenant, resource, checkin, checkout, guests]
  );

  const directBookQuery = new URLSearchParams({ checkin, checkout, guests });
  if (refCode) directBookQuery.set("ref", refCode);
  const directBookHref =
    `/book/${encodeURIComponent(tenant)}/${encodeURIComponent(resource)}?${directBookQuery.toString()}` as Route;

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
        whatsappHref={tenantBrand.whatsapp ? `https://wa.me/${tenantBrand.whatsapp}` : ""}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-4 sm:p-8">
      <div className="max-w-xl mx-auto space-y-6">
        <header className="space-y-2">
          <div className="inline-flex items-center gap-2 text-xs text-sky-400">
            <CalendarDays className="w-4 h-4" />
            <span>{_t("ui.s0388")}</span>
          </div>
          <h1 className="text-2xl font-bold text-white">{_t("ui.s0525")}</h1>
          <p className="text-sm text-slate-400">
            {_t("ui.s0360")}
          </p>
        </header>

        <form
          onSubmit={handleCheck}
          className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1 text-sm">
              <span className="text-slate-300">{_t("ui.s0885")}</span>
              <LocalizedDateInput
                value={checkin}
                onChange={setCheckin}
                required
                className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-slate-100"
              />
            </label>
            <label className="block space-y-1 text-sm">
              <span className="text-slate-300">{_t("ui.s0882")}</span>
              <LocalizedDateInput
                value={checkout}
                onChange={setCheckout}
                required
                className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-slate-100"
              />
            </label>
          </div>

          <label className="block space-y-1 text-sm">
            <span className="inline-flex items-center gap-1.5 text-slate-300">
              <Users className="w-4 h-4" /> {_t("ui.s1564")}
            </span>
            <input
              type="number"
              min={1}
              max={50}
              value={guests}
              onChange={(e) => setGuests(e.target.value)}
              required
              className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-slate-100"
            />
          </label>

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 font-semibold py-2.5 flex items-center justify-center gap-2 transition"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
            <span>{_t("ui.s1628")}</span>
          </button>
        </form>

        {error ? (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200">
            {error}
          </div>
        ) : null}

        {result ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5 space-y-4">
            <div className="flex items-center gap-2.5">
              {result.available ? (
                <CheckCircle2 className="w-6 h-6 text-emerald-400" />
              ) : (
                <XCircle className="w-6 h-6 text-rose-400" />
              )}
              <div>
                <h2 className="font-bold text-lg text-white">
                  {result.available ? _t("ui.s0803") : _t("ui.s0801")}
                </h2>
                <p className="text-xs text-slate-400">{_t("ui.s1565")} {result.nights}</p>
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-3 text-xs text-slate-300 border-t border-slate-800 pt-3">
              <div>
                <dt className="text-slate-500">{_t("ui.s0571")}</dt>
                <dd className="font-medium">{result.minStay} {_t("ui.s1791")}</dd>
              </div>
              <div>
                <dt className="text-slate-500">{_t("ui.s0573")}</dt>
                <dd className="font-medium">
                  {result.maxStay !== null ? `${result.maxStay} ليلة` : _t("ui.s1607")}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">{_t("ui.s1678")}</dt>
                <dd className="font-medium">
                  {result.closedToArrival
                    ? _t("ui.s1903")
                    : result.closedToDeparture
                      ? _t("ui.s1902")
                      : result.stopSell
                        ? _t("ui.s1968")
                        : _t("ui.s1731")}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 inline-flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" /> {_t("ui.s0092")}
                </dt>
                <dd className="font-medium">
                  {result.lastSyncAt
                    ? new Date(result.lastSyncAt).toLocaleString("ar-SA")
                    : _t("ui.s1797")}
                </dd>
              </div>
            </dl>

            {result.licenseNumber || result.classification ? (
              <div className="flex flex-wrap gap-3 text-xs text-slate-300 border-t border-slate-800 pt-3">
                {result.licenseNumber ? (
                  <span>
                    {_t("ui.s1401")} <strong className="font-mono text-white">{result.licenseNumber}</strong>
                  </span>
                ) : null}
                {result.classification ? (
                  <span>
                    {_t("ui.s0531")} <strong className="text-white">{result.classification}</strong>
                  </span>
                ) : null}
              </div>
            ) : null}

            {result.available ? (
              result.directBookingAllowed === false ? (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200 text-center font-medium">
                  {result.lodgingType === "private_hospitality"
                    ? _t("ui.s0570")
                    : result.bookingGateMessage || _t("ui.s0569")}
                </div>
              ) : (
                <Link
                  href={directBookHref}
                  className="block w-full text-center rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold py-2.5 transition"
                >
                  {_t("ui.s0724")}
                </Link>
              )
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default function UnitAvailabilityPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-950 text-slate-300 flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin" />
        </div>
      }
    >
      <UnitAvailabilityContent />
    </Suspense>
  );
}
