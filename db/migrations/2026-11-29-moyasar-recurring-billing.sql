-- =====================================================================
-- مكّن (Mken Platform) — البند #11: دعم الاشتراكات المتكررة وحفظ بطاقة ميسر (Moyasar)
-- إضافة آمنة (Add-only & Idempotent):
--   1. ضمان وجود mken_saas_invoices وفهرس عدم التكرار على payment_id
--   2. جدول mken_saas_payment_methods معزول بـ RLS + خدمة الخادم فقط (لا وصول لـ anon/authenticated)
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.mken_saas_invoices (
    id TEXT PRIMARY KEY,
    tenant_slug TEXT NOT NULL REFERENCES public.mken_saas_clients(tenant_slug) ON DELETE CASCADE,
    amount NUMERIC NOT NULL,
    months INTEGER NOT NULL,
    status TEXT DEFAULT 'unpaid',
    payment_id TEXT,
    payment_method TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.mken_saas_invoices
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

CREATE UNIQUE INDEX IF NOT EXISTS idx_mken_saas_invoices_payment_id_unique
    ON public.mken_saas_invoices (payment_id)
    WHERE payment_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_mken_saas_invoices_tenant_created
    ON public.mken_saas_invoices (tenant_slug, created_at DESC);

CREATE TABLE IF NOT EXISTS public.mken_saas_payment_methods (
    tenant_slug TEXT PRIMARY KEY REFERENCES public.mken_saas_clients(tenant_slug) ON DELETE CASCADE,
    card_token TEXT NOT NULL,
    card_brand TEXT,
    card_last4 TEXT,
    auto_renew BOOLEAN NOT NULL DEFAULT true,
    plan_months INTEGER NOT NULL DEFAULT 1,
    last_payment_id TEXT,
    last_renewal_at TIMESTAMPTZ,
    last_renewal_error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.mken_saas_payment_methods ENABLE ROW LEVEL SECURITY;

-- التوكن محفوظ للخادم فقط (Service Role) ويُحظر أي وصول مباشر من المتصفح أو anon/authenticated
REVOKE ALL ON TABLE public.mken_saas_payment_methods FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE public.mken_saas_payment_methods IS 'رموز بطاقات التجديد الآلي لـ Moyasar (وصول Service Role فقط دون كشف card_token للمتصفح)';
