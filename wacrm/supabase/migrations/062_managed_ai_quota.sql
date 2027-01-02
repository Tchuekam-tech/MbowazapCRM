-- ============================================================
-- Monthly allowance for accounts that use the platform's AI key.
--
-- One row per account per calendar month (UTC). The claim is a single
-- statement, so concurrent messages can't take the count past the limit.
-- Accounts with their own key are never counted.
--
-- Idempotent.
-- ============================================================

CREATE TABLE IF NOT EXISTS ai_managed_usage (
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  period DATE NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, period)
);

ALTER TABLE ai_managed_usage ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_managed_usage_select ON ai_managed_usage;
CREATE POLICY ai_managed_usage_select ON ai_managed_usage FOR SELECT
  USING (is_account_member(account_id));

-- Members may read their own count; only the server writes it.
REVOKE ALL ON ai_managed_usage FROM PUBLIC, anon, authenticated;
GRANT SELECT ON ai_managed_usage TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_managed_usage TO service_role;

CREATE OR REPLACE FUNCTION public.claim_managed_ai_call(
  p_account_id UUID,
  p_limit INTEGER
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF p_limit IS NULL OR p_limit <= 0 THEN
    RETURN FALSE;
  END IF;

  INSERT INTO ai_managed_usage AS u (account_id, period, calls)
  VALUES (p_account_id, date_trunc('month', now() AT TIME ZONE 'utc')::date, 1)
  ON CONFLICT (account_id, period)
  DO UPDATE SET calls = u.calls + 1 WHERE u.calls < p_limit;

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_managed_ai_call(UUID, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_managed_ai_call(UUID, INTEGER) TO service_role;
