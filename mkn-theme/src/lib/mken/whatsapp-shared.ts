/**
 * Client-safe WhatsApp types, labels, and URL helpers.
 * Kept separate from `@/lib/mken/whatsapp` so client components (such as
 * `/admin/messages`) never pull server-only crypto/DB modules into the browser bundle.
 */

export const WHATSAPP_STATUSES = ["success", "failed", "received", "pending"] as const;
export type WhatsappStatus = (typeof WHATSAPP_STATUSES)[number];

export const EVENT_LABELS: Record<string, string> = {
  confirmation: "تأكيد الحجز",
  reminder: "تذكير موعد",
  cancellation: "إلغاء الحجز",
  reschedule: "تعديل موعد",
  subscription_reminder: "تذكير اشتراك",
  subscription_expired: "انتهاء اشتراك",
  test: "رسالة تجريبية",
  inbound: "رسالة واردة",
  chatbot_reply: "رد المساعد الذكي",
  crm_reply: "رد مباشر (CRM)",
  marketing_campaign: "حملة تسويقية",
  review_request: "طلب تقييم بعد الزيارة",
  review_followup: "متابعة تقييم",
};

export const PROVIDER_LABELS: Record<string, string> = {
  ultramsg: "UltraMsg",
  twilio: "Twilio",
  custom: "n8n / Webhook",
  whatsapp_business: "WhatsApp Business",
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
}

export interface WhatsappStats {
  total: number;
  inbound: number;
  outbound: number;
  success: number;
  failed: number;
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

export interface WhatsappApiPublic {
  enabled: boolean;
  provider: WhatsappProvider;
  url: string;
  instanceId: string;
  phoneNumberId: string;
  accountSid: string;
  fromNumber: string;
  templateName: string;
  languageCode: string;
  sendConfirmation: boolean;
  sendReminder: boolean;
  tokenSet: boolean;
  gateway: WhatsappGatewayPublic;
  inboundWebhookUrl: string;
  n8nWebhookExample: string;
  templates: { confirmation: string; reminder: string };
}

export function inboundWebhookUrl(slug: string): string {
  return `https://www.mken.live/api/whatsapp-webhook?tenant=${encodeURIComponent(slug)}`;
}

export function n8nWebhookExample(slug: string): string {
  return `https://YOUR-N8N-DOMAIN/webhook/mken-whatsapp?tenant=${encodeURIComponent(slug)}`;
}
