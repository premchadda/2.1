-- Simple (non-stemming) FTS is used for Hindi/Hinglish and English fallback.
-- Existing English GIN remains unchanged. The runner detects CONCURRENTLY
-- and executes each top-level statement with its session lock_timeout; do
-- not wrap this migration in BEGIN/COMMIT.
--
-- The new, migration-owned index name is safe to rebuild on an interrupted
-- retry: PostgreSQL can leave an INVALID index after a failed concurrent
-- build, and CREATE ... IF NOT EXISTS alone would silently accept it.
-- Bound the lock explicitly as well as the runner's session guard.
SET lock_timeout = '5s';
DROP INDEX CONCURRENTLY IF EXISTS public.idx_search_text_fts_simple;
CREATE INDEX CONCURRENTLY idx_search_text_fts_simple
  ON public.question_search_index
  USING gin (to_tsvector('pg_catalog.simple'::regconfig, COALESCE(search_text, ''::text)));

-- Existing RLS on the raw index only admits service_role. Permit backend
-- SELECT under the restricted app role without granting anon/authenticated
-- raw-index access or adding any write policy. A boolean definer helper
-- must see placement history even if caller RLS hides a retired Pro/live
-- placement; row_security=off fails closed if its owner lacks that access.
-- Creation, EXECUTE revocation, and policy installation are atomic in this DO.
DO $migration$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'trstprep_app') THEN
    RETURN;
  END IF;

  EXECUTE $ddl$
    CREATE OR REPLACE FUNCTION public.can_read_question_search(p_question_id bigint)
      RETURNS boolean
      LANGUAGE sql
      STABLE
      SECURITY DEFINER
      SET search_path = pg_catalog, pg_temp
      SET row_security = off
    AS $function$
      SELECT EXISTS (
        SELECT 1
        FROM public.questions q
        JOIN public.users u ON u.id = public.current_user_id_setting()
        WHERE q.id = p_question_id
          AND q.is_active IS TRUE
          AND q.is_deleted IS NOT TRUE
          AND u.is_active IS TRUE
          AND u.is_deleted IS NOT TRUE
          AND (
            (
              u.role = 'admin'
              AND COALESCE(public.current_is_admin(), false)
            )
            OR (
              (q.is_practice IS TRUE OR q.tags @> ARRAY['practice']::text[]
                OR LOWER(COALESCE(q.category, '')) = 'practice')
              -- Untested bank content is discoverable; placements exclusively
              -- in inactive, deleted, draft/review tests are not.
              AND (
                NOT EXISTS (
                  SELECT 1 FROM public.test_questions link
                  WHERE link.question_id = q.id
                    AND COALESCE(link.is_active, true)
                    AND NOT COALESCE(link.is_deleted, false)
                )
                OR EXISTS (
                  SELECT 1 FROM public.test_questions link
                  JOIN public.tests t ON t.id = link.test_id
                  WHERE link.question_id = q.id
                    AND COALESCE(link.is_active, true)
                    AND NOT COALESCE(link.is_deleted, false)
                    AND t.is_deleted IS NOT TRUE AND t.is_active IS NOT FALSE
                    AND (t.status IS NULL OR LOWER(t.status) IN ('active', 'published'))
                )
              )
              AND NOT EXISTS (
                SELECT 1 FROM public.test_questions link
                JOIN public.tests t ON t.id = link.test_id
                WHERE link.question_id = q.id
                  AND t.is_deleted IS NOT TRUE
                  AND (t.is_live IS TRUE OR t.type IN ('live', 'live-tests')
                       OR t.test_type IN ('live', 'live-tests'))
                  AND (t.end_time IS NULL OR t.end_time > NOW())
              )
              AND (
                -- The persisted plan window is the same canonical entitlement
                -- checked by TestPolicyEngine. The route also enforces that
                -- user's resolved entitlement before returning a safe projection.
                (
                  (COALESCE(u.pro_expiry, u.pro_pass_expiry AT TIME ZONE 'UTC') IS NULL
                    OR COALESCE(u.pro_expiry, u.pro_pass_expiry AT TIME ZONE 'UTC') > NOW())
                  AND CASE
                    WHEN LOWER(COALESCE(u.pass_type, '')) LIKE '%yearly%'
                      OR LOWER(COALESCE(u.pass_type, '')) LIKE '%monthly%'
                      OR LOWER(COALESCE(u.pass_type, '')) IN ('pro', 'pro_quarterly', 'quarterly', 'pro_lifetime')
                      THEN true
                    WHEN LOWER(COALESCE(u.pass_type, '')) LIKE '%series%' THEN false
                    ELSE u.is_pro_user IS TRUE
                  END
                )
                OR (
                  NOT (COALESCE(q.tags, ARRAY[]::text[]) @> ARRAY['pro']::text[])
                  AND LOWER(COALESCE(q.source_config->>'isPro', 'false')) <> 'true'
                  AND NOT EXISTS (
                    SELECT 1 FROM public.test_questions link
                    JOIN public.tests t ON t.id = link.test_id
                    WHERE link.question_id = q.id
                      AND (
                        t.is_pro IS TRUE
                        OR to_jsonb(t)->>'is_pro_pass' = 'true'
                        OR LOWER(COALESCE(to_jsonb(t)->>'access_type', '')) = 'pro'
                        OR LOWER(COALESCE(t.type, '')) = 'pro'
                        OR LOWER(COALESCE(t.test_type, '')) = 'pro'
                        OR CASE WHEN (to_jsonb(t)->>'price') ~ '^[0-9]+([.][0-9]+)?$'
                           THEN (to_jsonb(t)->>'price')::numeric > 0 ELSE false END
                      )
                  )
                  AND NOT EXISTS (
                    SELECT 1 FROM public.study_materials sm
                    WHERE sm.id = q.study_material_id AND sm.is_pro IS TRUE
                  )
                )
              )
            )
          )
      );
    $function$;
  $ddl$;

  REVOKE ALL ON FUNCTION public.can_read_question_search(bigint) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.can_read_question_search(bigint) FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.can_read_question_search(bigint) FROM authenticated;
  END IF;
  GRANT EXECUTE ON FUNCTION public.can_read_question_search(bigint) TO trstprep_app;
  GRANT SELECT ON public.question_search_index TO trstprep_app;

  ALTER TABLE public.question_search_index ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS question_search_backend_read ON public.question_search_index;
  CREATE POLICY question_search_backend_read
    ON public.question_search_index FOR SELECT TO trstprep_app
    USING (public.can_read_question_search(question_id));
END;
$migration$;
