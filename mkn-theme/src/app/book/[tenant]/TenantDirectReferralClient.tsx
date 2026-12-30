"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import { useSearchParams } from "next/navigation";
import { CalendarDays, ShieldCheck } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { BookingUnavailableView } from "@/components/storefront/BookingUnavailableView";
import {
  normalizeTenantDisplayName,
  resolveBookHeaderCopy,
  type BookInitialTenantData,
} from "@/lib/mken/book-page-data";
import { normalizeClickPhone } from "@/lib/mken/wa-click";
import type { TenantTranslations } from "@/lib/i18n";
import {
  resolveTenantTheme,
  tenantThemeCssVars,
  type ResolvedTenantTheme,
} from "@/lib/mken/theme";

export interface TenantDirectReferralClientProps {
  tenant: string;
  initialTenant?: BookInitialTenantData | null;
}

export default function TenantDirectReferralClient({
  tenant,
  initialTenant = null,
}: TenantDirectReferralClientProps) {
  const { locale, t: _t } = useLanguage();
  const searchParams = useSearchParams();
  const normalizedTenant = tenant.trim().toLowerCase();
  const matchedInitial =
    initialTenant && initialTenant.slug === normalizedTenant ? initialTenant : null;

  const [bookingEnabled, setBookingEnabled] = useState<boolean>(
    () => matchedInitial?.bookingEnabled ?? true
  );
  const [rawTenantName, setRawTenantName] = useState<string>(() => matchedInitial?.name || "");
  const [tenantLogo, setTenantLogo] = useState<string>(() => matchedInitial?.logo || "");
  const [rawTenantTagline, setRawTenantTagline] = useState<string>(
    () => matchedInitial?.tagline || ""
  );
  const [tenantWhatsapp, setTenantWhatsapp] = useState<string>(
    () => matchedInitial?.whatsapp || ""
  );
  const [tenantAccentColor, setTenantAccentColor] = useState<string>(
    () => matchedInitial?.accentColor || ""
  );
  const [tenantTheme, setTenantTheme] = useState<ResolvedTenantTheme | null>(
    () => matchedInitial?.resolvedTheme ?? null
  );
  const [tenantTranslations, setTenantTranslations] = useState<TenantTranslations | undefined>(
    () => matchedInitial?.translations
  );

  useEffect(() => {
    if (!normalizedTenant || matchedInitial) return;
    let cancelled = false;
    fetch(`/api/clients/${encodeURIComponent(normalizedTenant)}`, { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => {
        if (cancelled || !data?.success || !data.client) return;
        setBookingEnabled(data.contactExtras?.bookingEnabled !== false);
        setRawTenantName(normalizeTenantDisplayName(normalizedTenant, data.client.name));
        setTenantLogo(typeof data.client.logo === "string" ? data.client.logo : "");
        setRawTenantTagline(typeof data.client.tagline === "string" ? data.client.tagline.trim() : "");
        const waEnabled = data.contactExtras?.whatsappEnabled !== false;
        setTenantWhatsapp(
          waEnabled && typeof data.client.whatsapp === "string"
            ? normalizeClickPhone(data.client.whatsapp)
            : ""
        );
        const customAccent =
          data.resolvedTheme?.hasBrandColors && typeof data.resolvedTheme?.primaryColor === "string"
            ? data.resolvedTheme.primaryColor.trim()
            : data.appearance?.themeKind === "custom" &&
                typeof data.appearance?.customTheme?.accentColor === "string"
              ? data.appearance.customTheme.accentColor.trim()
              : "";
        setTenantAccentColor(customAccent);
        setTenantTheme(
          data.resolvedTheme ||
            resolveTenantTheme({
              theme: data.theme ?? data.appearance?.theme,
              customThemes: data.appearance?.customThemes,
              forceId: data.appearance?.resolvedTheme,
              activeCustomTheme: data.appearance?.customTheme,
            })
        );
        setTenantTranslations(data.translations);
      })
      .catch(() => {
        /* keep default when network fails */
      });
    return () => {
      cancelled = true;
    };
  }, [normalizedTenant, matchedInitial]);

  const { tenantName, tenantTagline } = useMemo(
    () =>
      resolveBookHeaderCopy({
        rawTenantName,
        rawTenantTagline,
        tenantSlug: normalizedTenant,
        locale,
        translations: tenantTranslations,
        brandName: _t("brand.name"),
        bookingTitle: _t("storefront.booking.title"),
      }),
    [rawTenantName, rawTenantTagline, normalizedTenant, locale, tenantTranslations, _t]
  );

  if (normalizedTenant && !bookingEnabled) {
    return (
      <BookingUnavailableView
        tenantSlug={normalizedTenant}
        tenantName={tenantName}
        tenantLogo={tenantLogo}
        tenantTagline={tenantTagline}
        tenantHome={`/subscriber/${normalizedTenant}`}
        accentColor={tenantAccentColor || undefined}
        theme={tenantTheme}
        whatsappHref={tenantWhatsapp ? `https://wa.me/${tenantWhatsapp}` : ""}
      />
    );
  }

  const rawRef = (searchParams.get("ref") || "").trim().toLowerCase();
  const safeRef = /^[a-z0-9_-]{2,64}$/.test(rawRef) ? rawRef : "";

  const bookSlotsHref = (
    safeRef
      ? `/book/calendar?tenant=${encodeURIComponent(normalizedTenant)}&ref=${encodeURIComponent(safeRef)}`
      : `/book/calendar?tenant=${encodeURIComponent(normalizedTenant)}`
  ) as Route;

  const customerCalHref = `/book/${encodeURIComponent(normalizedTenant)}/calendar` as Route;

  const hasBrandColors = Boolean(tenantTheme?.hasBrandColors);
  const themeVars = tenantTheme ? tenantThemeCssVars(tenantTheme) : undefined;

  return (
    <div
      data-storefront-theme={tenantTheme?.mode || "dark"}
      className="min-h-screen bg-slate-950 text-slate-100 p-4 sm:p-8 flex items-center justify-center dark"
      style={{
        ...themeVars,
        ...(tenantTheme?.isDark ? { backgroundColor: "var(--tenant-bg)", color: "var(--tenant-text)" } : {}),
      } as React.CSSProperties}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-slate-800 bg-slate-900/80 p-6 space-y-6"
        style={
          tenantTheme?.isDark
            ? { backgroundColor: "var(--tenant-surface)", borderColor: "var(--tenant-border)" }
            : undefined
        }
      >
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 text-xs text-emerald-400">
            <ShieldCheck className="w-4 h-4" />
            <span>{_t("ui.s1238")}</span>
          </div>
          <h1 className="text-2xl font-bold text-white">{_t("ui.s0567")}</h1>
          <p className="text-sm text-slate-400">
            {_t("ui.s0331")}
          </p>
          {safeRef ? (
            <p className="text-xs text-sky-300 bg-sky-500/10 border border-sky-500/30 rounded-lg px-3 py-2">
              {_t("ui.s1429")} <span className="font-mono">{safeRef}</span>
            </p>
          ) : null}
        </div>

        <div className="space-y-3">
          <Link
            href={bookSlotsHref}
            className="w-full rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold py-3 px-4 flex items-center justify-center gap-2 transition"
            style={
              hasBrandColors
                ? { backgroundColor: "var(--tenant-primary)", color: "var(--tenant-primary-fg)" }
                : undefined
            }
          >
            <CalendarDays className="w-4 h-4" />
            <span>{_t("ui.s0374")}</span>
          </Link>

          <Link
            href={customerCalHref}
            className="w-full rounded-xl border border-slate-700 hover:border-slate-500 text-slate-200 font-medium py-2.5 px-4 flex items-center justify-center gap-2 transition text-sm"
          >
            <span>{_t("ui.s1571")}</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
