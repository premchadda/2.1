-- Optional candidate acceleration for the exact restricted backend role.
-- Do not change index-table RLS, leakproof properties, or raw-data privileges.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.question_fts_candidate_ids(p_query text, p_dictionary text)
RETURNS bigint[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
AS $function$
DECLARE
  candidate_ids bigint[];
BEGIN
  IF p_query IS NULL OR char_length(p_query) > 2000
    OR octet_length(p_query) > 8000 OR btrim(p_query) = ''
    OR p_dictionary IS NULL OR p_dictionary NOT IN ('english','simple') THEN
    RAISE EXCEPTION 'Invalid search input' USING ERRCODE = '22023';
  END IF;

  -- Every visible candidate must pass the same helper as migration 204 RLS.
  -- 129 indicates overflow, not an exact count or a public page. Only IDs
  -- are returned; the invoker must recheck all filters, row policy and rank.
  IF p_dictionary = 'simple' THEN
    SELECT COALESCE(array_agg(c.id), ARRAY[]::bigint[]) INTO candidate_ids
    FROM (
      SELECT i.id
      FROM public.question_search_index i
      WHERE to_tsvector('pg_catalog.simple'::regconfig, COALESCE(i.search_text,''::text))
          @@ plainto_tsquery('pg_catalog.simple'::regconfig,p_query)
        AND public.can_read_question_search(i.question_id)
      LIMIT 129
    ) c;
  ELSE
    SELECT COALESCE(array_agg(c.id), ARRAY[]::bigint[]) INTO candidate_ids
    FROM (
      SELECT i.id
      FROM public.question_search_index i
      WHERE to_tsvector('pg_catalog.english'::regconfig, COALESCE(i.search_text,''::text))
          @@ plainto_tsquery('pg_catalog.english'::regconfig,p_query)
        AND public.can_read_question_search(i.question_id)
      LIMIT 129
    ) c;
  END IF;
  RETURN candidate_ids;
END;
$function$;

REVOKE ALL ON FUNCTION public.question_fts_candidate_ids(text,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.question_fts_candidate_ids(text,text) TO trstprep_app;
COMMIT;
