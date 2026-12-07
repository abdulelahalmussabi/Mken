-- =============================================================================
-- مكّن — محاولات دخول موظفي الطابور (M1)
-- يُراجع ثم يُشغَّل يدوياً في محرر SQL بعد دمج الكود.
-- لا يُشغَّل من التطبيق، ولا على قاعدة الإنتاج من طلب التطوير.
--
-- الكود يقرأ هذه الجداول عبر service role. إن لم تُطبَّق الهجرة بعد،
-- يتحول محدد المحاولات إلى ذاكرة العملية ويطبع تحذيراً واحداً ويكمل.
-- طبّق هذا الملف قبل الاعتماد على الحد المشترك بين نسخ Vercel.
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.queue_login_attempts (
  tenant_slug text NOT NULL,
  subject_kind text NOT NULL,
  subject_key text NOT NULL,
  failure_count integer NOT NULL DEFAULT 0,
  attempt_count integer NOT NULL DEFAULT 0,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT queue_login_attempts_pkey PRIMARY KEY (tenant_slug, subject_kind, subject_key),
  CONSTRAINT queue_login_attempts_kind_check CHECK (subject_kind IN ('user', 'ip')),
  CONSTRAINT queue_login_attempts_counts_check CHECK (failure_count >= 0 AND attempt_count >= 0)
);

COMMENT ON TABLE public.queue_login_attempts IS
  'عداد محاولات دخول موظفي الطابور. user = (منشأة، مستخدم)، ip = عنوان الطلب. لا يُخزَّن رمز الدخول.';

-- Equality lookup is the primary key. The partial index serves lock expiry scans.
CREATE INDEX IF NOT EXISTS queue_login_attempts_locked_until_idx
  ON public.queue_login_attempts (locked_until)
  WHERE locked_until IS NOT NULL;

ALTER TABLE public.queue_login_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.queue_login_attempts FORCE ROW LEVEL SECURITY;

-- No policies for anon or authenticated. service_role bypasses RLS.
REVOKE ALL ON TABLE public.queue_login_attempts FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE public.queue_login_attempts FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE public.queue_login_attempts FROM authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.queue_login_attempts TO service_role';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.queue_login_attempt_bump(
  p_tenant text,
  p_kind text,
  p_key text,
  p_now timestamptz,
  p_op text,
  p_threshold integer,
  p_window_seconds integer
)
RETURNS TABLE (
  failure_count integer,
  attempt_count integer,
  locked_until timestamptz,
  blocked boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_window interval := make_interval(secs => p_window_seconds);
  v_row public.queue_login_attempts%ROWTYPE;
  v_failures integer;
  v_attempts integer;
  v_locked timestamptz;
  v_window_start timestamptz;
  v_blocked boolean := false;
BEGIN
  IF p_kind NOT IN ('user', 'ip') THEN
    RAISE EXCEPTION 'invalid subject kind';
  END IF;
  IF p_op NOT IN ('read', 'failure', 'attempt', 'success') THEN
    RAISE EXCEPTION 'invalid op';
  END IF;

  INSERT INTO public.queue_login_attempts (
    tenant_slug, subject_kind, subject_key, failure_count, attempt_count, window_started_at, locked_until, updated_at
  ) VALUES (
    p_tenant, p_kind, p_key, 0, 0, p_now, NULL, p_now
  )
  ON CONFLICT (tenant_slug, subject_kind, subject_key) DO NOTHING;

  SELECT * INTO v_row
  FROM public.queue_login_attempts
  WHERE tenant_slug = p_tenant
    AND subject_kind = p_kind
    AND subject_key = p_key
  FOR UPDATE;

  v_failures := v_row.failure_count;
  v_attempts := v_row.attempt_count;
  v_locked := v_row.locked_until;
  v_window_start := v_row.window_started_at;

  IF v_window_start IS NULL OR v_window_start <= p_now - v_window THEN
    IF v_locked IS NULL OR v_locked <= p_now THEN
      v_failures := 0;
      v_attempts := 0;
      v_locked := NULL;
      v_window_start := p_now;
    END IF;
  END IF;

  IF p_op = 'read' THEN
    v_blocked := v_locked IS NOT NULL AND v_locked > p_now;
  ELSIF p_op = 'success' THEN
    v_failures := 0;
    v_locked := NULL;
    v_blocked := false;
  ELSIF p_op = 'failure' THEN
    IF v_locked IS NOT NULL AND v_locked > p_now THEN
      v_blocked := true;
    ELSE
      v_failures := v_failures + 1;
      IF v_failures >= p_threshold THEN
        v_locked := p_now + v_window;
        v_blocked := true;
      END IF;
    END IF;
  ELSIF p_op = 'attempt' THEN
    IF (v_locked IS NOT NULL AND v_locked > p_now) OR v_attempts >= p_threshold THEN
      v_blocked := true;
    ELSE
      v_attempts := v_attempts + 1;
      v_blocked := false;
    END IF;
  END IF;

  UPDATE public.queue_login_attempts
  SET failure_count = v_failures,
      attempt_count = v_attempts,
      window_started_at = v_window_start,
      locked_until = v_locked,
      updated_at = p_now
  WHERE tenant_slug = p_tenant
    AND subject_kind = p_kind
    AND subject_key = p_key;

  RETURN QUERY SELECT v_failures, v_attempts, v_locked, v_blocked;
END;
$$;

REVOKE ALL ON FUNCTION public.queue_login_attempt_bump(text, text, text, timestamptz, text, integer, integer) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.queue_login_attempt_bump(text, text, text, timestamptz, text, integer, integer) FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.queue_login_attempt_bump(text, text, text, timestamptz, text, integer, integer) FROM authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.queue_login_attempt_bump(text, text, text, timestamptz, text, integer, integer) TO service_role';
  END IF;
END $$;

COMMIT;
