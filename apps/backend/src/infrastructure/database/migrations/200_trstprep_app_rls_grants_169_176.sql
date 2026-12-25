-- Migration 200: Complete RLS enablement, privilege revocations, trstprep_app
-- grants, and least-privilege policies for tables introduced in migrations
-- 169–176.
--
-- Audit summary (169–176):
--   * 169: official_question_occurrences, question_families, question_variants,
--          official_question_occurrence_revisions had SELECT, INSERT only
--          (add UPDATE, DELETE grants for trstprep_app; preserve question_identity_admin).
--   * 170: quiz_questions is already complete.
--   * 172: passage_versions had 0 RLS/grants/policies;
--          attempt_passage_snapshots had 192 policies but lacked ENABLE RLS & GRANTs.
--   * 174: stage_config_versions had 0 RLS/grants/policies.
--   * 175: passage_blanks had 0 RLS/grants/policies.
--   * 176: test_revisions had 192 policies but lacked ENABLE RLS & GRANTs;
--          stage_syllabi & category_templates had 0 RLS/grants/policies.
--
-- Strictly additive & idempotent. Safe to re-run.
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
  tbl TEXT;
  direct_role TEXT;
  seq_name TEXT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trstprep_app') THEN
    RAISE NOTICE '200: role trstprep_app does not exist — skipping grants/policies';
    RETURN;
  END IF;

  -- =========================================================================
  -- 1. Migration 169 tables: add UPDATE, DELETE grants (preserve existing
  --    RLS + question_identity_admin policy).
  -- =========================================================================
  FOREACH tbl IN ARRAY ARRAY[
    'official_question_occurrences',
    'question_families',
    'question_variants',
    'official_question_occurrence_revisions'
  ] LOOP
    IF to_regclass(format('public.%I', tbl)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', tbl);
      FOREACH direct_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = direct_role) THEN
          EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', tbl, direct_role);
        END IF;
      END LOOP;
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO trstprep_app', tbl);
    END IF;
  END LOOP;

  -- =========================================================================
  -- 2. Tables with existing migration 192 policies (enable RLS, revoke
  --    direct public/anon/authenticated access, grant DML to trstprep_app).
  -- =========================================================================
  FOREACH tbl IN ARRAY ARRAY[
    'attempt_passage_snapshots',
    'test_revisions'
  ] LOOP
    IF to_regclass(format('public.%I', tbl)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', tbl);
      FOREACH direct_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = direct_role) THEN
          EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', tbl, direct_role);
        END IF;
      END LOOP;
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO trstprep_app', tbl);
    END IF;
  END LOOP;

  -- =========================================================================
  -- 3. Uncovered tables from 172, 174, 175, 176: enable RLS, revoke direct
  --    access, grant DML + any owned sequences, and create least-privilege
  --    trstprep_app policies.
  -- =========================================================================
  FOREACH tbl IN ARRAY ARRAY[
    'passage_versions',
    'stage_config_versions',
    'passage_blanks',
    'stage_syllabi',
    'category_templates'
  ] LOOP
    IF to_regclass(format('public.%I', tbl)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', tbl);
      FOREACH direct_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = direct_role) THEN
          EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', tbl, direct_role);
        END IF;
      END LOOP;
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO trstprep_app', tbl);

      SELECT pg_get_serial_sequence(format('public.%I', tbl), 'id') INTO seq_name;
      IF seq_name IS NOT NULL THEN
        EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %s TO trstprep_app', seq_name);
      END IF;
    END IF;
  END LOOP;

  -- 3a. passage_versions: public SELECT + admin write
  IF to_regclass('public.passage_versions') IS NOT NULL THEN
    DROP POLICY IF EXISTS passage_versions_api_select ON public.passage_versions;
    CREATE POLICY passage_versions_api_select
      ON public.passage_versions
      FOR SELECT
      TO trstprep_app
      USING (true);

    DROP POLICY IF EXISTS passage_versions_api_admin_write ON public.passage_versions;
    CREATE POLICY passage_versions_api_admin_write
      ON public.passage_versions
      FOR ALL
      TO trstprep_app
      USING ((SELECT public.current_is_admin()) = true)
      WITH CHECK ((SELECT public.current_is_admin()) = true);
  END IF;

  -- 3b. stage_config_versions: published SELECT or admin + admin write
  IF to_regclass('public.stage_config_versions') IS NOT NULL THEN
    DROP POLICY IF EXISTS stage_config_versions_api_select ON public.stage_config_versions;
    CREATE POLICY stage_config_versions_api_select
      ON public.stage_config_versions
      FOR SELECT
      TO trstprep_app
      USING (
        status = 'published'
        OR ((SELECT public.current_is_admin()) = true)
      );

    DROP POLICY IF EXISTS stage_config_versions_api_admin_write ON public.stage_config_versions;
    CREATE POLICY stage_config_versions_api_admin_write
      ON public.stage_config_versions
      FOR ALL
      TO trstprep_app
      USING ((SELECT public.current_is_admin()) = true)
      WITH CHECK ((SELECT public.current_is_admin()) = true);
  END IF;

  -- 3c. passage_blanks: public SELECT + admin write
  IF to_regclass('public.passage_blanks') IS NOT NULL THEN
    DROP POLICY IF EXISTS passage_blanks_api_select ON public.passage_blanks;
    CREATE POLICY passage_blanks_api_select
      ON public.passage_blanks
      FOR SELECT
      TO trstprep_app
      USING (true);

    DROP POLICY IF EXISTS passage_blanks_api_admin_write ON public.passage_blanks;
    CREATE POLICY passage_blanks_api_admin_write
      ON public.passage_blanks
      FOR ALL
      TO trstprep_app
      USING ((SELECT public.current_is_admin()) = true)
      WITH CHECK ((SELECT public.current_is_admin()) = true);
  END IF;

  -- 3d. stage_syllabi: active SELECT or admin + admin write
  IF to_regclass('public.stage_syllabi') IS NOT NULL THEN
    DROP POLICY IF EXISTS stage_syllabi_api_select ON public.stage_syllabi;
    CREATE POLICY stage_syllabi_api_select
      ON public.stage_syllabi
      FOR SELECT
      TO trstprep_app
      USING (
        is_active = true
        OR ((SELECT public.current_is_admin()) = true)
      );

    DROP POLICY IF EXISTS stage_syllabi_api_admin_write ON public.stage_syllabi;
    CREATE POLICY stage_syllabi_api_admin_write
      ON public.stage_syllabi
      FOR ALL
      TO trstprep_app
      USING ((SELECT public.current_is_admin()) = true)
      WITH CHECK ((SELECT public.current_is_admin()) = true);
  END IF;

  -- 3e. category_templates: admin-only
  IF to_regclass('public.category_templates') IS NOT NULL THEN
    DROP POLICY IF EXISTS category_templates_api_admin_only ON public.category_templates;
    CREATE POLICY category_templates_api_admin_only
      ON public.category_templates
      FOR ALL
      TO trstprep_app
      USING ((SELECT public.current_is_admin()) = true)
      WITH CHECK ((SELECT public.current_is_admin()) = true);
  END IF;
END $$;
