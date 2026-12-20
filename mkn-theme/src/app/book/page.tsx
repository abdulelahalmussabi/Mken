"use client";

import React, { useState, useEffect, Suspense } from "react";
import Link from "next/link";
import type { Route } from "next";
import { useSearchParams } from "next/navigation";
import { useOccasion } from "@/context/OccasionContext";
import { useApp } from "@/context/AppContext";
import { OccasionSymbolsStrip } from "@/components/occasions/OccasionSymbolsStrip";
import { BrandCutout } from "@/components/PlatformMark";
import { applyDocumentIcon, brandIconPath, isUsableLogoSrc, resolveLogoRenderSrc } from "@/lib/mken/logo-crop";
import { buildBookingSlotsForDate, type TenantWorkingHoursConfig } from "@/lib/mken/booking-slots";
import {
  Calendar,
  Clock,
  User,
  Phone,
  MessageSquare,
  Sparkles,
  CheckCircle2,
  Building2,
  ShieldCheck,
  Tag,
  Send,
  X,
  Loader2,
} from "lucide-react";
import { WhatsappCta } from "@/components/social/NeonSocialIcons";
import { submitPublicBooking } from "@/lib/mken/book-request";
import { normalizeClickPhone } from "@/lib/mken/wa-click";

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
  const raw = hex.trim().replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(raw)) return "#ffffff";
  const channel = (pair: string) => {
    const value = parseInt(pair, 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance =
    0.2126 * channel(raw.slice(0, 2)) +
    0.7152 * channel(raw.slice(2, 4)) +
    0.0722 * channel(raw.slice(4, 6));
  return luminance > 0.42 ? "#09090B" : "#ffffff";
}

function BookingSkeleton() {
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

function BookAppointmentContent() {
  const searchParams = useSearchParams();
  const { currentSlug, occasionDetails } = useOccasion();
  const querySlug = searchParams.get("tenant") || searchParams.get("store") || searchParams.get("client");
  const tenantSlug = (currentSlug || querySlug || "").trim().toLowerCase();
  const tenantHome = (tenantSlug ? `/subscriber/${tenantSlug}` : "/") as Route;

  const { showToast } = useApp();

  const [selectedService, setSelectedService] = useState<ServiceOption | null>(null);
  const [catalogServices, setCatalogServices] = useState<ServiceOption[]>([]);
  const [loadedCatalogSlug, setLoadedCatalogSlug] = useState<string>("");
  const [workingHours, setWorkingHours] = useState<TenantWorkingHoursConfig | null>(null);
  const [tenantWhatsapp, setTenantWhatsapp] = useState("");
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [selectedTime, setSelectedTime] = useState<string>("16:00");
  const [clientName, setClientName] = useState<string>("");
  const [clientPhone, setClientPhone] = useState<string>("");
  const [notes, setNotes] = useState<string>("");
  const [vehicleType, setVehicleType] = useState<string>("");
  const [vehiclePlate, setVehiclePlate] = useState<string>("");
  const [couponInput, setCouponInput] = useState<string>(occasionDetails.couponCode);
  const [couponApplied, setCouponApplied] = useState<boolean>(Boolean(occasionDetails.couponCode));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [tenantName, setTenantName] = useState<string>("منصة مكّن");
  const [tenantLogo, setTenantLogo] = useState<string>("");
  const [tenantTagline, setTenantTagline] = useState<string>("");
  const [payState, setPayState] = useState<"idle" | "loading" | "form" | "paid" | "error">("idle");
  const [payMessage, setPayMessage] = useState("");
  const [payAmount, setPayAmount] = useState<number | null>(null);
  const [payCurrency, setPayCurrency] = useState("SAR");

  const aptId = (searchParams.get("apt_id") || "").trim();
  const isPaymentCallback = searchParams.get("payment_callback") === "1";
  const catalogLoading = Boolean(tenantSlug && !aptId && loadedCatalogSlug !== tenantSlug);

  // Sync coupon when occasion changes
  useEffect(() => {
    setCouponInput(occasionDetails.couponCode);
  }, [occasionDetails]);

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
      setTenantName("منصة مكّن");
      setTenantLogo("");
      setTenantTagline("");
      return;
    }

    let cancelled = false;
    fetch(`/api/clients/${encodeURIComponent(tenantSlug)}`, { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        if (!data?.success || !data.client) {
          setTenantName(`منشأة ${tenantSlug}`);
          setTenantLogo("");
          setTenantTagline("");
          setTenantWhatsapp("");
          setCatalogServices([]);
          return;
        }
        const name = data.client.name;
        setTenantName(typeof name === "string" && name.trim() ? name : `منشأة ${tenantSlug}`);
        const logo = data?.client?.logo;
        setTenantLogo(typeof logo === "string" ? logo : "");
        const tagline = data?.client?.tagline;
        setTenantTagline(typeof tagline === "string" ? tagline : "");
        const wa = data?.client?.whatsapp;
        setTenantWhatsapp(typeof wa === "string" ? normalizeClickPhone(wa) : "");
        const services = Array.isArray(data?.catalog?.services)
          ? data.catalog.services.map((item: { id: string; name: string; duration?: string; price?: string; description?: string }) => ({
              id: item.id,
              name: item.name,
              duration: item.duration || "",
              price: item.price || "السعر عند الطلب",
              desc: item.description || "",
            }))
          : [];
        setCatalogServices(services);
        setSelectedService((current) => current || services[0] || null);
        const wh = data?.contactExtras?.workingHours as TenantWorkingHoursConfig | undefined;
        setWorkingHours(wh && typeof wh === "object" ? wh : null);
      })
      .catch(() => {
        if (cancelled) return;
        setTenantName(`منشأة ${tenantSlug}`);
        setTenantLogo("");
        setTenantTagline("");
        setTenantWhatsapp("");
        setCatalogServices([]);
      })
      .finally(() => {
        if (!cancelled) setLoadedCatalogSlug(tenantSlug);
      });

    return () => {
      cancelled = true;
    };
  }, [tenantSlug, aptId]);

  const handleApplyCoupon = (e: React.FormEvent) => {
    e.preventDefault();
    if (couponInput.trim().toUpperCase() === occasionDetails.couponCode) {
      setCouponApplied(true);
      showToast(`تم تطبيق كود الخصم (${occasionDetails.couponCode}) بنجاح!`, "success");
    } else {
      setCouponApplied(false);
      showToast("كود الخصم المدخل غير صحيح", "error");
    }
  };

  const inquiryWaHref = tenantWhatsapp ? `https://wa.me/${tenantWhatsapp}` : "";

  if (aptId) {
    return (
      <div className="min-h-screen flex flex-col bg-theme-main text-foreground font-sans" dir="rtl">
        <header className="sticky top-0 z-40 bg-background/90 border-b border-line">
          <div className="max-w-lg mx-auto px-4 h-16 flex items-center justify-between">
            <span className="font-bold">إتمام دفع الحجز</span>
            <Link href={tenantHome} className="text-sm text-muted">
              العودة
            </Link>
          </div>
        </header>
        <main className="flex-1 max-w-lg mx-auto w-full px-4 py-8">
          {payState === "loading" ? (
            <p className="text-muted flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" /> جاري تجهيز الدفع...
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
                المبلغ المستحق: {payAmount} {payCurrency}
              </p>
              <div id="booking-moyasar-form" className="mysr-form" />
            </div>
          ) : null}
        </main>
      </div>
    );
  }

  const slotSchedule = buildBookingSlotsForDate(workingHours, selectedDate);
  const effectiveTime =
    slotSchedule.slots.some((s) => s.value === selectedTime)
      ? selectedTime
      : slotSchedule.slots[0]?.value || "";

  const handleSubmitBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (slotSchedule.closed || !effectiveTime) {
      showToast("المنشأة مغلقة في التاريخ المختار — يرجى اختيار يوم آخر", "error");
      return;
    }
    if (!clientName.trim() || !clientPhone.trim() || !selectedDate || !selectedService) {
      showToast("يرجى تعبئة كافة الحقول المطلوبة (الاسم، الجوال، والتاريخ)", "error");
      return;
    }
    if (!tenantSlug) {
      showToast("رابط الحجز غير مرتبط بمنشأة", "error");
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
      coupon: couponApplied ? occasionDetails.couponCode : undefined,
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
        (couponApplied && occasionDetails.couponCode
          ? `• كود الخصم: ${occasionDetails.couponCode}${occasionDetails.discountText ? ` (${occasionDetails.discountText})` : ""}\n`
          : "")
    );

    showToast(`تم حفظ حجزك في تقويم ${tenantName}`, "success");
    if (tenantWhatsapp) {
      window.open(`https://wa.me/${tenantWhatsapp}?text=${text}`, "_blank");
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-theme-main text-foreground font-sans transition-colors duration-500 relative">
      {/* Header Bar */}
      <header className="sticky top-0 z-40 bg-background/90 backdrop-blur-xl border-b border-line">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-20 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 min-w-0">
            <Link href={tenantHome} aria-label={`الصفحة الرئيسية لـ ${tenantName}`} className="flex items-center gap-3 group min-w-0">
              {isUsableLogoSrc(tenantLogo) ? (
                <BrandCutout src={resolveLogoRenderSrc(tenantLogo, tenantSlug)} alt={tenantName} className="h-11 sm:h-12 max-w-[4.75rem]" />
              ) : (
                <div
                  className="w-10 h-10 rounded-xl flex items-center justify-center font-extrabold text-xl text-slate-950 shadow-lg transition-transform group-hover:scale-105 shrink-0"
                  style={{ backgroundColor: occasionDetails.accentColor }}
                >
                  <Building2 className="w-5 h-5" />
                </div>
              )}
              <div className="flex flex-col text-right min-w-0">
                <span className="font-black text-lg sm:text-xl text-foreground flex items-center gap-2 leading-tight">
                  <span className="truncate">{tenantName}</span>
                  <span className="shrink-0 text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30">
                    حجز موعد اونلاين
                  </span>
                </span>
                <span className="text-xs text-muted truncate">
                  {tenantTagline || "خدمات الضيافة والإقامة المباشرة"}
                </span>
              </div>
            </Link>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <Link
              href={tenantHome}
              aria-label="موقع المنشأة"
              className="px-4 py-2 bg-surface hover:bg-surface-2 text-foreground border border-line text-xs font-bold rounded-xl transition flex items-center gap-1.5"
            >
              <Building2 className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              <span>موقع المنشأة</span>
            </Link>

            {inquiryWaHref ? (
              <WhatsappCta href={inquiryWaHref} size="sm" label="تواصل واتساب" compactOnMobile />
            ) : null}
          </div>
        </div>
      </header>

      {/* Tenant promo — only when the facility has its own offer */}
      {(occasionDetails.slogan || occasionDetails.discountText) && (
      <div
        className="w-full py-2.5 px-4 text-center text-xs font-bold border-b border-line flex items-center justify-center gap-2 text-foreground"
        style={{
          background: `linear-gradient(90deg, var(--surface) 0%, color-mix(in srgb, ${occasionDetails.accentColor} 18%, var(--surface)) 50%, var(--surface) 100%)`,
        }}
      >
        <Sparkles className="w-4 h-4 text-amber-400 animate-pulse" />
        <span>
          {occasionDetails.slogan}
          {occasionDetails.discountText ? (
            <>
              {" "}
              — <strong>{occasionDetails.discountText}</strong>
            </>
          ) : null}
        </span>
      </div>
      )}

      {/* Main Booking Body */}
      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8 text-right">
        {/* Title */}
        <div className="space-y-2 text-center max-w-xl mx-auto">
          <h1 className="text-3xl sm:text-4xl font-black text-foreground tracking-tight">
            احجز موعدك في {tenantName}
          </h1>
          <p className="text-sm text-muted">
            اختر الخدمة والموعد المناسب – سنؤكد موعدك فوراً عبر الواتساب مع تطبيق الخصم المستحق.
          </p>
          <OccasionSymbolsStrip className="justify-center pt-2" />
        </div>

        <form onSubmit={handleSubmitBooking} className="space-y-8">
          {/* Step 1: Select Service */}
          <div className="bg-surface border border-line rounded-3xl p-6 space-y-4 shadow-xl">
            <h2 className="text-lg font-bold text-foreground flex items-center gap-2">
              <span className="w-7 h-7 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-400 border border-amber-500/30 flex items-center justify-center text-xs font-black">
                1
              </span>
              اختر الخدمة المطلوبة *
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 min-h-32">
              {catalogLoading ? (
                <div className="col-span-full flex items-center gap-2 text-sm text-muted py-4">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>جاري تحميل الخدمات المتاحة...</span>
                </div>
              ) : catalogServices.length === 0 ? (
                <p className="text-sm text-slate-700 dark:text-zinc-300 min-h-16">لا توجد خدمات متاحة للحجز حالياً.</p>
              ) : (
                catalogServices.map((srv) => {
                const isSelected = selectedService?.id === srv.id;
                const priceLabel = srv.price && /^\d+(\.\d+)?$/.test(srv.price.trim()) ? `${srv.price.trim()} ر.س` : srv.price;
                return (
                  <div
                    key={srv.id}
                    onClick={() => setSelectedService(srv)}
                    className={`p-4 rounded-2xl border transition-all cursor-pointer flex flex-col justify-between space-y-2 ${
                      isSelected
                        ? "bg-surface-2 border-amber-500 shadow-lg ring-1 ring-amber-500"
                        : "bg-background border-line hover:border-amber-500/40"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="font-bold text-sm text-foreground">{srv.name}</h3>
                      <span className="text-xs font-extrabold text-amber-700 dark:text-amber-400">{priceLabel}</span>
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
              <span className="w-7 h-7 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-400 border border-amber-500/30 flex items-center justify-center text-xs font-black">
                2
              </span>
              اختر التاريخ والوقت المناسب *
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <div>
                <label htmlFor="booking-date" className="block text-xs font-bold text-slate-700 dark:text-zinc-200 mb-1.5">تاريخ الموعد *</label>
                <div className="relative">
                  <input
                    id="booking-date"
                    type="date"
                    required
                    value={selectedDate}
                    onChange={(e) => setSelectedDate(e.target.value)}
                    className="w-full px-4 py-3 bg-background border border-line rounded-xl text-sm text-foreground focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="booking-time" className="block text-xs font-bold text-slate-700 dark:text-zinc-200 mb-1.5">الوقت المفضّل *</label>
                {slotSchedule.closed ? (
                  <p className="px-4 py-3 bg-rose-500/10 border border-rose-500/30 rounded-xl text-xs font-bold text-rose-400">
                    هذا اليوم مغلق — يرجى اختيار تاريخ آخر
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
              <span className="w-7 h-7 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-400 border border-amber-500/30 flex items-center justify-center text-xs font-black">
                3
              </span>
              {occasionDetails.couponCode ? "معلوماتك الشخصية وكوبون الخصم" : "معلوماتك الشخصية وتفاصيل الطلب"}
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <div>
                <label htmlFor="booking-name" className="block text-xs font-bold text-slate-700 dark:text-zinc-200 mb-1.5">الاسم الثلاثي *</label>
                <input
                  id="booking-name"
                  type="text"
                  required
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder="مثال: عبدالله الفهد"
                  className="w-full px-4 py-3 bg-background border border-line rounded-xl text-sm text-foreground placeholder:text-muted/70 focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label htmlFor="booking-phone" className="block text-xs font-bold text-slate-700 dark:text-zinc-200 mb-1.5">رقم الجوال (الواتساب) *</label>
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
                    نوع / حجم المركبة
                  </label>
                  <select
                    id="booking-vehicle-type"
                    value={vehicleType}
                    onChange={(e) => setVehicleType(e.target.value)}
                    className="w-full px-4 py-3 bg-background border border-line rounded-xl text-sm text-foreground focus:outline-none focus:border-amber-500"
                  >
                    <option value="">اختر حجم السيارة...</option>
                    <option value="سيدان (صغيرة / متوسطة)">سيدان (صغيرة / متوسطة)</option>
                    <option value="دفع رباعي / SUV">دفع رباعي / SUV</option>
                    <option value="بيك أب / فان">بيك أب / فان</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="booking-vehicle-plate" className="block text-xs font-bold text-slate-700 dark:text-zinc-200 mb-1.5">
                    رقم اللوحة (اختياري)
                  </label>
                  <input
                    id="booking-vehicle-plate"
                    type="text"
                    value={vehiclePlate}
                    onChange={(e) => setVehiclePlate(e.target.value)}
                    placeholder="مثال: أ ب ج 1234"
                    className="w-full px-4 py-3 bg-background border border-line rounded-xl text-sm text-foreground placeholder:text-muted/70 focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>
            )}

            <div>
              <label htmlFor="booking-notes" className="block text-xs font-bold text-slate-700 dark:text-zinc-200 mb-1.5">ملاحظات أو طلبات خاصة (اختياري)</label>
              <textarea
                id="booking-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="أية ملاحظات أو تفاصيل إضافية تود إبلاغنا بها..."
                className="w-full px-4 py-3 bg-background border border-line rounded-xl text-sm text-foreground placeholder:text-muted/70 focus:outline-none focus:border-amber-500 resize-none"
              />
            </div>

            {occasionDetails.couponCode ? (
            <div className="p-4 bg-background rounded-2xl border border-line space-y-3">
              <label className="block text-xs font-bold text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                <Tag className="w-3.5 h-3.5" />
                كوبون الخصم
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={couponInput}
                  onChange={(e) => setCouponInput(e.target.value)}
                  placeholder="ادخل كود الخصم..."
                  className="flex-1 px-4 py-2.5 bg-surface border border-line rounded-xl text-sm text-foreground uppercase tracking-wider font-mono focus:outline-none placeholder:text-muted/70"
                />
                <button
                  type="button"
                  onClick={handleApplyCoupon}
                  className="px-5 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs rounded-xl shadow transition"
                >
                  تطبيق
                </button>
              </div>

              {couponApplied && (
                <p className="text-xs text-emerald-400 font-medium flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  تم تطبيق الخصم{occasionDetails.discountText ? `: ${occasionDetails.discountText}` : ""}
                </p>
              )}
            </div>
            ) : null}
          </div>

          {/* Submit Button */}
          <div className="pt-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full min-h-14 py-4 font-black text-base rounded-2xl shadow-xl flex items-center justify-center gap-2 disabled:opacity-60"
              style={{ backgroundColor: occasionDetails.accentColor, color: readableOn(occasionDetails.accentColor) }}
            >
              <Send className="w-5 h-5" />
              {isSubmitting ? "جاري حفظ الحجز..." : `تأكيد حجز الموعد في ${tenantName}`}
            </button>
          </div>
        </form>
      </main>

    </div>
  );
}

export default function BookAppointmentPage() {
  return (
    <Suspense
      fallback={<BookingSkeleton />}
    >
      <BookAppointmentContent />
    </Suspense>
  );
}
