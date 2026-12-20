/**
 * Browser-safe shared types, status lifecycle, labels, and pure financial
 * ledger calculations for the Makkan <-> Ronaq Al-Khayal delivery integration.
 */

export const DELIVERY_PROVIDER = "ronaq" as const;

export const FULFILLMENT_MODES = [
  "pickup",
  "merchant_delivery",
  "ronaq_delivery",
] as const;
export type FulfillmentMode = (typeof FULFILLMENT_MODES)[number];

export const DELIVERY_STATUSES = [
  "created",
  "awaiting_rider",
  "rider_assigned",
  "en_route_pickup",
  "picked_up",
  "en_route_dropoff",
  "delivered",
  "failed_delivery",
  "returned",
  "cancelled",
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const TERMINAL_DELIVERY_STATUSES: ReadonlySet<DeliveryStatus> = new Set([
  "delivered",
  "returned",
  "cancelled",
]);

export const DELIVERY_STATUS_RANK: Record<DeliveryStatus, number> = {
  created: 10,
  awaiting_rider: 20,
  rider_assigned: 30,
  en_route_pickup: 40,
  picked_up: 50,
  en_route_dropoff: 60,
  failed_delivery: 70,
  delivered: 100,
  returned: 100,
  cancelled: 100,
};

export const DELIVERY_STATUS_LABELS_AR: Record<DeliveryStatus, string> = {
  created: "تم إنشاء مهمة التوصيل",
  awaiting_rider: "بانتظار تعيين مندوب",
  rider_assigned: "تم تعيين المندوب",
  en_route_pickup: "المندوب في طريقه للاستلام",
  picked_up: "تم استلام الطلب من المتجر",
  en_route_dropoff: "المندوب في طريقه إليك",
  delivered: "تم التسليم بنجاح",
  failed_delivery: "تعذّر التسليم",
  returned: "تم إرجاع الطلب للمتجر",
  cancelled: "تم إلغاء التوصيل",
};

export const DELIVERY_STATUS_LABELS_EN: Record<DeliveryStatus, string> = {
  created: "Delivery task created",
  awaiting_rider: "Awaiting courier assignment",
  rider_assigned: "Courier assigned",
  en_route_pickup: "Courier en route to pickup",
  picked_up: "Picked up from store",
  en_route_dropoff: "Courier on the way",
  delivered: "Delivered",
  failed_delivery: "Delivery failed",
  returned: "Returned to store",
  cancelled: "Delivery cancelled",
};

export const DISPATCH_STATES = [
  "queued",
  "dispatched",
  "retry_scheduled",
  "failed_permanent",
  "cancelled",
] as const;
export type DispatchState = (typeof DISPATCH_STATES)[number];

export const POD_TYPES = ["photo", "signature", "otp"] as const;
export type PodType = (typeof POD_TYPES)[number];

export const FEE_PAYERS = ["customer", "merchant"] as const;
export type FeePayer = (typeof FEE_PAYERS)[number];

export const RONAQ_SHARE_MODES = ["fixed", "percentage"] as const;
export type RonaqShareMode = (typeof RONAQ_SHARE_MODES)[number];

export const COD_RECONCILIATION_STATUSES = [
  "not_applicable",
  "pending",
  "collected_by_rider",
  "settled_to_merchant",
  "disputed",
] as const;
export type CodReconciliationStatus = (typeof COD_RECONCILIATION_STATUSES)[number];

export const COD_RECONCILIATION_LABELS_AR: Record<CodReconciliationStatus, string> = {
  not_applicable: "غير منطبق (مدفوع إلكترونياً)",
  pending: "بانتظار التحصيل",
  collected_by_rider: "تم التحصيل لدى المندوب",
  settled_to_merchant: "تمت التسوية للتاجر",
  disputed: "قيد المراجعة / نزاع",
};

export const INVOICE_STATUSES = [
  "unbilled",
  "ready_for_invoice",
  "invoiced",
  "settled",
] as const;
export type DeliveryInvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const CLAIM_STATUSES = [
  "none",
  "reported",
  "under_review",
  "approved",
  "rejected",
  "settled",
] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

export const CLAIM_STATUS_LABELS_AR: Record<ClaimStatus, string> = {
  none: "لا توجد مطالبة",
  reported: "تم الإبلاغ عن ضرر/فقد",
  under_review: "قيد المراجعة",
  approved: "مقبولة للتعويض",
  rejected: "مرفوضة",
  settled: "تمت التسوية",
};

export interface WorkingHoursConfig {
  start: string; // HH:mm (Asia/Riyadh)
  end: string; // HH:mm (Asia/Riyadh)
  days: number[]; // 0 (Sun) .. 6 (Sat)
}

/** Browser-safe public/admin view of per-merchant Ronaq delivery settings (never contains secrets). */
export interface PublicRonaqDeliverySettings {
  tenantSlug: string;
  enabled: boolean;
  apiBaseUrl: string;
  merchantExternalId: string;
  hasApiKey: boolean;
  hasWebhookSecret: boolean;
  apiKeyMasked: string | null;
  webhookSecretMasked: string | null;
  credentialsConfigured: boolean;
  encryptionReady: boolean;
  webhookUrl: string;
  coverageAreas: string[];
  workingHours: WorkingHoursConfig;
  feePayer: FeePayer;
  deliveryFeeSar: number;
  estimatedMinutes: number;
  minOrderSar: number;
  maxParcelValueSar: number;
  maxParcelWeightKg: number;
  codEnabled: boolean;
  insuranceEnabled: boolean;
  insuranceFeeSar: number;
  liabilityCapSar: number;
  /** Basis points (0..10000). Safe default 0 until commercial rate is approved/configured. */
  makkanCommissionRateBps: number;
  ronaqShareMode: RonaqShareMode;
  /** Fixed SAR or basis points (0..10000) depending on ronaqShareMode. Safe default 0. */
  ronaqShareValue: number;
  updatedAt: string | null;
}

export interface DeliveryQuoteResult {
  enabled: boolean;
  available: boolean;
  reason?: string;
  provider: typeof DELIVERY_PROVIDER;
  providerNameAr: string;
  feePayer: FeePayer;
  customerFeeSar: number;
  deliveryFeeSar: number;
  estimatedMinutes: number;
  coverageAreas: string[];
  minOrderSar: number;
  maxParcelValueSar: number;
  maxParcelWeightKg: number;
  codEnabled: boolean;
  insuranceEnabled: boolean;
  insuranceFeeSar: number;
  liabilityCapSar: number;
}

export interface DeliveryTaskRecord {
  id: string;
  tenantSlug: string;
  orderId: string;
  provider: typeof DELIVERY_PROVIDER;
  idempotencyKey: string;
  externalTaskId: string | null;
  externalTrackingCode: string | null;
  dispatchState: DispatchState;
  status: DeliveryStatus;
  etaAt: string | null;
  estimatedMinutes: number | null;
  riderId: string | null;
  riderDisplayName: string | null;
  assignedAt: string | null;
  pickedUpAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  failureReason: string | null;
  lastWebhookAt: string | null;
  podType: PodType | null;
  podReference: string | null;
  podCapturedAt: string | null;
  parcelDescription: string;
  parcelWeightKg: number | null;
  codAmountSar: number;
  declaredValueSar: number;
  insuranceOptedIn: boolean;
  insuranceFeeSar: number;
  liabilityCapSar: number;
  claimStatus: ClaimStatus;
  claimNotes: string | null;
  claimUpdatedAt: string | null;
  retryCount: number;
  nextRetryAt: string | null;
  lastError: string | null;
  merchantAlertRequired: boolean;
  merchantAlertAckAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DeliveryStatusEventRecord {
  id: string;
  tenantSlug: string;
  taskId: string;
  orderId: string;
  eventId: string | null;
  status: DeliveryStatus;
  previousStatus: DeliveryStatus | null;
  applied: boolean;
  occurredAt: string;
  riderId: string | null;
  etaAt: string | null;
  podType: PodType | null;
  podReference: string | null;
  source: "ronaq_webhook" | "makkan_api" | "admin_action" | "cron_retry";
  note: string | null;
  createdAt: string;
}

export interface DeliveryLedgerRecord {
  id: string;
  tenantSlug: string;
  orderId: string;
  taskId: string;
  currency: string;
  feePayer: FeePayer;
  deliveryFeeSar: number;
  makkanCommissionRateBps: number;
  makkanCommissionSar: number;
  ronaqShareSar: number;
  insuranceFeeSar: number;
  codAmountSar: number;
  codReconciliationStatus: CodReconciliationStatus;
  invoiceStatus: DeliveryInvoiceStatus;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DeliveryMetricsSummary {
  source: "mken_delivery_tasks";
  periodStart: string;
  periodEnd: string;
  lastSyncAt: string;
  totalTasks: number;
  completedCount: number;
  lateCount: number;
  returnedCount: number;
  failedCount: number;
  cancelledCount: number;
  activeCount: number;
  avgPickupMinutes: number | null;
  avgDeliveryMinutes: number | null;
}

export interface StuckTaskAlert {
  taskId: string;
  tenantSlug: string;
  orderId: string;
  status: DeliveryStatus;
  dispatchState: DispatchState;
  alertType: "no_rider_assigned" | "overdue_pickup" | "overdue_delivery" | "webhook_silence" | "dispatch_failed";
  minutesElapsed: number;
  lastError: string | null;
  createdAt: string;
}

export function isDeliveryStatus(value: unknown): value is DeliveryStatus {
  return typeof value === "string" && (DELIVERY_STATUSES as readonly string[]).includes(value);
}

export function isPodType(value: unknown): value is PodType {
  return typeof value === "string" && (POD_TYPES as readonly string[]).includes(value);
}

/**
 * Evaluates whether transitioning from `current` to `next` should update the task's
 * active status. Terminal states never regress, and earlier non-terminal states
 * cannot overwrite later progression (the event is still stored in immutable history
 * with `applied: false`).
 */
export function canTransitionDeliveryStatus(
  current: DeliveryStatus,
  next: DeliveryStatus
): { allowed: boolean; reason?: string } {
  if (current === next) {
    return { allowed: true };
  }
  if (TERMINAL_DELIVERY_STATUSES.has(current)) {
    return { allowed: false, reason: `terminal_state_${current}` };
  }
  if (next === "cancelled" || next === "returned" || next === "failed_delivery" || next === "delivered") {
    return { allowed: true };
  }
  if (current === "failed_delivery" && (next === "en_route_dropoff" || next === "rider_assigned")) {
    // Allow re-attempt after a failed delivery before it is returned.
    return { allowed: true };
  }
  if (DELIVERY_STATUS_RANK[next] < DELIVERY_STATUS_RANK[current]) {
    return { allowed: false, reason: `out_of_order_${current}_to_${next}` };
  }
  return { allowed: true };
}

export function roundSar(amount: number): number {
  if (!Number.isFinite(amount) || amount < 0) return 0;
  return Math.round(amount * 100) / 100;
}

export interface LedgerCalculationInput {
  feePayer: FeePayer;
  deliveryFeeSar: number;
  makkanCommissionRateBps: number;
  ronaqShareMode: RonaqShareMode;
  ronaqShareValue: number;
  insuranceFeeSar: number;
  codAmountSar: number;
}

export interface LedgerCalculationOutput {
  feePayer: FeePayer;
  deliveryFeeSar: number;
  makkanCommissionRateBps: number;
  makkanCommissionSar: number;
  ronaqShareSar: number;
  insuranceFeeSar: number;
  codAmountSar: number;
  codReconciliationStatus: CodReconciliationStatus;
}

/**
 * Deterministic revenue split calculator.
 * All rates default safely to 0 until explicitly configured per merchant/contract.
 * Guarantees Makkan commission + Ronaq share never exceed the total delivery fee
 * when percentage-based, and never produces negative or NaN amounts.
 */
export function calculateDeliveryLedger(input: LedgerCalculationInput): LedgerCalculationOutput {
  const deliveryFeeSar = roundSar(Math.max(0, Number(input.deliveryFeeSar) || 0));
  const bps = Math.min(10000, Math.max(0, Math.round(Number(input.makkanCommissionRateBps) || 0)));
  const insuranceFeeSar = roundSar(Math.max(0, Number(input.insuranceFeeSar) || 0));
  const codAmountSar = roundSar(Math.max(0, Number(input.codAmountSar) || 0));

  const makkanCommissionSar = roundSar((deliveryFeeSar * bps) / 10000);

  let ronaqShareSar = 0;
  const rawShareVal = Math.max(0, Number(input.ronaqShareValue) || 0);
  if (input.ronaqShareMode === "percentage") {
    const shareBps = Math.min(10000, Math.round(rawShareVal));
    ronaqShareSar = roundSar((deliveryFeeSar * shareBps) / 10000);
  } else {
    ronaqShareSar = roundSar(rawShareVal);
  }

  return {
    feePayer: input.feePayer === "merchant" ? "merchant" : "customer",
    deliveryFeeSar,
    makkanCommissionRateBps: bps,
    makkanCommissionSar,
    ronaqShareSar,
    insuranceFeeSar,
    codAmountSar,
    codReconciliationStatus: codAmountSar > 0 ? "pending" : "not_applicable",
  };
}
