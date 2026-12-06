import type { SupabaseClient } from "@supabase/supabase-js";
import {
  contactsForExport,
  isMissingSchemaError,
  onlyTenant,
  phoneLookupVariants,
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

export async function findOrCreateCustomer(
  db: SupabaseClient,
  input: { tenantSlug: string; name: string; phone: string; email?: string | null; id?: string | null }
): Promise<{ id: string; name: string; phone: string; email: string } | null> {
  const slug = input.tenantSlug.trim().toLowerCase();
  if (!slug) return null;
  const name = input.name.trim().slice(0, 120) || "عميل";
  const phone = input.phone.trim().slice(0, 24);
  const email = (input.email || "").trim().slice(0, 160) || null;
  const now = new Date().toISOString();

  if (input.id) {
    const existing = await db
      .from("mken_customers")
      .select("id, name, phone, email")
      .eq("tenant_slug", slug)
      .eq("id", input.id)
      .maybeSingle();
    if (!existing.error && existing.data) {
      const row = existing.data as { id: string; name?: string | null; phone?: string | null; email?: string | null };
      await db
        .from("mken_customers")
        .update({
          name,
          phone: phone || row.phone || null,
          email: email || row.email || null,
          updated_at: now,
        })
        .eq("tenant_slug", slug)
        .eq("id", row.id);
      return { id: row.id, name, phone: phone || row.phone || "", email: email || row.email || "" };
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
      await db
        .from("mken_customers")
        .update({ name, email: email || row.email || null, updated_at: now })
        .eq("tenant_slug", slug)
        .eq("id", row.id);
      return { id: row.id, name, phone: row.phone || phone, email: email || row.email || "" };
    }
  }

  const id = input.id || `cus_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const inserted = await db
    .from("mken_customers")
    .insert({
      id,
      tenant_slug: slug,
      name,
      phone: phone || null,
      email,
      created_at: now,
      updated_at: now,
    })
    .select("id")
    .maybeSingle();
  if (inserted.error || !inserted.data) return null;
  return { id, name, phone, email: email || "" };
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
