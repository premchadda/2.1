-- Migration 194: Least-privilege public read RLS policies for runtime role trstprep_app
--
-- Fixes public API endpoints returning 0 rows when running as trstprep_app (DATABASE_APP_URL)
-- without exposing raw `users` PII rows to unauthenticated callers:
--   1. faqs: SELECT active, non-deleted rows
--   2. testimonials: SELECT active, non-deleted rows
--   3. doubts: SELECT active, non-deleted rows
--   4. public.count_active_learners(): SECURITY DEFINER aggregate count (no raw users policy)
--
-- Idempotent: safe to re-run. Does not execute destructively.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. SECURITY DEFINER aggregate for public learner count (never exposes users rows)
CREATE OR REPLACE FUNCTION public.count_active_learners()
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COUNT(*)::int
  FROM public.users
  WHERE COALESCE(is_active, true) = true
    AND COALESCE(is_deleted, false) = false
    AND role = 'user';
$$;

REVOKE ALL ON FUNCTION public.count_active_learners() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trstprep_app') THEN
    GRANT EXECUTE ON FUNCTION public.count_active_learners() TO trstprep_app;

    -- 2. faqs: public SELECT for active, non-deleted FAQs
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'faqs'
        AND policyname = 'faqs_api_public_select'
    ) THEN
      CREATE POLICY faqs_api_public_select ON public.faqs
        FOR SELECT TO trstprep_app
        USING (is_active = true AND COALESCE(is_deleted, false) = false);
    END IF;

    -- 3. testimonials: public SELECT for active, non-deleted testimonials
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'testimonials'
        AND policyname = 'testimonials_api_public_select'
    ) THEN
      CREATE POLICY testimonials_api_public_select ON public.testimonials
        FOR SELECT TO trstprep_app
        USING (is_active = true AND COALESCE(is_deleted, false) = false);
    END IF;

    -- 4. doubts: public SELECT only for active, non-deleted doubts
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'doubts'
        AND policyname = 'doubts_api_public_select'
    ) THEN
      CREATE POLICY doubts_api_public_select ON public.doubts
        FOR SELECT TO trstprep_app
        USING (is_active = true AND COALESCE(is_deleted, false) = false);
    END IF;
  END IF;
END $$;

COMMIT;
