-- =====================================================
-- Migration 175: Question authoring (directions, format, bilingual passages, cloze blanks)
-- Purpose: separate question directions from the stem, record
--          the question format independently of response type,
--          support Hindi passage content, and register cloze
--          blank identities for shared passages.
-- Idempotent: ADD COLUMN IF NOT EXISTS + IF NOT EXISTS tables
-- Depends on: 174_stage_config_versions.sql
-- =====================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.questions
  ADD COLUMN IF NOT EXISTS directions text,
  ADD COLUMN IF NOT EXISTS directions_hi text,
  ADD COLUMN IF NOT EXISTS question_format varchar(50);

COMMENT ON COLUMN public.questions.directions IS
  'Instruction line shown above the question stem (e.g. "Choose the correct option").';
COMMENT ON COLUMN public.questions.directions_hi IS
  'Hindi translation of directions.';
COMMENT ON COLUMN public.questions.question_format IS
  'Authoring format (cloze, error_detection, voice, ...). Independent of response type.';

ALTER TABLE public.passages
  ADD COLUMN IF NOT EXISTS content_hi text;

COMMENT ON COLUMN public.passages.content_hi IS
  'Hindi version of the shared passage content.';

ALTER TABLE public.attempt_passage_snapshots
  ADD COLUMN IF NOT EXISTS content_hi text;

CREATE TABLE IF NOT EXISTS public.passage_blanks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  passage_id integer NOT NULL REFERENCES public.passages(id) ON DELETE CASCADE,
  blank_key text NOT NULL CHECK (length(btrim(blank_key)) > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (passage_id, blank_key)
);

CREATE INDEX IF NOT EXISTS passage_blanks_passage_idx
  ON public.passage_blanks (passage_id);

COMMENT ON TABLE public.passage_blanks IS
  'Cloze blank identities registered from {{blank:N}} tokens in passage content.';

COMMIT;
