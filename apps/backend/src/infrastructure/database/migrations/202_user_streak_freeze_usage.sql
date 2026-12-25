-- Monthly quota ledger for streak freeze consumption (forward-only).
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.user_streak_freeze_usage (
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  month_start DATE NOT NULL CHECK (EXTRACT(DAY FROM month_start) = 1),
  used_count SMALLINT NOT NULL CHECK (used_count BETWEEN 1 AND 2),
  PRIMARY KEY (user_id, month_start)
);

ALTER TABLE public.user_streak_freeze_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_streak_freeze_usage FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public.user_streak_freeze_usage FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON public.user_streak_freeze_usage FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trstprep_app') THEN
    -- Restrict direct API roles: server-side authenticated API owns the quota,
    -- and the app role can access only the requesting user's row.
    REVOKE ALL ON public.user_streak_freeze_usage FROM trstprep_app;
    GRANT SELECT, INSERT, UPDATE ON public.user_streak_freeze_usage TO trstprep_app;
    DROP POLICY IF EXISTS user_streak_freeze_usage_owner ON public.user_streak_freeze_usage;
    CREATE POLICY user_streak_freeze_usage_owner
      ON public.user_streak_freeze_usage FOR ALL TO trstprep_app
      USING (user_id = (SELECT public.current_user_id_setting()))
      WITH CHECK (user_id = (SELECT public.current_user_id_setting()));
  END IF;
END $$;
