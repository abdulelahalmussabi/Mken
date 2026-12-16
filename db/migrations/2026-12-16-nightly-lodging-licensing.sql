-- =============================================================================
-- مكّن (Makkan) — الامتثال لتراخيص وزارة السياحة السعودية للوحدات الليلية
-- (لائحة مرفق الضيافة السياحي الخاص — السارية بتاريخ 2026-09-11)
--
-- يُراجع ثم يُشغَّل يدوياً في محرر SQL في Supabase بعد تطبيق:
--   db/migrations/2026-12-16-hospitality-nightly-ical-referral.sql
-- لا يُشغَّل تلقائياً من التطبيق.
--
-- ترتيب النشر الآمن (Safe Rollout / Deploy Order):
--   1. طبّق هذه الهجرة (2026-12-16-nightly-lodging-licensing.sql) على قاعدة البيانات.
--   2. انشر الكود الجديد مع بقاء NIGHTLY_LICENSE_GATE_ENFORCED غير مفعّل (الافتراضي false)
--      حتى لا تتوقف الوحدات القائمة ذات lodging_type = 'unset'.
--   3. من لوحة الإدارة (/admin/calendar -> الإعداد)، صنّف كل وحدة ليلية وأدخل رقم الترخيص.
--   4. بعد تصنيف كافة الوحدات، فعّل NIGHTLY_LICENSE_GATE_ENFORCED=true لفرض بوابة الترخيص
--      الكاملة وحظر أي وحدة غير مصنّفة أو بدون رقم ترخيص.
--      (ملاحظة: حظر الحجز المباشر لوحدات private_hospitality مفعّل دائماً عبر lodging_type
--      أو الحقل السابق is_private_hospitality).
--
-- يضيف الحقول التالية إلى public.cal_nightly_units بشكل idempotent (IF NOT EXISTS)
-- مع الإبقاء على سياسات RLS الحالية كما هي دون تغيير:
--   * lodging_type        ('unset' | 'private_hospitality' | 'hospitality_facility' | 'hotel')
--   * license_number      (رقم ترخيص وزارة السياحة)
--   * license_expires_on  (تاريخ انتهاء الترخيص)
--   * classification      (التصنيف السياحي / عدد النجوم أو الفئة)
-- =============================================================================

BEGIN;

ALTER TABLE public.cal_nightly_units
  ADD COLUMN IF NOT EXISTS lodging_type text NOT NULL DEFAULT 'unset',
  ADD COLUMN IF NOT EXISTS license_number text,
  ADD COLUMN IF NOT EXISTS license_expires_on date,
  ADD COLUMN IF NOT EXISTS classification text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'cal_nightly_units_lodging_type_check'
      AND conrelid = 'public.cal_nightly_units'::regclass
  ) THEN
    ALTER TABLE public.cal_nightly_units
      ADD CONSTRAINT cal_nightly_units_lodging_type_check
      CHECK (lodging_type IN ('unset', 'private_hospitality', 'hospitality_facility', 'hotel'));
  END IF;
END $$;

COMMIT;
