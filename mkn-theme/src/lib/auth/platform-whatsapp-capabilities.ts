/**
 * Client-safe capability definitions for Mken's own platform WhatsApp channel.
 * Must not import server-only modules.
 */

export const PLATFORM_WA_CAPABILITIES = [
  "platform_wa.read",
  "platform_wa.reply",
  "platform_wa.template",
  "platform_wa.campaign_draft",
] as const;

export type PlatformWaCapability = (typeof PLATFORM_WA_CAPABILITIES)[number];

/**
 * Super-admin-only capability. Never grantable to an operator account.
 */
export const PLATFORM_WA_CAMPAIGN_APPROVE = "platform_wa.campaign_approve" as const;

export type PlatformWaAnyCapability =
  | PlatformWaCapability
  | typeof PLATFORM_WA_CAMPAIGN_APPROVE;

const GRANTABLE_SET = new Set<string>(PLATFORM_WA_CAPABILITIES);

export function isGrantablePlatformWaCapability(value: unknown): value is PlatformWaCapability {
  return typeof value === "string" && GRANTABLE_SET.has(value);
}

export function isPlatformWaCapability(value: unknown): value is PlatformWaAnyCapability {
  return value === PLATFORM_WA_CAMPAIGN_APPROVE || isGrantablePlatformWaCapability(value);
}
