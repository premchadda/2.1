-- Season linkage is additive. Existing unassigned series remain unassigned.
-- Do not infer a historical season from a title, slug, or current year.
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.test_series ADD COLUMN IF NOT EXISTS season_id integer;

CREATE UNIQUE INDEX IF NOT EXISTS idx_exam_seasons_id_exam_id
  ON public.exam_seasons (id, exam_id);
CREATE INDEX IF NOT EXISTS idx_test_series_season_id
  ON public.test_series (season_id) WHERE season_id IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.test_series'::regclass AND conname = 'test_series_season_exam_required'
  ) THEN
    ALTER TABLE public.test_series ADD CONSTRAINT test_series_season_exam_required
      CHECK (season_id IS NULL OR exam_id IS NOT NULL) NOT VALID;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.test_series'::regclass AND conname = 'test_series_season_exam_fkey'
  ) THEN
    ALTER TABLE public.test_series ADD CONSTRAINT test_series_season_exam_fkey
      FOREIGN KEY (season_id, exam_id) REFERENCES public.exam_seasons (id, exam_id)
      ON DELETE SET NULL (season_id) NOT VALID;
  END IF;
END $$;
