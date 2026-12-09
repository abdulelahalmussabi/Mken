-- =============================================================================
-- Verified Google Business data for tenants `rewa`, `saj`, and `ronaq` + RPC fix.
-- Idempotent migration — do NOT apply automatically from CI/PR.
-- No BEGIN/COMMIT wrapper (Supabase migration runner manages transactions).
--
-- Owner decisions applied:
-- - rewa phone & WhatsApp: leave public.mken_saas_clients.phone (mobile) and all
--   WhatsApp fields completely untouched. Only config_data.phone = '0148462524'.
-- - rewa services & copy: keep ONLY licensed medical services (العلاج الطبيعي &
--   التغذية) enabled; clean disabled medical service payloads (including
--   rewa-healing-caves), pages.about (story, vision, mission, values, credentials),
--   pages.services.processSteps, and activities.healthcare.tagline so no hijama,
--   caves, alternative-medicine, cancer, addiction, psych, or clinic claims remain.
-- - saj images: replace dead lh3.googleusercontent links (hero, services, gallery)
--   with self-hosted /placeholders/* URLs (PNG for hero/ogImage, no base64) and
--   mark imagesArePlaceholders = true.
-- - ronaq: idempotent tenant row using real ronaq.store data (شركة رونق الخيال,
--   home maintenance, Jeddah, 9665056138908, normal 14-day trial, unclaimed, no
--   owner, no invented tagline) + pending_dns mken_tenant_domains entries with
--   both domain and hostname set.
-- - rewa domain: UPDATE existing row WHERE tenant_slug = 'rewa' AND
--   domain = 'rewa.care' SET hostname = 'www.rewa.care'.
-- - mken_get_public_config: minimal additive fix preferring configured name
--   when business_name is 'المنصة الافتراضية'; preserves live phone column
--   behaviour, SECURITY DEFINER, and grants; omits hockey/football keys.
-- =============================================================================

-- Ensure columns exist on mken_saas_clients idempotently.
ALTER TABLE public.mken_saas_clients
    ADD COLUMN IF NOT EXISTS slug text,
    ADD COLUMN IF NOT EXISTS name text,
    ADD COLUMN IF NOT EXISTS type text,
    ADD COLUMN IF NOT EXISTS google_place_id text,
    ADD COLUMN IF NOT EXISTS claim_status text,
    ADD COLUMN IF NOT EXISTS owner_id uuid;

-- 1. Minimal update to mken_get_public_config: keep live phone column behaviour,
--    prefer configured name when business_name = 'المنصة الافتراضية', no hockey/football keys.
CREATE OR REPLACE FUNCTION public.mken_get_public_config(p_tenant_slug text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_config jsonb;
    v_business_name text;
    v_name text;
    v_resolved_name text;
    v_brand jsonb;
    v_phone text;
    v_sub_status text;
    v_sub_end text;
    v_sub_tier text;
    v_email text;
    v_result jsonb;
BEGIN
    SELECT config_data, business_name, name, phone, subscription_status, subscription_end, subscription_tier, email
    INTO v_config, v_business_name, v_name, v_phone, v_sub_status, v_sub_end, v_sub_tier, v_email
    FROM public.mken_saas_clients
    WHERE tenant_slug = p_tenant_slug;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    v_config := COALESCE(v_config, '{}'::jsonb);

    v_resolved_name := CASE
        WHEN v_business_name IS NULL
          OR btrim(v_business_name) = ''
          OR btrim(v_business_name) = 'المنصة الافتراضية'
        THEN COALESCE(
            NULLIF(btrim(v_name), ''),
            NULLIF(btrim(v_config->'brand'->>'name'), ''),
            NULLIF(btrim(v_config->>'name'), ''),
            v_business_name
        )
        ELSE v_business_name
    END;

    v_brand := COALESCE(
        v_config->'brand',
        jsonb_build_object('name', v_resolved_name, 'tagline', 'مرحباً بك في موقعنا', 'logo', '')
    );
    IF NULLIF(btrim(v_brand->>'name'), '') IS NULL
       OR btrim(v_brand->>'name') = 'المنصة الافتراضية' THEN
        v_brand := jsonb_set(v_brand, '{name}', to_jsonb(COALESCE(v_resolved_name, '')), true);
    END IF;

    v_result := jsonb_build_object(
        'brand', v_brand,
        'theme', COALESCE(v_config->'theme', jsonb_build_object()),
        'phone', v_phone,
        'payment', jsonb_build_object(
            'enabled', COALESCE((v_config->'payment'->>'enabled')::boolean, false),
            'provider', COALESCE(v_config->'payment'->>'provider', 'moyasar'),
            'publishableKey', COALESCE(v_config->'payment'->>'publishableKey', ''),
            'requirePayment', COALESCE((v_config->'payment'->>'requirePayment')::boolean, false),
            'sandbox', COALESCE((v_config->'payment'->>'sandbox')::boolean, true),
            'currency', COALESCE(v_config->'payment'->>'currency', 'SAR')
        ),
        'whatsappApi', jsonb_build_object(
            'enabled', COALESCE((v_config->'whatsappApi'->>'enabled')::boolean, false),
            'provider', COALESCE(v_config->'whatsappApi'->>'provider', 'none'),
            'sendConfirmation', COALESCE((v_config->'whatsappApi'->>'sendConfirmation')::boolean, true),
            'sendReminder', COALESCE((v_config->'whatsappApi'->>'sendReminder')::boolean, true)
        ),
        'enabledActivities', COALESCE(v_config->'enabledActivities', '[]'::jsonb),
        'booking', COALESCE(v_config->'booking', jsonb_build_object()),
        'business_name', v_resolved_name,
        'email', v_email,
        'subscription_status', v_sub_status,
        'subscription_end', v_sub_end,
        'subscription_tier', v_sub_tier
    );

    RETURN v_result;
END;
$$;

GRANT EXECUTE ON FUNCTION public.mken_get_public_config(text) TO anon;
GRANT EXECUTE ON FUNCTION public.mken_get_public_config(text) TO authenticated;

-- 2. Verified Google data & licensed services for tenant `rewa`.
--    - Leaves the `phone` column (mobile) and all WhatsApp fields completely untouched;
--      only sets config_data.phone = '0148462524'.
--    - Keeps ONLY licensed medical services (rewa-physio & rewa-nutritionist) enabled.
--    - Deletes legacy junk keys (dental-checkup, gp-consultation) from services.
--    - Strips unlicensed medical copy from disabled services (including rewa-healing-caves),
--      activities.healthcare, pages.about (story, vision, mission, values, credentials),
--      pages.services.processSteps, pages.contact.hoursNote, ads.secondary, and subtitle.
UPDATE public.mken_saas_clients
SET
    slug = 'rewa',
    name = 'منتجع رواء الاستشفائي الرقمي',
    business_name = 'منتجع رواء الاستشفائي الرقمي',
    google_place_id = '0x15bdb9f8144e6c89:0x5cc4a7c24c3bf9a2',
    config_data = (
        jsonb_set(
            jsonb_set(
                jsonb_set(
                    jsonb_set(
                        jsonb_set(
                            jsonb_set(
                                jsonb_set(
                                    jsonb_set(
                                        jsonb_set(
                                            COALESCE(config_data, '{}'::jsonb) || jsonb_build_object(
                                                'name', 'منتجع رواء الاستشفائي الرقمي',
                                                'phone', '0148462524',
                                                'mapsUrl', 'https://maps.app.goo.gl/bD3yL3rP5GyqRgH1A',
                                                'google_place_id', '0x15bdb9f8144e6c89:0x5cc4a7c24c3bf9a2',
                                                'location', 'زيد الخيل بن مهلهل، الجماوات، المدينة المنورة 42372',
                                                'subtitle', 'منتجع رواء الاستشفائي الرقمي في المدينة المنورة: العلاج الطبيعي والتغذية العلاجية المرخّصة، إلى جانب النادي الرياضي والوجبات الصحية والشقق الخدمية وكوفي مهى المدينة.',
                                                'rating', '5.0',
                                                'reviewsCount', '12',
                                                'featured', 'rewa-physio',
                                                'demoNotice', 'منتجع رواء الاستشفائي الرقمي — المدينة المنورة على منصة مكّن',
                                                'enabled', jsonb_build_array(
                                                    'rewa-physio',
                                                    'rewa-nutritionist',
                                                    'rewa-seniors-club',
                                                    'rewa-kids-martial-arts',
                                                    'rewa-healthy-meals',
                                                    'rewa-gym-membership',
                                                    'rewa-certified-courses',
                                                    'rewa-events',
                                                    'rewa-shop-library',
                                                    'rewa-apartments',
                                                    'rewa-maha-cafe'
                                                ),
                                                'customServices', jsonb_build_array(
                                                    jsonb_build_object(
                                                        'id', 'rewa-physio',
                                                        'activityId', 'healthcare',
                                                        'title', 'العلاج الطبيعي',
                                                        'shortTitle', 'علاج طبيعي',
                                                        'category', 'الخدمات المرخّصة',
                                                        'description', 'جلسات علاج طبيعي وتأهيل حركي مرخّصة بإشراف أخصائيين معتمدين لتقييم الحركة وبناء خطة تمارين علاجية مخصّصة.',
                                                        'price', 'السعر عند الطلب'
                                                    ),
                                                    jsonb_build_object(
                                                        'id', 'rewa-nutritionist',
                                                        'activityId', 'fitness',
                                                        'title', 'التغذية العلاجية',
                                                        'shortTitle', 'تغذية',
                                                        'category', 'الخدمات المرخّصة',
                                                        'description', 'استشارات تغذية علاجية وخطط غذائية مخصّصة بإشراف أخصائي تغذية مرخّص مع متابعة دورية.',
                                                        'price', 'السعر عند الطلب'
                                                    )
                                                )
                                            ),
                                            '{brand}',
                                            COALESCE(config_data->'brand', '{}'::jsonb) || jsonb_build_object(
                                                'name', 'منتجع رواء الاستشفائي الرقمي'
                                            ),
                                            true
                                        ),
                                        '{activities}',
                                        COALESCE(config_data->'activities', '{}'::jsonb) || jsonb_build_object(
                                            'healthcare',
                                            COALESCE(config_data->'activities'->'healthcare', '{}'::jsonb) || jsonb_build_object(
                                                'title', 'العلاج الطبيعي والتغذية العلاجية',
                                                'shortTitle', 'العلاج الطبيعي',
                                                'tagline', 'جلسات العلاج الطبيعي والتأهيل الحركي والتغذية العلاجية المرخّصة'
                                            )
                                        ),
                                        true
                                    ),
                                    '{serviceArea}',
                                    COALESCE(config_data->'serviceArea', '{}'::jsonb) || jsonb_build_object(
                                        'enabled', true,
                                        'displayOnHomepage', true,
                                        'city', 'المدينة المنورة',
                                        'center', jsonb_build_object('lat', 24.466196, 'lng', 39.549985)
                                    ),
                                    true
                                ),
                                '{locationConfig}',
                                COALESCE(config_data->'locationConfig', '{}'::jsonb) || jsonb_build_object(
                                    'mode', 'single',
                                    'primaryLocation', jsonb_build_object(
                                        'name', 'منتجع رواء الاستشفائي الرقمي',
                                        'address', 'زيد الخيل بن مهلهل',
                                        'district', 'الجماوات',
                                        'city', 'المدينة المنورة',
                                        'postcode', '42372',
                                        'googleMapsUrl', 'https://maps.app.goo.gl/bD3yL3rP5GyqRgH1A',
                                        'latitude', 24.466196,
                                        'longitude', 39.549985,
                                        'workingHours', 'السبت - الأربعاء: 08:00 - 14:00 و 16:00 - 22:00 | الخميس: 08:00 - 14:00 و 16:00 - 20:00 | الجمعة: مغلق',
                                        'isOpen', true
                                    ),
                                    'coverageRegions', jsonb_build_array('المدينة المنورة')
                                ),
                                true
                            ),
                            '{booking}',
                            COALESCE(config_data->'booking', '{}'::jsonb) || jsonb_build_object(
                                'workingHours', jsonb_build_object(
                                    'start', '08:00',
                                    'end', '22:00',
                                    'friday', jsonb_build_object('closed', true),
                                    'days', jsonb_build_object(
                                        'saturday',  jsonb_build_array(jsonb_build_object('start', '08:00', 'end', '14:00'), jsonb_build_object('start', '16:00', 'end', '22:00')),
                                        'sunday',    jsonb_build_array(jsonb_build_object('start', '08:00', 'end', '14:00'), jsonb_build_object('start', '16:00', 'end', '22:00')),
                                        'monday',    jsonb_build_array(jsonb_build_object('start', '08:00', 'end', '14:00'), jsonb_build_object('start', '16:00', 'end', '22:00')),
                                        'tuesday',   jsonb_build_array(jsonb_build_object('start', '08:00', 'end', '14:00'), jsonb_build_object('start', '16:00', 'end', '22:00')),
                                        'wednesday', jsonb_build_array(jsonb_build_object('start', '08:00', 'end', '14:00'), jsonb_build_object('start', '16:00', 'end', '22:00')),
                                        'thursday',  jsonb_build_array(jsonb_build_object('start', '08:00', 'end', '14:00'), jsonb_build_object('start', '16:00', 'end', '20:00')),
                                        'friday',    jsonb_build_array()
                                    )
                                )
                            ),
                            true
                        ),
                        '{services}',
                        ((COALESCE(config_data->'services', '{}'::jsonb) - 'dental-checkup' - 'gp-consultation') || jsonb_build_object(
                            'rewa-physio', COALESCE(config_data->'services'->'rewa-physio', '{}'::jsonb) || jsonb_build_object(
                                'enabled', true,
                                'available', true,
                                'hidden', false,
                                'title', 'العلاج الطبيعي',
                                'category', 'الخدمات المرخّصة',
                                'description', 'جلسات علاج طبيعي وتأهيل حركي مرخّصة بإشراف أخصائيين معتمدين لتقييم الحركة وبناء خطة تمارين علاجية مخصّصة.'
                            ),
                            'rewa-nutritionist', COALESCE(config_data->'services'->'rewa-nutritionist', '{}'::jsonb) || jsonb_build_object(
                                'enabled', true,
                                'available', true,
                                'hidden', false,
                                'title', 'التغذية العلاجية',
                                'category', 'الخدمات المرخّصة',
                                'description', 'استشارات تغذية علاجية وخطط غذائية مخصّصة بإشراف أخصائي تغذية مرخّص مع متابعة دورية.'
                            ),
                            'rewa-dental',            jsonb_build_object('enabled', false, 'available', false, 'hidden', true),
                            'rewa-pediatrics',        jsonb_build_object('enabled', false, 'available', false, 'hidden', true),
                            'rewa-obgyn',             jsonb_build_object('enabled', false, 'available', false, 'hidden', true),
                            'rewa-emergency',         jsonb_build_object('enabled', false, 'available', false, 'hidden', true),
                            'rewa-hijama',            jsonb_build_object('enabled', false, 'available', false, 'hidden', true),
                            'rewa-healing-caves',     jsonb_build_object('enabled', false, 'available', false, 'hidden', true),
                            'rewa-therapy-trips',     jsonb_build_object('enabled', false, 'available', false, 'hidden', true),
                            'rewa-cancer-rehab',      jsonb_build_object('enabled', false, 'available', false, 'hidden', true),
                            'rewa-addiction-stroke',  jsonb_build_object('enabled', false, 'available', false, 'hidden', true),
                            'rewa-psych-crisis',      jsonb_build_object('enabled', false, 'available', false, 'hidden', true),
                            'rewa-gaming-addiction',  jsonb_build_object('enabled', false, 'available', false, 'hidden', true)
                        )),
                        true
                    ),
                    '{ads}',
                    COALESCE(config_data->'ads', '{}'::jsonb) || jsonb_build_object(
                        'secondary',
                        COALESCE(
                            (
                                SELECT jsonb_agg(
                                    CASE
                                        WHEN COALESCE(ad_item->>'text', '') LIKE '%عيادة السمنة والتغذية العلاجية%'
                                        THEN jsonb_set(
                                            ad_item,
                                            '{text}',
                                            to_jsonb(replace(ad_item->>'text', 'عيادة السمنة والتغذية العلاجية', 'التغذية العلاجية والوجبات الصحية')),
                                            true
                                        )
                                        ELSE ad_item
                                    END
                                )
                                FROM jsonb_array_elements(COALESCE(config_data->'ads'->'secondary', '[]'::jsonb)) AS ad_item
                                WHERE COALESCE(ad_item->>'id', '') NOT IN ('rewa-ad-general-medicine', 'rewa-ad-complementary')
                            ),
                            '[]'::jsonb
                        )
                    ),
                    true
                ),
                '{pages}',
                COALESCE(config_data->'pages', '{}'::jsonb) || jsonb_build_object(
                    'home',
                    COALESCE(config_data->'pages'->'home', '{}'::jsonb) || jsonb_build_object(
                        'stats', jsonb_build_array(
                            jsonb_build_object('value', '5.0', 'label', 'تقييم جوجل (12 تقييم)'),
                            jsonb_build_object('value', 'المدينة المنورة', 'label', 'موقع المنتجع')
                        ),
                        'featuredServiceIds', jsonb_build_array('rewa-physio', 'rewa-nutritionist', 'rewa-apartments', 'rewa-maha-cafe')
                    ),
                    'about',
                    COALESCE(config_data->'pages'->'about', '{}'::jsonb) || jsonb_build_object(
                        'story', 'منتجع رواء الاستشفائي الرقمي في المدينة المنورة يقدّم خدمات العلاج الطبيعي والتغذية العلاجية المرخّصة، إلى جانب النادي الرياضي والوجبات الصحية والدورات التدريبية المعتمدة والفعاليات وركن المبيعات والمكتبة والشقق الخدمية وكوفي مهى المدينة.',
                        'vision', 'أن نكون وجهة متكاملة في المدينة المنورة تجمع بين العلاج الطبيعي والتغذية العلاجية المرخّصة واللياقة والإقامة والضيافة في مكان واحد.',
                        'mission', 'نسهّل على الضيف اختيار مساره — من حجز جلسات العلاج الطبيعي والتغذية العلاجية المرخّصة إلى النادي الرياضي والوجبات الصحية — مع مسارات واضحة للدورات المعتمدة والفعاليات والشقق الخدمية وكوفي مهى المدينة.',
                        'values', jsonb_build_array(
                            jsonb_build_object('title', 'العلاج الطبيعي', 'text', 'جلسات علاج طبيعي وتأهيل حركي مرخّصة بإشراف أخصائيين معتمدين.'),
                            jsonb_build_object('title', 'التغذية العلاجية', 'text', 'استشارات تغذية علاجية وخطط غذائية مخصّصة بإشراف أخصائي تغذية مرخّص.'),
                            jsonb_build_object('title', 'الرياضة واللياقة', 'text', 'نادي كبار السن، ونادي الأطفال لتعلم الفنون القتالية، واشتراكات النادي الرياضي.'),
                            jsonb_build_object('title', 'الوجبات الصحية', 'text', 'اشتراك وجبات صحية متوازنة بالتنسيق مع أخصائي التغذية.'),
                            jsonb_build_object('title', 'الجمعية', 'text', 'إعلان عن الدورات التدريبية المعتمدة — سجّل اهتمامك للاطلاع على الجدول.'),
                            jsonb_build_object('title', 'الفعاليات', 'text', 'فعاليات المنتجع تُعلن من هنا؛ استفسر عن البرامج القادمة.'),
                            jsonb_build_object('title', 'ركن المبيعات والمكتبة', 'text', 'ركن للمنتجات والقراءات داخل المنتجع — اطّلع أثناء الزيارة.'),
                            jsonb_build_object('title', 'الشقق الخدمية', 'text', 'سكن تابع للمنتجع مهيأ للإقامة والراحة خلال زيارتك للمنتجع.'),
                            jsonb_build_object('title', 'كوفي مهى المدينة', 'text', 'ضيافة يومية في قلب المنتجع بين الجلسات والزيارات.')
                        ),
                        'credentials', jsonb_build_array(
                            jsonb_build_object('title', 'المدينة المنورة', 'text', 'منتجع رواء الاستشفائي الرقمي — حضور محلي وخدمة متكاملة للضيف المقيم والزائر.'),
                            jsonb_build_object('title', 'مسار حجز واضح', 'text', 'احجز جلسات العلاج الطبيعي والتغذية العلاجية المرخّصة مباشرة، واستفسر عن الأندية والوجبات الصحية والشقق الخدمية وكوفي مهى المدينة.')
                        )
                    ),
                    'services',
                    COALESCE(config_data->'pages'->'services', '{}'::jsonb) || jsonb_build_object(
                        'processSteps', jsonb_build_array(
                            jsonb_build_object('title', 'اختر الخدمة', 'text', 'العلاج الطبيعي والتغذية العلاجية المرخّصة، أو النادي الرياضي والوجبات الصحية والإقامة والضيافة.'),
                            jsonb_build_object('title', 'احجز موعدك', 'text', 'احجز جلسات العلاج الطبيعي والتغذية مباشرة من الموقع، أو استفسر عن بقية الأقسام عبر النموذج أو واتساب.'),
                            jsonb_build_object('title', 'نرحب بك في رواء', 'text', 'في المدينة المنورة: علاج طبيعي وتغذية علاجية مرخّصة، أندية، شقق خدمية، وكوفي مهى المدينة.')
                        )
                    ),
                    'work',
                    COALESCE(config_data->'pages'->'work', '{}'::jsonb) || jsonb_build_object(
                        'testimonials', '[]'::jsonb,
                        'cases', COALESCE(
                            (
                                SELECT jsonb_agg(
                                    case_item || jsonb_build_object(
                                        'challenge', replace(replace(replace(replace(COALESCE(case_item->>'challenge', ''), 'الجمعية ليست عيادة؛ ', ''), 'العيادات', 'العلاج الطبيعي والتغذية'), 'العيادة', 'العلاج الطبيعي والتغذية'), 'عيادة', 'قسم'),
                                        'solution',  replace(replace(replace(COALESCE(case_item->>'solution', ''), 'العيادات', 'العلاج الطبيعي والتغذية'), 'العيادة', 'العلاج الطبيعي والتغذية'), 'عيادة', 'قسم'),
                                        'result',    replace(replace(replace(COALESCE(case_item->>'result', ''), 'العيادات', 'العلاج الطبيعي والتغذية'), 'العيادة', 'العلاج الطبيعي والتغذية'), 'عيادة', 'قسم')
                                    )
                                )
                                FROM jsonb_array_elements(COALESCE(config_data->'pages'->'work'->'cases', '[]'::jsonb)) AS case_item
                            ),
                            '[]'::jsonb
                        )
                    ),
                    'contact',
                    COALESCE(config_data->'pages'->'contact', '{}'::jsonb) || jsonb_build_object(
                        'hoursNote', 'ساعات العمل: السبت - الأربعاء 08:00–14:00 و 16:00–22:00 | الخميس 08:00–14:00 و 16:00–20:00 | الجمعة مغلق. الموقع: زيد الخيل بن مهلهل، الجماوات، المدينة المنورة 42372.'
                    )
                ),
                true
            ),
            '{demoNotice}',
            to_jsonb('منتجع رواء الاستشفائي الرقمي — المدينة المنورة على منصة مكّن'::text),
            true
        )
    ),
    updated_at = now()
WHERE tenant_slug = 'rewa';

-- Set rewa active custom domain hostname to www.rewa.care (live schema: unique NOT NULL domain, no unique on hostname).
UPDATE public.mken_tenant_domains
SET hostname = 'www.rewa.care',
    status = 'active',
    updated_at = now()
WHERE tenant_slug = 'rewa'
  AND domain = 'rewa.care';

-- 3. Verified Google data & self-hosted placeholder images for tenant `saj`.
UPDATE public.mken_saas_clients
SET
    slug = 'saj',
    name = 'مطعم صحن وصاج',
    business_name = 'مطعم صحن وصاج',
    type = 'restaurant',
    google_place_id = '0x15bdc162e0b43c5b:0x65e61b92dc6b7894',
    config_data = (
        jsonb_set(
            jsonb_set(
                jsonb_set(
                    jsonb_set(
                        jsonb_set(
                            (COALESCE(config_data, '{}'::jsonb) - 'reviewsCount') || jsonb_build_object(
                                'name', 'مطعم صحن وصاج',
                                'type', 'restaurant',
                                'featuredActivity', 'restaurant',
                                'enabledActivities', jsonb_build_array('restaurant'),
                                'location', 'بسبس بن عمرو، الرانوناء، المدينة المنورة 42394',
                                'mapsUrl', 'https://maps.app.goo.gl/if6JhF5fGtiVoqpK7',
                                'google_place_id', '0x15bdc162e0b43c5b:0x65e61b92dc6b7894',
                                'demoNotice', 'مطعم صحن وصاج — المدينة المنورة على منصة مكّن',
                                'rating', '4.2',
                                'heroImage', '/placeholders/restaurant-hero.png',
                                'ogImage', '/placeholders/restaurant-hero.png',
                                'imagesArePlaceholders', true
                            ),
                            '{brand}',
                            COALESCE(config_data->'brand', '{}'::jsonb) || jsonb_build_object(
                                'name', 'مطعم صحن وصاج'
                            ),
                            true
                        ),
                        '{serviceArea}',
                        COALESCE(config_data->'serviceArea', '{}'::jsonb) || jsonb_build_object(
                            'enabled', true,
                            'displayOnHomepage', true,
                            'city', 'المدينة المنورة',
                            'center', jsonb_build_object('lat', 24.3836615, 'lng', 39.6145025)
                        ),
                        true
                    ),
                    '{locationConfig}',
                    COALESCE(config_data->'locationConfig', '{}'::jsonb) || jsonb_build_object(
                        'mode', 'single',
                        'primaryLocation', jsonb_build_object(
                            'name', 'مطعم صحن وصاج',
                            'address', 'بسبس بن عمرو، الرانوناء، المدينة المنورة 42394',
                            'district', 'الرانوناء',
                            'city', 'المدينة المنورة',
                            'postcode', '42394',
                            'googleMapsUrl', 'https://maps.app.goo.gl/if6JhF5fGtiVoqpK7',
                            'latitude', 24.3836615,
                            'longitude', 39.6145025,
                            'isOpen', true
                        ),
                        'coverageRegions', jsonb_build_array('المدينة المنورة')
                    ),
                    true
                ),
                '{pages}',
                COALESCE(config_data->'pages', '{}'::jsonb) || jsonb_build_object(
                    'work',
                    COALESCE(config_data->'pages'->'work', '{}'::jsonb) || jsonb_build_object(
                        'testimonials', '[]'::jsonb,
                        'gallery', COALESCE(
                            (
                                SELECT jsonb_agg(item)
                                FROM jsonb_array_elements(COALESCE(config_data->'pages'->'work'->'gallery', '[]'::jsonb)) AS item
                                WHERE COALESCE(item->>'image', '') NOT ILIKE '%googleusercontent.com%'
                            ),
                            '[]'::jsonb
                        )
                    )
                ),
                true
            ),
            '{services}',
            COALESCE(
                (
                    SELECT jsonb_object_agg(
                        svc.key,
                        CASE
                            WHEN (svc.value->>'heroImage') ILIKE '%googleusercontent.com%'
                              OR (svc.value->>'image') ILIKE '%googleusercontent.com%'
                            THEN svc.value || jsonb_build_object(
                                'heroImage', '/placeholders/restaurant-service.svg',
                                'image', '/placeholders/restaurant-service.svg'
                            )
                            ELSE svc.value
                        END
                    )
                    FROM jsonb_each(COALESCE(config_data->'services', '{}'::jsonb)) AS svc(key, value)
                ),
                '{}'::jsonb
            ),
            true
        )
    ),
    updated_at = now()
WHERE tenant_slug = 'saj';

-- 4. Tenant `ronaq` row (idempotent) using real data from ronaq.store + pending_dns domain rows.
INSERT INTO public.mken_saas_clients (
    tenant_slug,
    slug,
    name,
    business_name,
    type,
    email,
    phone,
    subscription_status,
    subscription_tier,
    subscription_end,
    claim_status,
    owner_id,
    config_data
)
VALUES (
    'ronaq',
    'ronaq',
    'شركة رونق الخيال',
    'شركة رونق الخيال',
    'maintenance',
    'info@ronaq.store',
    '9665056138908',
    'trial',
    'growth',
    now() + interval '14 days',
    'unclaimed',
    NULL,
    jsonb_build_object(
        'name', 'شركة رونق الخيال',
        'type', 'maintenance',
        'featuredActivity', 'maintenance',
        'enabledActivities', jsonb_build_array('maintenance'),
        'phone', '9665056138908',
        'whatsapp', '9665056138908',
        'location', 'جدة',
        'brand', jsonb_build_object('name', 'شركة رونق الخيال', 'tagline', '', 'logo', ''),
        'serviceArea', jsonb_build_object(
            'enabled', true,
            'displayOnHomepage', true,
            'city', 'جدة',
            'center', jsonb_build_object('lat', 21.485811, 'lng', 39.192505)
        ),
        'locationConfig', jsonb_build_object(
            'mode', 'single',
            'primaryLocation', jsonb_build_object(
                'name', 'شركة رونق الخيال',
                'city', 'جدة',
                'latitude', 21.485811,
                'longitude', 39.192505,
                'isOpen', true
            ),
            'coverageRegions', jsonb_build_array('جدة')
        ),
        'social', jsonb_build_object(
            'whatsapp', jsonb_build_object('enabled', true, 'value', '9665056138908')
        )
    )
)
ON CONFLICT (tenant_slug) DO UPDATE
SET slug = COALESCE(NULLIF(btrim(public.mken_saas_clients.slug), ''), 'ronaq'),
    name = COALESCE(NULLIF(btrim(public.mken_saas_clients.name), ''), 'شركة رونق الخيال'),
    updated_at = now();

INSERT INTO public.mken_tenant_domains (tenant_slug, domain, hostname, status, vercel_verified, ssl_ready)
VALUES
    ('ronaq', 'ronaq.store', 'ronaq.store', 'pending_dns', false, false),
    ('ronaq', 'www.ronaq.store', 'www.ronaq.store', 'pending_dns', false, false)
ON CONFLICT (domain) DO NOTHING;
