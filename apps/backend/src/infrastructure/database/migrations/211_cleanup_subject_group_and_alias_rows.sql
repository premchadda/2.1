-- 210_cleanup_subject_group_and_alias_rows.sql
-- Forward-only, idempotent cleanup for subject group labels and alias rows:
--   1. Re-assert subject_group on General Awareness / General Science subjects
--      (matches migrations 081/083).
--   2. Ensure 'Logical Reasoning' is registered as a section alias for
--      'General Intelligence & Reasoning' (matches admin-sections.js).
--   3. Safely soft-delete unreferenced standalone subject rows whose slug/name
--      collides with a subject group label ('general-awareness', 'general-knowledge',
--      'gk', 'general-science') or section alias ('logical-reasoning').
--      Rows with ANY linked child subject, chapter, unit, part, study material,
--      question, or test section are left untouched (recoverable via Recycle Bin).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. Re-assert canonical subject_group values
UPDATE public.subjects
   SET subject_group = 'General Awareness'
 WHERE slug IN (
   'current-affairs', 'history', 'geography', 'polity', 'economy', 'static-gk'
 )
   AND COALESCE(is_deleted, false) = false
   AND subject_group IS DISTINCT FROM 'General Awareness';

UPDATE public.subjects
   SET subject_group = 'General Science'
 WHERE slug IN ('physics', 'chemistry', 'biology')
   AND COALESCE(is_deleted, false) = false
   AND subject_group IS DISTINCT FROM 'General Science';

-- 2. Ensure 'Logical Reasoning' is recorded as an alias, never a group
INSERT INTO public.section_aliases (canonical_name, alias_name)
VALUES ('General Intelligence & Reasoning', 'Logical Reasoning')
ON CONFLICT (alias_name) DO NOTHING;

-- 3. Soft-delete unreferenced stray group-label and alias rows in public.subjects
UPDATE public.subjects s
   SET is_deleted = true,
       is_active = false,
       deleted_at = COALESCE(s.deleted_at, NOW()),
       deleted_reason = COALESCE(
         s.deleted_reason,
         CASE
           WHEN lower(s.slug) = 'logical-reasoning' OR lower(s.name) = 'logical reasoning'
             THEN 'Section alias of General Intelligence & Reasoning (not a subject group)'
           ELSE 'Subject group label row (not a standalone subject)'
         END
       )
 WHERE COALESCE(s.is_deleted, false) = false
   AND (
     lower(s.slug) IN ('general-awareness', 'general-knowledge', 'gk', 'general-science', 'logical-reasoning')
     OR lower(s.name) IN ('general awareness', 'general knowledge', 'general science', 'logical reasoning')
   )
   AND NOT EXISTS (
     SELECT 1 FROM public.subjects c
      WHERE c.parent_id = s.id AND COALESCE(c.is_deleted, false) = false
   )
   AND NOT EXISTS (
     SELECT 1 FROM public.subject_chapters ch
      WHERE ch.subject_id = s.id AND COALESCE(ch.is_deleted, false) = false
   )
   AND NOT EXISTS (
     SELECT 1 FROM public.subject_units u
      WHERE u.subject_id = s.id AND COALESCE(u.is_deleted, false) = false
   )
   AND NOT EXISTS (
     SELECT 1 FROM public.subject_parts p
      WHERE p.subject_id = s.id AND COALESCE(p.is_deleted, false) = false
   )
   AND NOT EXISTS (
     SELECT 1 FROM public.study_materials sm
      WHERE sm.subject_id = s.id AND COALESCE(sm.is_deleted, false) = false
   )
   AND NOT EXISTS (
     SELECT 1 FROM public.questions q
      WHERE q.subject_id = s.id AND COALESCE(q.is_deleted, false) = false
   )
   AND NOT EXISTS (
     SELECT 1 FROM public.test_sections ts
      WHERE ts.subject_id = s.id AND COALESCE(ts.is_deleted, false) = false
   );

COMMIT;
