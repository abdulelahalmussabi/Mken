-- =============================================================================
-- Muse Onboarding Operator Workflow Migration
-- Prepared only. Do NOT run against production automatically without approval.
--
-- Includes:
--   1. public.platform_operators         (scoped onboarding-operator accounts)
--   2. public.mken_onboarding_requests   (unified inbox workflow & satisfaction)
--   3. storage.buckets / storage.objects (`mken-client-media` public media bucket)
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Scoped Platform Operators (role = 'operator' only; never super-admin)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.platform_operators (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'operator' CHECK (role = 'operator'),
  active BOOLEAN NOT NULL DEFAULT true,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT platform_operators_email_lower CHECK (email = lower(email))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_platform_operators_email
  ON public.platform_operators (lower(email));

ALTER TABLE public.platform_operators ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.platform_operators FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.platform_operators TO service_role;

DROP POLICY IF EXISTS "service_role_full_access_platform_operators" ON public.platform_operators;
CREATE POLICY "service_role_full_access_platform_operators"
  ON public.platform_operators
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- -----------------------------------------------------------------------------
-- 2. Unified Account Requests Onboarding Workflow
--    Tracks onboarding & satisfaction state for requests originating from:
--      - public.orders            (source_type = 'order')
--      - public.contact_messages  (source_type = 'contact_message')
--      - public.mken_saas_clients (source_type = 'preview' | 'trial')
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mken_onboarding_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_type TEXT NOT NULL CHECK (source_type IN ('order', 'contact_message', 'preview', 'trial')),
  source_id TEXT NOT NULL,
  onboarding_status TEXT NOT NULL DEFAULT 'new' CHECK (
    onboarding_status IN (
      'new',
      'in_progress',
      'awaiting_client_review',
      'approved',
      'needs_changes'
    )
  ),
  satisfaction_status TEXT NOT NULL DEFAULT 'pending' CHECK (
    satisfaction_status IN ('pending', 'satisfied', 'needs_followup')
  ),
  satisfaction_note TEXT NOT NULL DEFAULT '',
  assigned_to TEXT NOT NULL DEFAULT '',
  client_slug TEXT,
  updated_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT mken_onboarding_requests_source_unique UNIQUE (source_type, source_id)
);

CREATE INDEX IF NOT EXISTS idx_mken_onboarding_requests_status
  ON public.mken_onboarding_requests (onboarding_status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_mken_onboarding_requests_satisfaction
  ON public.mken_onboarding_requests (satisfaction_status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_mken_onboarding_requests_client_slug
  ON public.mken_onboarding_requests (client_slug)
  WHERE client_slug IS NOT NULL;

ALTER TABLE public.mken_onboarding_requests ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.mken_onboarding_requests FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.mken_onboarding_requests TO service_role;

DROP POLICY IF EXISTS "service_role_full_access_mken_onboarding_requests" ON public.mken_onboarding_requests;
CREATE POLICY "service_role_full_access_mken_onboarding_requests"
  ON public.mken_onboarding_requests
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- -----------------------------------------------------------------------------
-- 3. Dedicated Public Media Bucket: `mken-client-media`
--    - Public read for storefront images & videos
--    - Strict MIME allowlist: JPEG, PNG, WebP, MP4, WebM
--    - Bucket ceiling 50MB (API enforces 10MB for images, 50MB for videos)
--    - Writes (INSERT / UPDATE / DELETE) restricted strictly to service_role
-- -----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'mken-client-media',
  'mken-client-media',
  true,
  52428800,
  ARRAY[
    'image/jpeg',
    'image/png',
    'image/webp',
    'video/mp4',
    'video/webm'
  ]::text[]
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "mken_client_media_public_read" ON storage.objects;
CREATE POLICY "mken_client_media_public_read"
  ON storage.objects
  FOR SELECT
  TO public
  USING (bucket_id = 'mken-client-media');

DROP POLICY IF EXISTS "mken_client_media_service_role_insert" ON storage.objects;
CREATE POLICY "mken_client_media_service_role_insert"
  ON storage.objects
  FOR INSERT
  TO service_role
  WITH CHECK (bucket_id = 'mken-client-media');

DROP POLICY IF EXISTS "mken_client_media_service_role_update" ON storage.objects;
CREATE POLICY "mken_client_media_service_role_update"
  ON storage.objects
  FOR UPDATE
  TO service_role
  USING (bucket_id = 'mken-client-media')
  WITH CHECK (bucket_id = 'mken-client-media');

DROP POLICY IF EXISTS "mken_client_media_service_role_delete" ON storage.objects;
CREATE POLICY "mken_client_media_service_role_delete"
  ON storage.objects
  FOR DELETE
  TO service_role
  USING (bucket_id = 'mken-client-media');

COMMIT;
