import type { SupabaseClient } from "@supabase/supabase-js";
import {
  contactsForExport,
  customersFromAppointments,
  isMissingSchemaError,
  normalizeSaudiE164,
  onlyTenant,
  phoneLookupVariants,
  preferredCustomerName,
  type AppointmentCustomerSource,
  type ExportCustomer,
} from "@/lib/mken/contact-format";
import { getServiceRoleDb } from "@/lib/mken/tenant";

const CUSTOMER_COLUMNS = "id, tenant_slug, name, phone, email, address, created_at";
const SYNC_TABLE = "mken_google_contacts_sync";

type CustomerRow = {
  id: string;
  tenant_slug?: string | null;
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  created_at?: string | null;
  google_contact_resource_name?: string | null;
};

function mapRow(row: CustomerRow): ExportCustomer {
  return {
    id: row.id,
    tenantSlug: (row.tenant_slug || "").toLowerCase(),
    name: row.name || "",
    phone: row.phone || "",
    email: row.email || "",
    address: row.address || "",
    createdAt: row.created_at || null,
    resourceName: row.google_contact_resource_name || null,
  };
}

export async function listTenantCustomerRows(
  tenantSlug: string,
  options?: { since?: string | null }
): Promise<{ rows: ExportCustomer[]; error?: string }> {
  const db = getServiceRoleDb();
  if (!db) return { rows: [], error: "قاعدة البيانات غير مهيأة على الخادم" };
  const slug = tenantSlug.trim().toLowerCase();
  const rows: ExportCustomer[] = [];
  const pageSize = 1000;
  for (let from = 0; from < 20000; from += pageSize) {
    let query = db
      .from("mken_customers")
      .select(CUSTOMER_COLUMNS)
      .eq("tenant_slug", slug)
      .order("created_at", { ascending: true })
      .range(from, from + pageSize - 1);
    if (options?.since) query = query.gt("created_at", options.since);
    const { data, error } = await query;
    if (error) {
      if (isMissingSchemaError(error)) return { rows: [], error: "جدول العملاء غير متاح" };
      return { rows: [], error: error.message };
    }
    for (const row of data || []) rows.push(mapRow(row as CustomerRow));
    if (!data || data.length < pageSize) break;
  }
  return { rows: onlyTenant(rows, slug) };
}

export async function readLastExportAt(
  tenantSlug: string
): Promise<{ at: string | null; missing: boolean }> {
  const db = getServiceRoleDb();
  if (!db) return { at: null, missing: true };
  const { data, error } = await db
    .from(SYNC_TABLE)
    .select("last_export_at")
    .eq("tenant_slug", tenantSlug.trim().toLowerCase())
    .maybeSingle();
  if (error) {
    if (isMissingSchemaError(error)) return { at: null, missing: true };
    return { at: null, missing: false };
  }
  const at = (data as { last_export_at?: string | null } | null)?.last_export_at || null;
  return { at, missing: false };
}

export async function markLastExportAt(tenantSlug: string): Promise<{ missing: boolean }> {
  const db = getServiceRoleDb();
  if (!db) return { missing: true };
  const now = new Date().toISOString();
  const { error } = await db.from(SYNC_TABLE).upsert(
    {
      tenant_slug: tenantSlug.trim().toLowerCase(),
      last_export_at: now,
      updated_at: now,
    },
    { onConflict: "tenant_slug" }
  );
  return { missing: Boolean(error && isMissingSchemaError(error)) };
}

type SavedCustomer = { id: string; name: string; phone: string; email: string; created: boolean };

function canonicalPhone(phone: string): string {
  return normalizeSaudiE164(phone) || phone.trim().slice(0, 24);
}

async function keepCustomer(
  db: SupabaseClient,
  slug: string,
  row: { id: string; name?: string | null; phone?: string | null; email?: string | null },
  input: { name: string; phone: string; email: string | null; preserveExistingName?: boolean }
): Promise<SavedCustomer> {
  const nextName = preferredCustomerName(row.name, input.name, Boolean(input.preserveExistingName));
  const nextEmail = input.email || row.email || "";
  const storedPhone = canonicalPhone(input.phone);
  const patch: Record<string, string | null> = {};
  if (nextName !== (row.name || "").trim()) patch.name = nextName;
  if (input.email && input.email !== (row.email || "")) patch.email = input.email;
  if (!input.preserveExistingName && storedPhone && storedPhone !== (row.phone || "")) patch.phone = storedPhone;
  if (Object.keys(patch).length) {
    patch.updated_at = new Date().toISOString();
    await db.from("mken_customers").update(patch).eq("tenant_slug", slug).eq("id", row.id);
  }
  return {
    id: row.id,
    name: nextName,
    phone: (patch.phone as string) || row.phone || storedPhone,
    email: nextEmail,
    created: false,
  };
}

export async function findOrCreateCustomer(
  db: SupabaseClient,
  input: {
    tenantSlug: string;
    name: string;
    phone: string;
    email?: string | null;
    id?: string | null;
    preserveExistingName?: boolean;
  }
): Promise<SavedCustomer | null> {
  const slug = input.tenantSlug.trim().toLowerCase();
  if (!slug) return null;
  const name = input.name.trim().slice(0, 120) || "عميل";
  const phone = input.phone.trim().slice(0, 24);
  const email = (input.email || "").trim().slice(0, 160) || null;
  const now = new Date().toISOString();
  const storedPhone = canonicalPhone(phone);

  if (input.id) {
    const existing = await db
      .from("mken_customers")
      .select("id, name, phone, email")
      .eq("tenant_slug", slug)
      .eq("id", input.id)
      .maybeSingle();
    if (!existing.error && existing.data) {
      return keepCustomer(
        db,
        slug,
        existing.data as { id: string; name?: string | null; phone?: string | null; email?: string | null },
        { name, phone, email, preserveExistingName: input.preserveExistingName }
      );
    }
  }

  const variants = phoneLookupVariants(phone);
  if (variants.length) {
    const found = await db
      .from("mken_customers")
      .select("id, name, phone, email")
      .eq("tenant_slug", slug)
      .in("phone", variants)
      .limit(1);
    const row = (found.data || [])[0] as
      | { id: string; name?: string | null; phone?: string | null; email?: string | null }
      | undefined;
    if (row && !found.error) {
      return keepCustomer(db, slug, row, { name, phone, email, preserveExistingName: input.preserveExistingName });
    }
  }

  const id = input.id || `cus_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const inserted = await db
    .from("mken_customers")
    .insert({
      id,
      tenant_slug: slug,
      name,
      phone: storedPhone || null,
      email,
      created_at: now,
      updated_at: now,
    })
    .select("id")
    .maybeSingle();
  if (inserted.error || !inserted.data) return null;
  return { id, name, phone: storedPhone, email: email || "", created: true };
}

/** Booking insert: one customer per tenant + normalized Saudi phone. Keeps a real existing name. */
export async function upsertCustomerFromBooking(
  db: SupabaseClient,
  input: { tenantSlug: string; name: string; phone: string }
): Promise<SavedCustomer | null> {
  if (!normalizeSaudiE164(input.phone)) return null;
  return findOrCreateCustomer(db, { ...input, preserveExistingName: true });
}

export async function backfillCustomersFromAppointments(
  tenantSlug: string,
  db?: SupabaseClient | null
): Promise<{ created: number; linked: number; error?: string }> {
  const client = db || getServiceRoleDb();
  if (!client) return { created: 0, linked: 0, error: "قاعدة البيانات غير مهيأة على الخادم" };
  const slug = tenantSlug.trim().toLowerCase();
  if (!slug) return { created: 0, linked: 0 };
  const sources: AppointmentCustomerSource[] = [];
  const pageSize = 1000;
  for (let from = 0; from < 20000; from += pageSize) {
    const { data, error } = await client
      .from("mken_appointments")
      .select("tenant_slug, customer_name, phone, created_at")
      .eq("tenant_slug", slug)
      .order("created_at", { ascending: false })
      .range(from, from + pageSize - 1);
    if (error) {
      if (isMissingSchemaError(error)) return { created: 0, linked: 0 };
      return { created: 0, linked: 0, error: error.message };
    }
    for (const row of data || []) {
      const record = row as {
        tenant_slug?: string | null;
        customer_name?: string | null;
        phone?: string | null;
        created_at?: string | null;
      };
      sources.push({
        tenantSlug: record.tenant_slug,
        customerName: record.customer_name,
        phone: record.phone,
        createdAt: record.created_at,
      });
    }
    if (!data || data.length < pageSize) break;
  }
  const picked = customersFromAppointments(sources, slug);
  let created = 0;
  let linked = 0;
  for (const contact of picked) {
    const saved = await findOrCreateCustomer(client, {
      tenantSlug: slug,
      name: contact.name,
      phone: contact.phone,
      preserveExistingName: true,
    });
    if (!saved) continue;
    if (saved.created) created += 1;
    else linked += 1;
  }
  return { created, linked };
}

export async function countTenantCustomers(
  tenantSlug: string
): Promise<{ customerCount: number; syncedCount: number }> {
  const db = getServiceRoleDb();
  if (!db) return { customerCount: 0, syncedCount: 0 };
  const slug = tenantSlug.trim().toLowerCase();
  const all = await db
    .from("mken_customers")
    .select("id", { count: "exact", head: true })
    .eq("tenant_slug", slug);
  if (all.error) return { customerCount: 0, syncedCount: 0 };
  const synced = await db
    .from("mken_customers")
    .select("id", { count: "exact", head: true })
    .eq("tenant_slug", slug)
    .not("google_contact_resource_name", "is", null);
  return {
    customerCount: all.count || 0,
    syncedCount: synced.error ? 0 : synced.count || 0,
  };
}

export async function loadCustomerForTenant(
  tenantSlug: string,
  customerId: string
): Promise<ExportCustomer | null> {
  const db = getServiceRoleDb();
  if (!db) return null;
  const slug = tenantSlug.trim().toLowerCase();
  const { data, error } = await db
    .from("mken_customers")
    .select(CUSTOMER_COLUMNS)
    .eq("tenant_slug", slug)
    .eq("id", customerId)
    .maybeSingle();
  if (error || !data) return null;
  const row = mapRow(data as CustomerRow);
  return onlyTenant([row], slug)[0] || null;
}

export function exportableContacts(
  rows: ExportCustomer[],
  tenantSlug: string,
  scope: "all" | "since",
  since: string | null
) {
  return contactsForExport(rows, tenantSlug, { scope, since });
}
