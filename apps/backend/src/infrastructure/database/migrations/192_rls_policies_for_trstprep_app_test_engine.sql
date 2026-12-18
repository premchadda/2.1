-- Add least-privilege RLS policies for runtime role trstprep_app on core
-- test-engine tables so DATABASE_APP_URL (RLS-enforced) can read published
-- revisions/questions/passages, backfill missing published baseline revisions,
-- persist attempt passage snapshots/events/results, and keep admin mutations
-- strictly gated by current_is_admin().
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. test_revisions: learners read published/superseded revisions (pinned
-- attempts survive later publishes). Lazy baseline backfill may INSERT a
-- published revision ONLY for an already-published test; UPDATE/DELETE stay
-- admin-only.
DROP POLICY IF EXISTS test_revisions_api_select ON public.test_revisions;
CREATE POLICY test_revisions_api_select ON public.test_revisions
  FOR SELECT TO trstprep_app
  USING (
    (SELECT current_is_admin()) = true
    OR status IN ('published', 'superseded')
  );

DROP POLICY IF EXISTS test_revisions_api_insert_backfill ON public.test_revisions;
CREATE POLICY test_revisions_api_insert_backfill ON public.test_revisions
  FOR INSERT TO trstprep_app
  WITH CHECK (
    (SELECT current_is_admin()) = true
    OR (
      status = 'published'
      AND EXISTS (
        SELECT 1 FROM public.tests t
        WHERE t.id = test_revisions.test_id
          AND LOWER(COALESCE(t.status, '')) = 'published'
      )
    )
  );

DROP POLICY IF EXISTS test_revisions_api_update_admin ON public.test_revisions;
CREATE POLICY test_revisions_api_update_admin ON public.test_revisions
  FOR UPDATE TO trstprep_app
  USING ((SELECT current_is_admin()) = true)
  WITH CHECK ((SELECT current_is_admin()) = true);

DROP POLICY IF EXISTS test_revisions_api_delete_admin ON public.test_revisions;
CREATE POLICY test_revisions_api_delete_admin ON public.test_revisions
  FOR DELETE TO trstprep_app
  USING ((SELECT current_is_admin()) = true);

-- 2. attempt_passage_snapshots: own-attempt SELECT/INSERT (matches migration 164).
DROP POLICY IF EXISTS attempt_passage_snapshots_api_select_own ON public.attempt_passage_snapshots;
CREATE POLICY attempt_passage_snapshots_api_select_own ON public.attempt_passage_snapshots
  FOR SELECT TO trstprep_app
  USING (
    (SELECT current_is_admin()) = true
    OR EXISTS (
      SELECT 1 FROM public.attempts a
      WHERE a.id = attempt_passage_snapshots.attempt_id
        AND a.user_id = (SELECT current_user_id_setting())
    )
  );

DROP POLICY IF EXISTS attempt_passage_snapshots_api_insert_own ON public.attempt_passage_snapshots;
CREATE POLICY attempt_passage_snapshots_api_insert_own ON public.attempt_passage_snapshots
  FOR INSERT TO trstprep_app
  WITH CHECK (
    (SELECT current_is_admin()) = true
    OR EXISTS (
      SELECT 1 FROM public.attempts a
      WHERE a.id = attempt_passage_snapshots.attempt_id
        AND a.user_id = (SELECT current_user_id_setting())
    )
  );

DROP POLICY IF EXISTS attempt_passage_snapshots_api_admin ON public.attempt_passage_snapshots;
CREATE POLICY attempt_passage_snapshots_api_admin ON public.attempt_passage_snapshots
  FOR ALL TO trstprep_app
  USING ((SELECT current_is_admin()) = true)
  WITH CHECK ((SELECT current_is_admin()) = true);

-- 3. test_questions: active non-deleted placements readable for published/live
-- tests; full access for admins.
DROP POLICY IF EXISTS test_questions_api_select ON public.test_questions;
CREATE POLICY test_questions_api_select ON public.test_questions
  FOR SELECT TO trstprep_app
  USING (
    (SELECT current_is_admin()) = true
    OR (
      COALESCE(is_active, true)
      AND COALESCE(is_deleted, false) = false
      AND EXISTS (
        SELECT 1 FROM public.tests t
        WHERE t.id = test_questions.test_id
          AND LOWER(COALESCE(t.status, 'published')) IN ('published', 'active', 'scheduled', 'live')
      )
    )
  );

DROP POLICY IF EXISTS test_questions_api_write_admin ON public.test_questions;
CREATE POLICY test_questions_api_write_admin ON public.test_questions
  FOR ALL TO trstprep_app
  USING ((SELECT current_is_admin()) = true)
  WITH CHECK ((SELECT current_is_admin()) = true);

-- 4. questions: active non-deleted rows readable; full access for admins.
DROP POLICY IF EXISTS questions_api_select ON public.questions;
CREATE POLICY questions_api_select ON public.questions
  FOR SELECT TO trstprep_app
  USING (
    (SELECT current_is_admin()) = true
    OR (COALESCE(is_active, true) AND COALESCE(is_deleted, false) = false)
  );

DROP POLICY IF EXISTS questions_api_write_admin ON public.questions;
CREATE POLICY questions_api_write_admin ON public.questions
  FOR ALL TO trstprep_app
  USING ((SELECT current_is_admin()) = true)
  WITH CHECK ((SELECT current_is_admin()) = true);

-- 5. passages: active non-deleted rows readable; full access for admins.
DROP POLICY IF EXISTS passages_api_select ON public.passages;
CREATE POLICY passages_api_select ON public.passages
  FOR SELECT TO trstprep_app
  USING (
    (SELECT current_is_admin()) = true
    OR (COALESCE(is_active, true) AND COALESCE(is_deleted, false) = false)
  );

DROP POLICY IF EXISTS passages_api_write_admin ON public.passages;
CREATE POLICY passages_api_write_admin ON public.passages
  FOR ALL TO trstprep_app
  USING ((SELECT current_is_admin()) = true)
  WITH CHECK ((SELECT current_is_admin()) = true);

-- 6. results: own-user SELECT/INSERT/UPDATE; admin full access.
DROP POLICY IF EXISTS results_api_select_own ON public.results;
CREATE POLICY results_api_select_own ON public.results
  FOR SELECT TO trstprep_app
  USING (
    (SELECT current_is_admin()) = true
    OR user_id = (SELECT current_user_id_setting())
  );

DROP POLICY IF EXISTS results_api_insert_own ON public.results;
CREATE POLICY results_api_insert_own ON public.results
  FOR INSERT TO trstprep_app
  WITH CHECK (
    (SELECT current_is_admin()) = true
    OR user_id = (SELECT current_user_id_setting())
  );

DROP POLICY IF EXISTS results_api_update_own ON public.results;
CREATE POLICY results_api_update_own ON public.results
  FOR UPDATE TO trstprep_app
  USING (
    (SELECT current_is_admin()) = true
    OR user_id = (SELECT current_user_id_setting())
  )
  WITH CHECK (
    (SELECT current_is_admin()) = true
    OR user_id = (SELECT current_user_id_setting())
  );

DROP POLICY IF EXISTS results_api_delete_admin ON public.results;
CREATE POLICY results_api_delete_admin ON public.results
  FOR DELETE TO trstprep_app
  USING ((SELECT current_is_admin()) = true);

-- 7. attempt_events: own-attempt SELECT/INSERT; admin full access.
DROP POLICY IF EXISTS attempt_events_api_select_own ON public.attempt_events;
CREATE POLICY attempt_events_api_select_own ON public.attempt_events
  FOR SELECT TO trstprep_app
  USING (
    (SELECT current_is_admin()) = true
    OR EXISTS (
      SELECT 1 FROM public.attempts a
      WHERE a.id = attempt_events.attempt_id
        AND a.user_id = (SELECT current_user_id_setting())
    )
  );

DROP POLICY IF EXISTS attempt_events_api_insert_own ON public.attempt_events;
CREATE POLICY attempt_events_api_insert_own ON public.attempt_events
  FOR INSERT TO trstprep_app
  WITH CHECK (
    (SELECT current_is_admin()) = true
    OR EXISTS (
      SELECT 1 FROM public.attempts a
      WHERE a.id = attempt_events.attempt_id
        AND a.user_id = (SELECT current_user_id_setting())
    )
  );

DROP POLICY IF EXISTS attempt_events_api_admin ON public.attempt_events;
CREATE POLICY attempt_events_api_admin ON public.attempt_events
  FOR ALL TO trstprep_app
  USING ((SELECT current_is_admin()) = true)
  WITH CHECK ((SELECT current_is_admin()) = true);

COMMIT;
