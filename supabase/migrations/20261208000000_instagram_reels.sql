-- Add Instagram Reels (video) publishing support to mken_instagram_scheduled_posts.
-- Backward-compatible with existing image and carousel posts.
-- Do not apply automatically; review and run in Supabase SQL Editor or via Supabase CLI.

ALTER TABLE public.mken_instagram_scheduled_posts
  ADD COLUMN IF NOT EXISTS media_type TEXT NOT NULL DEFAULT 'image',
  ADD COLUMN IF NOT EXISTS video_url TEXT,
  ADD COLUMN IF NOT EXISTS cover_url TEXT,
  ADD COLUMN IF NOT EXISTS share_to_feed BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS container_id TEXT;

-- Ensure media_type only allows image, carousel, or reel.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'mken_instagram_scheduled_posts'
      AND c.conname = 'mken_instagram_scheduled_posts_media_type_check'
  ) THEN
    ALTER TABLE public.mken_instagram_scheduled_posts
      ADD CONSTRAINT mken_instagram_scheduled_posts_media_type_check
      CHECK (media_type IN ('image', 'carousel', 'reel'));
  END IF;
END $$;

-- Backfill legacy multi-image posts as carousel while keeping single-image posts as image.
UPDATE public.mken_instagram_scheduled_posts
SET media_type = 'carousel'
WHERE media_type = 'image'
  AND jsonb_typeof(image_urls) = 'array'
  AND jsonb_array_length(image_urls) > 1;

-- Replace status CHECK constraint to include PROCESSING for long-running Reel containers.
DO $$
DECLARE
  con_name TEXT;
BEGIN
  SELECT c.conname INTO con_name
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = 'public'
    AND t.relname = 'mken_instagram_scheduled_posts'
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) ILIKE '%status%';

  IF con_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.mken_instagram_scheduled_posts DROP CONSTRAINT %I', con_name);
  END IF;
END $$;

ALTER TABLE public.mken_instagram_scheduled_posts
  ADD CONSTRAINT mken_instagram_scheduled_posts_status_check
  CHECK (status IN ('PENDING', 'PUBLISHING', 'PROCESSING', 'PUBLISHED', 'FAILED', 'CANCELLED'));

-- Include PROCESSING posts in the cron due-posts index.
DROP INDEX IF EXISTS public.idx_mken_ig_posts_due;
CREATE INDEX IF NOT EXISTS idx_mken_ig_posts_due
  ON public.mken_instagram_scheduled_posts (status, publish_at)
  WHERE status IN ('PENDING', 'PUBLISHING', 'PROCESSING');
