-- Migration 180: group_messages soft-delete pair + missing FK supporting indexes
SET LOCAL lock_timeout = '5s';

-- group_messages already carries is_deleted; add the matching deleted_at timestamp.
ALTER TABLE public.group_messages ADD COLUMN IF NOT EXISTS deleted_at timestamp with time zone;

-- Supporting B-Tree indexes for foreign-key columns with no leading index
-- (found via pg_index leading-column check against the live schema).
CREATE INDEX IF NOT EXISTS idx_catalog_quiz_attempts_quiz_id ON public.catalog_quiz_attempts (quiz_id);
CREATE INDEX IF NOT EXISTS idx_series_stage_categories_stage_id ON public.series_stage_categories (stage_id);
CREATE INDEX IF NOT EXISTS idx_stage_config_versions_exam_id ON public.stage_config_versions (exam_id);
CREATE INDEX IF NOT EXISTS idx_stage_syllabi_exam_id ON public.stage_syllabi (exam_id);
