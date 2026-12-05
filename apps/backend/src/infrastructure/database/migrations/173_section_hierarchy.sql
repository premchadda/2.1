-- =====================================================
-- Migration 173: Section hierarchy (paper > session > section > part > module)
-- Purpose: let one test express an arbitrary examination
--          structure without new tables or hardcoded names.
-- Idempotent: IF NOT EXISTS + guarded backfill
-- Depends on: 172_passage_versions_and_attempt_snapshots.sql
-- =====================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.test_sections
  ADD COLUMN IF NOT EXISTS parent_id integer,
  ADD COLUMN IF NOT EXISTS component_level varchar(20),
  ADD COLUMN IF NOT EXISTS code varchar(100),
  ADD COLUMN IF NOT EXISTS path text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'test_sections_parent_id_fkey'
  ) THEN
    ALTER TABLE public.test_sections
      ADD CONSTRAINT test_sections_parent_id_fkey
      FOREIGN KEY (parent_id) REFERENCES public.test_sections(id)
      ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'test_sections_component_level_check'
  ) THEN
    ALTER TABLE public.test_sections
      ADD CONSTRAINT test_sections_component_level_check
      CHECK (component_level IS NULL OR component_level IN
        ('paper', 'session', 'section', 'part', 'module'));
  END IF;
END $$;

-- Existing rows are leaf sections with no hierarchy.
UPDATE public.test_sections
SET component_level = 'section'
WHERE component_level IS NULL;

CREATE INDEX IF NOT EXISTS idx_test_sections_parent
  ON public.test_sections(parent_id);

-- A code is unique inside its scope (test, else series+stage, else global).
CREATE UNIQUE INDEX IF NOT EXISTS idx_test_sections_scope_code
  ON public.test_sections(
    COALESCE(test_id, 0),
    COALESCE(test_series_id, 0),
    COALESCE(stage_id, 0),
    code
  )
  WHERE code IS NOT NULL;

COMMENT ON COLUMN public.test_sections.parent_id IS
  'Parent component. NULL for a root (paper or standalone section).';
COMMENT ON COLUMN public.test_sections.component_level IS
  'paper | session | section | part | module. Optional hierarchy level.';
COMMENT ON COLUMN public.test_sections.path IS
  'Denormalized display path (e.g. "Paper-I / Part A / English"), refreshed by the API.';

COMMIT;
