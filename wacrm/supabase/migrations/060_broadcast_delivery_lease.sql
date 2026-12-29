-- ============================================================
-- Broadcast delivery lease.
--
-- "Send now" fans out from the browser tab, which held no lock: the
-- detail page offered Resume while the tab was still sending, and
-- pressing it messaged the same people twice. The tab now renews a short
-- lease as it sends; claimBroadcastDelivery refuses a broadcast whose
-- lease is live, and the lease lapses by itself when the tab goes away.
--
-- Separate from `delivery_locked_at` (038), which server passes hold for
-- up to 30 minutes — far too long to wait to recover a closed tab.
-- ============================================================

ALTER TABLE public.broadcasts
  ADD COLUMN IF NOT EXISTS delivery_lease_expires_at TIMESTAMPTZ;

-- Take or renew the lease for `p_seconds` (0 releases it), using the
-- database clock rather than the browser's. FALSE means a server pass
-- holds the delivery lock and the caller must stop sending.
-- SECURITY INVOKER: the broadcasts RLS policy decides who may.
CREATE OR REPLACE FUNCTION public.hold_broadcast_delivery(
  p_broadcast_id UUID,
  p_seconds INTEGER DEFAULT 300
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  UPDATE broadcasts
  SET delivery_lease_expires_at =
        CASE WHEN p_seconds > 0
             THEN NOW() + make_interval(secs => LEAST(p_seconds, 600))
        END
  WHERE id = p_broadcast_id
    -- Same 30 minutes as DELIVERY_LOCK_STALE_MS in broadcast-resume.ts.
    AND (delivery_locked_at IS NULL
         OR delivery_locked_at < NOW() - INTERVAL '30 minutes');
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.hold_broadcast_delivery(UUID, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hold_broadcast_delivery(UUID, INTEGER)
  TO authenticated, service_role;
