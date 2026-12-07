-- =============================================================================
-- مكّن — رموز إعادة تعيين الرقم السري لموظفي الطابور
-- يُراجع ثم يُشغَّل يدوياً في محرر SQL بعد دمج الكود.
-- لا يُشغَّل من التطبيق، ولا على قاعدة الإنتاج من طلب التطوير.
--
-- يُخزَّن تجزئة الرمز فقط، مع انتهاء بعد 10 دقائق وحدّ 5 محاولات تحقق.
-- الكود يقرأ الجدول عبر service role. إن لم تُطبَّق الهجرة بعد،
-- يتحول المخزن إلى ذاكرة العملية ويطبع تحذيراً واحداً ويكمل.
-- طبّق هذا الملف قبل الاعتماد على الرمز المشترك بين نسخ Vercel.
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.queue_pin_resets (
  tenant_slug text NOT NULL,
  user_id text NOT NULL,
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  attempt_count integer NOT NULL DEFAULT 0,
  consumed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT queue_pin_resets_pkey PRIMARY KEY (tenant_slug, user_id),
  CONSTRAINT queue_pin_resets_attempts_check CHECK (attempt_count >= 0 AND attempt_count <= 5)
);

COMMENT ON TABLE public.queue_pin_resets IS
  'تجزئة رمز التحقق لإعادة تعيين رقم موظف الطابور. لا يُخزَّن الرمز ولا الرقم السري.';

CREATE INDEX IF NOT EXISTS queue_pin_resets_expires_at_idx
  ON public.queue_pin_resets (expires_at);

ALTER TABLE public.queue_pin_resets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.queue_pin_resets FORCE ROW LEVEL SECURITY;

-- No policies for anon or authenticated. service_role bypasses RLS.
REVOKE ALL ON TABLE public.queue_pin_resets FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE public.queue_pin_resets FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE public.queue_pin_resets FROM authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.queue_pin_resets TO service_role';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.queue_pin_reset_bump(
  p_tenant text,
  p_user text,
  p_op text,
  p_hash text,
  p_expires timestamptz,
  p_now timestamptz
)
RETURNS TABLE (
  code_hash text,
  expires_at timestamptz,
  attempt_count integer,
  consumed boolean,
  allowed boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.queue_pin_resets%ROWTYPE;
  v_consumed boolean := false;
  v_expired boolean := false;
  v_allowed boolean := false;
BEGIN
  IF p_op NOT IN ('save', 'read', 'fail', 'consume') THEN
    RAISE EXCEPTION 'invalid op';
  END IF;
  IF p_tenant IS NULL OR p_tenant = '' OR p_user IS NULL OR p_user = '' THEN
    RAISE EXCEPTION 'tenant and user are required';
  END IF;

  IF p_op = 'save' THEN
    IF p_hash IS NULL OR p_hash = '' OR p_expires IS NULL THEN
      RAISE EXCEPTION 'hash and expiry are required';
    END IF;
    INSERT INTO public.queue_pin_resets (
      tenant_slug, user_id, code_hash, expires_at, attempt_count, consumed_at, updated_at
    ) VALUES (
      p_tenant, p_user, p_hash, p_expires, 0, NULL, p_now
    )
    ON CONFLICT (tenant_slug, user_id) DO UPDATE SET
      code_hash = EXCLUDED.code_hash,
      expires_at = EXCLUDED.expires_at,
      attempt_count = 0,
      consumed_at = NULL,
      updated_at = EXCLUDED.updated_at;
    RETURN QUERY SELECT p_hash, p_expires, 0, false, true;
    RETURN;
  END IF;

  SELECT * INTO v_row
  FROM public.queue_pin_resets
  WHERE tenant_slug = p_tenant
    AND user_id = p_user
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT NULL::text, NULL::timestamptz, 0, false, false;
    RETURN;
  END IF;

  v_consumed := v_row.consumed_at IS NOT NULL;
  v_expired := v_row.expires_at IS NULL OR v_row.expires_at <= p_now;
  v_allowed := NOT v_consumed AND NOT v_expired AND v_row.attempt_count < 5;

  IF p_op = 'read' THEN
    RETURN QUERY SELECT
      CASE WHEN v_allowed THEN v_row.code_hash ELSE NULL::text END,
      v_row.expires_at,
      v_row.attempt_count,
      v_consumed,
      v_allowed;
    RETURN;
  END IF;

  IF p_op = 'fail' THEN
    IF v_allowed THEN
      v_row.attempt_count := v_row.attempt_count + 1;
      UPDATE public.queue_pin_resets
      SET attempt_count = v_row.attempt_count,
          updated_at = p_now
      WHERE tenant_slug = p_tenant
        AND user_id = p_user;
    END IF;
    RETURN QUERY SELECT NULL::text, v_row.expires_at, v_row.attempt_count, v_consumed, v_allowed;
    RETURN;
  END IF;

  IF v_allowed THEN
    UPDATE public.queue_pin_resets
    SET consumed_at = p_now,
        updated_at = p_now
    WHERE tenant_slug = p_tenant
      AND user_id = p_user
      AND consumed_at IS NULL;
    v_consumed := true;
  END IF;
  RETURN QUERY SELECT NULL::text, v_row.expires_at, v_row.attempt_count, v_consumed, v_allowed;
END;
$$;

REVOKE ALL ON FUNCTION public.queue_pin_reset_bump(text, text, text, text, timestamptz, timestamptz) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.queue_pin_reset_bump(text, text, text, text, timestamptz, timestamptz) FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.queue_pin_reset_bump(text, text, text, text, timestamptz, timestamptz) FROM authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.queue_pin_reset_bump(text, text, text, text, timestamptz, timestamptz) TO service_role';
  END IF;
END $$;

COMMIT;
