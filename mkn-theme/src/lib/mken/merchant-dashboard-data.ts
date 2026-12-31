import type { SupabaseClient } from "@supabase/supabase-js";
import { countApprovedActivities } from "@/lib/mken/activity-status";
import { resolveCatalog } from "@/lib/mken/catalog";
import { fetchContactsSyncStatus } from "@/lib/mken/google-contacts";
import {
  addYmd,
  appointmentStatusLabel,
  composeDashboard,
  countLowStock,
  dashboardWindows,
  logoCountsAsIdentity,
  parseAggregateSum,
  pickLowStock,
  riyadhMidnightIso,
  roundMoney,
  subscriptionNoticeForDashboard,
  vatNumberCounts,
  type AgendaEntry,
  type DashboardFacts,
  type DashboardPeriod,
  type DashboardView,
  type MerchantDashboard,
  type OnboardingSignals,
  type SectionState,
} from "@/lib/mken/merchant-dashboard";
import { saasFeaturesFromConfig } from "@/lib/mken/saas";
import { getServiceRoleDb, getTenantDb, TENANT_TABLE, writeTenantConfig, type MkenConfig } from "@/lib/mken/tenant";

interface DbError {
  code?: string;
  message?: string;
}

function dbClient(): SupabaseClient | null {
  return getServiceRoleDb() || getTenantDb();
}

function isMissing(error: DbError | null | undefined): boolean {
  if (!error) return false;
  const message = error.message || "";
  return (
    error.code === "PGRST205" ||
    error.code === "PGRST204" ||
    error.code === "42P01" ||
    error.code === "42703" ||
    /Could not find the/i.test(message) ||
    /does not exist/i.test(message) ||
    /schema cache/i.test(message)
  );
}

function stateOf(error: DbError | null): SectionState {
  if (!error) return "ok";
  return isMissing(error) ? "missing" : "error";
}

async function sumInvoices(
  db: SupabaseClient,
  slug: string,
  start: string,
  end: string,
  method?: string
): Promise<{ total: number; state: SectionState }> {
  let query = db
    .from("mken_invoices")
    .select("total_amount.sum()")
    .eq("tenant_slug", slug)
    .eq("type", "invoice")
    .gte("created_at", start)
    .lt("created_at", end);
  if (method) query = query.eq("payment_method", method);
  const { data, error } = await query;
  if (!error) return { total: roundMoney(parseAggregateSum(data)), state: "ok" };
  if (isMissing(error)) return { total: 0, state: "missing" };

  let rowsQuery = db
    .from("mken_invoices")
    .select("total_amount")
    .eq("tenant_slug", slug)
    .eq("type", "invoice")
    .gte("created_at", start)
    .lt("created_at", end);
  if (method) rowsQuery = rowsQuery.eq("payment_method", method);
  const rows = await rowsQuery.limit(5000);
  if (rows.error) return { total: 0, state: stateOf(rows.error) };
  const total = ((rows.data || []) as { total_amount?: number | string | null }[]).reduce(
    (sum, row) => sum + (Number(row.total_amount) || 0),
    0
  );
  return { total: roundMoney(total), state: "ok" };
}

async function countFiltered(
  run: PromiseLike<{ count: number | null; error: DbError | null }>
): Promise<{ count: number; state: SectionState }> {
  const { count, error } = await run;
  if (error) return { count: 0, state: stateOf(error) };
  return { count: count || 0, state: "ok" };
}

interface TenantDashRow {
  subscription_status?: string | null;
  subscription_end?: string | null;
  config_data?: MkenConfig | null;
  tax_number?: string | null;
  google_refresh_token?: string | null;
  google_access_token?: string | null;
  google_business_location_id?: string | null;
}

async function loadTenant(db: SupabaseClient, slug: string): Promise<TenantDashRow | null> {
  const full =
    "subscription_status, subscription_end, config_data, tax_number, google_refresh_token, google_access_token, google_business_location_id";
  const first = await db.from(TENANT_TABLE).select(full).eq("tenant_slug", slug).maybeSingle();
  if (!first.error) return (first.data as TenantDashRow | null) || null;
  if (!isMissing(first.error)) {
    const slim = await db
      .from(TENANT_TABLE)
      .select("subscription_status, subscription_end, config_data")
      .eq("tenant_slug", slug)
      .maybeSingle();
    if (slim.error || !slim.data) return null;
    return slim.data as TenantDashRow;
  }
  const slim = await db
    .from(TENANT_TABLE)
    .select("subscription_status, subscription_end, config_data")
    .eq("tenant_slug", slug)
    .maybeSingle();
  if (slim.error || !slim.data) return null;
  return slim.data as TenantDashRow;
}

function serviceTitle(config: MkenConfig, serviceId: string): string {
  if (!serviceId) return "بدون خدمة";
  const catalog = resolveCatalog(config);
  const hit = catalog.services.find((service) => service.id === serviceId);
  return (hit?.overrides.title || hit?.title || "").trim() || serviceId;
}

function homeBag(config: MkenConfig): Record<string, unknown> {
  const raw = config.merchantHome;
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, unknown>;
  return {};
}

function signalsFrom(input: {
  config: MkenConfig;
  taxNumber: string | null;
  googleConnected: boolean;
  staffCount: number;
  invoiceCount: number;
  bookingCount: number;
}): OnboardingSignals {
  const home = homeBag(input.config);
  const zatca = (input.config.zatcaConfig || {}) as {
    vatNumber?: string;
    vat?: string;
    vat_number?: string;
  };
  const custom = Array.isArray(input.config.customServices) ? input.config.customServices.length : 0;
  let enabled = 0;
  try {
    enabled = resolveCatalog(input.config).services.filter((service) => service.enabled).length;
  } catch {
    enabled = 0;
  }
  return {
    servicesAdded: enabled > 0 || custom > 0,
    staffAdded: input.staffCount > 0,
    logoAdded: logoCountsAsIdentity(input.config.brand?.logo),
    vatAdded: [input.taxNumber, zatca.vatNumber, zatca.vat, zatca.vat_number].some((value) =>
      vatNumberCounts(value)
    ),
    invoiceAdded: input.invoiceCount > 0,
    bookingAdded: input.bookingCount > 0,
    googleConnected: input.googleConnected,
    bookingLinkShared: typeof home.bookingLinkSharedAt === "string" && home.bookingLinkSharedAt.length > 0,
    dismissed: home.checklistDismissed === true,
  };
}

interface AgendaRow {
  id: string;
  time?: string | null;
  service_id?: string | null;
  staff_id?: string | null;
  status?: string | null;
  customer_name?: string | null;
  cancel_requested_at?: string | null;
}

async function loadAgenda(
  db: SupabaseClient,
  slug: string,
  todayYmd: string
): Promise<{ rows: AgendaRow[]; state: SectionState }> {
  const columns = "id, time, service_id, staff_id, status, customer_name, cancel_requested_at";
  const first = await db
    .from("mken_appointments")
    .select(columns)
    .eq("tenant_slug", slug)
    .eq("date", todayYmd)
    .order("time", { ascending: true })
    .limit(40);
  if (!first.error) return { rows: (first.data || []) as AgendaRow[], state: "ok" };
  if (!isMissing(first.error)) return { rows: [], state: "error" };
  const slim = await db
    .from("mken_appointments")
    .select("id, time, service_id, staff_id, status, customer_name")
    .eq("tenant_slug", slug)
    .eq("date", todayYmd)
    .order("time", { ascending: true })
    .limit(40);
  if (slim.error) return { rows: [], state: stateOf(slim.error) };
  return { rows: (slim.data || []) as AgendaRow[], state: "ok" };
}

async function staffNames(
  db: SupabaseClient,
  slug: string,
  ids: string[]
): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  const names = new Map<string, string>();
  if (!unique.length) return names;
  const { data, error } = await db
    .from("mken_staff")
    .select("id, name")
    .eq("tenant_slug", slug)
    .in("id", unique);
  if (error || !data) return names;
  for (const row of data as { id?: string; name?: string | null }[]) {
    if (row.id) names.set(row.id, (row.name || "").trim() || "موظف");
  }
  return names;
}

async function loadItemRows(
  db: SupabaseClient,
  slug: string,
  start: string,
  end: string
): Promise<{ rows: { items?: unknown }[]; state: SectionState }> {
  const pageSize = 1000;
  const rows: { items?: unknown }[] = [];
  for (let from = 0; from < 4000; from += pageSize) {
    const { data, error } = await db
      .from("mken_invoices")
      .select("items")
      .eq("tenant_slug", slug)
      .eq("type", "invoice")
      .gte("created_at", start)
      .lt("created_at", end)
      .order("created_at", { ascending: false })
      .range(from, from + pageSize - 1);
    if (error) {
      if (!rows.length) return { rows: [], state: stateOf(error) };
      break;
    }
    const batch = (data || []) as { items?: unknown }[];
    rows.push(...batch);
    if (batch.length < pageSize) break;
  }
  return { rows, state: "ok" };
}

export async function loadMerchantDashboard(input: {
  slug: string;
  period: DashboardPeriod;
  view: DashboardView;
  now?: Date;
}): Promise<MerchantDashboard | { success: false; message: string; status: number }> {
  const db = dbClient();
  if (!db) {
    return { success: false, message: "قاعدة البيانات غير مهيأة على الخادم", status: 503 };
  }

  const now = input.now || new Date();
  const windows = dashboardWindows(input.period, now);
  const owner = input.view === "owner";
  const slug = input.slug;

  const invoiceCount = (start: string, end: string) =>
    countFiltered(
      db
        .from("mken_invoices")
        .select("id", { count: "exact", head: true })
        .eq("tenant_slug", slug)
        .eq("type", "invoice")
        .gte("created_at", start)
        .lt("created_at", end)
    );

  const [
    salesCurrent,
    salesPrevious,
    invoicesCurrent,
    invoicesPrevious,
    chartDays,
    payCash,
    payCard,
    payTransfer,
    paySplit,
    itemRows,
    lowStockRaw,
    unpaidCount,
    unpaidOldest,
    tenant,
    bookings,
    bookingsPending,
    customersCurrent,
    customersPrevious,
    agendaRaw,
    pendingAll,
    cancelRequests,
    staffCount,
    invoiceEver,
    bookingEver,
    orders,
    whatsappFailures,
    contacts,
  ] = await Promise.all([
    sumInvoices(db, slug, windows.current.start, windows.current.end),
    sumInvoices(db, slug, windows.previous.start, windows.previous.end),
    invoiceCount(windows.current.start, windows.current.end),
    invoiceCount(windows.previous.start, windows.previous.end),
    Promise.all(
      windows.chartDays.map(async (ymd) => {
        const summed = await sumInvoices(db, slug, riyadhMidnightIso(ymd), riyadhMidnightIso(addYmd(ymd, 1)));
        return { ymd, total: summed.total, state: summed.state };
      })
    ),
    sumInvoices(db, slug, windows.current.start, windows.current.end, "cash"),
    sumInvoices(db, slug, windows.current.start, windows.current.end, "card"),
    sumInvoices(db, slug, windows.current.start, windows.current.end, "transfer"),
    sumInvoices(db, slug, windows.current.start, windows.current.end, "split"),
    loadItemRows(db, slug, windows.current.start, windows.current.end),
    db
      .from("mken_inventory_items")
      .select("id, name, quantity, min_stock_alert")
      .eq("tenant_slug", slug)
      .order("quantity", { ascending: true })
      .limit(500),
    countFiltered(
      db
        .from("mken_invoices")
        .select("id", { count: "exact", head: true })
        .eq("tenant_slug", slug)
        .eq("type", "invoice")
        .in("payment_status", ["unpaid", "partial"])
        .lte("created_at", windows.unpaidBefore)
    ),
    db
      .from("mken_invoices")
      .select("created_at")
      .eq("tenant_slug", slug)
      .eq("type", "invoice")
      .in("payment_status", ["unpaid", "partial"])
      .lte("created_at", windows.unpaidBefore)
      .order("created_at", { ascending: true })
      .limit(1),
    loadTenant(db, slug),
    owner
      ? countFiltered(
          db
            .from("mken_appointments")
            .select("id", { count: "exact", head: true })
            .eq("tenant_slug", slug)
            .gte("date", windows.current.startYmd)
            .lt("date", windows.current.endYmd)
        )
      : Promise.resolve(null),
    owner
      ? countFiltered(
          db
            .from("mken_appointments")
            .select("id", { count: "exact", head: true })
            .eq("tenant_slug", slug)
            .gte("date", windows.current.startYmd)
            .lt("date", windows.current.endYmd)
            .eq("status", "pending")
        )
      : Promise.resolve(null),
    owner
      ? countFiltered(
          db
            .from("mken_customers")
            .select("id", { count: "exact", head: true })
            .eq("tenant_slug", slug)
            .gte("created_at", windows.current.start)
            .lt("created_at", windows.current.end)
        )
      : Promise.resolve(null),
    owner
      ? countFiltered(
          db
            .from("mken_customers")
            .select("id", { count: "exact", head: true })
            .eq("tenant_slug", slug)
            .gte("created_at", windows.previous.start)
            .lt("created_at", windows.previous.end)
        )
      : Promise.resolve(null),
    owner ? loadAgenda(db, slug, windows.todayYmd) : Promise.resolve(null),
    owner
      ? countFiltered(
          db
            .from("mken_appointments")
            .select("id", { count: "exact", head: true })
            .eq("tenant_slug", slug)
            .eq("status", "pending")
        )
      : Promise.resolve({ count: 0, state: "ok" as SectionState }),
    owner
      ? countFiltered(
          db
            .from("mken_appointments")
            .select("id", { count: "exact", head: true })
            .eq("tenant_slug", slug)
            .not("cancel_requested_at", "is", null)
            .neq("status", "cancelled")
            .neq("status", "pending")
        )
      : Promise.resolve({ count: 0, state: "ok" as SectionState }),
    owner
      ? countFiltered(
          db.from("mken_staff").select("id", { count: "exact", head: true }).eq("tenant_slug", slug)
        )
      : Promise.resolve({ count: 0, state: "ok" as SectionState }),
    owner
      ? countFiltered(
          db
            .from("mken_invoices")
            .select("id", { count: "exact", head: true })
            .eq("tenant_slug", slug)
            .eq("type", "invoice")
        )
      : Promise.resolve({ count: 0, state: "ok" as SectionState }),
    owner
      ? countFiltered(
          db.from("mken_appointments").select("id", { count: "exact", head: true }).eq("tenant_slug", slug)
        )
      : Promise.resolve({ count: 0, state: "ok" as SectionState }),
    owner
      ? countFiltered(
          db
            .from("mken_orders")
            .select("id", { count: "exact", head: true })
            .eq("tenant_slug", slug)
            .eq("status", "pending")
        )
      : Promise.resolve(null),
    owner
      ? countFiltered(
          db
            .from("mken_whatsapp_logs")
            .select("id", { count: "exact", head: true })
            .eq("tenant_slug", slug)
            .eq("status", "failed")
            .gte("created_at", windows.whatsappSince)
        )
      : Promise.resolve(null),
    owner
      ? fetchContactsSyncStatus(slug).catch(() => null)
      : Promise.resolve(null),
  ]);

  const config = tenant?.config_data || {};
  const approvedActivitiesCount = tenant
    ? countApprovedActivities(
        Array.isArray(config.enabledActivities)
          ? (config.enabledActivities as string[])
          : []
      )
    : null;
  const features = saasFeaturesFromConfig(config, {
    slug,
    subscriptionStatus: tenant?.subscription_status,
    subscriptionEnd: tenant?.subscription_end,
  });
  const names = agendaRaw
    ? await staffNames(
        db,
        slug,
        agendaRaw.rows.map((row) => row.staff_id || "")
      )
    : new Map<string, string>();

  const agenda: AgendaEntry[] | null = agendaRaw
    ? agendaRaw.rows.map((row) => {
        const status = row.status || "pending";
        return {
          id: row.id,
          time: row.time || "",
          customerName: (row.customer_name || "").trim() || "عميل",
          service: serviceTitle(config, row.service_id || ""),
          staff: row.staff_id ? names.get(row.staff_id) || "موظف" : "بدون موظف",
          status,
          statusLabel: appointmentStatusLabel(status),
          cancelRequested: Boolean(row.cancel_requested_at),
          href: "/admin/appointments",
        };
      })
    : null;

  const chartState: SectionState = chartDays.some((day) => day.state === "error")
    ? "error"
    : chartDays.every((day) => day.state === "missing")
      ? "missing"
      : "ok";
  const paymentStates = [payCash.state, payCard.state, payTransfer.state, paySplit.state];
  const paymentsState: SectionState = paymentStates.includes("error")
    ? "error"
    : paymentStates.every((state) => state === "missing")
      ? "missing"
      : "ok";

  const lowStockError = lowStockRaw.error as DbError | null;
  const lowStockState = stateOf(lowStockError);
  const lowStockRows = (lowStockRaw.data || []) as {
    id?: string;
    name?: string | null;
    quantity?: unknown;
    min_stock_alert?: unknown;
  }[];
  const lowStock = lowStockState === "ok" ? pickLowStock(lowStockRows) : [];
  const lowStockTotal = lowStockState === "ok" ? countLowStock(lowStockRows) : 0;

  const oldestRow = unpaidOldest.error
    ? null
    : ((unpaidOldest.data || []) as { created_at?: string | null }[])[0];

  const googleConnected = Boolean(
    tenant?.google_refresh_token || tenant?.google_access_token || tenant?.google_business_location_id || contacts?.connected
  );
  const contactsError = contacts
    ? contacts.lastError ||
      contacts.recentErrors.find((entry) => entry.message)?.message ||
      (contacts.stale ? "توقفت مزامنة جهات اتصال جوجل قبل أن تكتمل" : null) ||
      (contacts.status === "error" ? "فشلت مزامنة جهات اتصال جوجل" : null)
    : null;

  const storeOrders =
    owner && features.hasCommerce && orders && orders.state === "ok" ? orders.count : null;
  const whatsapp =
    owner && whatsappFailures && whatsappFailures.state === "ok" ? whatsappFailures.count : null;

  const facts: DashboardFacts = {
    period: input.period,
    view: input.view,
    now,
    todayYmd: windows.todayYmd,
    chartDays: windows.chartDays,
    sales: { current: salesCurrent.total, previous: salesPrevious.total, state: salesCurrent.state },
    invoices: {
      current: invoicesCurrent.count,
      previous: invoicesPrevious.count,
      state: invoicesCurrent.state,
    },
    bookings: bookings
      ? { count: bookings.count, pending: bookingsPending?.count || 0, state: bookings.state }
      : null,
    customers: customersCurrent
      ? {
          current: customersCurrent.count,
          previous: customersPrevious?.count || 0,
          state: customersCurrent.state,
        }
      : null,
    agenda,
    agendaState: agendaRaw?.state || "ok",
    chartTotals: chartDays.map((day) => ({ ymd: day.ymd, total: day.total })),
    chartState,
    itemRows: itemRows.rows,
    itemsState: itemRows.state,
    payments: {
      cash: payCash.total,
      card: payCard.total,
      transfer: payTransfer.total,
      split: paySplit.total,
    },
    paymentsState,
    lowStock,
    lowStockTotal,
    lowStockState,
    unpaidCount: unpaidCount.state === "ok" ? unpaidCount.count : 0,
    unpaidOldestAt: oldestRow?.created_at || null,
    pendingBookings: pendingAll.state === "ok" ? pendingAll.count : 0,
    cancelRequests: cancelRequests.state === "ok" ? cancelRequests.count : 0,
    storeOrders,
    whatsappFailures: whatsapp,
    contactsError: owner ? contactsError : null,
    subscription: owner
      ? subscriptionNoticeForDashboard(tenant?.subscription_status, tenant?.subscription_end, now)
      : null,
    approvedActivitiesCount: owner ? approvedActivitiesCount : null,
    checklist: owner
      ? signalsFrom({
          config,
          taxNumber: tenant?.tax_number || null,
          googleConnected,
          staffCount: staffCount.state === "ok" ? staffCount.count : 0,
          invoiceCount: invoiceEver.state === "ok" ? invoiceEver.count : 0,
          bookingCount: bookingEver.state === "ok" ? bookingEver.count : 0,
        })
      : null,
  };

  return composeDashboard(facts);
}

export async function updateMerchantHomeFlag(
  slug: string,
  action: "dismiss-checklist" | "share-booking-link"
): Promise<{ ok: true } | { ok: false; message: string }> {
  const db = dbClient();
  if (!db) return { ok: false, message: "قاعدة البيانات غير مهيأة على الخادم" };
  const tenant = await loadTenant(db, slug);
  if (!tenant?.config_data) return { ok: false, message: "تعذّر قراءة إعدادات المنشأة" };
  const config = tenant.config_data;
  const home = homeBag(config);
  const now = new Date().toISOString();
  const nextHome =
    action === "dismiss-checklist"
      ? { ...home, checklistDismissed: true, checklistDismissedAt: now }
      : { ...home, bookingLinkSharedAt: home.bookingLinkSharedAt || now };
  const written = await writeTenantConfig(slug, { ...config, merchantHome: nextHome });
  if (written.error) return { ok: false, message: written.error };
  return { ok: true };
}
