-- =============================================================================
-- Verified Google Business data for tenants `rewa` and `saj` + RPC fix.
-- Idempotent migration — do NOT apply automatically from CI/PR.
--
-- Owner decisions applied:
-- - rewa WhatsApp: preserve existing whatsapp column, config_data.whatsapp,
--   and config_data.social.whatsapp untouched. Only displayed call phone = 0148462524.
-- - rewa services: keep ONLY licensed medical services (العلاج الطبيعي & التغذية)
--   enabled; disable/hide all other medical services without deleting rows.
-- - saj images: replace dead lh3.googleusercontent links with neutral hosted
--   restaurant stock images (no base64) and mark imagesArePlaceholders = true.
-- - mken_get_public_config: prefer config brand/name when business_name is
--   'المنصة الافتراضية' (preserving SECURITY DEFINER & existing grants).
-- =============================================================================

BEGIN;

-- 1. Update mken_get_public_config with identical security settings, preferring
--    configured tenant name over placeholder business_name 'المنصة الافتراضية'.
CREATE OR REPLACE FUNCTION public.mken_get_public_config(p_tenant_slug text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_config jsonb;
    v_business_name text;
    v_resolved_name text;
    v_brand jsonb;
    v_phone text;
    v_sub_status text;
    v_sub_end text;
    v_sub_tier text;
    v_email text;
    v_result jsonb;
BEGIN
    SELECT config_data, business_name, phone, subscription_status, subscription_end, subscription_tier, email
    INTO v_config, v_business_name, v_phone, v_sub_status, v_sub_end, v_sub_tier, v_email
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
        'phone', COALESCE(NULLIF(btrim(v_config->>'phone'), ''), v_phone),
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
        'hockeyCoaching', COALESCE(v_config->'hockeyCoaching', jsonb_build_object()) - 'coachPin',
        'footballCoaching', COALESCE(v_config->'footballCoaching', jsonb_build_object()) - 'coachPin',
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
--    Note: phone column is left untouched if it holds a mobile number;
--    whatsapp column / config_data.whatsapp / config_data.social.whatsapp are untouched.
UPDATE public.mken_saas_clients
SET
    business_name = 'منتجع رواء الاستشفائي الرقمي',
    phone = CASE
        WHEN phone IS NULL OR btrim(phone) = '' OR regexp_replace(phone, '\D', '', 'g') !~ '^(00966|966|0)?5[0-9]{8}$'
        THEN '0148462524'
        ELSE phone
    END,
    config_data = (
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
                                            'rating', '5.0',
                                            'reviewsCount', '12',
                                            'featured', 'rewa-physio',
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
                                            )
                                        ),
                                        '{brand}',
                                        COALESCE(config_data->'brand', '{}'::jsonb) || jsonb_build_object(
                                            'name', 'منتجع رواء الاستشفائي الرقمي'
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
                        COALESCE(config_data->'services', '{}'::jsonb) || jsonb_build_object(
                            'rewa-physio', COALESCE(config_data->'services'->'rewa-physio', '{}'::jsonb) || jsonb_build_object(
                                'enabled', true,
                                'available', true,
                                'hidden', false,
                                'title', 'العلاج الطبيعي',
                                'description', 'جلسات علاج طبيعي وتأهيل حركي مرخّصة بإشراف أخصائيين معتمدين لتقييم الحركة وبناء خطة تمارين علاجية مخصّصة.'
                            ),
                            'rewa-nutritionist', COALESCE(config_data->'services'->'rewa-nutritionist', '{}'::jsonb) || jsonb_build_object(
                                'enabled', true,
                                'available', true,
                                'hidden', false,
                                'title', 'التغذية العلاجية',
                                'description', 'استشارات تغذية علاجية وخطط غذائية مخصّصة بإشراف أخصائي تغذية مرخّص مع متابعة دورية.'
                            ),
                            'rewa-dental',            COALESCE(config_data->'services'->'rewa-dental', '{}'::jsonb)            || jsonb_build_object('enabled', false, 'available', false, 'hidden', true),
                            'rewa-pediatrics',        COALESCE(config_data->'services'->'rewa-pediatrics', '{}'::jsonb)        || jsonb_build_object('enabled', false, 'available', false, 'hidden', true),
                            'rewa-obgyn',             COALESCE(config_data->'services'->'rewa-obgyn', '{}'::jsonb)             || jsonb_build_object('enabled', false, 'available', false, 'hidden', true),
                            'rewa-emergency',         COALESCE(config_data->'services'->'rewa-emergency', '{}'::jsonb)         || jsonb_build_object('enabled', false, 'available', false, 'hidden', true),
                            'rewa-hijama',            COALESCE(config_data->'services'->'rewa-hijama', '{}'::jsonb)            || jsonb_build_object('enabled', false, 'available', false, 'hidden', true),
                            'rewa-healing-caves',     COALESCE(config_data->'services'->'rewa-healing-caves', '{}'::jsonb)     || jsonb_build_object('enabled', false, 'available', false, 'hidden', true),
                            'rewa-therapy-trips',     COALESCE(config_data->'services'->'rewa-therapy-trips', '{}'::jsonb)     || jsonb_build_object('enabled', false, 'available', false, 'hidden', true),
                            'rewa-cancer-rehab',      COALESCE(config_data->'services'->'rewa-cancer-rehab', '{}'::jsonb)      || jsonb_build_object('enabled', false, 'available', false, 'hidden', true),
                            'rewa-addiction-stroke',  COALESCE(config_data->'services'->'rewa-addiction-stroke', '{}'::jsonb)  || jsonb_build_object('enabled', false, 'available', false, 'hidden', true),
                            'rewa-psych-crisis',      COALESCE(config_data->'services'->'rewa-psych-crisis', '{}'::jsonb)      || jsonb_build_object('enabled', false, 'available', false, 'hidden', true),
                            'rewa-gaming-addiction',  COALESCE(config_data->'services'->'rewa-gaming-addiction', '{}'::jsonb)  || jsonb_build_object('enabled', false, 'available', false, 'hidden', true),
                            'dental-checkup',         COALESCE(config_data->'services'->'dental-checkup', '{}'::jsonb)         || jsonb_build_object('enabled', false, 'available', false, 'hidden', true),
                            'gp-consultation',        COALESCE(config_data->'services'->'gp-consultation', '{}'::jsonb)        || jsonb_build_object('enabled', false, 'available', false, 'hidden', true)
                        ),
                        true
                    ),
                    '{pages,home,stats}',
                    jsonb_build_array(
                        jsonb_build_object('value', '5.0', 'label', 'تقييم جوجل (12 تقييم)'),
                        jsonb_build_object('value', 'المدينة المنورة', 'label', 'موقع المنتجع')
                    ),
                    true
                ),
                '{pages,home,featuredServiceIds}',
                jsonb_build_array('rewa-physio', 'rewa-nutritionist', 'rewa-apartments', 'rewa-maha-cafe'),
                true
            ),
            '{pages,work,testimonials}',
            '[]'::jsonb,
            true
        )
    ),
    updated_at = now()
WHERE tenant_slug = 'rewa';

-- 3. Verified Google data & temporary neutral restaurant stock images for tenant `saj`.
UPDATE public.mken_saas_clients
SET
    business_name = 'مطعم صحن وصاج',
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
                                'rating', '4.2',
                                'heroImage', 'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&w=1200&q=80',
                                'ogImage', 'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&w=1200&q=80',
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
                '{pages,work,testimonials}',
                '[]'::jsonb,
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
                                'heroImage', 'https://images.unsplash.com/photo-1561651823-34feb02250e4?auto=format&fit=crop&w=600&q=80',
                                'image', 'https://images.unsplash.com/photo-1561651823-34feb02250e4?auto=format&fit=crop&w=600&q=80'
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

COMMIT;
