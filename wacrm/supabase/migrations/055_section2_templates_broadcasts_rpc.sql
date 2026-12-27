-- ============================================================
-- 055_section2_templates_broadcasts_rpc.sql
--
-- Section 2 production enhancements:
--   1. Account-scoped uniqueness on `message_templates (account_id, name, language)`
--      so teammates on a shared workspace never shadow each other's templates.
--   2. Partial index on `broadcasts (scheduled_at)` for fast scheduled broadcast
--      cron sweeps.
--   3. Single-roundtrip SQL RPC `get_response_time_summary_fast` computing
--      per-day-of-week response times server-side without PostgREST's 1,000-row cap.
--
-- Idempotent — safe to re-run.
-- ============================================================

-- 1. Deduplicate any legacy (account_id, name, language) duplicates, keeping
--    the most recently updated row, then switch the unique index from user_id
--    to account_id.
DELETE FROM public.message_templates a
USING public.message_templates b
WHERE a.account_id = b.account_id
  AND a.name = b.name
  AND a.language = b.language
  AND a.id <> b.id
  AND (
    COALESCE(a.updated_at, a.created_at) < COALESCE(b.updated_at, b.created_at)
    OR (
      COALESCE(a.updated_at, a.created_at) = COALESCE(b.updated_at, b.created_at)
      AND a.id < b.id
    )
  );

DROP INDEX IF EXISTS public.message_templates_user_name_language_key;

CREATE UNIQUE INDEX IF NOT EXISTS message_templates_account_name_language_key
  ON public.message_templates (account_id, name, language);

-- 2. Partial index for scheduled broadcasts picked up by /api/cron/tick
CREATE INDEX IF NOT EXISTS idx_broadcasts_scheduled_due
  ON public.broadcasts (scheduled_at ASC)
  WHERE status = 'scheduled' AND scheduled_at IS NOT NULL;

-- 3. Server-side response-time summary RPC (no 1,000-row PostgREST truncation)
CREATE OR REPLACE FUNCTION public.get_response_time_summary_fast(
  p_start TIMESTAMPTZ,
  p_this_week_start TIMESTAMPTZ,
  p_last_week_start TIMESTAMPTZ,
  p_tz TEXT DEFAULT 'UTC'
) RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH ordered AS (
    SELECT
      id,
      conversation_id,
      (sender_type = 'customer') AS is_customer,
      created_at,
      LAG(sender_type = 'customer') OVER (
        PARTITION BY conversation_id
        ORDER BY created_at ASC, id ASC
      ) AS prev_is_customer
    FROM messages
    WHERE created_at >= p_start
  ),
  transitions AS (
    SELECT
      conversation_id,
      is_customer,
      created_at,
      LEAD(created_at) OVER (
        PARTITION BY conversation_id
        ORDER BY created_at ASC, id ASC
      ) AS next_at
    FROM ordered
    WHERE prev_is_customer IS NULL OR is_customer <> prev_is_customer
  ),
  pairs AS (
    SELECT
      created_at AS customer_at,
      EXTRACT(EPOCH FROM (next_at - created_at)) / 60.0 AS diff_min,
      (EXTRACT(ISODOW FROM (created_at AT TIME ZONE COALESCE(NULLIF(p_tz, ''), 'UTC')))::INT - 1) AS dow
    FROM transitions
    WHERE is_customer = TRUE
      AND next_at IS NOT NULL
      AND next_at >= created_at
  ),
  dow_agg AS (
    SELECT
      d.dow,
      AVG(p.diff_min) AS avg_minutes,
      COUNT(p.diff_min)::INT AS sample_count
    FROM generate_series(0, 6) AS d(dow)
    LEFT JOIN pairs p ON p.dow = d.dow
    GROUP BY d.dow
    ORDER BY d.dow ASC
  )
  SELECT jsonb_build_object(
    'buckets', COALESCE(
      (SELECT jsonb_agg(
        jsonb_build_object(
          'dow', dow,
          'avg_minutes', avg_minutes,
          'sample_count', sample_count
        ) ORDER BY dow ASC
      ) FROM dow_agg),
      '[]'::jsonb
    ),
    'this_week_avg', (SELECT AVG(diff_min) FROM pairs WHERE customer_at >= p_this_week_start),
    'last_week_avg', (SELECT AVG(diff_min) FROM pairs WHERE customer_at >= p_last_week_start AND customer_at < p_this_week_start),
    'total_samples', (SELECT COUNT(*)::INT FROM pairs)
  );
$$;

REVOKE ALL ON FUNCTION public.get_response_time_summary_fast(TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_response_time_summary_fast(TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) TO authenticated;
