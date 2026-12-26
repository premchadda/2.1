-- Partial/expression indexes and narrow SECURITY DEFINER helpers eliminating
-- full 96 MB sequential scans on public.questions under trstprep_app RLS.
--
-- Why the helpers are required:
--   Postgres treats text lower() and text[] @> as non-leakproof, so under
--   trstprep_app's RLS policy (questions_api_select) it refuses to use
--   idx_questions_tags_gin, idx_questions_practice_category_lower, or an
--   index-only scan on idx_questions_public_active_count.
--   Following migrations 204/206 and public.count_active_learners(), these
--   helpers return only a single public aggregate integer or candidate IDs;
--   callers still enforce all filters and RLS policies under trstprep_app.
--
-- Note: Deliberately omits BEGIN/COMMIT so concurrent runners can execute
-- CREATE INDEX CONCURRENTLY when desired; safe with standard runners as well.

SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS idx_questions_practice_category_lower
  ON public.questions ((LOWER(COALESCE(category, ''))))
  WHERE is_active = true
    AND (is_deleted = false OR is_deleted IS NULL);

CREATE INDEX IF NOT EXISTS idx_questions_public_active_count
  ON public.questions (id)
  WHERE is_active = true
    AND status = 'active'
    AND NOT COALESCE(is_deleted, false);

CREATE OR REPLACE FUNCTION public.count_public_active_questions()
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
AS $function$
  SELECT COUNT(*)::int
  FROM public.questions
  WHERE is_active = true
    AND status = 'active'
    AND NOT COALESCE(is_deleted, false);
$function$;

REVOKE ALL ON FUNCTION public.count_public_active_questions()
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.count_public_active_questions() TO trstprep_app;

CREATE OR REPLACE FUNCTION public.practice_eligible_question_ids()
RETURNS TABLE(id bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
AS $function$
  SELECT q.id::bigint
  FROM public.questions q
  WHERE q.is_active = true
    AND (q.is_deleted = false OR q.is_deleted IS NULL)
    AND (
      q.is_practice = true
      OR q.tags @> ARRAY['practice']::text[]
      OR LOWER(COALESCE(q.category, '')) = 'practice'
    );
$function$;

REVOKE ALL ON FUNCTION public.practice_eligible_question_ids()
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.practice_eligible_question_ids() TO trstprep_app;
