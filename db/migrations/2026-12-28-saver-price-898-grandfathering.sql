-- Prepared migration ONLY (DO NOT execute against live DB without owner approval).
-- Owner decision: 2026-12-28 — raise Web Page (صفحة ويب, slug `saver`) price from
-- 598 to 898 SAR/year (VAT included) for NEW subscribers only.
--
-- Purpose:
--   Record a one-time grandfathered renewal price lock of 598 SAR/year (VAT included)
--   on existing Web Page (`saver` and legacy aliases `lite`, `basic`, `starter`, `web_page_only`)
--   subscribers who paid 598 SAR (or 1,148 SAR with the 550 SAR custom domain add-on),
--   so they keep 598 SAR at their FIRST renewal only, after which subsequent renewals
--   automatically use the standard 898 SAR/year catalog price.
--
-- Schema impact:
--   Add-only JSONB metadata inside existing `config_data->'subscription'` (and
--   `saved_config_data->'subscription'` if a tenant is currently in expired snapshot state).
--   No DDL / schema alterations required.
--
-- Fields recorded inside `subscription`:
--   - grandfatheredRenewalPriceSar: 598
--   - grandfatheredRenewalPlanId: "saver"
--   - grandfatheredRenewalRemaining: 1
--   - grandfatheredRenewalReason: "saver_598_to_898_2026_12_28"
--
-- =============================================================================
-- PRE-FLIGHT VERIFICATION QUERIES (run read-only FIRST in Supabase SQL Editor)
-- =============================================================================
--
-- 1) Preview exact tenants that WILL be grandfathered at 598 SAR for first renewal:
--    SELECT
--      c.tenant_slug,
--      c.business_name,
--      c.subscription_status,
--      c.subscription_tier,
--      c.subscription_end,
--      i.amount AS last_paid_amount,
--      i.created_at AS last_paid_at
--    FROM public.mken_saas_clients c
--    JOIN LATERAL (
--      SELECT amount, created_at
--      FROM public.mken_saas_invoices
--      WHERE tenant_slug = c.tenant_slug
--        AND lower(coalesce(status, '')) = 'paid'
--        AND months = 12
--        AND (abs(amount - 598) <= 0.01 OR abs(amount - 1148) <= 0.01)
--      ORDER BY created_at DESC
--      LIMIT 1
--    ) i ON true
--    WHERE c.tenant_slug NOT IN ('_mken_platform', 'admin', 'mken', 'default')
--      AND lower(coalesce(
--        c.saved_config_data->'subscription'->>'planId',
--        c.saved_config_data->'subscription'->>'plan',
--        c.saved_config_data->'subscription'->>'tier',
--        c.config_data->'subscription'->>'planId',
--        c.config_data->'subscription'->>'plan',
--        c.config_data->'subscription'->>'tier',
--        c.subscription_tier,
--        ''
--      )) IN ('saver', 'lite', 'basic', 'starter', 'web_page_only')
--    ORDER BY c.tenant_slug;
--
-- 2) Sanity check: list any active/grace Web Page tenants WITHOUT a 598/1148 paid invoice
--    (e.g., manually activated outside Moyasar/invoices) so the owner can decide if any
--    additional tenant_slug should be grandfathered manually:
--    SELECT c.tenant_slug, c.business_name, c.subscription_status, c.subscription_tier, c.subscription_end
--    FROM public.mken_saas_clients c
--    WHERE c.tenant_slug NOT IN ('_mken_platform', 'admin', 'mken', 'default')
--      AND lower(coalesce(c.subscription_status, '')) IN ('active', 'grace')
--      AND lower(coalesce(
--        c.saved_config_data->'subscription'->>'planId',
--        c.saved_config_data->'subscription'->>'plan',
--        c.saved_config_data->'subscription'->>'tier',
--        c.config_data->'subscription'->>'planId',
--        c.config_data->'subscription'->>'plan',
--        c.config_data->'subscription'->>'tier',
--        c.subscription_tier,
--        ''
--      )) IN ('saver', 'lite', 'basic', 'starter', 'web_page_only')
--      AND NOT EXISTS (
--        SELECT 1
--        FROM public.mken_saas_invoices i
--        WHERE i.tenant_slug = c.tenant_slug
--          AND lower(coalesce(i.status, '')) = 'paid'
--          AND i.months = 12
--          AND (abs(i.amount - 598) <= 0.01 OR abs(i.amount - 1148) <= 0.01)
--      )
--    ORDER BY c.tenant_slug;

BEGIN;

-- 1) Record 598 SAR first-renewal grandfathering on config_data->'subscription'
--    for existing Web Page subscribers who paid 598 (or 1,148 with custom domain).
--    Idempotent: skips any row that already has a grandfatheredRenewalPriceSar or
--    grandfatheredRenewalConsumedAt recorded.
UPDATE public.mken_saas_clients c
SET config_data = jsonb_set(
      coalesce(c.config_data, '{}'::jsonb),
      '{subscription}',
      coalesce(c.config_data->'subscription', '{}'::jsonb) || jsonb_build_object(
        'grandfatheredRenewalPriceSar', 598,
        'grandfatheredRenewalPlanId', 'saver',
        'grandfatheredRenewalRemaining', 1,
        'grandfatheredRenewalReason', 'saver_598_to_898_2026_12_28'
      ),
      true
    ),
    saved_config_data = CASE
      WHEN c.saved_config_data IS NOT NULL THEN jsonb_set(
        c.saved_config_data,
        '{subscription}',
        coalesce(c.saved_config_data->'subscription', '{}'::jsonb) || jsonb_build_object(
          'grandfatheredRenewalPriceSar', 598,
          'grandfatheredRenewalPlanId', 'saver',
          'grandfatheredRenewalRemaining', 1,
          'grandfatheredRenewalReason', 'saver_598_to_898_2026_12_28'
        ),
        true
      )
      ELSE c.saved_config_data
    END,
    updated_at = now()
WHERE c.tenant_slug NOT IN ('_mken_platform', 'admin', 'mken', 'default')
  AND lower(coalesce(
        c.saved_config_data->'subscription'->>'planId',
        c.saved_config_data->'subscription'->>'plan',
        c.saved_config_data->'subscription'->>'tier',
        c.config_data->'subscription'->>'planId',
        c.config_data->'subscription'->>'plan',
        c.config_data->'subscription'->>'tier',
        c.subscription_tier,
        ''
      )) IN ('saver', 'lite', 'basic', 'starter', 'web_page_only')
  AND EXISTS (
        SELECT 1
        FROM public.mken_saas_invoices i
        WHERE i.tenant_slug = c.tenant_slug
          AND lower(coalesce(i.status, '')) = 'paid'
          AND i.months = 12
          AND (abs(i.amount - 598) <= 0.01 OR abs(i.amount - 1148) <= 0.01)
      )
  AND NOT (coalesce(c.config_data->'subscription', '{}'::jsonb) ? 'grandfatheredRenewalPriceSar')
  AND NOT (coalesce(c.config_data->'subscription', '{}'::jsonb) ? 'grandfatheredRenewalConsumedAt')
  AND NOT (coalesce(c.saved_config_data->'subscription', '{}'::jsonb) ? 'grandfatheredRenewalPriceSar')
  AND NOT (coalesce(c.saved_config_data->'subscription', '{}'::jsonb) ? 'grandfatheredRenewalConsumedAt');

COMMIT;
