-- =============================================================================
-- مكّن — تشديد أمني v2 (2026-12-05)
-- يُراجع ثم يُشغَّل يدوياً في محرر SQL بعد نشر كود بوابة الموظفين.
-- لا يُشغَّل من التطبيق. Idempotent: to_regclass / pg_proc، وBEGIN/COMMIT.
--
-- يحل محل db/migrations/2026-12-01-security-hardening-invoker-and-grants.sql
-- (ذلك الملف معلّم SUPERSEDED ولا يُشغَّل: أغلب أهدافه غير موجودة حياً،
-- وسحب verify_staff_pin من anon قبل نقل الواجهة يعطل دخول الموظفين).
--
-- ترتيب النشر: ادمج وانشر الكود أولاً، ثم شغّل هذا الملف.
-- الكود يتوقف عن استدعاء verify_staff_pin / get_staff_appointments /
-- update_staff_appointment_status من المتصفح ويستخدم service role + جلسة httpOnly.
-- تشغيل SQL قبل النشر يقطع staff.html القديمة التي ما زالت تستخدم مفتاح anon.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1) دوال بوابة الموظفين والتدخل اليدوي: تنفيذ لـ service_role فقط
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  r record;
  fn_names text[] := ARRAY[
    'verify_staff_pin',
    'get_staff_appointments',
    'update_staff_appointment_status',
    'sp_apply_manual_override'
  ];
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS fn_sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = ANY (fn_names)
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.fn_sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.fn_sig);
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 2) mken_get_public_config تبقى لـ anon (واجهة المتجر: public/js/supabase-db.js)
--    مع search_path ثابت. لا يُسحب EXECUTE.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS fn_sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'mken_get_public_config'
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', r.fn_sig);
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 3) search_path على الدوال الست التي أشار إليها المستشار
--    verify_staff_pin, get_staff_appointments, update_staff_appointment_status,
--    handle_updated_at_custom_domains, mken_get_public_config, sp_apply_manual_override
--    الدالة الغائبة تُتخطى.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  r record;
  fn_names text[] := ARRAY[
    'verify_staff_pin',
    'get_staff_appointments',
    'update_staff_appointment_status',
    'handle_updated_at_custom_domains',
    'mken_get_public_config',
    'sp_apply_manual_override'
  ];
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS fn_sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = ANY (fn_names)
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path = public, pg_temp', r.fn_sig);
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 4) current_tenant_slug / is_super_admin / queue_is_tenant_staff
--
-- لا يُسحب EXECUTE من authenticated:
--   * current_tenant_slug و is_super_admin مستدعيتان من سياسات بلا عبارة TO
--     (تنطبق على كل الأدوار بما فيها anon و authenticated):
--     db/tenant-isolation-rls.sql (mken_appointments / orders / invoices / whatsapp)
--     db/guest-adaptive-iam-schema.sql (mken_users)
--     وسياسات الطابور TO authenticated في:
--     db/migrations/2026-11-17-queue-tenant-rls.sql
--     db/migrations/2026-11-22-queue-multi-zone.sql
--     db/migrations/2026-11-23-queue-appointments-kiosk.sql
--     db/migrations/2026-11-24-enterprise-licensing-zones.sql
--   * مسار الحجز العام يعتمد على
--     (current_tenant_slug() IS NULL AND tenant_slug IS NOT NULL)
--     داخل سياسة INSERT على mken_appointments. سحب الدالة من anon يكسر الحجز.
--   لذلك تُترك منح current_tenant_slug و is_super_admin كما هي، بما فيها anon.
--
-- queue_is_tenant_staff: كل السياسات في db/*.sql هي TO authenticated.
-- لا توجد سياسة anon تستدعيها، فيُسحب EXECUTE من PUBLIC و anon فقط
-- ويبقى لـ authenticated و service_role.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS fn_sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'queue_is_tenant_staff'
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', r.fn_sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', r.fn_sig);
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 5) Views ذات SECURITY DEFINER التي يقرأها المتجر بمفتاح anon:
--    mken_public_appointments  ← public/js/supabase-db.js fetchAppointments
--    mken_public_inventory_items ← fetchInventoryItems
--    ronaq_public_appointments ← غير مذكورة في المستودع؛ تُعالَج إن وُجدت
--      وأعمدتها ضمن أعمدة المواعيد العامة فقط.
--
-- الخيار: security_invoker = true + GRANT على الأعمدة العامة فقط + سياسة
-- SELECT لـ anon عندما يكون RLS مفعّلاً.
--
-- لماذا ليس دالة SECURITY DEFINER؟ المتجر يستدعي .from(view).select('*')
-- وليس .rpc(). استبدال الـ view بدالة يقطع شاشة الحجز والمخزون فوراً.
-- الإبقاء على اسم الـ view وأعمدته هو الأقل كسراً.
--
-- سياسة anon ليست USING (true) على كل الأعمدة: SELECT على الجدول يُسحب من
-- anon ثم يُمنح فقط لأعمدة الـ view المعروفة (بلا هاتف، ملاحظات، cost_price).
-- إن كان RLS مفعّلاً (سياسة العزل الحالية تُخفي الصفوف عن anon لأن
-- current_tenant_slug() فارغ)، تُضاف سياسة TO anon حتى تبقى خانات الحجز ظاهرة.
-- authenticated لا يحصل على هذه السياسة؛ عزل المستأجر لديه يبقى.
-- إذا أشار الـ view إلى عمود خارج القائمة العامة لا نغيّره (لا تسريب ولا كسر أعمى).
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_view text;
  v_views text[] := ARRAY[
    'mken_public_appointments',
    'ronaq_public_appointments',
    'mken_public_inventory_items'
  ];
  v_allowed text[];
  v_rel regclass;
  v_kind "char";
  v_base text;
  v_base_count int;
  v_outside int;
  v_using text;
  v_plan jsonb := '[]'::jsonb;
  v_bases text[];
  v_one text;
  v_cols text;
  v_rls boolean;
  v_policy text;
  v_item record;
BEGIN
  FOREACH v_view IN ARRAY v_views
  LOOP
    IF v_view = 'mken_public_inventory_items' THEN
      v_allowed := ARRAY[
        'id', 'tenant_slug', 'name', 'sku', 'barcode', 'sell_price',
        'quantity', 'min_stock_alert', 'image_url', 'created_at', 'updated_at'
      ];
    ELSE
      v_allowed := ARRAY[
        'id', 'tenant_slug', 'activity_id', 'service_id', 'date', 'time', 'status'
      ];
    END IF;

    v_rel := to_regclass('public.' || v_view);
    IF v_rel IS NULL THEN
      RAISE NOTICE 'security-hardening-v2: view % is absent, skipped', v_view;
      CONTINUE;
    END IF;

    SELECT c.relkind INTO v_kind FROM pg_class c WHERE c.oid = v_rel;
    IF v_kind IS DISTINCT FROM 'v' THEN
      RAISE NOTICE 'security-hardening-v2: % is not a view, skipped', v_view;
      CONTINUE;
    END IF;

    SELECT COUNT(DISTINCT vcu.table_name)
      INTO v_base_count
    FROM information_schema.view_column_usage vcu
    WHERE vcu.view_schema = 'public'
      AND vcu.view_name = v_view
      AND vcu.table_schema = 'public';

    IF v_base_count IS DISTINCT FROM 1 THEN
      RAISE NOTICE 'security-hardening-v2: % references % tables; left as-is', v_view, COALESCE(v_base_count, 0);
      CONTINUE;
    END IF;

    SELECT COUNT(*)
      INTO v_outside
    FROM information_schema.view_column_usage vcu
    WHERE vcu.view_schema = 'public'
      AND vcu.view_name = v_view
      AND vcu.table_schema = 'public'
      AND NOT (vcu.column_name = ANY (v_allowed));

    IF COALESCE(v_outside, 0) > 0 THEN
      RAISE NOTICE 'security-hardening-v2: % projects non-public columns; left as-is', v_view;
      CONTINUE;
    END IF;

    SELECT MIN(vcu.table_name)
      INTO v_base
    FROM information_schema.view_column_usage vcu
    WHERE vcu.view_schema = 'public'
      AND vcu.view_name = v_view
      AND vcu.table_schema = 'public';

    IF v_base IS NULL THEN
      RAISE NOTICE 'security-hardening-v2: % has no base table, skipped', v_view;
      CONTINUE;
    END IF;

    IF EXISTS (
      SELECT 1
      FROM information_schema.view_column_usage vcu
      WHERE vcu.view_schema = 'public'
        AND vcu.view_name = v_view
        AND vcu.column_name = 'tenant_slug'
    ) THEN
      v_using := 'tenant_slug IS NOT NULL';
    ELSE
      v_using := 'true';
    END IF;

    v_plan := v_plan || jsonb_build_array(jsonb_build_object(
      'view', v_view,
      'base', v_base,
      'using', v_using
    ));
  END LOOP;

  SELECT COALESCE(array_agg(DISTINCT item->>'base'), ARRAY[]::text[])
    INTO v_bases
  FROM jsonb_array_elements(v_plan) AS item;

  IF v_bases IS NULL THEN
    v_bases := ARRAY[]::text[];
  END IF;

  FOREACH v_one IN ARRAY v_bases
  LOOP
    SELECT string_agg(format('%I', cols.column_name), ', ' ORDER BY cols.column_name)
      INTO v_cols
    FROM (
      SELECT DISTINCT vcu.column_name
      FROM information_schema.view_column_usage vcu
      JOIN jsonb_array_elements(v_plan) AS item
        ON item->>'view' = vcu.view_name
       AND item->>'base' = v_one
      WHERE vcu.view_schema = 'public'
        AND vcu.table_schema = 'public'
        AND vcu.table_name = v_one
    ) cols;

    IF v_cols IS NULL OR v_cols = '' THEN
      RAISE NOTICE 'security-hardening-v2: base % has no public columns, skipped', v_one;
      CONTINUE;
    END IF;

    SELECT CASE
      WHEN bool_or(item->>'using' = 'tenant_slug IS NOT NULL') THEN 'tenant_slug IS NOT NULL'
      ELSE 'true'
    END
      INTO v_using
    FROM jsonb_array_elements(v_plan) AS item
    WHERE item->>'base' = v_one;

    -- One revoke/grant per base table so a second view cannot drop columns
    -- the first public view still needs.
    EXECUTE format('REVOKE SELECT ON TABLE public.%I FROM PUBLIC, anon', v_one);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated, service_role', v_one);
    EXECUTE format('GRANT SELECT (%s) ON TABLE public.%I TO anon', v_cols, v_one);

    SELECT c.relrowsecurity
      INTO v_rls
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = v_one;

    IF COALESCE(v_rls, false) THEN
      v_policy := left(v_one, 40) || '_anon_public_cols';
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_policy, v_one);
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR SELECT TO anon USING (%s)',
        v_policy,
        v_one,
        v_using
      );
    END IF;
  END LOOP;

  FOR v_item IN
    SELECT value AS spec
    FROM jsonb_array_elements(v_plan)
  LOOP
    EXECUTE format(
      'GRANT SELECT ON public.%I TO anon, authenticated, service_role',
      v_item.spec->>'view'
    );
    EXECUTE format('ALTER VIEW public.%I SET (security_invoker = true)', v_item.spec->>'view');
  END LOOP;
END $$;

COMMIT;
