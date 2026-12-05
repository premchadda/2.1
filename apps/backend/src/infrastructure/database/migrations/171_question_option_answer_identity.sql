-- =====================================================
-- Migration 171: Question option and answer identity
-- Purpose: Persist stable option identities and an
--          identity-based answer key on every question.
--          Index-based answers (correct_option) remain
--          for backward compatibility; identity wins
--          whenever it is available.
-- Idempotent: ADD COLUMN IF NOT EXISTS + WHERE ... IS NULL
-- Depends on: 169_question_identity_graph.sql
-- =====================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.questions
  ADD COLUMN IF NOT EXISTS option_ids text[],
  ADD COLUMN IF NOT EXISTS correct_option_ids text[];

COMMENT ON COLUMN public.questions.option_ids IS
  'Stable option identities in display order. Index i corresponds to options[i].';
COMMENT ON COLUMN public.questions.correct_option_ids IS
  'Identities of the correct option(s). Source of truth over correct_option index.';

-- Backfill option identities.
-- Prefer the identity already stored by the admin editor; otherwise derive a
-- deterministic UUID from (question id, option position, option content) so the
-- backfill is stable and repeatable.
UPDATE public.questions q
SET option_ids = CASE
  WHEN jsonb_typeof(q.source_config -> 'questionOptionIdentity' -> 'ids') = 'array'
   AND jsonb_array_length(q.source_config -> 'questionOptionIdentity' -> 'ids')
       = COALESCE(array_length(q.options, 1), 0)
  THEN ARRAY(
    SELECT jsonb_array_elements_text(
      q.source_config -> 'questionOptionIdentity' -> 'ids'
    )
  )
  ELSE ARRAY(
    SELECT (md5(q.id::text || ':' || o.ord::text || ':' || o.opt)::uuid)::text
    FROM unnest(q.options) WITH ORDINALITY AS o(opt, ord)
    ORDER BY o.ord
  )
END
WHERE q.option_ids IS NULL
  AND COALESCE(array_length(q.options, 1), 0) > 0;

-- Backfill answer identity from the legacy answer key.
-- 1) Multi-answer keys stored in source_config.correctAnswerValue (array).
-- 2) Single integer index in correct_option.
UPDATE public.questions q
SET correct_option_ids = CASE
  WHEN jsonb_typeof(q.source_config -> 'correctAnswerValue') = 'array'
   AND NOT EXISTS (
     SELECT 1
     FROM jsonb_array_elements_text(q.source_config -> 'correctAnswerValue') AS v(idx)
     WHERE idx !~ '^[0-9]+$'
        OR idx::int >= COALESCE(array_length(q.option_ids, 1), 0)
   )
  THEN ARRAY(
    SELECT q.option_ids[idx::int + 1]
    FROM jsonb_array_elements_text(q.source_config -> 'correctAnswerValue') AS v(idx)
  )
  WHEN q.correct_option IS NOT NULL
   AND q.correct_option >= 0
   AND q.correct_option < COALESCE(array_length(q.option_ids, 1), 0)
  THEN ARRAY[q.option_ids[q.correct_option + 1]]
  ELSE NULL
END
WHERE q.correct_option_ids IS NULL
  AND q.option_ids IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_questions_option_ids
  ON public.questions USING GIN (option_ids)
  WHERE option_ids IS NOT NULL;

COMMIT;
