-- Keep legacy placement readers compatible during the rollout. Materialize
-- only the direct links still read by getTestQuestionPlacementSql. A question
-- with any junction row (including a retired one) must not be resurrected.
SET LOCAL lock_timeout = '5s';

INSERT INTO public.test_questions
    (test_id, question_id, section_id, question_number, order_index, marks, negative_marks)
SELECT q.test_id, q.id,
       CASE WHEN s.test_id = q.test_id OR s.test_id IS NULL THEN s.id END,
       q.question_number, q.question_number, q.marks, q.negative_marks
FROM public.questions AS q
JOIN public.tests AS t ON t.id = q.test_id
LEFT JOIN public.test_sections AS s ON s.id = q.section_id
WHERE NOT COALESCE(q.is_deleted, false)
  AND NOT EXISTS (
    SELECT 1 FROM public.test_questions AS p WHERE p.question_id = q.id
  )
ON CONFLICT (test_id, question_id) DO NOTHING;

-- Search, learner series pages and bookmarks all read this nullable field.
ALTER TABLE public.tests ADD COLUMN IF NOT EXISTS description text;
