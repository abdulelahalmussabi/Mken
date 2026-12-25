-- Prepared migration ONLY (DO NOT execute against live DB without owner approval).
-- Purpose:
--   1) Grandfather existing Saver tenants (including legacy aliases: lite, basic, starter)
--      by setting config_data.subscription.legacySaverGrandfathered = true so their existing
--      services are NOT silently stripped when Saver becomes strictly page-only for new signups.
--   2) Grandfather existing pre-subscription tenants (rows with no subscription_tier and no
--      config_data.subscription object, excluding platform rows) by setting
--      config_data.legacyPreSubscriptionGrandfathered = true before enabling fail-closed
--      entitlements for rows missing subscription metadata.
--
-- Exact identification conditions:
--   A) Existing Saver tenants:
--        lower(coalesce(
--          config_data->'subscription'->>'planId',
--          config_data->'subscription'->>'plan',
--          config_data->'subscription'->>'tier',
--          subscription_tier,
--          ''
--        )) IN ('saver', 'lite', 'basic', 'starter')
--        AND tenant_slug NOT IN ('_mken_platform', 'admin', 'mken', 'default')
--
--   B) Existing pre-subscription tenants:
--        (subscription_tier IS NULL OR btrim(subscription_tier) = '')
--        AND (config_data IS NULL OR config_data->'subscription' IS NULL)
--        AND tenant_slug NOT IN ('_mken_platform', 'admin', 'mken', 'default')

BEGIN;

-- 1) Grandfather existing Saver (and legacy lite/basic/starter) tenants
UPDATE public.mken_saas_clients
SET config_data = jsonb_set(
      jsonb_set(
        coalesce(config_data, '{}'::jsonb),
        '{subscription}',
        coalesce(config_data->'subscription', '{}'::jsonb),
        true
      ),
      '{subscription,legacySaverGrandfathered}',
      'true'::jsonb,
      true
    ),
    updated_at = now()
WHERE tenant_slug NOT IN ('_mken_platform', 'admin', 'mken', 'default')
  AND lower(coalesce(
        config_data->'subscription'->>'planId',
        config_data->'subscription'->>'plan',
        config_data->'subscription'->>'tier',
        subscription_tier,
        ''
      )) IN ('saver', 'lite', 'basic', 'starter')
  AND coalesce((config_data->'subscription'->>'legacySaverGrandfathered')::boolean, false) = false;

-- 2) Grandfather existing pre-subscription tenants (no subscription_tier and no config_data.subscription)
UPDATE public.mken_saas_clients
SET config_data = jsonb_set(
      coalesce(config_data, '{}'::jsonb),
      '{legacyPreSubscriptionGrandfathered}',
      'true'::jsonb,
      true
    ),
    updated_at = now()
WHERE tenant_slug NOT IN ('_mken_platform', 'admin', 'mken', 'default')
  AND (subscription_tier IS NULL OR btrim(subscription_tier) = '')
  AND (config_data IS NULL OR config_data->'subscription' IS NULL)
  AND coalesce((config_data->>'legacyPreSubscriptionGrandfathered')::boolean, false) = false;

COMMIT;
