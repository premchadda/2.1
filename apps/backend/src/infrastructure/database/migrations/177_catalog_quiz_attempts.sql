SET LOCAL lock_timeout = '5s';

CREATE TABLE public.catalog_quiz_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_id integer REFERENCES public.quizzes(id) ON DELETE SET NULL,
  user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  quiz_snapshot jsonb NOT NULL,
  questions jsonb NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  deadline_at timestamptz NOT NULL,
  submitted_at timestamptz,
  expired_at timestamptz,
  result jsonb,
  CONSTRAINT catalog_quiz_attempt_submission CHECK ((submitted_at IS NULL) = (result IS NULL))
);

CREATE UNIQUE INDEX catalog_quiz_attempts_one_open
  ON public.catalog_quiz_attempts (user_id, quiz_id)
  WHERE submitted_at IS NULL AND expired_at IS NULL;

CREATE INDEX catalog_quiz_attempts_results
  ON public.catalog_quiz_attempts (submitted_at DESC, id DESC)
  WHERE submitted_at IS NOT NULL;

ALTER TABLE public.catalog_quiz_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.catalog_quiz_attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.catalog_quiz_attempts TO trstprep_app;

CREATE POLICY catalog_quiz_attempt_owner_or_admin ON public.catalog_quiz_attempts
  FOR ALL TO trstprep_app
  USING (
    user_id::text = current_setting('app.current_user_id', true)
    OR current_setting('app.is_admin', true) = 'true'
  )
  WITH CHECK (
    user_id::text = current_setting('app.current_user_id', true)
    OR current_setting('app.is_admin', true) = 'true'
  );
