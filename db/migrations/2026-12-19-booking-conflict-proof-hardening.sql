-- =============================================================================
-- مكّن (Makkan) — تقوية نظام الحجوزات والمواعيد ضد التضارب (Zero Double-Booking)
--
-- يُراجع ثم يُشغَّل يدوياً في محرر SQL في Supabase بعد تطبيق:
--   1. db/migrations/2026-12-12-appointments-calendar.sql
--   2. db/migrations/2026-12-16-calendar-no-staff-overlap.sql
--   3. db/migrations/2026-12-16-hospitality-nightly-ical-referral.sql
--   4. db/migrations/2026-12-16-nightly-lodging-licensing.sql
--
-- تحذير: هذا الملف مُعدّ للمراجعة فقط ولا يُشغَّل تلقائياً من التطبيق.
-- التطبيق مصمم ليعمل بأمان (fail-safe fallback) حتى قبل تطبيق هذه الهجرة.
-- =============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- -----------------------------------------------------------------------------
-- 1) مفاتيح عدم التكرار (Idempotency Keys) للمواعيد والحجوزات الليلية
-- -----------------------------------------------------------------------------
ALTER TABLE public.cal_appointments
  ADD COLUMN IF NOT EXISTS idempotency_key text;

CREATE UNIQUE INDEX IF NOT EXISTS cal_appointments_tenant_idempotency_uniq
  ON public.cal_appointments (tenant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

ALTER TABLE public.cal_nightly_bookings
  ADD COLUMN IF NOT EXISTS idempotency_key text;

CREATE UNIQUE INDEX IF NOT EXISTS cal_nightly_bookings_tenant_idempotency_uniq
  ON public.cal_nightly_bookings (tenant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 2) منع التضارب على مستوى قاعدة البيانات للحجز المؤقت (cal_slot_holds)
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'cal_slot_holds'
      AND column_name = 'occupied_range'
  ) THEN
    ALTER TABLE public.cal_slot_holds
      ADD COLUMN occupied_range tstzrange
      GENERATED ALWAYS AS (tstzrange(start_at, buffer_end_at, '[)')) STORED;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS cal_slot_holds_tenant_token_uniq
  ON public.cal_slot_holds (tenant_id, hold_token);

-- تحرير أي حجوزات مؤقتة منتهية قبل إضافة قيود الاستبعاد لضمان نجاح الهجرة
UPDATE public.cal_slot_holds
SET released_at = now()
WHERE released_at IS NULL
  AND expires_at <= now();

ALTER TABLE public.cal_slot_holds
  DROP CONSTRAINT IF EXISTS cal_slot_holds_no_staff_overlap;

ALTER TABLE public.cal_slot_holds
  ADD CONSTRAINT cal_slot_holds_no_staff_overlap
  EXCLUDE USING gist (
    tenant_id WITH =,
    staff_id WITH =,
    occupied_range WITH &&
  ) WHERE (staff_id IS NOT NULL AND released_at IS NULL);

ALTER TABLE public.cal_slot_holds
  DROP CONSTRAINT IF EXISTS cal_slot_holds_no_resource_overlap;

ALTER TABLE public.cal_slot_holds
  ADD CONSTRAINT cal_slot_holds_no_resource_overlap
  EXCLUDE USING gist (
    tenant_id WITH =,
    resource_id WITH =,
    occupied_range WITH &&
  ) WHERE (resource_id IS NOT NULL AND released_at IS NULL);

ALTER TABLE public.cal_slot_holds
  DROP CONSTRAINT IF EXISTS cal_slot_holds_no_unassigned_overlap;

ALTER TABLE public.cal_slot_holds
  ADD CONSTRAINT cal_slot_holds_no_unassigned_overlap
  EXCLUDE USING gist (
    tenant_id WITH =,
    COALESCE(branch_id, '00000000-0000-0000-0000-000000000000'::uuid) WITH =,
    occupied_range WITH &&
  ) WHERE (staff_id IS NULL AND resource_id IS NULL AND released_at IS NULL);

-- -----------------------------------------------------------------------------
-- 3) توسيع أنواع ساعات العمل الخاصة (seasonal) وحالات/قنوات التذكيرات (processing / email)
-- -----------------------------------------------------------------------------
ALTER TABLE public.cal_special_hours
  DROP CONSTRAINT IF EXISTS cal_special_hours_kind_check;

ALTER TABLE public.cal_special_hours
  ADD CONSTRAINT cal_special_hours_kind_check
  CHECK (kind IN ('closed', 'ramadan', 'holiday', 'seasonal', 'special'));

ALTER TABLE public.cal_reminders
  DROP CONSTRAINT IF EXISTS cal_reminders_status_check;

ALTER TABLE public.cal_reminders
  ADD CONSTRAINT cal_reminders_status_check
  CHECK (status IN ('pending', 'processing', 'sent', 'failed', 'skipped_opt_out', 'cancelled'));

ALTER TABLE public.cal_reminders
  DROP CONSTRAINT IF EXISTS cal_reminders_channel_check;

ALTER TABLE public.cal_reminders
  ADD CONSTRAINT cal_reminders_channel_check
  CHECK (channel IN ('whatsapp', 'email'));

-- -----------------------------------------------------------------------------
-- 4) دالة ذرّية لحجز الفترة المؤقتة (cal_acquire_slot_hold) بقفل معاملاتي
--    تمنع سباق الحجز المؤقت المتزامن وتحرر الحجوزات المنتهية فوراً.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cal_acquire_slot_hold(
  p_tenant_id text,
  p_branch_id uuid,
  p_staff_id uuid,
  p_resource_id uuid,
  p_service_id uuid,
  p_start_at timestamptz,
  p_end_at timestamptz,
  p_buffer_end_at timestamptz,
  p_hold_token text,
  p_expires_at timestamptz
) RETURNS public.cal_slot_holds
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_range tstzrange := tstzrange(p_start_at, p_buffer_end_at, '[)');
  v_row public.cal_slot_holds;
  v_conflict boolean := false;
BEGIN
  IF p_tenant_id IS NULL OR BTRIM(p_tenant_id) = '' THEN
    RAISE EXCEPTION 'TENANT_REQUIRED';
  END IF;

  IF p_end_at <= p_start_at OR p_buffer_end_at < p_end_at THEN
    RAISE EXCEPTION 'INVALID_TIME_RANGE';
  END IF;

  -- قفل معاملاتي خاص بالمنشأة لمنع سباق الحجز المؤقت المتزامن
  PERFORM pg_advisory_xact_lock(hashtext('cal_hold:' || p_tenant_id));

  -- تحرير الحجوزات المؤقتة المنتهية فوراً حتى لا تعيق الحجز الجديد
  UPDATE public.cal_slot_holds
  SET released_at = now()
  WHERE tenant_id = p_tenant_id
    AND released_at IS NULL
    AND expires_at <= now();

  -- التحقق من عدم وجود موعد قائم متداخل
  SELECT EXISTS (
    SELECT 1
    FROM public.cal_appointments a
    WHERE a.tenant_id = p_tenant_id
      AND a.status IN ('booked', 'confirmed')
      AND a.deleted_at IS NULL
      AND a.occupied_range && v_range
      AND (
        (p_staff_id IS NOT NULL AND a.staff_id = p_staff_id)
        OR (p_resource_id IS NOT NULL AND a.resource_id = p_resource_id)
        OR (
          p_staff_id IS NULL
          AND p_resource_id IS NULL
          AND a.staff_id IS NULL
          AND a.resource_id IS NULL
          AND COALESCE(a.branch_id, '00000000-0000-0000-0000-000000000000'::uuid)
              = COALESCE(p_branch_id, '00000000-0000-0000-0000-000000000000'::uuid)
        )
      )
  ) INTO v_conflict;

  IF v_conflict THEN
    RAISE EXCEPTION 'SLOT_ALREADY_BOOKED' USING ERRCODE = '23P01';
  END IF;

  INSERT INTO public.cal_slot_holds (
    tenant_id,
    branch_id,
    staff_id,
    resource_id,
    service_id,
    start_at,
    end_at,
    buffer_end_at,
    hold_token,
    expires_at
  ) VALUES (
    p_tenant_id,
    p_branch_id,
    p_staff_id,
    p_resource_id,
    p_service_id,
    p_start_at,
    p_end_at,
    p_buffer_end_at,
    p_hold_token,
    p_expires_at
  )
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

-- -----------------------------------------------------------------------------
-- 5) دالة ذرّية لحجز دفعة التذكيرات المستحقة (FOR UPDATE SKIP LOCKED)
--    تمنع الإرسال المزدوج عند تداخل تشغيل Cron Jobs.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cal_claim_due_reminders(
  p_limit int DEFAULT 100,
  p_now timestamptz DEFAULT now()
) RETURNS TABLE (
  id uuid,
  tenant_id text,
  appointment_id uuid,
  reminder_type text,
  channel text,
  scheduled_for timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_limit int := GREATEST(1, LEAST(COALESCE(p_limit, 100), 250));
BEGIN
  RETURN QUERY
  WITH due AS (
    SELECT r.id
    FROM public.cal_reminders r
    WHERE (
      r.status = 'pending'
      AND r.scheduled_for <= p_now
    ) OR (
      r.status = 'processing'
      AND r.updated_at <= p_now - interval '10 minutes'
    )
    ORDER BY r.scheduled_for ASC
    LIMIT v_limit
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.cal_reminders r
  SET status = 'processing',
      updated_at = p_now
  FROM due
  WHERE r.id = due.id
  RETURNING r.id, r.tenant_id, r.appointment_id, r.reminder_type, r.channel, r.scheduled_for;
END;
$$;

-- -----------------------------------------------------------------------------
-- 6) صلاحيات صارمة (service_role فقط — سحب الصلاحيات عن PUBLIC و anon و authenticated)
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.cal_acquire_slot_hold(
  text, uuid, uuid, uuid, uuid, timestamptz, timestamptz, timestamptz, text, timestamptz
) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cal_claim_due_reminders(int, timestamptz) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.cal_acquire_slot_hold(
      text, uuid, uuid, uuid, uuid, timestamptz, timestamptz, timestamptz, text, timestamptz
    ) FROM anon;
    REVOKE ALL ON FUNCTION public.cal_claim_due_reminders(int, timestamptz) FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.cal_acquire_slot_hold(
      text, uuid, uuid, uuid, uuid, timestamptz, timestamptz, timestamptz, text, timestamptz
    ) FROM authenticated;
    REVOKE ALL ON FUNCTION public.cal_claim_due_reminders(int, timestamptz) FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.cal_acquire_slot_hold(
      text, uuid, uuid, uuid, uuid, timestamptz, timestamptz, timestamptz, text, timestamptz
    ) TO service_role;
    GRANT EXECUTE ON FUNCTION public.cal_claim_due_reminders(int, timestamptz) TO service_role;
  END IF;
END $$;

COMMIT;
