-- Rollback for 20261220000000_i18n_user_locale_preferences.sql
BEGIN;

DROP TABLE IF EXISTS public.user_locale_preferences;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'profiles'
  ) THEN
    ALTER TABLE public.profiles DROP COLUMN IF EXISTS preferred_locale;
  END IF;
END $$;

COMMIT;
