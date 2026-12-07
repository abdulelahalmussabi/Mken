-- =============================================================================
-- Lock down public.mken_saas_clients to service_role only.
--
-- Drops the permissive "Full access for all operations" RLS policy (and any
-- other legacy anon/authenticated policies on this table), revokes all table
-- privileges from PUBLIC, anon, and authenticated, and grants access solely
-- to service_role so WhatsApp/Google/moyasar secrets in config_data and token
-- columns are never exposed to client keys.
--
-- Public storefront reads continue through SECURITY DEFINER RPC
-- `mken_get_public_config(text)` or server-side API routes using service_role.
-- =============================================================================

BEGIN;

ALTER TABLE public.mken_saas_clients ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Full access for all operations" ON public.mken_saas_clients;
DROP POLICY IF EXISTS "Allow public read on clients" ON public.mken_saas_clients;
DROP POLICY IF EXISTS "Allow public insert on clients" ON public.mken_saas_clients;
DROP POLICY IF EXISTS "Allow public update on clients" ON public.mken_saas_clients;
DROP POLICY IF EXISTS "Allow owner manage client" ON public.mken_saas_clients;

DO $$
DECLARE
  pol record;
BEGIN
  FOR pol IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'mken_saas_clients'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.mken_saas_clients', pol.policyname);
  END LOOP;
END $$;

REVOKE ALL ON TABLE public.mken_saas_clients FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.mken_saas_clients TO service_role;

CREATE POLICY "service_role_full_access_mken_saas_clients"
  ON public.mken_saas_clients
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

COMMIT;
