-- =====================================================
-- Migration 174: Stage configuration versions
-- Purpose: immutable, versioned snapshots of a stage's
--          configuration (exam pattern, syllabus, series,
--          categories, sections, timing) for annual rollover
--          and historical preservation.
-- Idempotent: IF NOT EXISTS
-- Depends on: 173_section_hierarchy.sql
-- =====================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.stage_config_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  stage_id integer NOT NULL REFERENCES public.stages(id) ON DELETE CASCADE,
  exam_id integer REFERENCES public.exams(id) ON DELETE SET NULL,
  exam_year integer,
  version_number integer NOT NULL CHECK (version_number > 0),
  status varchar(20) NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'published', 'archived')),
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  note text,
  changed_by integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);

-- One version sequence per stage and exam year (NULL year = unversioned).
CREATE UNIQUE INDEX IF NOT EXISTS stage_config_versions_number_idx
  ON public.stage_config_versions (
    stage_id,
    COALESCE(exam_year, 0),
    version_number
  );

CREATE INDEX IF NOT EXISTS stage_config_versions_stage_idx
  ON public.stage_config_versions (stage_id, created_at DESC);

CREATE INDEX IF NOT EXISTS stage_config_versions_published_idx
  ON public.stage_config_versions (stage_id, exam_year)
  WHERE status = 'published';

COMMENT ON TABLE public.stage_config_versions IS
  'Versioned snapshot of everything configured for one exam stage.';
COMMENT ON COLUMN public.stage_config_versions.status IS
  'draft: working copy; published: frozen reference for tests; archived: superseded.';
COMMENT ON COLUMN public.stage_config_versions.exam_year IS
  'Recruitment cycle year. Separate from the actual examination date.';

COMMIT;
