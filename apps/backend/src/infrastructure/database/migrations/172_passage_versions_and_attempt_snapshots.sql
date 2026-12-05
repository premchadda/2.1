-- =====================================================
-- Migration 172: Passage versions and attempt passage snapshots
-- Purpose: version shared passage content and pin the exact
--          passage a student saw to their attempt.
-- Idempotent: IF NOT EXISTS + guarded backfill
-- Depends on: 171_question_option_answer_identity.sql
-- =====================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.passage_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  passage_id integer NOT NULL REFERENCES public.passages(id) ON DELETE CASCADE,
  version_number integer NOT NULL CHECK (version_number > 0),
  title text,
  content text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  changed_by integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (passage_id, version_number)
);

CREATE INDEX IF NOT EXISTS passage_versions_passage_idx
  ON public.passage_versions (passage_id, version_number DESC);

CREATE TABLE IF NOT EXISTS public.attempt_passage_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id integer NOT NULL REFERENCES public.attempts(id) ON DELETE CASCADE,
  passage_id integer,
  passage_version_id uuid,
  passage_key text NOT NULL,
  title text,
  content text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS attempt_passage_snapshots_attempt_key_idx
  ON public.attempt_passage_snapshots (attempt_id, passage_key);
CREATE INDEX IF NOT EXISTS attempt_passage_snapshots_attempt_idx
  ON public.attempt_passage_snapshots (attempt_id);

COMMENT ON TABLE public.attempt_passage_snapshots IS
  'Immutable copy of shared passage content at attempt start.';
COMMENT ON COLUMN public.attempt_passage_snapshots.passage_key IS
  'p:<passage id> for stored passages, t:<content hash> for file-authored context.';

-- Backfill version 1 for every existing passage.
INSERT INTO public.passage_versions
  (passage_id, version_number, title, content, metadata)
SELECT p.id, 1, p.title, p.content,
       jsonb_build_object('backfilled', true)
FROM public.passages p
WHERE NOT EXISTS (
  SELECT 1 FROM public.passage_versions v WHERE v.passage_id = p.id
);

COMMIT;
