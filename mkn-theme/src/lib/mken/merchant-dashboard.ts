/**
 * Pure date ranges and aggregations for the merchant «اليوم» dashboard.
 * Asia/Riyadh has no daylight-saving time (UTC+3). No database access.
 */

import { isStaleSeedLogo } from "@/lib/mken/logo-crop";
import { PAYMENT_METHOD_LABELS, riyadhYmd, type PaymentMethod } from "@/lib/mken/sale-math";
import {
  evaluateSubscriptionState,
  type SubscriptionNotice,
} from "@/lib/mken/subscription-state";

export const DASHBOARD_TIMEZONE = "Asia/Riyadh";
export const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;
export const UNPAID_ALERT_DAYS = 7;
export const WHATSAPP_FAILURE_DAYS = 7;
export const TOP_ITEM_LIMIT = 5;
export const LOW_STOCK_LIMIT = 5;

/** Legacy print fallback in admin-invoices.js. It is not a real VAT number. */
const PLACEHOLDER_VAT = "311234567800003";

export const DASHBOARD_PERIODS = ["today", "7d", "month"] as const;
export type DashboardPeriod = (typeof DASHBOARD_PERIODS)[number];
export type DashboardView = "owner" | "sales";
export type SectionState = "ok" | "missing" | "error";

export interface DateWindow {
  /** Inclusive YYYY-MM-DD in Asia/Riyadh. */
  startYmd: string;
  /** Exclusive YYYY-MM-DD in Asia/Riyadh. */
  endYmd: string;
  /** Inclusive timestamptz, ISO. */
  start: string;
  /** Exclusive timestamptz, ISO. */
  end: string;
}

export interface DashboardWindows {
  period: DashboardPeriod;
  todayYmd: string;
  current: DateWindow;
  previous: DateWindow;
  /** Seven Riyadh calendar days ending today, oldest first. */
  chartDays: string[];
  chart: DateWindow;
  whatsappSince: string;
  unpaidBefore: string;
}

export function parseDashboardPeriod(value: string | null | undefined): DashboardPeriod | null {
  if (value === "today" || value === "7d" || value === "month") return value;
  return null;
}

export function addYmd(ymd: string, days: number): string {
  const [year, month, day] = ymd.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  utc.setUTCDate(utc.getUTCDate() + days);
  const y = utc.getUTCFullYear();
  const m = String(utc.getUTCMonth() + 1).padStart(2, "0");
  const d = String(utc.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Midnight at the start of `ymd` in Asia/Riyadh, as UTC ISO. */
export function riyadhMidnightIso(ymd: string): string {
  const [year, month, day] = ymd.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day, 0, 0, 0) - RIYADH_OFFSET_MS).toISOString();
}

function windowFrom(startYmd: string, endYmd: string): DateWindow {
  return {
    startYmd,
    endYmd,
    start: riyadhMidnightIso(startYmd),
    end: riyadhMidnightIso(endYmd),
  };
}

function monthStart(ymd: string): string {
  return `${ymd.slice(0, 8)}01`;
}

function shiftMonth(ymd: string, delta: number): string {
  const [year, month] = ymd.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1 + delta, 1));
  const y = utc.getUTCFullYear();
  const m = String(utc.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}-01`;
}

export function dashboardWindows(period: DashboardPeriod, now = new Date()): DashboardWindows {
  const todayYmd = riyadhYmd(now);
  const tomorrow = addYmd(todayYmd, 1);
  let current: DateWindow;
  let previous: DateWindow;

  if (period === "today") {
    current = windowFrom(todayYmd, tomorrow);
    previous = windowFrom(addYmd(todayYmd, -1), todayYmd);
  } else if (period === "7d") {
    current = windowFrom(addYmd(todayYmd, -6), tomorrow);
    previous = windowFrom(addYmd(todayYmd, -13), addYmd(todayYmd, -6));
  } else {
    const start = monthStart(todayYmd);
    const prevStart = shiftMonth(todayYmd, -1);
    const dayOfMonth = Number(todayYmd.slice(8, 10));
    let prevEnd = addYmd(prevStart, dayOfMonth);
    if (prevEnd > start) prevEnd = start;
    current = windowFrom(start, tomorrow);
    previous = windowFrom(prevStart, prevEnd);
  }

  const chartDays = Array.from({ length: 7 }, (_, index) => addYmd(todayYmd, index - 6));
  const unpaidCutoff = new Date(now.getTime() - UNPAID_ALERT_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const whatsappSince = new Date(now.getTime() - WHATSAPP_FAILURE_DAYS * 24 * 60 * 60 * 1000).toISOString();

  return {
    period,
    todayYmd,
    current,
    previous,
    chartDays,
    chart: windowFrom(chartDays[0], tomorrow),
    whatsappSince,
    unpaidBefore: unpaidCutoff,
  };
}

export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

export function percentChange(current: number, previous: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return null;
  if (previous === 0) return current === 0 ? 0 : null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

export function parseAggregateSum(data: unknown): number {
  if (data == null) return 0;
  const row = Array.isArray(data) ? data[0] : data;
  if (row == null || row === "") return 0;
  if (typeof row === "number") return Number.isFinite(row) ? row : 0;
  if (typeof row === "string") {
    const parsed = Number(row);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof row !== "object") return 0;
  const record = row as Record<string, unknown>;
  const direct = readNumeric(record.sum);
  if (direct != null) return direct;
  for (const value of Object.values(record)) {
    const numeric = readNumeric(value);
    if (numeric != null) return numeric;
    if (value && typeof value === "object") {
      const nested = readNumeric((value as Record<string, unknown>).sum);
      if (nested != null) return nested;
    }
  }
  return 0;
}

function readNumeric(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function arabicWeekday(ymd: string): string {
  const noon = new Date(new Date(riyadhMidnightIso(ymd)).getTime() + 12 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat("ar-SA", {
    timeZone: DASHBOARD_TIMEZONE,
    weekday: "short",
  }).format(noon);
}

export interface ChartPoint {
  ymd: string;
  label: string;
  total: number;
}

export function bucketSalesByDay(
  rows: readonly { createdAt: string | null; total: number }[],
  days: readonly string[]
): ChartPoint[] {
  const totals = new Map<string, number>(days.map((day) => [day, 0]));
  for (const row of rows) {
    if (!row.createdAt) continue;
    const ymd = riyadhYmd(new Date(row.createdAt));
    if (!totals.has(ymd)) continue;
    totals.set(ymd, (totals.get(ymd) || 0) + (Number(row.total) || 0));
  }
  return days.map((ymd) => ({
    ymd,
    label: arabicWeekday(ymd),
    total: roundMoney(totals.get(ymd) || 0),
  }));
}

export interface RankedItem {
  name: string;
  quantity: number;
  total: number;
}

interface RawLine {
  isZatcaMeta?: boolean;
  title?: string;
  serviceTitle?: string;
  name?: string;
  quantity?: number | string;
  price?: number | string;
  total?: number | string;
}

export function rankInvoiceItems(rows: readonly { items?: unknown }[], limit = TOP_ITEM_LIMIT): RankedItem[] {
  const grouped = new Map<string, { quantity: number; total: number }>();
  for (const row of rows) {
    const lines = parseLines(row.items);
    for (const line of lines) {
      if (!line || line.isZatcaMeta === true) continue;
      const name = (line.title || line.serviceTitle || line.name || "").trim() || "بند";
      const quantity = positive(line.quantity, 1);
      const explicit = readNumeric(line.total);
      const lineTotal = explicit != null ? explicit : positive(line.price, 0) * quantity;
      const current = grouped.get(name) || { quantity: 0, total: 0 };
      current.quantity += quantity;
      current.total += lineTotal;
      grouped.set(name, current);
    }
  }
  return [...grouped.entries()]
    .map(([name, value]) => ({
      name,
      quantity: roundMoney(value.quantity),
      total: roundMoney(value.total),
    }))
    .sort((a, b) => b.quantity - a.quantity || b.total - a.total || a.name.localeCompare(b.name, "ar"))
    .slice(0, limit);
}

function parseLines(raw: unknown): RawLine[] {
  if (!raw) return [];
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as RawLine[]) : [];
    } catch {
      return [];
    }
  }
  return Array.isArray(raw) ? (raw as RawLine[]) : [];
}

function positive(value: unknown, fallback: number): number {
  const parsed = readNumeric(value);
  if (parsed == null || parsed <= 0) return fallback;
  return parsed;
}

export interface PaymentSlice {
  method: string;
  label: string;
  total: number;
  share: number;
}

const KNOWN_METHODS: PaymentMethod[] = ["cash", "card", "transfer", "split"];

export function paymentSplit(
  byMethod: Partial<Record<string, number>>,
  salesTotal: number
): PaymentSlice[] {
  const knownSum = KNOWN_METHODS.reduce((sum, method) => sum + (Number(byMethod[method]) || 0), 0);
  const other = roundMoney(Math.max(0, salesTotal - knownSum));
  const slices: PaymentSlice[] = KNOWN_METHODS.map((method) => ({
    method,
    label: PAYMENT_METHOD_LABELS[method],
    total: roundMoney(Number(byMethod[method]) || 0),
    share: 0,
  }));
  if (other > 0) slices.push({ method: "other", label: "أخرى", total: other, share: 0 });
  const base = roundMoney(salesTotal);
  return slices
    .filter((slice) => slice.total > 0)
    .map((slice) => ({
      ...slice,
      share: base > 0 ? Math.round((slice.total / base) * 1000) / 10 : 0,
    }));
}

export function isLowStockQuantity(quantity: number, minStockAlert: number): boolean {
  return quantity <= minStockAlert;
}

export interface LowStockRow {
  id: string;
  name: string;
  quantity: number;
  minStockAlert: number;
}

export function countLowStock(
  rows: readonly { quantity?: unknown; min_stock_alert?: unknown }[]
): number {
  let count = 0;
  for (const row of rows) {
    if (isLowStockQuantity(Number(row.quantity) || 0, Number(row.min_stock_alert) || 0)) count += 1;
  }
  return count;
}

export function pickLowStock(
  rows: readonly { id?: string; name?: string | null; quantity?: unknown; min_stock_alert?: unknown }[],
  limit = LOW_STOCK_LIMIT
): LowStockRow[] {
  const items: LowStockRow[] = [];
  for (const row of rows) {
    const quantity = Number(row.quantity) || 0;
    const minStockAlert = Number(row.min_stock_alert) || 0;
    if (!isLowStockQuantity(quantity, minStockAlert)) continue;
    items.push({
      id: String(row.id || ""),
      name: (row.name || "").trim() || "صنف",
      quantity,
      minStockAlert,
    });
  }
  items.sort((a, b) => a.quantity - b.quantity || a.name.localeCompare(b.name, "ar"));
  return items.slice(0, limit);
}

export function ageInDays(iso: string | null, now = new Date()): number | null {
  if (!iso) return null;
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return null;
  return Math.floor((now.getTime() - time) / (24 * 60 * 60 * 1000));
}

export interface AgendaEntry {
  id: string;
  time: string;
  customerName: string;
  service: string;
  staff: string;
  status: string;
  statusLabel: string;
  cancelRequested: boolean;
  href: string;
}

const STATUS_LABELS: Record<string, string> = {
  pending: "قيد الانتظار",
  confirmed: "مؤكد",
  cancelled: "ملغي",
  started: "قيد التنفيذ",
  completed: "مكتمل",
};

export function appointmentStatusLabel(status: string): string {
  return STATUS_LABELS[status] || "غير معروف";
}

export function sortAgenda(entries: readonly AgendaEntry[]): AgendaEntry[] {
  return [...entries].sort((a, b) => timeKey(a.time).localeCompare(timeKey(b.time)) || a.id.localeCompare(b.id));
}

function timeKey(value: string): string {
  const [hour, minute] = value.split(":");
  return `${(hour || "0").padStart(2, "0")}:${(minute || "0").padStart(2, "0")}`;
}

export interface ChecklistStep {
  id: string;
  label: string;
  done: boolean;
  href?: string;
  action?: "share-booking";
}

export interface OnboardingSignals {
  servicesAdded: boolean;
  staffAdded: boolean;
  logoAdded: boolean;
  vatAdded: boolean;
  invoiceAdded: boolean;
  bookingAdded: boolean;
  googleConnected: boolean;
  bookingLinkShared: boolean;
  dismissed: boolean;
}

export interface ChecklistView {
  visible: boolean;
  complete: boolean;
  done: number;
  total: number;
  progress: number;
  steps: ChecklistStep[];
}

export function checklistFromSignals(signals: OnboardingSignals): ChecklistView {
  const steps: ChecklistStep[] = [
    { id: "services", label: "إضافة خدمة", done: signals.servicesAdded, href: "/admin/services" },
    { id: "staff", label: "إضافة موظف", done: signals.staffAdded, href: "/admin/staff" },
    { id: "logo", label: "شعار المنشأة", done: signals.logoAdded, href: "/admin/interface/identity" },
    { id: "vat", label: "الرقم الضريبي", done: signals.vatAdded, href: "/admin/settings" },
    { id: "invoice", label: "أول فاتورة", done: signals.invoiceAdded, href: "/admin/sales" },
    { id: "booking", label: "أول حجز", done: signals.bookingAdded, href: "/admin/appointments" },
    { id: "google", label: "ربط جوجل", done: signals.googleConnected, href: "/admin/ads/local-seo" },
    {
      id: "share",
      label: "مشاركة رابط الحجز",
      done: signals.bookingLinkShared,
      action: "share-booking",
    },
  ];
  const done = steps.filter((step) => step.done).length;
  const complete = done === steps.length;
  return {
    visible: !signals.dismissed && !complete,
    complete,
    done,
    total: steps.length,
    progress: steps.length ? done / steps.length : 0,
    steps,
  };
}

export function logoCountsAsIdentity(logo: string | null | undefined): boolean {
  const value = (logo || "").trim();
  if (!value) return false;
  return !isStaleSeedLogo(value);
}

export function vatNumberCounts(value: string | null | undefined): boolean {
  const digits = String(value || "").replace(/\D/g, "");
  if (!digits || digits === PLACEHOLDER_VAT) return false;
  return digits.length >= 10;
}

export interface DashboardAlert {
  id: string;
  tone: "amber" | "rose";
  title: string;
  detail: string;
  href: string;
}

export function unpaidAlert(
  count: number,
  oldestAt: string | null,
  now = new Date()
): DashboardAlert | null {
  if (count <= 0) return null;
  const age = ageInDays(oldestAt, now);
  if (age == null || age < UNPAID_ALERT_DAYS) return null;
  const noun = count === 1 ? "فاتورة غير مدفوعة" : `${count.toLocaleString("ar-SA")} فواتير غير مدفوعة`;
  return {
    id: "unpaid",
    tone: "amber",
    title: `${noun} منذ ${age.toLocaleString("ar-SA")} يوم`,
    detail: "لا يوجد تاريخ استحقاق على الفاتورة. العمر محسوب من تاريخ الإصدار.",
    href: "/admin/invoices",
  };
}

export function subscriptionAlert(notice: SubscriptionNotice | null): DashboardAlert | null {
  if (!notice) return null;
  if (notice.phase === "pre_expiry") {
    return {
      id: "subscription",
      tone: "amber",
      title: `ينتهي الاشتراك خلال ${notice.daysLeft ?? 1} أيام`,
      detail: "سداد التجديد يبقي الموقع واللوحة يعملان دون انقطاع.",
      href: "/admin/billing",
    };
  }
  if (notice.phase === "grace") {
    return {
      id: "subscription",
      tone: "rose",
      title: `الاشتراك في فترة السماح — متبقي ${notice.graceDaysLeft ?? 1} أيام`,
      detail: "الخدمة ما زالت تعمل خلال مهلة السماح.",
      href: "/admin/billing",
    };
  }
  if (notice.phase === "expired") {
    return {
      id: "subscription",
      tone: "rose",
      title: "انتهى الاشتراك",
      detail: "جدّد الاشتراك لاستعادة الميزات المتوقفة.",
      href: "/admin/billing",
    };
  }
  return null;
}

export function noApprovedActivitiesAlert(
  approvedActivitiesCount: number | null | undefined
): DashboardAlert | null {
  if (approvedActivitiesCount !== 0) return null;
  return {
    id: "no-approved-activities",
    tone: "amber",
    title: "لا يوجد نشاط معتمد لمنشأتك بعد",
    detail:
      "خدماتك مخفية عن موقعك حالياً حتى يتم اعتماد نشاط لمنشأتك من إدارة مكّن. افتح صفحة الخدمات للاطلاع وطلب الاعتماد.",
    href: "/admin/services",
  };
}

export function buildAlerts(input: {
  view: DashboardView;
  approvedActivitiesCount?: number | null;
  lowStock: readonly LowStockRow[];
  lowStockTotal?: number;
  lowStockState: SectionState;
  unpaid: DashboardAlert | null;
  pendingBookings: number;
  cancelRequests: number;
  storeOrders: number | null;
  whatsappFailures: number | null;
  contactsError: string | null;
  subscription: SubscriptionNotice | null;
}): DashboardAlert[] {
  const alerts: DashboardAlert[] = [];
  if (input.view === "owner") {
    const noActivity = noApprovedActivitiesAlert(input.approvedActivitiesCount);
    if (noActivity) alerts.push(noActivity);
  }
  if (input.lowStockState === "ok" && input.lowStock.length) {
    const names = input.lowStock.map((item) => item.name).join("، ");
    const total = input.lowStockTotal ?? input.lowStock.length;
    alerts.push({
      id: "stock",
      tone: "amber",
      title: `مخزون منخفض (${total.toLocaleString("ar-SA")})`,
      detail: names,
      href: "/admin/inventory",
    });
  }
  if (input.view === "owner") {
    const subscription = subscriptionAlert(input.subscription);
    if (subscription) alerts.push(subscription);
  }
  if (input.unpaid) alerts.push(input.unpaid);
  if (input.view === "owner" && input.pendingBookings > 0) {
    alerts.push({
      id: "pending-bookings",
      tone: "amber",
      title: `${input.pendingBookings.toLocaleString("ar-SA")} حجوزات بانتظار التأكيد`,
      detail: "حجوزات حالتها قيد الانتظار.",
      href: "/admin/appointments",
    });
  }
  if (input.view === "owner" && input.cancelRequests > 0) {
    alerts.push({
      id: "cancel-requests",
      tone: "rose",
      title: `${input.cancelRequests.toLocaleString("ar-SA")} طلبات إلغاء بانتظار قرار`,
      detail: "العميل طلب إلغاء الموعد ولم يُحسم بعد.",
      href: "/admin/appointments",
    });
  }
  if (input.view === "owner" && input.storeOrders != null && input.storeOrders > 0) {
    alerts.push({
      id: "orders",
      tone: "amber",
      title: `${input.storeOrders.toLocaleString("ar-SA")} طلبات متجر جديدة`,
      detail: "طلبات المتجر ما زالت قيد الانتظار.",
      href: "/admin/orders",
    });
  }
  if (input.view === "owner" && input.whatsappFailures != null && input.whatsappFailures > 0) {
    alerts.push({
      id: "whatsapp",
      tone: "rose",
      title: `${input.whatsappFailures.toLocaleString("ar-SA")} رسائل واتساب فشلت`,
      detail: `خلال آخر ${WHATSAPP_FAILURE_DAYS} أيام.`,
      href: "/admin/messages",
    });
  }
  if (input.view === "owner" && input.contactsError) {
    alerts.push({
      id: "contacts",
      tone: "rose",
      title: "خطأ في مزامنة جهات اتصال جوجل",
      detail: input.contactsError.slice(0, 180),
      href: "/admin/settings",
    });
  }
  return alerts;
}

export interface KpiValue {
  current: number;
  previous: number;
  change: number | null;
}

export interface MerchantDashboard {
  success: true;
  period: DashboardPeriod;
  view: DashboardView;
  todayYmd: string;
  kpis: {
    sales: KpiValue | null;
    invoices: KpiValue | null;
    bookings: { count: number; pending: number } | null;
    customers: KpiValue | null;
  };
  agenda: AgendaEntry[] | null;
  alerts: DashboardAlert[];
  chart: ChartPoint[];
  topItems: RankedItem[];
  payments: PaymentSlice[];
  checklist: ChecklistView | null;
  sections: {
    sales: SectionState;
    invoices: SectionState;
    bookings: SectionState;
    customers: SectionState;
    agenda: SectionState;
    chart: SectionState;
    items: SectionState;
    payments: SectionState;
    stock: SectionState;
  };
}

export interface DashboardFacts {
  period: DashboardPeriod;
  view: DashboardView;
  now: Date;
  todayYmd: string;
  chartDays: readonly string[];
  sales: { current: number; previous: number; state: SectionState };
  invoices: { current: number; previous: number; state: SectionState };
  bookings: { count: number; pending: number; state: SectionState } | null;
  customers: { current: number; previous: number; state: SectionState } | null;
  agenda: AgendaEntry[] | null;
  agendaState: SectionState;
  chartTotals: readonly { ymd: string; total: number }[];
  chartState: SectionState;
  itemRows: readonly { items?: unknown }[];
  itemsState: SectionState;
  payments: Partial<Record<string, number>>;
  paymentsState: SectionState;
  lowStock: readonly LowStockRow[];
  lowStockTotal: number;
  lowStockState: SectionState;
  unpaidCount: number;
  unpaidOldestAt: string | null;
  pendingBookings: number;
  cancelRequests: number;
  storeOrders: number | null;
  whatsappFailures: number | null;
  contactsError: string | null;
  subscription: SubscriptionNotice | null;
  approvedActivitiesCount?: number | null;
  checklist: OnboardingSignals | null;
}

function kpi(current: number, previous: number, state: SectionState): KpiValue | null {
  if (state === "error") return null;
  return {
    current: roundMoney(current),
    previous: roundMoney(previous),
    change: percentChange(current, previous),
  };
}

export function composeDashboard(facts: DashboardFacts): MerchantDashboard {
  const owner = facts.view === "owner";
  const salesTotal = facts.sales.state === "error" ? 0 : facts.sales.current;
  const checklist = owner && facts.checklist ? checklistFromSignals(facts.checklist) : null;
  return {
    success: true,
    period: facts.period,
    view: facts.view,
    todayYmd: facts.todayYmd,
    kpis: {
      sales: kpi(facts.sales.current, facts.sales.previous, facts.sales.state),
      invoices: kpi(facts.invoices.current, facts.invoices.previous, facts.invoices.state),
      bookings: owner && facts.bookings && facts.bookings.state !== "error"
        ? { count: facts.bookings.count, pending: facts.bookings.pending }
        : null,
      customers: owner && facts.customers
        ? kpi(facts.customers.current, facts.customers.previous, facts.customers.state)
        : null,
    },
    agenda: owner && facts.agendaState !== "error" ? sortAgenda(facts.agenda || []) : null,
    alerts: buildAlerts({
      view: facts.view,
      approvedActivitiesCount: owner ? facts.approvedActivitiesCount : null,
      lowStock: facts.lowStockState === "ok" ? facts.lowStock : [],
      lowStockTotal: facts.lowStockTotal,
      lowStockState: facts.lowStockState,
      unpaid: unpaidAlert(facts.unpaidCount, facts.unpaidOldestAt, facts.now),
      pendingBookings: owner ? facts.pendingBookings : 0,
      cancelRequests: owner ? facts.cancelRequests : 0,
      storeOrders: owner ? facts.storeOrders : null,
      whatsappFailures: owner ? facts.whatsappFailures : null,
      contactsError: owner ? facts.contactsError : null,
      subscription: owner ? facts.subscription : null,
    }),
    chart: facts.chartState === "error"
      ? []
      : facts.chartDays.map((ymd) => {
          const found = facts.chartTotals.find((point) => point.ymd === ymd);
          return { ymd, label: arabicWeekday(ymd), total: roundMoney(found?.total || 0) };
        }),
    topItems: facts.itemsState === "error" ? [] : rankInvoiceItems(facts.itemRows),
    payments: facts.paymentsState === "error" ? [] : paymentSplit(facts.payments, salesTotal),
    checklist: checklist && checklist.visible ? checklist : null,
    sections: {
      sales: facts.sales.state,
      invoices: facts.invoices.state,
      bookings: owner ? facts.bookings?.state || "ok" : "ok",
      customers: owner ? facts.customers?.state || "ok" : "ok",
      agenda: owner ? facts.agendaState : "ok",
      chart: facts.chartState,
      items: facts.itemsState,
      payments: facts.paymentsState,
      stock: facts.lowStockState,
    },
  };
}

export function subscriptionNoticeForDashboard(
  status: string | null | undefined,
  end: string | null | undefined,
  now = new Date()
): SubscriptionNotice | null {
  const notice = evaluateSubscriptionState(status, end, now);
  if (notice.phase === "active") return null;
  return notice;
}
