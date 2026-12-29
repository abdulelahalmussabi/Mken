/**
 * Pure booking-modal service selection rules shared between StorefrontFrame
 * and unit tests.
 */

export interface SelectableBookingService {
  id: string;
  name: string;
  price?: string;
}

export type ServiceSelectorMode = "none" | "single" | "select";

export function getServiceSelectorMode(
  services: readonly SelectableBookingService[]
): ServiceSelectorMode {
  if (services.length > 1) return "select";
  if (services.length === 1) return "single";
  return "none";
}

/**
 * Determines which service is selected when opening the storefront booking modal:
 * - If opened from a specific service card (`requested` provided), preselect it.
 * - If opened from a generic CTA (`requested` omitted/null):
 *   - 0 services -> null
 *   - 1 service -> auto-select that single service
 *   - >1 services -> null (no silent default; user must choose explicitly)
 */
export function resolveInitialBookingService<T extends SelectableBookingService>(
  services: readonly T[],
  requested?: T | null
): T | null {
  if (requested) {
    const matched = services.find((item) => item.id === requested.id);
    return matched || requested;
  }
  if (services.length === 1) {
    return services[0];
  }
  return null;
}

export function isServiceSelectionRequired(
  services: readonly SelectableBookingService[]
): boolean {
  return services.length > 1;
}

export function validateBookingServiceSelection<T extends SelectableBookingService>(
  services: readonly T[],
  selected: T | null | undefined,
  locale: "ar" | "en" = "ar"
): { ok: boolean; service: T | null; error?: string } {
  if (services.length === 0) {
    return { ok: true, service: selected || null };
  }
  if (services.length === 1) {
    return { ok: true, service: selected || services[0] };
  }
  if (!selected) {
    return {
      ok: false,
      service: null,
      error: locale === "en" ? "Please select a service" : "يرجى اختيار الخدمة",
    };
  }
  return { ok: true, service: selected };
}
