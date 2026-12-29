-- ============================================================
-- Atomic saves for automation steps and flow nodes.
--
-- Both editors saved by deleting every row and then inserting the new
-- set, as two requests. If the insert failed (one bad node, a dropped
-- connection) the automation or flow was left empty. Each function does
-- the replacement in one transaction.
--
-- Server-only: the API routes check the caller's role first, then call
-- these with the service role.
-- ============================================================

CREATE OR REPLACE FUNCTION public.replace_automation_steps(
  p_automation_id UUID,
  p_steps JSONB
) RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  -- Serialise concurrent saves of the same automation.
  PERFORM 1 FROM automations WHERE id = p_automation_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'automation not found';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM automation_steps s
    JOIN jsonb_array_elements(p_steps) e ON s.id = (e->>'id')::uuid
    WHERE s.automation_id <> p_automation_id
  ) THEN
    RAISE EXCEPTION 'step belongs to another automation';
  END IF;

  -- Surviving steps keep their id (they are updated, not re-created), so
  -- a parked wait still points at the condition it belongs to.
  DELETE FROM automation_steps
  WHERE automation_id = p_automation_id
    AND id NOT IN (
      SELECT (e->>'id')::uuid FROM jsonb_array_elements(p_steps) e
    );

  INSERT INTO automation_steps
    (id, automation_id, parent_step_id, branch, step_type, step_config, position)
  SELECT r.id, p_automation_id, r.parent_step_id, r.branch, r.step_type,
         COALESCE(r.step_config, '{}'::jsonb), r.position
  FROM jsonb_to_recordset(p_steps) AS r(
    id UUID,
    parent_step_id UUID,
    branch TEXT,
    step_type TEXT,
    step_config JSONB,
    position INTEGER
  )
  ON CONFLICT (id) DO UPDATE SET
    parent_step_id = EXCLUDED.parent_step_id,
    branch = EXCLUDED.branch,
    step_type = EXCLUDED.step_type,
    step_config = EXCLUDED.step_config,
    position = EXCLUDED.position;
END;
$$;

CREATE OR REPLACE FUNCTION public.replace_flow_nodes(
  p_flow_id UUID,
  p_nodes JSONB
) RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  PERFORM 1 FROM flows WHERE id = p_flow_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'flow not found';
  END IF;

  DELETE FROM flow_nodes WHERE flow_id = p_flow_id;

  INSERT INTO flow_nodes
    (flow_id, node_key, node_type, config, position_x, position_y)
  SELECT p_flow_id, r.node_key, r.node_type,
         COALESCE(r.config, '{}'::jsonb),
         COALESCE(round(r.position_x), 0)::int,
         COALESCE(round(r.position_y), 0)::int
  FROM jsonb_to_recordset(p_nodes) AS r(
    node_key TEXT,
    node_type TEXT,
    config JSONB,
    position_x NUMERIC,
    position_y NUMERIC
  );
END;
$$;

REVOKE ALL ON FUNCTION public.replace_automation_steps(UUID, JSONB)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.replace_flow_nodes(UUID, JSONB)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.replace_automation_steps(UUID, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.replace_flow_nodes(UUID, JSONB) TO service_role;
