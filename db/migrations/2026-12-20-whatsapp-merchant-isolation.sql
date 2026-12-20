-- =============================================================================
-- مكّن (mken.live) — عزل واتساب لكل تاجر (Task 3: Merchant-Isolated WhatsApp)
-- يُراجع ثم يُشغَّل يدوياً في محرر SQL في Supabase أو عبر Supabase CLI بعد الدمج.
-- لا يُشغَّل تلقائياً من التطبيق، ولم يُطبّق على قاعدة الإنتاج.
--
-- جميع الجداول التالية معزولة بـ tenant_slug مع تفعيل وإجبار RLS بلا سياسات لـ
-- anon أو authenticated، وصلاحيات القراءة/الكتابة لـ service_role فقط.
-- =============================================================================

BEGIN;

-- 1. سجل القنوات والأصول المملوكة للتاجر (فريد لكل phone_number_id / waba_id)
CREATE TABLE IF NOT EXISTS public.mken_whatsapp_channels (
  tenant_slug text PRIMARY KEY,
  provider text NOT NULL DEFAULT 'none',
  waba_id text,
  phone_number_id text,
  display_phone_number text,
  meta_page_id text,
  instagram_account_id text,
  connection_state text NOT NULL DEFAULT 'not_connected'
    CHECK (connection_state IN ('not_connected', 'pending_verification', 'connected', 'token_expiring', 'disconnected')),
  token_expires_at timestamptz,
  token_rotated_at timestamptz,
  granted_scopes text[] NOT NULL DEFAULT '{}',
  quality_rating text,
  messaging_limit_tier text,
  verified_name text,
  last_health_check_at timestamptz,
  last_error_code text,
  last_error_message text,
  cost_payer text NOT NULL DEFAULT 'merchant_direct_meta'
    CHECK (cost_payer IN ('merchant_direct_meta', 'platform_billed_unpriced')),
  email_fallback_enabled boolean NOT NULL DEFAULT false,
  alert_email text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS mken_whatsapp_channels_phone_number_id_uq
  ON public.mken_whatsapp_channels (phone_number_id)
  WHERE phone_number_id IS NOT NULL AND btrim(phone_number_id) <> '';

CREATE UNIQUE INDEX IF NOT EXISTS mken_whatsapp_channels_waba_id_uq
  ON public.mken_whatsapp_channels (waba_id)
  WHERE waba_id IS NOT NULL AND btrim(waba_id) <> '';

-- 2. قوالب رسائل واتساب لكل تاجر مع حالة الموافقة من ميتا
CREATE TABLE IF NOT EXISTS public.mken_whatsapp_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_slug text NOT NULL,
  name text NOT NULL,
  language text NOT NULL DEFAULT 'ar',
  category text NOT NULL DEFAULT 'UTILITY'
    CHECK (category IN ('UTILITY', 'MARKETING', 'AUTHENTICATION')),
  status text NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('APPROVED', 'PENDING', 'REJECTED', 'PAUSED', 'DISABLED')),
  body_text text NOT NULL DEFAULT '',
  meta_template_id text,
  rejection_reason text,
  last_synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mken_whatsapp_templates_tenant_name_lang_key UNIQUE (tenant_slug, name, language)
);

CREATE INDEX IF NOT EXISTS mken_whatsapp_templates_tenant_status_idx
  ON public.mken_whatsapp_templates (tenant_slug, status);

-- 3. جهات اتصال ووسوم وملاحظات صندوق الوارد المعزول لكل تاجر
CREATE TABLE IF NOT EXISTS public.mken_whatsapp_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_slug text NOT NULL,
  phone text NOT NULL,
  display_name text NOT NULL DEFAULT '',
  email text,
  tags text[] NOT NULL DEFAULT '{}',
  notes text NOT NULL DEFAULT '',
  last_inbound_at timestamptz,
  last_outbound_at timestamptz,
  unread_count int NOT NULL DEFAULT 0,
  opt_in_status text NOT NULL DEFAULT 'unknown'
    CHECK (opt_in_status IN ('opted_in', 'opted_out', 'unknown')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mken_whatsapp_contacts_tenant_phone_key UNIQUE (tenant_slug, phone)
);

CREATE INDEX IF NOT EXISTS mken_whatsapp_contacts_tenant_inbound_idx
  ON public.mken_whatsapp_contacts (tenant_slug, last_inbound_at DESC NULLS LAST);

-- 4. طابور الرسائل الصادرة عند فصل القناة أو انتهاء التوكن أو نافذة CST
CREATE TABLE IF NOT EXISTS public.mken_whatsapp_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_slug text NOT NULL,
  phone text NOT NULL,
  customer_email text,
  event_type text NOT NULL,
  body text NOT NULL,
  template_name text,
  template_language text,
  template_params jsonb NOT NULL DEFAULT '[]'::jsonb,
  appointment_id text,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'sent', 'failed', 'cancelled_opt_out', 'email_fallback_sent')),
  queue_reason text NOT NULL DEFAULT 'disconnected'
    CHECK (queue_reason IN ('disconnected', 'token_expired', 'cst_window', 'transient_error')),
  retry_count int NOT NULL DEFAULT 0,
  max_retries int NOT NULL DEFAULT 3,
  scheduled_for timestamptz NOT NULL DEFAULT now(),
  error_message text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS mken_whatsapp_outbox_tenant_status_idx
  ON public.mken_whatsapp_outbox (tenant_slug, status, scheduled_for);

-- 5. سجل استهلاك واتساب وفئات تسعير ميتا (بدون أسعار منصة غير معتمدة)
CREATE TABLE IF NOT EXISTS public.mken_whatsapp_usage_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_slug text NOT NULL,
  meta_message_id text,
  phone text,
  direction text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  event_type text,
  conversation_id text,
  pricing_category text NOT NULL DEFAULT 'unknown'
    CHECK (pricing_category IN ('service', 'utility', 'marketing', 'authentication', 'referral_conversion', 'unknown')),
  billable boolean,
  pricing_model text,
  source text NOT NULL DEFAULT 'outbound_dispatch'
    CHECK (source IN ('meta_webhook_pricing', 'outbound_dispatch', 'inbound_webhook')),
  status text,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS mken_whatsapp_usage_events_tenant_msg_source_uq
  ON public.mken_whatsapp_usage_events (tenant_slug, meta_message_id, source)
  WHERE meta_message_id IS NOT NULL AND btrim(meta_message_id) <> '';

CREATE INDEX IF NOT EXISTS mken_whatsapp_usage_events_tenant_time_idx
  ON public.mken_whatsapp_usage_events (tenant_slug, recorded_at DESC);

-- 6. سجل تدقيق وصول مشرف المنصة (Super Admin Audit)
CREATE TABLE IF NOT EXISTS public.mken_whatsapp_admin_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id text NOT NULL,
  actor_role text NOT NULL,
  tenant_slug text NOT NULL,
  action text NOT NULL,
  resource text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS mken_whatsapp_admin_audit_tenant_time_idx
  ON public.mken_whatsapp_admin_audit (tenant_slug, created_at DESC);

-- 7. أعمدة إضافية غير كاسرة على سجل الرسائل إن كان الجدول موجوداً
DO $$
BEGIN
  IF to_regclass('public.mken_whatsapp_logs') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.mken_whatsapp_logs ADD COLUMN IF NOT EXISTS meta_message_id text';
    EXECUTE 'ALTER TABLE public.mken_whatsapp_logs ADD COLUMN IF NOT EXISTS delivery_status text';
    EXECUTE 'ALTER TABLE public.mken_whatsapp_logs ADD COLUMN IF NOT EXISTS pricing_category text';
    EXECUTE 'ALTER TABLE public.mken_whatsapp_logs ADD COLUMN IF NOT EXISTS template_name text';
    EXECUTE 'CREATE INDEX IF NOT EXISTS mken_whatsapp_logs_tenant_meta_msg_idx ON public.mken_whatsapp_logs (tenant_slug, meta_message_id) WHERE meta_message_id IS NOT NULL';
  END IF;
END $$;

-- 8. تفعيل وإجبار RLS ومنع الوصول إلا لـ service_role على جميع الجداول الجديدة
DO $$
DECLARE
  tbl text;
  tables text[] := ARRAY[
    'mken_whatsapp_channels',
    'mken_whatsapp_templates',
    'mken_whatsapp_contacts',
    'mken_whatsapp_outbox',
    'mken_whatsapp_usage_events',
    'mken_whatsapp_admin_audit'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', tbl);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', tbl);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', tbl);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role', tbl);
    END IF;
  END LOOP;
END $$;

COMMIT;
