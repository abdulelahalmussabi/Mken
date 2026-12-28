-- Rollback for 2026-12-28-saver-price-898-grandfathering.sql (prepared only; do not execute without owner approval).
-- Removes only the unconsumed grandfathering lock written by the 2026-12-28 migration.

BEGIN;

UPDATE public.mken_saas_clients
SET config_data = jsonb_set(
      config_data,
      '{subscription}',
      (config_data->'subscription')
        - 'grandfatheredRenewalPriceSar'
        - 'grandfatheredRenewalPlanId'
        - 'grandfatheredRenewalRemaining'
        - 'grandfatheredRenewalReason',
      false
    ),
    updated_at = now()
WHERE config_data->'subscription'->>'grandfatheredRenewalReason' = 'saver_598_to_898_2026_12_28'
  AND NOT (coalesce(config_data->'subscription', '{}'::jsonb) ? 'grandfatheredRenewalConsumedAt');

UPDATE public.mken_saas_clients
SET saved_config_data = jsonb_set(
      saved_config_data,
      '{subscription}',
      (saved_config_data->'subscription')
        - 'grandfatheredRenewalPriceSar'
        - 'grandfatheredRenewalPlanId'
        - 'grandfatheredRenewalRemaining'
        - 'grandfatheredRenewalReason',
      false
    ),
    updated_at = now()
WHERE saved_config_data IS NOT NULL
  AND saved_config_data->'subscription'->>'grandfatheredRenewalReason' = 'saver_598_to_898_2026_12_28'
  AND NOT (coalesce(saved_config_data->'subscription', '{}'::jsonb) ? 'grandfatheredRenewalConsumedAt');

COMMIT;
