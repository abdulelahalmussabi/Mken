"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAdmin } from "@/context/AdminContext";
import { useApp } from "@/context/AppContext";
import {
  GoogleCalendarPanel,
  GoogleEventDetailModal,
} from "@/components/admin/GoogleCalendarPanel";
import type {
  GcalCalendarView,
  GcalConnectionView,
  GcalEventView,
  GcalOverlapResult,
} from "@/lib/calendar/google-calendar-sync";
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
  Calendar,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";

type ViewMode = "day" | "week" | "month";
type GroupMode = "staff" | "resource";
type ActiveTab = "calendar" | "crm" | "setup" | "operations" | "ical" | "google";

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

function eventOverlapsRiyadhDay(ev: { startAt: string; endAt: string }, dayIso: string): boolean {
  const dayStart = Date.parse(`${dayIso}T00:00:00+03:00`);
  const dayEnd = dayStart + 24 * 60 * 60_000;
  const es = Date.parse(ev.startAt);
  const ee = Date.parse(ev.endAt);
  if (!Number.isFinite(dayStart) || !Number.isFinite(es) || !Number.isFinite(ee)) return false;
  return es < dayEnd && dayStart < ee;
}

export default function AdminUnifiedCalendarPage() {
  const { t: _t } = useLanguage();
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

  // Google Calendar read-only sync state
  const [gcalMigrationPending, setGcalMigrationPending] = useState(false);
  const [gcalOauthConfigured, setGcalOauthConfigured] = useState(true);
  const [gcalConnections, setGcalConnections] = useState<GcalConnectionView[]>([]);
  const [gcalCalendars, setGcalCalendars] = useState<GcalCalendarView[]>([]);
  const [gcalEvents, setGcalEvents] = useState<GcalEventView[]>([]);
  const [gcalOverlaps, setGcalOverlaps] = useState<GcalOverlapResult>({
    appointmentIds: [],
    eventIds: [],
    pairs: [],
  });
  const [gcalBusy, setGcalBusy] = useState(false);
  const [selectedGcalEvent, setSelectedGcalEvent] = useState<GcalEventView | null>(null);
  const gcalAutoSyncTenantRef = useRef<string>("");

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
      const [setupRes, apptsRes, custRes, opsRes, metricsRes, icalRes, gcalRes] = await Promise.all([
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
        fetch(
          withTenant(
            `/api/calendar/google?from=${encodeURIComponent(rangeBounds.from)}&to=${encodeURIComponent(rangeBounds.to)}`
          )
        ).catch(() => null),
      ]);

      const [setupJson, apptsJson, custJson, opsJson, metricsJson, icalJson, gcalJson] = await Promise.all([
        setupRes.json(),
        apptsRes.json(),
        custRes.json(),
        opsRes.json(),
        metricsRes.json().catch(() => ({ success: false })),
        icalRes.json().catch(() => ({ success: false })),
        gcalRes ? gcalRes.json().catch(() => ({ success: false })) : Promise.resolve({ success: false }),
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
      if (gcalJson && gcalJson.success) {
        setGcalMigrationPending(Boolean(gcalJson.migrationPending));
        setGcalOauthConfigured(gcalJson.oauthConfigured !== false);
        setGcalConnections(Array.isArray(gcalJson.connections) ? gcalJson.connections : []);
        setGcalCalendars(Array.isArray(gcalJson.calendars) ? gcalJson.calendars : []);
        setGcalEvents(Array.isArray(gcalJson.events) ? gcalJson.events : []);
        setGcalOverlaps(
          gcalJson.overlaps && typeof gcalJson.overlaps === "object"
            ? (gcalJson.overlaps as GcalOverlapResult)
            : { appointmentIds: [], eventIds: [], pairs: [] }
        );
      }
    } catch {
      showToast(_t("ui.s0960"), "error");
    } finally {
      setLoading(false);
    }
  }, [tenant, withTenant, rangeBounds, quickServiceId, showToast, _t]);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) void loadAll();
    });
    return () => {
      cancelled = true;
    };
  }, [loadAll]);

  // Surface OAuth callback status (?gcal_connect=success|error) and clean URL
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const status = params.get("gcal_connect");
    if (!status) return;
    const desc = params.get("error_desc") || "";
    setActiveTab("google");
    if (status === "success") {
      showToast(_t("admin.calendar.google.connectSuccess"), "success");
    } else if (status === "error") {
      showToast(desc || _t("admin.calendar.google.connectError"), "error");
    }
    params.delete("gcal_connect");
    params.delete("error_desc");
    const nextSearch = params.toString();
    const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`;
    window.history.replaceState(null, "", nextUrl);
  }, [showToast, _t]);

  // Throttled background Google Calendar sync on load when active connections exist
  useEffect(() => {
    if (!tenant || gcalMigrationPending || !gcalOauthConfigured) return;
    if (!gcalConnections.some((c) => c.status === "active")) return;
    if (gcalAutoSyncTenantRef.current === tenant) return;
    gcalAutoSyncTenantRef.current = tenant;
    let cancelled = false;
    fetch(
      withTenant(
        `/api/calendar/google?from=${encodeURIComponent(rangeBounds.from)}&to=${encodeURIComponent(rangeBounds.to)}&autoSync=1`
      )
    )
      .then((r) => r.json())
      .then((gcalJson) => {
        if (cancelled || !gcalJson?.success) return;
        setGcalConnections(Array.isArray(gcalJson.connections) ? gcalJson.connections : []);
        setGcalCalendars(Array.isArray(gcalJson.calendars) ? gcalJson.calendars : []);
        setGcalEvents(Array.isArray(gcalJson.events) ? gcalJson.events : []);
        if (gcalJson.overlaps && typeof gcalJson.overlaps === "object") {
          setGcalOverlaps(gcalJson.overlaps as GcalOverlapResult);
        }
      })
      .catch(() => {
        /* background sync never interrupts calendar view */
      });
    return () => {
      cancelled = true;
    };
  }, [tenant, gcalConnections, gcalMigrationPending, gcalOauthConfigured, rangeBounds, withTenant]);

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

  const dayGcalEvents = useMemo(
    () => gcalEvents.filter((ev) => eventOverlapsRiyadhDay(ev, focusDate)),
    [gcalEvents, focusDate]
  );
  const dayAllDayGcalEvents = useMemo(
    () => dayGcalEvents.filter((ev) => ev.isAllDay),
    [dayGcalEvents]
  );
  const dayTimedGcalEvents = useMemo(
    () => dayGcalEvents.filter((ev) => !ev.isAllDay),
    [dayGcalEvents]
  );
  const gcalOverlapApptIds = useMemo(
    () => new Set(gcalOverlaps.appointmentIds),
    [gcalOverlaps]
  );
  const gcalOverlapEventIds = useMemo(
    () => new Set(gcalOverlaps.eventIds),
    [gcalOverlaps]
  );
  const gcalNeedsReconnect = useMemo(
    () => gcalConnections.some((c) => c.status === "reconnect_required"),
    [gcalConnections]
  );

  const displayHours = useMemo(() => {
    const set = new Set<number>(HOURS);
    for (const a of appointments) {
      const h = getRiyadhHour(a.startAt);
      if (h >= 0 && h <= 23) set.add(h);
    }
    for (const ev of dayTimedGcalEvents) {
      const h = getRiyadhHour(ev.startAt);
      if (h >= 0 && h <= 23) set.add(h);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [appointments, dayTimedGcalEvents]);

  const monthTimeline = useMemo(() => {
    const items: Array<
      | { kind: "appt"; startAt: string; appt: CalendarAppointment }
      | { kind: "gcal"; startAt: string; event: GcalEventView }
    > = [
      ...appointments.map((appt) => ({ kind: "appt" as const, startAt: appt.startAt, appt })),
      ...gcalEvents.map((event) => ({ kind: "gcal" as const, startAt: event.startAt, event })),
    ];
    items.sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
    return items;
  }, [appointments, gcalEvents]);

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
      showToast(_t("ui.s2081"), "error");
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
      showToast(_t("ui.s1052"), "success");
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
    showToast(_t("ui.s1015"), "success");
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
    showToast(_t("ui.s1064"), "success");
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
    showToast(_t("ui.s1091"), "success");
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

  const handleGcalConnect = async (staffId: string | null) => {
    setGcalBusy(true);
    try {
      const res = await fetch(withTenant("/api/calendar/google"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "connect", staffId }),
      });
      const data = await res.json();
      if (!res.ok || !data.success || !data.url) {
        showToast(data.message || _t("admin.calendar.google.connectStartFailed"), "error");
        return;
      }
      window.location.href = String(data.url);
    } catch {
      showToast(_t("admin.calendar.google.connectStartFailed"), "error");
    } finally {
      setGcalBusy(false);
    }
  };

  const handleGcalToggleCalendar = async (
    connectionId: string,
    calendar: GcalCalendarView,
    patch: { isSelected?: boolean; blockPublicAvailability?: boolean }
  ) => {
    setGcalBusy(true);
    try {
      const res = await fetch(withTenant("/api/calendar/google"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "select_calendars",
          connectionId,
          selections: [
            {
              calendarId: calendar.id,
              isSelected: patch.isSelected ?? calendar.isSelected,
              blockPublicAvailability:
                patch.blockPublicAvailability ?? calendar.blockPublicAvailability,
            },
          ],
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || _t("admin.calendar.google.selectionFailed"), "error");
        return;
      }
      showToast(_t("admin.calendar.google.selectionSaved"), "success");
      await loadAll();
    } catch {
      showToast(_t("admin.calendar.google.selectionFailed"), "error");
    } finally {
      setGcalBusy(false);
    }
  };

  const handleGcalSyncNow = async (target?: { connectionId?: string; calendarId?: string }) => {
    setGcalBusy(true);
    try {
      const res = await fetch(withTenant("/api/calendar/google"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "sync_now",
          connectionId: target?.connectionId || null,
          calendarId: target?.calendarId || null,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || _t("admin.calendar.google.syncFailed"), "error");
        await loadAll();
        return;
      }
      showToast(_t("admin.calendar.google.syncDone"), "success");
      await loadAll();
    } catch {
      showToast(_t("admin.calendar.google.syncFailed"), "error");
    } finally {
      setGcalBusy(false);
    }
  };

  const handleGcalDisconnect = async (connectionId: string) => {
    setGcalBusy(true);
    try {
      const res = await fetch(withTenant("/api/calendar/google"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "disconnect", connectionId }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || _t("admin.calendar.google.disconnectFailed"), "error");
        return;
      }
      showToast(_t("admin.calendar.google.disconnectDone"), "success");
      await loadAll();
    } catch {
      showToast(_t("admin.calendar.google.disconnectFailed"), "error");
    } finally {
      setGcalBusy(false);
    }
  };

  const columns = useMemo(() => {
    const base: Array<{
      id: string;
      title: string;
      subtitle: string;
      color: string;
      externalKind?: "owner" | "all";
    }> =
      groupMode === "staff"
        ? staff.map((s) => ({ id: s.id, title: s.name, subtitle: s.role, color: s.color }))
        : resources.map((r) => ({
            id: r.id,
            title: r.name,
            subtitle: r.resourceType,
            color: "#6366f1",
          }));

    if (groupMode === "staff" && dayTimedGcalEvents.some((ev) => !ev.staffId)) {
      base.push({
        id: "__gcal_owner__",
        title: _t("admin.calendar.google.ownerCalendar"),
        subtitle: _t("admin.calendar.google.readOnlyBadge"),
        color: "#8b5cf6",
        externalKind: "owner",
      });
    } else if (groupMode === "resource" && dayTimedGcalEvents.length > 0) {
      base.push({
        id: "__gcal_all__",
        title: _t("admin.calendar.google.externalColumn"),
        subtitle: _t("admin.calendar.google.readOnlyBadge"),
        color: "#8b5cf6",
        externalKind: "all",
      });
    }
    return base;
  }, [groupMode, staff, resources, dayTimedGcalEvents, _t]);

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
    <div className="space-y-6 text-slate-100">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <CalendarDays className="w-6 h-6 text-sky-400" />
            {_t("ui.s0538")}
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            {_t("ui.s0210")}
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
            {_t("ui.s1509")}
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
            {_t("ui.s1236")}
          </button>
          <button
            type="button"
            onClick={loadAll}
            className="p-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800"
            title={_t("ui.s0896")}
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
              <span className="font-bold">{_t("ui.s1248")}</span>
              <span className="text-xs text-amber-100/80 block">
                {_t("ui.s1116")} {unclassifiedNightlyUnitsCount} {_t("ui.s2058")}
              </span>
            </div>
          </div>
          {activeTab !== "setup" ? (
            <button
              type="button"
              onClick={() => setActiveTab("setup")}
              className="px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-semibold"
            >
              {_t("ui.s0497")}
            </button>
          ) : null}
        </div>
      ) : null}

      {/* System-Calculated Merchant Booking Metrics (Source + Period + Last Sync) */}
      {metrics && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
            <div className="rounded-xl bg-slate-950 border border-slate-800 p-3">
              <div className="text-slate-400">{_t("admin.calendar.metrics.total")}</div>
              <div className="text-lg font-bold text-white mt-0.5">{metrics.totals.appointments}</div>
            </div>
            <div className="rounded-xl bg-slate-950 border border-slate-800 p-3">
              <div className="text-slate-400">{_t("admin.calendar.metrics.confirmedCompleted")}</div>
              <div className="text-lg font-bold text-emerald-300 mt-0.5">
                {metrics.totals.confirmed} / {metrics.totals.completed}
              </div>
            </div>
            <div className="rounded-xl bg-slate-950 border border-slate-800 p-3">
              <div className="text-slate-400">{_t("admin.calendar.metrics.noShow")}</div>
              <div className="text-lg font-bold text-amber-300 mt-0.5">
                {metrics.totals.noShow} ({metrics.rates.noShowRatePercent}%)
              </div>
            </div>
            <div className="rounded-xl bg-slate-950 border border-slate-800 p-3">
              <div className="text-slate-400">{_t("admin.calendar.metrics.cancelled")}</div>
              <div className="text-lg font-bold text-rose-300 mt-0.5">
                {metrics.totals.cancelled} ({metrics.rates.cancellationRatePercent}%)
              </div>
            </div>
            <div className="rounded-xl bg-slate-950 border border-slate-800 p-3">
              <div className="text-slate-400">{_t("admin.calendar.metrics.nightly")}</div>
              <div className="text-lg font-bold text-sky-300 mt-0.5">{metrics.totals.nightlyBookings}</div>
            </div>
            <div className="rounded-xl bg-slate-950 border border-slate-800 p-3">
              <div className="text-slate-400">{_t("admin.calendar.metrics.icalConflicts")}</div>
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

      {/* Google Calendar Reconnect Prompt Banner */}
      {gcalNeedsReconnect && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>{_t("admin.calendar.google.reconnectBanner")}</span>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab("google")}
            className="px-3 py-1 rounded-lg bg-amber-500/20 border border-amber-400/40 text-amber-100 hover:bg-amber-500/30"
          >
            {_t("admin.calendar.google.reconnect")}
          </button>
        </div>
      )}

      {/* Main Navigation Tabs */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: "calendar", label: _t("ui.s0537"), icon: CalendarDays },
            { id: "crm", label: `العملاء (${customers.length})`, icon: Contact },
            { id: "setup", label: _t("ui.s0780"), icon: Settings },
            { id: "operations", label: _t("ui.s0768"), icon: Wallet },
            { id: "ical", label: _t("admin.calendar.tab.ical", { count: icalFeeds.length }), icon: Link2 },
            { id: "google", label: _t("admin.calendar.tab.google", { count: gcalConnections.length }), icon: Calendar },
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
                {_t("ui.s0811")}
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
                    {m === "day" ? _t("ui.s2097") : m === "week" ? _t("ui.s0129") : _t("ui.s1498")}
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
                  {_t("ui.s0733")}
                </button>
                <button
                  type="button"
                  onClick={() => setGroupMode("resource")}
                  className={`px-3 py-1 rounded-lg flex items-center gap-1 ${
                    groupMode === "resource" ? "bg-indigo-500 text-white font-semibold" : "text-slate-400"
                  }`}
                >
                  <DoorOpen className="w-3.5 h-3.5" />
                  {_t("ui.s0690")}
                </button>
              </div>
            </div>
          </div>

          {/* Google Calendar Overlap Summary Banner */}
          {gcalOverlaps.pairs.length > 0 && (
            <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-200">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>
                  {_t("admin.calendar.google.overlapBanner", { count: gcalOverlaps.pairs.length })}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab("google")}
                className="px-3 py-1 rounded-lg bg-amber-500/20 border border-amber-400/40 text-amber-100 hover:bg-amber-500/30"
              >
                {_t("admin.calendar.tab.google", { count: gcalConnections.length })}
              </button>
            </div>
          )}

          {/* Day Grid with Drag-and-Drop */}
          {viewMode === "day" ? (
            <div className="space-y-3">
              {dayAllDayGcalEvents.length > 0 && (
                <div className="rounded-2xl border border-dashed border-violet-500/50 bg-violet-500/10 p-3 space-y-2">
                  <div className="text-xs font-semibold text-violet-200 flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-violet-400" />
                    {_t("admin.calendar.google.allDaySection")}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {dayAllDayGcalEvents.map((ev) => {
                      const hasOverlap = gcalOverlapEventIds.has(ev.id);
                      return (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() => setSelectedGcalEvent(ev)}
                          className="rounded-xl border border-dashed border-violet-400/70 bg-violet-500/15 hover:bg-violet-500/25 px-3 py-1.5 text-xs text-violet-100 flex items-center gap-2"
                        >
                          <span className="font-semibold">
                            {ev.summary || _t("admin.calendar.google.untitledEvent")}
                          </span>
                          <span className="text-[10px] opacity-80">
                            {ev.staffName || _t("admin.calendar.google.ownerCalendar")}
                          </span>
                          {hasOverlap && (
                            <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-amber-500/25 border border-amber-400/60 text-amber-200 flex items-center gap-0.5">
                              <AlertTriangle className="w-3 h-3" />
                              {_t("admin.calendar.google.overlapBadge")}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/60">
                {loading ? (
                  <div className="p-10 text-center text-slate-400 text-sm">{_t("admin.calendar.loadingSchedule")}</div>
                ) : columns.length === 0 ? (
                  <div className="p-10 text-center text-slate-400 text-sm">
                    {_t("ui.s0135")} {groupMode === "staff" ? _t("ui.s1961") : _t("ui.s1602")} {_t("ui.s1944")}
                  </div>
                ) : (
                  <table className="w-full border-collapse min-w-[680px]">
                    <thead>
                      <tr className="border-b border-slate-800 bg-slate-950/70">
                        <th className="w-24 p-3 text-xs text-slate-400 text-start">{_t("ui.s0808")}</th>
                        {columns.map((col) => (
                          <th key={col.id} className="p-3 text-start border-r border-slate-800">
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
                            const cellAppts = col.externalKind
                              ? []
                              : appointments.filter((a) => {
                                  const matchCol =
                                    groupMode === "staff" ? a.staffId === col.id : a.resourceId === col.id;
                                  if (!matchCol) return false;
                                  const h = getRiyadhHour(a.startAt);
                                  return h === hour;
                                });
                            const cellGcal = dayTimedGcalEvents.filter((ev) => {
                              if (getRiyadhHour(ev.startAt) !== hour) return false;
                              if (col.externalKind === "all") return true;
                              if (col.externalKind === "owner") return !ev.staffId;
                              return groupMode === "staff" && ev.staffId === col.id;
                            });
                            return (
                              <td
                                key={col.id}
                                onDragOver={col.externalKind ? undefined : (e) => e.preventDefault()}
                                onDrop={col.externalKind ? undefined : () => handleDropOnCell(hour, col.id)}
                                className="p-1.5 align-top border-r border-slate-800/70 min-h-[64px] h-16 hover:bg-slate-800/30 transition"
                              >
                                <div className="space-y-1">
                                  {cellAppts.map((appt) => {
                                    const hasOverlap = gcalOverlapApptIds.has(appt.id);
                                    return (
                                      <div
                                        key={appt.id}
                                        draggable
                                        onDragStart={() => setDraggingId(appt.id)}
                                        onClick={() => setSelectedAppt(appt)}
                                        className={`cursor-grab active:cursor-grabbing rounded-xl border p-2 text-xs ${STATUS_META[appt.status].badge} ${
                                          hasOverlap ? "ring-1 ring-amber-400/80" : ""
                                        }`}
                                      >
                                        <div className="flex items-center justify-between gap-1">
                                          <span className="font-semibold truncate">
                                            {appt.customerName || _t("ui.s1589")}
                                          </span>
                                          {hasOverlap && (
                                            <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-amber-500/25 border border-amber-400/60 text-amber-200 flex items-center gap-0.5 shrink-0">
                                              <AlertTriangle className="w-2.5 h-2.5" />
                                              {_t("admin.calendar.google.overlapBadge")}
                                            </span>
                                          )}
                                        </div>
                                        <div className="text-[11px] opacity-85 truncate">
                                          {appt.serviceName || _t("ui.s1317")} • {formatTimeShort(appt.startAt)}
                                        </div>
                                      </div>
                                    );
                                  })}
                                  {cellGcal.map((ev) => {
                                    const hasOverlap = gcalOverlapEventIds.has(ev.id);
                                    return (
                                      <button
                                        key={ev.id}
                                        type="button"
                                        draggable={false}
                                        onClick={() => setSelectedGcalEvent(ev)}
                                        className={`w-full text-start cursor-pointer rounded-xl border border-dashed border-violet-400/70 bg-violet-500/15 hover:bg-violet-500/25 p-2 text-xs text-violet-100 ${
                                          hasOverlap ? "ring-1 ring-amber-400/80" : ""
                                        }`}
                                      >
                                        <div className="flex items-center justify-between gap-1">
                                          <span className="px-1.5 py-0.5 rounded text-[9px] bg-violet-500/25 border border-violet-400/40 text-violet-200 truncate">
                                            {_t("admin.calendar.google.readOnlyBadge")}
                                          </span>
                                          {hasOverlap && (
                                            <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-amber-500/25 border border-amber-400/60 text-amber-200 flex items-center gap-0.5 shrink-0">
                                              <AlertTriangle className="w-2.5 h-2.5" />
                                              {_t("admin.calendar.google.overlapBadge")}
                                            </span>
                                          )}
                                        </div>
                                        <div className="font-semibold truncate mt-0.5">
                                          {ev.summary || _t("admin.calendar.google.untitledEvent")}
                                        </div>
                                        <div className="text-[11px] text-violet-200/80 truncate">
                                          {formatTimeShort(ev.startAt)} — {formatTimeShort(ev.endAt)}
                                        </div>
                                      </button>
                                    );
                                  })}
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
            </div>
          ) : viewMode === "week" ? (
            /* 7-Day Week Grid View */
            <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/60 p-3">
              {loading ? (
                <div className="p-10 text-center text-slate-400 text-sm">{_t("admin.calendar.loadingWeek")}</div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-7 gap-2 min-w-[820px]">
                  {weekDays.map((dayIso) => {
                    const dayAppts = appointments.filter(
                      (a) => toIsoDate(new Date(a.startAt)) === dayIso
                    );
                    const dayExternal = gcalEvents.filter((ev) =>
                      eventOverlapsRiyadhDay(ev, dayIso)
                    );
                    return (
                      <div
                        key={dayIso}
                        className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5 space-y-2 min-h-[220px]"
                      >
                        <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
                          <span className="text-xs font-semibold text-slate-200">{dayIso}</span>
                          <span className="text-[11px] text-slate-400">
                            {dayAppts.length + dayExternal.length}
                          </span>
                        </div>
                        <div className="space-y-1.5">
                          {dayAppts.length === 0 && dayExternal.length === 0 ? (
                            <div className="text-[11px] text-slate-500 py-2">{_t("admin.calendar.noAppointmentsDay")}</div>
                          ) : (
                            <>
                              {dayAppts.map((appt) => {
                                const hasOverlap = gcalOverlapApptIds.has(appt.id);
                                return (
                                  <button
                                    key={appt.id}
                                    type="button"
                                    onClick={() => setSelectedAppt(appt)}
                                    className={`w-full text-start rounded-lg border p-2 text-[11px] transition hover:opacity-90 ${STATUS_META[appt.status].badge} ${
                                      hasOverlap ? "ring-1 ring-amber-400/80" : ""
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-1">
                                      <span className="font-semibold truncate">
                                        {appt.customerName || _t("ui.s1589")}
                                      </span>
                                      {hasOverlap && (
                                        <AlertTriangle className="w-3 h-3 text-amber-300 shrink-0" />
                                      )}
                                    </div>
                                    <div className="opacity-85 truncate">
                                      {formatTimeShort(appt.startAt)} • {appt.serviceName || _t("ui.s1317")}
                                    </div>
                                    {(appt.staffName || appt.resourceName) && (
                                      <div className="opacity-75 truncate text-[10px]">
                                        {groupMode === "staff"
                                          ? appt.staffName || appt.resourceName
                                          : appt.resourceName || appt.staffName}
                                      </div>
                                    )}
                                  </button>
                                );
                              })}
                              {dayExternal.map((ev) => {
                                const hasOverlap = gcalOverlapEventIds.has(ev.id);
                                return (
                                  <button
                                    key={ev.id}
                                    type="button"
                                    draggable={false}
                                    onClick={() => setSelectedGcalEvent(ev)}
                                    className={`w-full text-start rounded-lg border border-dashed border-violet-400/70 bg-violet-500/15 hover:bg-violet-500/25 p-2 text-[11px] text-violet-100 transition ${
                                      hasOverlap ? "ring-1 ring-amber-400/80" : ""
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-1">
                                      <span className="text-[9px] text-violet-300 truncate">
                                        {_t("admin.calendar.google.readOnlyBadge")}
                                      </span>
                                      {hasOverlap && (
                                        <AlertTriangle className="w-3 h-3 text-amber-300 shrink-0" />
                                      )}
                                    </div>
                                    <div className="font-semibold truncate">
                                      {ev.summary || _t("admin.calendar.google.untitledEvent")}
                                    </div>
                                    <div className="opacity-85 truncate text-[10px]">
                                      {ev.isAllDay
                                        ? _t("admin.calendar.google.allDay")
                                        : formatTimeShort(ev.startAt)}
                                    </div>
                                    <div className="opacity-75 truncate text-[10px]">
                                      {ev.staffName || _t("admin.calendar.google.ownerCalendar")}
                                    </div>
                                  </button>
                                );
                              })}
                            </>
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
                <div className="p-10 text-center text-slate-400 text-sm">{_t("admin.calendar.loadingAppointments")}</div>
              ) : monthTimeline.length === 0 ? (
                <div className="p-10 text-center text-slate-400 text-sm">
                  {_t("ui.s1741")}
                </div>
              ) : (
                monthTimeline.map((item) => {
                  if (item.kind === "appt") {
                    const appt = item.appt;
                    const hasOverlap = gcalOverlapApptIds.has(appt.id);
                    return (
                      <div
                        key={`appt-${appt.id}`}
                        onClick={() => setSelectedAppt(appt)}
                        className="p-4 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-800/40 cursor-pointer"
                      >
                        <div>
                          <div className="font-semibold text-sm flex flex-wrap items-center gap-2">
                            <span>
                              {appt.customerName || _t("ui.s1589")} — {appt.serviceName || _t("ui.s1317")}
                            </span>
                            {hasOverlap && (
                              <span className="px-2 py-0.5 rounded-full text-[11px] bg-amber-500/20 border border-amber-400/50 text-amber-200 flex items-center gap-1">
                                <AlertTriangle className="w-3 h-3" />
                                {_t("admin.calendar.google.overlapBadge")}
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-400 mt-1 flex items-center gap-3">
                            <span className="flex items-center gap-1">
                              <Clock className="w-3.5 h-3.5" />
                              {new Date(appt.startAt).toLocaleDateString("ar-SA", {
                                timeZone: "Asia/Riyadh",
                              })}{" "}
                              • {formatTimeShort(appt.startAt)}
                            </span>
                            {appt.staffName && <span>{_t("ui.s0732")} {appt.staffName}</span>}
                            {appt.resourceName && <span>{_t("ui.s0778")} {appt.resourceName}</span>}
                          </div>
                        </div>
                        <span className={`px-2.5 py-1 rounded-full border text-xs ${STATUS_META[appt.status].badge}`}>
                          {STATUS_META[appt.status].label}
                        </span>
                      </div>
                    );
                  }

                  const ev = item.event;
                  const hasOverlap = gcalOverlapEventIds.has(ev.id);
                  return (
                    <div
                      key={`gcal-${ev.id}`}
                      onClick={() => setSelectedGcalEvent(ev)}
                      className="p-4 flex flex-wrap items-center justify-between gap-3 bg-violet-500/5 hover:bg-violet-500/15 border-s-2 border-dashed border-violet-400/70 cursor-pointer"
                    >
                      <div>
                        <div className="font-semibold text-sm text-violet-100 flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 rounded-full text-[10px] border border-dashed border-violet-400/70 bg-violet-500/20 text-violet-200">
                            {_t("admin.calendar.google.readOnlyBadge")}
                          </span>
                          <span>{ev.summary || _t("admin.calendar.google.untitledEvent")}</span>
                          {hasOverlap && (
                            <span className="px-2 py-0.5 rounded-full text-[11px] bg-amber-500/20 border border-amber-400/50 text-amber-200 flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3" />
                              {_t("admin.calendar.google.overlapBadge")}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-400 mt-1 flex flex-wrap items-center gap-3">
                          <span className="flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5" />
                            {new Date(ev.startAt).toLocaleDateString("ar-SA", {
                              timeZone: "Asia/Riyadh",
                            })}{" "}
                            •{" "}
                            {ev.isAllDay
                              ? _t("admin.calendar.google.allDay")
                              : `${formatTimeShort(ev.startAt)} — ${formatTimeShort(ev.endAt)}`}
                          </span>
                          <span>{ev.staffName || _t("admin.calendar.google.ownerCalendar")}</span>
                          {ev.calendarSummary && <span>{ev.calendarSummary}</span>}
                        </div>
                      </div>
                      <span className="px-2.5 py-1 rounded-full border border-dashed border-violet-400/60 bg-violet-500/15 text-violet-200 text-xs">
                        {ev.isBusy
                          ? _t("admin.calendar.google.busy")
                          : _t("admin.calendar.google.free")}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: CUSTOMER CRM */}
      {activeTab === "crm" && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 overflow-hidden">
          <div className="p-4 border-b border-slate-800 font-semibold text-sm">
            {_t("ui.s1457")}
          </div>
          <div className="divide-y divide-slate-800">
            {loading ? (
              <div className="p-8 text-center text-slate-400 text-sm">{_t("admin.calendar.loadingCustomers")}</div>
            ) : customers.length === 0 ? (
              <div className="p-8 text-center text-slate-400 text-sm">{_t("ui.s1755")}</div>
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
                      {_t("ui.s0185")} {c.totalBookings}
                    </span>
                    <span
                      className={`px-2.5 py-1 rounded-lg ${
                        c.noShowCount > 0
                          ? "bg-rose-500/15 text-rose-300 border border-rose-500/30"
                          : "bg-slate-800 text-slate-400"
                      }`}
                    >
                      {_t("ui.s1567")} {c.noShowCount}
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
            <h2 className="font-semibold text-sm">{_t("ui.s0251")}</h2>
            <div className="grid grid-cols-2 gap-2">
              <input
                value={newStaffName}
                onChange={(e) => setNewStaffName(e.target.value)}
                placeholder={_t("ui.s0407")}
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              />
              <input
                type="number"
                value={newStaffCommission}
                onChange={(e) => setNewStaffCommission(e.target.value)}
                placeholder={_t("ui.s1977")}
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
                  _t("ui.s1093")
                );
                setNewStaffName("");
              }}
              className="px-4 py-2 rounded-xl bg-sky-500 text-slate-950 font-semibold text-xs"
            >
              {_t("ui.s1287")}
            </button>
          </div>

          {/* Add Service */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
            <h2 className="font-semibold text-sm">{_t("ui.s0244")}</h2>
            <div className="grid grid-cols-2 gap-2">
              <input
                value={newServiceName}
                onChange={(e) => setNewServiceName(e.target.value)}
                placeholder={_t("ui.s0397")}
                className="col-span-2 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              />
              <input
                type="number"
                value={newServiceDuration}
                onChange={(e) => setNewServiceDuration(e.target.value)}
                placeholder={_t("ui.s0737")}
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              />
              <input
                type="number"
                value={newServiceBuffer}
                onChange={(e) => setNewServiceBuffer(e.target.value)}
                placeholder={_t("ui.s0692")}
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              />
              <input
                type="number"
                value={newServicePrice}
                onChange={(e) => setNewServicePrice(e.target.value)}
                placeholder={_t("ui.s0634")}
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              />
              <input
                type="number"
                value={newServiceDeposit}
                onChange={(e) => setNewServiceDeposit(e.target.value)}
                placeholder={_t("ui.s0664")}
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
                  _t("ui.s1092")
                );
                setNewServiceName("");
              }}
              className="px-4 py-2 rounded-xl bg-sky-500 text-slate-950 font-semibold text-xs"
            >
              {_t("ui.s1278")}
            </button>
          </div>

          {/* Add Resource */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
            <h2 className="font-semibold text-sm">{_t("ui.s0252")}</h2>
            <div className="grid grid-cols-2 gap-2">
              <input
                value={newResourceName}
                onChange={(e) => setNewResourceName(e.target.value)}
                placeholder={_t("ui.s1825")}
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              />
              <select
                value={newResourceType}
                onChange={(e) => setNewResourceType(e.target.value)}
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              >
                <option value="chair">{_t("ui.s1681")}</option>
                <option value="room">{_t("ui.s1603")}</option>
                <option value="bed">{_t("ui.s1466")}</option>
                <option value="washer">{_t("ui.s1604")}</option>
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
                  _t("ui.s1095")
                );
                setNewResourceName("");
              }}
              className="px-4 py-2 rounded-xl bg-sky-500 text-slate-950 font-semibold text-xs"
            >
              {_t("ui.s1291")}
            </button>
          </div>

          {/* Nightly Lodging Units & Saudi Ministry of Tourism Licensing */}
          <div className="lg:col-span-2 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-semibold text-sm">
                  {_t("ui.s2057")}
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  {_t("ui.s2093")}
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
                  {_t("ui.s0289")}
                </button>
              ) : null}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!unitName.trim()) {
                  showToast(_t("ui.s0419"), "error");
                  return;
                }
                if (!unitLodgingType) {
                  showToast(_t("ui.s2082"), "error");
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
                  editingUnitId ? _t("ui.s1032") : _t("ui.s1096")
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
                  placeholder={_t("ui.s0418")}
                  required
                  className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
                />
                <input
                  value={unitSlug}
                  onChange={(e) => setUnitSlug(e.target.value)}
                  placeholder={_t("ui.s0618")}
                  className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm font-mono"
                />
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={unitCapacity}
                  onChange={(e) => setUnitCapacity(e.target.value)}
                  placeholder={_t("ui.s0632")}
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
                  aria-label={_t("ui.s2025")}
                  className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
                >
                  <option value="" disabled>
                    {_t("ui.s0371")}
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
                  placeholder={_t("ui.s1420")}
                  className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm font-mono"
                />
                <input
                  type="date"
                  value={unitLicenseExpiresOn}
                  onChange={(e) => setUnitLicenseExpiresOn(e.target.value)}
                  aria-label={_t("ui.s0886")}
                  className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
                />
                <input
                  value={unitClassification}
                  onChange={(e) => setUnitClassification(e.target.value)}
                  placeholder={_t("ui.s0529")}
                  className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
                />
              </div>

              {unitLodgingType === "private_hospitality" ? (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                  {_t("ui.s1101")}
                </div>
              ) : null}

              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-sky-500 text-slate-950 font-semibold text-xs"
              >
                {editingUnitId ? _t("ui.s0897") : _t("ui.s1293")}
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
                          <span>{_t("ui.s0796")} {LODGING_TYPE_LABEL_MAP[lType]}</span>
                          <span>{_t("ui.s0526")} {lic || _t("ui.s1611")}</span>
                          {exp ? <span>{_t("ui.s0500")} {exp}</span> : null}
                          {u.classification ? <span>{_t("ui.s0531")} {u.classification}</span> : null}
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
                        {_t("ui.s0939")}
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
              <h2 className="font-semibold text-sm">{_t("ui.s0275")}</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {_t("ui.s0938")}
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
                  _t("ui.s1060")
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
                  <span>{_t("ui.s0771")}</span>
                </label>
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={hospPricesIncludeVat}
                    onChange={(e) => setHospPricesIncludeVat(e.target.checked)}
                    disabled={!hospVatRegistered}
                  />
                  <span className={!hospVatRegistered ? "text-slate-500" : ""}>
                    {_t("ui.s0450")}
                  </span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="block space-y-1 text-xs">
                  <span className="text-slate-400">{_t("ui.s2069")}</span>
                  <input
                    type="time"
                    value={hospCheckinTime}
                    onChange={(e) => setHospCheckinTime(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1 text-xs">
                  <span className="text-slate-400">{_t("ui.s2070")}</span>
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
                  <span className="text-slate-400">{_t("ui.s1472")}</span>
                  <textarea
                    rows={2}
                    value={hospCancelAr}
                    onChange={(e) => setHospCancelAr(e.target.value)}
                    placeholder={_t("ui.s0293")}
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
                {_t("ui.s1267")}
              </button>
            </form>
          </div>

          {/* Special Hours / Closed Days / Ramadan */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
            <h2 className="font-semibold text-sm">{_t("ui.s0171")}</h2>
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
                placeholder={_t("ui.s0527")}
                className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={specialClosed}
                onChange={(e) => setSpecialClosed(e.target.checked)}
              />
              {_t("ui.s2096")}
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
                  _t("ui.s1069")
                )
              }
              className="px-4 py-2 rounded-xl bg-sky-500 text-slate-950 font-semibold text-xs"
            >
              {_t("ui.s1285")}{specialHours.length} {_t("ui.s1668")}
            </button>
          </div>
        </div>
      )}

      {/* TAB 4: PHASE 2 OPERATIONS (Shifts, Commissions, Cash Recon, Waitlist) */}
      {activeTab === "operations" && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
            <h3 className="font-semibold text-sm mb-2">{_t("ui.s1588")}{opsData.commissions.length})</h3>
            <p className="text-xs text-slate-400">
              {_t("ui.s1133")}
            </p>
          </div>
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
            <h3 className="font-semibold text-sm mb-2">{_t("ui.s0767")}{opsData.shifts.length})</h3>
            <p className="text-xs text-slate-400">
              {_t("ui.s1208")}{opsData.reconciliations.length}{_t("ui.s0007")}{opsData.waitlist.length}).
            </p>
          </div>
        </div>
      )}

      {/* TAB 5: ICAL EXPORT / IMPORT & CONFLICT LOGS */}
      {activeTab === "ical" && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
              <h3 className="font-semibold text-sm">{_t("admin.calendar.ical.exportTitle")}</h3>
              <select
                value={icalUnitId}
                onChange={(e) => setIcalUnitId(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              >
                <option value="">{_t("admin.calendar.ical.selectNightlyUnit")}</option>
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
              <h3 className="font-semibold text-sm">{_t("admin.calendar.ical.importTitle")}</h3>
              <select
                value={icalUnitId}
                onChange={(e) => setIcalUnitId(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm"
              >
                <option value="">{_t("admin.calendar.ical.selectNightlyUnit")}</option>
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
              <div className="text-xs text-slate-400">{_t("admin.calendar.ical.noFeeds")}</div>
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
              <div className="text-xs text-slate-400">{_t("admin.calendar.ical.noSyncLogs")}</div>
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

      {/* TAB 6: GOOGLE CALENDAR READ-ONLY SYNC */}
      {activeTab === "google" && (
        <GoogleCalendarPanel
          migrationPending={gcalMigrationPending}
          oauthConfigured={gcalOauthConfigured}
          connections={gcalConnections}
          calendars={gcalCalendars}
          staff={staff}
          busy={gcalBusy}
          onConnect={handleGcalConnect}
          onToggleCalendar={handleGcalToggleCalendar}
          onSyncNow={handleGcalSyncNow}
          onDisconnect={handleGcalDisconnect}
        />
      )}

      {/* QUICK 3-CLICK BOOKING MODAL */}
      {quickOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={handleQuickBook}
            className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-700 p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">{_t("ui.s1236")}</h3>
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
                <option value="">{_t("ui.s0026")}</option>
                {services.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.durationMinutes} {_t("ui.s1337")} {s.price} {s.currency})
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
                  <option value="any">{_t("ui.s0170")}</option>
                  {staff.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div className="text-xs text-slate-400 mb-1.5">{_t("ui.s0032")}</div>
                <div className="grid grid-cols-3 gap-1.5 max-h-36 overflow-y-auto">
                  {quickSlotsLoading ? (
                    <div className="col-span-3 text-xs text-slate-400 py-2">
                      جاري فحص الأوقات المتاحة...
                    </div>
                  ) : quickSlots.length === 0 ? (
                    <div className="col-span-3 text-xs text-amber-300 py-2">
                      {_t("ui.s1707")}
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
                placeholder={_t("ui.s0037")}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2"
                required
              />
              <input
                type="email"
                value={quickCustomerEmail}
                onChange={(e) => setQuickCustomerEmail(e.target.value)}
                placeholder={_t("ui.s0511")}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2"
                required
              />
              <input
                value={quickCustomerPhone}
                onChange={(e) => setQuickCustomerPhone(e.target.value)}
                placeholder={_t("ui.s1403")}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2"
              />
              <input
                value={quickNotes}
                onChange={(e) => setQuickNotes(e.target.value)}
                placeholder={_t("ui.s1924")}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2"
              />
            </div>

            <button
              type="submit"
              disabled={quickBusy || !quickSlotStart}
              className="w-full py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-bold text-sm"
            >
              {quickBusy ? _t("ui.s1149") : _t("ui.s0868")}
            </button>
          </form>
        </div>
      )}

      {/* APPOINTMENT DETAILS & TRANSITIONS MODAL */}
      {selectedAppt && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-700 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">{_t("ui.s0990")}</h3>
              <button type="button" onClick={() => setSelectedAppt(null)}>
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            {gcalOverlapApptIds.has(selectedAppt.id) && (
              <div className="rounded-xl border border-amber-500/50 bg-amber-500/15 p-3 flex items-center gap-2 text-xs text-amber-200">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>{_t("admin.calendar.google.apptOverlapNotice")}</span>
              </div>
            )}
            <div className="text-sm space-y-1.5 text-slate-300">
              <div>{_t("ui.s0672")} {selectedAppt.customerName} ({selectedAppt.customerPhone})</div>
              <div>{_t("ui.s0586")} {selectedAppt.serviceName}</div>
              <div>{_t("ui.s0810")} {formatTimeShort(selectedAppt.startAt)} — {formatTimeShort(selectedAppt.endAt)}</div>
              <div>{_t("ui.s0566")} {STATUS_META[selectedAppt.status].label}</div>
            </div>

            <div className="flex flex-wrap gap-2 pt-2">
              {selectedAppt.status === "booked" && (
                <button
                  type="button"
                  onClick={() => handleTransition(selectedAppt.id, "confirmed")}
                  className="px-3 py-1.5 rounded-lg bg-emerald-500 text-slate-950 text-xs font-semibold flex items-center gap-1"
                >
                  <Check className="w-3.5 h-3.5" /> {_t("ui.s0864")}
                </button>
              )}
              {(selectedAppt.status === "booked" || selectedAppt.status === "confirmed") && (
                <>
                  <button
                    type="button"
                    onClick={() => handleTransition(selectedAppt.id, "completed")}
                    className="px-3 py-1.5 rounded-lg bg-sky-500 text-slate-950 text-xs font-semibold"
                  >
                    {_t("ui.s0287")}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleTransition(selectedAppt.id, "no_show")}
                    className="px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-200 text-xs flex items-center gap-1"
                  >
                    <AlertTriangle className="w-3.5 h-3.5" /> {_t("ui.s1771")}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleMerchantDelete(selectedAppt.id)}
                    className="px-3 py-1.5 rounded-lg bg-rose-500/20 border border-rose-500/40 text-rose-200 text-xs"
                  >
                    {_t("ui.s1250")}
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => handleIssueInvoice(selectedAppt.id)}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs flex items-center gap-1"
              >
                <Receipt className="w-3.5 h-3.5" /> {_t("ui.s1613")}
              </button>
            </div>
            <div className="space-y-2 pt-2 border-t border-slate-800">
              <input
                value={editNotesInput}
                onChange={(e) => setEditNotesInput(e.target.value)}
                placeholder={_t("ui.s0942")}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-1.5 text-xs"
              />
              <input
                value={cancelReasonInput}
                onChange={(e) => setCancelReasonInput(e.target.value)}
                placeholder={_t("ui.s1449")}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={() => handleMerchantSaveNotes(selectedAppt.id)}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs"
              >
                {_t("ui.s1290")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* GOOGLE CALENDAR READ-ONLY EVENT DETAIL MODAL */}
      {selectedGcalEvent && (
        <GoogleEventDetailModal
          event={selectedGcalEvent}
          hasOverlap={gcalOverlapEventIds.has(selectedGcalEvent.id)}
          onClose={() => setSelectedGcalEvent(null)}
        />
      )}
    </div>
  );
}
