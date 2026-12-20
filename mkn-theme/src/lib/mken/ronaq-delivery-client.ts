import { createHmac, timingSafeEqual } from "node:crypto";
import {
  isDeliveryStatus,
  roundSar,
  type DeliveryStatus,
} from "@/lib/mken/ronaq-delivery-types";

/**
 * Signed, idempotent REST client for Ronaq Al-Khayal delivery operator API,
 * plus constant-time HMAC-SHA256 webhook signature verification.
 *
 * Isolation guarantee:
 * - Outbound payloads contain ONLY single-order delivery data (pickup, dropoff,
 *   parcel summary, COD amount, declared value/insurance flag).
 * - Never sends customer lists, cross-tenant data, or marketing fields.
 */

export interface RonaqAddressPoint {
  contact_name: string;
  phone: string;
  city: string;
  district: string;
  address: string;
  lat?: number | null;
  lng?: number | null;
  notes?: string;
}

export interface RonaqCreateTaskPayload {
  idempotency_key: string;
  external_order_ref: string;
  merchant_ref: string;
  pickup: RonaqAddressPoint;
  dropoff: RonaqAddressPoint;
  parcel: {
    description: string;
    weight_kg: number | null;
    declared_value_sar: number;
    insured: boolean;
    liability_cap_sar: number;
  };
  payment: {
    cod_amount_sar: number;
    currency: "SAR";
  };
  callback_url: string;
}

export interface RonaqCreateTaskResponse {
  ok: boolean;
  statusCode: number;
  taskId?: string;
  trackingCode?: string;
  status?: DeliveryStatus;
  etaAt?: string | null;
  estimatedMinutes?: number | null;
  retryable: boolean;
  error?: string;
}

export interface RonaqCancelTaskResponse {
  ok: boolean;
  statusCode: number;
  error?: string;
}

export interface RonaqClientConfig {
  apiBaseUrl: string;
  apiKey: string;
  webhookSecret: string;
  merchantExternalId: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function buildRonaqIdempotencyKey(tenantSlug: string, orderId: string): string {
  return `mken:${tenantSlug.trim().toLowerCase()}:${orderId.trim()}`;
}

export function computeRonaqHmacSignature(
  secret: string,
  timestampSeconds: string | number,
  rawBody: string
): string {
  const digest = createHmac("sha256", secret)
    .update(`${String(timestampSeconds)}.${rawBody}`, "utf8")
    .digest("hex");
  return `sha256=${digest}`;
}

export function verifyRonaqWebhookSignature(input: {
  rawBody: string;
  signatureHeader: string | null | undefined;
  timestampHeader: string | null | undefined;
  expectedSecret: string;
  nowMs?: number;
  maxSkewSeconds?: number;
}): { ok: boolean; status: number; error?: string } {
  const secret = (input.expectedSecret || "").trim();
  if (!secret) {
    return { ok: false, status: 503, error: "Webhook signing secret is not configured for tenant" };
  }

  const tsRaw = (input.timestampHeader || "").trim();
  const sigRaw = (input.signatureHeader || "").trim();
  if (!tsRaw || !sigRaw) {
    return { ok: false, status: 401, error: "Missing webhook signature or timestamp header" };
  }

  const tsNum = Number(tsRaw);
  if (!Number.isFinite(tsNum) || tsNum <= 0) {
    return { ok: false, status: 401, error: "Invalid webhook timestamp header" };
  }

  const nowSec = Math.floor((input.nowMs ?? Date.now()) / 1000);
  const maxSkew = input.maxSkewSeconds ?? 300;
  if (Math.abs(nowSec - tsNum) > maxSkew) {
    return { ok: false, status: 401, error: "Webhook timestamp outside allowed replay window" };
  }

  const expected = computeRonaqHmacSignature(secret, tsRaw, input.rawBody);
  const normalizedSig = sigRaw.startsWith("sha256=") ? sigRaw : `sha256=${sigRaw}`;

  const a = Buffer.from(normalizedSig, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, status: 401, error: "Invalid webhook signature" };
  }

  return { ok: true, status: 200 };
}

export async function createRonaqDeliveryTask(
  config: RonaqClientConfig,
  payload: RonaqCreateTaskPayload
): Promise<RonaqCreateTaskResponse> {
  const baseUrl = (config.apiBaseUrl || "").trim().replace(/\/+$/, "");
  if (!baseUrl) {
    return {
      ok: false,
      statusCode: 503,
      retryable: true,
      error: "رابط Ronaq API غير مهيّأ (apiBaseUrl)",
    };
  }
  if (!config.apiKey || !config.webhookSecret) {
    return {
      ok: false,
      statusCode: 503,
      retryable: true,
      error: "بيانات اعتماد Ronaq API غير مكتملة",
    };
  }

  const safePayload: RonaqCreateTaskPayload = {
    ...payload,
    parcel: {
      ...payload.parcel,
      declared_value_sar: roundSar(payload.parcel.declared_value_sar),
      liability_cap_sar: roundSar(payload.parcel.liability_cap_sar),
    },
    payment: {
      cod_amount_sar: roundSar(payload.payment.cod_amount_sar),
      currency: "SAR",
    },
  };

  const rawBody = JSON.stringify(safePayload);
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = computeRonaqHmacSignature(config.webhookSecret, timestamp, rawBody);
  const fetchFn = config.fetchImpl || fetch;

  try {
    const res = await fetchFn(`${baseUrl}/deliveries`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        "Idempotency-Key": safePayload.idempotency_key,
        "X-Makkan-Timestamp": String(timestamp),
        "X-Makkan-Signature": signature,
        "X-Makkan-Merchant-Ref": config.merchantExternalId,
      },
      body: rawBody,
      signal: AbortSignal.timeout(config.timeoutMs ?? 15000),
    });

    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      parsed = {};
    }

    if (!res.ok) {
      const retryable = res.status === 408 || res.status === 429 || res.status >= 500;
      const errMsg =
        typeof parsed.error === "string"
          ? parsed.error
          : typeof parsed.message === "string"
            ? parsed.message
            : `Ronaq API HTTP ${res.status}`;
      return { ok: false, statusCode: res.status, retryable, error: errMsg };
    }

    const taskId =
      typeof parsed.task_id === "string"
        ? parsed.task_id
        : typeof parsed.id === "string"
          ? parsed.id
          : "";
    if (!taskId) {
      return {
        ok: false,
        statusCode: 502,
        retryable: true,
        error: "استجابة Ronaq لا تحتوي على task_id",
      };
    }

    const status: DeliveryStatus = isDeliveryStatus(parsed.status) ? parsed.status : "created";
    const etaAt = typeof parsed.eta_at === "string" ? parsed.eta_at : null;
    const estimatedMinutes =
      typeof parsed.estimated_minutes === "number" && Number.isFinite(parsed.estimated_minutes)
        ? Math.round(parsed.estimated_minutes)
        : null;
    const trackingCode =
      typeof parsed.tracking_code === "string" ? parsed.tracking_code : undefined;

    return {
      ok: true,
      statusCode: res.status,
      taskId,
      trackingCode,
      status,
      etaAt,
      estimatedMinutes,
      retryable: false,
    };
  } catch (err) {
    return {
      ok: false,
      statusCode: 502,
      retryable: true,
      error: err instanceof Error ? err.message : "تعذّر الاتصال بخوادم رونق",
    };
  }
}

export async function cancelRonaqDeliveryTask(
  config: RonaqClientConfig,
  externalTaskId: string,
  reason: string,
  requestedBy: "merchant" | "makkan_ops"
): Promise<RonaqCancelTaskResponse> {
  const baseUrl = (config.apiBaseUrl || "").trim().replace(/\/+$/, "");
  if (!baseUrl || !config.apiKey || !config.webhookSecret) {
    return { ok: false, statusCode: 503, error: "إعدادات اتصال رونق غير مكتملة" };
  }

  const rawBody = JSON.stringify({
    reason: reason || "cancelled",
    requested_by: requestedBy,
  });
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = computeRonaqHmacSignature(config.webhookSecret, timestamp, rawBody);
  const fetchFn = config.fetchImpl || fetch;

  try {
    const res = await fetchFn(`${baseUrl}/deliveries/${encodeURIComponent(externalTaskId)}/cancel`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-Makkan-Timestamp": String(timestamp),
        "X-Makkan-Signature": signature,
        "X-Makkan-Merchant-Ref": config.merchantExternalId,
      },
      body: rawBody,
      signal: AbortSignal.timeout(config.timeoutMs ?? 15000),
    });

    if (!res.ok) {
      return { ok: false, statusCode: res.status, error: `Ronaq cancel HTTP ${res.status}` };
    }
    return { ok: true, statusCode: res.status };
  } catch (err) {
    return {
      ok: false,
      statusCode: 502,
      error: err instanceof Error ? err.message : "تعذّر إلغاء المهمة لدى رونق",
    };
  }
}
