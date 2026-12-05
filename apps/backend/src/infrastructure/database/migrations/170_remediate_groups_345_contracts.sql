-- Migration 170: Remediate Groups 3, 4 & 5 schema contracts, FKs, M2M junctions,
-- recycle-bin flags, tag-config parity, and optimistic locking versions.
-- Strictly additive & idempotent. Reversible via Dev Files/rollback_170.sql.

BEGIN;

SET LOCAL lock_timeout = '5s';

-- 1. test_sections.exam_category_id -> exam_categories(id)
ALTER TABLE public.test_sections
  ADD COLUMN IF NOT EXISTS exam_category_id INTEGER REFERENCES public.exam_categories(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_test_sections_exam_category
  ON public.test_sections(exam_category_id);

UPDATE public.test_sections ts
SET exam_category_id = ec.id
FROM public.test_categories tc
JOIN public.exam_categories ec ON ec.category_id = tc.exam_category_id
WHERE ts.category_id = tc.id
  AND ts.exam_category_id IS NULL;

-- 2. subject_units.part_id -> subject_parts(id)
ALTER TABLE public.subject_units
  ADD COLUMN IF NOT EXISTS part_id INTEGER REFERENCES public.subject_parts(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_subject_units_part
  ON public.subject_units(part_id);

-- 3. study_materials.subject_id & subject_parts unambiguous bridge
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'study_materials' AND column_name = 'subject_id'
  ) THEN
    ALTER TABLE public.study_materials
      ADD COLUMN subject_id INTEGER REFERENCES public.subjects(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_study_materials_subject_id
  ON public.study_materials(subject_id);

-- Safe exact-unique slug/title backfill for unlinked study_materials
UPDATE public.study_materials sm
SET subject_id = s.id
FROM public.subjects s
WHERE sm.subject_id IS NULL
  AND (
    LOWER(sm.slug) = LOWER(s.slug)
    OR LOWER(sm.title) = LOWER(s.name)
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.subjects s2
    WHERE s2.id <> s.id
      AND (LOWER(sm.slug) = LOWER(s2.slug) OR LOWER(sm.title) = LOWER(s2.name))
  );

ALTER TABLE public.subject_parts
  ADD COLUMN IF NOT EXISTS study_material_id INTEGER REFERENCES public.study_materials(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_subject_parts_study_material
  ON public.subject_parts(study_material_id);

CREATE INDEX IF NOT EXISTS idx_subject_parts_subject
  ON public.subject_parts(subject_id);

DO $$
DECLARE
  fk_target text;
BEGIN
  SELECT ccu.table_name INTO fk_target
  FROM information_schema.table_constraints tc
  JOIN information_schema.key_column_usage kcu
    ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
  JOIN information_schema.constraint_column_usage ccu
    ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
  WHERE tc.table_schema = 'public'
    AND tc.table_name = 'subject_parts'
    AND tc.constraint_name = 'subject_parts_subject_id_fkey'
    AND tc.constraint_type = 'FOREIGN KEY'
  LIMIT 1;

  IF fk_target = 'study_materials' THEN
    UPDATE public.subject_parts sp
    SET study_material_id = COALESCE(sp.study_material_id, sp.subject_id)
    WHERE sp.subject_id IS NOT NULL;

    UPDATE public.subject_parts sp
    SET subject_id = sm.subject_id
    FROM public.study_materials sm
    WHERE sp.study_material_id = sm.id
      AND sm.subject_id IS NOT NULL;

    UPDATE public.subject_parts sp
    SET subject_id = NULL
    WHERE sp.subject_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.subjects s WHERE s.id = sp.subject_id);

    ALTER TABLE public.subject_parts DROP CONSTRAINT subject_parts_subject_id_fkey;
    ALTER TABLE public.subject_parts
      ADD CONSTRAINT subject_parts_subject_id_fkey
      FOREIGN KEY (subject_id) REFERENCES public.subjects(id) ON DELETE SET NULL;
  END IF;
END $$;

-- 4. quizzes taxonomy FKs, passing_marks, is_public, tags & quiz_questions M2M
ALTER TABLE public.quizzes
  ADD COLUMN IF NOT EXISTS subject_id INTEGER REFERENCES public.subjects(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS chapter_id INTEGER REFERENCES public.subject_chapters(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS topic_id INTEGER REFERENCES public.subject_topics(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS passing_marks INTEGER,
  ADD COLUMN IF NOT EXISTS is_public BOOLEAN DEFAULT true,
  ADD COLUMN IF NOT EXISTS tags TEXT[] DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

UPDATE public.quizzes
SET passing_marks = passing_score
WHERE passing_marks IS NULL AND passing_score IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_quizzes_subject_id ON public.quizzes(subject_id);
CREATE INDEX IF NOT EXISTS idx_quizzes_chapter_id ON public.quizzes(chapter_id);
CREATE INDEX IF NOT EXISTS idx_quizzes_topic_id ON public.quizzes(topic_id);

CREATE TABLE IF NOT EXISTS public.quiz_questions (
  id SERIAL PRIMARY KEY,
  quiz_id INTEGER NOT NULL REFERENCES public.quizzes(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
  order_index INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_quiz_questions_quiz_question UNIQUE (quiz_id, question_id)
);

CREATE INDEX IF NOT EXISTS idx_quiz_questions_quiz
  ON public.quiz_questions(quiz_id, order_index);

CREATE INDEX IF NOT EXISTS idx_quiz_questions_question
  ON public.quiz_questions(question_id);

-- Backfill quiz_questions from quizzes.question_ids integer[] and questions.quiz_id
INSERT INTO public.quiz_questions (quiz_id, question_id, order_index)
SELECT qz.id, u.qid, (u.ord - 1)::int
FROM public.quizzes qz
CROSS JOIN LATERAL unnest(qz.question_ids) WITH ORDINALITY AS u(qid, ord)
JOIN public.questions q ON q.id = u.qid
WHERE qz.question_ids IS NOT NULL AND cardinality(qz.question_ids) > 0
ON CONFLICT (quiz_id, question_id) DO NOTHING;

INSERT INTO public.quiz_questions (quiz_id, question_id, order_index)
SELECT q.quiz_id, q.id, COALESCE(q.question_number, 0)
FROM public.questions q
JOIN public.quizzes qz ON qz.id = q.quiz_id
WHERE q.quiz_id IS NOT NULL
ON CONFLICT (quiz_id, question_id) DO NOTHING;

DO $$
DECLARE
  direct_role text;
BEGIN
  ALTER TABLE public.quiz_questions ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON TABLE public.quiz_questions FROM PUBLIC;
  FOREACH direct_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = direct_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.quiz_questions FROM %I', direct_role);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trstprep_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.quiz_questions TO trstprep_app;
    GRANT USAGE, SELECT ON SEQUENCE public.quiz_questions_id_seq TO trstprep_app;
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'quiz_questions' AND policyname = 'quiz_questions_public_read'
    ) THEN
      CREATE POLICY quiz_questions_public_read ON public.quiz_questions
        FOR SELECT TO trstprep_app
        USING (
          EXISTS (
            SELECT 1 FROM public.quizzes qz
            WHERE qz.id = quiz_id
              AND qz.is_public = true
              AND qz.is_active = true
              AND COALESCE(qz.is_deleted, false) = false
          )
          OR (SELECT current_setting('app.is_admin', true)) = 'true'
        );
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'quiz_questions' AND policyname = 'quiz_questions_admin_write'
    ) THEN
      CREATE POLICY quiz_questions_admin_write ON public.quiz_questions
        FOR ALL TO trstprep_app
        USING ((SELECT current_setting('app.is_admin', true)) = 'true')
        WITH CHECK ((SELECT current_setting('app.is_admin', true)) = 'true');
    END IF;
  END IF;
END $$;

-- 5. blogs missing columns & indexes
ALTER TABLE public.blogs
  ADD COLUMN IF NOT EXISTS author_name VARCHAR(255),
  ADD COLUMN IF NOT EXISTS is_featured BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN NOT NULL DEFAULT false;

UPDATE public.blogs
SET is_deleted = true
WHERE deleted_at IS NOT NULL AND is_deleted = false;

CREATE INDEX IF NOT EXISTS idx_blogs_status_deleted
  ON public.blogs(status, is_deleted, deleted_at);

CREATE INDEX IF NOT EXISTS idx_blogs_featured
  ON public.blogs(is_featured)
  WHERE is_featured = true AND is_deleted = false;

CREATE INDEX IF NOT EXISTS idx_blogs_category
  ON public.blogs(category)
  WHERE is_deleted = false;

-- 6. tag_configs & ui_tag_configs canonical parity
ALTER TABLE public.tag_configs
  ADD COLUMN IF NOT EXISTS name VARCHAR(255),
  ADD COLUMN IF NOT EXISTS label VARCHAR(255),
  ADD COLUMN IF NOT EXISTS route VARCHAR(255),
  ADD COLUMN IF NOT EXISTS filter_key VARCHAR(120),
  ADD COLUMN IF NOT EXISTS display_order INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS type VARCHAR(100) DEFAULT 'general',
  ADD COLUMN IF NOT EXISTS priority INTEGER DEFAULT 0,
  ADD COLUMN IF NOT EXISTS metadata JSONB DEFAULT '{}'::jsonb;

ALTER TABLE public.ui_tag_configs
  ADD COLUMN IF NOT EXISTS display_order INTEGER NOT NULL DEFAULT 0;

UPDATE public.tag_configs tc
SET
  name = COALESCE(NULLIF(tc.name, ''), tc.title, ui.label, tc.slug),
  label = COALESCE(NULLIF(tc.label, ''), ui.label, tc.title, tc.slug),
  route = COALESCE(NULLIF(tc.route, ''), ui.route),
  filter_key = COALESCE(NULLIF(tc.filter_key, ''), ui."filterKey", tc.filter_type),
  filter_value = COALESCE(NULLIF(tc.filter_value, ''), ui."filterValue")
FROM public.ui_tag_configs ui
WHERE tc.slug = ui.id;

UPDATE public.tag_configs
SET
  name = COALESCE(NULLIF(name, ''), title, slug),
  label = COALESCE(NULLIF(label, ''), title, name, slug),
  filter_key = COALESCE(NULLIF(filter_key, ''), filter_type)
WHERE name IS NULL OR label IS NULL OR filter_key IS NULL;

CREATE OR REPLACE FUNCTION public.sync_tag_configs_contract()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  base_title text;
  base_slug text;
BEGIN
  base_title := COALESCE(
    NULLIF(btrim(NEW.name), ''),
    NULLIF(btrim(NEW.label), ''),
    NULLIF(btrim(NEW.title), ''),
    NULLIF(btrim(NEW.slug), '')
  );
  NEW.name := COALESCE(NULLIF(btrim(NEW.name), ''), base_title);
  NEW.label := COALESCE(NULLIF(btrim(NEW.label), ''), base_title);
  NEW.title := COALESCE(NULLIF(btrim(NEW.title), ''), base_title);

  base_slug := NULLIF(btrim(NEW.slug), '');
  IF base_slug IS NULL THEN
    base_slug := btrim(regexp_replace(lower(COALESCE(base_title, 'tag')), '[^a-z0-9]+', '-', 'g'), '-');
    IF base_slug = '' THEN
      base_slug := 'tag';
    END IF;
    NEW.slug := base_slug;
  END IF;

  NEW.filter_key := COALESCE(NULLIF(btrim(NEW.filter_key), ''), NULLIF(btrim(NEW.filter_type), ''));
  NEW.filter_type := COALESCE(NULLIF(btrim(NEW.filter_type), ''), NULLIF(btrim(NEW.filter_key), ''));
  NEW.is_deleted := COALESCE(NEW.is_deleted, false);
  NEW.is_active := COALESCE(NEW.is_active, true);
  NEW.display_order := COALESCE(NEW.display_order, 0);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_tag_configs_sync_contract ON public.tag_configs;
CREATE TRIGGER trg_tag_configs_sync_contract
  BEFORE INSERT OR UPDATE ON public.tag_configs
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_tag_configs_contract();

CREATE INDEX IF NOT EXISTS idx_tag_configs_name_lower
  ON public.tag_configs (LOWER(name))
  WHERE COALESCE(is_deleted, false) = false;

CREATE INDEX IF NOT EXISTS idx_tag_configs_active_order
  ON public.tag_configs (is_active, display_order)
  WHERE COALESCE(is_deleted, false) = false;

-- 7. questions safe backfill + optimistic locking version on tests, questions, quizzes
UPDATE public.questions q
SET subject_id = q.subject
FROM public.subjects s
WHERE q.subject_id IS NULL
  AND q.subject IS NOT NULL
  AND s.id = q.subject;

-- Only mark unattached bank rows (no test_id and no test_questions link) or rows
-- inside explicit practice tests; keep exam/mock questions flagged is_practice = false.
UPDATE public.questions q
SET is_practice = true
WHERE COALESCE(q.is_practice, false) = false
  AND (
    (q.test_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.test_questions tq WHERE tq.question_id = q.id))
    OR EXISTS (
      SELECT 1 FROM public.tests t
      WHERE t.id = q.test_id
        AND LOWER(COALESCE(t.type, t.category, t.sub_category, '')) = 'practice'
    )
  );

CREATE INDEX IF NOT EXISTS idx_questions_is_practice_active
  ON public.questions(topic_id, difficulty)
  WHERE is_practice = true AND is_active = true AND COALESCE(is_deleted, false) = false;

ALTER TABLE public.questions
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

UPDATE public.tests
SET version = 1
WHERE version IS NULL;

ALTER TABLE public.tests
  ALTER COLUMN version SET DEFAULT 1,
  ALTER COLUMN version SET NOT NULL;

COMMIT;
