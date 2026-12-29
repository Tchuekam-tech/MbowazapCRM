-- ============================================================
-- Production access hardening.
--
--  1. Explicit table grants. Supabase stopped granting anon /
--     authenticated / service_role access to new tables in `public`
--     (new projects from 2026-05-30, existing ones from 2026-10-30),
--     so on a fresh project every query failed with "permission
--     denied". RLS still decides which rows are visible.
--  2. Storage: public buckets serve files by URL without any policy.
--     The blanket SELECT policies only added the ability to LIST every
--     account's files, to anyone holding the anon key.
--  3. profiles: no self-service INSERT. A user without a profile could
--     create one inside any account, as owner.
--  4. accounts: `owner_user_id` changes only through the ownership RPC.
--  5. redeem_invitation: never delete an account that still has
--     members or data.
--
-- Safe to run more than once. Every new table must add its own grants;
-- supabase/ci/verify-schema.sql fails CI otherwise.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Table grants
-- ------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.ab_campaign_recipients,
  public.ab_campaign_variants,
  public.ab_campaigns,
  public.account_invitations,
  public.accounts,
  public.ai_configs,
  public.ai_knowledge_chunks,
  public.ai_knowledge_documents,
  public.ai_usage_log,
  public.api_keys,
  public.automation_logs,
  public.automation_pending_executions,
  public.automation_steps,
  public.automations,
  public.broadcast_recipients,
  public.broadcasts,
  public.buffer_channels,
  public.buffer_integrations,
  public.buffer_posts,
  public.buffer_video_assets,
  public.buffer_video_metric_snapshots,
  public.contact_custom_values,
  public.contact_lead_scores,
  public.contact_notes,
  public.contact_tags,
  public.contacts,
  public.conversations,
  public.coupon_redemptions,
  public.custom_fields,
  public.deals,
  public.drip_enrollments,
  public.drip_sequence_steps,
  public.drip_sequences,
  public.flow_nodes,
  public.flow_run_events,
  public.flow_runs,
  public.flows,
  public.growth_link_clicks,
  public.growth_links,
  public.jarvis_actions,
  public.jarvis_campaign_recipients,
  public.jarvis_campaigns,
  public.jarvis_chat_messages,
  public.jarvis_company_profiles,
  public.jarvis_configs,
  public.jarvis_runs,
  public.marketing_segments,
  public.mbowazap_events,
  public.member_presence,
  public.message_reactions,
  public.message_templates,
  public.messages,
  public.notifications,
  public.pipeline_stages,
  public.pipelines,
  public.profiles,
  public.promo_coupons,
  public.quick_replies,
  public.tags,
  public.webhook_endpoints,
  public.whatsapp_config
TO service_role;

-- Same list for signed-in users, minus:
--   mbowazap_events  server-only (migration 047)
--   notifications    UPDATE is limited to read_at (migration 027)
--   profiles         no INSERT / DELETE (section 3)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.ab_campaign_recipients,
  public.ab_campaign_variants,
  public.ab_campaigns,
  public.account_invitations,
  public.accounts,
  public.ai_configs,
  public.ai_knowledge_chunks,
  public.ai_knowledge_documents,
  public.ai_usage_log,
  public.api_keys,
  public.automation_logs,
  public.automation_pending_executions,
  public.automation_steps,
  public.automations,
  public.broadcast_recipients,
  public.broadcasts,
  public.buffer_channels,
  public.buffer_integrations,
  public.buffer_posts,
  public.buffer_video_assets,
  public.buffer_video_metric_snapshots,
  public.contact_custom_values,
  public.contact_lead_scores,
  public.contact_notes,
  public.contact_tags,
  public.contacts,
  public.conversations,
  public.coupon_redemptions,
  public.custom_fields,
  public.deals,
  public.drip_enrollments,
  public.drip_sequence_steps,
  public.drip_sequences,
  public.flow_nodes,
  public.flow_run_events,
  public.flow_runs,
  public.flows,
  public.growth_link_clicks,
  public.growth_links,
  public.jarvis_actions,
  public.jarvis_campaign_recipients,
  public.jarvis_campaigns,
  public.jarvis_chat_messages,
  public.jarvis_company_profiles,
  public.jarvis_configs,
  public.jarvis_runs,
  public.marketing_segments,
  public.member_presence,
  public.message_reactions,
  public.message_templates,
  public.messages,
  public.pipeline_stages,
  public.pipelines,
  public.promo_coupons,
  public.quick_replies,
  public.tags,
  public.webhook_endpoints,
  public.whatsapp_config
TO authenticated;

GRANT SELECT, INSERT, DELETE ON TABLE public.notifications TO authenticated;
REVOKE UPDATE ON TABLE public.notifications FROM authenticated;
GRANT UPDATE (read_at) ON TABLE public.notifications TO authenticated;

GRANT SELECT, UPDATE ON TABLE public.profiles TO authenticated;

-- ------------------------------------------------------------
-- 2. Storage listing
--    SELECT is still needed by signed-in users for remove() and for
--    upsert uploads, so it is scoped to their own folder instead.
-- ------------------------------------------------------------
DROP POLICY IF EXISTS "Chat media is publicly readable" ON storage.objects;
DROP POLICY IF EXISTS "Flow media is publicly readable" ON storage.objects;
DROP POLICY IF EXISTS "Avatars are publicly readable" ON storage.objects;

DROP POLICY IF EXISTS "Members can read own chat media" ON storage.objects;
CREATE POLICY "Members can read own chat media"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'chat-media'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Members can read own flow media" ON storage.objects;
CREATE POLICY "Members can read own flow media"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'flow-media'
    AND (
      EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.user_id = auth.uid()
          AND ('account-' || p.account_id::text) = (storage.foldername(name))[1]
      )
      -- Pre-020 uploads live under the uploader's user id.
      OR auth.uid()::text = (storage.foldername(name))[1]
    )
  );

DROP POLICY IF EXISTS "Users can read their own avatar" ON storage.objects;
CREATE POLICY "Users can read their own avatar"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'avatars'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

-- ------------------------------------------------------------
-- 3. profiles are created by handle_new_user and the member RPCs only
-- ------------------------------------------------------------
DROP POLICY IF EXISTS profiles_insert ON public.profiles;
REVOKE INSERT, DELETE ON TABLE public.profiles FROM anon, authenticated;

-- ------------------------------------------------------------
-- 4. Account ownership
--    accounts_update lets an admin edit the row, which included
--    pointing `owner_user_id` at themselves. transfer_account_ownership
--    runs as postgres (SECURITY DEFINER) and is unaffected — the same
--    test migration 034 uses for profiles.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_account_owner_column()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id
     AND current_user IN ('anon', 'authenticated')
  THEN
    RAISE EXCEPTION
      'owner_user_id cannot be changed directly; use transfer_account_ownership'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_account_owner_column ON public.accounts;
CREATE TRIGGER enforce_account_owner_column
  BEFORE UPDATE ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.enforce_account_owner_column();

-- ------------------------------------------------------------
-- 5. redeem_invitation
--    Joining deletes the caller's old account, and everything cascades
--    from it. Migration 019 checked a fixed list of tables (deals, AI
--    knowledge, API keys, marketing, Jarvis, … came later) and did not
--    check for teammates. The data check now walks every foreign key to
--    accounts, so a table added tomorrow is covered too.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID  -- the joined account_id
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_data BOOLEAN := FALSE;
  v_ref RECORD;
BEGIN
  IF v_caller_id IS NULL THEN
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
  WHERE p.user_id = v_caller_id;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  IF EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id AND user_id <> v_caller_id
  ) THEN
    RAISE EXCEPTION 'Your account has other members; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  -- Skipped tables hold nothing worth keeping: the caller's own profile
  -- and heartbeat, unaccepted invites, and notifications.
  FOR v_ref IN
    SELECT fk.conrelid::regclass AS tbl, att.attname AS col
    FROM pg_constraint fk
    JOIN pg_attribute att
      ON att.attrelid = fk.conrelid AND att.attnum = fk.conkey[1]
    WHERE fk.contype = 'f'
      AND fk.confrelid = 'public.accounts'::regclass
      AND fk.conrelid NOT IN (
        'public.profiles'::regclass,
        'public.member_presence'::regclass,
        'public.account_invitations'::regclass,
        'public.notifications'::regclass
      )
  LOOP
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s WHERE %I = $1)', v_ref.tbl, v_ref.col)
      INTO v_has_data
      USING v_old_account_id;
    EXIT WHEN v_has_data;
  END LOOP;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  -- Move the profile first so deleting the old account does not
  -- cascade to it.
  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
