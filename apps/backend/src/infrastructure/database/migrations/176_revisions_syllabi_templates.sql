-- =====================================================
-- Migration 176: Test revisions, stage syllabi, category templates
-- Purpose: immutable published test revisions, per-stage
--          versioned syllabi, reusable category templates,
--          durable autosave sequencing, and supporting indexes.
-- Idempotent: IF NOT EXISTS guards throughout
-- Depends on: 175_question_authoring_directions_cloze.sql
-- =====================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.test_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  test_id integer NOT NULL REFERENCES public.tests(id) ON DELETE CASCADE,
  version_number integer NOT NULL CHECK (version_number > 0),
  status varchar(20) NOT NULL DEFAULT 'published'
    CHECK (status IN ('published', 'superseded')),
  snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  changed_by integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (test_id, version_number)
);

CREATE INDEX IF NOT EXISTS test_revisions_test_idx
  ON public.test_revisions (test_id, version_number DESC);

COMMENT ON TABLE public.test_revisions IS
  'Immutable snapshot of a published test: config, timing, sections and placements.';

CREATE TABLE IF NOT EXISTS public.stage_syllabi (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  stage_id integer NOT NULL REFERENCES public.stages(id) ON DELETE CASCADE,
  exam_id integer REFERENCES public.exams(id) ON DELETE SET NULL,
  year integer,
  subject text NOT NULL CHECK (length(btrim(subject)) > 0),
  topics jsonb NOT NULL DEFAULT '[]'::jsonb,
  syllabus_text text,
  version_number integer NOT NULL CHECK (version_number > 0),
  is_active boolean NOT NULL DEFAULT true,
  created_by integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS stage_syllabi_version_idx
  ON public.stage_syllabi (
    stage_id,
    COALESCE(exam_id, 0),
    COALESCE(year, 0),
    subject,
    version_number
  );

CREATE INDEX IF NOT EXISTS stage_syllabi_stage_idx
  ON public.stage_syllabi (stage_id, year);

COMMENT ON TABLE public.stage_syllabi IS
  'Per-stage, per-year versioned syllabus entries (subject + topics), independent of exams.syllabus free text.';

CREATE TABLE IF NOT EXISTS public.category_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  description text,
  tree jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.category_templates IS
  'Reusable category subtrees that can be applied under any parent (optionally scoped to stages).';

ALTER TABLE public.attempts
  ADD COLUMN IF NOT EXISTS client_seq integer NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_questions_passage_id
  ON public.questions (passage_id)
  WHERE passage_id IS NOT NULL;

COMMIT;
