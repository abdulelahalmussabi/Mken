-- =============================================================================
-- مكّن (Mken Platform) — بطاقات المحفظة الرقمية للطابور (المرحلة 1)
-- Apple Wallet (.pkpass + Web Service) & Google Wallet (Generic Pass)
-- تحذير: لا تشغّل هذا الملف تلقائياً — يُراجع ويُطبَّق يدوياً في Supabase SQL Editor.
-- آمن لإعادة التشغيل (Idempotent).
-- =============================================================================

-- 1. جدول بطاقات المحفظة المصدرة لكل تذكرة (Google + Apple)
CREATE TABLE IF NOT EXISTS public.wallet_passes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id TEXT NOT NULL,
    tenant_slug TEXT NOT NULL,
    tenant_id TEXT GENERATED ALWAYS AS (tenant_slug) STORED,
    platform TEXT NOT NULL CHECK (platform IN ('google', 'apple')),
    serial TEXT NOT NULL,
    auth_token_hash TEXT,
    pass_type_id TEXT,
    google_object_id TEXT,
    last_updated_tag TEXT NOT NULL,
    ticket_closed_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT wallet_passes_tenant_ticket_platform_uniq UNIQUE (tenant_slug, ticket_id, platform),
    CONSTRAINT wallet_passes_platform_serial_uniq UNIQUE (platform, serial)
);

CREATE INDEX IF NOT EXISTS idx_wallet_passes_tenant_ticket
    ON public.wallet_passes (tenant_slug, ticket_id);

CREATE INDEX IF NOT EXISTS idx_wallet_passes_serial_type
    ON public.wallet_passes (platform, serial, pass_type_id);

CREATE INDEX IF NOT EXISTS idx_wallet_passes_closed_retention
    ON public.wallet_passes (ticket_closed_at)
    WHERE ticket_closed_at IS NOT NULL;

-- 2. جدول تسجيلات أجهزة Apple Wallet لتحديث البطاقات عبر APNs
CREATE TABLE IF NOT EXISTS public.wallet_registrations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_slug TEXT NOT NULL,
    tenant_id TEXT GENERATED ALWAYS AS (tenant_slug) STORED,
    device_library_id TEXT NOT NULL,
    push_token TEXT NOT NULL,
    pass_serial TEXT NOT NULL,
    pass_type_id TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT wallet_registrations_device_pass_uniq UNIQUE (device_library_id, pass_type_id, pass_serial)
);

CREATE INDEX IF NOT EXISTS idx_wallet_registrations_serial_type
    ON public.wallet_registrations (pass_serial, pass_type_id);

CREATE INDEX IF NOT EXISTS idx_wallet_registrations_device_type
    ON public.wallet_registrations (device_library_id, pass_type_id);

-- 3. تفعيل RLS بدون أي سياسات عامة (الوصول بخدمة الخادم service_role فقط)
ALTER TABLE public.wallet_passes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_passes FORCE ROW LEVEL SECURITY;

ALTER TABLE public.wallet_registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_registrations FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.wallet_passes FROM PUBLIC;
REVOKE ALL ON TABLE public.wallet_registrations FROM PUBLIC;

DO $wallet_rls_grants$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        EXECUTE 'REVOKE ALL ON TABLE public.wallet_passes FROM anon';
        EXECUTE 'REVOKE ALL ON TABLE public.wallet_registrations FROM anon';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        EXECUTE 'REVOKE ALL ON TABLE public.wallet_passes FROM authenticated';
        EXECUTE 'REVOKE ALL ON TABLE public.wallet_registrations FROM authenticated';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.wallet_passes TO service_role';
        EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.wallet_registrations TO service_role';
    END IF;
END
$wallet_rls_grants$;

-- 4. توسيع جدول صلاحيات المنشأة لدعم باقة بطاقات المحفظة المدفوعة (Add-on Entitlement)
DO $wallet_entitlements$
DECLARE
    v_constraint RECORD;
BEGIN
    IF to_regclass('public.tenant_entitlements') IS NOT NULL THEN
        EXECUTE 'ALTER TABLE public.tenant_entitlements ADD COLUMN IF NOT EXISTS wallet_passes_addon_enabled BOOLEAN NOT NULL DEFAULT false';
        EXECUTE 'ALTER TABLE public.tenant_entitlements ADD COLUMN IF NOT EXISTS wallet_passes_addon_expires_at TIMESTAMPTZ NULL';
    END IF;

    IF to_regclass('public.enterprise_addon_invoices') IS NOT NULL THEN
        FOR v_constraint IN
            SELECT conname
            FROM pg_constraint
            WHERE conrelid = 'public.enterprise_addon_invoices'::regclass
              AND contype = 'c'
              AND pg_get_constraintdef(oid) LIKE '%addon_type%'
        LOOP
            EXECUTE format('ALTER TABLE public.enterprise_addon_invoices DROP CONSTRAINT IF EXISTS %I', v_constraint.conname);
        END LOOP;

        EXECUTE $chk$
            ALTER TABLE public.enterprise_addon_invoices
            ADD CONSTRAINT enterprise_addon_invoices_addon_type_check
            CHECK (addon_type IN ('extra_zone', 'on_premise_package', 'license_renewal', 'wallet_passes_package'))
        $chk$;
    END IF;
END
$wallet_entitlements$;

-- 5. دالة الحذف التلقائي للتسجيلات والبيانات المرتبطة بعد انتهاء التذكرة بـ 7 أيام (PDPL)
CREATE OR REPLACE FUNCTION public.purge_expired_wallet_registrations(p_retention_days integer DEFAULT 7)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $wallet_purge$
DECLARE
    v_days integer := GREATEST(COALESCE(p_retention_days, 7), 1);
    v_cutoff timestamptz := NOW() - make_interval(days => v_days);
    v_deleted_regs integer := 0;
    v_deleted_passes integer := 0;
BEGIN
    WITH expired_serials AS (
        SELECT wp.serial, wp.pass_type_id
        FROM public.wallet_passes wp
        LEFT JOIN public.queue_runtime_records qrr
          ON qrr.id = wp.tenant_slug || ':ticket:' || wp.ticket_id
         AND qrr.tenant_slug = wp.tenant_slug
         AND qrr.kind = 'ticket'
        WHERE (
            wp.ticket_closed_at IS NOT NULL AND wp.ticket_closed_at < v_cutoff
        ) OR (
            qrr.id IS NOT NULL
            AND (qrr.payload->>'status') IN ('expired', 'completed', 'cancelled')
            AND COALESCE(
                NULLIF(qrr.payload->>'closed_at', '')::timestamptz,
                NULLIF(qrr.payload->>'service_completed_at', '')::timestamptz,
                qrr.updated_at
            ) < v_cutoff
        )
    ),
    del_regs AS (
        DELETE FROM public.wallet_registrations wr
        USING expired_serials es
        WHERE wr.pass_serial = es.serial
          AND (es.pass_type_id IS NULL OR wr.pass_type_id = es.pass_type_id)
        RETURNING wr.id
    )
    SELECT COUNT(*) INTO v_deleted_regs FROM del_regs;

    -- تنظيف التسجيلات اليتيمة أو القديمة جداً التي لم يعد لها بطاقة نشطة
    WITH orphan_regs AS (
        DELETE FROM public.wallet_registrations wr
        WHERE wr.updated_at < NOW() - INTERVAL '30 days'
          AND NOT EXISTS (
              SELECT 1 FROM public.wallet_passes wp
              WHERE wp.serial = wr.pass_serial
                AND (wp.pass_type_id IS NULL OR wp.pass_type_id = wr.pass_type_id)
          )
        RETURNING wr.id
    )
    SELECT v_deleted_regs + COUNT(*) INTO v_deleted_regs FROM orphan_regs;

    -- إزالة سجلات البطاقات المغلقة بعد انقضاء مهلة الـ 7 أيام لتقليل البيانات
    WITH del_passes AS (
        DELETE FROM public.wallet_passes wp
        WHERE wp.ticket_closed_at IS NOT NULL
          AND wp.ticket_closed_at < v_cutoff
        RETURNING wp.id
    )
    SELECT COUNT(*) INTO v_deleted_passes FROM del_passes;

    RETURN jsonb_build_object(
        'ok', true,
        'retention_days', v_days,
        'deleted_registrations', v_deleted_regs,
        'deleted_passes', v_deleted_passes,
        'executed_at', NOW()
    );
END;
$wallet_purge$;

REVOKE ALL ON FUNCTION public.purge_expired_wallet_registrations(integer) FROM PUBLIC;
DO $wallet_purge_grants$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        EXECUTE 'REVOKE ALL ON FUNCTION public.purge_expired_wallet_registrations(integer) FROM anon';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        EXECUTE 'REVOKE ALL ON FUNCTION public.purge_expired_wallet_registrations(integer) FROM authenticated';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        EXECUTE 'GRANT EXECUTE ON FUNCTION public.purge_expired_wallet_registrations(integer) TO service_role';
    END IF;
END
$wallet_purge_grants$;

-- جدولة اختيارية عبر pg_cron إن كان مفعّلاً في Supabase (يستدعى أيضاً من cron-queue-pdpl)
DO $wallet_pg_cron$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron')
       AND to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN
        PERFORM cron.unschedule('mken-wallet-registrations-pdpl-purge')
        WHERE EXISTS (
            SELECT 1 FROM cron.job WHERE jobname = 'mken-wallet-registrations-pdpl-purge'
        );
        PERFORM cron.schedule(
            'mken-wallet-registrations-pdpl-purge',
            '15 2 * * *',
            'SELECT public.purge_expired_wallet_registrations(7);'
        );
    END IF;
EXCEPTION WHEN others THEN
    NULL;
END
$wallet_pg_cron$;

COMMENT ON TABLE public.wallet_passes IS 'سجل بطاقات المحفظة الرقمية (Google/Apple Wallet) لتذاكر الطابور بدون PII';
COMMENT ON TABLE public.wallet_registrations IS 'تسجيلات أجهزة Apple Wallet لتحديث البطاقات عبر APNs مع حذف تلقائي بعد 7 أيام من انتهاء التذكرة';
