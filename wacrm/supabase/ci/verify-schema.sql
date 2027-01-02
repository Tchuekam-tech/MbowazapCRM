-- Post-migration assertions for the CI job in
-- `.github/workflows/migrations.yml`.
--
-- `supabase db reset` already fails on any statement Postgres rejects,
-- so this is not about syntax. It's about the quieter failure: a
-- migration that applies cleanly and does nothing. Every DDL statement
-- in this repo is guarded with IF NOT EXISTS / ON CONFLICT so the files
-- can be re-run safely, and that same guard turns a typo'd object name
-- into a silent no-op with a green checkmark.
--
-- Keep this thin. It is a smoke test for "did the migrations actually
-- build the schema", not a spec of it — asserting every column here
-- would just be the migrations restated in a second place, drifting.
DO $$
DECLARE
  missing TEXT;
BEGIN
  -- The core tables, from 001.
  IF to_regclass('public.messages') IS NULL THEN
    RAISE EXCEPTION 'public.messages is missing — migrations did not apply';
  END IF;
  IF to_regclass('public.whatsapp_config') IS NULL THEN
    RAISE EXCEPTION 'public.whatsapp_config is missing — migrations did not apply';
  END IF;

  -- Supabase provides the storage schema; migrations 016/020/023 write
  -- to it. If it is absent the bucket migrations silently accomplish
  -- nothing, which is precisely the case a plain "no errors" run hides.
  IF to_regclass('storage.buckets') IS NULL THEN
    RAISE EXCEPTION
      'storage.buckets is missing — the storage schema was not available when the bucket migrations ran';
  END IF;

  -- Buckets are UPSERTed, so their absence means the INSERT never ran.
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'chat-media') THEN
    RAISE EXCEPTION 'the chat-media bucket row was not created (migration 023)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'flow-media') THEN
    RAISE EXCEPTION 'the flow-media bucket row was not created (migration 016)';
  END IF;

  -- Account scoping (017) is load-bearing for every RLS policy.
  IF to_regclass('public.accounts') IS NULL THEN
    RAISE EXCEPTION 'public.accounts is missing — migration 017 did not apply';
  END IF;

  -- The BSUID index (040) is the only thing stopping a username-only
  -- WhatsApp sender from forking a new contact per inbound message. A
  -- typo in its name would apply cleanly and guarantee nothing.
  IF to_regclass('public.idx_contacts_account_wa_user_id') IS NULL THEN
    RAISE EXCEPTION
      'idx_contacts_account_wa_user_id is missing — migration 040 did not apply';
  END IF;

  -- 041 repairs create_broadcast_with_recipients, which 037/038 shipped
  -- with an ambiguous bare `RETURNING id, contact_id` (SQLSTATE 42702 on
  -- first call — plpgsql resolves names at execution, not CREATE, so a
  -- plain replay can't catch it). Assert the qualified form is what's
  -- actually installed.
  IF pg_get_functiondef(
       'public.create_broadcast_with_recipients(uuid,uuid,text,text,text,integer,uuid[],jsonb[])'::regprocedure
     ) NOT LIKE '%RETURNING id, broadcast_recipients.contact_id%' THEN
    RAISE EXCEPTION
      'create_broadcast_with_recipients still has the ambiguous RETURNING — migration 041 did not apply';
  END IF;

  -- The failure-reason columns (042) are only ever written by the
  -- status webhook, which uses an untyped update — a missing column
  -- there is a runtime PostgREST error on every failed send, not a
  -- compile error.
  IF (
    SELECT COUNT(*) FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'messages'
      AND column_name IN ('error_code', 'error_title', 'error_details')
  ) <> 3 THEN
    RAISE EXCEPTION
      'messages.error_code/error_title/error_details are missing — migration 042 did not apply';
  END IF;

  -- 046 locks the reply-engine RPCs down. Both halves regress silently
  -- (a CREATE OR REPLACE back to SECURITY DEFINER, or a broad GRANT),
  -- and either one re-opens cross-tenant writes through PostgREST.
  IF EXISTS (
    SELECT 1 FROM pg_proc
    WHERE pronamespace = 'public'::regnamespace
      AND proname IN ('takeover_conversation_automation', 'resume_conversation_automation')
      AND prosecdef
  ) THEN
    RAISE EXCEPTION
      'takeover_/resume_conversation_automation must be SECURITY INVOKER — migration 046 did not apply';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_proc
    WHERE pronamespace = 'public'::regnamespace
      AND proname IN ('takeover_conversation_automation', 'resume_conversation_automation',
                      'claim_ai_reply_slot', 'claim_ai_reply_slot_v2')
      AND has_function_privilege('anon', oid, 'EXECUTE')
  ) THEN
    RAISE EXCEPTION
      'anon can still EXECUTE a reply-engine RPC — migration 046 did not apply';
  END IF;

  -- 047 locks mbowazap_events behind RLS.
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'mbowazap_events' AND c.relrowsecurity
  ) THEN
    RAISE EXCEPTION 'mbowazap_events RLS is not enabled — migration 047 did not apply';
  END IF;

  -- 052–054 core Jarvis & campaign tables.
  IF to_regclass('public.jarvis_configs') IS NULL THEN
    RAISE EXCEPTION 'public.jarvis_configs is missing — migration 052 did not apply';
  END IF;
  IF to_regclass('public.jarvis_campaigns') IS NULL THEN
    RAISE EXCEPTION 'public.jarvis_campaigns is missing — migration 054 did not apply';
  END IF;

  -- 055 switches message_templates uniqueness to account_id and adds the
  -- server-side response-time RPC (revoked from anon).
  IF to_regclass('public.message_templates_account_name_language_key') IS NULL THEN
    RAISE EXCEPTION
      'message_templates_account_name_language_key is missing — migration 055 did not apply';
  END IF;
  IF to_regclass('public.idx_broadcasts_scheduled_due') IS NULL THEN
    RAISE EXCEPTION
      'idx_broadcasts_scheduled_due is missing — migration 055 did not apply';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc
    WHERE pronamespace = 'public'::regnamespace
      AND proname = 'get_response_time_summary_fast'
      AND NOT prosecdef
      AND NOT has_function_privilege('anon', oid, 'EXECUTE')
  ) THEN
    RAISE EXCEPTION
      'get_response_time_summary_fast missing or mis-privileged — migration 055 did not apply';
  END IF;

  -- 056 locks internal SECURITY DEFINER helpers away from anon/authenticated
  -- and pins search_path on trigger/helper functions.
  IF EXISTS (
    SELECT 1 FROM pg_proc
    WHERE pronamespace = 'public'::regnamespace
      AND proname IN ('record_webhook_failure', '_bcast_bump', 'recompute_broadcast_counts',
                      'merge_duplicate_contacts', 'merge_duplicate_conversations')
      AND (has_function_privilege('anon', oid, 'EXECUTE')
           OR has_function_privilege('authenticated', oid, 'EXECUTE'))
  ) THEN
    RAISE EXCEPTION
      'internal SECURITY DEFINER function still executable by anon/authenticated — migration 056 did not apply';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_proc
    WHERE pronamespace = 'public'::regnamespace
      AND proname IN ('redeem_invitation', 'remove_account_member', 'set_member_role',
                      'touch_presence', 'transfer_account_ownership')
      AND has_function_privilege('anon', oid, 'EXECUTE')
  ) THEN
    RAISE EXCEPTION
      'account-management RPC still executable by anon — migration 056 did not apply';
  END IF;

  -- 058 locks profiles INSERT, accounts.owner_user_id, direct invitation RPC
  -- execution, and adds atomic promo coupon redemption + jarvis run lock.
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'profiles'
      AND policyname = 'profiles_insert'
  ) THEN
    RAISE EXCEPTION 'profiles_insert policy still exists — migration 058 did not apply';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_proc
    WHERE pronamespace = 'public'::regnamespace
      AND proname IN ('peek_invitation', 'redeem_invitation', 'redeem_invitation_for_user', 'redeem_promo_coupon')
      AND (has_function_privilege('anon', oid, 'EXECUTE')
           OR has_function_privilege('authenticated', oid, 'EXECUTE'))
  ) THEN
    RAISE EXCEPTION 'invitation or coupon RPC still executable by anon/authenticated — migration 058 did not apply';
  END IF;

  IF to_regclass('public.idx_jarvis_runs_one_running') IS NULL THEN
    RAISE EXCEPTION 'idx_jarvis_runs_one_running is missing — migration 058 did not apply';
  END IF;

  -- 059. Supabase no longer grants access to new tables by default, so
  -- a migration that adds a table and forgets its GRANTs produces a
  -- table the app cannot read. Every table needs service_role; every
  -- table needs signed-in SELECT unless it is listed as server-only.
  SELECT string_agg(c.relname, ', ') INTO missing
  FROM pg_class c
  WHERE c.relnamespace = 'public'::regnamespace
    AND c.relkind IN ('r', 'p')
    AND NOT (
      has_table_privilege('service_role', c.oid, 'SELECT')
      AND has_table_privilege('service_role', c.oid, 'INSERT')
      AND has_table_privilege('service_role', c.oid, 'UPDATE')
      AND has_table_privilege('service_role', c.oid, 'DELETE')
    );
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'service_role is missing grants on: %', missing;
  END IF;

  SELECT string_agg(c.relname, ', ') INTO missing
  FROM pg_class c
  WHERE c.relnamespace = 'public'::regnamespace
    AND c.relkind IN ('r', 'p')
    AND c.relname NOT IN ('mbowazap_events')
    AND NOT has_table_privilege('authenticated', c.oid, 'SELECT');
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'authenticated cannot SELECT: %', missing;
  END IF;

  IF has_table_privilege('authenticated', 'public.mbowazap_events', 'SELECT')
     OR has_table_privilege('authenticated', 'public.notifications', 'UPDATE') THEN
    RAISE EXCEPTION 'a grant restricted by migration 027/047 was widened';
  END IF;

  -- A SELECT policy open to anon on storage.objects lets anyone list
  -- every account's files. Public buckets do not need one.
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND cmd IN ('SELECT', 'ALL')
      AND roles && ARRAY['public', 'anon']::name[]
  ) THEN
    RAISE EXCEPTION 'storage.objects is listable by anon — migration 059 did not apply';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'profiles' AND cmd IN ('INSERT', 'ALL')
  ) THEN
    RAISE EXCEPTION 'profiles accepts direct INSERTs — migration 058 did not apply';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.accounts'::regclass AND tgname = 'enforce_account_owner_immutable'
  ) THEN
    RAISE EXCEPTION 'accounts.owner_user_id is unguarded — migration 058 did not apply';
  END IF;

  -- 060. Without the lease, "Resume" can double-send a live campaign.
  IF to_regprocedure('public.hold_broadcast_delivery(uuid,integer)') IS NULL
     OR has_function_privilege('anon', 'public.hold_broadcast_delivery(uuid,integer)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.hold_broadcast_delivery(uuid,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'hold_broadcast_delivery missing or mis-privileged — migration 060 did not apply';
  END IF;

  -- 061. Server-only atomic saves for the automation and flow editors.
  IF to_regprocedure('public.replace_automation_steps(uuid,jsonb)') IS NULL
     OR to_regprocedure('public.replace_flow_nodes(uuid,jsonb)') IS NULL
     OR has_function_privilege('authenticated', 'public.replace_automation_steps(uuid,jsonb)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.replace_flow_nodes(uuid,jsonb)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.replace_flow_nodes(uuid,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'atomic save functions missing or mis-privileged — migration 061 did not apply';
  END IF;

  -- 062. Only the server may spend from an account's AI allowance.
  IF to_regprocedure('public.claim_managed_ai_call(uuid,integer)') IS NULL
     OR has_function_privilege('authenticated', 'public.claim_managed_ai_call(uuid,integer)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.claim_managed_ai_call(uuid,integer)', 'EXECUTE')
     OR has_table_privilege('authenticated', 'public.ai_managed_usage', 'UPDATE') THEN
    RAISE EXCEPTION 'managed AI quota missing or mis-privileged — migration 062 did not apply';
  END IF;

  -- 063. Members must not be able to claim somebody else's WhatsApp number,
  -- nor point their records at another workspace's contacts.
  IF has_table_privilege('authenticated', 'public.whatsapp_config', 'INSERT')
     OR has_table_privilege('authenticated', 'public.whatsapp_config', 'DELETE')
     OR has_column_privilege('authenticated', 'public.whatsapp_config', 'mbowazap_session', 'UPDATE')
     OR has_column_privilege('authenticated', 'public.whatsapp_config', 'phone_number_id', 'UPDATE')
     OR NOT has_column_privilege('authenticated', 'public.whatsapp_config', 'mirror_inbound_media', 'UPDATE')
     OR NOT has_table_privilege('service_role', 'public.whatsapp_config', 'UPDATE') THEN
    RAISE EXCEPTION 'whatsapp_config is writable by members — migration 063 did not apply';
  END IF;

  IF (SELECT count(*) FROM pg_policies
      WHERE schemaname = 'public'
        AND (tablename, policyname) IN (
          ('conversations', 'conversations_insert'), ('conversations', 'conversations_update'),
          ('contact_notes', 'contact_notes_insert'), ('contact_notes', 'contact_notes_update'),
          ('contact_tags', 'contact_tags_modify'),
          ('deals', 'deals_insert'), ('deals', 'deals_update'))
        AND with_check LIKE '%contacts c%') <> 7 THEN
    RAISE EXCEPTION 'cross-workspace references are not checked — migration 063 did not apply';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'deals_conversation_id_fkey' AND confdeltype = 'n'
  ) THEN
    RAISE EXCEPTION 'deals still block deleting a contact — migration 063 did not apply';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'on_auth_user_email_changed' AND tgrelid = 'auth.users'::regclass
  ) OR pg_get_functiondef('public.filter_contacts_by_tags(uuid[],text,int,int)'::regprocedure)
       NOT LIKE '%phone_normalized%' THEN
    RAISE EXCEPTION 'profile emails or the tag search are outdated — migration 064 did not apply';
  END IF;

  RAISE NOTICE 'schema verification passed';
END
$$;

-- Two things this file has already been burned by, both verified in CI
-- rather than assumed:
--
-- 1. It must contain EXACTLY ONE statement. `supabase db query --file`
--    sends the whole file as a prepared statement, and a second
--    top-level statement fails with the distinctly unhelpful "cannot
--    insert multiple commands into a prepared statement" (commit
--    f91a6c8). Add assertions INSIDE the DO block above; do not append
--    a second one.
--
-- 2. A RAISE in here really does fail the job. A deliberately false
--    assertion (commit 42c7db0, run 31579334056) surfaced as
--    `failed to execute query: error: ...` and exited 1. This is not a
--    decorative green tick.
