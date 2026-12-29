-- =============================================================================
-- Mken (مكّن) — Google Calendar read-only sync for the unified calendar (Phase 1)
--
-- PREPARED ONLY. Review, then apply manually (Supabase CLI or SQL editor) after
-- the code is merged. Runtime code detects missing tables and fails safely
-- (availability, calendar views and cron keep working with zero regression).
--
-- Tables:
--   * cal_google_connections — one owner/firm-level connection (staff_id IS NULL)
--     and at most one connection per staff member (lawyer) per tenant. OAuth
--     tokens are stored AES-256-GCM encrypted by the server (enc:v1:...).
--   * cal_google_calendars   — calendars discovered via calendarList.list, the
--     per-calendar selection / "block online booking slots" toggle, the
--     incremental sync token and push (watch) channel metadata. Only a SHA-256
--     hash of the channel token is stored.
--   * cal_google_events      — cached, normalized external events (recurring
--     events expanded into instances). Never written into cal_appointments.
--   * cal_google_oauth_states — short-lived, single-use OAuth flow state rows
--     binding each Google Calendar connection attempt to the initiating
--     authenticated session and browser nonce (SHA-256 hash only).
--
-- Security: RLS ENABLE + FORCE, all privileges revoked from PUBLIC/anon/
-- authenticated, service_role-only policies. Tokens and events are server-only.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1) Connections (owner-level or per-staff)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cal_google_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  staff_id uuid NULL REFERENCES public.cal_staff(id) ON DELETE CASCADE,
  google_email text,
  access_token_encrypted text,
  refresh_token_encrypted text,
  token_expiry timestamptz,
  granted_scopes text,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'reconnect_required', 'error', 'disconnected')),
  last_error text,
  last_sync_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- One connection per staff member per tenant
CREATE UNIQUE INDEX IF NOT EXISTS uq_cal_google_connections_tenant_staff
  ON public.cal_google_connections (tenant_id, staff_id)
  WHERE staff_id IS NOT NULL;

-- Exactly one owner/firm-level connection per tenant
CREATE UNIQUE INDEX IF NOT EXISTS uq_cal_google_connections_tenant_owner
  ON public.cal_google_connections (tenant_id)
  WHERE staff_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_cal_google_connections_tenant_status
  ON public.cal_google_connections (tenant_id, status);

-- -----------------------------------------------------------------------------
-- 2) Calendars discovered on each connection
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cal_google_calendars (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  connection_id uuid NOT NULL REFERENCES public.cal_google_connections(id) ON DELETE CASCADE,
  staff_id uuid NULL REFERENCES public.cal_staff(id) ON DELETE SET NULL,
  google_calendar_id text NOT NULL,
  summary text,
  time_zone text,
  is_primary boolean NOT NULL DEFAULT false,
  is_selected boolean NOT NULL DEFAULT false,
  block_public_availability boolean NOT NULL DEFAULT true,
  sync_token text,
  last_sync_at timestamptz,
  last_sync_status text,
  last_error text,
  watch_channel_id text UNIQUE,
  watch_resource_id text,
  watch_token_hash text,
  watch_expiration timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cal_google_calendars_connection_calendar_unique UNIQUE (connection_id, google_calendar_id)
);

CREATE INDEX IF NOT EXISTS idx_cal_google_calendars_tenant_selected
  ON public.cal_google_calendars (tenant_id, is_selected, block_public_availability);

CREATE INDEX IF NOT EXISTS idx_cal_google_calendars_watch_expiration
  ON public.cal_google_calendars (watch_expiration)
  WHERE watch_channel_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 3) Cached external events (read-only mirror; never copied to cal_appointments)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cal_google_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  connection_id uuid NOT NULL REFERENCES public.cal_google_connections(id) ON DELETE CASCADE,
  calendar_id uuid NOT NULL REFERENCES public.cal_google_calendars(id) ON DELETE CASCADE,
  staff_id uuid NULL REFERENCES public.cal_staff(id) ON DELETE SET NULL,
  google_event_id text NOT NULL,
  recurring_event_id text,
  summary text,
  status text NOT NULL DEFAULT 'confirmed'
    CHECK (status IN ('confirmed', 'tentative', 'cancelled')),
  transparency text NOT NULL DEFAULT 'opaque'
    CHECK (transparency IN ('opaque', 'transparent')),
  visibility text,
  is_all_day boolean NOT NULL DEFAULT false,
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL,
  etag text,
  google_updated_at timestamptz,
  raw_html_link text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cal_google_events_calendar_event_unique UNIQUE (calendar_id, google_event_id)
);

CREATE INDEX IF NOT EXISTS idx_cal_google_events_tenant_range
  ON public.cal_google_events (tenant_id, start_at, end_at);

CREATE INDEX IF NOT EXISTS idx_cal_google_events_tenant_staff_range
  ON public.cal_google_events (tenant_id, staff_id, start_at, end_at);

CREATE INDEX IF NOT EXISTS idx_cal_google_events_calendar
  ON public.cal_google_events (calendar_id);

-- -----------------------------------------------------------------------------
-- 4) Short-lived OAuth pending flows (single-use session + browser binding)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cal_google_oauth_states (
  id text PRIMARY KEY,
  tenant_slug text NOT NULL,
  staff_id text NULL,
  initiator_identity text NOT NULL,
  nonce_hash text NOT NULL,
  return_host text NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cal_google_oauth_states_expires_at
  ON public.cal_google_oauth_states (expires_at);

CREATE INDEX IF NOT EXISTS idx_cal_google_oauth_states_tenant_created
  ON public.cal_google_oauth_states (tenant_slug, created_at DESC);

-- -----------------------------------------------------------------------------
-- 5) RLS (ENABLE + FORCE), revoke client roles, service_role-only policies
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  tbl text;
  tables text[] := ARRAY[
    'cal_google_connections',
    'cal_google_calendars',
    'cal_google_events',
    'cal_google_oauth_states'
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

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_service_role_only', tbl);

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role', tbl);
      EXECUTE format($pol$
        CREATE POLICY %I ON public.%I
        FOR ALL
        TO service_role
        USING (true)
        WITH CHECK (true)
      $pol$, tbl || '_service_role_only', tbl);
    END IF;
  END LOOP;
END $$;

COMMIT;
