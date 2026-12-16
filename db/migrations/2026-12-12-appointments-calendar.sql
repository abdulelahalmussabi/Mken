-- =============================================================================
-- مكّن (Makkan) — نظام التقويم والحجوزات الموحد (المرحلة 1 و 2)
-- الصالونات، المغاسل، والسبا — مع قابلية التوسع للفنادق والشقق المفروشة (المرحلة 3)
--
-- يُراجع ثم يُشغَّل يدوياً في محرر SQL في Supabase بعد مراجعة الفرع.
-- لا يُشغَّل تلقائياً من التطبيق، ولا على قاعدة الإنتاج من طلب التطوير.
--
-- قواعد العزل الصارمة (Zero Cross-Tenant Leakage):
--   * كل جدول يحتوي على tenant_id NOT NULL (معرّف المنشأة المطابق لـ mken_saas_clients.tenant_slug).
--   * هوية العميل داخل المنشأة مبنية على البريد الإلكتروني: UNIQUE (tenant_id, email).
--   * RLS مفعّل ومُجبر (ENABLE + FORCE ROW LEVEL SECURITY) على كل جدول مع سياسات Fail-Closed:
--     أي استعلام بدون ضبط app.current_tenant_id يُرجع 0 صفوف.
--   * سجل تدقيق غير قابل للتجاوز (cal_appointment_audit_logs) لكل تعديل أو حذف/إلغاء.
--   * منع التضارب على مستوى قاعدة البيانات عبر EXCLUDE USING gist داخل المعاملة (Transaction).
-- =============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- دالة مساعدة آمنة لاسترجاع معرّف المنشأة الحالي (Fail-Closed: NULL إذا لم يُضبط)
CREATE OR REPLACE FUNCTION public.cal_current_tenant_id()
RETURNS text
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT NULLIF(BTRIM(current_setting('app.current_tenant_id', true)), '');
$$;

-- دالة مساعدة آمنة لاسترجاع بريد العميل المصادق عليه حالياً (Fail-Closed: NULL إذا لم يُضبط)
CREATE OR REPLACE FUNCTION public.cal_current_customer_email()
RETURNS text
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT LOWER(NULLIF(BTRIM(current_setting('app.current_customer_email', true)), ''));
$$;

-- -----------------------------------------------------------------------------
-- 1) الفروع (cal_branches)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cal_branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  name text NOT NULL,
  address text,
  phone text,
  timezone text NOT NULL DEFAULT 'Asia/Riyadh',
  working_hours jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_default boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS cal_branches_tenant_idx
  ON public.cal_branches (tenant_id, is_active);

-- -----------------------------------------------------------------------------
-- 2) الموظفون / المختصون (cal_staff)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cal_staff (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  branch_id uuid REFERENCES public.cal_branches(id) ON DELETE SET NULL,
  name text NOT NULL,
  role text NOT NULL DEFAULT 'specialist',
  phone text,
  avatar_url text,
  color text NOT NULL DEFAULT '#0ea5e9',
  working_hours jsonb NOT NULL DEFAULT '{}'::jsonb,
  commission_rate numeric(5,2) NOT NULL DEFAULT 0 CHECK (commission_rate >= 0 AND commission_rate <= 100),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS cal_staff_tenant_branch_idx
  ON public.cal_staff (tenant_id, branch_id, is_active);

-- -----------------------------------------------------------------------------
-- 3) الخدمات (cal_services) — تشمل سياسة الإلغاء والعربون لكل خدمة
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cal_services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  name text NOT NULL,
  description text,
  category text NOT NULL DEFAULT 'salon',
  duration_minutes int NOT NULL CHECK (duration_minutes > 0 AND duration_minutes <= 1440),
  buffer_minutes int NOT NULL DEFAULT 0 CHECK (buffer_minutes >= 0 AND buffer_minutes <= 240),
  price numeric(12,2) NOT NULL DEFAULT 0 CHECK (price >= 0),
  deposit_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (deposit_amount >= 0),
  cancellation_policy text NOT NULL DEFAULT 'refundable'
    CHECK (cancellation_policy IN ('refundable', 'non_refundable', 'partial')),
  partial_refund_percent numeric(5,2) NOT NULL DEFAULT 50
    CHECK (partial_refund_percent >= 0 AND partial_refund_percent <= 100),
  currency text NOT NULL DEFAULT 'SAR',
  staff_required boolean NOT NULL DEFAULT true,
  resource_type_required text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cal_services_deposit_lte_price CHECK (deposit_amount <= price OR price = 0)
);

CREATE INDEX IF NOT EXISTS cal_services_tenant_idx
  ON public.cal_services (tenant_id, is_active);

-- -----------------------------------------------------------------------------
-- 4) ربط الموظفين بالخدمات (cal_staff_services)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cal_staff_services (
  tenant_id text NOT NULL,
  staff_id uuid NOT NULL REFERENCES public.cal_staff(id) ON DELETE CASCADE,
  service_id uuid NOT NULL REFERENCES public.cal_services(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, staff_id, service_id)
);

CREATE INDEX IF NOT EXISTS cal_staff_services_service_idx
  ON public.cal_staff_services (tenant_id, service_id);

-- -----------------------------------------------------------------------------
-- 5) الموارد العامة (cal_resources): كرسي / غرفة / سرير / غسالة / وحدة ليلية مستقبلاً
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cal_resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  branch_id uuid REFERENCES public.cal_branches(id) ON DELETE SET NULL,
  name text NOT NULL,
  resource_type text NOT NULL DEFAULT 'chair',
  -- 'slot' للصالونات/المغاسل/السبا، و 'nightly' مُصمم مسبقاً لتوسعة الفنادق والشقق المفروشة (المرحلة 3)
  booking_unit text NOT NULL DEFAULT 'slot' CHECK (booking_unit IN ('slot', 'nightly')),
  capacity int NOT NULL DEFAULT 1 CHECK (capacity > 0),
  working_hours jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS cal_resources_tenant_type_idx
  ON public.cal_resources (tenant_id, resource_type, is_active);

-- -----------------------------------------------------------------------------
-- 6) أوقات العمل الخاصة والإجازات ورمضان (cal_special_hours)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cal_special_hours (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  branch_id uuid REFERENCES public.cal_branches(id) ON DELETE CASCADE,
  staff_id uuid REFERENCES public.cal_staff(id) ON DELETE CASCADE,
  resource_id uuid REFERENCES public.cal_resources(id) ON DELETE CASCADE,
  date_from date NOT NULL,
  date_to date NOT NULL,
  is_closed boolean NOT NULL DEFAULT false,
  shifts jsonb NOT NULL DEFAULT '[]'::jsonb,
  label text,
  kind text NOT NULL DEFAULT 'special' CHECK (kind IN ('closed', 'ramadan', 'holiday', 'special')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cal_special_hours_valid_dates CHECK (date_to >= date_from)
);

CREATE INDEX IF NOT EXISTS cal_special_hours_tenant_dates_idx
  ON public.cal_special_hours (tenant_id, date_from, date_to);

-- -----------------------------------------------------------------------------
-- 7) العملاء (cal_customers) — الهوية بالبريد الإلكتروني فريدة لكل منشأة
--    UNIQUE (tenant_id, email): نفس البريد في منشأة أخرى = سجل مستقل تماماً
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cal_customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  email text NOT NULL CHECK (email = LOWER(BTRIM(email)) AND POSITION('@' IN email) > 1),
  name text NOT NULL,
  phone text,
  notes text,
  no_show_count int NOT NULL DEFAULT 0 CHECK (no_show_count >= 0),
  total_bookings int NOT NULL DEFAULT 0 CHECK (total_bookings >= 0),
  whatsapp_opt_in boolean NOT NULL DEFAULT false,
  marketing_opt_in boolean NOT NULL DEFAULT false,
  pdpl_consent_at timestamptz,
  opted_out_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cal_customers_tenant_email_key UNIQUE (tenant_id, email)
);

CREATE INDEX IF NOT EXISTS cal_customers_tenant_idx
  ON public.cal_customers (tenant_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS cal_customers_tenant_email_idx
  ON public.cal_customers (tenant_id, email);

-- -----------------------------------------------------------------------------
-- 8) قواعد التكرار للمواعيد الدورية (cal_recurring_rules — المرحلة 2)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cal_recurring_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  branch_id uuid REFERENCES public.cal_branches(id) ON DELETE SET NULL,
  staff_id uuid REFERENCES public.cal_staff(id) ON DELETE SET NULL,
  resource_id uuid REFERENCES public.cal_resources(id) ON DELETE SET NULL,
  service_id uuid REFERENCES public.cal_services(id) ON DELETE SET NULL,
  customer_id uuid REFERENCES public.cal_customers(id) ON DELETE CASCADE,
  frequency text NOT NULL CHECK (frequency IN ('daily', 'weekly', 'biweekly', 'monthly')),
  interval_count int NOT NULL DEFAULT 1 CHECK (interval_count > 0 AND interval_count <= 12),
  occurrences int NOT NULL DEFAULT 4 CHECK (occurrences > 0 AND occurrences <= 52),
  start_at timestamptz NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS cal_recurring_rules_tenant_idx
  ON public.cal_recurring_rules (tenant_id, is_active);

-- -----------------------------------------------------------------------------
-- 9) المواعيد (cal_appointments) مع قيود EXCLUDE USING gist + customer_email
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cal_appointments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  branch_id uuid REFERENCES public.cal_branches(id) ON DELETE SET NULL,
  staff_id uuid REFERENCES public.cal_staff(id) ON DELETE SET NULL,
  resource_id uuid REFERENCES public.cal_resources(id) ON DELETE SET NULL,
  service_id uuid REFERENCES public.cal_services(id) ON DELETE SET NULL,
  customer_id uuid REFERENCES public.cal_customers(id) ON DELETE SET NULL,
  customer_email text NOT NULL CHECK (customer_email = LOWER(BTRIM(customer_email)) AND POSITION('@' IN customer_email) > 1),
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL,
  buffer_end_at timestamptz NOT NULL,
  occupied_range tstzrange GENERATED ALWAYS AS (tstzrange(start_at, buffer_end_at, '[)')) STORED,
  status text NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'confirmed', 'completed', 'cancelled', 'no_show')),
  source text NOT NULL DEFAULT 'merchant' CHECK (source IN ('merchant', 'customer')),
  notes text,
  cancellation_reason text,
  deleted_at timestamptz,
  deleted_by_actor text,
  refund_status text NOT NULL DEFAULT 'none'
    CHECK (refund_status IN ('none', 'pending_refund', 'refunded', 'non_refundable', 'partial_refund_pending')),
  manage_token_hash text,
  recurring_rule_id uuid REFERENCES public.cal_recurring_rules(id) ON DELETE SET NULL,
  price_snapshot numeric(12,2) NOT NULL DEFAULT 0,
  deposit_amount numeric(12,2) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cal_appointments_valid_range CHECK (end_at > start_at AND buffer_end_at >= end_at),
  -- منع حجز نفس الموظف في فترتين متداخلتين (شاملاً وقت الفاصل/التجهيز buffer)
  CONSTRAINT cal_appointments_no_staff_overlap
    EXCLUDE USING gist (
      tenant_id WITH =,
      staff_id WITH =,
      occupied_range WITH &&
    ) WHERE (staff_id IS NOT NULL AND status IN ('booked', 'confirmed') AND deleted_at IS NULL),
  -- منع حجز نفس المورد/الغرفة/الكرسي/الغسالة في فترتين متداخلتين
  CONSTRAINT cal_appointments_no_resource_overlap
    EXCLUDE USING gist (
      tenant_id WITH =,
      resource_id WITH =,
      occupied_range WITH &&
    ) WHERE (resource_id IS NOT NULL AND status IN ('booked', 'confirmed') AND deleted_at IS NULL)
);

CREATE INDEX IF NOT EXISTS cal_appointments_tenant_time_idx
  ON public.cal_appointments (tenant_id, start_at, end_at);

CREATE INDEX IF NOT EXISTS cal_appointments_tenant_email_idx
  ON public.cal_appointments (tenant_id, customer_email, start_at DESC);

CREATE INDEX IF NOT EXISTS cal_appointments_tenant_status_idx
  ON public.cal_appointments (tenant_id, status, start_at);

CREATE INDEX IF NOT EXISTS cal_appointments_customer_idx
  ON public.cal_appointments (tenant_id, customer_id, start_at DESC);

CREATE INDEX IF NOT EXISTS cal_appointments_manage_token_idx
  ON public.cal_appointments (tenant_id, manage_token_hash)
  WHERE manage_token_hash IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 10) سجل تدقيق التعديلات والإلغاءات (cal_appointment_audit_logs)
--     يسجل: من قام بالتغيير، متى، السبب، القيم القديمة والجديدة (بدون محتوى رسائل)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cal_appointment_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  appointment_id uuid NOT NULL REFERENCES public.cal_appointments(id) ON DELETE CASCADE,
  actor_type text NOT NULL CHECK (actor_type IN ('customer', 'merchant', 'system')),
  actor_id text NOT NULL,
  action text NOT NULL CHECK (action IN ('created', 'edited', 'rescheduled', 'cancelled', 'deleted', 'status_changed')),
  reason text,
  old_values jsonb NOT NULL DEFAULT '{}'::jsonb,
  new_values jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS cal_appointment_audit_tenant_appt_idx
  ON public.cal_appointment_audit_logs (tenant_id, appointment_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 11) حجز مؤقت للفترة لمدة 5 دقائق أثناء اختيار العميل (cal_slot_holds)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cal_slot_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  branch_id uuid REFERENCES public.cal_branches(id) ON DELETE SET NULL,
  staff_id uuid REFERENCES public.cal_staff(id) ON DELETE CASCADE,
  resource_id uuid REFERENCES public.cal_resources(id) ON DELETE CASCADE,
  service_id uuid REFERENCES public.cal_services(id) ON DELETE SET NULL,
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL,
  buffer_end_at timestamptz NOT NULL,
  hold_token text NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '5 minutes'),
  released_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cal_slot_holds_valid_range CHECK (end_at > start_at AND buffer_end_at >= end_at)
);

CREATE INDEX IF NOT EXISTS cal_slot_holds_active_idx
  ON public.cal_slot_holds (tenant_id, expires_at)
  WHERE released_at IS NULL;

-- -----------------------------------------------------------------------------
-- 12) التذكيرات التلقائية (cal_reminders) — تأكيد + 24 ساعة + ساعتين
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cal_reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  appointment_id uuid NOT NULL REFERENCES public.cal_appointments(id) ON DELETE CASCADE,
  reminder_type text NOT NULL CHECK (reminder_type IN ('confirmation', '24h_before', '2h_before', 'rescheduled', 'cancelled')),
  channel text NOT NULL DEFAULT 'whatsapp',
  scheduled_for timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'skipped_opt_out', 'cancelled')),
  template_name text,
  sent_at timestamptz,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cal_reminders_unique_per_type UNIQUE (tenant_id, appointment_id, reminder_type)
);

CREATE INDEX IF NOT EXISTS cal_reminders_due_idx
  ON public.cal_reminders (status, scheduled_for)
  WHERE status = 'pending';

-- -----------------------------------------------------------------------------
-- 13) المدفوعات والعربون (cal_payments)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cal_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  appointment_id uuid NOT NULL REFERENCES public.cal_appointments(id) ON DELETE CASCADE,
  payment_kind text NOT NULL DEFAULT 'deposit' CHECK (payment_kind IN ('deposit', 'full', 'balance', 'refund')),
  amount numeric(12,2) NOT NULL CHECK (amount >= 0),
  currency text NOT NULL DEFAULT 'SAR',
  method text NOT NULL DEFAULT 'pay_at_venue' CHECK (method IN ('pay_at_venue', 'cash', 'card', 'mada', 'apple_pay', 'moyasar', 'bank_transfer')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed', 'refunded', 'waived', 'pending_refund', 'partial_refund_pending', 'non_refundable')),
  gateway_provider text,
  gateway_payment_id text,
  paid_at timestamptz,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS cal_payments_appointment_idx
  ON public.cal_payments (tenant_id, appointment_id);

-- -----------------------------------------------------------------------------
-- 14) الفواتير الجاهزة لـ ZATCA المرتبطة بالموعد (cal_invoices)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cal_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  appointment_id uuid REFERENCES public.cal_appointments(id) ON DELETE SET NULL,
  customer_id uuid REFERENCES public.cal_customers(id) ON DELETE SET NULL,
  invoice_number text NOT NULL,
  subtotal numeric(12,2) NOT NULL DEFAULT 0,
  vat_rate numeric(5,4) NOT NULL DEFAULT 0.1500,
  vat_amount numeric(12,2) NOT NULL DEFAULT 0,
  discount_amount numeric(12,2) NOT NULL DEFAULT 0,
  total_amount numeric(12,2) NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'SAR',
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'issued', 'paid', 'void')),
  zatca_uuid uuid NOT NULL DEFAULT gen_random_uuid(),
  zatca_qr_tlv text,
  zatca_xml_hash text,
  zatca_status text NOT NULL DEFAULT 'pending',
  seller_name text,
  vat_number text,
  issued_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cal_invoices_tenant_number_key UNIQUE (tenant_id, invoice_number)
);

CREATE INDEX IF NOT EXISTS cal_invoices_appointment_idx
  ON public.cal_invoices (tenant_id, appointment_id);

-- -----------------------------------------------------------------------------
-- 15-18) المرحلة 2: المناوبات، العمولات، مطابقة الصندوق، قائمة الانتظار
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cal_shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  branch_id uuid REFERENCES public.cal_branches(id) ON DELETE SET NULL,
  staff_id uuid NOT NULL REFERENCES public.cal_staff(id) ON DELETE CASCADE,
  shift_date date NOT NULL,
  start_time time NOT NULL,
  end_time time NOT NULL,
  actual_clock_in timestamptz,
  actual_clock_out timestamptz,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'active', 'completed', 'absent')),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cal_shifts_valid_time CHECK (end_time > start_time)
);

CREATE INDEX IF NOT EXISTS cal_shifts_tenant_date_idx
  ON public.cal_shifts (tenant_id, shift_date, staff_id);

CREATE TABLE IF NOT EXISTS public.cal_commissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  staff_id uuid NOT NULL REFERENCES public.cal_staff(id) ON DELETE CASCADE,
  appointment_id uuid NOT NULL REFERENCES public.cal_appointments(id) ON DELETE CASCADE,
  service_amount numeric(12,2) NOT NULL DEFAULT 0,
  commission_rate numeric(5,2) NOT NULL DEFAULT 0,
  commission_amount numeric(12,2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'accrued' CHECK (status IN ('accrued', 'paid', 'void')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cal_commissions_unique_appt UNIQUE (tenant_id, appointment_id, staff_id)
);

CREATE INDEX IF NOT EXISTS cal_commissions_tenant_staff_idx
  ON public.cal_commissions (tenant_id, staff_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.cal_cash_reconciliations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  branch_id uuid REFERENCES public.cal_branches(id) ON DELETE SET NULL,
  reconciliation_date date NOT NULL,
  expected_cash numeric(12,2) NOT NULL DEFAULT 0,
  counted_cash numeric(12,2) NOT NULL DEFAULT 0,
  expected_card numeric(12,2) NOT NULL DEFAULT 0,
  expected_transfer numeric(12,2) NOT NULL DEFAULT 0,
  variance numeric(12,2) GENERATED ALWAYS AS (counted_cash - expected_cash) STORED,
  notes text,
  closed_by text,
  closed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cal_cash_recon_unique_day UNIQUE (tenant_id, branch_id, reconciliation_date)
);

CREATE TABLE IF NOT EXISTS public.cal_waitlist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  branch_id uuid REFERENCES public.cal_branches(id) ON DELETE SET NULL,
  service_id uuid REFERENCES public.cal_services(id) ON DELETE SET NULL,
  preferred_staff_id uuid REFERENCES public.cal_staff(id) ON DELETE SET NULL,
  customer_id uuid REFERENCES public.cal_customers(id) ON DELETE CASCADE,
  desired_date date NOT NULL,
  preferred_window text,
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'notified', 'booked', 'expired', 'cancelled')),
  notified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS cal_waitlist_tenant_date_idx
  ON public.cal_waitlist (tenant_id, desired_date, status);

-- -----------------------------------------------------------------------------
-- 19) دالة قاعدة البيانات للانتقال الموحد لحالات الموعد مع تسجيل التدقيق
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cal_transition_appointment_status(
  p_tenant_id text,
  p_appointment_id uuid,
  p_new_status text,
  p_actor_type text DEFAULT 'system',
  p_actor_id text DEFAULT 'system',
  p_reason text DEFAULT NULL
) RETURNS public.cal_appointments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.cal_appointments;
  v_old_status text;
  v_allowed boolean := false;
BEGIN
  SELECT * INTO v_row
  FROM public.cal_appointments
  WHERE id = p_appointment_id AND tenant_id = p_tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'APPOINTMENT_NOT_FOUND';
  END IF;

  v_old_status := v_row.status;

  IF v_row.status = p_new_status THEN
    RETURN v_row;
  END IF;

  v_allowed := CASE v_row.status
    WHEN 'booked' THEN p_new_status IN ('confirmed', 'completed', 'cancelled', 'no_show')
    WHEN 'confirmed' THEN p_new_status IN ('completed', 'cancelled', 'no_show')
    WHEN 'completed' THEN false
    WHEN 'cancelled' THEN false
    WHEN 'no_show' THEN false
    ELSE false
  END;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: % -> %', v_row.status, p_new_status;
  END IF;

  UPDATE public.cal_appointments
  SET status = p_new_status,
      cancellation_reason = CASE WHEN p_new_status = 'cancelled' THEN COALESCE(p_reason, cancellation_reason) ELSE cancellation_reason END,
      deleted_at = CASE WHEN p_new_status = 'cancelled' THEN COALESCE(deleted_at, now()) ELSE deleted_at END,
      deleted_by_actor = CASE WHEN p_new_status = 'cancelled' THEN COALESCE(p_actor_id, deleted_by_actor) ELSE deleted_by_actor END,
      updated_at = now()
  WHERE id = p_appointment_id AND tenant_id = p_tenant_id
  RETURNING * INTO v_row;

  INSERT INTO public.cal_appointment_audit_logs (
    tenant_id, appointment_id, actor_type, actor_id, action, reason, old_values, new_values
  ) VALUES (
    p_tenant_id,
    p_appointment_id,
    p_actor_type,
    p_actor_id,
    CASE WHEN p_new_status = 'cancelled' THEN 'cancelled' ELSE 'status_changed' END,
    p_reason,
    jsonb_build_object('status', v_old_status),
    jsonb_build_object('status', p_new_status)
  );

  IF p_new_status IN ('cancelled', 'no_show', 'completed') THEN
    UPDATE public.cal_reminders
    SET status = 'cancelled', updated_at = now()
    WHERE tenant_id = p_tenant_id
      AND appointment_id = p_appointment_id
      AND status = 'pending';
  END IF;

  IF p_new_status = 'no_show' AND v_row.customer_id IS NOT NULL THEN
    UPDATE public.cal_customers
    SET no_show_count = no_show_count + 1, updated_at = now()
    WHERE id = v_row.customer_id AND tenant_id = p_tenant_id;
  END IF;

  RETURN v_row;
END;
$$;

-- -----------------------------------------------------------------------------
-- 20) تفعيل RLS القسري + سياسات Fail-Closed للعزل التام بين المنشآت والعملاء
--
--   * أي استعلام بدون app.current_tenant_id يعيد 0 صفوف (NULL = tenant_id => FALSE).
--   * على cal_appointments و cal_customers: إذا ضُبط app.current_customer_email
--     يقتصر الوصول على سجلات ذلك البريد فقط داخل تلك المنشأة.
--   * سحب كافة الصلاحيات عن PUBLIC و anon و authenticated — الوصول للخادم فقط (service_role).
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  tbl text;
  tables text[] := ARRAY[
    'cal_branches',
    'cal_staff',
    'cal_services',
    'cal_staff_services',
    'cal_resources',
    'cal_special_hours',
    'cal_customers',
    'cal_recurring_rules',
    'cal_appointments',
    'cal_appointment_audit_logs',
    'cal_slot_holds',
    'cal_reminders',
    'cal_payments',
    'cal_invoices',
    'cal_shifts',
    'cal_commissions',
    'cal_cash_reconciliations',
    'cal_waitlist'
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
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role', tbl);
    END IF;

    -- سياسة العزل الصارم: تتطلب app.current_tenant_id مطابقاً لـ tenant_id (Fail-Closed)
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_tenant_isolation', tbl);

    IF tbl = 'cal_appointments' THEN
      EXECUTE format($pol$
        CREATE POLICY %I ON public.cal_appointments
        FOR ALL
        USING (
          tenant_id = public.cal_current_tenant_id()
          AND (
            public.cal_current_customer_email() IS NULL
            OR LOWER(customer_email) = public.cal_current_customer_email()
          )
        )
        WITH CHECK (
          tenant_id = public.cal_current_tenant_id()
          AND (
            public.cal_current_customer_email() IS NULL
            OR LOWER(customer_email) = public.cal_current_customer_email()
          )
        )
      $pol$, tbl || '_tenant_isolation');
    ELSIF tbl = 'cal_customers' THEN
      EXECUTE format($pol$
        CREATE POLICY %I ON public.cal_customers
        FOR ALL
        USING (
          tenant_id = public.cal_current_tenant_id()
          AND (
            public.cal_current_customer_email() IS NULL
            OR LOWER(email) = public.cal_current_customer_email()
          )
        )
        WITH CHECK (
          tenant_id = public.cal_current_tenant_id()
          AND (
            public.cal_current_customer_email() IS NULL
            OR LOWER(email) = public.cal_current_customer_email()
          )
        )
      $pol$, tbl || '_tenant_isolation');
    ELSE
      EXECUTE format($pol$
        CREATE POLICY %I ON public.%I
        FOR ALL
        USING (tenant_id = public.cal_current_tenant_id())
        WITH CHECK (tenant_id = public.cal_current_tenant_id())
      $pol$, tbl || '_tenant_isolation', tbl);
    END IF;
  END LOOP;
END $$;

REVOKE ALL ON FUNCTION public.cal_transition_appointment_status(text, uuid, text, text, text, text) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.cal_transition_appointment_status(text, uuid, text, text, text, text) FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.cal_transition_appointment_status(text, uuid, text, text, text, text) FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.cal_transition_appointment_status(text, uuid, text, text, text, text) TO service_role;
  END IF;
END $$;

COMMIT;
