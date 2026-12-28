-- ============================================================
-- 057_video_studio_buffer.sql — Video Studio (Buffer API)
--
-- Extends MboWazap CRM's Buffer integration with full video
-- publishing, scheduling, asset management, and time-series
-- video performance tracking:
--   1. Adds video metadata & performance metric columns to
--      `buffer_posts` (views, watch time, completion rate, saves,
--      media_type, asset ID, thumbnail offset, post format).
--   2. Creates `buffer_video_assets` to track uploaded / URL-
--      imported Buffer video assets per account.
--   3. Creates `buffer_video_metric_snapshots` for daily
--      time-series video performance history & trend charts.
--
-- Idempotent — safe to re-run.
-- ============================================================

-- 1. Extend buffer_posts with video media & performance fields
ALTER TABLE public.buffer_posts
  ADD COLUMN IF NOT EXISTS media_type TEXT NOT NULL DEFAULT 'text',
  ADD COLUMN IF NOT EXISTS video_asset_id TEXT,
  ADD COLUMN IF NOT EXISTS video_url TEXT,
  ADD COLUMN IF NOT EXISTS thumbnail_url TEXT,
  ADD COLUMN IF NOT EXISTS thumbnail_offset_ms INTEGER,
  ADD COLUMN IF NOT EXISTS video_title TEXT,
  ADD COLUMN IF NOT EXISTS post_format TEXT,
  ADD COLUMN IF NOT EXISTS video_views BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS watch_time_seconds BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS completion_rate NUMERIC(6, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS saves BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS metrics_updated_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'buffer_posts_media_type_check'
      AND conrelid = 'public.buffer_posts'::regclass
  ) THEN
    ALTER TABLE public.buffer_posts
      ADD CONSTRAINT buffer_posts_media_type_check
      CHECK (media_type IN ('text', 'image', 'video', 'carousel', 'document'));
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_buffer_posts_account_video
  ON public.buffer_posts (account_id, media_type, sent_at DESC NULLS LAST);

CREATE INDEX IF NOT EXISTS idx_buffer_posts_scheduled_videos
  ON public.buffer_posts (account_id, due_at ASC NULLS LAST)
  WHERE media_type = 'video' AND status IN ('scheduled', 'buffer');

-- 2. Account-scoped library of Buffer-uploaded video assets
CREATE TABLE IF NOT EXISTS public.buffer_video_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL DEFAULT 'video/mp4',
  file_size_bytes BIGINT NOT NULL DEFAULT 0,
  duration_seconds INTEGER,
  source_url TEXT,
  thumbnail_url TEXT,
  thumbnail_offset_ms INTEGER NOT NULL DEFAULT 0,
  buffer_asset_id TEXT,
  buffer_status TEXT NOT NULL DEFAULT 'ready'
    CHECK (buffer_status IN ('uploading', 'processing', 'ready', 'failed')),
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_buffer_video_assets_account_created
  ON public.buffer_video_assets (account_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_buffer_video_assets_user_id
  ON public.buffer_video_assets (user_id);

ALTER TABLE public.buffer_video_assets ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON public.buffer_video_assets;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.buffer_video_assets
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP POLICY IF EXISTS "buffer_video_assets_select" ON public.buffer_video_assets;
CREATE POLICY "buffer_video_assets_select" ON public.buffer_video_assets
  FOR SELECT TO authenticated
  USING (public.is_account_member(account_id, 'viewer'));

DROP POLICY IF EXISTS "buffer_video_assets_write" ON public.buffer_video_assets;
DROP POLICY IF EXISTS "buffer_video_assets_insert" ON public.buffer_video_assets;
CREATE POLICY "buffer_video_assets_insert" ON public.buffer_video_assets
  FOR INSERT TO authenticated
  WITH CHECK (public.is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS "buffer_video_assets_update" ON public.buffer_video_assets;
CREATE POLICY "buffer_video_assets_update" ON public.buffer_video_assets
  FOR UPDATE TO authenticated
  USING (public.is_account_member(account_id, 'agent'))
  WITH CHECK (public.is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS "buffer_video_assets_delete" ON public.buffer_video_assets;
CREATE POLICY "buffer_video_assets_delete" ON public.buffer_video_assets
  FOR DELETE TO authenticated
  USING (public.is_account_member(account_id, 'agent'));

-- 3. Daily time-series video performance snapshots (for growth charts)
CREATE TABLE IF NOT EXISTS public.buffer_video_metric_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  buffer_post_id TEXT NOT NULL,
  buffer_channel_id TEXT NOT NULL,
  service TEXT NOT NULL,
  video_views BIGINT NOT NULL DEFAULT 0,
  impressions BIGINT NOT NULL DEFAULT 0,
  reach BIGINT NOT NULL DEFAULT 0,
  reactions BIGINT NOT NULL DEFAULT 0,
  comments BIGINT NOT NULL DEFAULT 0,
  shares BIGINT NOT NULL DEFAULT 0,
  saves BIGINT NOT NULL DEFAULT 0,
  clicks BIGINT NOT NULL DEFAULT 0,
  total_engagements BIGINT NOT NULL DEFAULT 0,
  completion_rate NUMERIC(6, 2) NOT NULL DEFAULT 0,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  captured_day DATE NOT NULL DEFAULT ((NOW() AT TIME ZONE 'UTC')::date),
  UNIQUE (account_id, buffer_post_id, captured_day)
);

CREATE INDEX IF NOT EXISTS idx_video_snapshots_account_day
  ON public.buffer_video_metric_snapshots (account_id, captured_day DESC);

CREATE INDEX IF NOT EXISTS idx_video_snapshots_account_post
  ON public.buffer_video_metric_snapshots (account_id, buffer_post_id, captured_day DESC);

ALTER TABLE public.buffer_video_metric_snapshots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "buffer_video_metric_snapshots_select" ON public.buffer_video_metric_snapshots;
CREATE POLICY "buffer_video_metric_snapshots_select" ON public.buffer_video_metric_snapshots
  FOR SELECT TO authenticated
  USING (public.is_account_member(account_id, 'viewer'));

DROP POLICY IF EXISTS "buffer_video_metric_snapshots_write" ON public.buffer_video_metric_snapshots;
DROP POLICY IF EXISTS "buffer_video_metric_snapshots_insert" ON public.buffer_video_metric_snapshots;
CREATE POLICY "buffer_video_metric_snapshots_insert" ON public.buffer_video_metric_snapshots
  FOR INSERT TO authenticated
  WITH CHECK (public.is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS "buffer_video_metric_snapshots_update" ON public.buffer_video_metric_snapshots;
CREATE POLICY "buffer_video_metric_snapshots_update" ON public.buffer_video_metric_snapshots
  FOR UPDATE TO authenticated
  USING (public.is_account_member(account_id, 'agent'))
  WITH CHECK (public.is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS "buffer_video_metric_snapshots_delete" ON public.buffer_video_metric_snapshots;
CREATE POLICY "buffer_video_metric_snapshots_delete" ON public.buffer_video_metric_snapshots
  FOR DELETE TO authenticated
  USING (public.is_account_member(account_id, 'agent'));
