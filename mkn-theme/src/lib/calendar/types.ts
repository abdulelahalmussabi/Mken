export type CalendarDayKey =
  | "sunday"
  | "monday"
  | "tuesday"
  | "wednesday"
  | "thursday"
  | "friday"
  | "saturday";

export interface TimeShift {
  start: string; // "HH:MM"
  end: string;   // "HH:MM" (may be <= start for overnight Ramadan shifts, e.g. "21:00"-"02:00")
}

export interface DaySchedule {
  closed?: boolean;
  shifts?: TimeShift[];
  breaks?: TimeShift[];
}

export type WeeklyWorkingHours = Partial<Record<CalendarDayKey, DaySchedule>>;

export type CalendarAppointmentStatus =
  | "booked"
  | "confirmed"
  | "completed"
  | "cancelled"
  | "no_show";

export type CalendarAppointmentSource = "merchant" | "customer";

export type ResourceBookingUnit = "slot" | "nightly";

export type LodgingType =
  | "unset"
  | "private_hospitality"
  | "hospitality_facility"
  | "hotel";

export const LODGING_TYPE_LABELS_AR: Record<LodgingType, string> = {
  unset: "غير محدد",
  private_hospitality: "إيواء خاص",
  hospitality_facility: "مرفق ضيافة سياحية (شقق مخدومة، منتجع)",
  hotel: "فندق",
};

export const LODGING_TYPE_LABELS_EN: Record<LodgingType, string> = {
  unset: "Unset",
  private_hospitality: "Private Hospitality",
  hospitality_facility: "Tourism Hospitality Facility (Serviced Apartments / Resort)",
  hotel: "Hotel",
};

export const PRIVATE_HOSPITALITY_BOOKING_NOTE_AR = "الحجز متاح عبر المنصات المرخّصة";

export interface NightlyHospitalityPolicies {
  cancellationPolicyAr: string;
  cancellationPolicyEn: string;
  checkinTime: string;
  checkoutTime: string;
  checkinTimeAr: string;
  checkinTimeEn: string;
  checkoutTimeAr: string;
  checkoutTimeEn: string;
}

export interface NightlyHospitalitySettings {
  vatRegistered: boolean;
  pricesIncludeVat: boolean;
  cancellationPolicyAr: string;
  cancellationPolicyEn: string;
  checkinTime: string;
  checkoutTime: string;
}

export interface NightlyBookingConfirmationSummary {
  bookingId: string;
  source: "direct" | "referral";
  referralCode: string | null;
  tradeNameAr: string;
  tradeNameEn: string;
  unitName: string;
  licenseNumber: string | null;
  classificationAr: string;
  classificationEn: string;
  checkinDate: string;
  checkoutDate: string;
  nights: number;
  currency: string;
  vatRegistered: boolean;
  pricesIncludeVat: boolean;
  vatRate: number;
  vatPercent: number;
  subtotal: number | null;
  vatAmount: number | null;
  totalInclVat: number | null;
  policies: NightlyHospitalityPolicies;
}

export type SpecialHoursKind = "closed" | "ramadan" | "holiday" | "seasonal" | "special";

export type CalendarPaymentKind = "deposit" | "full" | "balance" | "refund";
export type CalendarPaymentMethod =
  | "pay_at_venue"
  | "cash"
  | "card"
  | "mada"
  | "apple_pay"
  | "moyasar"
  | "bank_transfer";
export type CancellationPolicy = "refundable" | "non_refundable" | "partial";

export type RefundStatus =
  | "none"
  | "pending_refund"
  | "refunded"
  | "non_refundable"
  | "partial_refund_pending";

export type CalendarPaymentStatus =
  | "pending"
  | "paid"
  | "failed"
  | "refunded"
  | "waived"
  | "pending_refund"
  | "partial_refund_pending"
  | "non_refundable";

export type CalendarReminderType =
  | "confirmation"
  | "24h_before"
  | "2h_before"
  | "rescheduled"
  | "cancelled";

export type RecurringFrequency = "daily" | "weekly" | "biweekly" | "monthly";

export interface CalendarBranch {
  id: string;
  tenantId: string;
  name: string;
  address?: string | null;
  phone?: string | null;
  timezone: string;
  workingHours: WeeklyWorkingHours;
  isDefault: boolean;
  isActive: boolean;
}

export interface CalendarStaff {
  id: string;
  tenantId: string;
  branchId?: string | null;
  name: string;
  role: string;
  phone?: string | null;
  avatarUrl?: string | null;
  color: string;
  workingHours: WeeklyWorkingHours;
  commissionRate: number;
  serviceIds: string[];
  isActive: boolean;
}

export interface CalendarService {
  id: string;
  tenantId: string;
  name: string;
  description?: string | null;
  category: string;
  durationMinutes: number;
  bufferMinutes: number;
  price: number;
  depositAmount: number;
  cancellationPolicy: CancellationPolicy;
  partialRefundPercent: number;
  currency: string;
  staffRequired: boolean;
  resourceTypeRequired?: string | null;
  isActive: boolean;
}

export interface CalendarResource {
  id: string;
  tenantId: string;
  branchId?: string | null;
  name: string;
  resourceType: string; // chair, room, bed, washer, dryer, suite
  bookingUnit: ResourceBookingUnit;
  capacity: number;
  workingHours?: WeeklyWorkingHours | null;
  metadata?: Record<string, unknown>;
  isActive: boolean;
}

export interface CalendarSpecialHours {
  id: string;
  tenantId: string;
  branchId?: string | null;
  staffId?: string | null;
  resourceId?: string | null;
  dateFrom: string; // YYYY-MM-DD
  dateTo: string;   // YYYY-MM-DD
  isClosed: boolean;
  shifts: TimeShift[];
  breaks?: TimeShift[];
  label?: string | null;
  kind: SpecialHoursKind;
}

export interface CalendarCustomer {
  id: string;
  tenantId: string;
  email: string;
  name: string;
  phone?: string | null;
  notes?: string | null;
  noShowCount: number;
  totalBookings: number;
  whatsappOptIn: boolean;
  marketingOptIn: boolean;
  pdplConsentAt?: string | null;
  optedOutAt?: string | null;
  createdAt?: string | null;
}

export interface CalendarAppointment {
  id: string;
  tenantId: string;
  branchId?: string | null;
  staffId?: string | null;
  resourceId?: string | null;
  serviceId?: string | null;
  customerId?: string | null;
  customerEmail: string;
  startAt: string;      // ISO UTC
  endAt: string;        // ISO UTC
  bufferEndAt: string;  // ISO UTC (endAt + bufferMinutes)
  status: CalendarAppointmentStatus;
  source: CalendarAppointmentSource;
  notes?: string | null;
  cancellationReason?: string | null;
  deletedAt?: string | null;
  deletedByActor?: string | null;
  refundStatus: RefundStatus;
  recurringRuleId?: string | null;
  priceSnapshot: number;
  depositAmount: number;
  idempotencyKey?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  // Optional hydrated fields for UI convenience
  branchName?: string | null;
  staffName?: string | null;
  resourceName?: string | null;
  serviceName?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  paymentStatus?: CalendarPaymentStatus | null;
  cancellationPolicy?: CancellationPolicy | null;
}

export interface CalendarAuditLog {
  id: string;
  tenantId: string;
  appointmentId: string;
  actorType: "customer" | "merchant" | "system";
  actorId: string;
  action: "created" | "edited" | "rescheduled" | "cancelled" | "deleted" | "status_changed";
  reason?: string | null;
  oldValues: Record<string, unknown>;
  newValues: Record<string, unknown>;
  createdAt: string;
}

export interface CalendarSlotHold {
  id: string;
  tenantId: string;
  branchId?: string | null;
  staffId?: string | null;
  resourceId?: string | null;
  serviceId?: string | null;
  startAt: string;
  endAt: string;
  bufferEndAt: string;
  holdToken: string;
  expiresAt: string;
  releasedAt?: string | null;
}

export interface AvailableSlot {
  startAt: string;
  endAt: string;
  bufferEndAt: string;
  time: string;      // "HH:MM" in branch timezone
  label: string;     // Arabic readable label e.g. "04:00 مساءً"
  staffId: string | null;
  staffName: string | null;
  resourceId: string | null;
  resourceName: string | null;
  availableStaffIds: string[];
  availableResourceIds: string[];
}

export interface CalendarPayment {
  id: string;
  tenantId: string;
  appointmentId: string;
  paymentKind: CalendarPaymentKind;
  amount: number;
  currency: string;
  method: CalendarPaymentMethod;
  status: CalendarPaymentStatus;
  gatewayProvider?: string | null;
  gatewayPaymentId?: string | null;
  paidAt?: string | null;
}

export interface CalendarInvoice {
  id: string;
  tenantId: string;
  appointmentId?: string | null;
  customerId?: string | null;
  invoiceNumber: string;
  subtotal: number;
  vatRate: number;
  vatAmount: number;
  discountAmount: number;
  totalAmount: number;
  currency: string;
  status: "draft" | "issued" | "paid" | "void";
  zatcaUuid: string;
  zatcaQrTlv?: string | null;
  zatcaStatus: string;
  sellerName?: string | null;
  vatNumber?: string | null;
  issuedAt?: string | null;
}

export interface CalendarBookingMetrics {
  tenantId: string;
  source: string;
  period: {
    days: number;
    from: string;
    to: string;
  };
  lastSyncAt: string | null;
  calculatedAt: string;
  totals: {
    appointments: number;
    booked: number;
    confirmed: number;
    completed: number;
    cancelled: number;
    noShow: number;
    nightlyBookings: number;
    activeHolds: number;
    icalConflicts: number;
  };
  rates: {
    noShowRatePercent: number;
    cancellationRatePercent: number;
    completionRatePercent: number;
  };
}
