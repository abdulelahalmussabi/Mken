-- =============================================================================
-- Mken (mken.live) — Platform WhatsApp Channel Pin & Operator Capabilities
-- STATUS: NOT APPLIED. Do NOT run automatically.
-- Requires Abdulelah's explicit review and approval before manual execution
-- in the Supabase SQL Editor (or Supabase CLI) after PR merge.
--
-- Prerequisites:
--   - public.platform_operators (supabase/migrations/20261225000000_muse_onboarding_operator.sql)
--   - public.mken_whatsapp_channels & public.mken_whatsapp_admin_audit
--     (db/migrations/2026-12-20-whatsapp-merchant-isolation.sql)
--   - public.mken_saas_clients
--
-- Notes:
--   - Idempotent and wrapped in BEGIN/COMMIT.
--   - Seeds NO operator capability grants (super admin grants explicitly later).
--   - Copies NO tokens or secrets.
-- =============================================================================

BEGIN;

-- Per-account capability grants. No grants are seeded; a super admin grants later.
CREATE TABLE IF NOT EXISTS public.mken_platform_operator_capabilities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id uuid NOT NULL REFERENCES public.platform_operators(id) ON DELETE CASCADE,
  capability text NOT NULL CHECK (capability IN (
    'platform_wa.read',
    'platform_wa.reply',
    'platform_wa.template',
    'platform_wa.campaign_draft'
  )),
  granted_by text NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_by text,
  CONSTRAINT mken_platform_operator_capabilities_uq UNIQUE (operator_id, capability)
);

-- Singleton pin for Mken's own platform channel. Contains no secrets.
CREATE TABLE IF NOT EXISTS public.mken_whatsapp_platform_channel (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  tenant_slug text NOT NULL CHECK (tenant_slug = 'default'),
  display_phone_number text NOT NULL CHECK (display_phone_number = '966543530333'),
  phone_number_id text,
  waba_id text,
  pinned_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Create the pin from the existing default credentials only if the default row exists.
-- Do not copy tokens. If another channel row already owns the same Meta asset, abort.
DO $$
DECLARE
  wa jsonb;
  pid text;
  wid text;
BEGIN
  SELECT config_data->'whatsappApi' INTO wa FROM public.mken_saas_clients WHERE tenant_slug = 'default';
  IF wa IS NOT NULL AND jsonb_typeof(wa) = 'object' THEN
    pid := NULLIF(btrim(coalesce(wa->>'phoneNumberId', '')), '');
    wid := NULLIF(btrim(coalesce(wa->>'wabaId', '')), '');
    IF EXISTS (
      SELECT 1 FROM public.mken_saas_clients c
      WHERE c.tenant_slug <> 'default'
        AND ((pid IS NOT NULL AND c.config_data->'whatsappApi'->>'phoneNumberId' = pid)
          OR (wid IS NOT NULL AND c.config_data->'whatsappApi'->>'wabaId' = wid))
    ) THEN
      RAISE EXCEPTION 'Platform WhatsApp asset is also configured on another tenant';
    END IF;
    INSERT INTO public.mken_whatsapp_platform_channel (id, tenant_slug, display_phone_number, phone_number_id, waba_id)
    VALUES (true, 'default', '966543530333', pid, wid)
    ON CONFLICT (id) DO NOTHING;
  END IF;
END $$;

-- Prevent another tenant's registered channel from claiming the platform number or assets.
CREATE OR REPLACE FUNCTION public.mken_guard_platform_whatsapp_channel()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE p record;
BEGIN
  SELECT * INTO p FROM public.mken_whatsapp_platform_channel WHERE id = true;
  IF FOUND THEN
    IF NEW.tenant_slug = p.tenant_slug THEN
      IF (NEW.phone_number_id IS NOT NULL AND p.phone_number_id IS NOT NULL AND NEW.phone_number_id <> p.phone_number_id)
         OR (NEW.waba_id IS NOT NULL AND p.waba_id IS NOT NULL AND NEW.waba_id <> p.waba_id)
         OR (NEW.display_phone_number IS NOT NULL AND btrim(NEW.display_phone_number) <> ''
             AND regexp_replace(NEW.display_phone_number, '[^0-9]', '', 'g') <> p.display_phone_number) THEN
        RAISE EXCEPTION 'Platform WhatsApp channel does not match the pinned channel';
      END IF;
    ELSIF (p.phone_number_id IS NOT NULL AND NEW.phone_number_id = p.phone_number_id)
       OR (p.waba_id IS NOT NULL AND NEW.waba_id = p.waba_id) THEN
      RAISE EXCEPTION 'Meta WhatsApp asset belongs to the platform channel';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS mken_guard_platform_whatsapp_channel_trg ON public.mken_whatsapp_channels;
CREATE TRIGGER mken_guard_platform_whatsapp_channel_trg
BEFORE INSERT OR UPDATE ON public.mken_whatsapp_channels
FOR EACH ROW EXECUTE FUNCTION public.mken_guard_platform_whatsapp_channel();

CREATE INDEX IF NOT EXISTS mken_whatsapp_admin_audit_tenant_created_idx
  ON public.mken_whatsapp_admin_audit (tenant_slug, created_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['mken_platform_operator_capabilities','mken_whatsapp_platform_channel'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;

COMMIT;
