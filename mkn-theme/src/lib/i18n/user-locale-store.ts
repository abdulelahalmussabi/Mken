import { getServiceRoleDb } from "@/lib/mken/tenant";
import { normalizeLocale, type Locale } from "./config";

export type LocaleSubjectType = "admin" | "staff" | "supabase_user";

function isMissingSchemaError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: string; message?: string };
  if (e.code === "42P01" || e.code === "42703" || e.code === "PGRST204" || e.code === "PGRST205") {
    return true;
  }
  const msg = String(e.message || "").toLowerCase();
  return (
    msg.includes("does not exist") ||
    msg.includes("could not find the table") ||
    msg.includes("could not find the column") ||
    msg.includes("schema cache")
  );
}

function normalizeSubjectKey(subjectType: LocaleSubjectType, rawKey: string): string {
  const trimmed = String(rawKey || "").trim();
  return subjectType === "supabase_user" ? trimmed : trimmed.toLowerCase();
}

function normalizeTenantKey(tenantSlug?: string | null): string {
  const cleaned = String(tenantSlug || "").trim().toLowerCase();
  return cleaned || "_platform";
}

/**
 * Reads a user's saved locale preference.
 * Fails safely (returns null) if the migration table/column does not exist in production yet.
 */
export async function readUserLocalePreference(
  subjectType: LocaleSubjectType,
  subjectKey: string,
  tenantSlug?: string | null
): Promise<Locale | null> {
  const key = normalizeSubjectKey(subjectType, subjectKey);
  if (!key) return null;
  const db = getServiceRoleDb();
  if (!db) return null;

  try {
    const { data, error } = await db
      .from("user_locale_preferences")
      .select("preferred_locale")
      .eq("subject_type", subjectType)
      .eq("subject_key", key)
      .eq("tenant_slug", normalizeTenantKey(tenantSlug))
      .maybeSingle();

    if (error) {
      if (isMissingSchemaError(error)) return null;
      return null;
    }
    return normalizeLocale(data?.preferred_locale);
  } catch {
    return null;
  }
}

/**
 * Persists a user's explicit locale preference.
 * Fails safely (returns { persisted: false, fallbackCookieOnly: true }) if the migration is not yet applied.
 */
export async function saveUserLocalePreference(
  subjectType: LocaleSubjectType,
  subjectKey: string,
  locale: Locale,
  tenantSlug?: string | null
): Promise<{ persisted: boolean; fallbackCookieOnly: boolean }> {
  const key = normalizeSubjectKey(subjectType, subjectKey);
  if (!key) return { persisted: false, fallbackCookieOnly: true };
  const db = getServiceRoleDb();
  if (!db) return { persisted: false, fallbackCookieOnly: true };

  try {
    const { error } = await db.from("user_locale_preferences").upsert(
      {
        subject_type: subjectType,
        subject_key: key,
        tenant_slug: normalizeTenantKey(tenantSlug),
        preferred_locale: locale,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "subject_type,subject_key,tenant_slug" }
    );

    if (error) {
      if (isMissingSchemaError(error)) {
        return { persisted: false, fallbackCookieOnly: true };
      }
      return { persisted: false, fallbackCookieOnly: true };
    }
    return { persisted: true, fallbackCookieOnly: false };
  } catch {
    return { persisted: false, fallbackCookieOnly: true };
  }
}
