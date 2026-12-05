import type { Message, Order, OrderStatus } from "@/types/database";

const ORDER_STATUSES = new Set<OrderStatus>(["pending", "in_progress", "completed", "cancelled"]);

export const LEGACY_MERCHANT_STORAGE_KEYS = ["mkn_orders", "mkn_messages", "mkn_user"] as const;

export function ordersStorageKey(userId: string): string {
  return `mkn_orders:${userId}`;
}

export function messagesStorageKey(userId: string): string {
  return `mkn_messages:${userId}`;
}

export function purgeLegacyMerchantStorage(): void {
  if (typeof window === "undefined") return;
  try {
    for (const key of LEGACY_MERCHANT_STORAGE_KEYS) localStorage.removeItem(key);
  } catch {
    // Ignore private-mode storage failures.
  }
}

function asStatus(value: unknown): OrderStatus {
  const status = String(value || "");
  return ORDER_STATUSES.has(status as OrderStatus) ? (status as OrderStatus) : "pending";
}

export function mapOrderRow(row: Record<string, unknown> | null | undefined): Order | null {
  if (!row) return null;
  const id = String(row.id || "").trim();
  const userId = String(row.user_id || "").trim();
  const storeName = String(row.store_name || "").trim();
  const mapsUrl = String(row.maps_url || "").trim();
  if (!id || !userId || !storeName || !mapsUrl) return null;
  return {
    id,
    user_id: userId,
    store_name: storeName,
    maps_url: mapsUrl,
    notes: row.notes == null ? "" : String(row.notes),
    status: asStatus(row.status),
    created_at: String(row.created_at || new Date().toISOString()),
    user_name: row.user_name == null ? undefined : String(row.user_name),
  };
}

export function senderLabel(senderId: string, viewerId: string, viewerName: string): string {
  if (senderId && senderId === viewerId) return viewerName.trim() || "أنت";
  return "فريق مكّن";
}

export function mapMessageRow(
  row: Record<string, unknown> | null | undefined,
  viewerId: string,
  viewerName: string
): Message | null {
  if (!row) return null;
  const id = String(row.id || "").trim();
  const orderId = String(row.order_id || "").trim();
  const senderId = String(row.sender_id || "").trim();
  const content = String(row.content || "").trim();
  if (!id || !orderId || !senderId || !content) return null;
  return {
    id,
    order_id: orderId,
    sender_id: senderId,
    sender_name: senderLabel(senderId, viewerId, viewerName),
    content,
    created_at: String(row.created_at || new Date().toISOString()),
  };
}

export function groupMessages(rows: Message[]): Record<string, Message[]> {
  const grouped: Record<string, Message[]> = {};
  for (const row of rows) {
    const bucket = grouped[row.order_id] || [];
    bucket.push(row);
    grouped[row.order_id] = bucket;
  }
  return grouped;
}

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export type OwnedTenantLink = { slug: string; name: string };

/** Public columns only. Never map tokens or admin passwords from mken_saas_clients. */
export function mapOwnedTenant(row: {
  tenant_slug?: string | null;
  slug?: string | null;
  business_name?: string | null;
  name?: string | null;
} | null | undefined): OwnedTenantLink | null {
  if (!row) return null;
  const slug = String(row.tenant_slug || row.slug || "").trim().toLowerCase();
  if (!SLUG_PATTERN.test(slug) || slug.length < 2 || slug.length > 50) return null;
  const name = String(row.business_name || row.name || slug).trim() || slug;
  return { slug, name };
}

export function readJsonStorage<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeJsonStorage(key: string, value: unknown): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota and private-mode failures. Supabase remains the source of truth.
  }
}
