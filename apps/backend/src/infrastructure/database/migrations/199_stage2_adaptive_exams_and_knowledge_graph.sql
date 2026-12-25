-- Migration 199: Stage 2 additive foundation tables for:
--   1. Adaptive versioned exam pattern profiles & multi-shift normalization snapshots
--   2. PYP question -> book/note/video study links & parametric question templates
--   3. Canonical HTML/JSON-AST Living Knowledge Base (kb_documents/revisions/blocks/links/gaps)
--
-- Strictly additive (IF NOT EXISTS everywhere), zero modification to existing
-- tables or historical attempts. Safe to re-run.
SET LOCAL lock_timeout = '5s';

-- 1. Versioned, effective-dated exam pattern profiles
CREATE TABLE IF NOT EXISTS public.exam_pattern_profiles (
  id BIGSERIAL PRIMARY KEY,
  exam_id INTEGER NULL REFERENCES public.exams(id) ON DELETE SET NULL,
  stage_id INTEGER NULL,
  pattern_key VARCHAR(120) NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  title VARCHAR(200) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'published', 'superseded', 'archived')),
  effective_from TIMESTAMPTZ NULL,
  effective_to TIMESTAMPTZ NULL,
  circular_ref VARCHAR(255) NULL,
  normalization_mode VARCHAR(32) NOT NULL DEFAULT 'none'
    CHECK (normalization_mode IN ('none', 'nta_percentile', 'ssc_equipercentile', 'z_score')),
  schema_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by INTEGER NULL REFERENCES public.users(id) ON DELETE SET NULL,
  published_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (pattern_key, version)
);

CREATE INDEX IF NOT EXISTS idx_exam_pattern_profiles_exam_active
  ON public.exam_pattern_profiles (exam_id, status, effective_from DESC);

-- 2. Multi-shift normalization runs & rank snapshots
CREATE TABLE IF NOT EXISTS public.normalization_runs (
  id BIGSERIAL PRIMARY KEY,
  pattern_profile_id BIGINT NULL REFERENCES public.exam_pattern_profiles(id) ON DELETE SET NULL,
  test_series_id INTEGER NULL,
  run_label VARCHAR(200) NOT NULL,
  method VARCHAR(32) NOT NULL
    CHECK (method IN ('none', 'nta_percentile', 'ssc_equipercentile', 'z_score')),
  shift_count INTEGER NOT NULL DEFAULT 1 CHECK (shift_count >= 1),
  total_attempts INTEGER NOT NULL DEFAULT 0 CHECK (total_attempts >= 0),
  summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status VARCHAR(24) NOT NULL DEFAULT 'completed'
    CHECK (status IN ('pending', 'running', 'completed', 'failed')),
  created_by INTEGER NULL REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.attempt_rank_snapshots (
  id BIGSERIAL PRIMARY KEY,
  normalization_run_id BIGINT NOT NULL REFERENCES public.normalization_runs(id) ON DELETE CASCADE,
  attempt_id INTEGER NOT NULL REFERENCES public.attempts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  shift_key VARCHAR(80) NOT NULL DEFAULT 'default',
  raw_score NUMERIC(12, 4) NOT NULL DEFAULT 0,
  normalized_score NUMERIC(12, 4) NOT NULL DEFAULT 0,
  percentile NUMERIC(8, 4) NOT NULL DEFAULT 0,
  rank_standard INTEGER NOT NULL CHECK (rank_standard >= 1),
  rank_dense INTEGER NOT NULL CHECK (rank_dense >= 1),
  qualifying_passed BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (normalization_run_id, attempt_id)
);

CREATE INDEX IF NOT EXISTS idx_attempt_rank_snapshots_user
  ON public.attempt_rank_snapshots (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_attempt_rank_snapshots_run_rank
  ON public.attempt_rank_snapshots (normalization_run_id, rank_standard ASC);

-- 3. PYP question -> source material links (book page / note block / video timestamp)
CREATE TABLE IF NOT EXISTS public.question_study_links (
  id BIGSERIAL PRIMARY KEY,
  question_id INTEGER NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
  link_type VARCHAR(32) NOT NULL
    CHECK (link_type IN ('book', 'note_block', 'video', 'pdf_page', 'external_ref')),
  study_material_id INTEGER NULL REFERENCES public.study_materials(id) ON DELETE SET NULL,
  kb_block_uid VARCHAR(120) NULL,
  video_id VARCHAR(100) NULL,
  page_number INTEGER NULL CHECK (page_number IS NULL OR page_number >= 1),
  video_timestamp_sec INTEGER NULL CHECK (video_timestamp_sec IS NULL OR video_timestamp_sec >= 0),
  label VARCHAR(255) NOT NULL DEFAULT '',
  excerpt TEXT NULL,
  is_verified BOOLEAN NOT NULL DEFAULT false,
  created_by INTEGER NULL REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_question_study_links_question
  ON public.question_study_links (question_id);

-- 4. PrairieLearn-style parametric variant templates (SymPy-verifiable)
CREATE TABLE IF NOT EXISTS public.question_templates (
  id BIGSERIAL PRIMARY KEY,
  slug VARCHAR(160) NOT NULL UNIQUE,
  subject_id INTEGER NULL,
  chapter_id INTEGER NULL,
  topic_id INTEGER NULL,
  difficulty VARCHAR(24) NOT NULL DEFAULT 'medium',
  stem_en TEXT NOT NULL,
  stem_hi TEXT NULL,
  params_schema JSONB NOT NULL DEFAULT '{}'::jsonb,
  answer_expr TEXT NOT NULL,
  solution_steps_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  status VARCHAR(24) NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'verified', 'archived')),
  created_by INTEGER NULL REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Living Knowledge Base (canonical typed block JSON + versioning + gap queue)
CREATE TABLE IF NOT EXISTS public.kb_documents (
  id BIGSERIAL PRIMARY KEY,
  slug VARCHAR(180) NOT NULL UNIQUE,
  title VARCHAR(255) NOT NULL,
  title_hi VARCHAR(255) NULL,
  exam_id INTEGER NULL REFERENCES public.exams(id) ON DELETE SET NULL,
  subject_id INTEGER NULL,
  chapter_id INTEGER NULL,
  topic_id INTEGER NULL,
  doc_type VARCHAR(32) NOT NULL DEFAULT 'note'
    CHECK (doc_type IN ('note', 'book_chapter', 'formula_sheet', 'current_affairs')),
  published_revision_id BIGINT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'published', 'archived')),
  created_by INTEGER NULL REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.kb_revisions (
  id BIGSERIAL PRIMARY KEY,
  document_id BIGINT NOT NULL REFERENCES public.kb_documents(id) ON DELETE CASCADE,
  revision_number INTEGER NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'in_review', 'approved', 'rejected', 'superseded')),
  source_ref VARCHAR(255) NULL,
  change_summary TEXT NULL,
  created_by INTEGER NULL REFERENCES public.users(id) ON DELETE SET NULL,
  approved_by INTEGER NULL REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (document_id, revision_number)
);

CREATE TABLE IF NOT EXISTS public.kb_blocks (
  id BIGSERIAL PRIMARY KEY,
  revision_id BIGINT NOT NULL REFERENCES public.kb_revisions(id) ON DELETE CASCADE,
  block_uid VARCHAR(120) NOT NULL,
  order_index INTEGER NOT NULL DEFAULT 0,
  block_type VARCHAR(32) NOT NULL
    CHECK (block_type IN ('heading', 'paragraph', 'formula', 'formula_card', 'trap_box', 'pyq_embed', 'table', 'list', 'callout', 'video_clip')),
  content_en JSONB NOT NULL DEFAULT '{}'::jsonb,
  content_hi JSONB NULL,
  search_text TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (revision_id, block_uid)
);

CREATE INDEX IF NOT EXISTS idx_kb_blocks_revision_order
  ON public.kb_blocks (revision_id, order_index ASC);

CREATE TABLE IF NOT EXISTS public.kb_block_links (
  id BIGSERIAL PRIMARY KEY,
  block_uid VARCHAR(120) NOT NULL,
  target_type VARCHAR(32) NOT NULL
    CHECK (target_type IN ('question', 'video', 'external_ref')),
  target_id VARCHAR(120) NOT NULL,
  relation VARCHAR(32) NOT NULL DEFAULT 'explains',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (block_uid, target_type, target_id, relation)
);

CREATE TABLE IF NOT EXISTS public.kb_gaps (
  id BIGSERIAL PRIMARY KEY,
  source_type VARCHAR(32) NOT NULL
    CHECK (source_type IN ('pyp_question', 'syllabus_change', 'current_affairs', 'student_doubt')),
  source_ref VARCHAR(255) NOT NULL,
  topic_label VARCHAR(255) NULL,
  best_similarity NUMERIC(6, 4) NULL,
  suggested_patch_json JSONB NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'drafted', 'resolved', 'dismissed')),
  reviewed_by INTEGER NULL REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- RLS & trstprep_app grants (idempotent; skipped gracefully if role missing)
DO $$
DECLARE
  tbl TEXT;
  seq_name TEXT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trstprep_app') THEN
    RAISE NOTICE '199: role trstprep_app does not exist — skipping grants/policies';
    RETURN;
  END IF;

  -- Public-readable catalog/KB tables, admin-writable
  FOREACH tbl IN ARRAY ARRAY[
    'exam_pattern_profiles',
    'question_study_links',
    'question_templates',
    'kb_documents',
    'kb_revisions',
    'kb_blocks',
    'kb_block_links'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO trstprep_app', tbl);
    SELECT pg_get_serial_sequence(format('public.%I', tbl), 'id') INTO seq_name;
    IF seq_name IS NOT NULL THEN
      EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %s TO trstprep_app', seq_name);
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS %I_api_select ON public.%I', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY %I_api_select ON public.%I FOR SELECT TO trstprep_app USING (true)',
      tbl, tbl
    );
    EXECUTE format('DROP POLICY IF EXISTS %I_api_admin_write ON public.%I', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY %I_api_admin_write ON public.%I FOR ALL TO trstprep_app USING ((SELECT public.current_is_admin()) = true) WITH CHECK ((SELECT public.current_is_admin()) = true)',
      tbl, tbl
    );
  END LOOP;

  -- Admin/internal tables
  FOREACH tbl IN ARRAY ARRAY['normalization_runs', 'kb_gaps'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO trstprep_app', tbl);
    SELECT pg_get_serial_sequence(format('public.%I', tbl), 'id') INTO seq_name;
    IF seq_name IS NOT NULL THEN
      EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %s TO trstprep_app', seq_name);
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS %I_api_admin_only ON public.%I', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY %I_api_admin_only ON public.%I FOR ALL TO trstprep_app USING ((SELECT public.current_is_admin()) = true) WITH CHECK ((SELECT public.current_is_admin()) = true)',
      tbl, tbl
    );
  END LOOP;

  -- User-owned rank snapshots (owner SELECT or admin ALL)
  ALTER TABLE public.attempt_rank_snapshots ENABLE ROW LEVEL SECURITY;
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.attempt_rank_snapshots TO trstprep_app;
  SELECT pg_get_serial_sequence('public.attempt_rank_snapshots', 'id') INTO seq_name;
  IF seq_name IS NOT NULL THEN
    EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %s TO trstprep_app', seq_name);
  END IF;
  DROP POLICY IF EXISTS attempt_rank_snapshots_api_read ON public.attempt_rank_snapshots;
  CREATE POLICY attempt_rank_snapshots_api_read
    ON public.attempt_rank_snapshots FOR SELECT TO trstprep_app
    USING (
      user_id = (SELECT public.current_user_id_setting())
      OR ((SELECT public.current_is_admin()) = true)
    );
  DROP POLICY IF EXISTS attempt_rank_snapshots_api_admin_write ON public.attempt_rank_snapshots;
  CREATE POLICY attempt_rank_snapshots_api_admin_write
    ON public.attempt_rank_snapshots FOR ALL TO trstprep_app
    USING ((SELECT public.current_is_admin()) = true)
    WITH CHECK ((SELECT public.current_is_admin()) = true);
END $$;
