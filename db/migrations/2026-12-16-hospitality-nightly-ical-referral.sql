-- =============================================================================
-- مكّن (Makkan) — توسعة المخزون الليلي للضيافة + iCal + الاستعلام + الإحالة المباشرة
--
-- يُراجع ثم يُشغَّل يدوياً في محرر SQL في Supabase بعد تطبيق
-- db/migrations/2026-12-12-appointments-calendar.sql ومراجعة الفرع.
-- لا يُشغَّل تلقائياً من التطبيق، ولا على قاعدة الإنتاج من طلب التطوير.
--
-- ملاحظة حول منصات الحجز في السعودية (وزارة السياحة):
--   * تدعم هذه الجداول معيار iCalendar المفتوح (RFC 5545) للاستيراد والتصدير
--     مثل Airbnb لتوافق أي منصة تدعم iCal (مثل جاذر إن الموثّق ثنائي الاتجاه،
--     أو ليواني عند اختباره من حساب المضيف).
--   * هوما وإيجو ريت لا يتوفر لهما تكامل تقني عام موثّق ويتطلبان اتفاقاً خاصاً.
--   * ضوابط الضيافة الخاصة (حد 29 ليلة متصلة / 90 ليلة سنوياً لكل نزيل في نفس الوحدة،
--     ورقم الترخيص وشموس) هي قواعد بيانات اختيارية لكل وحدة بعد التحقق من التصنيف فقط،
--     ولا تُفترض تلقائياً على الشقق المفروشة أو الفنادق.
--
-- قواعد العزل الصارمة (Zero Cross-Tenant Leakage):
--   * كل جدول يحتوي على tenant_id NOT NULL.
--   * RLS مفعّل ومُجبر (ENABLE + FORCE ROW LEVEL SECURITY) على كل جدول مع سياسات Fail-Closed.
--   * سحب كافة الصلاحيات عن PUBLIC و anon و authenticated — الوصول للخادم فقط (service_role).
-- =============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- -----------------------------------------------------------------------------
-- 1) فئات الوحدات / الغرف لكل منشأة (cal_room_types)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cal_room_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  slug text NOT NULL CHECK (slug = LOWER(BTRIM(slug)) AND LENGTH(slug) >= 1),
  name text NOT NULL,
  capacity int NOT NULL DEFAULT 1 CHECK (capacity > 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cal_room_types_tenant_slug_key UNIQUE (tenant_id, slug)
);

CREATE INDEX IF NOT EXISTS cal_room_types_tenant_idx
  ON public.cal_room_types (tenant_id, is_active);

-- -----------------------------------------------------------------------------
-- 2) كتالوج الوحدات الليلية لكل منشأة (cal_nightly_units)
--    يعيد استخدام cal_resources (booking_unit = 'nightly') ويضيف معرّف عام
--    وحقول ضوابط الضيافة الخاصة (تُفعّل لكل وحدة فقط بعد التحقق من التصنيف).
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cal_nightly_units (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  resource_id uuid NOT NULL REFERENCES public.cal_resources(id) ON DELETE CASCADE,
  room_type_id uuid REFERENCES public.cal_room_types(id) ON DELETE SET NULL,
  public_slug text NOT NULL CHECK (public_slug = LOWER(BTRIM(public_slug)) AND LENGTH(public_slug) >= 1),
  name text NOT NULL,
  capacity int NOT NULL DEFAULT 1 CHECK (capacity > 0),
  is_active boolean NOT NULL DEFAULT true,
  -- ضوابط الضيافة الخاصة (اختيارية لكل وحدة بعد التحقق من التصنيف، ليست استشارة قانونية)
  is_private_hospitality boolean NOT NULL DEFAULT false,
  hospitality_classification text NOT NULL DEFAULT 'unverified'
    CHECK (hospitality_classification IN ('unverified', 'furnished_apartment', 'hotel', 'private_hospitality', 'other')),
  licence_number text,
  licence_period_start date,
  licence_period_end date,
  shomoos_status text NOT NULL DEFAULT 'not_applicable'
    CHECK (shomoos_status IN ('not_applicable', 'pending', 'verified', 'suspended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cal_nightly_units_tenant_resource_key UNIQUE (tenant_id, resource_id),
  CONSTRAINT cal_nightly_units_tenant_slug_key UNIQUE (tenant_id, public_slug),
  CONSTRAINT cal_nightly_units_licence_dates_valid CHECK (
    licence_period_end IS NULL OR licence_period_start IS NULL OR licence_period_end >= licence_period_start
  )
);

CREATE INDEX IF NOT EXISTS cal_nightly_units_tenant_active_idx
  ON public.cal_nightly_units (tenant_id, is_active);

-- -----------------------------------------------------------------------------
-- 3) جدول التوافر والأسعار والقيود اليومي لكل وحدة (cal_nightly_inventory — ARI)
--    الأسعار بيانات يُدخلها التاجر فقط (بدون أسعار ثابتة في الكود).
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cal_nightly_inventory (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  resource_id uuid NOT NULL REFERENCES public.cal_resources(id) ON DELETE CASCADE,
  stay_date date NOT NULL,
  available_count int NOT NULL DEFAULT 1 CHECK (available_count >= 0),
  nightly_rate numeric(12,2) CHECK (nightly_rate IS NULL OR nightly_rate >= 0),
  currency text NOT NULL DEFAULT 'SAR',
  min_stay int NOT NULL DEFAULT 1 CHECK (min_stay >= 1 AND min_stay <= 365),
  max_stay int CHECK (max_stay IS NULL OR max_stay >= min_stay),
  closed_to_arrival boolean NOT NULL DEFAULT false,
  closed_to_departure boolean NOT NULL DEFAULT false,
  stop_sell boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cal_nightly_inventory_tenant_res_date_key UNIQUE (tenant_id, resource_id, stay_date)
);

CREATE INDEX IF NOT EXISTS cal_nightly_inventory_lookup_idx
  ON public.cal_nightly_inventory (tenant_id, resource_id, stay_date);

-- -----------------------------------------------------------------------------
-- 4) حجوزات وإغلاقات الليالي (cal_nightly_bookings)
--    تشمل: الحجز المباشر، الإحالة بدون عمولة، وحجوزات/إغلاقات القنوات الخارجية
--    مع منع التداخل عبر EXCLUDE USING gist، ومعرّف قناة فريد لمنع التكرار (Idempotent).
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cal_nightly_bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  resource_id uuid NOT NULL REFERENCES public.cal_resources(id) ON DELETE CASCADE,
  customer_id uuid REFERENCES public.cal_customers(id) ON DELETE SET NULL,
  customer_email text CHECK (
    customer_email IS NULL OR (customer_email = LOWER(BTRIM(customer_email)) AND POSITION('@' IN customer_email) > 1)
  ),
  checkin_date date NOT NULL,
  checkout_date date NOT NULL,
  stay_range daterange GENERATED ALWAYS AS (daterange(checkin_date, checkout_date, '[)')) STORED,
  nights int GENERATED ALWAYS AS (checkout_date - checkin_date) STORED,
  guests int NOT NULL DEFAULT 1 CHECK (guests > 0),
  status text NOT NULL DEFAULT 'booked'
    CHECK (status IN ('booked', 'confirmed', 'checked_in', 'checked_out', 'cancelled', 'no_show')),
  source text NOT NULL DEFAULT 'direct'
    CHECK (source IN ('direct', 'merchant', 'referral', 'external_ical', 'external_ota')),
  referral_code text,
  external_channel text,
  external_reservation_id text,
  external_uid text,
  notes text,
  marketing_opt_in boolean NOT NULL DEFAULT false,
  pdpl_consent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cal_nightly_bookings_valid_dates CHECK (checkout_date > checkin_date),
  CONSTRAINT cal_nightly_bookings_no_overlap
    EXCLUDE USING gist (
      tenant_id WITH =,
      resource_id WITH =,
      stay_range WITH &&
    ) WHERE (status IN ('booked', 'confirmed', 'checked_in'))
);

-- منع تكرار استيراد نفس الحجز من قناة خارجية (Idempotent external intake)
CREATE UNIQUE INDEX IF NOT EXISTS cal_nightly_bookings_external_id_uniq
  ON public.cal_nightly_bookings (tenant_id, external_channel, external_reservation_id)
  WHERE external_channel IS NOT NULL AND external_reservation_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS cal_nightly_bookings_tenant_res_dates_idx
  ON public.cal_nightly_bookings (tenant_id, resource_id, checkin_date, checkout_date);

CREATE INDEX IF NOT EXISTS cal_nightly_bookings_tenant_source_idx
  ON public.cal_nightly_bookings (tenant_id, source, created_at DESC);

CREATE INDEX IF NOT EXISTS cal_nightly_bookings_tenant_referral_idx
  ON public.cal_nightly_bookings (tenant_id, referral_code, created_at DESC)
  WHERE referral_code IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 5) ربط الوحدات والأسعار بالقنوات الخارجية (cal_external_mappings)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cal_external_mappings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  resource_id uuid NOT NULL REFERENCES public.cal_resources(id) ON DELETE CASCADE,
  room_type_id uuid REFERENCES public.cal_room_types(id) ON DELETE SET NULL,
  external_channel text NOT NULL,
  external_unit_id text NOT NULL,
  external_rate_plan_id text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cal_external_mappings_uniq UNIQUE (tenant_id, external_channel, external_unit_id)
);

CREATE INDEX IF NOT EXISTS cal_external_mappings_tenant_res_idx
  ON public.cal_external_mappings (tenant_id, resource_id, is_active);

-- -----------------------------------------------------------------------------
-- 6) رموز تغذية iCal الصادرة لكل وحدة (cal_ical_feed_tokens)
--    يُخزّن التوكن كهاش SHA-256 فقط وقابل للتدوير (Rotation).
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cal_ical_feed_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  resource_id uuid NOT NULL REFERENCES public.cal_resources(id) ON DELETE CASCADE,
  token_hash text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  rotated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cal_ical_feed_tokens_tenant_res_key UNIQUE (tenant_id, resource_id)
);

-- -----------------------------------------------------------------------------
-- 7) روابط استيراد iCal الخارجية لكل وحدة (cal_ical_import_feeds)
--    يُخزّن الرابط مشفّراً (enc:v1:... عبر AES-256-GCM) ولا يُسجّل الرابط الكامل في السجلات.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cal_ical_import_feeds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  resource_id uuid NOT NULL REFERENCES public.cal_resources(id) ON DELETE CASCADE,
  external_channel text NOT NULL DEFAULT 'external_ical',
  label text,
  feed_url_encrypted text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  last_sync_at timestamptz,
  last_sync_status text CHECK (last_sync_status IS NULL OR last_sync_status IN ('ok', 'partial_conflict', 'error')),
  last_events_seen int NOT NULL DEFAULT 0,
  last_events_added int NOT NULL DEFAULT 0,
  last_events_removed int NOT NULL DEFAULT 0,
  last_conflicts_count int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS cal_ical_import_feeds_tenant_res_idx
  ON public.cal_ical_import_feeds (tenant_id, resource_id, is_active);

-- -----------------------------------------------------------------------------
-- 8) سجل مزامنة iCal والتعارضات (cal_ical_sync_logs)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cal_ical_sync_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  resource_id uuid NOT NULL REFERENCES public.cal_resources(id) ON DELETE CASCADE,
  feed_id uuid REFERENCES public.cal_ical_import_feeds(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('ok', 'partial_conflict', 'error')),
  events_seen int NOT NULL DEFAULT 0,
  events_added int NOT NULL DEFAULT 0,
  events_removed int NOT NULL DEFAULT 0,
  conflicts_count int NOT NULL DEFAULT 0,
  conflict_details jsonb NOT NULL DEFAULT '[]'::jsonb,
  error_code text,
  synced_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS cal_ical_sync_logs_tenant_res_idx
  ON public.cal_ical_sync_logs (tenant_id, resource_id, synced_at DESC);

-- -----------------------------------------------------------------------------
-- 9) أكواد الإحالة المباشرة الخالية من عمولة المنصات (cal_referral_codes)
--    مربوطة بمنشأة واحدة فقط (tenant_id)، والخصم/العمولة افتراضياً 0 (بيانات التاجر فقط).
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cal_referral_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  resource_id uuid REFERENCES public.cal_resources(id) ON DELETE SET NULL,
  code text NOT NULL CHECK (code = LOWER(BTRIM(code)) AND LENGTH(code) >= 2 AND LENGTH(code) <= 64),
  label text,
  discount_type text NOT NULL DEFAULT 'none' CHECK (discount_type IN ('none', 'percent', 'fixed')),
  discount_value numeric(12,2) NOT NULL DEFAULT 0 CHECK (discount_value >= 0),
  commission_percent numeric(5,2) NOT NULL DEFAULT 0 CHECK (commission_percent >= 0 AND commission_percent <= 100),
  is_active boolean NOT NULL DEFAULT true,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cal_referral_codes_tenant_code_key UNIQUE (tenant_id, code)
);

CREATE INDEX IF NOT EXISTS cal_referral_codes_tenant_active_idx
  ON public.cal_referral_codes (tenant_id, is_active);

-- -----------------------------------------------------------------------------
-- 10) فرض قواعد الضيافة الخاصة (29 ليلة متصلة / 90 ليلة إجمالية خلال فترة الترخيص)
--     تُطبّق فقط على الوحدات المعلّمة is_private_hospitality = true
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cal_enforce_private_hospitality_limits()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_unit public.cal_nightly_units;
  v_nights int;
  v_period_start date;
  v_period_end date;
  v_existing_nights int := 0;
BEGIN
  IF NEW.status NOT IN ('booked', 'confirmed', 'checked_in', 'checked_out') THEN
    RETURN NEW;
  END IF;

  -- الإغلاقات المستوردة من iCal الخارجي لا تحمل هوية نزيل
  IF NEW.source = 'external_ical' THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_unit
  FROM public.cal_nightly_units
  WHERE tenant_id = NEW.tenant_id AND resource_id = NEW.resource_id;

  IF NOT FOUND OR v_unit.is_private_hospitality IS NOT TRUE THEN
    RETURN NEW;
  END IF;

  v_nights := NEW.checkout_date - NEW.checkin_date;
  IF v_nights > 29 THEN
    RAISE EXCEPTION 'PRIVATE_HOSPITALITY_MAX_29_CONSECUTIVE_NIGHTS';
  END IF;

  IF NEW.customer_email IS NOT NULL THEN
    v_period_start := COALESCE(v_unit.licence_period_start, (NEW.checkin_date - INTERVAL '365 days')::date);
    v_period_end := COALESCE(v_unit.licence_period_end, (NEW.checkin_date + INTERVAL '365 days')::date);

    SELECT COALESCE(SUM(checkout_date - checkin_date), 0)
    INTO v_existing_nights
    FROM public.cal_nightly_bookings
    WHERE tenant_id = NEW.tenant_id
      AND resource_id = NEW.resource_id
      AND LOWER(customer_email) = LOWER(NEW.customer_email)
      AND status IN ('booked', 'confirmed', 'checked_in', 'checked_out')
      AND id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
      AND checkin_date < v_period_end
      AND checkout_date > v_period_start;

    IF (v_existing_nights + v_nights) > 90 THEN
      RAISE EXCEPTION 'PRIVATE_HOSPITALITY_MAX_90_TOTAL_NIGHTS';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_cal_nightly_private_hospitality_limits ON public.cal_nightly_bookings;
CREATE TRIGGER trg_cal_nightly_private_hospitality_limits
  BEFORE INSERT OR UPDATE ON public.cal_nightly_bookings
  FOR EACH ROW
  EXECUTE FUNCTION public.cal_enforce_private_hospitality_limits();

-- -----------------------------------------------------------------------------
-- 11) تفعيل RLS القسري + سياسات Fail-Closed على كافة الجداول الجديدة (service_role فقط)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  tbl text;
  tables text[] := ARRAY[
    'cal_room_types',
    'cal_nightly_units',
    'cal_nightly_inventory',
    'cal_nightly_bookings',
    'cal_external_mappings',
    'cal_ical_feed_tokens',
    'cal_ical_import_feeds',
    'cal_ical_sync_logs',
    'cal_referral_codes'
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

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_tenant_isolation', tbl);
    EXECUTE format($pol$
      CREATE POLICY %I ON public.%I
      FOR ALL
      USING (tenant_id = public.cal_current_tenant_id())
      WITH CHECK (tenant_id = public.cal_current_tenant_id())
    $pol$, tbl || '_tenant_isolation', tbl);
  END LOOP;
END $$;

COMMIT;
