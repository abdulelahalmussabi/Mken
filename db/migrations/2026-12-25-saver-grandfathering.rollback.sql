-- Rollback for 2026-12-25-saver-grandfathering.sql (prepared only; do not execute without owner approval).

BEGIN;

UPDATE public.mken_saas_clients
SET config_data = jsonb_set(
      config_data,
      '{subscription}',
      (config_data->'subscription') - 'legacySaverGrandfathered',
      false
    ),
    updated_at = now()
WHERE config_data->'subscription' ? 'legacySaverGrandfathered';

UPDATE public.mken_saas_clients
SET config_data = config_data - 'legacyPreSubscriptionGrandfathered',
    updated_at = now()
WHERE config_data ? 'legacyPreSubscriptionGrandfathered';

COMMIT;
