-- ============================================================
-- 064_profile_email_and_tag_search.sql
--
-- 1. `profiles.email` was written once, at sign-up. After somebody
--    changed their address it kept the old one: the app showed it, and
--    "change password" signed in with it, so the current password was
--    always refused. Auth stays the source of truth; a trigger copies
--    the address over, and existing rows are corrected.
--
-- 2. Searching contacts with a tag selected now matches the way the
--    plain search does: `%` and `_` are ordinary characters, and a
--    number is found however it is typed ("+237 6 70 00" finds
--    "237670000000").
--
-- Works with older and newer versions of the app, so it can be applied
-- before or after a deploy. Idempotent — safe to run multiple times.
-- ============================================================

-- 1. Email
CREATE OR REPLACE FUNCTION public.sync_profile_email()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.profiles SET email = NEW.email WHERE user_id = NEW.id;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Never stop somebody from changing their address over a display copy.
  RAISE WARNING 'Failed to copy the new email of user %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.sync_profile_email() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.sync_profile_email() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_email_changed ON auth.users;
CREATE TRIGGER on_auth_user_email_changed
  AFTER UPDATE OF email ON auth.users
  FOR EACH ROW
  WHEN (NEW.email IS NOT NULL AND NEW.email IS DISTINCT FROM OLD.email)
  EXECUTE FUNCTION public.sync_profile_email();

UPDATE public.profiles p
SET email = u.email
FROM auth.users u
WHERE u.id = p.user_id
  AND u.email IS NOT NULL
  AND p.email IS DISTINCT FROM u.email;

-- 2. Contact search with a tag selected (same signature as 025)
CREATE OR REPLACE FUNCTION public.filter_contacts_by_tags(
  p_tag_ids UUID[],
  p_search TEXT DEFAULT NULL,
  p_limit INT DEFAULT 25,
  p_offset INT DEFAULT 0
)
RETURNS TABLE (contact contacts, total_count BIGINT)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH term AS (
    SELECT
      '%' || regexp_replace(p_search, '([\\%_])', '\\\1', 'g') || '%' AS pattern,
      CASE
        WHEN btrim(p_search) ~ '^[+0-9][0-9 ().-]*$'
          AND length(regexp_replace(p_search, '\D', '', 'g')) >= 3
        THEN '%' || regexp_replace(p_search, '\D', '', 'g') || '%'
      END AS digits
  ),
  matched AS (
    SELECT DISTINCT c.id, c.created_at
    FROM contacts c
    JOIN contact_tags ct ON ct.contact_id = c.id
    CROSS JOIN term
    WHERE ct.tag_id = ANY(p_tag_ids)
      AND (
        p_search IS NULL
        OR c.name ILIKE term.pattern
        OR c.phone ILIKE term.pattern
        OR c.email ILIKE term.pattern
        OR c.phone_normalized LIKE term.digits
      )
  ),
  page AS (
    SELECT id, count(*) OVER() AS total_count
    FROM matched
    ORDER BY created_at DESC, id
    LIMIT p_limit OFFSET p_offset
  )
  SELECT c AS contact, page.total_count
  FROM page
  JOIN contacts c ON c.id = page.id
  ORDER BY c.created_at DESC, c.id;
$$;

ALTER FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.filter_contacts_by_tags(UUID[], TEXT, INT, INT) TO authenticated, service_role;
