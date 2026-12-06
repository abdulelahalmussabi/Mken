-- =============================================================================
-- مكّن — مزامنة عملاء التاجر مع جهات اتصال جوجل (People API)
-- يُراجع ثم يُشغَّل يدوياً في محرر SQL. لا يُشغَّل من التطبيق ولا من هذا المستودع.
--
-- يضيف:
--   * google_contact_resource_name على mken_customers (people/c... لمنع التكرار)
--   * mken_google_contacts_sync لتوكن contacts وإعدادات المزامنة (منفصل عن business.manage)
--   * mken_google_contacts_sync_log لأخطاء المزامنة
-- RLS مفعّل ومُجبر، والصلاحيات لـ service_role فقط. لا سياسات لـ anon أو authenticated.
-- فصل الربط يمسح التوكن هنا ولا يحذف جهات الاتصال من جوجل.
-- =============================================================================

BEGIN;

ALTER TABLE public.mken_customers
  ADD COLUMN IF NOT EXISTS google_contact_resource_name text;

COMMENT ON COLUMN public.mken_customers.google_contact_resource_name IS
  'People API resourceName (people/c...) لجهة الاتصال المتزامنة. فارغ حتى تنجح المزامنة.';

CREATE INDEX IF NOT EXISTS mken_customers_tenant_phone_idx
  ON public.mken_customers (tenant_slug, phone);

CREATE INDEX IF NOT EXISTS mken_customers_tenant_created_idx
  ON public.mken_customers (tenant_slug, created_at);

CREATE INDEX IF NOT EXISTS mken_customers_google_contact_idx
  ON public.mken_customers (tenant_slug, google_contact_resource_name)
  WHERE google_contact_resource_name IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.mken_google_contacts_sync (
  tenant_slug text PRIMARY KEY
    REFERENCES public.mken_saas_clients (tenant_slug) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  refresh_token text,
  access_token text,
  token_expiry timestamptz,
  group_resource_name text,
  last_export_at timestamptz,
  last_sync_at timestamptz,
  last_error text,
  sync_status text NOT NULL DEFAULT 'idle',
  consent_accepted_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.mken_google_contacts_sync IS
  'توكن نطاق contacts وإعداد المزامنة لكل تاجر. لا يُمنح لـ anon أو authenticated.';

CREATE TABLE IF NOT EXISTS public.mken_google_contacts_sync_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_slug text NOT NULL
    REFERENCES public.mken_saas_clients (tenant_slug) ON DELETE CASCADE,
  customer_id text,
  action text NOT NULL,
  ok boolean NOT NULL,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS mken_google_contacts_sync_log_tenant_created_idx
  ON public.mken_google_contacts_sync_log (tenant_slug, created_at DESC);

ALTER TABLE public.mken_google_contacts_sync ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mken_google_contacts_sync FORCE ROW LEVEL SECURITY;
ALTER TABLE public.mken_google_contacts_sync_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mken_google_contacts_sync_log FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.mken_google_contacts_sync FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.mken_google_contacts_sync_log FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.mken_google_contacts_sync TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.mken_google_contacts_sync_log TO service_role;

REVOKE ALL ON SEQUENCE public.mken_google_contacts_sync_log_id_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.mken_google_contacts_sync_log_id_seq TO service_role;

COMMIT;
