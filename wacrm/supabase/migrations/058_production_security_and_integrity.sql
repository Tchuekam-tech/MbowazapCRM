-- ============================================================
-- 058_production_security_and_integrity.sql
--
-- Production security, multi-tenancy, and schema integrity hardening:
--   1. Drops `profiles_insert` and extends `enforce_profile_privilege_columns`
--      to BEFORE INSERT OR UPDATE so authenticated clients cannot forge
--      a profile row or mutate privilege/feature columns directly.
--   2. Locks `accounts.owner_user_id` against direct updates by authenticated
--      clients (ownership transfer must go through `transfer_account_ownership`).
--   3. Hardens `redeem_invitation` (teammate check + expanded domain-table
--      data check), adds `redeem_invitation_for_user` (service_role), and
--      revokes direct PostgREST EXECUTE on `peek_invitation` /
--      `redeem_invitation` from `anon`/`authenticated` to prevent
--      pass-the-hash redemption and rate-limit bypass.
--   4. Enforces same-tenant FK ownership inside child-table RLS WITH CHECK
--      policies (`contact_lead_scores`, `drip_sequence_steps`,
--      `drip_enrollments`, `jarvis_campaign_recipients`,
--      `broadcast_recipients`, `ab_campaign_variants`,
--      `ab_campaign_recipients`) and restricts `jarvis_actions` writes
--      to server-side `service_role`.
--   5. Enforces agent+ RBAC on `flow-media` and `chat-media` storage write
--      policies (preventing read-only `viewer` uploads/deletes).
--   6. Revokes residual `anon` EXECUTE grants on `filter_contacts_by_tags`,
--      `match_ai_knowledge_fts`, and `match_ai_knowledge_semantic`.
--   7. Adds `ai_configs.use_platform_key` + nullable `api_key`,
--      `automation_pending_executions.locked_at`,
--      `jarvis_campaign_recipients.sending_started_at`,
--      `idx_jarvis_runs_one_running`, and atomic `redeem_promo_coupon` RPC.
--
-- Idempotent — safe to re-run.
-- ============================================================

-- 1. Lock down `profiles` INSERT and privilege/feature columns
DROP POLICY IF EXISTS profiles_insert ON public.profiles;

CREATE OR REPLACE FUNCTION public.enforce_profile_privilege_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' AND current_user = 'authenticated' THEN
    RAISE EXCEPTION
      'profiles cannot be inserted directly by authenticated clients'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF TG_OP = 'UPDATE'
     AND current_user = 'authenticated'
     AND (
       NEW.account_role IS DISTINCT FROM OLD.account_role
       OR NEW.account_id IS DISTINCT FROM OLD.account_id
       OR NEW.role IS DISTINCT FROM OLD.role
       OR NEW.beta_features IS DISTINCT FROM OLD.beta_features
     )
  THEN
    RAISE EXCEPTION
      'account_role, account_id, role, and beta_features cannot be changed directly'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.enforce_profile_privilege_columns() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.enforce_profile_privilege_columns() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS enforce_profile_privilege_columns ON public.profiles;
CREATE TRIGGER enforce_profile_privilege_columns
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.enforce_profile_privilege_columns();

-- 2. Prevent authenticated admins from overwriting `accounts.owner_user_id`
CREATE OR REPLACE FUNCTION public.enforce_account_owner_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id
     AND current_user = 'authenticated'
  THEN
    RAISE EXCEPTION
      'owner_user_id cannot be changed directly; use transfer_account_ownership'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.enforce_account_owner_immutable() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.enforce_account_owner_immutable() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS enforce_account_owner_immutable ON public.accounts;
CREATE TRIGGER enforce_account_owner_immutable
  BEFORE UPDATE ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.enforce_account_owner_immutable();

-- 3. Harden invitation redemption & revoke direct PostgREST access
CREATE OR REPLACE FUNCTION public.redeem_invitation_for_user(
  p_caller_id UUID,
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF p_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = p_caller_id;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> p_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  -- Refuse if other teammates exist in the caller's old account; deleting
  -- the account would cascade-delete their profiles.
  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> p_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; transfer ownership or sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  -- Refuse if the caller's old account holds any domain data across all tables.
  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM growth_links WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM drip_sequences WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ab_campaigns WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM promo_coupons WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM buffer_integrations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM jarvis_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM jarvis_campaigns WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM buffer_video_assets WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = p_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = p_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation_for_user(UUID, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation_for_user(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_invitation_for_user(UUID, TEXT) TO service_role;

-- Keep legacy 1-arg wrapper delegating cleanly, but restrict to service_role
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN public.redeem_invitation_for_user(auth.uid(), p_token_hash);
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO service_role;

-- Prevent unthrottled direct PostgREST calls to `peek_invitation`
REVOKE ALL ON FUNCTION public.peek_invitation(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.peek_invitation(TEXT) TO service_role;

-- 4. Enforce same-tenant FK ownership in child-table RLS WITH CHECK policies
DROP POLICY IF EXISTS "contact_lead_scores_write" ON public.contact_lead_scores;
CREATE POLICY "contact_lead_scores_write" ON public.contact_lead_scores
  FOR ALL TO authenticated
  USING (public.is_account_member(account_id, 'agent'))
  WITH CHECK (
    public.is_account_member(account_id, 'agent')
    AND EXISTS (
      SELECT 1 FROM public.contacts c
      WHERE c.id = contact_lead_scores.contact_id
        AND c.account_id = contact_lead_scores.account_id
    )
  );

DROP POLICY IF EXISTS "drip_sequence_steps_write" ON public.drip_sequence_steps;
CREATE POLICY "drip_sequence_steps_write" ON public.drip_sequence_steps
  FOR ALL TO authenticated
  USING (public.is_account_member(account_id, 'agent'))
  WITH CHECK (
    public.is_account_member(account_id, 'agent')
    AND EXISTS (
      SELECT 1 FROM public.drip_sequences s
      WHERE s.id = drip_sequence_steps.sequence_id
        AND s.account_id = drip_sequence_steps.account_id
    )
    AND (
      drip_sequence_steps.coupon_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.promo_coupons pc
        WHERE pc.id = drip_sequence_steps.coupon_id
          AND pc.account_id = drip_sequence_steps.account_id
      )
    )
  );

DROP POLICY IF EXISTS "drip_enrollments_write" ON public.drip_enrollments;
CREATE POLICY "drip_enrollments_write" ON public.drip_enrollments
  FOR ALL TO authenticated
  USING (public.is_account_member(account_id, 'agent'))
  WITH CHECK (
    public.is_account_member(account_id, 'agent')
    AND EXISTS (
      SELECT 1 FROM public.drip_sequences s
      WHERE s.id = drip_enrollments.sequence_id
        AND s.account_id = drip_enrollments.account_id
    )
    AND EXISTS (
      SELECT 1 FROM public.contacts c
      WHERE c.id = drip_enrollments.contact_id
        AND c.account_id = drip_enrollments.account_id
    )
    AND (
      drip_enrollments.conversation_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.conversations cv
        WHERE cv.id = drip_enrollments.conversation_id
          AND cv.account_id = drip_enrollments.account_id
      )
    )
  );

DROP POLICY IF EXISTS "jarvis_campaign_recipients_write" ON public.jarvis_campaign_recipients;
CREATE POLICY "jarvis_campaign_recipients_write" ON public.jarvis_campaign_recipients
  FOR ALL TO authenticated
  USING (public.is_account_member(account_id, 'agent'))
  WITH CHECK (
    public.is_account_member(account_id, 'agent')
    AND EXISTS (
      SELECT 1 FROM public.jarvis_campaigns jc
      WHERE jc.id = jarvis_campaign_recipients.campaign_id
        AND jc.account_id = jarvis_campaign_recipients.account_id
    )
    AND (
      jarvis_campaign_recipients.contact_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.contacts c
        WHERE c.id = jarvis_campaign_recipients.contact_id
          AND c.account_id = jarvis_campaign_recipients.account_id
      )
    )
    AND (
      jarvis_campaign_recipients.conversation_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.conversations cv
        WHERE cv.id = jarvis_campaign_recipients.conversation_id
          AND cv.account_id = jarvis_campaign_recipients.account_id
      )
    )
  );

DROP POLICY IF EXISTS broadcast_recipients_modify ON public.broadcast_recipients;
CREATE POLICY broadcast_recipients_modify ON public.broadcast_recipients
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.broadcasts b
      WHERE b.id = broadcast_recipients.broadcast_id
        AND public.is_account_member(b.account_id, 'agent')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.broadcasts b
      WHERE b.id = broadcast_recipients.broadcast_id
        AND public.is_account_member(b.account_id, 'agent')
        AND (
          broadcast_recipients.contact_id IS NULL
          OR EXISTS (
            SELECT 1 FROM public.contacts c
            WHERE c.id = broadcast_recipients.contact_id
              AND c.account_id = b.account_id
          )
        )
    )
  );

DROP POLICY IF EXISTS "ab_campaign_variants_write" ON public.ab_campaign_variants;
CREATE POLICY "ab_campaign_variants_write" ON public.ab_campaign_variants
  FOR ALL TO authenticated
  USING (public.is_account_member(account_id, 'agent'))
  WITH CHECK (
    public.is_account_member(account_id, 'agent')
    AND EXISTS (
      SELECT 1 FROM public.ab_campaigns ac
      WHERE ac.id = ab_campaign_variants.campaign_id
        AND ac.account_id = ab_campaign_variants.account_id
    )
    AND (
      ab_campaign_variants.coupon_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.promo_coupons pc
        WHERE pc.id = ab_campaign_variants.coupon_id
          AND pc.account_id = ab_campaign_variants.account_id
      )
    )
  );

DROP POLICY IF EXISTS "ab_campaign_recipients_write" ON public.ab_campaign_recipients;
CREATE POLICY "ab_campaign_recipients_write" ON public.ab_campaign_recipients
  FOR ALL TO authenticated
  USING (public.is_account_member(account_id, 'agent'))
  WITH CHECK (
    public.is_account_member(account_id, 'agent')
    AND EXISTS (
      SELECT 1 FROM public.ab_campaigns ac
      WHERE ac.id = ab_campaign_recipients.campaign_id
        AND ac.account_id = ab_campaign_recipients.account_id
    )
    AND EXISTS (
      SELECT 1 FROM public.contacts c
      WHERE c.id = ab_campaign_recipients.contact_id
        AND c.account_id = ab_campaign_recipients.account_id
    )
    AND (
      ab_campaign_recipients.variant_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.ab_campaign_variants v
        WHERE v.id = ab_campaign_recipients.variant_id
          AND v.account_id = ab_campaign_recipients.account_id
      )
    )
  );

-- Restrict `jarvis_actions` writes strictly to server-side `service_role` so
-- agents cannot forge arbitrary `pending_approval` rows with foreign IDs via PostgREST.
DROP POLICY IF EXISTS "jarvis_actions_write" ON public.jarvis_actions;

-- 5. Enforce agent+ RBAC on `flow-media` and `chat-media` storage write policies
DROP POLICY IF EXISTS "Members can upload flow media" ON storage.objects;
CREATE POLICY "Members can upload flow media"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'flow-media'
    AND (
      EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.user_id = auth.uid()
          AND p.account_role IN ('owner', 'admin', 'agent')
          AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
      )
      OR (
        auth.uid()::text = (storage.foldername(name))[1]
        AND EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.user_id = auth.uid()
            AND p.account_role IN ('owner', 'admin', 'agent')
        )
      )
    )
  );

DROP POLICY IF EXISTS "Members can update flow media" ON storage.objects;
CREATE POLICY "Members can update flow media"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'flow-media'
    AND (
      EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.user_id = auth.uid()
          AND p.account_role IN ('owner', 'admin', 'agent')
          AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
      )
      OR (
        auth.uid()::text = (storage.foldername(name))[1]
        AND EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.user_id = auth.uid()
            AND p.account_role IN ('owner', 'admin', 'agent')
        )
      )
    )
  );

DROP POLICY IF EXISTS "Members can delete flow media" ON storage.objects;
CREATE POLICY "Members can delete flow media"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'flow-media'
    AND (
      EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.user_id = auth.uid()
          AND p.account_role IN ('owner', 'admin', 'agent')
          AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
      )
      OR (
        auth.uid()::text = (storage.foldername(name))[1]
        AND EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.user_id = auth.uid()
            AND p.account_role IN ('owner', 'admin', 'agent')
        )
      )
    )
  );

DROP POLICY IF EXISTS "Members can upload chat media" ON storage.objects;
CREATE POLICY "Members can upload chat media"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'chat-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND p.account_role IN ('owner', 'admin', 'agent')
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can update chat media" ON storage.objects;
CREATE POLICY "Members can update chat media"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'chat-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND p.account_role IN ('owner', 'admin', 'agent')
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can delete chat media" ON storage.objects;
CREATE POLICY "Members can delete chat media"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'chat-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND p.account_role IN ('owner', 'admin', 'agent')
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

-- 6. Revoke residual `anon` EXECUTE grants on authenticated query RPCs
REVOKE ALL ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.match_ai_knowledge_fts(UUID, TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.match_ai_knowledge_fts(UUID, TEXT, INTEGER) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.match_ai_knowledge_semantic(UUID, TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.match_ai_knowledge_semantic(UUID, TEXT, INTEGER) TO authenticated, service_role;

-- 7. Schema integrity & concurrency improvements
ALTER TABLE public.ai_configs
  ALTER COLUMN api_key DROP NOT NULL;

ALTER TABLE public.ai_configs
  ADD COLUMN IF NOT EXISTS use_platform_key BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.automation_pending_executions
  ADD COLUMN IF NOT EXISTS locked_at TIMESTAMPTZ;

ALTER TABLE public.jarvis_campaign_recipients
  ADD COLUMN IF NOT EXISTS sending_started_at TIMESTAMPTZ;

-- Clean any orphaned >10m running jarvis_runs before creating partial unique lock
UPDATE public.jarvis_runs
SET status = 'failed',
    completed_at = COALESCE(completed_at, NOW()),
    error_message = COALESCE(error_message, 'Recovered stale running cycle')
WHERE status = 'running'
  AND started_at < NOW() - INTERVAL '10 minutes';

CREATE UNIQUE INDEX IF NOT EXISTS idx_jarvis_runs_one_running
  ON public.jarvis_runs (account_id)
  WHERE status = 'running';

-- Atomic promo coupon redemption RPC (tenant-scoped, row-locked)
CREATE OR REPLACE FUNCTION public.redeem_promo_coupon(
  p_account_id UUID,
  p_coupon_id UUID,
  p_contact_id UUID DEFAULT NULL,
  p_deal_id UUID DEFAULT NULL,
  p_order_amount NUMERIC DEFAULT 0
) RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_coupon promo_coupons%ROWTYPE;
  v_discount NUMERIC(14, 2) := 0;
  v_net NUMERIC(14, 2) := 0;
  v_redemption_id UUID;
BEGIN
  IF p_contact_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM contacts WHERE id = p_contact_id AND account_id = p_account_id
  ) THEN
    RAISE EXCEPTION 'Contact not found in account' USING ERRCODE = '22023';
  END IF;

  IF p_deal_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM deals WHERE id = p_deal_id AND account_id = p_account_id
  ) THEN
    RAISE EXCEPTION 'Deal not found in account' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_coupon
  FROM promo_coupons
  WHERE id = p_coupon_id
    AND account_id = p_account_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Coupon not found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT v_coupon.is_active THEN
    RAISE EXCEPTION 'Coupon is inactive' USING ERRCODE = '22023';
  END IF;

  IF v_coupon.expires_at IS NOT NULL AND v_coupon.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Coupon has expired' USING ERRCODE = '22023';
  END IF;

  IF v_coupon.max_uses IS NOT NULL AND v_coupon.uses_count >= v_coupon.max_uses THEN
    RAISE EXCEPTION 'Coupon usage limit reached' USING ERRCODE = '23505';
  END IF;

  IF v_coupon.discount_type = 'percent' THEN
    v_discount := ROUND(GREATEST(0, COALESCE(p_order_amount, 0)) * (v_coupon.discount_value / 100.0), 2);
  ELSIF v_coupon.discount_type = 'fixed' THEN
    v_discount := LEAST(GREATEST(0, COALESCE(p_order_amount, 0)), v_coupon.discount_value);
  ELSE
    v_discount := 0;
  END IF;

  v_net := GREATEST(0, COALESCE(p_order_amount, 0) - v_discount);

  INSERT INTO coupon_redemptions (
    coupon_id,
    account_id,
    contact_id,
    deal_id,
    order_amount,
    discount_applied
  ) VALUES (
    v_coupon.id,
    p_account_id,
    p_contact_id,
    p_deal_id,
    GREATEST(0, COALESCE(p_order_amount, 0)),
    v_discount
  )
  RETURNING id INTO v_redemption_id;

  UPDATE promo_coupons
  SET uses_count = uses_count + 1,
      attributed_revenue = attributed_revenue + v_net
  WHERE id = v_coupon.id;

  RETURN json_build_object(
    'redemption_id', v_redemption_id,
    'coupon_id', v_coupon.id,
    'discount_applied', v_discount,
    'net_revenue', v_net,
    'uses_count', v_coupon.uses_count + 1,
    'attributed_revenue', v_coupon.attributed_revenue + v_net
  );
END;
$$;

ALTER FUNCTION public.redeem_promo_coupon(UUID, UUID, UUID, UUID, NUMERIC) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_promo_coupon(UUID, UUID, UUID, UUID, NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_promo_coupon(UUID, UUID, UUID, UUID, NUMERIC) TO service_role;
