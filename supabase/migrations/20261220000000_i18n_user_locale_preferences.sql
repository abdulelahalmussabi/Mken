-- Prepared migration for Makkan (مكّن) per-account language preferences.
-- NOTE: Prepared only. Do NOT apply automatically without explicit operator approval.
-- Runtime code fails safely (falls back to mkn_lang cookie + config_data.i18n) if absent.

BEGIN;

-- 1. Optional preferred_locale column on Supabase Auth profiles table (if present)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'profiles'
  ) THEN
    ALTER TABLE public.profiles
      ADD COLUMN IF NOT EXISTS preferred_locale TEXT
      CHECK (preferred_locale IN ('ar', 'en'));
  END IF;
END $$;

-- 2. Dedicated multi-tenant, RLS-protected user locale preferences table
-- Supports HMAC admin sessions, staff sessions, and Supabase Auth accounts.
CREATE TABLE IF NOT EXISTS public.user_locale_preferences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_type TEXT NOT NULL CHECK (subject_type IN ('admin', 'staff', 'supabase_user')),
  subject_key TEXT NOT NULL,
  tenant_slug TEXT NOT NULL DEFAULT '_platform',
  preferred_locale TEXT NOT NULL CHECK (preferred_locale IN ('ar', 'en')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT user_locale_preferences_unique UNIQUE (subject_type, subject_key, tenant_slug)
);

CREATE INDEX IF NOT EXISTS idx_user_locale_preferences_lookup
  ON public.user_locale_preferences (subject_type, subject_key, tenant_slug);

ALTER TABLE public.user_locale_preferences ENABLE ROW LEVEL SECURITY;

-- Deny direct anonymous access; authenticated Supabase users can manage only their own row.
DROP POLICY IF EXISTS user_locale_preferences_self_select ON public.user_locale_preferences;
CREATE POLICY user_locale_preferences_self_select
  ON public.user_locale_preferences
  FOR SELECT
  TO authenticated
  USING (
    subject_type = 'supabase_user'
    AND subject_key = auth.uid()::text
  );

DROP POLICY IF EXISTS user_locale_preferences_self_insert ON public.user_locale_preferences;
CREATE POLICY user_locale_preferences_self_insert
  ON public.user_locale_preferences
  FOR INSERT
  TO authenticated
  WITH CHECK (
    subject_type = 'supabase_user'
    AND subject_key = auth.uid()::text
  );

DROP POLICY IF EXISTS user_locale_preferences_self_update ON public.user_locale_preferences;
CREATE POLICY user_locale_preferences_self_update
  ON public.user_locale_preferences
  FOR UPDATE
  TO authenticated
  USING (
    subject_type = 'supabase_user'
    AND subject_key = auth.uid()::text
  )
  WITH CHECK (
    subject_type = 'supabase_user'
    AND subject_key = auth.uid()::text
  );

REVOKE ALL ON public.user_locale_preferences FROM anon;
GRANT SELECT, INSERT, UPDATE ON public.user_locale_preferences TO authenticated;
GRANT ALL ON public.user_locale_preferences TO service_role;

COMMIT;
