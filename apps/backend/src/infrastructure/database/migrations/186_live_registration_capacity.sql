-- Add live-session fields used by the existing API without replacing any session.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.live_tests
  ADD COLUMN IF NOT EXISTS registration_open boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS max_participants integer NOT NULL DEFAULT 50000,
  ADD COLUMN IF NOT EXISTS chat_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_all_india_mock boolean NOT NULL DEFAULT false;

CREATE SCHEMA IF NOT EXISTS trstprep_internal;
REVOKE ALL ON SCHEMA trstprep_internal FROM PUBLIC;

-- Enrollment requires a global count, even when the optional application role
-- can only see the calling learner's attempts. Return capacity only, never
-- identity or score rows. The caller serializes allocation on the session's
-- transaction advisory lock before issuing this SELECT.
CREATE OR REPLACE FUNCTION trstprep_internal.live_registration_has_capacity(
  session_id integer
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
SET row_security = off
AS $$
  SELECT COALESCE((
    SELECT GREATEST(COALESCE(lt.max_participants, 50000), 0) > (
      SELECT count(*)
      FROM public.attempts a
      WHERE a.test_id = lt.test_id AND a.is_active = true
        AND NOT COALESCE(a.is_deleted, false)
        AND ((a.metadata->>'liveSessionId') IS NULL OR (a.metadata->>'liveSessionId') = lt.id::text)
    )
    FROM public.live_tests lt
    WHERE lt.id = session_id AND lt.is_active = true
      AND NOT COALESCE(lt.is_deleted, false)
      AND (
        (session_user <> 'trstprep_app' AND current_setting('role', true) <> 'trstprep_app')
        OR public.current_user_id_setting() IS NOT NULL
      )
  ), false);
$$;

REVOKE ALL ON FUNCTION trstprep_internal.live_registration_has_capacity(integer) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trstprep_app') THEN
    GRANT USAGE ON SCHEMA trstprep_internal TO trstprep_app;
    GRANT EXECUTE ON FUNCTION trstprep_internal.live_registration_has_capacity(integer) TO trstprep_app;
  END IF;
END $$;
