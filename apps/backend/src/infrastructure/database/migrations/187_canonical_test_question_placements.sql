-- Complete the additive cutover after 185. Existing readers can still roll
-- back to the original columns. No questions or placements are deleted.
SET LOCAL lock_timeout = '5s';

-- Take the same table locks before backfill and bridge installation: an old
-- writer cannot slip a direct-only link between the scan and trigger creation.
LOCK TABLE public.questions, public.test_questions IN SHARE ROW EXCLUSIVE MODE;

-- Capture any direct-only questions created since 185, keeping the same
-- anti-resurrection rule. A related row, even retired or for another test,
-- means the direct pointer isn't authoritative.
INSERT INTO public.test_questions
    (test_id, question_id, section_id, question_number, order_index, marks, negative_marks)
SELECT q.test_id, q.id,
       CASE WHEN s.test_id = q.test_id OR s.test_id IS NULL THEN s.id END,
       q.question_number, q.question_number, q.marks, q.negative_marks
FROM public.questions AS q
JOIN public.tests AS t ON t.id = q.test_id
LEFT JOIN public.test_sections AS s ON s.id = q.section_id
WHERE NOT EXISTS (SELECT 1 FROM public.test_questions p WHERE p.question_id = q.id)
ON CONFLICT (test_id, question_id) DO NOTHING;

-- Existing imports did not always persist the placement's section or global
-- ordering. Materialize exactly that effective metadata when ownership
-- matches, without overwriting positive/explicit placement values.
UPDATE public.test_questions p
SET order_index = COALESCE(NULLIF(p.order_index, 0),
                           CASE WHEN q.test_id = p.test_id THEN NULLIF(q.question_number, 0) END,
                           NULLIF(p.question_number, 0), q.question_number),
    question_number = COALESCE(
      CASE WHEN NULLIF(p.order_index, 0) IS NULL AND q.test_id = p.test_id THEN NULLIF(q.question_number, 0) END,
      NULLIF(p.question_number, 0), q.question_number),
    section_id = COALESCE(p.section_id, CASE WHEN q.test_id = p.test_id THEN s.id END)
FROM public.questions q
LEFT JOIN public.test_sections s ON s.id = q.section_id
  AND (s.test_id IS NULL OR s.test_id = q.test_id)
WHERE p.question_id = q.id
  AND (NULLIF(p.order_index, 0) IS NULL OR NULLIF(p.question_number, 0) IS NULL
       OR (p.section_id IS NULL AND s.id IS NOT NULL AND q.test_id = p.test_id));

-- Retain a no-longer-effective legacy pointer as inactive provenance. This
-- prevents learner-content permission checks from forgetting a historical
-- Pro or live-test restriction merely because another placement exists.
INSERT INTO public.test_questions (test_id, question_id, is_active, is_deleted, deleted_at)
SELECT q.test_id, q.id, false, true, NOW()
FROM public.questions q
JOIN public.tests t ON t.id = q.test_id
WHERE NOT EXISTS (
    SELECT 1 FROM public.test_questions p WHERE p.question_id = q.id AND p.test_id = q.test_id
  )
ON CONFLICT (test_id, question_id) DO NOTHING;

-- Temporary compatibility adapter for old builders/import tools. Deferred
-- until commit so a canonical write in the same transaction wins. It only
-- imports FIRST placements, and never reactivates any retired match. The
-- application reads the junction, not this old column.
CREATE OR REPLACE FUNCTION public.bridge_first_legacy_test_question_placement()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.test_id IS NULL THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.test_id IS NOT DISTINCT FROM NEW.test_id THEN
    RETURN NULL;
  END IF;
  -- Serialize first-placement allocation against the test's regular writers.
  PERFORM id FROM public.tests WHERE id = NEW.test_id FOR UPDATE;
  INSERT INTO public.test_questions
      (test_id, question_id, section_id, question_number, order_index, marks, negative_marks)
  SELECT q.test_id, q.id,
         CASE WHEN s.test_id = q.test_id OR s.test_id IS NULL THEN s.id END,
         q.question_number, q.question_number, q.marks, q.negative_marks
  FROM public.questions q
  LEFT JOIN public.test_sections s ON s.id = q.section_id
  WHERE q.id = NEW.id AND q.test_id = NEW.test_id
    AND NOT COALESCE(q.is_deleted, false)
    AND NOT EXISTS (SELECT 1 FROM public.test_questions p WHERE p.question_id = q.id)
  ON CONFLICT (test_id, question_id) DO NOTHING;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS bridge_first_legacy_test_question_placement ON public.questions;
CREATE CONSTRAINT TRIGGER bridge_first_legacy_test_question_placement
AFTER INSERT OR UPDATE OF test_id ON public.questions
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.bridge_first_legacy_test_question_placement();
