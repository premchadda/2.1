-- Migration 197: Add trstprep_app RLS policies for 16 tables that only had authenticated/anon policies
--
-- Findings (live DB audit):
--   When DATABASE_APP_URL is active, the backend connects as `trstprep_app`, which is
--   NOT a member of `authenticated` or `anon`. Sixteen RLS-enabled tables had policies
--   only for `authenticated`/`anon` and zero policies for `trstprep_app` or `public`,
--   causing queries to silently return 0 rows (e.g. `enrollments` returning [] and
--   falling back to stale `users.enrolled_series`, hiding active enrollments 1 & 4
--   for admin@trstprep.com).
--
-- Matches existing repository policy conventions (`attempts_self_guc`,
-- `attempt_events_api_*`, `faqs_api_public_select`, `results_api_*`):
--   * Scalar subqueries `(SELECT current_user_id_setting())` and
--     `(SELECT current_is_admin())` for initPlan caching.
--   * Strict owner scoping on user-owned tables; `subscriptions` keeps
--     owner SELECT + admin-only writes.
--   * Public active/non-deleted SELECT + admin-only writes on catalog tables.
--   * Idempotent (`DROP POLICY IF EXISTS` before `CREATE POLICY`).
--
-- Note: migrationRunner wraps this file in its own transaction.

SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trstprep_app') THEN
    RAISE NOTICE '197: role trstprep_app does not exist — skipping policy creation';
    RETURN;
  END IF;

  -- =========================================================================
  -- A. User-owned tables (owner OR admin)
  -- =========================================================================

  -- 1. enrollments
  DROP POLICY IF EXISTS enrollments_api_owner_or_admin ON public.enrollments;
  CREATE POLICY enrollments_api_owner_or_admin
    ON public.enrollments
    FOR ALL
    TO trstprep_app
    USING (
      user_id = (SELECT public.current_user_id_setting())
      OR ((SELECT public.current_is_admin()) = true)
    )
    WITH CHECK (
      user_id = (SELECT public.current_user_id_setting())
      OR ((SELECT public.current_is_admin()) = true)
    );

  -- 2. notifications
  DROP POLICY IF EXISTS notifications_api_owner_or_admin ON public.notifications;
  CREATE POLICY notifications_api_owner_or_admin
    ON public.notifications
    FOR ALL
    TO trstprep_app
    USING (
      user_id = (SELECT public.current_user_id_setting())
      OR ((SELECT public.current_is_admin()) = true)
    )
    WITH CHECK (
      user_id = (SELECT public.current_user_id_setting())
      OR ((SELECT public.current_is_admin()) = true)
    );

  -- 3. question_attempts (ownership via parent attempts.user_id)
  DROP POLICY IF EXISTS question_attempts_api_owner_or_admin ON public.question_attempts;
  CREATE POLICY question_attempts_api_owner_or_admin
    ON public.question_attempts
    FOR ALL
    TO trstprep_app
    USING (
      ((SELECT public.current_is_admin()) = true)
      OR EXISTS (
        SELECT 1
          FROM public.attempts a
         WHERE a.id = question_attempts.attempt_id
           AND a.user_id = (SELECT public.current_user_id_setting())
      )
    )
    WITH CHECK (
      ((SELECT public.current_is_admin()) = true)
      OR EXISTS (
        SELECT 1
          FROM public.attempts a
         WHERE a.id = question_attempts.attempt_id
           AND a.user_id = (SELECT public.current_user_id_setting())
      )
    );

  -- 4. revision_queue
  DROP POLICY IF EXISTS revision_queue_api_owner_or_admin ON public.revision_queue;
  CREATE POLICY revision_queue_api_owner_or_admin
    ON public.revision_queue
    FOR ALL
    TO trstprep_app
    USING (
      user_id = (SELECT public.current_user_id_setting())
      OR ((SELECT public.current_is_admin()) = true)
    )
    WITH CHECK (
      user_id = (SELECT public.current_user_id_setting())
      OR ((SELECT public.current_is_admin()) = true)
    );

  -- 5. study_streaks
  DROP POLICY IF EXISTS study_streaks_api_owner_or_admin ON public.study_streaks;
  CREATE POLICY study_streaks_api_owner_or_admin
    ON public.study_streaks
    FOR ALL
    TO trstprep_app
    USING (
      user_id = (SELECT public.current_user_id_setting())
      OR ((SELECT public.current_is_admin()) = true)
    )
    WITH CHECK (
      user_id = (SELECT public.current_user_id_setting())
      OR ((SELECT public.current_is_admin()) = true)
    );

  -- 6. subscriptions (owner SELECT only; writes restricted to admin)
  DROP POLICY IF EXISTS subscriptions_api_select_own ON public.subscriptions;
  CREATE POLICY subscriptions_api_select_own
    ON public.subscriptions
    FOR SELECT
    TO trstprep_app
    USING (
      user_id = (SELECT public.current_user_id_setting())
      OR ((SELECT public.current_is_admin()) = true)
    );

  DROP POLICY IF EXISTS subscriptions_api_admin_write ON public.subscriptions;
  CREATE POLICY subscriptions_api_admin_write
    ON public.subscriptions
    FOR ALL
    TO trstprep_app
    USING ((SELECT public.current_is_admin()) = true)
    WITH CHECK ((SELECT public.current_is_admin()) = true);

  -- 7. user_topic_stats
  DROP POLICY IF EXISTS user_topic_stats_api_owner_or_admin ON public.user_topic_stats;
  CREATE POLICY user_topic_stats_api_owner_or_admin
    ON public.user_topic_stats
    FOR ALL
    TO trstprep_app
    USING (
      user_id = (SELECT public.current_user_id_setting())
      OR ((SELECT public.current_is_admin()) = true)
    )
    WITH CHECK (
      user_id = (SELECT public.current_user_id_setting())
      OR ((SELECT public.current_is_admin()) = true)
    );

  -- 8. wrong_questions
  DROP POLICY IF EXISTS wrong_questions_api_owner_or_admin ON public.wrong_questions;
  CREATE POLICY wrong_questions_api_owner_or_admin
    ON public.wrong_questions
    FOR ALL
    TO trstprep_app
    USING (
      user_id = (SELECT public.current_user_id_setting())
      OR ((SELECT public.current_is_admin()) = true)
    )
    WITH CHECK (
      user_id = (SELECT public.current_user_id_setting())
      OR ((SELECT public.current_is_admin()) = true)
    );

  -- =========================================================================
  -- B. Catalog / content tables (active public SELECT + admin write)
  -- =========================================================================

  -- 9. concepts
  DROP POLICY IF EXISTS concepts_api_public_select ON public.concepts;
  CREATE POLICY concepts_api_public_select
    ON public.concepts
    FOR SELECT
    TO trstprep_app
    USING (
      (is_active = true AND COALESCE(is_deleted, false) = false)
      OR ((SELECT public.current_is_admin()) = true)
    );
  DROP POLICY IF EXISTS concepts_api_admin_write ON public.concepts;
  CREATE POLICY concepts_api_admin_write
    ON public.concepts
    FOR ALL
    TO trstprep_app
    USING ((SELECT public.current_is_admin()) = true)
    WITH CHECK ((SELECT public.current_is_admin()) = true);

  -- 10. exam_static_content
  DROP POLICY IF EXISTS exam_static_content_api_public_select ON public.exam_static_content;
  CREATE POLICY exam_static_content_api_public_select
    ON public.exam_static_content
    FOR SELECT
    TO trstprep_app
    USING (
      (is_active = true AND COALESCE(is_deleted, false) = false)
      OR ((SELECT public.current_is_admin()) = true)
    );
  DROP POLICY IF EXISTS exam_static_content_api_admin_write ON public.exam_static_content;
  CREATE POLICY exam_static_content_api_admin_write
    ON public.exam_static_content
    FOR ALL
    TO trstprep_app
    USING ((SELECT public.current_is_admin()) = true)
    WITH CHECK ((SELECT public.current_is_admin()) = true);

  -- 11. question_patterns
  DROP POLICY IF EXISTS question_patterns_api_public_select ON public.question_patterns;
  CREATE POLICY question_patterns_api_public_select
    ON public.question_patterns
    FOR SELECT
    TO trstprep_app
    USING (
      (is_active = true AND COALESCE(is_deleted, false) = false)
      OR ((SELECT public.current_is_admin()) = true)
    );
  DROP POLICY IF EXISTS question_patterns_api_admin_write ON public.question_patterns;
  CREATE POLICY question_patterns_api_admin_write
    ON public.question_patterns
    FOR ALL
    TO trstprep_app
    USING ((SELECT public.current_is_admin()) = true)
    WITH CHECK ((SELECT public.current_is_admin()) = true);

  -- 12. quizzes
  DROP POLICY IF EXISTS quizzes_api_public_select ON public.quizzes;
  CREATE POLICY quizzes_api_public_select
    ON public.quizzes
    FOR SELECT
    TO trstprep_app
    USING (
      (is_active = true AND COALESCE(is_deleted, false) = false)
      OR ((SELECT public.current_is_admin()) = true)
    );
  DROP POLICY IF EXISTS quizzes_api_admin_write ON public.quizzes;
  CREATE POLICY quizzes_api_admin_write
    ON public.quizzes
    FOR ALL
    TO trstprep_app
    USING ((SELECT public.current_is_admin()) = true)
    WITH CHECK ((SELECT public.current_is_admin()) = true);

  -- 13. subject_units
  DROP POLICY IF EXISTS subject_units_api_public_select ON public.subject_units;
  CREATE POLICY subject_units_api_public_select
    ON public.subject_units
    FOR SELECT
    TO trstprep_app
    USING (
      (is_active = true AND COALESCE(is_deleted, false) = false)
      OR ((SELECT public.current_is_admin()) = true)
    );
  DROP POLICY IF EXISTS subject_units_api_admin_write ON public.subject_units;
  CREATE POLICY subject_units_api_admin_write
    ON public.subject_units
    FOR ALL
    TO trstprep_app
    USING ((SELECT public.current_is_admin()) = true)
    WITH CHECK ((SELECT public.current_is_admin()) = true);

  -- 14. tag_configs
  DROP POLICY IF EXISTS tag_configs_api_public_select ON public.tag_configs;
  CREATE POLICY tag_configs_api_public_select
    ON public.tag_configs
    FOR SELECT
    TO trstprep_app
    USING (
      (is_active = true AND COALESCE(is_deleted, false) = false)
      OR ((SELECT public.current_is_admin()) = true)
    );
  DROP POLICY IF EXISTS tag_configs_api_admin_write ON public.tag_configs;
  CREATE POLICY tag_configs_api_admin_write
    ON public.tag_configs
    FOR ALL
    TO trstprep_app
    USING ((SELECT public.current_is_admin()) = true)
    WITH CHECK ((SELECT public.current_is_admin()) = true);

  -- 15. topic_analytics
  DROP POLICY IF EXISTS topic_analytics_api_public_select ON public.topic_analytics;
  CREATE POLICY topic_analytics_api_public_select
    ON public.topic_analytics
    FOR SELECT
    TO trstprep_app
    USING (
      (is_active = true AND COALESCE(is_deleted, false) = false)
      OR ((SELECT public.current_is_admin()) = true)
    );
  DROP POLICY IF EXISTS topic_analytics_api_admin_write ON public.topic_analytics;
  CREATE POLICY topic_analytics_api_admin_write
    ON public.topic_analytics
    FOR ALL
    TO trstprep_app
    USING ((SELECT public.current_is_admin()) = true)
    WITH CHECK ((SELECT public.current_is_admin()) = true);

  -- 16. ui_tag_configs
  DROP POLICY IF EXISTS ui_tag_configs_api_public_select ON public.ui_tag_configs;
  CREATE POLICY ui_tag_configs_api_public_select
    ON public.ui_tag_configs
    FOR SELECT
    TO trstprep_app
    USING (
      (is_active = true AND COALESCE(is_deleted, false) = false)
      OR ((SELECT public.current_is_admin()) = true)
    );
  DROP POLICY IF EXISTS ui_tag_configs_api_admin_write ON public.ui_tag_configs;
  CREATE POLICY ui_tag_configs_api_admin_write
    ON public.ui_tag_configs
    FOR ALL
    TO trstprep_app
    USING ((SELECT public.current_is_admin()) = true)
    WITH CHECK ((SELECT public.current_is_admin()) = true);
END $$;
