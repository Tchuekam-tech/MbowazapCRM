-- ============================================================
-- Close three ways one workspace could reach into another, and one
-- delete that could never succeed.
--
-- 1. whatsapp_config names the WhatsApp number a workspace receives for
--    and sends as. Any workspace admin could write it straight through
--    the REST API and claim a number somebody else had paired on the
--    gateway. Only the server writes it now, after WhatsApp or Meta has
--    confirmed the number; the one browser-side switch keeps a
--    column grant.
--
--    DEPLOY ORDER: ship the application first. Older builds save the
--    WhatsApp connection with the user's own token, which this refuses.
--
-- 2. conversations, deals, notes and tags only checked their own
--    account_id, never that the contact / tag / stage they point at
--    belongs to the same workspace.
--
-- 3. The assignment notification ran with elevated rights, so it would
--    print a foreign contact's name and number and notify people outside
--    the workspace.
--
-- 4. deals.conversation_id blocked deleting any contact whose deal was
--    linked to a conversation.
--
-- Idempotent.
-- ============================================================

-- 1 ----------------------------------------------------------
REVOKE INSERT, UPDATE, DELETE ON whatsapp_config FROM PUBLIC, anon, authenticated;
GRANT UPDATE (mirror_inbound_media) ON whatsapp_config TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON whatsapp_config TO service_role;

DROP POLICY IF EXISTS whatsapp_config_insert ON whatsapp_config;
DROP POLICY IF EXISTS whatsapp_config_delete ON whatsapp_config;

-- 2 ----------------------------------------------------------
DROP POLICY IF EXISTS conversations_insert ON conversations;
CREATE POLICY conversations_insert ON conversations FOR INSERT
  WITH CHECK (
    is_account_member(account_id, 'agent')
    AND EXISTS (
      SELECT 1 FROM contacts c
      WHERE c.id = conversations.contact_id AND c.account_id = conversations.account_id
    )
  );

DROP POLICY IF EXISTS conversations_update ON conversations;
CREATE POLICY conversations_update ON conversations FOR UPDATE
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (
    is_account_member(account_id, 'agent')
    AND EXISTS (
      SELECT 1 FROM contacts c
      WHERE c.id = conversations.contact_id AND c.account_id = conversations.account_id
    )
  );

DROP POLICY IF EXISTS contact_notes_insert ON contact_notes;
CREATE POLICY contact_notes_insert ON contact_notes FOR INSERT
  WITH CHECK (
    is_account_member(account_id, 'agent')
    AND EXISTS (
      SELECT 1 FROM contacts c
      WHERE c.id = contact_notes.contact_id AND c.account_id = contact_notes.account_id
    )
  );

DROP POLICY IF EXISTS contact_notes_update ON contact_notes;
CREATE POLICY contact_notes_update ON contact_notes FOR UPDATE
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (
    is_account_member(account_id, 'agent')
    AND EXISTS (
      SELECT 1 FROM contacts c
      WHERE c.id = contact_notes.contact_id AND c.account_id = contact_notes.account_id
    )
  );

DROP POLICY IF EXISTS contact_tags_modify ON contact_tags;
CREATE POLICY contact_tags_modify ON contact_tags FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM contacts c
      WHERE c.id = contact_tags.contact_id AND is_account_member(c.account_id, 'agent')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM contacts c
      JOIN tags t ON t.account_id = c.account_id
      WHERE c.id = contact_tags.contact_id
        AND t.id = contact_tags.tag_id
        AND is_account_member(c.account_id, 'agent')
    )
  );

DROP POLICY IF EXISTS deals_insert ON deals;
CREATE POLICY deals_insert ON deals FOR INSERT
  WITH CHECK (
    is_account_member(account_id, 'agent')
    AND EXISTS (
      SELECT 1 FROM pipelines p
      WHERE p.id = deals.pipeline_id AND p.account_id = deals.account_id
    )
    AND (contact_id IS NULL OR EXISTS (
      SELECT 1 FROM contacts c
      WHERE c.id = deals.contact_id AND c.account_id = deals.account_id
    ))
    AND (conversation_id IS NULL OR EXISTS (
      SELECT 1 FROM conversations v
      WHERE v.id = deals.conversation_id AND v.account_id = deals.account_id
    ))
  );

DROP POLICY IF EXISTS deals_update ON deals;
CREATE POLICY deals_update ON deals FOR UPDATE
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (
    is_account_member(account_id, 'agent')
    AND EXISTS (
      SELECT 1 FROM pipelines p
      WHERE p.id = deals.pipeline_id AND p.account_id = deals.account_id
    )
    AND (contact_id IS NULL OR EXISTS (
      SELECT 1 FROM contacts c
      WHERE c.id = deals.contact_id AND c.account_id = deals.account_id
    ))
    AND (conversation_id IS NULL OR EXISTS (
      SELECT 1 FROM conversations v
      WHERE v.id = deals.conversation_id AND v.account_id = deals.account_id
    ))
  );

-- 3 ----------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notify_conversation_assigned()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_contact_name TEXT;
  v_actor_name TEXT;
BEGIN
  IF NEW.assigned_agent_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.assigned_agent_id IS NOT DISTINCT FROM OLD.assigned_agent_id THEN
    RETURN NEW;
  END IF;

  -- Skip self-assignment — nothing to notify the agent about.
  IF auth.uid() IS NOT NULL AND auth.uid() = NEW.assigned_agent_id THEN
    RETURN NEW;
  END IF;

  -- Only teammates are notified.
  IF NOT EXISTS (
    SELECT 1 FROM profiles
    WHERE user_id = NEW.assigned_agent_id AND account_id = NEW.account_id
  ) THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(NULLIF(name, ''), phone) INTO v_contact_name
  FROM contacts WHERE id = NEW.contact_id AND account_id = NEW.account_id;

  IF auth.uid() IS NOT NULL THEN
    SELECT full_name INTO v_actor_name
    FROM profiles WHERE user_id = auth.uid();
  END IF;

  INSERT INTO notifications (
    account_id, user_id, type, conversation_id, contact_id,
    actor_user_id, title, body
  ) VALUES (
    NEW.account_id,
    NEW.assigned_agent_id,
    'conversation_assigned',
    NEW.id,
    NEW.contact_id,
    auth.uid(),
    'New conversation assigned',
    COALESCE(v_actor_name, 'Someone') || ' assigned you a conversation with '
      || COALESCE(v_contact_name, 'a contact')
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Never let a notification failure block the assignment itself.
  RAISE WARNING 'Failed to create assignment notification for conversation %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

-- 4 ----------------------------------------------------------
ALTER TABLE deals DROP CONSTRAINT IF EXISTS deals_conversation_id_fkey;
ALTER TABLE deals ADD CONSTRAINT deals_conversation_id_fkey
  FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_deals_conversation ON deals (conversation_id)
  WHERE conversation_id IS NOT NULL;
