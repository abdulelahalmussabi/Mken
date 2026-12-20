-- =============================================================================
-- مكّن — مقاييس الظهور المحلي على خرائط Google وتوافق طلبات التقييم
-- يُراجع ثم يُشغَّل يدوياً عبر Supabase CLI أو محرر SQL بعد دمج الكود.
-- RLS مفعّل ومشدّد بدون سياسات لـ anon أو authenticated (الوصول عبر service_role فقط).
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.mken_gbp_visibility_metrics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_slug text NOT NULL REFERENCES public.mken_saas_clients(tenant_slug) ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('gbp_performance_api', 'google_places', 'mken_local_seo')),
  period_start date NOT NULL,
  period_end date NOT NULL,
  search_impressions integer,
  maps_impressions integer,
  website_clicks integer,
  call_clicks integer,
  direction_requests integer,
  rating numeric(3, 2),
  reviews_count integer,
  nap_score integer CHECK (nap_score IS NULL OR (nap_score >= 0 AND nap_score <= 100)),
  completeness_score integer CHECK (completeness_score IS NULL OR (completeness_score >= 0 AND completeness_score <= 100)),
  review_requests_sent integer,
  review_requests_failed integer,
  raw_meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  synced_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mken_gbp_visibility_metrics_period_check CHECK (period_end >= period_start)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_mken_gbp_visibility_metrics_tenant_source_period
  ON public.mken_gbp_visibility_metrics (tenant_slug, source, period_start, period_end);

CREATE INDEX IF NOT EXISTS idx_mken_gbp_visibility_metrics_tenant_synced
  ON public.mken_gbp_visibility_metrics (tenant_slug, synced_at DESC);

ALTER TABLE public.mken_gbp_visibility_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mken_gbp_visibility_metrics FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.mken_gbp_visibility_metrics FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE public.mken_gbp_visibility_metrics FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE public.mken_gbp_visibility_metrics FROM authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.mken_gbp_visibility_metrics TO service_role';
  END IF;
END $$;

-- تعزيز جدول طلبات التقييم ببيانات القناة والامتثال وفهرس فترة التهدئة (30 يوماً لكل رقم ولكل تاجر)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'mken_review_requests'
  ) THEN
    EXECUTE 'ALTER TABLE public.mken_review_requests ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT ''whatsapp''';
    EXECUTE 'ALTER TABLE public.mken_review_requests ADD COLUMN IF NOT EXISTS compliance_mode text NOT NULL DEFAULT ''direct_neutral''';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_mken_review_requests_cooldown ON public.mken_review_requests (tenant_slug, phone, sent_at DESC)';
  END IF;
END $$;

COMMIT;
