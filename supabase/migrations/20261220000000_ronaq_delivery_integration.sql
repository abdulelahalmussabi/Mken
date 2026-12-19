-- =============================================================================
-- Makkan (mken.live) <-> Ronaq Al-Khayal Delivery Integration
--
-- Prepared migration ONLY — do NOT apply automatically. Review and apply
-- manually via Supabase CLI or SQL Editor after PR approval.
--
-- Security & Isolation:
-- - All new tables have RLS ENABLED and FORCED.
-- - All privileges revoked from PUBLIC, anon, and authenticated.
-- - Access restricted exclusively to service_role via server-side APIs.
-- - Tenant scoping enforced on every table via tenant_slug.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Delivery Tasks (one idempotent task per tenant + order)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mken_delivery_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_slug text NOT NULL REFERENCES public.mken_saas_clients(tenant_slug) ON DELETE CASCADE,
  order_id text NOT NULL,
  provider text NOT NULL DEFAULT 'ronaq' CHECK (provider IN ('ronaq')),
  idempotency_key text NOT NULL,
  external_task_id text,
  external_tracking_code text,
  dispatch_state text NOT NULL DEFAULT 'queued'
    CHECK (dispatch_state IN ('queued', 'dispatched', 'retry_scheduled', 'failed_permanent', 'cancelled')),
  status text NOT NULL DEFAULT 'created'
    CHECK (status IN (
      'created',
      'awaiting_rider',
      'rider_assigned',
      'en_route_pickup',
      'picked_up',
      'en_route_dropoff',
      'delivered',
      'failed_delivery',
      'returned',
      'cancelled'
    )),
  eta_at timestamptz,
  estimated_minutes integer CHECK (estimated_minutes IS NULL OR estimated_minutes >= 0),
  rider_id text,
  rider_display_name text,
  assigned_at timestamptz,
  picked_up_at timestamptz,
  delivered_at timestamptz,
  cancelled_at timestamptz,
  failure_reason text,
  last_webhook_at timestamptz,
  pod_type text CHECK (pod_type IS NULL OR pod_type IN ('photo', 'signature', 'otp')),
  pod_reference text,
  pod_captured_at timestamptz,
  pickup_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  dropoff_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  parcel_description text,
  parcel_weight_kg numeric(8, 3) CHECK (parcel_weight_kg IS NULL OR parcel_weight_kg >= 0),
  cod_amount_sar numeric(12, 2) NOT NULL DEFAULT 0 CHECK (cod_amount_sar >= 0),
  declared_value_sar numeric(12, 2) NOT NULL DEFAULT 0 CHECK (declared_value_sar >= 0),
  insurance_opted_in boolean NOT NULL DEFAULT false,
  insurance_fee_sar numeric(12, 2) NOT NULL DEFAULT 0 CHECK (insurance_fee_sar >= 0),
  liability_cap_sar numeric(12, 2) NOT NULL DEFAULT 0 CHECK (liability_cap_sar >= 0),
  claim_status text NOT NULL DEFAULT 'none'
    CHECK (claim_status IN ('none', 'reported', 'under_review', 'approved', 'rejected', 'settled')),
  claim_notes text,
  claim_updated_at timestamptz,
  tracking_token_hash text,
  tracking_expires_at timestamptz,
  retry_count integer NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  next_retry_at timestamptz,
  last_error text,
  merchant_alert_required boolean NOT NULL DEFAULT false,
  merchant_alert_ack_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mken_delivery_tasks_tenant_order_unique UNIQUE (tenant_slug, order_id),
  CONSTRAINT mken_delivery_tasks_idempotency_unique UNIQUE (idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_mken_delivery_tasks_tenant_created
  ON public.mken_delivery_tasks (tenant_slug, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_mken_delivery_tasks_tenant_status
  ON public.mken_delivery_tasks (tenant_slug, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_mken_delivery_tasks_retry_due
  ON public.mken_delivery_tasks (dispatch_state, next_retry_at)
  WHERE dispatch_state = 'retry_scheduled';

CREATE INDEX IF NOT EXISTS idx_mken_delivery_tasks_external_id
  ON public.mken_delivery_tasks (provider, external_task_id)
  WHERE external_task_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 2. Immutable Delivery Status History + Webhook Event Deduplication
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mken_delivery_status_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_slug text NOT NULL REFERENCES public.mken_saas_clients(tenant_slug) ON DELETE CASCADE,
  task_id uuid NOT NULL REFERENCES public.mken_delivery_tasks(id) ON DELETE CASCADE,
  order_id text NOT NULL,
  provider text NOT NULL DEFAULT 'ronaq' CHECK (provider IN ('ronaq')),
  event_id text,
  status text NOT NULL CHECK (status IN (
    'created',
    'awaiting_rider',
    'rider_assigned',
    'en_route_pickup',
    'picked_up',
    'en_route_dropoff',
    'delivered',
    'failed_delivery',
    'returned',
    'cancelled'
  )),
  previous_status text,
  applied boolean NOT NULL DEFAULT true,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  rider_id text,
  eta_at timestamptz,
  pod_type text CHECK (pod_type IS NULL OR pod_type IN ('photo', 'signature', 'otp')),
  pod_reference text,
  source text NOT NULL CHECK (source IN ('ronaq_webhook', 'makkan_api', 'admin_action', 'cron_retry')),
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_mken_delivery_events_provider_event_id
  ON public.mken_delivery_status_events (provider, event_id)
  WHERE event_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_mken_delivery_events_tenant_task_time
  ON public.mken_delivery_status_events (tenant_slug, task_id, occurred_at ASC);

-- -----------------------------------------------------------------------------
-- 3. Auditable Delivery Billing & Revenue Split Ledger
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mken_delivery_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_slug text NOT NULL REFERENCES public.mken_saas_clients(tenant_slug) ON DELETE CASCADE,
  order_id text NOT NULL,
  task_id uuid NOT NULL REFERENCES public.mken_delivery_tasks(id) ON DELETE CASCADE,
  currency text NOT NULL DEFAULT 'SAR',
  fee_payer text NOT NULL DEFAULT 'customer' CHECK (fee_payer IN ('customer', 'merchant')),
  delivery_fee_sar numeric(12, 2) NOT NULL DEFAULT 0 CHECK (delivery_fee_sar >= 0),
  makkan_commission_rate_bps integer NOT NULL DEFAULT 0 CHECK (makkan_commission_rate_bps >= 0 AND makkan_commission_rate_bps <= 10000),
  makkan_commission_sar numeric(12, 2) NOT NULL DEFAULT 0 CHECK (makkan_commission_sar >= 0),
  ronaq_share_sar numeric(12, 2) NOT NULL DEFAULT 0 CHECK (ronaq_share_sar >= 0),
  insurance_fee_sar numeric(12, 2) NOT NULL DEFAULT 0 CHECK (insurance_fee_sar >= 0),
  cod_amount_sar numeric(12, 2) NOT NULL DEFAULT 0 CHECK (cod_amount_sar >= 0),
  cod_reconciliation_status text NOT NULL DEFAULT 'not_applicable'
    CHECK (cod_reconciliation_status IN ('not_applicable', 'pending', 'collected_by_rider', 'settled_to_merchant', 'disputed')),
  invoice_status text NOT NULL DEFAULT 'unbilled'
    CHECK (invoice_status IN ('unbilled', 'ready_for_invoice', 'invoiced', 'settled')),
  rate_config_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mken_delivery_ledger_tenant_order_unique UNIQUE (tenant_slug, order_id)
);

CREATE INDEX IF NOT EXISTS idx_mken_delivery_ledger_tenant_created
  ON public.mken_delivery_ledger (tenant_slug, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_mken_delivery_ledger_tenant_invoice
  ON public.mken_delivery_ledger (tenant_slug, invoice_status, created_at DESC);

-- -----------------------------------------------------------------------------
-- 4. Makkan Admin Operations Audit Log (immutable)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mken_delivery_admin_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_email text NOT NULL,
  actor_role text NOT NULL,
  tenant_slug text NOT NULL REFERENCES public.mken_saas_clients(tenant_slug) ON DELETE CASCADE,
  task_id uuid REFERENCES public.mken_delivery_tasks(id) ON DELETE SET NULL,
  order_id text,
  action text NOT NULL,
  reason text,
  before_state jsonb NOT NULL DEFAULT '{}'::jsonb,
  after_state jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mken_delivery_audit_tenant_created
  ON public.mken_delivery_admin_audit_logs (tenant_slug, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_mken_delivery_audit_created
  ON public.mken_delivery_admin_audit_logs (created_at DESC);

-- -----------------------------------------------------------------------------
-- 5. Force RLS + Service-Role-Only Privileges on All New Tables
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'mken_delivery_tasks',
    'mken_delivery_status_events',
    'mken_delivery_ledger',
    'mken_delivery_admin_audit_logs'
  ] LOOP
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
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'service_role_full_access_' || tbl, tbl);
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true)',
        'service_role_full_access_' || tbl,
        tbl
      );
    END IF;
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 6. Additive Delivery Columns on public.mken_orders (guarded)
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'mken_orders'
  ) THEN
    EXECUTE 'ALTER TABLE public.mken_orders ADD COLUMN IF NOT EXISTS fulfillment_mode text NOT NULL DEFAULT ''pickup''';
    EXECUTE 'ALTER TABLE public.mken_orders ADD COLUMN IF NOT EXISTS delivery_fee numeric(12, 2) NOT NULL DEFAULT 0';
    EXECUTE 'ALTER TABLE public.mken_orders ADD COLUMN IF NOT EXISTS delivery_eta_minutes integer';
    EXECUTE 'ALTER TABLE public.mken_orders ADD COLUMN IF NOT EXISTS delivery_task_id uuid';
    EXECUTE 'ALTER TABLE public.mken_orders ADD COLUMN IF NOT EXISTS delivery_insurance_opted_in boolean NOT NULL DEFAULT false';
    EXECUTE 'ALTER TABLE public.mken_orders ADD COLUMN IF NOT EXISTS delivery_declared_value_sar numeric(12, 2) NOT NULL DEFAULT 0';
  END IF;
END $$;

COMMIT;
