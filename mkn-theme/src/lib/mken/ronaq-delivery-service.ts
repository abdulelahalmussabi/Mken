import type { SupabaseClient } from "@supabase/supabase-js";
import {
  canonicalTenantSlug,
  fetchTenantRow,
  getServiceRoleDb,
  toClientRecord,
} from "@/lib/mken/tenant";
import { tenantWebsiteUrl } from "@/lib/mken/custom-domain";
import { sendOutboundWhatsapp } from "@/lib/mken/whatsapp";
import {
  buildRonaqIdempotencyKey,
  cancelRonaqDeliveryTask,
  createRonaqDeliveryTask,
  verifyRonaqWebhookSignature,
  type RonaqCreateTaskPayload,
} from "@/lib/mken/ronaq-delivery-client";
import {
  readStoredRonaqDelivery,
  resolveRonaqCredentialsForTenant,
  tenantRonaqWebhookUrl,
  type StoredRonaqDeliveryConfig,
} from "@/lib/mken/ronaq-delivery-settings";
import {
  createDeliveryTrackingToken,
  hashDeliveryTrackingToken,
  verifyDeliveryTrackingToken,
} from "@/lib/mken/ronaq-tracking-token";
import {
  calculateDeliveryLedger,
  canTransitionDeliveryStatus,
  COD_RECONCILIATION_STATUSES,
  CLAIM_STATUSES,
  DELIVERY_PROVIDER,
  DELIVERY_STATUS_LABELS_AR,
  isDeliveryStatus,
  isPodType,
  roundSar,
  TERMINAL_DELIVERY_STATUSES,
  type ClaimStatus,
  type CodReconciliationStatus,
  type DeliveryLedgerRecord,
  type DeliveryMetricsSummary,
  type DeliveryStatus,
  type DeliveryStatusEventRecord,
  type DeliveryTaskRecord,
  type PodType,
  type StuckTaskAlert,
} from "@/lib/mken/ronaq-delivery-types";

const MAX_DISPATCH_RETRIES = 5;
const RETRY_BACKOFF_MINUTES = [2, 5, 15, 30, 60];

const CUSTOMER_NOTIFY_STATUSES: ReadonlySet<DeliveryStatus> = new Set([
  "rider_assigned",
  "picked_up",
  "en_route_dropoff",
  "delivered",
  "failed_delivery",
]);

export function isMissingDeliveryTableError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  const code = String(error.code || "");
  const msg = String(error.message || "");
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    /relation .* does not exist/i.test(msg) ||
    /could not find the table .* in the schema cache/i.test(msg)
  );
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function numOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function maskRiderName(raw: string | null | undefined): string | null {
  const clean = str(raw);
  if (!clean) return null;
  // Expose only first name/token to customers (never full PII/ID numbers).
  const first = clean.split(/\s+/)[0] || clean;
  return first.slice(0, 24);
}

export function mapTaskRow(row: Record<string, unknown>): DeliveryTaskRecord {
  return {
    id: String(row.id || ""),
    tenantSlug: String(row.tenant_slug || ""),
    orderId: String(row.order_id || ""),
    provider: DELIVERY_PROVIDER,
    idempotencyKey: String(row.idempotency_key || ""),
    externalTaskId: row.external_task_id ? String(row.external_task_id) : null,
    externalTrackingCode: row.external_tracking_code ? String(row.external_tracking_code) : null,
    dispatchState: (row.dispatch_state as DeliveryTaskRecord["dispatchState"]) || "queued",
    status: isDeliveryStatus(row.status) ? row.status : "created",
    etaAt: row.eta_at ? String(row.eta_at) : null,
    estimatedMinutes: numOrNull(row.estimated_minutes),
    riderId: row.rider_id ? String(row.rider_id) : null,
    riderDisplayName: row.rider_display_name ? String(row.rider_display_name) : null,
    assignedAt: row.assigned_at ? String(row.assigned_at) : null,
    pickedUpAt: row.picked_up_at ? String(row.picked_up_at) : null,
    deliveredAt: row.delivered_at ? String(row.delivered_at) : null,
    cancelledAt: row.cancelled_at ? String(row.cancelled_at) : null,
    failureReason: row.failure_reason ? String(row.failure_reason) : null,
    lastWebhookAt: row.last_webhook_at ? String(row.last_webhook_at) : null,
    podType: isPodType(row.pod_type) ? row.pod_type : null,
    podReference: row.pod_reference ? String(row.pod_reference) : null,
    podCapturedAt: row.pod_captured_at ? String(row.pod_captured_at) : null,
    parcelDescription: str(row.parcel_description),
    parcelWeightKg: numOrNull(row.parcel_weight_kg),
    codAmountSar: roundSar(Number(row.cod_amount_sar) || 0),
    declaredValueSar: roundSar(Number(row.declared_value_sar) || 0),
    insuranceOptedIn: row.insurance_opted_in === true,
    insuranceFeeSar: roundSar(Number(row.insurance_fee_sar) || 0),
    liabilityCapSar: roundSar(Number(row.liability_cap_sar) || 0),
    claimStatus: (CLAIM_STATUSES as readonly string[]).includes(String(row.claim_status || ""))
      ? (row.claim_status as ClaimStatus)
      : "none",
    claimNotes: row.claim_notes ? String(row.claim_notes) : null,
    claimUpdatedAt: row.claim_updated_at ? String(row.claim_updated_at) : null,
    retryCount: Number(row.retry_count) || 0,
    nextRetryAt: row.next_retry_at ? String(row.next_retry_at) : null,
    lastError: row.last_error ? String(row.last_error) : null,
    merchantAlertRequired: row.merchant_alert_required === true,
    merchantAlertAckAt: row.merchant_alert_ack_at ? String(row.merchant_alert_ack_at) : null,
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || new Date().toISOString()),
  };
}

export function mapEventRow(row: Record<string, unknown>): DeliveryStatusEventRecord {
  return {
    id: String(row.id || ""),
    tenantSlug: String(row.tenant_slug || ""),
    taskId: String(row.task_id || ""),
    orderId: String(row.order_id || ""),
    eventId: row.event_id ? String(row.event_id) : null,
    status: isDeliveryStatus(row.status) ? row.status : "created",
    previousStatus: isDeliveryStatus(row.previous_status) ? row.previous_status : null,
    applied: row.applied !== false,
    occurredAt: String(row.occurred_at || row.created_at || new Date().toISOString()),
    riderId: row.rider_id ? String(row.rider_id) : null,
    etaAt: row.eta_at ? String(row.eta_at) : null,
    podType: isPodType(row.pod_type) ? row.pod_type : null,
    podReference: row.pod_reference ? String(row.pod_reference) : null,
    source: (row.source as DeliveryStatusEventRecord["source"]) || "ronaq_webhook",
    note: row.note ? String(row.note) : null,
    createdAt: String(row.created_at || new Date().toISOString()),
  };
}

export function mapLedgerRow(row: Record<string, unknown>): DeliveryLedgerRecord {
  return {
    id: String(row.id || ""),
    tenantSlug: String(row.tenant_slug || ""),
    orderId: String(row.order_id || ""),
    taskId: String(row.task_id || ""),
    currency: String(row.currency || "SAR"),
    feePayer: row.fee_payer === "merchant" ? "merchant" : "customer",
    deliveryFeeSar: roundSar(Number(row.delivery_fee_sar) || 0),
    makkanCommissionRateBps: Number(row.makkan_commission_rate_bps) || 0,
    makkanCommissionSar: roundSar(Number(row.makkan_commission_sar) || 0),
    ronaqShareSar: roundSar(Number(row.ronaq_share_sar) || 0),
    insuranceFeeSar: roundSar(Number(row.insurance_fee_sar) || 0),
    codAmountSar: roundSar(Number(row.cod_amount_sar) || 0),
    codReconciliationStatus: (COD_RECONCILIATION_STATUSES as readonly string[]).includes(
      String(row.cod_reconciliation_status || "")
    )
      ? (row.cod_reconciliation_status as CodReconciliationStatus)
      : "not_applicable",
    invoiceStatus: (row.invoice_status as DeliveryLedgerRecord["invoiceStatus"]) || "unbilled",
    notes: row.notes ? String(row.notes) : null,
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || new Date().toISOString()),
  };
}

export interface EnsureDeliveryTaskInput {
  tenantSlug: string;
  orderId: string;
  customerName: string;
  customerPhone: string;
  dropoffCity?: string;
  dropoffDistrict?: string;
  dropoffAddress: string;
  dropoffLat?: number | null;
  dropoffLng?: number | null;
  dropoffNotes?: string;
  parcelDescription?: string;
  parcelWeightKg?: number | null;
  codAmountSar?: number;
  declaredValueSar?: number;
  insuranceOptedIn?: boolean;
  webhookOrigin?: string;
}

export interface DeliveryServiceDeps {
  db?: SupabaseClient | null;
  fetchImpl?: typeof fetch;
  loadTenantRow?: typeof fetchTenantRow;
  sendWhatsapp?: typeof sendOutboundWhatsapp;
  resolveMerchantOrigin?: (slug: string) => Promise<string>;
}

function nextRetryTimestamp(retryCount: number, nowMs = Date.now()): string | null {
  if (retryCount >= MAX_DISPATCH_RETRIES) return null;
  const mins = RETRY_BACKOFF_MINUTES[Math.min(retryCount, RETRY_BACKOFF_MINUTES.length - 1)];
  return new Date(nowMs + mins * 60 * 1000).toISOString();
}

async function buildMerchantTrackingUrl(
  slug: string,
  token: string,
  deps?: DeliveryServiceDeps
): Promise<string> {
  const origin = deps?.resolveMerchantOrigin
    ? await deps.resolveMerchantOrigin(slug)
    : await tenantWebsiteUrl(slug);
  const cleanOrigin = origin.replace(/\/+$/, "");
  return `${cleanOrigin}/track/${encodeURIComponent(token)}`;
}

async function dispatchTaskToRonaq(
  db: SupabaseClient,
  task: DeliveryTaskRecord,
  stored: StoredRonaqDeliveryConfig,
  payload: RonaqCreateTaskPayload,
  deps?: DeliveryServiceDeps
): Promise<{ task: DeliveryTaskRecord; dispatched: boolean; trackingToken?: string; error?: string }> {
  const slug = task.tenantSlug;
  const resolved = await resolveRonaqCredentialsForTenant(slug, {
    loadTenantRow: deps?.loadTenantRow
      ? async (s) => {
          const r = await deps.loadTenantRow!(s);
          return r ? { config_data: r.config_data } : null;
        }
      : undefined,
  });

  const nowIso = new Date().toISOString();
  if (resolved.error || !resolved.credentials) {
    const nextCount = task.retryCount + 1;
    const nextRetry = nextRetryTimestamp(nextCount);
    const dispatchState = nextRetry ? "retry_scheduled" : "failed_permanent";
    const errMsg = resolved.error || "بيانات اعتماد رونق غير مهيّأة";

    const { data: updated } = await db
      .from("mken_delivery_tasks")
      .update({
        dispatch_state: dispatchState,
        retry_count: nextCount,
        next_retry_at: nextRetry,
        last_error: errMsg,
        merchant_alert_required: true,
        updated_at: nowIso,
      })
      .eq("id", task.id)
      .eq("tenant_slug", slug)
      .select("*")
      .maybeSingle();

    return {
      task: updated ? mapTaskRow(updated as Record<string, unknown>) : { ...task, dispatchState, lastError: errMsg, merchantAlertRequired: true },
      dispatched: false,
      error: errMsg,
    };
  }

  const response = await createRonaqDeliveryTask(
    {
      apiBaseUrl: resolved.credentials.apiBaseUrl,
      apiKey: resolved.credentials.apiKey,
      webhookSecret: resolved.credentials.webhookSecret,
      merchantExternalId: resolved.credentials.merchantExternalId,
      fetchImpl: deps?.fetchImpl,
    },
    payload
  );

  if (!response.ok || !response.taskId) {
    const nextCount = task.retryCount + 1;
    const nextRetry = response.retryable ? nextRetryTimestamp(nextCount) : null;
    const dispatchState = nextRetry ? "retry_scheduled" : "failed_permanent";
    const errMsg = response.error || `Ronaq HTTP ${response.statusCode}`;

    const { data: updated } = await db
      .from("mken_delivery_tasks")
      .update({
        dispatch_state: dispatchState,
        retry_count: nextCount,
        next_retry_at: nextRetry,
        last_error: errMsg,
        merchant_alert_required: true,
        updated_at: nowIso,
      })
      .eq("id", task.id)
      .eq("tenant_slug", slug)
      .select("*")
      .maybeSingle();

    return {
      task: updated ? mapTaskRow(updated as Record<string, unknown>) : { ...task, dispatchState, lastError: errMsg, merchantAlertRequired: true },
      dispatched: false,
      error: errMsg,
    };
  }

  const tokenInfo = createDeliveryTrackingToken({
    tenantSlug: slug,
    orderId: task.orderId,
    taskId: task.id,
    issuedAtMs: Date.parse(task.createdAt) || Date.now(),
  });

  const nextStatus = response.status || "created";
  const etaAt =
    response.etaAt ||
    (response.estimatedMinutes || stored.estimatedMinutes
      ? new Date(
          Date.now() + (response.estimatedMinutes || stored.estimatedMinutes || 45) * 60 * 1000
        ).toISOString()
      : null);

  const { data: updated } = await db
    .from("mken_delivery_tasks")
    .update({
      external_task_id: response.taskId,
      external_tracking_code: response.trackingCode || null,
      dispatch_state: "dispatched",
      status: nextStatus,
      eta_at: etaAt,
      estimated_minutes: response.estimatedMinutes ?? stored.estimatedMinutes ?? 45,
      tracking_token_hash: tokenInfo?.tokenHash || null,
      tracking_expires_at: tokenInfo?.expiresAt || null,
      next_retry_at: null,
      last_error: null,
      merchant_alert_required: false,
      updated_at: nowIso,
    })
    .eq("id", task.id)
    .eq("tenant_slug", slug)
    .select("*")
    .maybeSingle();

  await db.from("mken_delivery_status_events").insert({
    tenant_slug: slug,
    task_id: task.id,
    order_id: task.orderId,
    provider: DELIVERY_PROVIDER,
    event_id: `dispatch:${task.idempotencyKey}:${response.taskId}`,
    status: nextStatus,
    previous_status: task.status,
    applied: true,
    occurred_at: nowIso,
    eta_at: etaAt,
    source: task.retryCount > 0 ? "cron_retry" : "makkan_api",
    note: "Dispatched to Ronaq API",
  });

  const finalTask = updated ? mapTaskRow(updated as Record<string, unknown>) : task;

  // Send merchant-isolated WhatsApp with merchant-branded tracking URL
  const dropoffPhone = str(payload.dropoff.phone);
  if (dropoffPhone && tokenInfo?.token) {
    try {
      const trackUrl = await buildMerchantTrackingUrl(slug, tokenInfo.token, deps);
      const sendFn = deps?.sendWhatsapp || sendOutboundWhatsapp;
      await sendFn(
        slug,
        dropoffPhone,
        `تم تجهيز طلبك #${task.orderId} للتوصيل. يمكنك تتبع حالة التوصيل مباشرة من هنا:\n${trackUrl}`,
        "delivery_update",
        { maxBody: 1000 }
      );
    } catch {
      // Never fail task creation if merchant WhatsApp is not configured.
    }
  }

  return { task: finalTask, dispatched: true, trackingToken: tokenInfo?.token };
}

/**
 * Idempotently creates (or reuses) a Ronaq delivery task for a paid/confirmed order,
 * records the auditable billing ledger entry, and dispatches to Ronaq API.
 * Fails safely if merchant has not opted in or if delivery tables are not yet migrated.
 */
export async function ensureDeliveryTaskForOrder(
  input: EnsureDeliveryTaskInput,
  deps?: DeliveryServiceDeps
): Promise<{
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  task?: DeliveryTaskRecord;
  trackingToken?: string;
  error?: string;
}> {
  const slug = canonicalTenantSlug(input.tenantSlug);
  const orderId = str(input.orderId);
  if (!slug || !orderId) return { ok: false, error: "tenantSlug and orderId are required" };

  const loadTenant = deps?.loadTenantRow || fetchTenantRow;
  const tenantRow = await loadTenant(slug);
  if (!tenantRow) return { ok: false, error: "المنشأة غير موجودة" };

  const stored = readStoredRonaqDelivery(tenantRow.config_data);
  if (!stored.enabled) {
    return { ok: true, skipped: true, reason: "delivery_disabled" };
  }

  const db = deps?.db !== undefined ? deps.db : getServiceRoleDb();
  if (!db) return { ok: false, error: "قاعدة البيانات غير مهيأة على الخادم" };

  // 1. Check existing task for idempotency
  const existingRes = await db
    .from("mken_delivery_tasks")
    .select("*")
    .eq("tenant_slug", slug)
    .eq("order_id", orderId)
    .maybeSingle();

  if (existingRes.error) {
    if (isMissingDeliveryTableError(existingRes.error)) {
      return { ok: true, skipped: true, reason: "delivery_tables_not_migrated" };
    }
    return { ok: false, error: existingRes.error.message };
  }

  const clientRecord = toClientRecord(tenantRow);
  const primaryLoc = clientRecord.locationConfig?.primaryLocation;
  const idempotencyKey = buildRonaqIdempotencyKey(slug, orderId);

  const pickupSnapshot = {
    contact_name: primaryLoc?.name || clientRecord.name || slug,
    phone: clientRecord.phone || clientRecord.whatsapp || "",
    city: primaryLoc?.city || tenantRow.config_data?.serviceArea?.city || "المدينة المنورة",
    district: primaryLoc?.district || "",
    address: primaryLoc?.address || clientRecord.location || clientRecord.name,
    lat: primaryLoc?.latitude ?? tenantRow.config_data?.serviceArea?.center?.lat ?? null,
    lng: primaryLoc?.longitude ?? tenantRow.config_data?.serviceArea?.center?.lng ?? null,
  };

  const dropoffSnapshot = {
    contact_name: str(input.customerName) || "عميل",
    phone: str(input.customerPhone),
    city: str(input.dropoffCity) || pickupSnapshot.city,
    district: str(input.dropoffDistrict),
    address: str(input.dropoffAddress) || str(input.dropoffDistrict),
    lat: input.dropoffLat ?? null,
    lng: input.dropoffLng ?? null,
    notes: str(input.dropoffNotes),
  };

  const insuranceOptedIn = Boolean(input.insuranceOptedIn && stored.insuranceEnabled);
  const insuranceFeeSar = insuranceOptedIn ? roundSar(stored.insuranceFeeSar || 0) : 0;
  const declaredValueSar = roundSar(Math.max(0, Number(input.declaredValueSar) || 0));
  const liabilityCapSar = roundSar(stored.liabilityCapSar || 0);
  const codAmountSar = stored.codEnabled ? roundSar(Math.max(0, Number(input.codAmountSar) || 0)) : 0;

  let task: DeliveryTaskRecord;
  if (existingRes.data) {
    task = mapTaskRow(existingRes.data as Record<string, unknown>);
    if (task.dispatchState === "dispatched" && task.externalTaskId) {
      return { ok: true, task };
    }
  } else {
    const insertRes = await db
      .from("mken_delivery_tasks")
      .insert({
        tenant_slug: slug,
        order_id: orderId,
        provider: DELIVERY_PROVIDER,
        idempotency_key: idempotencyKey,
        dispatch_state: "queued",
        status: "created",
        estimated_minutes: stored.estimatedMinutes ?? 45,
        pickup_snapshot: pickupSnapshot,
        dropoff_snapshot: dropoffSnapshot,
        parcel_description: str(input.parcelDescription) || `طلب #${orderId}`,
        parcel_weight_kg: input.parcelWeightKg ?? null,
        cod_amount_sar: codAmountSar,
        declared_value_sar: declaredValueSar,
        insurance_opted_in: insuranceOptedIn,
        insurance_fee_sar: insuranceFeeSar,
        liability_cap_sar: liabilityCapSar,
      })
      .select("*")
      .single();

    if (insertRes.error || !insertRes.data) {
      // Handle race condition where another worker inserted concurrently
      if (insertRes.error?.code === "23505") {
        const retryFetch = await db
          .from("mken_delivery_tasks")
          .select("*")
          .eq("tenant_slug", slug)
          .eq("order_id", orderId)
          .maybeSingle();
        if (retryFetch.data) {
          const raced = mapTaskRow(retryFetch.data as Record<string, unknown>);
          if (raced.dispatchState === "dispatched" && raced.externalTaskId) {
            return { ok: true, task: raced };
          }
          task = raced;
        } else {
          return { ok: false, error: insertRes.error.message };
        }
      } else {
        return { ok: false, error: insertRes.error?.message || "تعذّر إنشاء مهمة التوصيل" };
      }
    } else {
      task = mapTaskRow(insertRes.data as Record<string, unknown>);
    }

    // Create auditable billing & revenue split ledger entry (safe 0 defaults until configured)
    const ledgerCalc = calculateDeliveryLedger({
      feePayer: stored.feePayer || "customer",
      deliveryFeeSar: stored.deliveryFeeSar || 0,
      makkanCommissionRateBps: stored.makkanCommissionRateBps || 0,
      ronaqShareMode: stored.ronaqShareMode || "fixed",
      ronaqShareValue: stored.ronaqShareValue || 0,
      insuranceFeeSar,
      codAmountSar,
    });

    await db.from("mken_delivery_ledger").upsert(
      {
        tenant_slug: slug,
        order_id: orderId,
        task_id: task.id,
        currency: "SAR",
        fee_payer: ledgerCalc.feePayer,
        delivery_fee_sar: ledgerCalc.deliveryFeeSar,
        makkan_commission_rate_bps: ledgerCalc.makkanCommissionRateBps,
        makkan_commission_sar: ledgerCalc.makkanCommissionSar,
        ronaq_share_sar: ledgerCalc.ronaqShareSar,
        insurance_fee_sar: ledgerCalc.insuranceFeeSar,
        cod_amount_sar: ledgerCalc.codAmountSar,
        cod_reconciliation_status: ledgerCalc.codReconciliationStatus,
        invoice_status: "unbilled",
        rate_config_snapshot: {
          feePayer: stored.feePayer || "customer",
          deliveryFeeSar: stored.deliveryFeeSar || 0,
          makkanCommissionRateBps: stored.makkanCommissionRateBps || 0,
          ronaqShareMode: stored.ronaqShareMode || "fixed",
          ronaqShareValue: stored.ronaqShareValue || 0,
        },
      },
      { onConflict: "tenant_slug,order_id" }
    );

    // Best-effort link back onto mken_orders if columns exist
    try {
      await db
        .from("mken_orders")
        .update({ delivery_task_id: task.id })
        .eq("id", orderId)
        .eq("tenant_slug", slug);
    } catch {
      // Optional column may not exist before migration
    }
  }

  const payload: RonaqCreateTaskPayload = {
    idempotency_key: task.idempotencyKey,
    external_order_ref: `${slug}:${orderId}`,
    merchant_ref: stored.merchantExternalId || slug,
    pickup: pickupSnapshot,
    dropoff: dropoffSnapshot,
    parcel: {
      description: task.parcelDescription || `طلب #${orderId}`,
      weight_kg: task.parcelWeightKg,
      declared_value_sar: task.declaredValueSar,
      insured: task.insuranceOptedIn,
      liability_cap_sar: task.liabilityCapSar,
    },
    payment: {
      cod_amount_sar: task.codAmountSar,
      currency: "SAR",
    },
    callback_url: tenantRonaqWebhookUrl(slug, input.webhookOrigin),
  };

  const result = await dispatchTaskToRonaq(db, task, stored, payload, deps);
  return {
    ok: result.dispatched,
    task: result.task,
    trackingToken: result.trackingToken,
    error: result.error,
  };
}

export interface ProcessRonaqWebhookInput {
  urlTenantSlug: string;
  rawBody: string;
  signatureHeader: string | null;
  timestampHeader: string | null;
  eventIdHeader?: string | null;
  nowMs?: number;
}

export interface ProcessRonaqWebhookResult {
  status: number;
  body: Record<string, unknown>;
}

/**
 * Verifies, deduplicates, and applies a signed Ronaq webhook event.
 * Rejects invalid signatures (401) and tenant mismatches fail-closed (403).
 */
export async function processRonaqWebhook(
  input: ProcessRonaqWebhookInput,
  deps?: DeliveryServiceDeps
): Promise<ProcessRonaqWebhookResult> {
  const urlSlug = canonicalTenantSlug(input.urlTenantSlug);
  if (!urlSlug) {
    return { status: 400, body: { ok: false, error: "Missing tenant slug in webhook URL" } };
  }

  let parsed: Record<string, unknown>;
  try {
    const candidate = input.rawBody ? JSON.parse(input.rawBody) : null;
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
      return { status: 400, body: { ok: false, error: "Invalid JSON payload" } };
    }
    parsed = candidate as Record<string, unknown>;
  } catch {
    return { status: 400, body: { ok: false, error: "Invalid JSON payload" } };
  }

  const resolved = await resolveRonaqCredentialsForTenant(urlSlug, {
    loadTenantRow: deps?.loadTenantRow
      ? async (s) => {
          const r = await deps.loadTenantRow!(s);
          return r ? { config_data: r.config_data } : null;
        }
      : undefined,
  });

  if (resolved.error || !resolved.credentials) {
    return {
      status: resolved.status || 503,
      body: { ok: false, error: resolved.error || "Tenant webhook credentials not configured" },
    };
  }

  const sigCheck = verifyRonaqWebhookSignature({
    rawBody: input.rawBody,
    signatureHeader: input.signatureHeader,
    timestampHeader: input.timestampHeader,
    expectedSecret: resolved.credentials.webhookSecret,
    nowMs: input.nowMs,
  });
  if (!sigCheck.ok) {
    return { status: sigCheck.status, body: { ok: false, error: sigCheck.error } };
  }

  const eventId = str(input.eventIdHeader) || str(parsed.event_id);
  if (!eventId) {
    return { status: 400, body: { ok: false, error: "Missing event_id" } };
  }

  const nextStatusRaw = str(parsed.status);
  if (!isDeliveryStatus(nextStatusRaw)) {
    return { status: 400, body: { ok: false, error: `Unsupported delivery status: ${nextStatusRaw}` } };
  }
  const nextStatus: DeliveryStatus = nextStatusRaw;

  // Fail-closed tenant match checks
  const payloadTenantRef = str(parsed.tenant_ref);
  if (
    payloadTenantRef &&
    canonicalTenantSlug(payloadTenantRef) !== urlSlug &&
    payloadTenantRef !== resolved.credentials.merchantExternalId
  ) {
    return { status: 403, body: { ok: false, error: "Forbidden: tenant_ref mismatch" } };
  }

  const externalOrderRef = str(parsed.external_order_ref);
  let parsedOrderId = "";
  if (externalOrderRef.includes(":")) {
    const [refSlug, ...rest] = externalOrderRef.split(":");
    if (canonicalTenantSlug(refSlug) !== urlSlug) {
      return { status: 403, body: { ok: false, error: "Forbidden: external_order_ref tenant mismatch" } };
    }
    parsedOrderId = rest.join(":");
  } else if (externalOrderRef) {
    parsedOrderId = externalOrderRef;
  }

  const externalTaskId = str(parsed.task_id);
  if (!externalTaskId && !parsedOrderId) {
    return { status: 400, body: { ok: false, error: "Missing task_id or external_order_ref" } };
  }

  const db = deps?.db !== undefined ? deps.db : getServiceRoleDb();
  if (!db) return { status: 500, body: { ok: false, error: "Database not configured" } };

  // Deduplication check by (provider, event_id)
  const dupRes = await db
    .from("mken_delivery_status_events")
    .select("id, tenant_slug")
    .eq("provider", DELIVERY_PROVIDER)
    .eq("event_id", eventId)
    .maybeSingle();

  if (dupRes.error) {
    if (isMissingDeliveryTableError(dupRes.error)) {
      return { status: 503, body: { ok: false, error: "Delivery tables not migrated yet" } };
    }
    return { status: 500, body: { ok: false, error: dupRes.error.message } };
  }
  if (dupRes.data) {
    if (canonicalTenantSlug(String((dupRes.data as { tenant_slug?: string }).tenant_slug || "")) !== urlSlug) {
      return { status: 403, body: { ok: false, error: "Forbidden: event_id belongs to another tenant" } };
    }
    return { status: 200, body: { ok: true, deduplicated: true, event_id: eventId } };
  }

  // Locate task strictly within urlSlug
  let taskRow: Record<string, unknown> | null = null;
  if (externalTaskId) {
    const byExt = await db
      .from("mken_delivery_tasks")
      .select("*")
      .eq("provider", DELIVERY_PROVIDER)
      .eq("external_task_id", externalTaskId)
      .maybeSingle();
    if (byExt.data) {
      const owner = canonicalTenantSlug(String((byExt.data as { tenant_slug?: string }).tenant_slug || ""));
      if (owner !== urlSlug) {
        return { status: 403, body: { ok: false, error: "Forbidden: task belongs to another tenant" } };
      }
      taskRow = byExt.data as Record<string, unknown>;
    }
  }
  if (!taskRow && parsedOrderId) {
    const byOrder = await db
      .from("mken_delivery_tasks")
      .select("*")
      .eq("tenant_slug", urlSlug)
      .eq("order_id", parsedOrderId)
      .maybeSingle();
    if (byOrder.data) {
      taskRow = byOrder.data as Record<string, unknown>;
    }
  }

  if (!taskRow) {
    return { status: 404, body: { ok: false, error: "Delivery task not found for tenant" } };
  }

  const task = mapTaskRow(taskRow);
  const occurredAt = str(parsed.occurred_at) || new Date().toISOString();
  const riderObj =
    parsed.rider && typeof parsed.rider === "object"
      ? (parsed.rider as Record<string, unknown>)
      : {};
  const riderId = str(riderObj.id) || str(parsed.rider_id) || null;
  const riderDisplayName = maskRiderName(str(riderObj.display_name) || str(riderObj.name));

  const podObj =
    parsed.proof_of_delivery && typeof parsed.proof_of_delivery === "object"
      ? (parsed.proof_of_delivery as Record<string, unknown>)
      : {};
  const podType: PodType | null = isPodType(podObj.type) ? podObj.type : null;
  const podReference = str(podObj.reference) || null;
  const podCapturedAt = str(podObj.captured_at) || (podReference ? occurredAt : null);
  const etaAt = str(parsed.eta_at) || null;
  const failureReason = str(parsed.failure_reason) || null;

  const transition = canTransitionDeliveryStatus(task.status, nextStatus);

  // Append immutable status event (even when out-of-order, marked applied: false)
  const evInsert = await db.from("mken_delivery_status_events").insert({
    tenant_slug: urlSlug,
    task_id: task.id,
    order_id: task.orderId,
    provider: DELIVERY_PROVIDER,
    event_id: eventId,
    status: nextStatus,
    previous_status: task.status,
    applied: transition.allowed,
    occurred_at: occurredAt,
    rider_id: riderId,
    eta_at: etaAt,
    pod_type: podType,
    pod_reference: podReference,
    source: "ronaq_webhook",
    note: transition.allowed ? failureReason : `ignored:${transition.reason || "out_of_order"}`,
  });

  if (evInsert.error?.code === "23505") {
    return { status: 200, body: { ok: true, deduplicated: true, event_id: eventId } };
  }
  if (evInsert.error) {
    return { status: 500, body: { ok: false, error: evInsert.error.message } };
  }

  if (!transition.allowed) {
    return {
      status: 200,
      body: {
        ok: true,
        applied: false,
        reason: transition.reason,
        current_status: task.status,
      },
    };
  }

  const nowIso = new Date().toISOString();
  const patch: Record<string, unknown> = {
    status: nextStatus,
    last_webhook_at: nowIso,
    updated_at: nowIso,
  };
  if (riderId) patch.rider_id = riderId;
  if (riderDisplayName) patch.rider_display_name = riderDisplayName;
  if (etaAt !== null) patch.eta_at = etaAt;
  if (failureReason) patch.failure_reason = failureReason;
  if (nextStatus === "rider_assigned" && !task.assignedAt) patch.assigned_at = occurredAt;
  if (nextStatus === "picked_up" && !task.pickedUpAt) patch.picked_up_at = occurredAt;
  if (nextStatus === "delivered") {
    patch.delivered_at = occurredAt;
    if (podType) patch.pod_type = podType;
    if (podReference) patch.pod_reference = podReference;
    if (podCapturedAt) patch.pod_captured_at = podCapturedAt;
  }
  if (nextStatus === "cancelled") {
    patch.cancelled_at = occurredAt;
    patch.dispatch_state = "cancelled";
  }

  await db
    .from("mken_delivery_tasks")
    .update(patch)
    .eq("id", task.id)
    .eq("tenant_slug", urlSlug);

  // Update ledger on delivery completion
  if (nextStatus === "delivered") {
    const ledgerPatch: Record<string, unknown> = {
      invoice_status: "ready_for_invoice",
      updated_at: nowIso,
    };
    if (task.codAmountSar > 0) {
      ledgerPatch.cod_reconciliation_status = "collected_by_rider";
    }
    await db
      .from("mken_delivery_ledger")
      .update(ledgerPatch)
      .eq("tenant_slug", urlSlug)
      .eq("order_id", task.orderId);
  }

  // Notify customer via merchant's isolated WhatsApp on key milestones
  if (CUSTOMER_NOTIFY_STATUSES.has(nextStatus) && nextStatus !== task.status) {
    const dropoff = (taskRow.dropoff_snapshot || {}) as { phone?: string };
    const customerPhone = str(dropoff.phone);
    if (customerPhone) {
      try {
        const tokenInfo = createDeliveryTrackingToken({
          tenantSlug: urlSlug,
          orderId: task.orderId,
          taskId: task.id,
          issuedAtMs: Date.parse(task.createdAt) || Date.now(),
        });
        const label = DELIVERY_STATUS_LABELS_AR[nextStatus];
        const trackSuffix = tokenInfo
          ? `\nرابط التتبع: ${await buildMerchantTrackingUrl(urlSlug, tokenInfo.token, deps)}`
          : "";
        const sendFn = deps?.sendWhatsapp || sendOutboundWhatsapp;
        await sendFn(
          urlSlug,
          customerPhone,
          `تحديث توصيل طلبك #${task.orderId}: ${label}.${trackSuffix}`,
          "delivery_update",
          { maxBody: 1000 }
        );
      } catch {
        // Non-fatal
      }
    }
  }

  return {
    status: 200,
    body: {
      ok: true,
      applied: true,
      task_id: task.id,
      order_id: task.orderId,
      status: nextStatus,
    },
  };
}

/**
 * Processes due retry-queue tasks (`dispatch_state = 'retry_scheduled'`).
 */
export async function processDueDeliveryRetries(
  deps?: DeliveryServiceDeps & { limit?: number; nowMs?: number }
): Promise<{ processed: number; succeeded: number; failed: number; tableMissing?: boolean; error?: string }> {
  const db = deps?.db !== undefined ? deps.db : getServiceRoleDb();
  if (!db) return { processed: 0, succeeded: 0, failed: 0, error: "Database not configured" };

  const nowIso = new Date(deps?.nowMs ?? Date.now()).toISOString();
  const limit = Math.min(Math.max(deps?.limit ?? 25, 1), 100);

  const dueRes = await db
    .from("mken_delivery_tasks")
    .select("*")
    .eq("dispatch_state", "retry_scheduled")
    .lte("next_retry_at", nowIso)
    .order("next_retry_at", { ascending: true })
    .limit(limit);

  if (dueRes.error) {
    if (isMissingDeliveryTableError(dueRes.error)) {
      return { processed: 0, succeeded: 0, failed: 0, tableMissing: true };
    }
    return { processed: 0, succeeded: 0, failed: 0, error: dueRes.error.message };
  }

  const rows = (dueRes.data || []) as Record<string, unknown>[];
  let succeeded = 0;
  let failed = 0;

  for (const row of rows) {
    const task = mapTaskRow(row);
    const loadTenant = deps?.loadTenantRow || fetchTenantRow;
    const tenantRow = await loadTenant(task.tenantSlug);
    if (!tenantRow) {
      failed += 1;
      continue;
    }
    const stored = readStoredRonaqDelivery(tenantRow.config_data);
    const pickup = (row.pickup_snapshot || {}) as RonaqCreateTaskPayload["pickup"];
    const dropoff = (row.dropoff_snapshot || {}) as RonaqCreateTaskPayload["dropoff"];

    const payload: RonaqCreateTaskPayload = {
      idempotency_key: task.idempotencyKey,
      external_order_ref: `${task.tenantSlug}:${task.orderId}`,
      merchant_ref: stored.merchantExternalId || task.tenantSlug,
      pickup,
      dropoff,
      parcel: {
        description: task.parcelDescription || `طلب #${task.orderId}`,
        weight_kg: task.parcelWeightKg,
        declared_value_sar: task.declaredValueSar,
        insured: task.insuranceOptedIn,
        liability_cap_sar: task.liabilityCapSar,
      },
      payment: {
        cod_amount_sar: task.codAmountSar,
        currency: "SAR",
      },
      callback_url: tenantRonaqWebhookUrl(task.tenantSlug),
    };

    const res = await dispatchTaskToRonaq(db, task, stored, payload, deps);
    if (res.dispatched) succeeded += 1;
    else failed += 1;
  }

  return { processed: rows.length, succeeded, failed };
}

/**
 * Pure system-calculated delivery metrics per merchant (no hardcoded numbers).
 */
export function computeDeliveryMetrics(
  tasks: DeliveryTaskRecord[],
  periodStart: string,
  periodEnd: string,
  lastSyncAt = new Date().toISOString()
): DeliveryMetricsSummary {
  let completedCount = 0;
  let lateCount = 0;
  let returnedCount = 0;
  let failedCount = 0;
  let cancelledCount = 0;
  let activeCount = 0;

  const pickupDurations: number[] = [];
  const deliveryDurations: number[] = [];

  for (const t of tasks) {
    if (t.status === "delivered") {
      completedCount += 1;
      const createdMs = Date.parse(t.createdAt);
      const deliveredMs = t.deliveredAt ? Date.parse(t.deliveredAt) : NaN;
      const etaMs = t.etaAt ? Date.parse(t.etaAt) : NaN;

      if (Number.isFinite(deliveredMs) && Number.isFinite(etaMs) && deliveredMs > etaMs) {
        lateCount += 1;
      } else if (
        Number.isFinite(deliveredMs) &&
        Number.isFinite(createdMs) &&
        t.estimatedMinutes &&
        (deliveredMs - createdMs) / 60000 > t.estimatedMinutes
      ) {
        lateCount += 1;
      }

      if (Number.isFinite(createdMs) && Number.isFinite(deliveredMs) && deliveredMs >= createdMs) {
        deliveryDurations.push((deliveredMs - createdMs) / 60000);
      }
    } else if (t.status === "returned") {
      returnedCount += 1;
    } else if (t.status === "failed_delivery") {
      failedCount += 1;
    } else if (t.status === "cancelled") {
      cancelledCount += 1;
    } else {
      activeCount += 1;
    }

    const createdMs = Date.parse(t.createdAt);
    const pickedMs = t.pickedUpAt ? Date.parse(t.pickedUpAt) : NaN;
    if (Number.isFinite(createdMs) && Number.isFinite(pickedMs) && pickedMs >= createdMs) {
      pickupDurations.push((pickedMs - createdMs) / 60000);
    }
  }

  const avg = (list: number[]): number | null => {
    if (!list.length) return null;
    const sum = list.reduce((a, b) => a + b, 0);
    return Math.round((sum / list.length) * 10) / 10;
  };

  return {
    source: "mken_delivery_tasks",
    periodStart,
    periodEnd,
    lastSyncAt,
    totalTasks: tasks.length,
    completedCount,
    lateCount,
    returnedCount,
    failedCount,
    cancelledCount,
    activeCount,
    avgPickupMinutes: avg(pickupDurations),
    avgDeliveryMinutes: avg(deliveryDurations),
  };
}

/**
 * Detects stuck delivery tasks for Makkan ops alerts:
 * - dispatch_failed: retry_scheduled or failed_permanent
 * - no_rider_assigned: > 15 min in created / awaiting_rider
 * - overdue_pickup: > 30 min since rider_assigned without picked_up
 * - overdue_delivery: > 20 min past ETA (or > 90 min since picked_up)
 * - webhook_silence: > 30 min without webhook on active dispatched task
 */
export function detectStuckDeliveryTasks(
  tasks: DeliveryTaskRecord[],
  nowMs = Date.now()
): StuckTaskAlert[] {
  const alerts: StuckTaskAlert[] = [];

  for (const t of tasks) {
    if (TERMINAL_DELIVERY_STATUSES.has(t.status)) continue;

    if (t.dispatchState === "failed_permanent" || t.dispatchState === "retry_scheduled") {
      const elapsed = Math.max(0, Math.round((nowMs - Date.parse(t.createdAt)) / 60000));
      alerts.push({
        taskId: t.id,
        tenantSlug: t.tenantSlug,
        orderId: t.orderId,
        status: t.status,
        dispatchState: t.dispatchState,
        alertType: "dispatch_failed",
        minutesElapsed: elapsed,
        lastError: t.lastError,
        createdAt: t.createdAt,
      });
      continue;
    }

    const createdMs = Date.parse(t.createdAt);
    if ((t.status === "created" || t.status === "awaiting_rider") && Number.isFinite(createdMs)) {
      const mins = Math.round((nowMs - createdMs) / 60000);
      if (mins >= 15) {
        alerts.push({
          taskId: t.id,
          tenantSlug: t.tenantSlug,
          orderId: t.orderId,
          status: t.status,
          dispatchState: t.dispatchState,
          alertType: "no_rider_assigned",
          minutesElapsed: mins,
          lastError: t.lastError,
          createdAt: t.createdAt,
        });
        continue;
      }
    }

    if (t.status === "rider_assigned" || t.status === "en_route_pickup") {
      const refMs = Date.parse(t.assignedAt || t.updatedAt);
      const mins = Math.round((nowMs - refMs) / 60000);
      if (Number.isFinite(refMs) && mins >= 30) {
        alerts.push({
          taskId: t.id,
          tenantSlug: t.tenantSlug,
          orderId: t.orderId,
          status: t.status,
          dispatchState: t.dispatchState,
          alertType: "overdue_pickup",
          minutesElapsed: mins,
          lastError: t.lastError,
          createdAt: t.createdAt,
        });
        continue;
      }
    }

    if (t.status === "picked_up" || t.status === "en_route_dropoff") {
      const etaMs = t.etaAt ? Date.parse(t.etaAt) : NaN;
      const pickedMs = Date.parse(t.pickedUpAt || t.updatedAt);
      const pastEta = Number.isFinite(etaMs) && nowMs - etaMs >= 20 * 60000;
      const pastPickup = Number.isFinite(pickedMs) && nowMs - pickedMs >= 90 * 60000;
      if (pastEta || pastPickup) {
        const mins = pastEta
          ? Math.round((nowMs - etaMs) / 60000)
          : Math.round((nowMs - pickedMs) / 60000);
        alerts.push({
          taskId: t.id,
          tenantSlug: t.tenantSlug,
          orderId: t.orderId,
          status: t.status,
          dispatchState: t.dispatchState,
          alertType: "overdue_delivery",
          minutesElapsed: mins,
          lastError: t.lastError,
          createdAt: t.createdAt,
        });
        continue;
      }
    }

    const lastSignalMs = Date.parse(t.lastWebhookAt || t.updatedAt || t.createdAt);
    const silenceMins = Math.round((nowMs - lastSignalMs) / 60000);
    if (t.dispatchState === "dispatched" && Number.isFinite(lastSignalMs) && silenceMins >= 30) {
      alerts.push({
        taskId: t.id,
        tenantSlug: t.tenantSlug,
        orderId: t.orderId,
        status: t.status,
        dispatchState: t.dispatchState,
        alertType: "webhook_silence",
        minutesElapsed: silenceMins,
        lastError: t.lastError,
        createdAt: t.createdAt,
      });
    }
  }

  return alerts;
}

export async function fetchMerchantDeliveryOverview(
  tenantSlug: string,
  options?: { days?: number; db?: SupabaseClient | null }
): Promise<{
  tasks: DeliveryTaskRecord[];
  ledger: DeliveryLedgerRecord[];
  metrics: DeliveryMetricsSummary;
  alertsCount: number;
  tableMissing?: boolean;
  error?: string;
}> {
  const slug = canonicalTenantSlug(tenantSlug);
  const days = Math.min(Math.max(options?.days ?? 30, 1), 365);
  const periodEnd = new Date().toISOString();
  const periodStart = new Date(Date.now() - days * 86400 * 1000).toISOString();
  const emptyMetrics = computeDeliveryMetrics([], periodStart, periodEnd, periodEnd);

  const db = options?.db !== undefined ? options.db : getServiceRoleDb();
  if (!db) {
    return {
      tasks: [],
      ledger: [],
      metrics: emptyMetrics,
      alertsCount: 0,
      error: "قاعدة البيانات غير مهيأة على الخادم",
    };
  }

  const tasksRes = await db
    .from("mken_delivery_tasks")
    .select("*")
    .eq("tenant_slug", slug)
    .gte("created_at", periodStart)
    .order("created_at", { ascending: false })
    .limit(250);

  if (tasksRes.error) {
    if (isMissingDeliveryTableError(tasksRes.error)) {
      return { tasks: [], ledger: [], metrics: emptyMetrics, alertsCount: 0, tableMissing: true };
    }
    return { tasks: [], ledger: [], metrics: emptyMetrics, alertsCount: 0, error: tasksRes.error.message };
  }

  const ledgerRes = await db
    .from("mken_delivery_ledger")
    .select("*")
    .eq("tenant_slug", slug)
    .gte("created_at", periodStart)
    .order("created_at", { ascending: false })
    .limit(250);

  const tasks = ((tasksRes.data || []) as Record<string, unknown>[]).map(mapTaskRow);
  const ledger =
    ledgerRes.error && !isMissingDeliveryTableError(ledgerRes.error)
      ? []
      : ((ledgerRes.data || []) as Record<string, unknown>[]).map(mapLedgerRow);

  const lastSyncAt =
    tasks.reduce<string>(
      (latest, t) => (t.updatedAt > latest ? t.updatedAt : latest),
      periodEnd
    );
  const metrics = computeDeliveryMetrics(tasks, periodStart, periodEnd, lastSyncAt);
  const alertsCount = tasks.filter((t) => t.merchantAlertRequired && !t.merchantAlertAckAt).length;

  return { tasks, ledger, metrics, alertsCount };
}

export async function updateMerchantDeliveryTaskAction(
  tenantSlug: string,
  taskId: string,
  action:
    | { type: "ack_alert" }
    | { type: "retry_dispatch" }
    | { type: "cancel"; reason?: string }
    | { type: "update_cod"; status: CodReconciliationStatus; notes?: string }
    | { type: "update_claim"; status: ClaimStatus; notes?: string },
  deps?: DeliveryServiceDeps
): Promise<{ ok: boolean; task?: DeliveryTaskRecord; error?: string; status?: number }> {
  const slug = canonicalTenantSlug(tenantSlug);
  const db = deps?.db !== undefined ? deps.db : getServiceRoleDb();
  if (!db) return { ok: false, error: "قاعدة البيانات غير مهيأة", status: 500 };

  const taskRes = await db
    .from("mken_delivery_tasks")
    .select("*")
    .eq("id", taskId)
    .eq("tenant_slug", slug)
    .maybeSingle();

  if (taskRes.error) {
    if (isMissingDeliveryTableError(taskRes.error)) {
      return { ok: false, error: "جداول التوصيل غير مفعّلة بعد في قاعدة البيانات", status: 503 };
    }
    return { ok: false, error: taskRes.error.message, status: 500 };
  }
  if (!taskRes.data) {
    return { ok: false, error: "مهمة التوصيل غير موجودة لهذه المنشأة", status: 404 };
  }

  const row = taskRes.data as Record<string, unknown>;
  const task = mapTaskRow(row);
  const nowIso = new Date().toISOString();

  if (action.type === "ack_alert") {
    const { data } = await db
      .from("mken_delivery_tasks")
      .update({ merchant_alert_ack_at: nowIso, updated_at: nowIso })
      .eq("id", task.id)
      .eq("tenant_slug", slug)
      .select("*")
      .maybeSingle();
    return { ok: true, task: data ? mapTaskRow(data as Record<string, unknown>) : task };
  }

  if (action.type === "update_claim") {
    if (!(CLAIM_STATUSES as readonly string[]).includes(action.status)) {
      return { ok: false, error: "حالة مطالبة غير صالحة", status: 400 };
    }
    const { data, error } = await db
      .from("mken_delivery_tasks")
      .update({
        claim_status: action.status,
        claim_notes: action.notes !== undefined ? action.notes.slice(0, 1000) : task.claimNotes,
        claim_updated_at: nowIso,
        updated_at: nowIso,
      })
      .eq("id", task.id)
      .eq("tenant_slug", slug)
      .select("*")
      .maybeSingle();
    if (error) return { ok: false, error: error.message, status: 500 };
    return { ok: true, task: data ? mapTaskRow(data as Record<string, unknown>) : task };
  }

  if (action.type === "update_cod") {
    if (!(COD_RECONCILIATION_STATUSES as readonly string[]).includes(action.status)) {
      return { ok: false, error: "حالة تسوية COD غير صالحة", status: 400 };
    }
    const { error } = await db
      .from("mken_delivery_ledger")
      .update({
        cod_reconciliation_status: action.status,
        ...(action.notes !== undefined ? { notes: action.notes.slice(0, 1000) } : {}),
        updated_at: nowIso,
      })
      .eq("tenant_slug", slug)
      .eq("order_id", task.orderId);
    if (error) return { ok: false, error: error.message, status: 500 };
    return { ok: true, task };
  }

  if (action.type === "retry_dispatch") {
    if (task.dispatchState === "dispatched" && task.externalTaskId) {
      return { ok: true, task };
    }
    const loadTenant = deps?.loadTenantRow || fetchTenantRow;
    const tenantRow = await loadTenant(slug);
    if (!tenantRow) return { ok: false, error: "المنشأة غير موجودة", status: 404 };
    const stored = readStoredRonaqDelivery(tenantRow.config_data);
    const payload: RonaqCreateTaskPayload = {
      idempotency_key: task.idempotencyKey,
      external_order_ref: `${slug}:${task.orderId}`,
      merchant_ref: stored.merchantExternalId || slug,
      pickup: (row.pickup_snapshot || {}) as RonaqCreateTaskPayload["pickup"],
      dropoff: (row.dropoff_snapshot || {}) as RonaqCreateTaskPayload["dropoff"],
      parcel: {
        description: task.parcelDescription || `طلب #${task.orderId}`,
        weight_kg: task.parcelWeightKg,
        declared_value_sar: task.declaredValueSar,
        insured: task.insuranceOptedIn,
        liability_cap_sar: task.liabilityCapSar,
      },
      payment: {
        cod_amount_sar: task.codAmountSar,
        currency: "SAR",
      },
      callback_url: tenantRonaqWebhookUrl(slug),
    };
    const res = await dispatchTaskToRonaq(db, task, stored, payload, deps);
    return {
      ok: res.dispatched,
      task: res.task,
      error: res.error,
      status: res.dispatched ? 200 : 502,
    };
  }

  if (action.type === "cancel") {
    if (TERMINAL_DELIVERY_STATUSES.has(task.status)) {
      return { ok: false, error: "لا يمكن إلغاء مهمة منتهية", status: 400 };
    }
    if (task.externalTaskId) {
      const resolved = await resolveRonaqCredentialsForTenant(slug);
      if (resolved.credentials) {
        await cancelRonaqDeliveryTask(
          {
            apiBaseUrl: resolved.credentials.apiBaseUrl,
            apiKey: resolved.credentials.apiKey,
            webhookSecret: resolved.credentials.webhookSecret,
            merchantExternalId: resolved.credentials.merchantExternalId,
            fetchImpl: deps?.fetchImpl,
          },
          task.externalTaskId,
          action.reason || "merchant_cancelled",
          "merchant"
        );
      }
    }
    const { data } = await db
      .from("mken_delivery_tasks")
      .update({
        status: "cancelled",
        dispatch_state: "cancelled",
        cancelled_at: nowIso,
        failure_reason: action.reason || "merchant_cancelled",
        next_retry_at: null,
        updated_at: nowIso,
      })
      .eq("id", task.id)
      .eq("tenant_slug", slug)
      .select("*")
      .maybeSingle();

    await db.from("mken_delivery_status_events").insert({
      tenant_slug: slug,
      task_id: task.id,
      order_id: task.orderId,
      provider: DELIVERY_PROVIDER,
      status: "cancelled",
      previous_status: task.status,
      applied: true,
      occurred_at: nowIso,
      source: "admin_action",
      note: action.reason || "merchant_cancelled",
    });

    return { ok: true, task: data ? mapTaskRow(data as Record<string, unknown>) : task };
  }

  return { ok: false, error: "إجراء غير مدعوم", status: 400 };
}

/**
 * Makkan super-admin cross-merchant delivery operations overview.
 * Preserves tenant scoping via optional `tenantFilter` and never leaks secrets.
 */
export async function fetchSuperAdminDeliveryOps(options?: {
  tenantFilter?: string;
  limit?: number;
  db?: SupabaseClient | null;
}): Promise<{
  tasks: DeliveryTaskRecord[];
  stuckAlerts: StuckTaskAlert[];
  auditLogs: Record<string, unknown>[];
  tableMissing?: boolean;
  error?: string;
}> {
  const db = options?.db !== undefined ? options.db : getServiceRoleDb();
  if (!db) return { tasks: [], stuckAlerts: [], auditLogs: [], error: "Database not configured" };

  let query = db
    .from("mken_delivery_tasks")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(Math.min(Math.max(options?.limit ?? 200, 1), 500));

  const filterSlug = options?.tenantFilter ? canonicalTenantSlug(options.tenantFilter) : "";
  if (filterSlug) {
    query = query.eq("tenant_slug", filterSlug);
  }

  const tasksRes = await query;
  if (tasksRes.error) {
    if (isMissingDeliveryTableError(tasksRes.error)) {
      return { tasks: [], stuckAlerts: [], auditLogs: [], tableMissing: true };
    }
    return { tasks: [], stuckAlerts: [], auditLogs: [], error: tasksRes.error.message };
  }

  const tasks = ((tasksRes.data || []) as Record<string, unknown>[]).map(mapTaskRow);
  const stuckAlerts = detectStuckDeliveryTasks(tasks);

  let auditQuery = db
    .from("mken_delivery_admin_audit_logs")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(100);
  if (filterSlug) {
    auditQuery = auditQuery.eq("tenant_slug", filterSlug);
  }
  const auditRes = await auditQuery;
  const auditLogs = auditRes.error ? [] : ((auditRes.data || []) as Record<string, unknown>[]);

  return { tasks, stuckAlerts, auditLogs };
}

export async function executeSuperAdminDeliveryAction(
  actor: { email: string; role: string },
  input: { tenantSlug: string; taskId: string; action: "retry" | "cancel"; reason: string },
  deps?: DeliveryServiceDeps
): Promise<{ ok: boolean; task?: DeliveryTaskRecord; error?: string; status?: number }> {
  const slug = canonicalTenantSlug(input.tenantSlug);
  const reason = str(input.reason);
  if (!reason) {
    return { ok: false, error: "سبب الإجراء الإداري مطلوب لتسجيله في سجل التدقيق", status: 400 };
  }

  const db = deps?.db !== undefined ? deps.db : getServiceRoleDb();
  if (!db) return { ok: false, error: "Database not configured", status: 500 };

  const beforeRes = await db
    .from("mken_delivery_tasks")
    .select("status, dispatch_state, retry_count, last_error, order_id")
    .eq("id", input.taskId)
    .eq("tenant_slug", slug)
    .maybeSingle();

  if (beforeRes.error) {
    if (isMissingDeliveryTableError(beforeRes.error)) {
      return { ok: false, error: "جداول التوصيل غير مفعّلة بعد", status: 503 };
    }
    return { ok: false, error: beforeRes.error.message, status: 500 };
  }
  if (!beforeRes.data) {
    return { ok: false, error: "مهمة التوصيل غير موجودة لهذه المنشأة", status: 404 };
  }

  const beforeState = beforeRes.data as Record<string, unknown>;
  const result = await updateMerchantDeliveryTaskAction(
    slug,
    input.taskId,
    input.action === "retry"
      ? { type: "retry_dispatch" }
      : { type: "cancel", reason },
    deps
  );

  await db.from("mken_delivery_admin_audit_logs").insert({
    actor_email: actor.email,
    actor_role: actor.role,
    tenant_slug: slug,
    task_id: input.taskId,
    order_id: String(beforeState.order_id || result.task?.orderId || ""),
    action: input.action === "retry" ? "ops_manual_retry" : "ops_manual_cancel",
    reason,
    before_state: beforeState,
    after_state: result.task
      ? {
          status: result.task.status,
          dispatch_state: result.task.dispatchState,
          retry_count: result.task.retryCount,
          last_error: result.task.lastError,
        }
      : { error: result.error || "failed" },
  });

  return result;
}

export interface PublicCustomerTrackingView {
  merchant: {
    slug: string;
    name: string;
    logo: string;
    whatsapp: string;
    phone: string;
  };
  orderId: string;
  status: DeliveryStatus;
  statusLabelAr: string;
  etaAt: string | null;
  estimatedMinutes: number | null;
  riderDisplayName: string | null;
  podConfirmed: boolean;
  podType: PodType | null;
  podCapturedAt: string | null;
  updatedAt: string;
  timeline: Array<{
    status: DeliveryStatus;
    statusLabelAr: string;
    occurredAt: string;
  }>;
}

/**
 * Customer-facing tracking payload verified by signed capability token and
 * optional bound tenant host. Never leaks other merchants' data or internal
 * Ronaq operational fields (no external_task_id, no rider_id, no fees/split, no errors).
 */
export async function fetchPublicCustomerTracking(
  token: string,
  boundTenantSlug?: string | null,
  deps?: DeliveryServiceDeps
): Promise<{ view?: PublicCustomerTrackingView; status: number; error?: string }> {
  const verified = verifyDeliveryTrackingToken(token, boundTenantSlug);
  if (!verified.valid || !verified.tenantSlug || !verified.orderId || !verified.taskId) {
    const httpStatus =
      verified.code === "TENANT_MISMATCH"
        ? 403
        : verified.code === "MISSING_SECRET"
          ? 503
          : 403;
    return { status: httpStatus, error: verified.error || "رابط التتبع غير صالح" };
  }

  const db = deps?.db !== undefined ? deps.db : getServiceRoleDb();
  if (!db) return { status: 503, error: "خدمة التتبع غير متاحة مؤقتاً" };

  const taskRes = await db
    .from("mken_delivery_tasks")
    .select("*")
    .eq("id", verified.taskId)
    .eq("tenant_slug", verified.tenantSlug)
    .eq("order_id", verified.orderId)
    .maybeSingle();

  if (taskRes.error) {
    if (isMissingDeliveryTableError(taskRes.error)) {
      return { status: 404, error: "بيانات التتبع غير متوفرة حالياً" };
    }
    return { status: 500, error: "تعذّر تحميل حالة التوصيل" };
  }
  if (!taskRes.data) {
    return { status: 404, error: "لم يتم العثور على شحنة لهذا الطلب" };
  }

  const row = taskRes.data as Record<string, unknown>;
  const storedHash = str(row.tracking_token_hash);
  if (storedHash && storedHash !== hashDeliveryTrackingToken(token)) {
    return { status: 403, error: "رابط التتبع لم يعد صالحاً" };
  }

  const task = mapTaskRow(row);
  const eventsRes = await db
    .from("mken_delivery_status_events")
    .select("status, occurred_at, applied")
    .eq("tenant_slug", verified.tenantSlug)
    .eq("task_id", task.id)
    .eq("applied", true)
    .order("occurred_at", { ascending: true });

  const timeline = ((eventsRes.data || []) as Array<{ status?: string; occurred_at?: string }>)
    .filter((ev) => isDeliveryStatus(ev.status))
    .map((ev) => {
      const st = ev.status as DeliveryStatus;
      return {
        status: st,
        statusLabelAr: DELIVERY_STATUS_LABELS_AR[st],
        occurredAt: String(ev.occurred_at || task.createdAt),
      };
    });

  const loadTenant = deps?.loadTenantRow || fetchTenantRow;
  const tenantRow = await loadTenant(verified.tenantSlug);
  const merchant = tenantRow ? toClientRecord(tenantRow) : null;

  return {
    status: 200,
    view: {
      merchant: {
        slug: verified.tenantSlug,
        name: merchant?.name || verified.tenantSlug,
        logo: merchant?.logo || "",
        whatsapp: merchant?.whatsapp || "",
        phone: merchant?.phone || "",
      },
      orderId: task.orderId,
      status: task.status,
      statusLabelAr: DELIVERY_STATUS_LABELS_AR[task.status],
      etaAt: task.etaAt,
      estimatedMinutes: task.estimatedMinutes,
      riderDisplayName: task.riderDisplayName,
      podConfirmed: Boolean(task.podReference || task.status === "delivered"),
      podType: task.podType,
      podCapturedAt: task.podCapturedAt,
      updatedAt: task.updatedAt,
      timeline,
    },
  };
}
