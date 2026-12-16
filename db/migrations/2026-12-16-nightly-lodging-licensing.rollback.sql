-- =============================================================================
-- مكّن (Makkan) — تراجع (Rollback) لهجرة تراخيص وزارة السياحة للوحدات الليلية
-- يزيل الحقول والقيد المضافة في:
--   db/migrations/2026-12-16-nightly-lodging-licensing.sql
-- مع الإبقاء على جدول public.cal_nightly_units وسياسات RLS كما هي.
-- =============================================================================

BEGIN;

ALTER TABLE public.cal_nightly_units
  DROP CONSTRAINT IF EXISTS cal_nightly_units_lodging_type_check;

ALTER TABLE public.cal_nightly_units
  DROP COLUMN IF EXISTS classification,
  DROP COLUMN IF EXISTS license_expires_on,
  DROP COLUMN IF EXISTS license_number,
  DROP COLUMN IF EXISTS lodging_type;

COMMIT;
