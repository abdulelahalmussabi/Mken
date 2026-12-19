import type { Locale, TenantLocaleTranslation, TenantTranslations } from "./config";

function nonEmpty(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const t = value.trim();
  return t.length > 0 ? t : undefined;
}

/**
 * Resolves merchant-entered content for the active locale.
 * - Never machine-translates merchant content.
 * - Uses manual per-language override only when the merchant explicitly provided one.
 * - Falls back verbatim to the merchant's primary entered text.
 */
export function resolveMerchantText(
  primary: string | undefined | null,
  locale: Locale,
  override?: string | undefined | null
): string {
  if (locale !== "ar") {
    const manual = nonEmpty(override);
    if (manual) return manual;
  }
  return primary ?? "";
}

export function getTenantTranslationEntry(
  translations: TenantTranslations | undefined | null,
  locale: Locale
): TenantLocaleTranslation | undefined {
  if (!translations || locale === "ar") return undefined;
  return translations[locale];
}

export function resolveMerchantServiceText(
  service: { id: string; name: string; description?: string },
  locale: Locale,
  translations?: TenantTranslations | null
): { name: string; description: string } {
  const entry = getTenantTranslationEntry(translations, locale);
  const svc = entry?.services?.[service.id];
  return {
    name: resolveMerchantText(service.name, locale, svc?.name),
    description: resolveMerchantText(service.description, locale, svc?.description),
  };
}

export function sanitizeTenantTranslations(raw: unknown): TenantTranslations | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const enRaw = obj.en;
  if (!enRaw || typeof enRaw !== "object" || Array.isArray(enRaw)) return undefined;
  const enObj = enRaw as Record<string, unknown>;
  const en: TenantLocaleTranslation = {};
  const name = nonEmpty(enObj.name);
  const tagline = nonEmpty(enObj.tagline);
  const subtitle = nonEmpty(enObj.subtitle);
  const description = nonEmpty(enObj.description);
  if (name) en.name = name.slice(0, 140);
  if (tagline) en.tagline = tagline.slice(0, 200);
  if (subtitle) en.subtitle = subtitle.slice(0, 260);
  if (description) en.description = description.slice(0, 600);

  if (enObj.services && typeof enObj.services === "object" && !Array.isArray(enObj.services)) {
    const servicesOut: Record<string, { name?: string; description?: string }> = {};
    for (const [svcId, svcVal] of Object.entries(enObj.services as Record<string, unknown>)) {
      if (!svcVal || typeof svcVal !== "object" || Array.isArray(svcVal)) continue;
      const s = svcVal as Record<string, unknown>;
      const sName = nonEmpty(s.name);
      const sDesc = nonEmpty(s.description);
      if (sName || sDesc) {
        servicesOut[svcId] = {
          ...(sName ? { name: sName.slice(0, 140) } : {}),
          ...(sDesc ? { description: sDesc.slice(0, 500) } : {}),
        };
      }
    }
    if (Object.keys(servicesOut).length > 0) {
      en.services = servicesOut;
    }
  }

  if (Object.keys(en).length === 0) return undefined;
  return { en };
}
