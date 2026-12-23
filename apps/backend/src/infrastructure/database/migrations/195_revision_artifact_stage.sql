-- STAGING ONLY: do not apply to production until full correctness/security/performance approval.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE TABLE assessment_revision_artifacts (
 artifact_hash text PRIMARY KEY CHECK(artifact_hash ~ '^[0-9a-f]{64}$'), revision_id uuid NOT NULL REFERENCES test_revisions(id),
 body jsonb NOT NULL CHECK(jsonb_typeof(body) IS NOT DISTINCT FROM 'object' AND jsonb_typeof(body->'questionBodies') IS NOT DISTINCT FROM 'array' AND jsonb_typeof(body->'passageBodies') IS NOT DISTINCT FROM 'array'),
 question_count int GENERATED ALWAYS AS (jsonb_array_length(body->'questionBodies')) STORED NOT NULL,
 passage_count int GENERATED ALWAYS AS (jsonb_array_length(body->'passageBodies')) STORED NOT NULL,
 CHECK(artifact_hash=encode(sha256(convert_to(jsonb_build_array(revision_id,body)::text,'UTF8')),'hex')), UNIQUE(artifact_hash,revision_id));
ALTER TABLE attempts ADD COLUMN artifact_hash text, ADD CHECK (artifact_hash IS NULL OR test_revision_id IS NOT NULL), ADD FOREIGN KEY(artifact_hash,test_revision_id) REFERENCES assessment_revision_artifacts(artifact_hash,revision_id);
CREATE INDEX attempt_artifact_idx ON attempts(artifact_hash) WHERE artifact_hash IS NOT NULL;
ALTER TABLE attempt_question_snapshots ADD COLUMN content_ordinal int CHECK(content_ordinal>=0);
ALTER TABLE attempt_passage_snapshots ADD COLUMN content_ordinal int CHECK(content_ordinal>=0);
ALTER TABLE assessment_revision_artifacts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON assessment_revision_artifacts FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT ON assessment_revision_artifacts TO trstprep_app;
CREATE POLICY artifact_insert ON assessment_revision_artifacts FOR INSERT TO trstprep_app WITH CHECK((current_user_id_setting() IS NOT NULL OR current_is_admin()) AND EXISTS(SELECT 1 FROM test_revisions r WHERE r.id=assessment_revision_artifacts.revision_id AND r.status='published'));
CREATE POLICY artifact_read ON assessment_revision_artifacts FOR SELECT TO trstprep_app USING((SELECT current_is_admin()) OR EXISTS(SELECT 1 FROM attempts a WHERE a.artifact_hash=assessment_revision_artifacts.artifact_hash AND a.user_id=(SELECT current_user_id_setting())));
CREATE FUNCTION persist_revision_manifest(p_attempt int,p_owner int,p_test int,p_artifact text,p_questions jsonb,p_passages jsonb) RETURNS TABLE(id int,question_count bigint,passage_count bigint) LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE q_count bigint; p_count bigint; expected_q int; expected_p int;
BEGIN
 IF p_artifact IS NULL OR p_artifact !~ '^[0-9a-f]{64}$' OR jsonb_typeof(p_questions) IS DISTINCT FROM 'array' OR jsonb_array_length(p_questions)=0 OR jsonb_typeof(p_passages) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid manifest'; END IF;
 PERFORM 1 FROM public.attempts AS a JOIN public.test_revisions r ON r.id=a.test_revision_id AND r.test_id=a.test_id WHERE a.id=p_attempt AND a.user_id=p_owner AND a.test_id=p_test AND a.is_deleted IS NOT TRUE AND r.status IN ('published','superseded') FOR UPDATE OF a;
 IF NOT FOUND THEN RAISE EXCEPTION 'Attempt owner is unavailable'; END IF;
 IF EXISTS(SELECT 1 FROM public.attempt_question_snapshots s WHERE s.attempt_id=p_attempt) OR EXISTS(SELECT 1 FROM public.attempt_passage_snapshots s WHERE s.attempt_id=p_attempt) THEN RAISE EXCEPTION 'Attempt snapshot already exists'; END IF;
 UPDATE public.attempts a SET artifact_hash=p_artifact WHERE a.id=p_attempt AND a.artifact_hash IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Artifact pin already exists'; END IF;
 SELECT a.question_count,a.passage_count INTO expected_q,expected_p FROM public.assessment_revision_artifacts a WHERE a.artifact_hash=p_artifact;
 IF NOT FOUND OR expected_q<>jsonb_array_length(p_questions) OR expected_p<>jsonb_array_length(p_passages) THEN RAISE EXCEPTION 'Artifact count mismatch'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_questions) AS j(v) WHERE j.v->'metadata'->>'snapshotFormat' IS DISTINCT FROM '2' OR jsonb_typeof(j.v->'metadata') IS DISTINCT FROM 'object') THEN RAISE EXCEPTION 'Invalid question metadata'; END IF;
 IF (SELECT count(DISTINCT (v->>'content_ordinal')::int) FROM jsonb_array_elements(p_questions) AS j(v) WHERE (v->>'content_ordinal')::int BETWEEN 0 AND expected_q-1)<>expected_q THEN RAISE EXCEPTION 'Artifact question ordinal mismatch'; END IF;
 IF (SELECT count(DISTINCT (v->>'content_ordinal')::int) FROM jsonb_array_elements(p_passages) AS j(v) WHERE (v->>'content_ordinal')::int BETWEEN 0 AND expected_p-1)<>expected_p THEN RAISE EXCEPTION 'Artifact passage ordinal mismatch'; END IF;
 INSERT INTO public.attempt_question_snapshots(attempt_id,question_id,question_version_id,question_number,text,options,correct_answer,explanation,marks,negative_marks,difficulty,question_type,section,section_id,order_index,metadata,content_ordinal)
 SELECT p_attempt,q.question_id,q.question_version_id,q.question_number,'',q.options,q.correct_answer,NULL,q.marks,q.negative_marks,q.difficulty,q.question_type,q.section,q.section_id,q.order_index,q.metadata,q.content_ordinal
 FROM jsonb_to_recordset(p_questions) AS q(question_id int,question_version_id int,question_number int,options jsonb,correct_answer int,marks numeric,negative_marks numeric,difficulty text,question_type text,section text,section_id int,order_index int,metadata jsonb,content_ordinal int);
 GET DIAGNOSTICS q_count=ROW_COUNT;
 INSERT INTO public.attempt_passage_snapshots(attempt_id,passage_id,passage_version_id,passage_key,title,content,content_hi,metadata,content_ordinal)
 SELECT p_attempt,p.passage_id,p.passage_version_id,p.passage_key,NULL,'',NULL,'{}'::jsonb,p.content_ordinal
 FROM jsonb_to_recordset(p_passages) AS p(passage_id int,passage_version_id uuid,passage_key text,content_ordinal int);
 GET DIAGNOSTICS p_count=ROW_COUNT;
 IF q_count<>expected_q OR p_count<>expected_p THEN RAISE EXCEPTION 'Incomplete artifact manifest'; END IF;
 UPDATE public.attempts a SET metadata=COALESCE(a.metadata,'{}'::jsonb)||jsonb_build_object('questionSnapshotCount',q_count,'artifactSnapshot',true) WHERE a.id=p_attempt;
 IF NOT FOUND THEN RAISE EXCEPTION 'Attempt marker missing'; END IF;
 RETURN QUERY SELECT p_attempt,q_count,p_count;
END $$;
REVOKE ALL ON FUNCTION persist_revision_manifest(int,int,int,text,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION persist_revision_manifest(int,int,int,text,jsonb,jsonb) TO trstprep_app;

CREATE FUNCTION guard_attempt_artifact_pin() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE table_owner text; trusted boolean;
BEGIN
 IF TG_OP='INSERT' AND NEW.artifact_hash IS NULL THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND NEW.artifact_hash IS NOT DISTINCT FROM OLD.artifact_hash AND (OLD.artifact_hash IS NULL OR (NEW.test_revision_id IS NOT DISTINCT FROM OLD.test_revision_id AND NEW.test_id IS NOT DISTINCT FROM OLD.test_id AND NEW.user_id IS NOT DISTINCT FROM OLD.user_id)) THEN RETURN NEW; END IF;
 SELECT pg_get_userbyid(relowner) INTO table_owner FROM pg_class WHERE oid=TG_RELID;
 trusted:=current_user='trstprep_app' OR current_user=table_owner;
 IF TG_OP='INSERT' THEN
  IF NOT trusted THEN RAISE EXCEPTION 'Untrusted artifact pin'; END IF;
 ELSIF NEW.artifact_hash IS DISTINCT FROM OLD.artifact_hash THEN
  IF NOT trusted OR (OLD.artifact_hash IS NOT NULL AND current_user<>table_owner) THEN RAISE EXCEPTION 'Immutable artifact pin'; END IF;
 END IF;
 IF TG_OP='UPDATE' AND OLD.artifact_hash IS NOT NULL AND (NEW.test_revision_id IS DISTINCT FROM OLD.test_revision_id OR NEW.test_id IS DISTINCT FROM OLD.test_id OR NEW.user_id IS DISTINCT FROM OLD.user_id) AND current_user<>table_owner THEN RAISE EXCEPTION 'Immutable artifact revision'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_attempt_artifact_pin BEFORE INSERT OR UPDATE OF artifact_hash,test_revision_id,test_id,user_id ON attempts FOR EACH ROW EXECUTE FUNCTION guard_attempt_artifact_pin();
CREATE FUNCTION guard_snapshot_content_ordinal() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE table_owner text; trusted boolean;
BEGIN
 IF TG_OP='INSERT' AND NEW.content_ordinal IS NULL THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND NEW.content_ordinal IS NOT DISTINCT FROM OLD.content_ordinal THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' AND current_user='trstprep_app' THEN RETURN NEW; END IF;
 SELECT pg_get_userbyid(relowner) INTO table_owner FROM pg_class WHERE oid=TG_RELID;
 trusted:=current_user='trstprep_app' OR current_user=table_owner;
 IF TG_OP='INSERT' THEN IF NOT trusted THEN RAISE EXCEPTION 'Untrusted content ordinal'; END IF;
 ELSIF NEW.content_ordinal IS DISTINCT FROM OLD.content_ordinal THEN
  IF NOT trusted OR (OLD.content_ordinal IS NOT NULL AND current_user<>table_owner) THEN RAISE EXCEPTION 'Immutable content ordinal'; END IF;
 END IF; RETURN NEW;
END $$;
CREATE TRIGGER guard_snapshot_content_ordinal BEFORE INSERT OR UPDATE OF content_ordinal ON attempt_question_snapshots FOR EACH ROW EXECUTE FUNCTION guard_snapshot_content_ordinal();
CREATE TRIGGER guard_snapshot_content_ordinal BEFORE INSERT OR UPDATE OF content_ordinal ON attempt_passage_snapshots FOR EACH ROW EXECUTE FUNCTION guard_snapshot_content_ordinal();

COMMIT;
