-- =============================================================================
-- مكّن — جدول منع تكرار رسائل الواتساب الواردة (Inbound Webhook Deduplication)
-- يُراجع ثم يُشغَّل يدوياً في محرر SQL في Supabase بعد دمج الكود.
-- لا يُشغَّل تلقائياً من التطبيق، ولا على قاعدة الإنتاج من طلب التطوير.
--
-- يُستخدم عبر service_role فقط من:
--   * mkn-theme/src/lib/mken/whatsapp-inbound.ts
--   * mkn-theme/src/server/platform/_lib/handlers/whatsapp-webhook.js
-- RLS مفعّل ومُجبر بلا سياسات لـ anon أو authenticated، والصلاحيات لـ service_role فقط.
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.mken_whatsapp_inbound_dedup (
  provider text NOT NULL,
  message_id text NOT NULL,
  phone text,
  tenant_slug text,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, message_id)
);

COMMENT ON TABLE public.mken_whatsapp_inbound_dedup IS
  'قفل منع تكرار الرسائل الواردة من Webhooks الواتساب (Meta / Twilio / UltraMsg). وصول service_role فقط.';

CREATE INDEX IF NOT EXISTS mken_whatsapp_inbound_dedup_tenant_received_idx
  ON public.mken_whatsapp_inbound_dedup (tenant_slug, received_at);

ALTER TABLE public.mken_whatsapp_inbound_dedup ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mken_whatsapp_inbound_dedup FORCE ROW LEVEL SECURITY;

-- No policies for anon or authenticated. service_role bypasses RLS.
REVOKE ALL ON TABLE public.mken_whatsapp_inbound_dedup FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE public.mken_whatsapp_inbound_dedup FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE public.mken_whatsapp_inbound_dedup FROM authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.mken_whatsapp_inbound_dedup TO service_role';
  END IF;
END $$;

COMMIT;
