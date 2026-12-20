/**
 * Client-safe WhatsApp types, labels, and URL helpers.
 * Kept separate from `@/lib/mken/whatsapp` so client components (such as
 * `/admin/messages`) never pull server-only crypto/DB modules into the browser bundle.
 */

export const WHATSAPP_STATUSES = ["success", "failed", "received", "pending", "queued"] as const;
export type WhatsappStatus = (typeof WHATSAPP_STATUSES)[number];

export const WHATSAPP_CONNECTION_STATES = [
  "not_connected",
  "pending_verification",
  "connected",
  "token_expiring",
  "disconnected",
] as const;
export type WhatsappConnectionState = (typeof WHATSAPP_CONNECTION_STATES)[number];

export const CONNECTION_STATE_LABELS: Record<WhatsappConnectionState, string> = {
  not_connected: "غير مربوط",
  pending_verification: "بانتظار التحقق",
  connected: "متصل ومفعّل",
  token_expiring: "التوكن قارب على الانتهاء",
  disconnected: "مفصول / التوكن منتهٍ",
};

export const WHATSAPP_COST_PAYERS = ["merchant_direct_meta", "platform_billed_unpriced"] as const;
export type WhatsappCostPayer = (typeof WHATSAPP_COST_PAYERS)[number];

export const COST_PAYER_LABELS: Record<WhatsappCostPayer, string> = {
  merchant_direct_meta: "التاجر يدفع تكاليف محادثات ميتا مباشرة (بطاقة التاجر في Meta Business)",
  platform_billed_unpriced: "تمرير عبر المنصة (بانتظار اعتماد تسعيرة مكّن الرسمية)",
};

export const EVENT_LABELS: Record<string, string> = {
  confirmation: "تأكيد الحجز",
  order_confirmation: "تأكيد الطلب",
  reminder: "تذكير موعد",
  cancellation: "إلغاء الحجز",
  reschedule: "تعديل موعد",
  subscription_reminder: "تذكير اشتراك (B2B)",
  subscription_expired: "انتهاء اشتراك (B2B)",
  trial_reminder: "تذكير تجربة (B2B)",
  license_confirmation: "تفعيل ترخيص (B2B)",
  platform_b2b: "إشعار منصة مكّن (B2B)",
  queue_notification: "إشعار طابور الانتظار",
  test: "رسالة تجريبية",
  inbound: "رسالة واردة",
  chatbot_reply: "رد المساعد الذكي",
  crm_reply: "رد مباشر (CRM)",
  marketing_campaign: "حملة تسويقية",
  review_request: "طلب تقييم بعد الزيارة",
  review_followup: "متابعة تقييم",
  opt_out_ack: "تأكيد إيقاف الرسائل",
  opt_in_ack: "تأكيد إعادة التفعيل",
};

export const PROVIDER_LABELS: Record<string, string> = {
  ultramsg: "UltraMsg",
  twilio: "Twilio",
  custom: "n8n / Webhook",
  whatsapp_business: "WhatsApp Business (Meta Cloud API)",
};

export interface WhatsappLog {
  id: string;
  tenantSlug: string;
  phone: string;
  body: string;
  provider: string;
  status: string;
  errorMessage: string;
  eventType: string;
  appointmentId: string | null;
  createdAt: string | null;
  retryCount: number;
  inbound: boolean;
  metaMessageId?: string | null;
  deliveryStatus?: string | null;
  pricingCategory?: string | null;
  templateName?: string | null;
}

export interface WhatsappStats {
  total: number;
  inbound: number;
  outbound: number;
  success: number;
  failed: number;
  queued?: number;
}

export const WHATSAPP_PROVIDERS = ["none", "ultramsg", "whatsapp_business", "twilio", "custom"] as const;
export type WhatsappProvider = (typeof WHATSAPP_PROVIDERS)[number];

export const GATEWAY_PROVIDERS = ["", "ultramsg", "twilio"] as const;
export type GatewayProvider = (typeof GATEWAY_PROVIDERS)[number];

export interface WhatsappGatewayPublic {
  provider: GatewayProvider;
  instanceId: string;
  accountSid: string;
  fromNumber: string;
  tokenSet: boolean;
}

export interface WhatsappMetaAssets {
  wabaId: string;
  phoneNumberId: string;
  displayPhoneNumber: string;
  metaPageId: string;
  instagramAccountId: string;
}

export interface WhatsappApiPublic {
  enabled: boolean;
  provider: WhatsappProvider;
  url: string;
  instanceId: string;
  phoneNumberId: string;
  wabaId: string;
  displayPhoneNumber: string;
  metaPageId: string;
  instagramAccountId: string;
  accountSid: string;
  fromNumber: string;
  templateName: string;
  languageCode: string;
  sendConfirmation: boolean;
  sendReminder: boolean;
  tokenSet: boolean;
  webhookSecretSet: boolean;
  connectionState: WhatsappConnectionState;
  tokenExpiresAt: string | null;
  tokenRotatedAt: string | null;
  grantedScopes: string[];
  qualityRating: string | null;
  messagingLimitTier: string | null;
  verifiedName: string | null;
  lastHealthCheckAt: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  costPayer: WhatsappCostPayer;
  emailFallbackEnabled: boolean;
  alertEmail: string;
  embeddedSignupAvailable: boolean;
  queuedCount: number;
  gateway: WhatsappGatewayPublic;
  inboundWebhookUrl: string;
  n8nWebhookExample: string;
  templates: { confirmation: string; reminder: string };
}

export interface WhatsappTemplateRecord {
  id: string;
  tenantSlug: string;
  name: string;
  language: string;
  category: "UTILITY" | "MARKETING" | "AUTHENTICATION";
  status: "APPROVED" | "PENDING" | "REJECTED" | "PAUSED" | "DISABLED";
  bodyText: string;
  metaTemplateId?: string | null;
  rejectionReason?: string | null;
  lastSyncedAt?: string | null;
}

export interface WhatsappContactThread {
  phone: string;
  displayName: string;
  email: string;
  tags: string[];
  notes: string;
  lastInboundAt: string | null;
  lastOutboundAt: string | null;
  lastMessageAt: string | null;
  lastMessagePreview: string;
  unreadCount: number;
  optedOut: boolean;
  withinServiceWindow: boolean;
  windowExpiresAt: string | null;
}

export interface WhatsappOutboxItem {
  id: string;
  tenantSlug: string;
  phone: string;
  customerEmail: string | null;
  eventType: string;
  body: string;
  templateName: string | null;
  status: "queued" | "sent" | "failed" | "cancelled_opt_out" | "email_fallback_sent";
  queueReason: "disconnected" | "token_expired" | "cst_window" | "transient_error";
  retryCount: number;
  errorMessage: string | null;
  createdAt: string | null;
}

export interface WhatsappUsageSummary {
  tenantSlug: string;
  periodStart: string;
  periodEnd: string;
  source: "meta_webhook_pricing" | "outbound_log_fallback" | "no_data";
  lastSyncedAt: string | null;
  costPayer: WhatsappCostPayer;
  pricingNote: string;
  totals: {
    inbound: number;
    outbound: number;
    billableConversations: number;
    byCategory: {
      service: number;
      utility: number;
      marketing: number;
      authentication: number;
      unknown: number;
    };
  };
  queuedCount: number;
}

export function inboundWebhookUrl(slug: string): string {
  return `https://www.mken.live/api/whatsapp-webhook?tenant=${encodeURIComponent(slug)}`;
}

export function n8nWebhookExample(slug: string): string {
  return `https://YOUR-N8N-DOMAIN/webhook/mken-whatsapp?tenant=${encodeURIComponent(slug)}`;
}
