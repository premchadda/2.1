-- Store exact series/stage pairs without changing existing category assignments.
BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.test_categories
  ADD COLUMN IF NOT EXISTS series_stage_scopes JSONB
  CHECK (
    series_stage_scopes IS NULL
    OR jsonb_typeof(series_stage_scopes) = 'array'
  );

COMMENT ON COLUMN public.test_categories.series_stage_scopes IS
  'Allowed pairs [{seriesId,stageId}]. NULL inherits the independent legacy series and stage scopes. An empty array allows no pairs.';

COMMIT;
