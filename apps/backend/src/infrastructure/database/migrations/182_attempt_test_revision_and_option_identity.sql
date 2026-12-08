-- Migration 182: Relational attempts.test_revision_id (BE-07) and
--                question option identity constraints (BE-05).
-- ---------------------------------------------------------------------------
-- Idempotent and safe for live databases:
--   1. Adds attempts.test_revision_id (uuid), backfills from
--      attempts.metadata->>'testRevisionId' where valid and present in
--      public.test_revisions, attaches FK (ON DELETE SET NULL), and indexes it.
--   2. Backfills any remaining NULL questions.option_ids with deterministic
--      UUIDs (matching Migration 171) and installs a BEFORE INSERT OR UPDATE
--      trigger enforcing UUID validation and per-question uniqueness for new or
--      edited options while preserving legacy SHA-256 read/carry-over compat.
-- No explicit BEGIN/COMMIT: migrationRunner.js wraps this file atomically.
-- ---------------------------------------------------------------------------

SET LOCAL lock_timeout = '5s';

-- ===========================================================================
-- 1. BE-07: Relational attempts.test_revision_id + backfill + FK + index
-- ===========================================================================
ALTER TABLE public.attempts
  ADD COLUMN IF NOT EXISTS test_revision_id uuid;

COMMENT ON COLUMN public.attempts.test_revision_id IS
  'Published test_revisions(id) snapshot pinned when this attempt started.';

-- Backfill from metadata->>'testRevisionId' only when it is a valid UUID
-- matching an existing test_revisions row.
UPDATE public.attempts a
SET test_revision_id = tr.id
FROM public.test_revisions tr
WHERE a.test_revision_id IS NULL
  AND jsonb_typeof(a.metadata) = 'object'
  AND (a.metadata->>'testRevisionId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  AND tr.id = (a.metadata->>'testRevisionId')::uuid;

DO $$
DECLARE
  col_attnum smallint;
BEGIN
  SELECT attnum INTO col_attnum
  FROM pg_attribute
  WHERE attrelid = 'public.attempts'::regclass
    AND attname = 'test_revision_id'
    AND NOT attisdropped;

  IF col_attnum IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    WHERE c.conrelid = 'public.attempts'::regclass
      AND c.contype = 'f'
      AND col_attnum = ANY(c.conkey)
  ) THEN
    ALTER TABLE public.attempts
      ADD CONSTRAINT attempts_test_revision_id_fkey
      FOREIGN KEY (test_revision_id)
      REFERENCES public.test_revisions(id)
      ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_attempts_test_revision_id
  ON public.attempts (test_revision_id);

-- ===========================================================================
-- 2. BE-05: Question option identity UUID & per-question uniqueness enforcement
-- ===========================================================================
UPDATE public.questions q
SET option_ids = ARRAY(
  SELECT (md5(q.id::text || ':' || o.ord::text || ':' || o.opt)::uuid)::text
  FROM unnest(q.options) WITH ORDINALITY AS o(opt, ord)
  ORDER BY o.ord
)
WHERE q.option_ids IS NULL
  AND COALESCE(array_length(q.options, 1), 0) > 0;

CREATE OR REPLACE FUNCTION public.enforce_question_option_identity()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  uuid_re CONSTANT text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  sha256_re CONSTANT text := '^[0-9a-f]{64}$';
  elem text;
  total_count integer;
  distinct_count integer;
  answer_total integer;
  answer_distinct integer;
BEGIN
  IF NEW.option_ids IS NOT NULL AND (
    TG_OP = 'INSERT'
    OR NEW.option_ids IS DISTINCT FROM OLD.option_ids
    OR NEW.options IS DISTINCT FROM OLD.options
  ) THEN
    IF array_position(NEW.option_ids, NULL) IS NOT NULL THEN
      RAISE EXCEPTION 'questions.option_ids cannot contain NULL elements';
    END IF;

    SELECT count(*), count(DISTINCT u.val)
      INTO total_count, distinct_count
    FROM unnest(NEW.option_ids) AS u(val);

    IF total_count <> distinct_count THEN
      RAISE EXCEPTION 'questions.option_ids must be unique per question';
    END IF;

    FOREACH elem IN ARRAY NEW.option_ids LOOP
      IF elem ~* uuid_re THEN
        CONTINUE;
      END IF;
      -- Legacy SHA-256 read/edit carry-over compatibility for existing rows
      -- whose unchanged options already used content-derived SHA-256 IDs.
      IF TG_OP = 'UPDATE'
         AND elem ~* sha256_re
         AND (OLD.option_ids IS NULL OR elem = ANY(OLD.option_ids)) THEN
        CONTINUE;
      END IF;
      RAISE EXCEPTION 'questions.option_ids entries for new or edited options must be valid UUIDs (got %)', elem;
    END LOOP;
  END IF;

  IF NEW.correct_option_ids IS NOT NULL AND (
    TG_OP = 'INSERT'
    OR NEW.correct_option_ids IS DISTINCT FROM OLD.correct_option_ids
    OR NEW.option_ids IS DISTINCT FROM OLD.option_ids
  ) THEN
    IF array_position(NEW.correct_option_ids, NULL) IS NOT NULL THEN
      RAISE EXCEPTION 'questions.correct_option_ids cannot contain NULL elements';
    END IF;

    SELECT count(*), count(DISTINCT u.val)
      INTO answer_total, answer_distinct
    FROM unnest(NEW.correct_option_ids) AS u(val);

    IF answer_total <> answer_distinct THEN
      RAISE EXCEPTION 'questions.correct_option_ids must be unique per question';
    END IF;

    IF NEW.option_ids IS NOT NULL THEN
      FOREACH elem IN ARRAY NEW.correct_option_ids LOOP
        IF NOT (elem = ANY(NEW.option_ids)) THEN
          RAISE EXCEPTION 'questions.correct_option_ids entry % must belong to questions.option_ids', elem;
        END IF;
      END LOOP;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_question_option_identity ON public.questions;
CREATE TRIGGER trg_enforce_question_option_identity
  BEFORE INSERT OR UPDATE OF option_ids, correct_option_ids, options
  ON public.questions
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_question_option_identity();
