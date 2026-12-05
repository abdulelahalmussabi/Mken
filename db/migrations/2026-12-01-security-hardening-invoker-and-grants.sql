-- =============================================================================
-- SUPERSEDED 2026-12-05 — لا تُشغَّل على القاعدة الحية.
-- الملف المعتمد هو db/migrations/2026-12-05-security-hardening-v2.sql
-- هذه الهجرة تستهدف دوالاً وviews وجداولاً أغلبها غير موجود في الإنتاج،
-- وسحب verify_staff_pin من anon قبل نقل بوابة الموظفين للخادم يعطل الدخول.
-- أُبقي الملف للتاريخ فقط.
-- =============================================================================
-- هجرة مقترحة لتعزيز الأمان:
-- 1) سحب صلاحيات PUBLIC و anon و authenticated عن الدوال الحساسة وحصرها بـ service_role
-- 2) تحويل الـ 3 Views التحليلية/المالية إلى security_invoker = true مع منع anon
-- 3) تشديد عزل جداول الربط والاستحقاقات (FORCE RLS + سحب صلاحيات anon)
--
-- ملاحظة: لا تُشغَّل تلقائياً — للمراجعة والتنفيذ اليدوي عبر Supabase SQL Editor / CLI.
-- ملاحظة: الدالة العامة mken_get_public_config(text) تُركت متاحة لـ anon لأن واجهة
-- المتجر العامة (public/js/supabase-db.js) تعتمد عليها لعرض الإعدادات العامة فقط.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. تحويل الـ Views الثلاثة إلى security_invoker = true وسحب وصول anon
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    v_name TEXT;
    v_list TEXT[] := ARRAY[
        'mken_v_sales_cogs_margins',
        'mken_v_inventory_valuation_aging',
        'mken_v_zatca_vat_reconciliation'
    ];
BEGIN
    FOREACH v_name IN ARRAY v_list
    LOOP
        IF to_regclass('public.' || v_name) IS NOT NULL THEN
            EXECUTE format('ALTER VIEW public.%I SET (security_invoker = true)', v_name);
            EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon', v_name);
            EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated, service_role', v_name);
        END IF;
    END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 2. سحب صلاحيات التنفيذ من PUBLIC و anon و authenticated للدوال الحساسة
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    r RECORD;
    fn_names TEXT[] := ARRAY[
        -- مصادقة الموظفين والطوابير والربط مع نقاط البيع
        'verify_staff_pin',
        'sp_apply_manual_override',
        'pos_create_order_and_ticket',
        'sp_finalize_ticket_payment',
        'claim_next_queue_ticket',
        'anonymize_old_queue_records',
        -- الدفع والمخزون والفوترة الإلكترونية ZATCA وواتساب والتدقيق
        'mken_fn_create_checkout_session',
        'mken_fn_release_expired_reservations',
        'mken_fn_reserve_cart_inventory',
        'mken_fn_cancel_cart_reservation',
        'mken_fn_commit_cart_reservation',
        'mken_fn_process_goods_receipt',
        'mken_fn_next_zatca_sequence',
        'mken_fn_commit_zatca_invoice',
        'mken_fn_register_inbound_message',
        'mken_fn_promote_guest_user',
        'mken_fn_prevent_audit_log_mutation',
        -- العمليات المالية، الأسطول 3PL، الائتمان B2B، الولاء، والتسويات البنكية
        'calculate_pre_dispatch_demand',
        'get_zone_fleet_deficit',
        'process_batch_settlement',
        'process_b2b_credit_transaction',
        'evaluate_tenant_churn_risk',
        'calculate_dynamic_pricing',
        'get_merchant_ai_insights',
        'process_recurring_subscriptions',
        'process_customer_loyalty_points',
        'process_iso20022_bank_payouts',
        'process_franchise_royalties_and_licensing',
        'process_open_banking_reconciliation',
        'process_auto_reorder_triggers'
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
-- 3. ضمان منع anon وتفعيل FORCE RLS على جداول التراخيص والربط الجديدة
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    t_name TEXT;
    t_list TEXT[] := ARRAY[
        'tenant_entitlements',
        'enterprise_addon_invoices',
        'queue_ticket_pos_link'
    ];
BEGIN
    FOREACH t_name IN ARRAY t_list
    LOOP
        IF to_regclass('public.' || t_name) IS NOT NULL THEN
            EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t_name);
            EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t_name);
            EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon', t_name);
        END IF;
    END LOOP;
END $$;

COMMIT;
