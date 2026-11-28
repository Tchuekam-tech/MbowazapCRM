-- ============================================================
-- 054_jarvis_outreach_campaigns.sql
--
-- Adds first-class personalized WhatsApp outreach campaigns for
-- Jarvis ("Autonomous Growth & Operations Director"):
--   1. `jarvis_campaigns` — tracks template, random human pacing
--      (min/max delay seconds), live status (draft, running,
--      paused, completed, cancelled, failed), atomic worker lease,
--      and real-time delivery counters.
--   2. `jarvis_campaign_recipients` — per-contact queue with
--      personalized message rendering, conversation link, WhatsApp
--      message ID, error reason, and reply attribution.
--   3. Extends `jarvis_actions.action_type` CHECK constraint to
--      include `launch_outreach_campaign`.
--
-- Idempotent — safe to re-run.
-- ============================================================

-- 1. Extend jarvis_actions.action_type constraint
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'jarvis_actions'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) LIKE '%action_type%'
  LOOP
    EXECUTE format('ALTER TABLE public.jarvis_actions DROP CONSTRAINT %I', r.conname);
  END LOOP;

  ALTER TABLE public.jarvis_actions
    ADD CONSTRAINT jarvis_actions_action_type_check
    CHECK (action_type IN (
      'send_whatsapp_followup',
      'launch_outreach_campaign',
      'create_or_advance_deal',
      'tag_contact',
      'enroll_drip',
      'queue_buffer_post',
      'recompute_lead_scores',
      'create_team_alert',
      'escalate_conversation'
    ));
END $$;

-- 2. Jarvis Outreach Campaigns (`jarvis_campaigns`)
CREATE TABLE IF NOT EXISTS jarvis_campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'running', 'paused', 'completed', 'cancelled', 'failed')),
  message_template TEXT NOT NULL,
  min_delay_seconds INTEGER NOT NULL DEFAULT 5
    CHECK (min_delay_seconds >= 1 AND min_delay_seconds <= 3600),
  max_delay_seconds INTEGER NOT NULL DEFAULT 20
    CHECK (max_delay_seconds >= 1 AND max_delay_seconds <= 3600),
  simulate_typing BOOLEAN NOT NULL DEFAULT TRUE,
  respect_quiet_hours BOOLEAN NOT NULL DEFAULT FALSE,
  total_recipients INTEGER NOT NULL DEFAULT 0,
  sent_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  replied_count INTEGER NOT NULL DEFAULT 0,
  skipped_invalid_count INTEGER NOT NULL DEFAULT 0,
  skipped_details JSONB NOT NULL DEFAULT '[]'::jsonb,
  next_send_at TIMESTAMPTZ,
  lease_until TIMESTAMPTZ,
  last_sent_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  paused_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  last_error TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_jarvis_campaigns_account_created
  ON jarvis_campaigns (account_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_jarvis_campaigns_running_due
  ON jarvis_campaigns (status, next_send_at ASC NULLS FIRST)
  WHERE status = 'running';

ALTER TABLE jarvis_campaigns ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON jarvis_campaigns;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON jarvis_campaigns
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP POLICY IF EXISTS "jarvis_campaigns_select" ON jarvis_campaigns;
CREATE POLICY "jarvis_campaigns_select" ON jarvis_campaigns
  FOR SELECT USING (is_account_member(account_id, 'viewer'));

DROP POLICY IF EXISTS "jarvis_campaigns_write" ON jarvis_campaigns;
CREATE POLICY "jarvis_campaigns_write" ON jarvis_campaigns
  FOR ALL USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));

-- 3. Jarvis Campaign Recipients (`jarvis_campaign_recipients`)
CREATE TABLE IF NOT EXISTS jarvis_campaign_recipients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL REFERENCES jarvis_campaigns(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  recipient_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL,
  company TEXT,
  rendered_message TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sending', 'sent', 'delivered', 'read', 'replied', 'failed', 'skipped')),
  whatsapp_message_id TEXT,
  error_message TEXT,
  sent_at TIMESTAMPTZ,
  replied_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (campaign_id, phone)
);

CREATE INDEX IF NOT EXISTS idx_jarvis_campaign_recipients_queue
  ON jarvis_campaign_recipients (campaign_id, status, position ASC);

CREATE INDEX IF NOT EXISTS idx_jarvis_campaign_recipients_contact
  ON jarvis_campaign_recipients (account_id, contact_id, sent_at DESC)
  WHERE contact_id IS NOT NULL;

ALTER TABLE jarvis_campaign_recipients ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "jarvis_campaign_recipients_select" ON jarvis_campaign_recipients;
CREATE POLICY "jarvis_campaign_recipients_select" ON jarvis_campaign_recipients
  FOR SELECT USING (is_account_member(account_id, 'viewer'));

DROP POLICY IF EXISTS "jarvis_campaign_recipients_write" ON jarvis_campaign_recipients;
CREATE POLICY "jarvis_campaign_recipients_write" ON jarvis_campaign_recipients
  FOR ALL USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));
