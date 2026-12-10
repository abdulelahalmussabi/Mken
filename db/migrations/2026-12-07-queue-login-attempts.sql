-- =============================================================================
-- مكّن — M1: جدول وحدود محاولات دخول موظفي الطابور عبر النسخ المتعددة
-- يُراجع ثم يُطبّق يدوياً في محرر SQL على Supabase (لا يُطبّق تلقائياً على الإنتاج).
-- Idempotent: آمن لإعادة التشغيل، ومقيد بـ service_role فقط مع تفعيل RLS.
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.queue_login_attempts (
  scope text NOT NULL CHECK (scope IN ('user', 'ip')),
  tenant_slug text NOT NULL DEFAULT '',
  bucket_key text NOT NULL,
  failures integer NOT NULL DEFAULT 0,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, tenant_slug, bucket_key)
);

CREATE INDEX IF NOT EXISTS idx_queue_login_attempts_updated
  ON public.queue_login_attempts (updated_at);

ALTER TABLE public.queue_login_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.queue_login_attempts FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.queue_login_attempts FROM PUBLIC;

DO $revokes$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE public.queue_login_attempts FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE public.queue_login_attempts FROM authenticated';
  END IF;
END
$revokes$;

-- فحص القفل وحد الـ IP ذرياً عبر النسخ المتعددة
CREATE OR REPLACE FUNCTION public.queue_login_limit_check(
  p_tenant text,
  p_user_key text,
  p_ip text,
  p_now timestamptz DEFAULT now(),
  p_window_seconds integer DEFAULT 900,
  p_ip_max integer DEFAULT 20
) RETURNS TABLE(
  allowed boolean,
  reason text,
  retry_after_sec integer
)
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_now timestamptz := COALESCE(p_now, clock_timestamp());
  v_tenant text := COALESCE(NULLIF(btrim(lower(p_tenant)), ''), 'default');
  v_user text := NULLIF(btrim(p_user_key), '');
  v_ip text := NULLIF(btrim(p_ip), '');
  v_user_lock timestamptz;
  v_ip_row public.queue_login_attempts%ROWTYPE;
  v_retry integer;
BEGIN
  -- 1. التحقق أولاً من قفل (المنشأة، المستخدم)
  IF v_user IS NOT NULL THEN
    SELECT locked_until INTO v_user_lock
    FROM public.queue_login_attempts
    WHERE scope = 'user'
      AND tenant_slug = v_tenant
      AND bucket_key = v_user;

    IF v_user_lock IS NOT NULL AND v_user_lock > v_now THEN
      v_retry := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_user_lock - v_now)))::integer);
      RETURN QUERY SELECT false, 'user'::text, v_retry;
      RETURN;
    END IF;
  END IF;

  -- 2. التحقق من حد الـ IP وتسجيل المحاولة ذرياً (20 محاولة / 15 دقيقة)
  IF v_ip IS NOT NULL THEN
    INSERT INTO public.queue_login_attempts AS a (
      scope, tenant_slug, bucket_key, failures, window_started_at, locked_until, updated_at
    ) VALUES (
      'ip', '', v_ip, 1, v_now, NULL, v_now
    )
    ON CONFLICT (scope, tenant_slug, bucket_key) DO UPDATE SET
      failures = CASE
        WHEN a.locked_until IS NOT NULL AND a.locked_until > v_now THEN a.failures
        WHEN a.window_started_at + make_interval(secs => p_window_seconds) <= v_now THEN 1
        ELSE a.failures + 1
      END,
      window_started_at = CASE
        WHEN a.locked_until IS NOT NULL AND a.locked_until > v_now THEN a.window_started_at
        WHEN a.window_started_at + make_interval(secs => p_window_seconds) <= v_now THEN v_now
        ELSE a.window_started_at
      END,
      locked_until = CASE
        WHEN a.locked_until IS NOT NULL AND a.locked_until > v_now THEN a.locked_until
        WHEN a.window_started_at + make_interval(secs => p_window_seconds) <= v_now THEN NULL
        WHEN a.failures + 1 > p_ip_max THEN v_now + make_interval(secs => p_window_seconds)
        ELSE NULL
      END,
      updated_at = v_now
    RETURNING * INTO v_ip_row;

    IF v_ip_row.locked_until IS NOT NULL AND v_ip_row.locked_until > v_now THEN
      v_retry := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_ip_row.locked_until - v_now)))::integer);
      RETURN QUERY SELECT false, 'ip'::text, v_retry;
      RETURN;
    END IF;
  END IF;

  RETURN QUERY SELECT true, ''::text, 0;
END;
$fn$;

-- تسجيل إخفاق التحقق لـ (المنشأة، المستخدم) وقفل الحساب بعد 5 إخفاقات لمدة 15 دقيقة
CREATE OR REPLACE FUNCTION public.queue_login_record_failure(
  p_tenant text,
  p_user_key text,
  p_now timestamptz DEFAULT now(),
  p_user_max integer DEFAULT 5,
  p_lock_seconds integer DEFAULT 900
) RETURNS TABLE(
  locked boolean,
  failures integer,
  retry_after_sec integer
)
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_now timestamptz := COALESCE(p_now, clock_timestamp());
  v_tenant text := COALESCE(NULLIF(btrim(lower(p_tenant)), ''), 'default');
  v_user text := COALESCE(NULLIF(btrim(p_user_key), ''), 'tenant_pin');
  v_row public.queue_login_attempts%ROWTYPE;
  v_retry integer;
BEGIN
  INSERT INTO public.queue_login_attempts AS a (
    scope, tenant_slug, bucket_key, failures, window_started_at, locked_until, updated_at
  ) VALUES (
    'user', v_tenant, v_user, 1, v_now,
    CASE WHEN 1 >= p_user_max THEN v_now + make_interval(secs => p_lock_seconds) ELSE NULL END,
    v_now
  )
  ON CONFLICT (scope, tenant_slug, bucket_key) DO UPDATE SET
    failures = CASE
      WHEN a.locked_until IS NOT NULL AND a.locked_until <= v_now THEN 1
      WHEN a.locked_until IS NULL AND a.window_started_at + make_interval(secs => p_lock_seconds) <= v_now THEN 1
      ELSE a.failures + 1
    END,
    window_started_at = CASE
      WHEN a.locked_until IS NOT NULL AND a.locked_until <= v_now THEN v_now
      WHEN a.locked_until IS NULL AND a.window_started_at + make_interval(secs => p_lock_seconds) <= v_now THEN v_now
      ELSE a.window_started_at
    END,
    locked_until = CASE
      WHEN a.locked_until IS NOT NULL AND a.locked_until > v_now THEN a.locked_until
      WHEN a.locked_until IS NOT NULL AND a.locked_until <= v_now THEN
        CASE WHEN 1 >= p_user_max THEN v_now + make_interval(secs => p_lock_seconds) ELSE NULL END
      WHEN a.window_started_at + make_interval(secs => p_lock_seconds) <= v_now THEN
        CASE WHEN 1 >= p_user_max THEN v_now + make_interval(secs => p_lock_seconds) ELSE NULL END
      WHEN a.failures + 1 >= p_user_max THEN v_now + make_interval(secs => p_lock_seconds)
      ELSE NULL
    END,
    updated_at = v_now
  RETURNING * INTO v_row;

  IF v_row.locked_until IS NOT NULL AND v_row.locked_until > v_now THEN
    v_retry := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_row.locked_until - v_now)))::integer);
    RETURN QUERY SELECT true, v_row.failures, v_retry;
  ELSE
    RETURN QUERY SELECT false, v_row.failures, 0;
  END IF;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.queue_login_clear(
  p_tenant text,
  p_user_key text
) RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_tenant text := COALESCE(NULLIF(btrim(lower(p_tenant)), ''), 'default');
  v_user text := NULLIF(btrim(p_user_key), '');
BEGIN
  IF v_user IS NULL THEN
    RETURN;
  END IF;
  DELETE FROM public.queue_login_attempts
  WHERE scope = 'user'
    AND tenant_slug = v_tenant
    AND bucket_key = v_user;
END;
$fn$;

REVOKE ALL ON FUNCTION public.queue_login_limit_check(text, text, text, timestamptz, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.queue_login_record_failure(text, text, timestamptz, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.queue_login_clear(text, text) FROM PUBLIC;

DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.queue_login_limit_check(text, text, text, timestamptz, integer, integer) FROM anon';
    EXECUTE 'REVOKE ALL ON FUNCTION public.queue_login_record_failure(text, text, timestamptz, integer, integer) FROM anon';
    EXECUTE 'REVOKE ALL ON FUNCTION public.queue_login_clear(text, text) FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.queue_login_limit_check(text, text, text, timestamptz, integer, integer) FROM authenticated';
    EXECUTE 'REVOKE ALL ON FUNCTION public.queue_login_record_failure(text, text, timestamptz, integer, integer) FROM authenticated';
    EXECUTE 'REVOKE ALL ON FUNCTION public.queue_login_clear(text, text) FROM authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.queue_login_attempts TO service_role;
    GRANT EXECUTE ON FUNCTION public.queue_login_limit_check(text, text, text, timestamptz, integer, integer) TO service_role;
    GRANT EXECUTE ON FUNCTION public.queue_login_record_failure(text, text, timestamptz, integer, integer) TO service_role;
    GRANT EXECUTE ON FUNCTION public.queue_login_clear(text, text) TO service_role;
  END IF;
END
$grants$;

COMMIT;
