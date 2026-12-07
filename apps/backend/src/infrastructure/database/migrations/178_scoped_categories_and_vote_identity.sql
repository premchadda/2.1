-- Add exact category assignments without expanding legacy independent arrays.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.series_stage_categories (
  series_id integer NOT NULL REFERENCES public.test_series(id) ON DELETE CASCADE,
  stage_id integer NOT NULL REFERENCES public.stages(id) ON DELETE CASCADE,
  category_id integer NOT NULL REFERENCES public.test_categories(id) ON DELETE CASCADE,
  local_label text,
  parent_category_id integer,
  is_visible boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  PRIMARY KEY (series_id, stage_id, category_id),
  CONSTRAINT scoped_category_not_self_parent CHECK (parent_category_id IS DISTINCT FROM category_id),
  CONSTRAINT scoped_category_parent FOREIGN KEY (series_id, stage_id, parent_category_id)
    REFERENCES public.series_stage_categories(series_id, stage_id, category_id)
    DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX IF NOT EXISTS series_stage_categories_category_idx
  ON public.series_stage_categories(category_id);

-- Only explicit, valid pairs are migrated; NULL legacy scopes are not a
-- license to create every possible series/stage combination.
INSERT INTO public.series_stage_categories(series_id, stage_id, category_id)
SELECT DISTINCT ts.id, st.id, c.id
FROM public.test_categories c
CROSS JOIN LATERAL jsonb_array_elements(COALESCE(c.series_stage_scopes, '[]'::jsonb)) pair
JOIN public.test_series ts ON ts.id::text = pair->>'seriesId'
JOIN public.stages st ON st.id::text = pair->>'stageId'
WHERE st.exam_id = ts.exam_id
  AND (st.id = ts.stage_id OR st.id = ANY(ts.stages))
ON CONFLICT DO NOTHING;

-- Existing tests are evidence of a specific assignment, not guessed scope.
INSERT INTO public.series_stage_categories(series_id, stage_id, category_id)
SELECT DISTINCT t.series_id, t.stage_id, t.test_category_id
FROM public.tests t
JOIN public.test_series ts ON ts.id = t.series_id
JOIN public.stages st ON st.id = t.stage_id
JOIN public.test_categories c ON c.id = t.test_category_id
WHERE st.exam_id = ts.exam_id
  AND (st.id = ts.stage_id OR st.id = ANY(ts.stages))
  AND c.series_stage_scopes IS NULL
ON CONFLICT DO NOTHING;

UPDATE public.series_stage_categories a
SET parent_category_id = c.parent_id
FROM public.test_categories c
WHERE a.category_id = c.id AND a.parent_category_id IS NULL
  AND c.parent_id <> c.id
  AND EXISTS (SELECT 1 FROM public.series_stage_categories p
    WHERE p.series_id = a.series_id AND p.stage_id = a.stage_id AND p.category_id = c.parent_id);

ALTER TABLE public.series_stage_categories ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.series_stage_categories FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.series_stage_categories TO trstprep_app;
CREATE POLICY scoped_category_read ON public.series_stage_categories
  FOR SELECT TO trstprep_app USING (is_visible OR current_setting('app.is_admin', true) = 'true');
CREATE POLICY scoped_category_admin ON public.series_stage_categories
  FOR ALL TO trstprep_app
  USING (current_setting('app.is_admin', true) = 'true')
  WITH CHECK (current_setting('app.is_admin', true) = 'true');

CREATE TABLE IF NOT EXISTS public.practice_approach_votes (
  approach_id integer NOT NULL REFERENCES public.question_approaches(id) ON DELETE CASCADE,
  user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (approach_id, user_id)
);
CREATE INDEX IF NOT EXISTS practice_approach_votes_user_idx ON public.practice_approach_votes(user_id);
ALTER TABLE public.practice_approach_votes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.practice_approach_votes FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.practice_approach_votes TO trstprep_app;
CREATE POLICY approach_vote_owner ON public.practice_approach_votes
  FOR ALL TO trstprep_app
  USING (user_id::text = current_setting('app.current_user_id', true)
    OR current_setting('app.is_admin', true) = 'true')
  WITH CHECK (user_id::text = current_setting('app.current_user_id', true)
    OR current_setting('app.is_admin', true) = 'true');

ALTER TABLE public.test_sections
  ADD COLUMN IF NOT EXISTS is_deleted boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by integer;

-- Preserve resource records while establishing their canonical subject IDs.
UPDATE public.study_materials m SET subject_id = s.id
FROM public.subjects s
WHERE m.subject_id IS NULL AND (lower(m.slug) = lower(s.slug) OR lower(m.title) = lower(s.name))
  AND NOT EXISTS (SELECT 1 FROM public.subjects other WHERE other.id <> s.id
    AND (lower(m.slug) = lower(other.slug) OR lower(m.title) = lower(other.name)));

-- Unmatched legacy subject-shaped resources become subjects, with their
-- original resource IDs retained. Ambiguous names/slugs remain unlinked.
INSERT INTO public.subjects(name, slug, is_active)
SELECT min(m.title), lower(m.slug), bool_or(COALESCE(m.is_active, false))
FROM public.study_materials m
WHERE m.subject_id IS NULL AND nullif(btrim(m.slug), '') IS NOT NULL
  AND nullif(btrim(m.title), '') IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.subjects s
    WHERE lower(s.slug) = lower(m.slug) OR lower(s.name) = lower(m.title))
GROUP BY lower(m.slug)
HAVING count(DISTINCT lower(m.title)) = 1;

UPDATE public.study_materials m SET subject_id = s.id
FROM public.subjects s
WHERE m.subject_id IS NULL AND lower(m.slug) = lower(s.slug)
  AND NOT EXISTS (SELECT 1 FROM public.subjects other
    WHERE other.id <> s.id AND lower(other.slug) = lower(m.slug));

COMMIT;
