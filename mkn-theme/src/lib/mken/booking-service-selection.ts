/**
 * Pure booking-modal service selection & form validation rules shared between
 * StorefrontFrame and unit tests.
 */

import { isValidYmdDate } from "@/lib/i18n/date-display";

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

export interface BookingModalValidationInput<
  T extends SelectableBookingService = SelectableBookingService,
> {
  services: readonly T[];
  selectedService: T | null | undefined;
  customerName: string;
  customerPhone: string;
  date: string;
  time: string;
  closed: boolean;
  locale?: "ar" | "en";
}

export interface BookingModalValidationResult<
  T extends SelectableBookingService = SelectableBookingService,
> {
  valid: boolean;
  service: T | null;
  error?: string;
  reason?: "service" | "name" | "phone" | "date" | "time" | "closed";
}

/**
 * Validates the storefront booking modal fields against the same rules
 * enforced server-side in createPublicAppointment.
 */
export function validateBookingModalForm<T extends SelectableBookingService>(
  input: BookingModalValidationInput<T>
): BookingModalValidationResult<T> {
  const locale = input.locale ?? "ar";

  if (input.closed) {
    return {
      valid: false,
      service: null,
      reason: "closed",
      error: locale === "en" ? "This day is closed for bookings" : "هذا اليوم مغلق للحجز",
    };
  }

  const serviceCheck = validateBookingServiceSelection(
    input.services,
    input.selectedService,
    locale
  );
  if (!serviceCheck.ok) {
    return {
      valid: false,
      service: null,
      reason: "service",
      error: serviceCheck.error,
    };
  }

  const trimmedName = (input.customerName || "").trim();
  if (trimmedName.length < 2) {
    return {
      valid: false,
      service: serviceCheck.service,
      reason: "name",
      error: locale === "en" ? "Please enter a valid name" : "الاسم غير صالح",
    };
  }

  const phoneDigits = (input.customerPhone || "").trim().replace(/\D/g, "");
  if (phoneDigits.length < 8 || phoneDigits.length > 15) {
    return {
      valid: false,
      service: serviceCheck.service,
      reason: "phone",
      error: locale === "en" ? "Please enter a valid phone number" : "رقم الجوال غير صالح",
    };
  }

  const trimmedDate = (input.date || "").trim();
  if (!isValidYmdDate(trimmedDate)) {
    return {
      valid: false,
      service: serviceCheck.service,
      reason: "date",
      error: locale === "en" ? "Please select a valid booking date" : "تاريخ الحجز غير صالح",
    };
  }

  const trimmedTime = (input.time || "").trim();
  if (!/^\d{2}:\d{2}/.test(trimmedTime)) {
    return {
      valid: false,
      service: serviceCheck.service,
      reason: "time",
      error: locale === "en" ? "Please select a booking time" : "وقت الحجز غير صالح",
    };
  }

  return {
    valid: true,
    service: serviceCheck.service,
  };
}
