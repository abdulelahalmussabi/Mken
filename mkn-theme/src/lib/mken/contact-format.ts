/**
 * Pure formatters for merchant customer export and Google Contacts sync.
 * No database, no tokens, safe to import from client components.
 */

export const CONTACTS_GROUP_NAME = "عملاء مكّن";

export const CONTACTS_CONSENT_TEXT =
  "بموافقتك، تُرسل أسماء عملائك وأرقام جوالاتهم إلى حسابك أنت في جهات اتصال جوجل حتى تظهر كمعرّف متصل على هاتفك. لا تبيع مكّن هذه البيانات ولا تشاركها مع أي طرف آخر غير جوجل لتنفيذ هذه المزامنة. يمكنك إيقاف المزامنة أو فصل الربط في أي وقت؛ الفصل يلغي تصريح الوصول ولا يحذف جهات الاتصال من جوجل. تخضع هذه المعالجة لنظام حماية البيانات الشخصية (PDPL) في المملكة.";

export const CONTACTS_IMPORT_HELP =
  "لاستيراد الملف في جهات اتصال جوجل: افتح contacts.google.com ثم استيراد واختر ملف CSV. على الآيفون: افتح ملف vCard من تطبيق الملفات واختر إضافة كل جهات الاتصال. بعد مزامنة الهاتف مع حساب جوجل أو مع ملف vCard تظهر الأسماء العربية وأرقام +966 كمعرّف متصل. «الجدد منذ آخر تصدير» يُخرج من أُضيف بعد آخر تنزيل ناجح؛ إن لم يُصدَّر من قبل يُنزَّل الكل.";

export interface ExportCustomer {
  id?: string;
  tenantSlug: string;
  name: string;
  phone: string;
  email?: string;
  address?: string;
  createdAt?: string | null;
  resourceName?: string | null;
}

export interface ContactsSyncPublicStatus {
  migrationApplied: boolean;
  enabled: boolean;
  connected: boolean;
  status: string;
  lastSyncAt: string | null;
  lastExportAt: string | null;
  lastError: string | null;
  consentAcceptedAt: string | null;
  recentErrors: { at: string; customerId: string | null; message: string }[];
  customerCount: number;
  syncedCount: number;
  stale: boolean;
  message?: string;
}

/** A sync left on `running` longer than the function can still be alive. */
export const STALE_RUNNING_MS = 10 * 60 * 1000;

export interface AppointmentCustomerSource {
  tenantSlug?: string | null;
  customerName?: string | null;
  phone?: string | null;
  createdAt?: string | null;
}

const GOOGLE_CSV_HEADERS = [
  "Name",
  "Given Name",
  "Family Name",
  "Phone 1 - Type",
  "Phone 1 - Value",
  "E-mail 1 - Type",
  "E-mail 1 - Value",
  "Notes",
  "Group Membership",
] as const;

export function isMissingSchemaError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  const message = error.message || "";
  return (
    error.code === "PGRST204" ||
    error.code === "PGRST205" ||
    error.code === "42P01" ||
    error.code === "42703" ||
    /does not exist/i.test(message) ||
    /schema cache/i.test(message) ||
    /Could not find the/i.test(message)
  );
}

export function normalizeSaudiE164(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let value = String(raw).trim().replace(/[\s\-().]/g, "");
  if (!value) return null;
  if (value.startsWith("00")) value = `+${value.slice(2)}`;
  if (value.startsWith("+")) {
    const digits = value.slice(1).replace(/\D/g, "");
    if (!digits.startsWith("966")) return null;
    return fromNational(digits.slice(3));
  }
  const digits = value.replace(/\D/g, "");
  if (!digits) return null;
  if (digits.startsWith("966")) return fromNational(digits.slice(3));
  if (digits.startsWith("0")) return fromNational(digits.slice(1));
  return fromNational(digits);
}

function fromNational(national: string): string | null {
  if (/^5\d{8}$/.test(national)) return `+966${national}`;
  if (/^[1-9]\d{7,8}$/.test(national)) return `+966${national}`;
  return null;
}

export function phoneLookupVariants(raw: string | null | undefined): string[] {
  const set = new Set<string>();
  const trimmed = String(raw || "").trim();
  if (trimmed) set.add(trimmed);
  const e164 = normalizeSaudiE164(trimmed);
  if (!e164) return [...set];
  const national = e164.slice(4);
  set.add(e164);
  set.add(`966${national}`);
  set.add(`0${national}`);
  set.add(national);
  set.add(`00${e164.slice(1)}`);
  return [...set];
}

export function preferredCustomerName(
  existing: string | null | undefined,
  incoming: string | null | undefined,
  preserveExisting: boolean
): string {
  const current = (existing || "").trim().slice(0, 120);
  const next = (incoming || "").trim().slice(0, 120);
  if (!preserveExisting) return next || current || "عميل";
  if (current && current !== "عميل") return current;
  if (next && next !== "عميل") return next;
  return current || next || "عميل";
}

/** One customer per normalized Saudi phone. The newest non-empty name wins. */
export function customersFromAppointments(
  rows: AppointmentCustomerSource[],
  tenantSlug: string
): { phone: string; name: string }[] {
  const slug = tenantSlug.trim().toLowerCase();
  if (!slug) return [];
  const sorted = rows
    .filter((row) => {
      const rowSlug = (row.tenantSlug || "").trim().toLowerCase();
      return !rowSlug || rowSlug === slug;
    })
    .slice()
    .sort((a, b) => {
      const at = a.createdAt ? Date.parse(a.createdAt) : Number.NaN;
      const bt = b.createdAt ? Date.parse(b.createdAt) : Number.NaN;
      return (Number.isFinite(bt) ? bt : 0) - (Number.isFinite(at) ? at : 0);
    });
  const names = new Map<string, string>();
  const phones: string[] = [];
  for (const row of sorted) {
    const phone = normalizeSaudiE164(row.phone);
    if (!phone) continue;
    if (!names.has(phone)) {
      names.set(phone, "");
      phones.push(phone);
    }
    const name = (row.customerName || "").trim().slice(0, 120);
    if (name && !names.get(phone)) names.set(phone, name);
  }
  return phones.map((phone) => ({ phone, name: names.get(phone) || "عميل" }));
}

export function isRunningStale(
  status: string | null | undefined,
  updatedAt: string | null | undefined,
  now = Date.now()
): boolean {
  if ((status || "") !== "running") return false;
  const at = updatedAt ? Date.parse(updatedAt) : Number.NaN;
  if (!Number.isFinite(at)) return true;
  return now - at >= STALE_RUNNING_MS;
}

export function backfillOutcome(input: {
  contacts: number;
  failures: number;
  synced: number;
  timedOut: boolean;
}): "done" | "partial" | "error" {
  if (input.timedOut) return "partial";
  if (input.contacts <= 0 || input.failures <= 0) return "done";
  if (input.synced > 0) return "partial";
  return "error";
}

export function onlyTenant<T extends { tenantSlug?: string | null }>(rows: T[], tenantSlug: string): T[] {
  const slug = tenantSlug.trim().toLowerCase();
  if (!slug) return [];
  return rows.filter((row) => (row.tenantSlug || "").trim().toLowerCase() === slug);
}

export function contactsForExport(
  rows: ExportCustomer[],
  tenantSlug: string,
  options: { scope: "all" | "since"; since?: string | null }
): { contacts: ExportCustomer[]; skipped: number } {
  const scoped = onlyTenant(rows, tenantSlug);
  const sinceMs =
    options.scope === "since" && options.since ? Date.parse(options.since) : Number.NaN;
  const filtered =
    options.scope === "since" && !Number.isNaN(sinceMs)
      ? scoped.filter((row) => {
          const created = row.createdAt ? Date.parse(row.createdAt) : Number.NaN;
          return !Number.isNaN(created) && created > sinceMs;
        })
      : scoped;

  const byPhone = new Map<string, ExportCustomer>();
  let skipped = 0;
  for (const row of filtered) {
    const phone = normalizeSaudiE164(row.phone);
    if (!phone) {
      skipped += 1;
      continue;
    }
    const next: ExportCustomer = {
      ...row,
      tenantSlug: tenantSlug.trim().toLowerCase(),
      name: (row.name || "").trim() || "عميل",
      phone,
      email: (row.email || "").trim(),
    };
    const prev = byPhone.get(phone);
    if (!prev) {
      byPhone.set(phone, next);
      continue;
    }
    if (next.resourceName && !prev.resourceName) byPhone.set(phone, next);
  }
  return { contacts: [...byPhone.values()], skipped };
}

function escapeVCard(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\n|\r/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function foldVCardLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = "";
  for (const char of line) {
    const next = current + char;
    if (encoder.encode(next).length > 75) {
      parts.push(current);
      current = ` ${char}`;
    } else {
      current = next;
    }
  }
  if (current) parts.push(current);
  return parts.join("\r\n");
}

export function toVCard(contacts: ExportCustomer[]): string {
  const cards = contacts.map((contact) => {
    const name = escapeVCard((contact.name || "").trim() || "عميل");
    const lines = [
      "BEGIN:VCARD",
      "VERSION:3.0",
      `FN;CHARSET=UTF-8:${name}`,
      `N;CHARSET=UTF-8:;${name};;;`,
      `TEL;TYPE=CELL:${contact.phone}`,
    ];
    if (contact.email && contact.email.includes("@")) {
      lines.push(`EMAIL;TYPE=INTERNET:${escapeVCard(contact.email)}`);
    }
    lines.push("NOTE;CHARSET=UTF-8:عميل مكّن");
    lines.push("END:VCARD");
    return lines.map(foldVCardLine).join("\r\n");
  });
  return cards.length ? `${cards.join("\r\n")}\r\n` : "";
}

function csvCell(value: string): string {
  if (/[",\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

export function toGoogleContactsCsv(contacts: ExportCustomer[]): string {
  const lines = [GOOGLE_CSV_HEADERS.join(",")];
  for (const contact of contacts) {
    const name = (contact.name || "").trim() || "عميل";
    const email = contact.email && contact.email.includes("@") ? contact.email : "";
    lines.push(
      [
        name,
        name,
        "",
        "Mobile",
        contact.phone,
        email ? "Home" : "",
        email,
        "عميل مكّن",
        `* myContacts ::: ${CONTACTS_GROUP_NAME}`,
      ]
        .map(csvCell)
        .join(",")
    );
  }
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

export function googlePersonBody(contact: { name: string; phone: string; email?: string | null }): {
  person: Record<string, unknown>;
  updateMask: string;
} {
  const fields = ["names", "phoneNumbers"];
  const person: Record<string, unknown> = {
    names: [{ givenName: (contact.name || "").trim() || "عميل" }],
    phoneNumbers: [{ value: contact.phone, type: "mobile" }],
  };
  const email = (contact.email || "").trim();
  if (email.includes("@")) {
    person.emailAddresses = [{ value: email }];
    fields.push("emailAddresses");
  }
  return { person, updateMask: fields.join(",") };
}

export function chunkList<T>(items: T[], size: number): T[][] {
  const step = Math.max(1, Math.floor(size) || 1);
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += step) out.push(items.slice(index, index + step));
  return out;
}

export function isRetryableGoogleStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

export function toPublicContactsStatus(
  row: {
    enabled?: boolean | null;
    refresh_token?: string | null;
    access_token?: string | null;
    sync_status?: string | null;
    last_sync_at?: string | null;
    last_export_at?: string | null;
    last_error?: string | null;
    consent_accepted_at?: string | null;
    updated_at?: string | null;
  } | null,
  migrationApplied: boolean,
  recentErrors: ContactsSyncPublicStatus["recentErrors"] = []
): ContactsSyncPublicStatus {
  const stale = Boolean(migrationApplied && isRunningStale(row?.sync_status, row?.updated_at));
  return {
    migrationApplied,
    enabled: Boolean(migrationApplied && row?.enabled),
    connected: Boolean(migrationApplied && (row?.refresh_token || row?.access_token)),
    status: migrationApplied ? row?.sync_status || "idle" : "unavailable",
    lastSyncAt: row?.last_sync_at || null,
    lastExportAt: row?.last_export_at || null,
    lastError: row?.last_error || null,
    consentAcceptedAt: row?.consent_accepted_at || null,
    recentErrors,
    customerCount: 0,
    syncedCount: 0,
    stale,
    message: !migrationApplied
      ? "ترحيل قاعدة البيانات لم يُطبَّق بعد. تصدير جهات الاتصال يعمل، والمزامنة تتوقف حتى يُشغَّل ملف الترحيل."
      : stale
        ? "المزامنة السابقة توقفت منذ أكثر من 10 دقائق. اضغط إعادة المزامنة."
        : undefined,
  };
}
