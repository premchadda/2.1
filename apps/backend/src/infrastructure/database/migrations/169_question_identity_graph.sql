-- Keep official source identity independent of editorial variants and test placements.
BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.official_question_occurrences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  paper_key text NOT NULL CHECK (length(paper_key) BETWEEN 1 AND 100 AND btrim(paper_key) = paper_key),
  question_key text NOT NULL CHECK (length(question_key) BETWEEN 1 AND 100 AND btrim(question_key) = question_key),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (paper_key, question_key)
);

CREATE TABLE IF NOT EXISTS public.question_families (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seed_occurrence_id uuid UNIQUE REFERENCES public.official_question_occurrences(id),
  title text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.question_variants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL REFERENCES public.question_families(id),
  question_id integer UNIQUE REFERENCES public.questions(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS question_variants_family_idx ON public.question_variants(family_id);

CREATE TABLE IF NOT EXISTS public.official_question_occurrence_revisions (
  occurrence_id uuid NOT NULL REFERENCES public.official_question_occurrences(id),
  revision integer NOT NULL CHECK (revision > 0),
  variant_id uuid NOT NULL UNIQUE REFERENCES public.question_variants(id),
  test_id integer REFERENCES public.tests(id) ON DELETE SET NULL,
  source_position integer NOT NULL CHECK (source_position > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (occurrence_id, revision),
  UNIQUE (test_id, source_position)
);

CREATE INDEX IF NOT EXISTS assets_version_lookup_idx
  ON public.assets ((metadata->>'assetId'), (metadata->>'versionId'))
  WHERE metadata ? 'versionId';

DO $$
DECLARE
  relation text;
  direct_role text;
BEGIN
  FOREACH relation IN ARRAY ARRAY[
    'official_question_occurrences', 'question_families',
    'question_variants', 'official_question_occurrence_revisions'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', relation);
    FOREACH direct_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = direct_role) THEN
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', relation, direct_role);
      END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trstprep_app') THEN
      EXECUTE format('GRANT SELECT, INSERT ON TABLE public.%I TO trstprep_app', relation);
      IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public' AND tablename = relation AND policyname = 'question_identity_admin'
      ) THEN
        EXECUTE format(
          'CREATE POLICY question_identity_admin ON public.%I TO trstprep_app
           USING ((SELECT current_setting(''app.is_admin'', true)) = ''true'')
           WITH CHECK ((SELECT current_setting(''app.is_admin'', true)) = ''true'')', relation
        );
      END IF;
    END IF;
  END LOOP;
END $$;

COMMIT;
