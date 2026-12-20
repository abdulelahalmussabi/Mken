"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import type {
  AvailableSlot,
  CalendarAppointment,
  CalendarAppointmentStatus,
  CalendarBookingMetrics,
  CalendarCustomer,
  CalendarResource,
  CalendarService,
  CalendarSpecialHours,
  CalendarStaff,
} from "@/lib/calendar/types";
import type { LodgingType, NightlyUnitConfig } from "@/lib/calendar/hospitality-engine";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Plus,
  RefreshCw,
  Users,
  DoorOpen,
  Settings,
  Contact,
  Receipt,
  Check,
  X,
  AlertTriangle,
  Wallet,
  Sparkles,
  Link2,
} from "lucide-react";

type ViewMode = "day" | "week" | "month";
type GroupMode = "staff" | "resource";
type ActiveTab = "calendar" | "crm" | "setup" | "operations" | "ical";

const STATUS_META: Record<CalendarAppointmentStatus, { label: string; badge: string }> = {
  booked: { label: "محجوز", badge: "bg-amber-500/15 border-amber-500/40 text-amber-200" },
  confirmed: { label: "مؤكد", badge: "bg-emerald-500/15 border-emerald-500/40 text-emerald-200" },
  completed: { label: "مكتمل", badge: "bg-sky-500/15 border-sky-500/40 text-sky-200" },
  cancelled: { label: "ملغي", badge: "bg-rose-500/15 border-rose-500/40 text-rose-300" },
  no_show: { label: "لم يحضر", badge: "bg-zinc-500/20 border-zinc-500/40 text-zinc-300" },
};

import {
  addDaysToIsoDate,
  getRiyadhHour,
  riyadhMonthBounds,
  toRiyadhIsoDate,
} from "@/lib/calendar/riyadh-date";

const LODGING_TYPE_OPTIONS: Array<{ value: Exclude<LodgingType, "unset">; label: string }> = [
  { value: "private_hospitality", label: "إيواء خاص" },
  { value: "hospitality_facility", label: "مرفق ضيافة سياحية (شقق مخدومة، منتجع)" },
  { value: "hotel", label: "فندق" },
];

const LODGING_TYPE_LABEL_MAP: Record<LodgingType, string> = {
  unset: "غير محدد",
  private_hospitality: "إيواء خاص",
  hospitality_facility: "مرفق ضيافة سياحية (شقق مخدومة، منتجع)",
  hotel: "فندق",
};

const HOURS = Array.from({ length: 15 }, (_, i) => i + 9); // 09:00 .. 23:00

function toIsoDate(d: Date): string {
  return toRiyadhIsoDate(d);
}

function addDays(dateStr: string, delta: number): string {
  return addDaysToIsoDate(dateStr, delta);
}

function formatTimeShort(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString("ar-SA", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Riyadh",
  });
}

export default function AdminUnifiedCalendarPage() {
  const { session, isSuperAdmin, clients } = useAdmin();
  const { showToast } = useApp();

  const defaultSuperAdminTenant = useMemo(() => {
    if (!isSuperAdmin || !clients.length) return "";
    const requested =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("client")?.trim().toLowerCase() || ""
        : "";
    const matched = requested ? clients.find((c) => c.slug.toLowerCase() === requested) : null;
    return matched ? matched.slug : clients[0].slug;
  }, [isSuperAdmin, clients]);
  const tenant = isSuperAdmin ? defaultSuperAdminTenant : session?.clientSlug || "";

  const [activeTab, setActiveTab] = useState<ActiveTab>("calendar");
  const [viewMode, setViewMode] = useState<ViewMode>("day");
  const [groupMode, setGroupMode] = useState<GroupMode>("staff");
  const [focusDate, setFocusDate] = useState<string>(() => toIsoDate(new Date()));

  const [staff, setStaff] = useState<CalendarStaff[]>([]);
  const [services, setServices] = useState<CalendarService[]>([]);
  const [resources, setResources] = useState<CalendarResource[]>([]);
  const [nightlyUnits, setNightlyUnits] = useState<NightlyUnitConfig[]>([]);
  const [specialHours, setSpecialHours] = useState<CalendarSpecialHours[]>([]);
  const [appointments, setAppointments] = useState<CalendarAppointment[]>([]);
  const [customers, setCustomers] = useState<CalendarCustomer[]>([]);
  const [opsData, setOpsData] = useState<{
    shifts: Array<Record<string, unknown>>;
    commissions: Array<Record<string, unknown>>;
    reconciliations: Array<Record<string, unknown>>;
    waitlist: Array<Record<string, unknown>>;
  }>({ shifts: [], commissions: [], reconciliations: [], waitlist: [] });

  const [loading, setLoading] = useState(true);
  const [metrics, setMetrics] = useState<CalendarBookingMetrics | null>(null);
  const [icalFeeds, setIcalFeeds] = useState<Array<Record<string, unknown>>>([]);
  const [icalSyncLogs, setIcalSyncLogs] = useState<Array<Record<string, unknown>>>([]);
  const [icalUnitId, setIcalUnitId] = useState("");
  const [icalFeedUrl, setIcalFeedUrl] = useState("");
  const [icalChannel, setIcalChannel] = useState("gathern");
  const [icalBusy, setIcalBusy] = useState(false);
  const [generatedFeedPath, setGeneratedFeedPath] = useState("");
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [selectedAppt, setSelectedAppt] = useState<CalendarAppointment | null>(null);

  // Quick 3-click booking modal state
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickServiceId, setQuickServiceId] = useState("");
  const [quickStaffId, setQuickStaffId] = useState("any");
  const [quickDate, setQuickDate] = useState(focusDate);
  const [quickSlots, setQuickSlots] = useState<AvailableSlot[]>([]);
  const [quickLoadedKey, setQuickLoadedKey] = useState("");
  const [quickSlotStart, setQuickSlotStart] = useState("");
  const [quickCustomerName, setQuickCustomerName] = useState("");
  const [quickCustomerEmail, setQuickCustomerEmail] = useState("");
  const [quickCustomerPhone, setQuickCustomerPhone] = useState("");
  const [quickNotes, setQuickNotes] = useState("");
  const [quickBusy, setQuickBusy] = useState(false);

  // Merchant edit/delete state inside appointment modal
  const [cancelReasonInput, setCancelReasonInput] = useState("");
  const [editNotesInput, setEditNotesInput] = useState("");

  // Setup quick-add forms
  const [newStaffName, setNewStaffName] = useState("");
  const [newStaffCommission, setNewStaffCommission] = useState("0");
  const [newServiceName, setNewServiceName] = useState("");
  const [newServiceDuration, setNewServiceDuration] = useState("45");
  const [newServiceBuffer, setNewServiceBuffer] = useState("15");
  const [newServicePrice, setNewServicePrice] = useState("");
  const [newServiceDeposit, setNewServiceDeposit] = useState("0");
  const [newResourceName, setNewResourceName] = useState("");
  const [newResourceType, setNewResourceType] = useState("chair");
  const [specialDateFrom, setSpecialDateFrom] = useState(focusDate);
  const [specialLabel, setSpecialLabel] = useState("ساعات رمضان");
  const [specialClosed, setSpecialClosed] = useState(false);

  // Nightly unit licensing setup form
  const [editingUnitId, setEditingUnitId] = useState<string | null>(null);
  const [unitName, setUnitName] = useState("");
  const [unitSlug, setUnitSlug] = useState("");
  const [unitCapacity, setUnitCapacity] = useState("2");
  const [unitLodgingType, setUnitLodgingType] = useState<"" | Exclude<LodgingType, "unset">>("");
  const [unitLicenseNumber, setUnitLicenseNumber] = useState("");
  const [unitLicenseExpiresOn, setUnitLicenseExpiresOn] = useState("");
  const [unitClassification, setUnitClassification] = useState("");

  // Tenant hospitality VAT & policy settings
  const [hospVatRegistered, setHospVatRegistered] = useState(false);
  const [hospPricesIncludeVat, setHospPricesIncludeVat] = useState(true);
  const [hospCheckinTime, setHospCheckinTime] = useState("15:00");
  const [hospCheckoutTime, setHospCheckoutTime] = useState("12:00");
  const [hospCancelAr, setHospCancelAr] = useState("");
  const [hospCancelEn, setHospCancelEn] = useState("");

  const tenantQuery = isSuperAdmin && tenant ? `client=${encodeURIComponent(tenant)}` : "";
  const withTenant = useCallback(
    (base: string) => {
      if (!tenantQuery) return base;
      return base.includes("?") ? `${base}&${tenantQuery}` : `${base}?${tenantQuery}`;
    },
    [tenantQuery]
  );

  const rangeBounds = useMemo(() => {
    const start = new Date(`${focusDate}T00:00:00+03:00`);
    if (viewMode === "day") {
      const end = new Date(start.getTime() + 24 * 60 * 60_000);
      return { from: start.toISOString(), to: end.toISOString() };
    }
    if (viewMode === "week") {
      const end = new Date(start.getTime() + 7 * 24 * 60 * 60_000);
      return { from: start.toISOString(), to: end.toISOString() };
    }
    return riyadhMonthBounds(focusDate);
  }, [focusDate, viewMode]);

  const loadAll = useCallback(async () => {
    if (!tenant) return;
    setLoading(true);
    try {
      const [setupRes, apptsRes, custRes, opsRes, metricsRes, icalRes] = await Promise.all([
        fetch(withTenant("/api/calendar/setup")),
        fetch(
          withTenant(
            `/api/calendar/appointments?from=${encodeURIComponent(rangeBounds.from)}&to=${encodeURIComponent(rangeBounds.to)}`
          )
        ),
        fetch(withTenant("/api/calendar/customers")),
        fetch(withTenant("/api/calendar/operations")),
        fetch(withTenant("/api/calendar/metrics?days=30")),
        fetch(withTenant("/api/calendar/ical")),
      ]);

      const [setupJson, apptsJson, custJson, opsJson, metricsJson, icalJson] = await Promise.all([
        setupRes.json(),
        apptsRes.json(),
        custRes.json(),
        opsRes.json(),
        metricsRes.json().catch(() => ({ success: false })),
        icalRes.json().catch(() => ({ success: false })),
      ]);

      if (setupJson.success) {
        setStaff(setupJson.staff || []);
        setServices(setupJson.services || []);
        setResources(setupJson.resources || []);
        setNightlyUnits(setupJson.nightlyUnits || []);
        setSpecialHours(setupJson.specialHours || []);
        if (setupJson.hospitalitySettings) {
          setHospVatRegistered(Boolean(setupJson.hospitalitySettings.vatRegistered));
          setHospPricesIncludeVat(setupJson.hospitalitySettings.pricesIncludeVat !== false);
          setHospCheckinTime(String(setupJson.hospitalitySettings.checkinTime || "15:00"));
          setHospCheckoutTime(String(setupJson.hospitalitySettings.checkoutTime || "12:00"));
          setHospCancelAr(String(setupJson.hospitalitySettings.cancellationPolicyAr || ""));
          setHospCancelEn(String(setupJson.hospitalitySettings.cancellationPolicyEn || ""));
        }
        if (!quickServiceId && setupJson.services?.[0]?.id) {
          setQuickServiceId(setupJson.services[0].id);
        }
      }
      if (apptsJson.success) setAppointments(apptsJson.appointments || []);
      if (custJson.success) setCustomers(custJson.customers || []);
      if (opsJson.success) {
        setOpsData({
          shifts: opsJson.shifts || [],
          commissions: opsJson.commissions || [],
          reconciliations: opsJson.reconciliations || [],
          waitlist: opsJson.waitlist || [],
        });
      }
      if (metricsJson.success && metricsJson.metrics) {
        setMetrics(metricsJson.metrics as CalendarBookingMetrics);
      }
      if (icalJson.success) {
        setIcalFeeds(icalJson.feeds || []);
        setIcalSyncLogs(icalJson.syncLogs || []);
      }
    } catch {
      showToast("تعذّر تحميل بيانات التقويم", "error");
    } finally {
      setLoading(false);
    }
  }, [tenant, withTenant, rangeBounds, quickServiceId, showToast]);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) void loadAll();
    });
    return () => {
      cancelled = true;
    };
  }, [loadAll]);

  const activeQuickSlotsKey =
    quickOpen && quickServiceId && quickDate && tenant
      ? `${tenant}|${quickServiceId}|${quickStaffId}|${quickDate}`
      : "";
  const quickSlotsLoading = Boolean(activeQuickSlotsKey) && quickLoadedKey !== activeQuickSlotsKey;

  // Load real available slots inside Quick Booking modal (uses the exact same availability API as customer page)
  useEffect(() => {
    if (!activeQuickSlotsKey) return;
    let cancelled = false;
    fetch(
      withTenant(
        `/api/calendar/availability?date=${encodeURIComponent(quickDate)}&serviceId=${encodeURIComponent(quickServiceId)}&staffId=${encodeURIComponent(quickStaffId)}`
      )
    )
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled && data.success) {
          setQuickSlots(data.slots || []);
          setQuickSlotStart(data.slots?.[0]?.startAt || "");
        }
      })
      .catch(() => {
        if (!cancelled) setQuickSlots([]);
      })
      .finally(() => {
        if (!cancelled) setQuickLoadedKey(activeQuickSlotsKey);
      });
    return () => {
      cancelled = true;
    };
  }, [activeQuickSlotsKey, quickServiceId, quickStaffId, quickDate, withTenant]);

  const displayHours = useMemo(() => {
    const set = new Set<number>(HOURS);
    for (const a of appointments) {
      const h = getRiyadhHour(a.startAt);
      if (h >= 0 && h <= 23) set.add(h);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [appointments]);

  const weekDays = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDays(focusDate, i)),
    [focusDate]
  );

  const handleIcalAction = async (payload: Record<string, unknown>, successMsg: string) => {
    setIcalBusy(true);
    try {
      const res = await fetch(withTenant("/api/calendar/ical"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر تنفيذ عملية iCal", "error");
        return;
      }
      if (data.feedPath) setGeneratedFeedPath(String(data.feedPath));
      showToast(successMsg, "success");
      setIcalFeedUrl("");
      void loadAll();
    } catch {
      showToast("تعذّر الاتصال بالخادم", "error");
    } finally {
      setIcalBusy(false);
    }
  };

  const handleQuickBook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickServiceId || !quickSlotStart || !quickCustomerName || !quickCustomerEmail) {
      showToast("يرجى إكمال بيانات الحجز بما فيها البريد الإلكتروني للعميل", "error");
      return;
    }
    setQuickBusy(true);
    try {
      const res = await fetch(withTenant("/api/calendar/appointments"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: quickDate,
          serviceId: quickServiceId,
          startAt: quickSlotStart,
          staffId: quickStaffId === "any" ? null : quickStaffId,
          customerName: quickCustomerName,
          customerEmail: quickCustomerEmail,
          customerPhone: quickCustomerPhone || undefined,
          notes: quickNotes,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر تأكيد الحجز", "error");
        return;
      }
      showToast("تم حجز الموعد بنجاح", "success");
      setQuickOpen(false);
      setQuickCustomerName("");
      setQuickCustomerEmail("");
      setQuickCustomerPhone("");
      setQuickNotes("");
      await loadAll();
    } finally {
      setQuickBusy(false);
    }
  };

  const handleMerchantDelete = async (id: string) => {
    const res = await fetch(withTenant(`/api/calendar/appointments/${id}`), {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: cancelReasonInput || "إلغاء من التاجر" }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      showToast(data.message || "تعذّر حذف/إلغاء الموعد", "error");
      return;
    }
    showToast("تم إلغاء الموعد وتحرير الفترة وتسجيل التدقيق", "success");
    setSelectedAppt(null);
    setCancelReasonInput("");
    await loadAll();
  };

  const handleMerchantSaveNotes = async (id: string) => {
    const res = await fetch(withTenant(`/api/calendar/appointments/${id}`), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ notes: editNotesInput, reason: "تحديث ملاحظات من التاجر" }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      showToast(data.message || "تعذّر حفظ التعديل", "error");
      return;
    }
    showToast("تم حفظ التعديل في سجل التدقيق", "success");
    setSelectedAppt(null);
    await loadAll();
  };

  const handleTransition = async (id: string, status: CalendarAppointmentStatus) => {
    const res = await fetch(withTenant(`/api/calendar/appointments/${id}`), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      showToast(data.message || "تعذّر تحديث الحالة", "error");
      return;
    }
    showToast(`تم تحديث الحالة إلى ${STATUS_META[status].label}`, "success");
    setSelectedAppt(null);
    await loadAll();
  };

  const handleIssueInvoice = async (id: string) => {
    const res = await fetch(withTenant(`/api/calendar/appointments/${id}`), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "issue_invoice" }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      showToast(data.message || "تعذّر إصدار الفاتورة", "error");
      return;
    }
    showToast(`تم إصدار فاتورة ZATCA رقم ${data.invoice.invoiceNumber}`, "success");
  };

  // Drag-and-drop server-side reschedule
  const handleDropOnCell = async (hour: number, columnId: string) => {
    if (!draggingId) return;
    const apptId = draggingId;
    setDraggingId(null);

    const hh = String(hour).padStart(2, "0");
    const newStartIso = new Date(`${focusDate}T${hh}:00:00+03:00`).toISOString();

    const payload: Record<string, unknown> = {
      date: focusDate,
      startAt: newStartIso,
    };
    if (groupMode === "staff") payload.staffId = columnId;
    else payload.resourceId = columnId;

    const res = await fetch(withTenant(`/api/calendar/appointments/${apptId}`), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      showToast(data.message || "تعذّر نقل الموعد بسبب تعارض", "error");
      return;
    }
    showToast("تم نقل الموعد والتحقق من عدم التعارض", "success");
    await loadAll();
  };

  const createSetupEntity = async (payload: Record<string, unknown>, successMsg: string) => {
    const res = await fetch(withTenant("/api/calendar/setup"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      showToast(data.message || "تعذّر الحفظ", "error");
      return;
    }
    showToast(successMsg, "success");
    await loadAll();
  };

  const columns = useMemo(() => {
    if (groupMode === "staff") {
      return staff.map((s) => ({ id: s.id, title: s.name, subtitle: s.role, color: s.color }));
    }
    return resources.map((r) => ({
      id: r.id,
      title: r.name,
      subtitle: r.resourceType,
      color: "#6366f1",
    }));
  }, [groupMode, staff, resources]);

  const unclassifiedNightlyUnitsCount = useMemo(
    () =>
      nightlyUnits.filter((u) => {
        const lType = u.lodgingType || (u.isPrivateHospitality ? "private_hospitality" : "unset");
        const lic = (u.licenseNumber || u.licenceNumber || "").trim();
        return lType === "unset" || !lic;
      }).length,
    [nightlyUnits]
  );

  const selfBookingLink = tenant ? `/book/calendar?tenant=${encodeURIComponent(tenant)}` : "/book/calendar";

  return (
    <div className="space-y-6 text-slate-100" dir="rtl">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <CalendarDays className="w-6 h-6 text-sky-400" />
            التقويم الموحد والحجوزات
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            إدارة المواعيد حسب المختص أو الغرفة مع منع التضارب التلقائي ورابط الحجز الذاتي 24/7
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={selfBookingLink}
            target="_blank"
            rel="noreferrer"
            className="px-3 py-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs font-medium text-sky-300 flex items-center gap-1.5"
          >
            <Sparkles className="w-4 h-4" />
            صفحة الحجز الذاتي
          </a>
          <button
            type="button"
            onClick={() => {
              setQuickDate(focusDate);
              setQuickOpen(true);
            }}
            className="px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            حجز سريع (3 نقرات)
          </button>
          <button
            type="button"
            onClick={loadAll}
            className="p-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800"
            title="تحديث"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Rollout Safety Banner for Unclassified / Unlicensed Nightly Units */}
      {unclassifiedNightlyUnitsCount > 0 ? (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-sm text-amber-200">
            <AlertTriangle className="w-5 h-5 shrink-0 text-amber-400" />
            <div>
              <span className="font-bold">حدّد نوع الإيواء ورقم الترخيص</span>
              <span className="text-xs text-amber-100/80 block">
                توجد {unclassifiedNightlyUnitsCount} وحدة ليلية بدون تصنيف إيواء أو رقم ترخيص. أكمل بياناتها من تبويب الإعداد قبل تفعيل الإلزام الصارم.
              </span>
            </div>
          </div>
          {activeTab !== "setup" ? (
            <button
              type="button"
              onClick={() => setActiveTab("setup")}
              className="px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-semibold"
            >
              الانتقال للإعداد
            </button>
          ) : null}
        </div>
      ) : null}

      {/* System-Calculated Merchant Booking Metrics (Source + Period + Last Sync) */}
      {metrics && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
            <div className="rounded-xl bg-slate-950 border border-slate-800 p-3">
              <div className="text-slate-400">إجمالي المواعيد</div>
              <div className="text-lg font-bold text-white mt-0.5">{metrics.totals.appointments}</div>
            </div>
            <div className="rounded-xl bg-slate-950 border border-slate-800 p-3">
              <div className="text-slate-400">مؤكدة / مكتملة</div>
              <div className="text-lg font-bold text-emerald-300 mt-0.5">
                {metrics.totals.confirmed} / {metrics.totals.completed}
              </div>
            </div>
            <div className="rounded-xl bg-slate-950 border border-slate-800 p-3">
              <div className="text-slate-400">عدم الحضور</div>
              <div className="text-lg font-bold text-amber-300 mt-0.5">
                {metrics.totals.noShow} ({metrics.rates.noShowRatePercent}%)
              </div>
            </div>
            <div className="rounded-xl bg-slate-950 border border-slate-800 p-3">
              <div className="text-slate-400">الإلغاءات</div>
              <div className="text-lg font-bold text-rose-300 mt-0.5">
                {metrics.totals.cancelled} ({metrics.rates.cancellationRatePercent}%)
              </div>
            </div>
            <div className="rounded-xl bg-slate-950 border border-slate-800 p-3">
              <div className="text-slate-400">حجوزات ليلية</div>
              <div className="text-lg font-bold text-sky-300 mt-0.5">{metrics.totals.nightlyBookings}</div>
            </div>
            <div className="rounded-xl bg-slate-950 border border-slate-800 p-3">
              <div className="text-slate-400">تعارضات iCal</div>
              <div className={`text-lg font-bold mt-0.5 ${metrics.totals.icalConflicts > 0 ? "text-rose-400" : "text-slate-200"}`}>
                {metrics.totals.icalConflicts}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
            <span>
              المصدر: <span className="font-mono text-slate-300">{metrics.source}</span> • الفترة: آخر {metrics.period.days} يوماً
            </span>
            <span>
              آخر مزامنة iCal:{" "}
              {metrics.lastSyncAt
                ? new Date(metrics.lastSyncAt).toLocaleString("ar-SA", { timeZone: "Asia/Riyadh" })
                : "لا توجد مزامنة بعد"}
            </span>
          </div>
        </div>
      )}

      {/* Conflict Warnings Banner */}
      {metrics && metrics.totals.icalConflicts > 0 && (
        <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>
              تنبيه تضارب: تم رصد {metrics.totals.icalConflicts} تعارض(ات) أثناء مزامنة تقويم iCal الخارجي دون المساس بحجوزات مكّن المباشرة.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab("ical")}
            className="px-3 py-1 rounded-lg bg-rose-500/20 border border-rose-400/40 text-rose-100 hover:bg-rose-500/30"
          >
            مراجعة سجل التعارضات
          </button>
        </div>
      )}

      {/* Main Navigation Tabs */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: "calendar", label: "التقويم", icon: CalendarDays },
            { id: "crm", label: `العملاء (${customers.length})`, icon: Contact },
            { id: "setup", label: "الموظفون والخدمات والغرف", icon: Settings },
            { id: "operations", label: "المناوبات والعمولات والانتظار", icon: Wallet },
            { id: "ical", label: `مزامنة iCal (${icalFeeds.length})`, icon: Link2 },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2 rounded-xl text-sm font-medium flex items-center gap-2 border transition ${
                active
                  ? "bg-sky-500/15 border-sky-500/50 text-sky-200"
                  : "bg-slate-900/70 border-slate-800 text-slate-400 hover:text-slate-200"
              }`}
            >
              <Icon className="w-4 h-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: UNIFIED CALENDAR */}
      {activeTab === "calendar" && (
        <div className="space-y-4">
          {/* Toolbar: Date Nav + Day/Week/Month + Staff/Resource */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900/80 border border-slate-800 rounded-2xl p-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setFocusDate(addDays(focusDate, viewMode === "month" ? -30 : viewMode === "week" ? -7 : -1))
                }
                className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <input
                type="date"
                value={focusDate}
                onChange={(e) => setFocusDate(e.target.value)}
                className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-sm"
              />
              <button
                type="button"
                onClick={() =>
                  setFocusDate(addDays(focusDate, viewMode === "month" ? 30 : viewMode === "week" ? 7 : 1))
                }
                className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setFocusDate(toIsoDate(new Date()))}
                className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs hover:bg-slate-800"
              >
                اليوم
              </button>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex rounded-xl bg-slate-950 p-1 border border-slate-800 text-xs">
                {(["day", "week", "month"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setViewMode(m)}
                    className={`px-3 py-1 rounded-lg ${
                      viewMode === m ? "bg-sky-500 text-slate-950 font-semibold" : "text-slate-400"
                    }`}
                  >
                    {m === "day" ? "يومي" : m === "week" ? "أسبوعي" : "شهري"}
                  </button>
                ))}
              </div>

              <div className="flex rounded-xl bg-slate-950 p-1 border border-slate-800 text-xs">
                <button
                  type="button"
                  onClick={() => setGroupMode("staff")}
                  className={`px-3 py-1 rounded-lg flex items-center gap-1 ${
                    groupMode === "staff" ? "bg-indigo-500 text-white font-semibold" : "text-slate-400"
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  المختصون
                </button>
                <button
                  type="button"
                  onClick={() => setGroupMode("resource")}
                  className={`px-3 py-1 rounded-lg flex items-center gap-1 ${
                    groupMode === "resource" ? "bg-indigo-500 text-white font-semibold" : "text-slate-400"
                  }`}
                >
                  <DoorOpen className="w-3.5 h-3.5" />
                  الغرف/الكراسي
                </button>
              </div>
            </div>
          </div>

          {/* Day Grid with Drag-and-Drop */}
          {viewMode === "day" ? (
            <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/60">
              {loading ? (
                <div className="p-10 text-center text-slate-400 text-sm">جاري تحميل جدول المواعيد...</div>
              ) : columns.length === 0 ? (
                <div className="p-10 text-center text-slate-400 text-sm">
                  أضف {groupMode === "staff" ? "موظفين" : "غرف أو كراسي أو غسالات"} من تبويب «الموظفون والخدمات والغرف» لبدء استخدام التقويم.
                </div>
              ) : (
                <table className="w-full border-collapse min-w-[680px]">
                  <thead>
                    <tr className="border-b border-slate-800 bg-slate-950/70">
                      <th className="w-24 p-3 text-xs text-slate-400 text-right">الوقت</th>
                      {columns.map((col) => (
                        <th key={col.id} className="p-3 text-right border-r border-slate-800">
                          <div className="flex items-center gap-2">
                            <span
                              className="w-2.5 h-2.5 rounded-full"
                              style={{ backgroundColor: col.color }}
                            />
                            <span className="font-semibold text-sm">{col.title}</span>
                          </div>
                          <span className="text-[11px] text-slate-400">{col.subtitle}</span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {displayHours.map((hour) => (
                      <tr key={hour} className="border-b border-slate-800/70">
                        <td className="p-2 text-xs text-slate-400 align-top font-mono">
                          {String(hour).padStart(2, "0")}:00
                        </td>
                        {columns.map((col) => {
                          const cellAppts = appointments.filter((a) => {
                            const matchCol =
                              groupMode === "staff" ? a.staffId === col.id : a.resourceId === col.id;
                            if (!matchCol) return false;
                            const h = getRiyadhHour(a.startAt);
                            return h === hour;
                          });
                          return (
                            <td
                              key={col.id}
                              onDragOver={(e) => e.preventDefault()}
                              onDrop={() => handleDropOnCell(hour, col.id)}
                              className="p-1.5 align-top border-r border-slate-800/70 min-h-[64px] h-16 hover:bg-slate-800/30 transition"
                            >
                              <div className="space-y-1">
                                {cellAppts.map((appt) => (
                                  <div
                                    key={appt.id}
                                    draggable
                                    onDragStart={() => setDraggingId(appt.id)}
                                    onClick={() => setSelectedAppt(appt)}
                                    className={`cursor-grab active:cursor-grabbing rounded-xl border p-2 text-xs ${STATUS_META[appt.status].badge}`}
                                  >
                                    <div className="font-semibold truncate">
                                      {appt.customerName || "عميل"}
                                    </div>
                                    <div className="text-[11px] opacity-85 truncate">
                                      {appt.serviceName || "خدمة"} • {formatTimeShort(appt.startAt)}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          ) : viewMode === "week" ? (
            /* 7-Day Week Grid View */
            <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/60 p-3">
              {loading ? (
                <div className="p-10 text-center text-slate-400 text-sm">جاري تحميل جدول الأسبوع...</div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-7 gap-2 min-w-[820px]">
                  {weekDays.map((dayIso) => {
                    const dayAppts = appointments.filter(
                      (a) => toIsoDate(new Date(a.startAt)) === dayIso
                    );
                    return (
                      <div
                        key={dayIso}
                        className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5 space-y-2 min-h-[220px]"
                      >
                        <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
                          <span className="text-xs font-semibold text-slate-200">{dayIso}</span>
                          <span className="text-[11px] text-slate-400">{dayAppts.length}</span>
                        </div>
                        <div className="space-y-1.5">
                          {dayAppts.length === 0 ? (
                            <div className="text-[11px] text-slate-500 py-2">لا مواعيد</div>
                          ) : (
                            dayAppts.map((appt) => (
                              <button
                                key={appt.id}
                                type="button"
                                onClick={() => setSelectedAppt(appt)}
                                className={`w-full text-right rounded-lg border p-2 text-[11px] transition hover:opacity-90 ${STATUS_META[appt.status].badge}`}
                              >
                                <div className="font-semibold truncate">{appt.customerName || "عميل"}</div>
                                <div className="opacity-85 truncate">
                                  {formatTimeShort(appt.startAt)} • {appt.serviceName || "خدمة"}
                                </div>
                                {(appt.staffName || appt.resourceName) && (
                                  <div className="opacity-75 truncate text-[10px]">
                                    {groupMode === "staff"
                                      ? appt.staffName || appt.resourceName
                                      : appt.resourceName || appt.staffName}
                                  </div>
                                )}
                              </button>
                            ))
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            /* Month List View */
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 divide-y divide-slate-800">
              {loading ? (
                <div className="p-10 text-center text-slate-400 text-sm">جاري تحميل المواعيد...</div>
              ) : appointments.length === 0 ? (
                <div className="p-10 text-center text-slate-400 text-sm">
                  لا توجد مواعيد في هذه الفترة.
                </div>
              ) : (
                appointments.map((appt) => (
                  <div
                    key={appt.id}
                    onClick={() => setSelectedAppt(appt)}
                    className="p-4 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-800/40 cursor-pointer"
                  >
                    <div>
                      <div className="font-semibold text-sm">
                        {appt.customerName || "عميل"} — {appt.serviceName || "خدمة"}
                      </div>
                      <div className="text-xs text-slate-400 mt-1 flex items-center gap-3">
                        <span className="flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" />
                          {new Date(appt.startAt).toLocaleDateString("ar-SA", {
                            timeZone: "Asia/Riyadh",
                          })}{" "}
                          • {formatTimeShort(appt.startAt)}
                        </span>
                        {appt.staffName && <span>المختص: {appt.staffName}</span>}
                        {appt.resourceName && <span>المورد: {appt.resourceName}</span>}
                      </div>
                    </div>
                    <span className={`px-2.5 py-1 rounded-full border text-xs ${STATUS_META[appt.status].badge}`}>
                      {STATUS_META[appt.status].label}
                    </span>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: CUSTOMER CRM */}
      {activeTab === "crm" && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 overflow-hidden">
          <div className="p-4 border-b border-slate-800 font-semibold text-sm">
            سجل عملاء التقويم (التاريخ، الملاحظات، عداد عدم الحضور)
          </div>
          <div className="divide-y divide-slate-800">
            {loading ? (
              <div className="p-8 text-center text-slate-400 text-sm">جاري تحميل العملاء...</div>
            ) : customers.length === 0 ? (
              <div className="p-8 text-center text-slate-400 text-sm">لا يوجد عملاء بعد.</div>
            ) : (
              customers.map((c) => (
                <div key={c.id} className="p-4 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="font-semibold text-sm">{c.name}</div>
                    <div className="text-xs text-slate-400 font-mono mt-0.5">{c.phone}</div>
                    {c.notes && <div className="text-xs text-slate-300 mt-1">{c.notes}</div>}
                  </div>
                  <div className="flex items-center gap-3 text-xs">
                    <span className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-200">
                      إجمالي الحجوزات: {c.totalBookings}
                    </span>
                    <span
                      className={`px-2.5 py-1 rounded-lg ${
                        c.noShowCount > 0
                          ? "bg-rose-500/15 text-rose-300 border border-rose-500/30"
                          : "bg-slate-800 text-slate-400"
                      }`}
                    >
                      عدم حضور: {c.noShowCount}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 3: SETUP (Staff, Services, Resources, Ramadan/Closed Hours) */}
      {activeTab === "setup" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Add Staff */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
            <h2 className="font-semibold text-sm">إضافة مختص / موظف</h2>
            <div className="grid grid-cols-2 gap-2">
              <input
                value={newStaffName}
                onChange={(e) => setNewStaffName(e.target.value)}
                placeholder="اسم المختص"
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              />
              <input
                type="number"
                value={newStaffCommission}
                onChange={(e) => setNewStaffCommission(e.target.value)}
                placeholder="نسبة العمولة %"
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                if (!newStaffName.trim()) return;
                void createSetupEntity(
                  {
                    entity: "staff",
                    name: newStaffName,
                    commissionRate: Number(newStaffCommission || 0),
                    workingHours: {
                      sunday: { shifts: [{ start: "09:00", end: "22:00" }] },
                      monday: { shifts: [{ start: "09:00", end: "22:00" }] },
                      tuesday: { shifts: [{ start: "09:00", end: "22:00" }] },
                      wednesday: { shifts: [{ start: "09:00", end: "22:00" }] },
                      thursday: { shifts: [{ start: "09:00", end: "22:00" }] },
                      friday: { shifts: [{ start: "14:00", end: "22:00" }] },
                      saturday: { shifts: [{ start: "09:00", end: "22:00" }] },
                    },
                  },
                  "تمت إضافة المختص"
                );
                setNewStaffName("");
              }}
              className="px-4 py-2 rounded-xl bg-sky-500 text-slate-950 font-semibold text-xs"
            >
              حفظ المختص
            </button>
          </div>

          {/* Add Service */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
            <h2 className="font-semibold text-sm">إضافة خدمة (المدة + الفاصل + العربون)</h2>
            <div className="grid grid-cols-2 gap-2">
              <input
                value={newServiceName}
                onChange={(e) => setNewServiceName(e.target.value)}
                placeholder="اسم الخدمة"
                className="col-span-2 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              />
              <input
                type="number"
                value={newServiceDuration}
                onChange={(e) => setNewServiceDuration(e.target.value)}
                placeholder="المدة (دقيقة)"
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              />
              <input
                type="number"
                value={newServiceBuffer}
                onChange={(e) => setNewServiceBuffer(e.target.value)}
                placeholder="الفاصل buffer (دقيقة)"
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              />
              <input
                type="number"
                value={newServicePrice}
                onChange={(e) => setNewServicePrice(e.target.value)}
                placeholder="السعر (ريال)"
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              />
              <input
                type="number"
                value={newServiceDeposit}
                onChange={(e) => setNewServiceDeposit(e.target.value)}
                placeholder="العربون (0 = بدون)"
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                if (!newServiceName.trim()) return;
                void createSetupEntity(
                  {
                    entity: "service",
                    name: newServiceName,
                    durationMinutes: Number(newServiceDuration || 30),
                    bufferMinutes: Number(newServiceBuffer || 0),
                    price: Number(newServicePrice || 0),
                    depositAmount: Number(newServiceDeposit || 0),
                  },
                  "تمت إضافة الخدمة"
                );
                setNewServiceName("");
              }}
              className="px-4 py-2 rounded-xl bg-sky-500 text-slate-950 font-semibold text-xs"
            >
              حفظ الخدمة
            </button>
          </div>

          {/* Add Resource */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
            <h2 className="font-semibold text-sm">إضافة مورد (كرسي صالون / غرفة سبا / غسالة)</h2>
            <div className="grid grid-cols-2 gap-2">
              <input
                value={newResourceName}
                onChange={(e) => setNewResourceName(e.target.value)}
                placeholder="مثال: غرفة سبا 1 أو كرسي 2"
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              />
              <select
                value={newResourceType}
                onChange={(e) => setNewResourceType(e.target.value)}
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              >
                <option value="chair">كرسي صالون (chair)</option>
                <option value="room">غرفة سبا (room)</option>
                <option value="bed">سرير عناية (bed)</option>
                <option value="washer">غسالة (washer)</option>
              </select>
            </div>
            <button
              type="button"
              onClick={() => {
                if (!newResourceName.trim()) return;
                void createSetupEntity(
                  {
                    entity: "resource",
                    name: newResourceName,
                    resourceType: newResourceType,
                    bookingUnit: "slot",
                  },
                  "تمت إضافة المورد"
                );
                setNewResourceName("");
              }}
              className="px-4 py-2 rounded-xl bg-sky-500 text-slate-950 font-semibold text-xs"
            >
              حفظ المورد
            </button>
          </div>

          {/* Nightly Lodging Units & Saudi Ministry of Tourism Licensing */}
          <div className="lg:col-span-2 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-semibold text-sm">
                  وحدات الإيواء الليلي وتراخيص وزارة السياحة
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  يلزم تحديد نوع الإيواء ورقم الترخيص الساري لتفعيل الحجز المباشر. وحدات الإيواء الخاص تُحجز عبر المنصات المرخّصة مع استمرار مزامنة iCal.
                </p>
              </div>
              {editingUnitId ? (
                <button
                  type="button"
                  onClick={() => {
                    setEditingUnitId(null);
                    setUnitName("");
                    setUnitSlug("");
                    setUnitCapacity("2");
                    setUnitLodgingType("");
                    setUnitLicenseNumber("");
                    setUnitLicenseExpiresOn("");
                    setUnitClassification("");
                  }}
                  className="text-xs text-slate-400 hover:text-slate-200 underline"
                >
                  إلغاء التعديل
                </button>
              ) : null}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!unitName.trim()) {
                  showToast("اسم الوحدة الليلية مطلوب", "error");
                  return;
                }
                if (!unitLodgingType) {
                  showToast("يرجى اختيار نوع الإيواء (إيواء خاص / مرفق ضيافة سياحية / فندق)", "error");
                  return;
                }
                void createSetupEntity(
                  {
                    entity: "nightly_unit",
                    ...(editingUnitId ? { id: editingUnitId } : {}),
                    name: unitName.trim(),
                    publicSlug: unitSlug.trim() || undefined,
                    capacity: Math.max(1, Number(unitCapacity) || 1),
                    lodgingType: unitLodgingType,
                    licenseNumber: unitLicenseNumber.trim() || null,
                    licenseExpiresOn: unitLicenseExpiresOn.trim() || null,
                    classification: unitClassification.trim() || null,
                  },
                  editingUnitId ? "تم تحديث بيانات الوحدة والترخيص" : "تمت إضافة الوحدة الليلية"
                );
                setEditingUnitId(null);
                setUnitName("");
                setUnitSlug("");
                setUnitCapacity("2");
                setUnitLodgingType("");
                setUnitLicenseNumber("");
                setUnitLicenseExpiresOn("");
                setUnitClassification("");
              }}
              className="space-y-3"
            >
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                <input
                  value={unitName}
                  onChange={(e) => setUnitName(e.target.value)}
                  placeholder="اسم الوحدة (مثال: شاليه 1 / جناح 201)"
                  required
                  className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
                />
                <input
                  value={unitSlug}
                  onChange={(e) => setUnitSlug(e.target.value)}
                  placeholder="الرمز العام (مثال: chalet-1)"
                  className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm font-mono"
                />
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={unitCapacity}
                  onChange={(e) => setUnitCapacity(e.target.value)}
                  placeholder="السعة (عدد الضيوف)"
                  className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
                <select
                  value={unitLodgingType}
                  onChange={(e) =>
                    setUnitLodgingType(e.target.value as "" | Exclude<LodgingType, "unset">)
                  }
                  required
                  aria-label="نوع الإيواء"
                  className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
                >
                  <option value="" disabled>
                    اختر نوع الإيواء (مطلوب)
                  </option>
                  {LODGING_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <input
                  value={unitLicenseNumber}
                  onChange={(e) => setUnitLicenseNumber(e.target.value)}
                  placeholder="رقم ترخيص وزارة السياحة"
                  className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm font-mono"
                />
                <input
                  type="date"
                  value={unitLicenseExpiresOn}
                  onChange={(e) => setUnitLicenseExpiresOn(e.target.value)}
                  aria-label="تاريخ انتهاء الترخيص"
                  className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
                />
                <input
                  value={unitClassification}
                  onChange={(e) => setUnitClassification(e.target.value)}
                  placeholder="التصنيف (مثال: 4 نجوم / فئة أ)"
                  className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
                />
              </div>

              {unitLodgingType === "private_hospitality" ? (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                  تنبيه نظامي (إيواء خاص): سيتم تعطيل الحجز المباشر والدفع الإلكتروني على الموقع تلقائياً وعرض «الحجز متاح عبر المنصات المرخّصة»، مع استمرار عمل مزامنة iCal وتطبيق حد 29 ليلة متصلة / 90 ليلة خلال سنة الترخيص لكل نزيل.
                </div>
              ) : null}

              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-sky-500 text-slate-950 font-semibold text-xs"
              >
                {editingUnitId ? "تحديث الوحدة الليلية" : "حفظ الوحدة الليلية"}
              </button>
            </form>

            {nightlyUnits.length > 0 ? (
              <div className="border-t border-slate-800 pt-3 divide-y divide-slate-800">
                {nightlyUnits.map((u) => {
                  const lType: LodgingType = u.lodgingType || (u.isPrivateHospitality ? "private_hospitality" : "unset");
                  const lic = u.licenseNumber || u.licenceNumber || null;
                  const exp = u.licenseExpiresOn || u.licencePeriodEnd || null;
                  return (
                    <div
                      key={u.id}
                      className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="space-y-0.5">
                        <div className="font-semibold text-slate-100">
                          {u.name}{" "}
                          <span className="font-mono text-slate-400">({u.publicSlug})</span>
                        </div>
                        <div className="text-slate-400 flex flex-wrap gap-3">
                          <span>النوع: {LODGING_TYPE_LABEL_MAP[lType]}</span>
                          <span>الترخيص: {lic || "غير مسجّل"}</span>
                          {exp ? <span>الانتهاء: {exp}</span> : null}
                          {u.classification ? <span>التصنيف: {u.classification}</span> : null}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingUnitId(u.id);
                          setUnitName(u.name);
                          setUnitSlug(u.publicSlug);
                          setUnitCapacity(String(u.capacity || 1));
                          setUnitLodgingType(lType === "unset" ? "" : lType);
                          setUnitLicenseNumber(lic || "");
                          setUnitLicenseExpiresOn(exp || "");
                          setUnitClassification(u.classification || "");
                        }}
                        className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
                      >
                        تعديل
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>

          {/* Hospitality VAT & Policy Settings */}
          <div className="lg:col-span-2 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-4">
            <div>
              <h2 className="font-semibold text-sm">إعدادات الضريبة وسياسات الإيواء الليلي</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                تظهر سياسة الإلغاء وأوقات تسجيل الدخول والمغادرة للضيف قبل الدفع وفي تأكيد الحجز (عربي + إنجليزي).
              </p>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void createSetupEntity(
                  {
                    entity: "hospitality_settings",
                    vatRegistered: hospVatRegistered,
                    pricesIncludeVat: hospPricesIncludeVat,
                    checkinTime: hospCheckinTime,
                    checkoutTime: hospCheckoutTime,
                    cancellationPolicyAr: hospCancelAr,
                    cancellationPolicyEn: hospCancelEn,
                  },
                  "تم حفظ إعدادات الضريبة وسياسات الإيواء"
                );
              }}
              className="space-y-3"
            >
              <div className="flex flex-wrap gap-5 text-xs text-slate-200">
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={hospVatRegistered}
                    onChange={(e) => setHospVatRegistered(e.target.checked)}
                  />
                  <span>المنشأة مسجّلة في ضريبة القيمة المضافة (15%)</span>
                </label>
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={hospPricesIncludeVat}
                    onChange={(e) => setHospPricesIncludeVat(e.target.checked)}
                    disabled={!hospVatRegistered}
                  />
                  <span className={!hospVatRegistered ? "text-slate-500" : ""}>
                    الأسعار المعروضة شاملة ضريبة القيمة المضافة
                  </span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="block space-y-1 text-xs">
                  <span className="text-slate-400">وقت تسجيل الدخول (HH:MM)</span>
                  <input
                    type="time"
                    value={hospCheckinTime}
                    onChange={(e) => setHospCheckinTime(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1 text-xs">
                  <span className="text-slate-400">وقت تسجيل المغادرة (HH:MM)</span>
                  <input
                    type="time"
                    value={hospCheckoutTime}
                    onChange={(e) => setHospCheckoutTime(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                <label className="block space-y-1 text-xs">
                  <span className="text-slate-400">سياسة الإلغاء والاسترداد (عربي)</span>
                  <textarea
                    rows={2}
                    value={hospCancelAr}
                    onChange={(e) => setHospCancelAr(e.target.value)}
                    placeholder="إلغاء مجاني قبل 24 ساعة من موعد تسجيل الدخول..."
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1 text-xs">
                  <span className="text-slate-400">Cancellation &amp; Refund Policy (English)</span>
                  <textarea
                    rows={2}
                    dir="ltr"
                    value={hospCancelEn}
                    onChange={(e) => setHospCancelEn(e.target.value)}
                    placeholder="Free cancellation up to 24 hours before check-in..."
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
                  />
                </label>
              </div>

              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-sky-500 text-slate-950 font-semibold text-xs"
              >
                حفظ إعدادات الضريبة والسياسات
              </button>
            </form>
          </div>

          {/* Special Hours / Closed Days / Ramadan */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
            <h2 className="font-semibold text-sm">أيام الإغلاق وساعات رمضان الخاصة</h2>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="date"
                value={specialDateFrom}
                onChange={(e) => setSpecialDateFrom(e.target.value)}
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              />
              <input
                value={specialLabel}
                onChange={(e) => setSpecialLabel(e.target.value)}
                placeholder="التسمية (رمضان / إجازة)"
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={specialClosed}
                onChange={(e) => setSpecialClosed(e.target.checked)}
              />
              يوم إغلاق كامل (غير متاح للحجز)
            </label>
            <button
              type="button"
              onClick={() =>
                void createSetupEntity(
                  {
                    entity: "special_hours",
                    dateFrom: specialDateFrom,
                    dateTo: specialDateFrom,
                    isClosed: specialClosed,
                    label: specialLabel,
                    kind: specialClosed ? "closed" : "ramadan",
                    shifts: specialClosed
                      ? []
                      : [
                          { start: "13:00", end: "17:00" },
                          { start: "21:00", end: "02:00" },
                        ],
                  },
                  "تم حفظ ساعات العمل الخاصة"
                )
              }
              className="px-4 py-2 rounded-xl bg-sky-500 text-slate-950 font-semibold text-xs"
            >
              حفظ القاعدة ({specialHours.length} قواعد)
            </button>
          </div>
        </div>
      )}

      {/* TAB 4: PHASE 2 OPERATIONS (Shifts, Commissions, Cash Recon, Waitlist) */}
      {activeTab === "operations" && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
            <h3 className="font-semibold text-sm mb-2">عمولات الموظفين ({opsData.commissions.length})</h3>
            <p className="text-xs text-slate-400">
              تُحسب العمولات تلقائياً عند إكمال كل موعد بناءً على نسبة عمولة المختص.
            </p>
          </div>
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
            <h3 className="font-semibold text-sm mb-2">المناوبات ({opsData.shifts.length})</h3>
            <p className="text-xs text-slate-400">
              جدولة مناوبات الموظفين اليومية ومطابقة الصندوق ({opsData.reconciliations.length}) وقائمة الانتظار ({opsData.waitlist.length}).
            </p>
          </div>
        </div>
      )}

      {/* TAB 5: ICAL EXPORT / IMPORT & CONFLICT LOGS */}
      {activeTab === "ical" && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
              <h3 className="font-semibold text-sm">تصدير تقويم iCal (RFC 5545 — بدون بيانات شخصية)</h3>
              <select
                value={icalUnitId}
                onChange={(e) => setIcalUnitId(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              >
                <option value="">اختر الوحدة الليلية</option>
                {nightlyUnits.map((u) => (
                  <option key={u.id} value={u.resourceId}>
                    {u.name} ({u.publicSlug})
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={icalBusy || !icalUnitId}
                onClick={() =>
                  handleIcalAction(
                    { action: "rotate_feed_token", resourceId: icalUnitId },
                    "تم إنشاء/تدوير رابط تغذية iCal بنجاح"
                  )
                }
                className="px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-semibold text-xs"
              >
                إنشاء / تدوير رابط التصدير (.ics)
              </button>
              {generatedFeedPath && (
                <div className="rounded-xl bg-slate-950 border border-emerald-500/30 p-2.5 text-[11px] font-mono text-emerald-300 break-all">
                  {generatedFeedPath}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
              <h3 className="font-semibold text-sm">استيراد تقويم iCal خارجي (منع التضارب التلقائي)</h3>
              <select
                value={icalUnitId}
                onChange={(e) => setIcalUnitId(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              >
                <option value="">اختر الوحدة الليلية</option>
                {nightlyUnits.map((u) => (
                  <option key={u.id} value={u.resourceId}>
                    {u.name} ({u.publicSlug})
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  value={icalChannel}
                  onChange={(e) => setIcalChannel(e.target.value)}
                  placeholder="القناة (مثلاً gathern)"
                  className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs"
                />
                <input
                  value={icalFeedUrl}
                  onChange={(e) => setIcalFeedUrl(e.target.value)}
                  placeholder="https://.../calendar.ics"
                  className="sm:col-span-2 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs font-mono"
                />
              </div>
              <button
                type="button"
                disabled={icalBusy || !icalUnitId || !icalFeedUrl}
                onClick={() =>
                  handleIcalAction(
                    {
                      action: "register_import_feed",
                      resourceId: icalUnitId,
                      feedUrl: icalFeedUrl,
                      externalChannel: icalChannel || "external_ical",
                    },
                    "تم تسجيل رابط الاستيراد الخارجي مشفّراً"
                  )
                }
                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold text-xs"
              >
                تسجيل رابط الاستيراد
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
            <h3 className="font-semibold text-sm">روابط الاستيراد المسجّلة ({icalFeeds.length})</h3>
            {icalFeeds.length === 0 ? (
              <div className="text-xs text-slate-400">لا توجد روابط iCal مسجّلة بعد.</div>
            ) : (
              <div className="divide-y divide-slate-800">
                {icalFeeds.map((f) => {
                  const id = String(f.id || "");
                  const active = f.is_active !== false;
                  return (
                    <div key={id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <div className="font-semibold text-slate-200">
                          {String(f.label || f.external_channel || "external_ical")}{" "}
                          <span className={active ? "text-emerald-400" : "text-slate-500"}>
                            ({active ? "نشط" : "متوقف"})
                          </span>
                        </div>
                        <div className="text-slate-400 mt-0.5">
                          آخر مزامنة: {f.last_sync_at ? new Date(String(f.last_sync_at)).toLocaleString("ar-SA", { timeZone: "Asia/Riyadh" }) : "لم تتم بعد"} •
                          الحالة: {String(f.last_sync_status || "—")} • تعارضات: {Number(f.last_conflicts_count || 0)}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={icalBusy || !active}
                          onClick={() => handleIcalAction({ action: "sync_feed", feedId: id }, "تمت مزامنة التغذية")}
                          className="px-3 py-1 rounded-lg bg-sky-500/20 border border-sky-500/40 text-sky-200 disabled:opacity-50"
                        >
                          مزامنة الآن
                        </button>
                        {active && (
                          <button
                            type="button"
                            disabled={icalBusy}
                            onClick={() => handleIcalAction({ action: "deactivate_feed", feedId: id }, "تم إيقاف التغذية")}
                            className="px-3 py-1 rounded-lg bg-rose-500/15 border border-rose-500/40 text-rose-200 disabled:opacity-50"
                          >
                            إيقاف
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-2">
            <h3 className="font-semibold text-sm">سجل المزامنة والتعارضات ({icalSyncLogs.length})</h3>
            {icalSyncLogs.length === 0 ? (
              <div className="text-xs text-slate-400">لا توجد سجلات مزامنة بعد.</div>
            ) : (
              <div className="divide-y divide-slate-800 text-xs">
                {icalSyncLogs.slice(0, 20).map((log) => (
                  <div key={String(log.id)} className="py-2 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono text-slate-300">
                        {log.synced_at ? new Date(String(log.synced_at)).toLocaleString("ar-SA", { timeZone: "Asia/Riyadh" }) : "—"}
                      </span>{" "}
                      • أحداث: {Number(log.events_seen || 0)} • أُضيف: {Number(log.events_added || 0)} • أُزيل: {Number(log.events_removed || 0)}
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full border ${
                        Number(log.conflicts_count || 0) > 0
                          ? "bg-rose-500/15 border-rose-500/40 text-rose-200"
                          : String(log.status) === "error"
                            ? "bg-amber-500/15 border-amber-500/40 text-amber-200"
                            : "bg-emerald-500/15 border-emerald-500/40 text-emerald-200"
                      }`}
                    >
                      {Number(log.conflicts_count || 0) > 0
                        ? `تعارض (${Number(log.conflicts_count)})`
                        : String(log.status || "ok")}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* QUICK 3-CLICK BOOKING MODAL */}
      {quickOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={handleQuickBook}
            className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-700 p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">حجز سريع (3 نقرات)</h3>
              <button type="button" onClick={() => setQuickOpen(false)}>
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>

            <div className="space-y-3 text-sm">
              <select
                value={quickServiceId}
                onChange={(e) => setQuickServiceId(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2"
                required
              >
                <option value="">1. اختر الخدمة</option>
                {services.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.durationMinutes} د — {s.price} {s.currency})
                  </option>
                ))}
              </select>

              <div className="grid grid-cols-2 gap-2">
                <input
                  type="date"
                  value={quickDate}
                  onChange={(e) => setQuickDate(e.target.value)}
                  className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2"
                />
                <select
                  value={quickStaffId}
                  onChange={(e) => setQuickStaffId(e.target.value)}
                  className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2"
                >
                  <option value="any">أي مختص متاح</option>
                  {staff.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div className="text-xs text-slate-400 mb-1.5">2. اختر الوقت المتاح فعلياً:</div>
                <div className="grid grid-cols-3 gap-1.5 max-h-36 overflow-y-auto">
                  {quickSlotsLoading ? (
                    <div className="col-span-3 text-xs text-slate-400 py-2">
                      جاري فحص الأوقات المتاحة...
                    </div>
                  ) : quickSlots.length === 0 ? (
                    <div className="col-span-3 text-xs text-amber-300 py-2">
                      لا توجد أوقات متاحة لهذا اليوم.
                    </div>
                  ) : (
                    quickSlots.map((slot) => (
                      <button
                        key={slot.startAt}
                        type="button"
                        onClick={() => setQuickSlotStart(slot.startAt)}
                        className={`px-2 py-1.5 rounded-lg border text-xs ${
                          quickSlotStart === slot.startAt
                            ? "bg-sky-500 border-sky-400 text-slate-950 font-semibold"
                            : "bg-slate-950 border-slate-700 text-slate-300"
                        }`}
                      >
                        {slot.label}
                      </button>
                    ))
                  )}
                </div>
              </div>

              <input
                value={quickCustomerName}
                onChange={(e) => setQuickCustomerName(e.target.value)}
                placeholder="3. اسم العميل"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2"
                required
              />
              <input
                type="email"
                value={quickCustomerEmail}
                onChange={(e) => setQuickCustomerEmail(e.target.value)}
                placeholder="البريد الإلكتروني للعميل (مطلوب)"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2"
                required
              />
              <input
                value={quickCustomerPhone}
                onChange={(e) => setQuickCustomerPhone(e.target.value)}
                placeholder="رقم الجوال (اختياري)"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2"
              />
              <input
                value={quickNotes}
                onChange={(e) => setQuickNotes(e.target.value)}
                placeholder="ملاحظات (اختياري)"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2"
              />
            </div>

            <button
              type="submit"
              disabled={quickBusy || !quickSlotStart}
              className="w-full py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-bold text-sm"
            >
              {quickBusy ? "جاري التأكيد..." : "تأكيد الحجز"}
            </button>
          </form>
        </div>
      )}

      {/* APPOINTMENT DETAILS & TRANSITIONS MODAL */}
      {selectedAppt && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-700 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">تفاصيل الموعد</h3>
              <button type="button" onClick={() => setSelectedAppt(null)}>
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div className="text-sm space-y-1.5 text-slate-300">
              <div>العميل: {selectedAppt.customerName} ({selectedAppt.customerPhone})</div>
              <div>الخدمة: {selectedAppt.serviceName}</div>
              <div>الوقت: {formatTimeShort(selectedAppt.startAt)} — {formatTimeShort(selectedAppt.endAt)}</div>
              <div>الحالة: {STATUS_META[selectedAppt.status].label}</div>
            </div>

            <div className="flex flex-wrap gap-2 pt-2">
              {selectedAppt.status === "booked" && (
                <button
                  type="button"
                  onClick={() => handleTransition(selectedAppt.id, "confirmed")}
                  className="px-3 py-1.5 rounded-lg bg-emerald-500 text-slate-950 text-xs font-semibold flex items-center gap-1"
                >
                  <Check className="w-3.5 h-3.5" /> تأكيد
                </button>
              )}
              {(selectedAppt.status === "booked" || selectedAppt.status === "confirmed") && (
                <>
                  <button
                    type="button"
                    onClick={() => handleTransition(selectedAppt.id, "completed")}
                    className="px-3 py-1.5 rounded-lg bg-sky-500 text-slate-950 text-xs font-semibold"
                  >
                    إكمال
                  </button>
                  <button
                    type="button"
                    onClick={() => handleTransition(selectedAppt.id, "no_show")}
                    className="px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-200 text-xs flex items-center gap-1"
                  >
                    <AlertTriangle className="w-3.5 h-3.5" /> لم يحضر
                  </button>
                  <button
                    type="button"
                    onClick={() => handleMerchantDelete(selectedAppt.id)}
                    className="px-3 py-1.5 rounded-lg bg-rose-500/20 border border-rose-500/40 text-rose-200 text-xs"
                  >
                    حذف / إلغاء (تحرير الفترة)
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => handleIssueInvoice(selectedAppt.id)}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs flex items-center gap-1"
              >
                <Receipt className="w-3.5 h-3.5" /> فاتورة ZATCA
              </button>
            </div>
            <div className="space-y-2 pt-2 border-t border-slate-800">
              <input
                value={editNotesInput}
                onChange={(e) => setEditNotesInput(e.target.value)}
                placeholder="تعديل الملاحظات..."
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-1.5 text-xs"
              />
              <input
                value={cancelReasonInput}
                onChange={(e) => setCancelReasonInput(e.target.value)}
                placeholder="سبب الإلغاء / الحذف (يُحفظ في سجل التدقيق)"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={() => handleMerchantSaveNotes(selectedAppt.id)}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs"
              >
                حفظ الملاحظات
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
