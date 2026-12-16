-- =============================================================================
-- مكّن (Makkan) — منع التداخل للمواعيد التي لا تتطلب مختصاً ولا مورداً
-- (staff_id IS NULL AND resource_id IS NULL)
--
-- يُراجع ثم يُشغَّل يدوياً في محرر SQL في Supabase بعد تطبيق
-- db/migrations/2026-12-12-appointments-calendar.sql.
-- لا يُشغَّل تلقائياً من التطبيق، ولا على قاعدة الإنتاج من طلب التطوير.
-- =============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE public.cal_appointments
  DROP CONSTRAINT IF EXISTS cal_appointments_no_unassigned_overlap;

ALTER TABLE public.cal_appointments
  ADD CONSTRAINT cal_appointments_no_unassigned_overlap
  EXCLUDE USING gist (
    tenant_id WITH =,
    COALESCE(branch_id, '00000000-0000-0000-0000-000000000000'::uuid) WITH =,
    occupied_range WITH &&
  )
  WHERE (
    staff_id IS NULL
    AND resource_id IS NULL
    AND status IN ('booked', 'confirmed')
    AND deleted_at IS NULL
  );

COMMIT;
