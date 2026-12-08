-- =============================================================================
-- مكّن — قائمة عدم الاتصال وحظر الإزعاج للواتساب (WhatsApp DNC / Opt-Out List)
-- يُراجع ثم يُشغَّل يدوياً عبر Supabase CLI أو محرر SQL بعد دمج الكود.
-- RLS مفعّل بدون سياسات لـ anon أو authenticated (الوصول عبر service_role فقط).
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.mken_dnc_list (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_slug text NOT NULL,
  phone text NOT NULL,
  reason text NOT NULL DEFAULT 'customer_opt_out',
  source text NOT NULL DEFAULT 'whatsapp_inbound',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mken_dnc_list_tenant_phone_key UNIQUE (tenant_slug, phone)
);

CREATE INDEX IF NOT EXISTS mken_dnc_list_tenant_active_idx
  ON public.mken_dnc_list (tenant_slug, active)
  WHERE active = true;

ALTER TABLE public.mken_dnc_list ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mken_dnc_list FORCE ROW LEVEL SECURITY;

-- No policies for anon or authenticated. service_role bypasses RLS.
REVOKE ALL ON TABLE public.mken_dnc_list FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE public.mken_dnc_list FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE public.mken_dnc_list FROM authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.mken_dnc_list TO service_role';
  END IF;
END $$;

COMMIT;
