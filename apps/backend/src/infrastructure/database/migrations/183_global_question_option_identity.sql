-- Treat UUIDs as globally reserved option identities. Preserve legacy hashes
-- and do not rewrite IDs recorded by published revisions or old attempts.
SET LOCAL lock_timeout = '5s';
LOCK TABLE public.questions IN SHARE ROW EXCLUSIVE MODE;

CREATE SCHEMA IF NOT EXISTS trstprep_internal;
REVOKE ALL ON SCHEMA trstprep_internal FROM PUBLIC;

CREATE TABLE trstprep_internal.question_option_uuid_claims (
    option_id uuid PRIMARY KEY,
    question_id integer REFERENCES public.questions(id) ON DELETE SET NULL
);
CREATE INDEX question_option_uuid_claims_question_idx
    ON trstprep_internal.question_option_uuid_claims(question_id);
ALTER TABLE trstprep_internal.question_option_uuid_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON trstprep_internal.question_option_uuid_claims FROM PUBLIC;

-- The unique index makes concurrent claims safe. Historical claims remain
-- reserved if an option is removed or its question is hard-deleted.
CREATE FUNCTION trstprep_internal.claim_question_option_uuids()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
    option_uuid uuid;
BEGIN
    IF TG_OP = 'UPDATE' AND NEW.option_ids IS NOT DISTINCT FROM OLD.option_ids THEN
        RETURN NEW;
    END IF;

    FOR option_uuid IN
        SELECT value::uuid
        FROM pg_catalog.unnest(NEW.option_ids) AS ids(value)
        WHERE value ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        ORDER BY value::uuid
    LOOP
        INSERT INTO trstprep_internal.question_option_uuid_claims (option_id, question_id)
        VALUES (option_uuid, NEW.id)
        ON CONFLICT (option_id) DO UPDATE
        SET question_id = EXCLUDED.question_id
        WHERE question_option_uuid_claims.question_id = EXCLUDED.question_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Option UUID is already reserved by another question'
                USING ERRCODE = '23505', CONSTRAINT = 'question_option_uuid_claims_pkey';
        END IF;
    END LOOP;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION trstprep_internal.claim_question_option_uuids() FROM PUBLIC;

CREATE TRIGGER trg_claim_question_option_uuids
    AFTER INSERT OR UPDATE OF option_ids, options, options_hi
    ON public.questions
    FOR EACH ROW EXECUTE FUNCTION trstprep_internal.claim_question_option_uuids();

-- Legacy insert callers can omit IDs. Generate only when no prior identity
-- exists; editing existing options must reconcile IDs in the application.
CREATE FUNCTION trstprep_internal.ensure_question_option_shape()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
    displayed_count integer := COALESCE(NULLIF(cardinality(NEW.options), 0), cardinality(NEW.options_hi), 0);
BEGIN
    IF displayed_count > 0 AND NEW.option_ids IS NULL
       AND (TG_OP = 'INSERT' OR OLD.option_ids IS NULL) THEN
        SELECT array_agg(gen_random_uuid()::text ORDER BY position)
        INTO NEW.option_ids
        FROM generate_series(1, displayed_count) AS positions(position);
    END IF;

    IF COALESCE(cardinality(NEW.option_ids), 0) <> displayed_count
       OR COALESCE(array_ndims(NEW.option_ids), 1) <> 1
       OR (COALESCE(cardinality(NEW.options_hi), 0) > 0
           AND cardinality(NEW.options_hi) <> displayed_count) THEN
        RAISE EXCEPTION 'Question option IDs must match the displayed choices'
            USING ERRCODE = '23514';
    END IF;

    IF (
        SELECT count(*) <> count(DISTINCT lower(value))
        FROM unnest(NEW.option_ids) AS ids(value)
    ) THEN
        RAISE EXCEPTION 'Question option IDs must be unique and non-null'
            USING ERRCODE = '23514';
    END IF;

    IF COALESCE(cardinality(NEW.correct_option_ids), 0) > 0 AND NEW.option_ids IS NULL THEN
        RAISE EXCEPTION 'Correct option IDs require option IDs'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION trstprep_internal.ensure_question_option_shape() FROM PUBLIC;

-- Trigger names sort lexically: assign IDs before migration 182 validates them.
CREATE TRIGGER trg_00_ensure_question_option_shape
    BEFORE INSERT OR UPDATE OF option_ids, correct_option_ids, options, options_hi
    ON public.questions
    FOR EACH ROW EXECUTE FUNCTION trstprep_internal.ensure_question_option_shape();

-- Fail on duplicate UUIDs instead of silently merging historical identities.
INSERT INTO trstprep_internal.question_option_uuid_claims (option_id, question_id)
SELECT value::uuid, q.id
FROM public.questions AS q
CROSS JOIN LATERAL unnest(q.option_ids) AS ids(value)
WHERE value ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

UPDATE public.questions
SET option_ids = NULL
WHERE option_ids IS NULL
  AND COALESCE(NULLIF(cardinality(options), 0), cardinality(options_hi), 0) > 0;

ALTER TABLE public.questions ADD CONSTRAINT questions_option_identity_cardinality
    CHECK (COALESCE(cardinality(option_ids), 0) =
           COALESCE(NULLIF(cardinality(options), 0), cardinality(options_hi), 0)
           AND (COALESCE(cardinality(options_hi), 0) = 0
                OR cardinality(options_hi) = cardinality(option_ids)));
