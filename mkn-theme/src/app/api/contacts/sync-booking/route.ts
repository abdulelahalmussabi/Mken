import { NextResponse } from "next/server";
import { upsertCustomerFromBooking } from "@/lib/mken/customer-directory";
import { notifyCustomerContacts } from "@/lib/mken/google-contacts";
import { getServiceRoleDb } from "@/lib/mken/tenant";

const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_WINDOW = 60;
const buckets = new Map<string, { windowStart: number; count: number }>();

function limited(key: string): boolean {
  const now = Date.now();
  let bucket = buckets.get(key);
  if (!bucket || now - bucket.windowStart >= WINDOW_MS) bucket = { windowStart: now, count: 0 };
  if (bucket.count >= MAX_PER_WINDOW) {
    buckets.set(key, bucket);
    return true;
  }
  bucket.count += 1;
  buckets.set(key, bucket);
  return false;
}

/**
 * Public bookings have no admin cookie. The body may only name an appointment
 * that already exists for that tenant; name and phone are read from the row.
 */
export async function POST(request: Request) {
  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: true });
  }
  const tenant = typeof body.tenant === "string" ? body.tenant.trim().toLowerCase() : "";
  const appointmentId = typeof body.appointmentId === "string" ? body.appointmentId.trim() : "";
  if (!/^[a-z0-9-]{2,80}$/.test(tenant) || !/^[A-Za-z0-9_-]{4,80}$/.test(appointmentId)) {
    return NextResponse.json({ ok: true });
  }
  if (limited(`${tenant}`)) return NextResponse.json({ ok: true });

  const db = getServiceRoleDb();
  if (!db) return NextResponse.json({ ok: true });
  const { data, error } = await db
    .from("mken_appointments")
    .select("id, tenant_slug, customer_name, phone")
    .eq("tenant_slug", tenant)
    .eq("id", appointmentId)
    .maybeSingle();
  if (error || !data) return NextResponse.json({ ok: true });
  const row = data as { customer_name?: string | null; phone?: string | null; tenant_slug?: string | null };
  if ((row.tenant_slug || "").toLowerCase() !== tenant) return NextResponse.json({ ok: true });
  try {
    await upsertCustomerFromBooking(db, {
      tenantSlug: tenant,
      name: row.customer_name || "",
      phone: row.phone || "",
    });
    notifyCustomerContacts({
      tenantSlug: tenant,
      name: row.customer_name || "",
      phone: row.phone || "",
      preserveExistingName: true,
    });
  } catch {
    /* booking already stored */
  }
  return NextResponse.json({ ok: true });
}
