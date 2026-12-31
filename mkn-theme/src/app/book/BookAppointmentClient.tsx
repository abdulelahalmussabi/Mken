"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import type { Route } from "next";
import { useSearchParams } from "next/navigation";
import { tenantSafeCopy, useOccasion } from "@/context/OccasionContext";
import { useApp } from "@/context/AppContext";
import { OccasionSymbolsStrip } from "@/components/occasions/OccasionSymbolsStrip";
import { BrandCutout } from "@/components/PlatformMark";
import { applyDocumentIcon, brandIconPath, isUsableLogoSrc, resolveLogoRenderSrc } from "@/lib/mken/logo-crop";
import {
  buildBookingSlotsForDate,
  isLodgingTenant,
  type TenantWorkingHoursConfig,
} from "@/lib/mken/booking-slots";
import {
  Sparkles,
  CheckCircle2,
  Building2,
  Tag,
  Send,
  Loader2,
} from "lucide-react";
import { WhatsappCta } from "@/components/social/NeonSocialIcons";
import { submitPublicBooking } from "@/lib/mken/book-request";
import { normalizeClickPhone } from "@/lib/mken/wa-click";
import { useLanguage } from "@/context/LanguageContext";
import { useStorefrontColorSchemeSync } from "@/context/ColorSchemeContext";
import { resolveMerchantService } from "@/lib/i18n/tenant-content";
import type { TenantTranslations } from "@/lib/i18n/config";
import { LocalizedDateInput } from "@/components/ui/LocalizedDateInput";
import { BookingUnavailableView } from "@/components/storefront/BookingUnavailableView";
import {
  normalizeTenantDisplayName,
  resolveBookHeaderCopy,
  type BookCatalogService,
  type BookInitialTenantData,
} from "@/lib/mken/book-page-data";
import {
  adaptResolvedTenantTheme,
  getContrastTextColor,
  hexToRgba,
  normalizeTenantTheme,
  readableAccentOnSurface,
  resolveTenantTheme,
  tenantThemeCssVars,
  type ResolvedTenantTheme,
  type TenantThemeConfig,
} from "@/lib/mken/theme";

interface ServiceOption {
  id: string;
  name: string;
  duration: string;
  price: string;
  desc: string;
}

declare global {
  interface Window {
    Moyasar?: { init: (opts: Record<string, unknown>) => void };
  }
}

function readableOn(hex: string): string {
  return getContrastTextColor(hex);
}

export function BookingSkeleton() {
  return (
    <div className="min-h-screen bg-background" aria-busy="true" aria-live="polite">
      <header className="h-20 border-b border-line" />
      <main className="max-w-4xl mx-auto px-4 py-10 space-y-8">
        <div className="h-24 rounded-2xl bg-surface border border-line" />
        <div className="min-h-[16rem] rounded-3xl bg-surface border border-line" />
        <div className="min-h-[12rem] rounded-3xl bg-surface border border-line" />
        <div className="min-h-[18rem] rounded-3xl bg-surface border border-line" />
        <div className="h-14 rounded-2xl bg-surface border border-line" />
      </main>
    </div>
  );
}

export interface BookAppointmentClientProps {
  initialSlug?: string;
  initialServiceId?: string;
  initialTenant?: BookInitialTenantData | null;
}

export default function BookAppointmentClient({
  initialSlug = "",
  initialServiceId = "",
  initialTenant = null,
}: BookAppointmentClientProps) {
  const { locale, t: _t } = useLanguage();
  const searchParams = useSearchParams();
  const { currentSlug, occasionDetails } = useOccasion();
  const querySlug = searchParams.get("tenant") || searchParams.get("store") || searchParams.get("client");
  const queryServiceId = (searchParams.get("service") || initialServiceId || "").trim();
  const tenantSlug = (currentSlug || querySlug || initialSlug || "").trim().toLowerCase();
  const tenantHome = (tenantSlug ? `/subscriber/${tenantSlug}` : "/") as Route;

  const matchedInitial =
    initialTenant && initialTenant.slug === tenantSlug ? initialTenant : null;

  const { showToast } = useApp();

  const [selectedServiceId, setSelectedServiceId] = useState<string>(() => {
    const services = matchedInitial?.services || [];
    if (queryServiceId && services.some((s) => s.id === queryServiceId)) return queryServiceId;
    if (queryServiceId && !matchedInitial) return queryServiceId;
    return services[0]?.id || "";
  });
  const [rawServices, setRawServices] = useState<BookCatalogService[]>(
    () => matchedInitial?.services || []
  );
  const [tenantTranslations, setTenantTranslations] = useState<TenantTranslations | undefined>(
    () => matchedInitial?.translations
  );
  const [loadedCatalogSlug, setLoadedCatalogSlug] = useState<string>(
    () => matchedInitial?.slug || ""
  );
  const [workingHours, setWorkingHours] = useState<TenantWorkingHoursConfig | null>(
    () => matchedInitial?.workingHours ?? null
  );
  const [isLodging, setIsLodging] = useState<boolean>(() => matchedInitial?.isLodging ?? false);
  const [bookingEnabled, setBookingEnabled] = useState<boolean>(
    () => matchedInitial?.bookingEnabled ?? true
  );
  const [whatsappEnabled, setWhatsappEnabled] = useState<boolean>(
    () => matchedInitial?.whatsappEnabled ?? true
  );
  const [tenantWhatsapp, setTenantWhatsapp] = useState<string>(
    () => (matchedInitial?.whatsappEnabled === false ? "" : matchedInitial?.whatsapp || "")
  );
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [selectedTime, setSelectedTime] = useState<string>("16:00");
  const [clientName, setClientName] = useState<string>("");
  const [clientPhone, setClientPhone] = useState<string>("");
  const [notes, setNotes] = useState<string>("");
  const [vehicleType, setVehicleType] = useState<string>("");
  const [vehiclePlate, setVehiclePlate] = useState<string>("");
  const safePromoSlogan = tenantSlug ? tenantSafeCopy(occasionDetails.slogan) : "";
  const safePromoDiscount = tenantSlug ? tenantSafeCopy(occasionDetails.discountText) : "";
  const safePromoCoupon = tenantSlug ? tenantSafeCopy(occasionDetails.couponCode) : "";
  const [couponInput, setCouponInput] = useState<string>(safePromoCoupon);
  const [couponApplied, setCouponApplied] = useState<boolean>(Boolean(safePromoCoupon));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [rawTenantName, setRawTenantName] = useState<string>(() => matchedInitial?.name || "");
  const [tenantLogo, setTenantLogo] = useState<string>(() => matchedInitial?.logo || "");
  const [rawTenantTagline, setRawTenantTagline] = useState<string>(
    () => matchedInitial?.tagline || ""
  );
  const [tenantAccentColor, setTenantAccentColor] = useState<string>(
    () => matchedInitial?.accentColor || ""
  );
  const [tenantThemeConfig, setTenantThemeConfig] = useState<TenantThemeConfig | undefined>(
    () => matchedInitial?.theme
  );
  const [tenantResolvedTheme, setTenantResolvedTheme] = useState<ResolvedTenantTheme | null>(
    () => matchedInitial?.resolvedTheme ?? null
  );
  const [tenantDarkModeEnabled, setTenantDarkModeEnabled] = useState<boolean>(
    () => matchedInitial?.darkModeEnabled ?? true
  );
  const [payState, setPayState] = useState<"idle" | "loading" | "form" | "paid" | "error">("idle");
  const [payMessage, setPayMessage] = useState("");
  const [payAmount, setPayAmount] = useState<number | null>(null);
  const [payCurrency, setPayCurrency] = useState("SAR");
  const hydratedSlugRef = useRef<string>(matchedInitial?.slug || "");

  const aptId = (searchParams.get("apt_id") || "").trim();
  const isPaymentCallback = searchParams.get("payment_callback") === "1";
  const catalogLoading = Boolean(tenantSlug && !aptId && loadedCatalogSlug !== tenantSlug);
  const baseResolvedTheme = useMemo(
    () =>
      tenantResolvedTheme ||
      resolveTenantTheme({
        theme: tenantThemeConfig,
        fallbackPrimary: tenantAccentColor || occasionDetails.accentColor,
      }),
    [tenantResolvedTheme, tenantThemeConfig, tenantAccentColor, occasionDetails.accentColor]
  );
  const effectiveScheme = useStorefrontColorSchemeSync({
    defaultScheme: baseResolvedTheme.defaultMode ?? baseResolvedTheme.mode,
    darkEnabled: tenantDarkModeEnabled,
    active: Boolean(tenantSlug),
  });
  const resolvedTheme = useMemo(
    () => adaptResolvedTenantTheme(baseResolvedTheme, effectiveScheme),
    [baseResolvedTheme, effectiveScheme]
  );
  const hasBrandColors = resolvedTheme.hasBrandColors;
  const isDarkStorefront = resolvedTheme.isDark;
  const themeCssVars = useMemo(() => tenantThemeCssVars(resolvedTheme), [resolvedTheme]);
  const effectiveAccentColor = hasBrandColors
    ? resolvedTheme.primaryColor
    : occasionDetails.id !== "none"
      ? occasionDetails.accentColor
      : tenantAccentColor || occasionDetails.accentColor;
  const readableAccent = readableAccentOnSurface(
    resolvedTheme.accentColor,
    resolvedTheme.surfaceColor
  );

  // Sync coupon when occasion changes
  useEffect(() => {
    setCouponInput(safePromoCoupon);
    setCouponApplied(Boolean(safePromoCoupon));
  }, [safePromoCoupon]);

  useEffect(() => {
    if (!aptId) return;
    let cancelled = false;
    setPayState("loading");

    if (!document.getElementById("moyasar-css")) {
      const css = document.createElement("link");
      css.id = "moyasar-css";
      css.rel = "stylesheet";
      css.href = "https://cdn.moyasar.com/mpf/1.14.0/moyasar.css";
      document.head.appendChild(css);
    }
    if (!document.getElementById("moyasar-js")) {
      const script = document.createElement("script");
      script.id = "moyasar-js";
      script.src = "https://cdn.moyasar.com/mpf/1.14.0/moyasar.js";
      document.body.appendChild(script);
    }

    fetch(`/api/public/appointments/${encodeURIComponent(aptId)}`)
      .then((res) => res.json())
      .then(async (data) => {
        if (cancelled) return;
        if (!data?.success || !data.appointment) {
          setPayState("error");
          setPayMessage("الموعد غير موجود.");
          return;
        }
        if (data.appointment.payment_status === "paid" || isPaymentCallback) {
          setPayState("paid");
          setPayMessage("تم تأكيد الدفع. موعدك مؤكد.");
          return;
        }
        const amount = Number(data.appointment.payment_amount);
        if (!amount || amount <= 0) {
          setPayState("error");
          setPayMessage("لا توجد مبالغ مستحقة لهذا الموعد.");
          return;
        }
        if (!data.payment?.enabled || !data.payment.publishableKey) {
          setPayState("error");
          setPayMessage("نظام الدفع غير مفعّل حالياً.");
          return;
        }
        setPayAmount(amount);
        setPayCurrency(data.payment.currency || "SAR");
        setPayState("form");

        const waitForMoyasar = () =>
          new Promise<void>((resolve) => {
            const tick = () => {
              if (window.Moyasar) resolve();
              else setTimeout(tick, 80);
            };
            tick();
          });
        await waitForMoyasar();
        if (cancelled) return;
        const moyasar = window.Moyasar;
        if (!moyasar) return;

        const origin = window.location.origin + window.location.pathname;
        moyasar.init({
          element: "#booking-moyasar-form",
          amount: Math.round(amount * 100),
          currency: data.payment.currency || "SAR",
          description: "دفع حجز",
          publishable_api_key: data.payment.publishableKey,
          callback_url: `${origin}?payment_callback=1&apt_id=${encodeURIComponent(aptId)}`,
          methods: ["creditcard", "mada", "applepay"],
          metadata: {
            appointment_id: data.appointment.id,
            tenant_slug: data.appointment.tenant_slug,
            type: "booking",
          },
        });
      })
      .catch(() => {
        if (cancelled) return;
        setPayState("error");
        setPayMessage("تعذّر تحميل بيانات الموعد.");
      });

    return () => {
      cancelled = true;
    };
  }, [aptId, isPaymentCallback]);

  useEffect(() => {
    applyDocumentIcon(brandIconPath(tenantSlug || undefined));
  }, [tenantSlug]);

  useEffect(() => {
    if (aptId) return;

    if (!tenantSlug) {
      hydratedSlugRef.current = "";
      setRawTenantName("");
      setTenantLogo("");
      setRawTenantTagline("");
      setTenantWhatsapp("");
      setTenantAccentColor("");
      setTenantThemeConfig(undefined);
      setTenantResolvedTheme(null);
      setTenantDarkModeEnabled(true);
      setRawServices([]);
      setTenantTranslations(undefined);
      setWorkingHours(null);
      setIsLodging(false);
      setBookingEnabled(true);
      setWhatsappEnabled(true);
      return;
    }

    if (initialTenant && initialTenant.slug === tenantSlug) {
      if (hydratedSlugRef.current === tenantSlug) {
        return;
      }
      hydratedSlugRef.current = tenantSlug;
      setRawTenantName(initialTenant.name);
      setTenantLogo(initialTenant.logo);
      setRawTenantTagline(initialTenant.tagline);
      const initWaOn = initialTenant.whatsappEnabled !== false;
      setWhatsappEnabled(initWaOn);
      setTenantWhatsapp(initWaOn ? initialTenant.whatsapp : "");
      setTenantAccentColor(initialTenant.accentColor || "");
      setTenantThemeConfig(initialTenant.theme);
      setTenantResolvedTheme(initialTenant.resolvedTheme ?? null);
      setTenantDarkModeEnabled(initialTenant.darkModeEnabled !== false);
      setTenantTranslations(initialTenant.translations);
      setRawServices(initialTenant.services);
      setSelectedServiceId((current) => {
        if (current && initialTenant.services.some((s) => s.id === current)) return current;
        if (queryServiceId && initialTenant.services.some((s) => s.id === queryServiceId)) {
          return queryServiceId;
        }
        return initialTenant.services[0]?.id || "";
      });
      setWorkingHours(initialTenant.workingHours);
      setIsLodging(initialTenant.isLodging);
      setBookingEnabled(initialTenant.bookingEnabled !== false);
      setLoadedCatalogSlug(tenantSlug);
      return;
    }
    hydratedSlugRef.current = "";
    if (loadedCatalogSlug && loadedCatalogSlug !== tenantSlug) {
      setRawTenantName("");
      setTenantLogo("");
      setRawTenantTagline("");
      setTenantWhatsapp("");
      setTenantAccentColor("");
      setTenantThemeConfig(undefined);
      setTenantResolvedTheme(null);
      setTenantDarkModeEnabled(true);
      setRawServices([]);
      setTenantTranslations(undefined);
      setWorkingHours(null);
      setIsLodging(false);
      setBookingEnabled(true);
    }

    let cancelled = false;
    fetch(`/api/clients/${encodeURIComponent(tenantSlug)}`, { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        if (!data?.success || !data.client) {
          setRawTenantName("");
          setTenantLogo("");
          setRawTenantTagline("");
          setTenantWhatsapp("");
          setTenantAccentColor("");
          setRawServices([]);
          setTenantTranslations(undefined);
          setWorkingHours(null);
          setIsLodging(false);
          return;
        }
        const name = normalizeTenantDisplayName(tenantSlug, data.client.name);
        setRawTenantName(name);
        const logo = data?.client?.logo;
        setTenantLogo(typeof logo === "string" ? logo : "");
        const tagline = data?.client?.tagline;
        setRawTenantTagline(typeof tagline === "string" ? tagline.trim() : "");
        const waEnabled = data?.contactExtras?.whatsappEnabled !== false;
        setWhatsappEnabled(waEnabled);
        const wa = data?.client?.whatsapp;
        setTenantWhatsapp(waEnabled && typeof wa === "string" ? normalizeClickPhone(wa) : "");
        const customAccent =
          data?.resolvedTheme?.hasBrandColors && typeof data?.resolvedTheme?.primaryColor === "string"
            ? data.resolvedTheme.primaryColor.trim()
            : data?.appearance?.themeKind === "custom" &&
                typeof data?.appearance?.customTheme?.accentColor === "string"
              ? data.appearance.customTheme.accentColor.trim()
              : "";
        setTenantAccentColor(customAccent);
        const nextThemeCfg = data?.theme || data?.appearance?.theme;
        setTenantThemeConfig(nextThemeCfg ? normalizeTenantTheme(nextThemeCfg) : undefined);
        setTenantResolvedTheme(
          data?.resolvedTheme ||
            resolveTenantTheme({
              theme: nextThemeCfg,
              customThemes: data?.appearance?.customThemes,
              forceId: data?.appearance?.resolvedTheme,
              activeCustomTheme: data?.appearance?.customTheme,
            })
        );
        setTenantDarkModeEnabled(data?.appearance?.darkModeEnabled !== false);
        setTenantTranslations(data?.translations);
        const services: BookCatalogService[] = Array.isArray(data?.catalog?.services)
          ? data.catalog.services.map((item: BookCatalogService) => ({
              id: item.id,
              name: item.name,
              badge: item.badge || "",
              category: item.category || "",
              duration: item.duration || "",
              price: item.price || "",
              description: item.description || "",
              features: Array.isArray(item.features) ? item.features : [],
            }))
          : [];
        setRawServices(services);
        setSelectedServiceId((current) => {
          if (current && services.some((s) => s.id === current)) return current;
          if (queryServiceId && services.some((s) => s.id === queryServiceId)) return queryServiceId;
          return services[0]?.id || "";
        });
        const wh = data?.contactExtras?.workingHours as TenantWorkingHoursConfig | undefined;
        setWorkingHours(wh && typeof wh === "object" ? wh : null);
        const lodging =
          typeof data?.contactExtras?.isLodging === "boolean"
            ? data.contactExtras.isLodging
            : isLodgingTenant({
                tenantType: data?.client?.type,
                storefrontKind: data?.catalog?.kind,
              });
        setIsLodging(lodging);
        setBookingEnabled(data?.contactExtras?.bookingEnabled !== false);
      })
      .catch(() => {
        if (cancelled) return;
        setRawTenantName("");
        setTenantLogo("");
        setRawTenantTagline("");
        setTenantWhatsapp("");
        setTenantAccentColor("");
        setRawServices([]);
        setTenantTranslations(undefined);
        setWorkingHours(null);
        setIsLodging(false);
        setBookingEnabled(true);
      })
      .finally(() => {
        if (!cancelled) setLoadedCatalogSlug(tenantSlug);
      });

    return () => {
      cancelled = true;
    };
  }, [tenantSlug, aptId, queryServiceId, initialTenant, loadedCatalogSlug]);

  const { tenantName, hasTenantDisplayName, tenantTagline } = useMemo(
    () =>
      resolveBookHeaderCopy({
        rawTenantName,
        rawTenantTagline,
        tenantSlug,
        locale,
        translations: tenantTranslations,
        brandName: _t("brand.name"),
        bookingTitle: _t("storefront.booking.title"),
      }),
    [rawTenantName, rawTenantTagline, tenantSlug, locale, tenantTranslations, _t]
  );

  const priceFallback = _t("storefront.services.priceOnRequest");
  const catalogServices = useMemo<ServiceOption[]>(
    () =>
      rawServices.map((item) => {
        const resolved = resolveMerchantService(item, locale, tenantTranslations);
        return {
          id: item.id,
          name: resolved.name,
          duration: item.duration || "",
          price: item.price || priceFallback,
          desc: resolved.description,
        };
      }),
    [rawServices, locale, tenantTranslations, priceFallback]
  );

  const selectedService = useMemo(
    () => catalogServices.find((s) => s.id === selectedServiceId) || catalogServices[0] || null,
    [catalogServices, selectedServiceId]
  );

  const handleApplyCoupon = (e: React.FormEvent) => {
    e.preventDefault();
    if (safePromoCoupon && couponInput.trim().toUpperCase() === safePromoCoupon) {
      setCouponApplied(true);
      showToast(`تم تطبيق كود الخصم (${safePromoCoupon}) بنجاح!`, "success");
    } else {
      setCouponApplied(false);
      showToast(_t("ui.s1700"), "error");
    }
  };

  const inquiryWaHref =
    whatsappEnabled && tenantWhatsapp ? `https://wa.me/${tenantWhatsapp}` : "";

  if (aptId) {
    return (
      <div
        data-storefront-theme={resolvedTheme.mode}
        data-storefront-custom-bg={resolvedTheme.hasCustomBackground ? "true" : undefined}
        data-storefront-custom-surface={resolvedTheme.hasCustomSurface ? "true" : undefined}
        className={`min-h-screen flex flex-col bg-theme-main text-foreground font-sans${isDarkStorefront ? " dark" : ""}`}
        style={themeCssVars as React.CSSProperties}
      >
        <header className="sticky top-0 z-40 bg-background/90 border-b border-line">
          <div className="max-w-lg mx-auto px-4 h-16 flex items-center justify-between">
            <span className="font-bold">{_t("ui.s0180")}</span>
            <Link href={tenantHome} className="text-sm text-muted">
              {_t("ui.s0681")}
            </Link>
          </div>
        </header>
        <main className="flex-1 max-w-lg mx-auto w-full px-4 py-8">
          {payState === "loading" ? (
            <p className="text-muted flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" /> {_t("ui.s1167")}
            </p>
          ) : null}
          {payState === "error" ? <p className="text-rose-500">{payMessage}</p> : null}
          {payState === "paid" ? (
            <p className="text-emerald-600 flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5" /> {payMessage}
            </p>
          ) : null}
          {payState === "form" ? (
            <div className="space-y-4">
              <p className="font-semibold">
                {_t("ui.s0719")} {payAmount} {payCurrency}
              </p>
              <div id="booking-moyasar-form" className="mysr-form" />
            </div>
          ) : null}
        </main>
      </div>
    );
  }

  if (tenantSlug && !bookingEnabled) {
    return (
      <BookingUnavailableView
        tenantSlug={tenantSlug}
        tenantName={tenantName}
        tenantLogo={tenantLogo}
        tenantTagline={tenantTagline}
        tenantHome={tenantHome}
        accentColor={effectiveAccentColor}
        theme={baseResolvedTheme}
        darkModeEnabled={tenantDarkModeEnabled}
        whatsappHref={inquiryWaHref}
      />
    );
  }

  const slotSchedule = buildBookingSlotsForDate(workingHours, selectedDate, 60, locale, {
    isLodging,
  });
  const effectiveTime =
    slotSchedule.slots.some((s) => s.value === selectedTime)
      ? selectedTime
      : slotSchedule.slots[0]?.value || "";

  const handleSubmitBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (slotSchedule.closed || !effectiveTime) {
      showToast(_t("ui.s0772"), "error");
      return;
    }
    if (!clientName.trim() || !clientPhone.trim() || !selectedDate || !selectedService) {
      showToast(_t("ui.s2085"), "error");
      return;
    }
    if (!tenantSlug) {
      showToast(_t("ui.s1366"), "error");
      return;
    }

    const combinedNotes = [
      vehicleType ? `نوع المركبة: ${vehicleType}` : "",
      vehiclePlate.trim() ? `رقم اللوحة: ${vehiclePlate.trim()}` : "",
      notes.trim(),
    ]
      .filter(Boolean)
      .join(" | ");

    setIsSubmitting(true);
    const result = await submitPublicBooking({
      tenant: tenantSlug,
      customerName: clientName,
      customerPhone: clientPhone,
      date: selectedDate,
      time: effectiveTime.slice(0, 5),
      serviceId: selectedService.id,
      serviceName: selectedService.name,
      servicePrice: selectedService.price,
      notes: combinedNotes,
      coupon: couponApplied && safePromoCoupon ? safePromoCoupon : undefined,
    });
    setIsSubmitting(false);
    if (result.error) {
      showToast(result.error, "error");
      return;
    }

    const text = encodeURIComponent(
      `السلام عليكم، أود تأكيد موعد حجز في *${tenantName}*:\n` +
        `• الخدمة: ${selectedService.name} (${selectedService.price})\n` +
        `• التاريخ: ${selectedDate} - الساعة ${effectiveTime}\n` +
        `• الاسم: ${clientName}\n` +
        `• الجوال: ${clientPhone}\n` +
        (combinedNotes ? `• الملاحظات: ${combinedNotes}\n` : "") +
        (couponApplied && safePromoCoupon
          ? `• كود الخصم: ${safePromoCoupon}${safePromoDiscount ? ` (${safePromoDiscount})` : ""}\n`
          : "")
    );

    showToast(`تم حفظ حجزك في تقويم ${tenantName}`, "success");
    if (whatsappEnabled && tenantWhatsapp) {
      window.open(`https://wa.me/${tenantWhatsapp}?text=${text}`, "_blank");
    }
  };

  return (
    <div
      data-storefront-theme={resolvedTheme.mode}
      data-storefront-custom-bg={resolvedTheme.hasCustomBackground ? "true" : undefined}
      data-storefront-custom-surface={resolvedTheme.hasCustomSurface ? "true" : undefined}
      className={`min-h-screen flex flex-col bg-theme-main text-foreground font-sans transition-colors duration-500 relative${isDarkStorefront ? " dark" : ""}`}
      style={{
        ...themeCssVars,
        ...(hasBrandColors ? { "--primary-accent": resolvedTheme.primaryColor } : {}),
      } as React.CSSProperties}
    >
      {/* Header Bar */}
      <header
        className="sticky top-0 z-40 bg-background/90 backdrop-blur-xl border-b border-line"
        style={
          isDarkStorefront
            ? {
                backgroundColor: hexToRgba(resolvedTheme.backgroundColor, 0.94),
                borderBottomColor: resolvedTheme.borderColor,
                color: resolvedTheme.textColor,
              }
            : undefined
        }
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-20 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 min-w-0">
            <Link
              href={tenantHome}
              aria-label={locale === "en" ? `${tenantName} home` : `الصفحة الرئيسية لـ ${tenantName}`}
              className="flex items-center gap-3 group min-w-0"
            >
              {isUsableLogoSrc(tenantLogo) ? (
                <BrandCutout src={resolveLogoRenderSrc(tenantLogo, tenantSlug)} alt={tenantName} className="h-11 sm:h-12 max-w-[4.75rem]" />
              ) : (
                <div
                  className="w-10 h-10 rounded-xl flex items-center justify-center font-extrabold text-xl shadow-lg transition-transform group-hover:scale-105 shrink-0"
                  style={{
                    backgroundColor: effectiveAccentColor,
                    color: readableOn(effectiveAccentColor),
                  }}
                >
                  <Building2 className="w-5 h-5" />
                </div>
              )}
              <div className="flex flex-col text-start min-w-0">
                <span className="font-black text-lg sm:text-xl text-foreground flex items-center gap-2 leading-tight">
                  <span className="truncate">{tenantName}</span>
                  <span
                    className="shrink-0 text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30"
                    style={
                      hasBrandColors
                        ? {
                            backgroundColor: "var(--tenant-secondary)",
                            color: "var(--tenant-secondary-fg)",
                            borderColor: "transparent",
                          }
                        : undefined
                    }
                  >
                    {_t("ui.s1240")}
                  </span>
                </span>
                {tenantTagline ? (
                  <span className="text-xs text-muted truncate">
                    {tenantTagline}
                  </span>
                ) : null}
              </div>
            </Link>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <Link
              href={tenantHome}
              aria-label={_t("ui.s1963")}
              className="px-4 py-2 bg-surface hover:bg-surface-2 text-foreground border border-line text-xs font-bold rounded-xl transition flex items-center gap-1.5"
            >
              <Building2 className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              <span>{_t("ui.s1963")}</span>
            </Link>

            {inquiryWaHref ? (
              <WhatsappCta href={inquiryWaHref} size="sm" label={_t("ui.s1115")} compactOnMobile />
            ) : null}
          </div>
        </div>
      </header>

      {/* Tenant promo — only when the facility has its own offer */}
      {(safePromoSlogan || safePromoDiscount) && (
      <div
        className="w-full py-2.5 px-4 text-center text-xs font-bold border-b border-line flex items-center justify-center gap-2 text-foreground"
        style={{
          background: `linear-gradient(90deg, var(--surface) 0%, color-mix(in srgb, ${effectiveAccentColor} 18%, var(--surface)) 50%, var(--surface) 100%)`,
        }}
      >
        <Sparkles className="w-4 h-4 text-amber-400 animate-pulse" />
        <span>
          {safePromoSlogan}
          {safePromoDiscount ? (
            <>
              {" "}
              — <strong>{safePromoDiscount}</strong>
            </>
          ) : null}
        </span>
      </div>
      )}

      {/* Main Booking Body */}
      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8 text-start">
        {/* Title */}
        <div className="space-y-2 text-center max-w-xl mx-auto">
          <h1 className="text-3xl sm:text-4xl font-black text-foreground tracking-tight">
            {hasTenantDisplayName
              ? `${_t("ui.s0334")} ${tenantName}`
              : _t("storefront.booking.title")}
          </h1>
          <p className="text-sm text-muted">
            {_t("ui.s0347")}
          </p>
          <OccasionSymbolsStrip className="justify-center pt-2" />
        </div>

        <form onSubmit={handleSubmitBooking} className="space-y-8">
          {/* Step 1: Select Service */}
          <div className="bg-surface border border-line rounded-3xl p-6 space-y-4 shadow-xl">
            <h2 className="text-lg font-bold text-foreground flex items-center gap-2">
              <span
                className="w-7 h-7 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-400 border border-amber-500/30 flex items-center justify-center text-xs font-black"
                style={
                  hasBrandColors
                    ? {
                        backgroundColor: "var(--tenant-secondary)",
                        color: "var(--tenant-secondary-fg)",
                        borderColor: "transparent",
                      }
                    : undefined
                }
              >
                1
              </span>
              {_t("ui.s0346")}
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 min-h-32">
              {catalogLoading ? (
                <div className="col-span-full flex items-center gap-2 text-sm text-muted py-4">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{_t("storefront.booking.loadingServices")}</span>
                </div>
              ) : catalogServices.length === 0 ? (
                <p className="text-sm text-slate-700 dark:text-zinc-300 min-h-16">{_t("ui.s1716")}</p>
              ) : (
                catalogServices.map((srv) => {
                const isSelected = selectedService?.id === srv.id;
                const priceLabel =
                  srv.price && /^\d+(\.\d+)?$/.test(srv.price.trim())
                    ? locale === "en"
                      ? `SAR ${srv.price.trim()}`
                      : `${srv.price.trim()} ر.س`
                    : srv.price;
                return (
                  <div
                    key={srv.id}
                    onClick={() => setSelectedServiceId(srv.id)}
                    className={`p-4 rounded-2xl border transition-all cursor-pointer flex flex-col justify-between space-y-2 ${
                      isSelected
                        ? "bg-surface-2 border-amber-500 shadow-lg ring-1 ring-amber-500"
                        : "bg-background border-line hover:border-amber-500/40"
                    }`}
                    style={
                      isSelected && hasBrandColors
                        ? {
                            borderColor: "var(--tenant-primary)",
                            boxShadow: `0 0 0 1px ${resolvedTheme.primaryColor}`,
                          }
                        : undefined
                    }
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="font-bold text-sm text-foreground">{srv.name}</h3>
                      <span
                        className="text-xs font-extrabold text-amber-700 dark:text-amber-400"
                        style={hasBrandColors ? { color: readableAccent } : undefined}
                      >
                        {priceLabel}
                      </span>
                    </div>
                    <p className="text-xs text-muted leading-relaxed">{srv.desc}</p>
                    <div className="text-[11px] text-muted font-medium">{srv.duration}</div>
                  </div>
                );
              })
              )}
            </div>
          </div>

          {/* Step 2: Date & Time Picker */}
          <div className="bg-surface border border-line rounded-3xl p-6 space-y-4 shadow-xl">
            <h2 className="text-lg font-bold text-foreground flex items-center gap-2">
              <span
                className="w-7 h-7 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-400 border border-amber-500/30 flex items-center justify-center text-xs font-black"
                style={
                  hasBrandColors
                    ? {
                        backgroundColor: "var(--tenant-secondary)",
                        color: "var(--tenant-secondary-fg)",
                        borderColor: "transparent",
                      }
                    : undefined
                }
              >
                2
              </span>
              {_t("ui.s0343")}
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <div>
                <label htmlFor="booking-date" className="block text-xs font-bold text-slate-700 dark:text-zinc-200 mb-1.5">{_t("ui.s0883")}</label>
                <LocalizedDateInput
                  id="booking-date"
                  required
                  value={selectedDate}
                  onChange={setSelectedDate}
                  className="w-full px-4 py-3 bg-background border border-line rounded-xl text-sm text-foreground"
                />
              </div>

              <div>
                <label htmlFor="booking-time" className="block text-xs font-bold text-slate-700 dark:text-zinc-200 mb-1.5">{_t("ui.s0809")}</label>
                {slotSchedule.closed ? (
                  <p className="px-4 py-3 bg-rose-500/10 border border-rose-500/30 rounded-xl text-xs font-bold text-rose-600 dark:text-rose-400">
                    {_t("ui.s2036")}
                  </p>
                ) : (
                  <select
                    id="booking-time"
                    value={effectiveTime}
                    onChange={(e) => setSelectedTime(e.target.value)}
                    className="w-full px-4 py-3 bg-background border border-line rounded-xl text-sm text-foreground focus:outline-none focus:border-amber-500"
                  >
                    {slotSchedule.slots.map((slot) => (
                      <option key={slot.value} value={slot.value}>
                        {slot.label}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>
          </div>

          {/* Step 3: Customer Information & Coupon */}
          <div className="bg-surface border border-line rounded-3xl p-6 space-y-6 shadow-xl">
            <h2 className="text-lg font-bold text-foreground flex items-center gap-2">
              <span
                className="w-7 h-7 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-400 border border-amber-500/30 flex items-center justify-center text-xs font-black"
                style={
                  hasBrandColors
                    ? {
                        backgroundColor: "var(--tenant-secondary)",
                        color: "var(--tenant-secondary-fg)",
                        borderColor: "transparent",
                      }
                    : undefined
                }
              >
                3
              </span>
              {safePromoCoupon ? _t("ui.s1900") : _t("ui.s1899")}
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <div>
                <label htmlFor="booking-name" className="block text-xs font-bold text-slate-700 dark:text-zinc-200 mb-1.5">{_t("ui.s0484")}</label>
                <input
                  id="booking-name"
                  type="text"
                  required
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder={_t("ui.s1823")}
                  className="w-full px-4 py-3 bg-background border border-line rounded-xl text-sm text-foreground placeholder:text-muted/70 focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label htmlFor="booking-phone" className="block text-xs font-bold text-slate-700 dark:text-zinc-200 mb-1.5">{_t("ui.s1404")}</label>
                <input
                  id="booking-phone"
                  type="tel"
                  required
                  value={clientPhone}
                  onChange={(e) => setClientPhone(e.target.value)}
                  placeholder="05XXXXXXXX"
                  className="w-full px-4 py-3 bg-background border border-line rounded-xl text-sm text-foreground placeholder:text-muted/70 focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>

            {selectedService && /غسيل|تلميع|سيار|مركب|wash|polish|detail/i.test(`${selectedService.id} ${selectedService.name}`) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                <div>
                  <label htmlFor="booking-vehicle-type" className="block text-xs font-bold text-slate-700 dark:text-zinc-200 mb-1.5">
                    {_t("ui.s2024")}
                  </label>
                  <select
                    id="booking-vehicle-type"
                    value={vehicleType}
                    onChange={(e) => setVehicleType(e.target.value)}
                    className="w-full px-4 py-3 bg-background border border-line rounded-xl text-sm text-foreground focus:outline-none focus:border-amber-500"
                  >
                    <option value="">{_t("ui.s0361")}</option>
                    <option value={_t("ui.s1481")}>{_t("ui.s1481")}</option>
                    <option value={_t("ui.s1356")}>{_t("ui.s1356")}</option>
                    <option value={_t("ui.s0862")}>{_t("ui.s0862")}</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="booking-vehicle-plate" className="block text-xs font-bold text-slate-700 dark:text-zinc-200 mb-1.5">
                    {_t("ui.s1413")}
                  </label>
                  <input
                    id="booking-vehicle-plate"
                    type="text"
                    value={vehiclePlate}
                    onChange={(e) => setVehiclePlate(e.target.value)}
                    placeholder={_t("ui.s1816")}
                    className="w-full px-4 py-3 bg-background border border-line rounded-xl text-sm text-foreground placeholder:text-muted/70 focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>
            )}

            <div>
              <label htmlFor="booking-notes" className="block text-xs font-bold text-slate-700 dark:text-zinc-200 mb-1.5">{_t("ui.s1926")}</label>
              <textarea
                id="booking-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={_t("ui.s0172")}
                className="w-full px-4 py-3 bg-background border border-line rounded-xl text-sm text-foreground placeholder:text-muted/70 focus:outline-none focus:border-amber-500 resize-none"
              />
            </div>

            {safePromoCoupon ? (
            <div className="p-4 bg-background rounded-2xl border border-line space-y-3">
              <label className="block text-xs font-bold text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                <Tag className="w-3.5 h-3.5" />
                {_t("ui.s1694")}
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={couponInput}
                  onChange={(e) => setCouponInput(e.target.value)}
                  placeholder={_t("ui.s0382")}
                  className="flex-1 px-4 py-2.5 bg-surface border border-line rounded-xl text-sm text-foreground uppercase tracking-wider font-mono focus:outline-none placeholder:text-muted/70"
                />
                <button
                  type="button"
                  onClick={handleApplyCoupon}
                  className="px-5 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs rounded-xl shadow transition cursor-pointer"
                  style={
                    hasBrandColors
                      ? {
                          backgroundColor: "var(--tenant-secondary)",
                          color: "var(--tenant-secondary-fg)",
                        }
                      : undefined
                  }
                >
                  {_t("ui.s0933")}
                </button>
              </div>

              {couponApplied && (
                <p className="text-xs text-emerald-700 dark:text-emerald-400 font-medium flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {_t("ui.s1037")}{safePromoDiscount ? `: ${safePromoDiscount}` : ""}
                </p>
              )}
            </div>
            ) : null}
          </div>

          {/* Submit Button */}
          <div className="pt-2">
            <button
              type="submit"
              disabled={isSubmitting || slotSchedule.closed || !effectiveTime}
              className="w-full min-h-14 py-4 font-black text-base rounded-2xl shadow-xl flex items-center justify-center gap-2 disabled:opacity-60"
              style={{ backgroundColor: effectiveAccentColor, color: readableOn(effectiveAccentColor) }}
            >
              <Send className="w-5 h-5" />
              {isSubmitting
                ? _t("ui.s1184")
                : hasTenantDisplayName
                  ? locale === "en"
                    ? `${_t("storefront.booking.confirmBooking")} — ${tenantName}`
                    : `تأكيد حجز الموعد في ${tenantName}`
                  : _t("storefront.booking.confirmBooking")}
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
