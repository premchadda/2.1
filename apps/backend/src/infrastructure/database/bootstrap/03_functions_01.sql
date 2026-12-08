CREATE OR REPLACE FUNCTION public.check_orphaned_records()
 RETURNS TABLE(table_name text, column_name text, orphan_count bigint)
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
    RETURN QUERY
    SELECT 'questions'::TEXT, 'chapter_id'::TEXT, COUNT(*)::BIGINT
    FROM questions q LEFT JOIN chapters c ON q.chapter_id = c.id
    WHERE q.chapter_id IS NOT NULL AND c.id IS NULL;

    RETURN QUERY
    SELECT 'questions'::TEXT, 'topic_id'::TEXT, COUNT(*)::BIGINT
    FROM questions q LEFT JOIN topics t ON q.topic_id = t.id
    WHERE q.topic_id IS NOT NULL AND t.id IS NULL;

    RETURN QUERY
    SELECT 'questions'::TEXT, 'test_id'::TEXT, COUNT(*)::BIGINT
    FROM questions q LEFT JOIN tests t ON q.test_id = t.id
    WHERE q.test_id IS NOT NULL AND t.id IS NULL;

    RETURN QUERY
    SELECT 'test_questions'::TEXT, 'section_id'::TEXT, COUNT(*)::BIGINT
    FROM test_questions tq LEFT JOIN test_sections ts ON tq.section_id = ts.id
    WHERE tq.section_id IS NOT NULL AND ts.id IS NULL;

    RETURN QUERY
    SELECT 'tests'::TEXT, 'test_category_id'::TEXT, COUNT(*)::BIGINT
    FROM tests t LEFT JOIN test_categories tc ON t.test_category_id = tc.id
    WHERE t.test_category_id IS NOT NULL AND tc.id IS NULL;
END;
$function$;
CREATE OR REPLACE FUNCTION public.check_orphaned_records(p_table_name text DEFAULT NULL::text)
 RETURNS TABLE(source_table text, record_id integer, orphan_reason text)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  -- questions with missing parent test/test_section
  IF (p_table_name IS NULL OR p_table_name = 'questions') THEN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'questions') THEN
      RETURN QUERY
      SELECT 'questions'::text,
             q.id,
             ('references missing test_id=' || COALESCE(q.test_id::text, 'NULL'))::text
        FROM questions q
       WHERE q.test_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM tests t WHERE t.id = q.test_id);
    END IF;
  END IF;

  -- questions with missing topic
  IF (p_table_name IS NULL OR p_table_name = 'questions') THEN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'questions')
       AND EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'topics') THEN
      RETURN QUERY
      SELECT 'questions'::text,
             q.id,
             ('references missing topic_id=' || COALESCE(q.topic_id::text, 'NULL'))::text
        FROM questions q
       WHERE q.topic_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM topics t WHERE t.id = q.topic_id);
    END IF;
  END IF;

  -- attempts with missing user
  IF (p_table_name IS NULL OR p_table_name = 'attempts') THEN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'attempts')
       AND EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'users') THEN
      RETURN QUERY
      SELECT 'attempts'::text,
             a.id,
             ('references missing user_id=' || COALESCE(a.user_id::text, 'NULL'))::text
        FROM attempts a
       WHERE a.user_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = a.user_id);
    END IF;
  END IF;

  -- attempts with missing test
  IF (p_table_name IS NULL OR p_table_name = 'attempts') THEN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'attempts')
       AND EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'tests') THEN
      RETURN QUERY
      SELECT 'attempts'::text,
             a.id,
             ('references missing test_id=' || COALESCE(a.test_id::text, 'NULL'))::text
        FROM attempts a
       WHERE a.test_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM tests t WHERE t.id = a.test_id);
    END IF;
  END IF;

  -- bookmarks with missing user
  IF (p_table_name IS NULL OR p_table_name = 'bookmarks') THEN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'bookmarks')
       AND EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'users') THEN
      RETURN QUERY
      SELECT 'bookmarks'::text,
             b.id,
             ('references missing user_id=' || COALESCE(b.user_id::text, 'NULL'))::text
        FROM bookmarks b
       WHERE b.user_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = b.user_id);
    END IF;
  END IF;

  RETURN;
END;
$function$;
CREATE OR REPLACE FUNCTION public.check_user_array_referential_integrity()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  -- Validate enrolled_series referencing test_series(id)
  IF NEW.enrolled_series IS NOT NULL AND array_length(NEW.enrolled_series, 1) > 0 THEN
    IF EXISTS (
      SELECT 1 FROM unnest(NEW.enrolled_series) AS s_id
      LEFT JOIN test_series ts ON ts.id = s_id
      WHERE ts.id IS NULL
    ) THEN
      RAISE EXCEPTION 'Referential integrity violation: some series IDs in enrolled_series do not exist in test_series table.';
    END IF;
  END IF;

  -- Validate enrolled_exams referencing exams(id)
  IF NEW.enrolled_exams IS NOT NULL AND array_length(NEW.enrolled_exams, 1) > 0 THEN
    IF EXISTS (
      SELECT 1 FROM unnest(NEW.enrolled_exams) AS e_id
      LEFT JOIN exams ex ON ex.id = e_id
      WHERE ex.id IS NULL
    ) THEN
      RAISE EXCEPTION 'Referential integrity violation: some exam IDs in enrolled_exams do not exist in exams table.';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.check_user_permission(p_user_id integer, p_permission_name character varying)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  has_permission BOOLEAN;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM user_roles ur
    JOIN role_permissions rp ON ur.role_id = rp.role_id
    JOIN permissions p ON rp.permission_id = p.id
    WHERE ur.user_id = p_user_id
    AND p.name = p_permission_name
  ) INTO has_permission;

  RETURN has_permission;
END;
$function$;
CREATE OR REPLACE FUNCTION public.clean_expired_csrf_tokens()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  DELETE FROM csrf_tokens WHERE expires_at < NOW();
END;
$function$;
CREATE OR REPLACE FUNCTION public.clean_invalid_timestamps()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT table_schema, table_name, column_name
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND data_type IN (
         'timestamp without time zone',
         'timestamp with time zone',
         'date'
       )
  LOOP
    EXECUTE format(
      'UPDATE %I.%I
          SET %I = NULL
        WHERE %I IS NOT NULL
          AND (trim(%I::text) = '''' OR %I < ''1900-01-01''::timestamp OR %I > ''2200-01-01''::timestamp)',
      r.table_schema, r.table_name, r.column_name,
      r.column_name, r.column_name, r.column_name, r.column_name
    );
  END LOOP;
END;
$function$;
CREATE OR REPLACE FUNCTION public.cleanup_deleted_exam_from_users()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  UPDATE users
  SET enrolled_exams = array_remove(enrolled_exams, OLD.id)
  WHERE OLD.id = ANY(enrolled_exams);
  RETURN OLD;
END;
$function$;
CREATE OR REPLACE FUNCTION public.cleanup_deleted_series_from_users()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  UPDATE users
  SET enrolled_series = array_remove(enrolled_series, OLD.id)
  WHERE OLD.id = ANY(enrolled_series);
  RETURN OLD;
END;
$function$;
CREATE OR REPLACE FUNCTION public.current_is_admin()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_setting TEXT;
BEGIN
  v_setting := current_setting('app.is_admin', true);
  RETURN v_setting = 'true' OR v_setting = 't' OR v_setting = '1';
EXCEPTION WHEN OTHERS THEN
  RETURN FALSE;
END;
$function$;
CREATE OR REPLACE FUNCTION public.current_user_id()
 RETURNS integer
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_raw TEXT;
BEGIN
  BEGIN
    v_raw := current_setting('app.current_user_id', true);
  EXCEPTION WHEN OTHERS THEN
    v_raw := NULL;
  END;

  IF v_raw IS NULL OR v_raw = '' THEN
    RETURN NULL;
  END IF;

  RETURN v_raw::integer;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$function$;
CREATE OR REPLACE FUNCTION public.current_user_id_setting()
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_setting TEXT;
BEGIN
  v_setting := current_setting('app.current_user_id', true);
  IF v_setting IS NULL OR v_setting = '' THEN
    RETURN NULL;
  END IF;
  RETURN v_setting::integer;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$function$;
CREATE OR REPLACE FUNCTION public.db_health_summary()
 RETURNS TABLE(metric text, value bigint)
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
    RETURN QUERY SELECT 'users_total'::TEXT, COUNT(*)::BIGINT FROM users;
    RETURN QUERY SELECT 'users_with_unique_email'::TEXT, COUNT(DISTINCT email)::BIGINT FROM users WHERE email IS NOT NULL;
    RETURN QUERY SELECT 'test_series_total'::TEXT, COUNT(*)::BIGINT FROM test_series;
    RETURN QUERY SELECT 'tests_total'::TEXT, COUNT(*)::BIGINT FROM tests;
    RETURN QUERY SELECT 'questions_total'::TEXT, COUNT(*)::BIGINT FROM questions;
    RETURN QUERY SELECT 'attempts_total'::TEXT, COUNT(*)::BIGINT FROM attempts;
    RETURN QUERY SELECT 'soft_deleted_records'::TEXT, COUNT(*)::BIGINT FROM (
        SELECT id FROM questions WHERE is_deleted = true
        UNION ALL SELECT id FROM tests WHERE is_deleted = true
        UNION ALL SELECT id FROM test_series WHERE is_deleted = true
    ) sub;
    RETURN QUERY SELECT 'orphaned_questions'::TEXT, COALESCE(SUM(orphan_count), 0)::BIGINT FROM check_orphaned_records();
END;
$function$;
CREATE OR REPLACE FUNCTION public.decrypt_pii(ciphertext text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  pii_key text := current_setting('app.pgcrypto_key', true);
BEGIN
  IF ciphertext IS NULL OR ciphertext = '' THEN
    RETURN NULL;
  END IF;
  IF pii_key IS NULL OR pii_key = '' THEN
    RETURN NULL;
  END IF;
  RETURN extensions.pgp_sym_decrypt(
    CASE
      WHEN ciphertext LIKE '\x%' THEN decode(substring(ciphertext from 3), 'hex')
      ELSE ciphertext::bytea
    END,
    pii_key
  );
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$function$;
CREATE OR REPLACE FUNCTION public.document_chunks_tsv_trigger()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  NEW.tsv_content := to_tsvector('english', coalesce(NEW.content, ''));
  RETURN NEW;
END
$function$;
CREATE OR REPLACE FUNCTION public.encrypt_pii(plaintext text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  pii_key text := current_setting('app.pgcrypto_key', true);
BEGIN
  IF plaintext IS NULL OR plaintext = '' THEN
    RETURN NULL;
  END IF;
  IF pii_key IS NULL OR pii_key = '' THEN
    RETURN NULL;
  END IF;
  RETURN extensions.pgp_sym_encrypt(plaintext, pii_key, 'cipher-algo=aes256');
END;
$function$;
CREATE OR REPLACE FUNCTION public.enforce_question_option_identity()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  uuid_re CONSTANT text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  sha256_re CONSTANT text := '^[0-9a-f]{64}$';
  elem text;
  total_count integer;
  distinct_count integer;
  answer_total integer;
  answer_distinct integer;
BEGIN
  IF NEW.option_ids IS NOT NULL AND (
    TG_OP = 'INSERT'
    OR NEW.option_ids IS DISTINCT FROM OLD.option_ids
    OR NEW.options IS DISTINCT FROM OLD.options
  ) THEN
    IF array_position(NEW.option_ids, NULL) IS NOT NULL THEN
      RAISE EXCEPTION 'questions.option_ids cannot contain NULL elements';
    END IF;

    SELECT count(*), count(DISTINCT u.val)
      INTO total_count, distinct_count
    FROM unnest(NEW.option_ids) AS u(val);

    IF total_count <> distinct_count THEN
      RAISE EXCEPTION 'questions.option_ids must be unique per question';
    END IF;

    FOREACH elem IN ARRAY NEW.option_ids LOOP
      IF elem ~* uuid_re THEN
        CONTINUE;
      END IF;
      -- Legacy SHA-256 read/edit carry-over compatibility for existing rows
      -- whose unchanged options already used content-derived SHA-256 IDs.
      IF TG_OP = 'UPDATE'
         AND elem ~* sha256_re
         AND (OLD.option_ids IS NULL OR elem = ANY(OLD.option_ids)) THEN
        CONTINUE;
      END IF;
      RAISE EXCEPTION 'questions.option_ids entries for new or edited options must be valid UUIDs (got %)', elem;
    END LOOP;
  END IF;

  IF NEW.correct_option_ids IS NOT NULL AND (
    TG_OP = 'INSERT'
    OR NEW.correct_option_ids IS DISTINCT FROM OLD.correct_option_ids
    OR NEW.option_ids IS DISTINCT FROM OLD.option_ids
  ) THEN
    IF array_position(NEW.correct_option_ids, NULL) IS NOT NULL THEN
      RAISE EXCEPTION 'questions.correct_option_ids cannot contain NULL elements';
    END IF;

    SELECT count(*), count(DISTINCT u.val)
      INTO answer_total, answer_distinct
    FROM unnest(NEW.correct_option_ids) AS u(val);

    IF answer_total <> answer_distinct THEN
      RAISE EXCEPTION 'questions.correct_option_ids must be unique per question';
    END IF;

    IF NEW.option_ids IS NOT NULL THEN
      FOREACH elem IN ARRAY NEW.correct_option_ids LOOP
        IF NOT (elem = ANY(NEW.option_ids)) THEN
          RAISE EXCEPTION 'questions.correct_option_ids entry % must belong to questions.option_ids', elem;
        END IF;
      END LOOP;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.get_user_id_from_public_id(p_public_id text)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_id INTEGER;
BEGIN
  IF p_public_id IS NULL OR p_public_id = '' THEN
    RETURN NULL;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'users' AND column_name = 'public_id') THEN
    EXECUTE 'SELECT id FROM users WHERE public_id = $1 LIMIT 1'
      INTO v_id USING p_public_id;
  END IF;
  RETURN v_id;
END;
$function$;
CREATE OR REPLACE FUNCTION public.get_user_permissions(p_user_id integer)
 RETURNS TABLE(permission_name character varying, resource character varying, action character varying)
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  RETURN QUERY
  SELECT DISTINCT p.name, p.resource, p.action
  FROM user_roles ur
  JOIN role_permissions rp ON ur.role_id = rp.role_id
  JOIN permissions p ON rp.permission_id = p.id
  WHERE ur.user_id = p_user_id
  ORDER BY p.resource, p.action;
END;
$function$;
CREATE OR REPLACE FUNCTION public.get_user_public_id(p_user_id integer)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_public_id TEXT;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN NULL;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'users' AND column_name = 'public_id') THEN
    EXECUTE 'SELECT public_id FROM users WHERE id = $1 LIMIT 1'
      INTO v_public_id USING p_user_id;
  END IF;
  RETURN v_public_id;
END;
$function$;
CREATE OR REPLACE FUNCTION public.get_users_by_role(p_role_name character varying)
 RETURNS TABLE(user_id integer, user_name character varying, user_email character varying, assigned_at timestamp without time zone)
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  RETURN QUERY
  SELECT
    u.id,
    u.name,
    u.email,
    ur.created_at
  FROM user_roles ur
  JOIN users u ON ur.user_id = u.id
  JOIN roles r ON ur.role_id = r.id
  WHERE r.name = p_role_name
  ORDER BY ur.created_at DESC;
END;
$function$;
CREATE OR REPLACE FUNCTION public.is_service_role()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  RETURN current_setting('role', true) = 'service_role'
      OR current_setting('request.jwt.claim.role', true) = 'service_role';
EXCEPTION WHEN OTHERS THEN
  RETURN FALSE;
END;
$function$;
CREATE OR REPLACE FUNCTION public.log_audit_event(p_user_id integer, p_action character varying, p_entity_type character varying, p_entity_id character varying, p_old_values jsonb DEFAULT NULL::jsonb, p_new_values jsonb DEFAULT NULL::jsonb, p_details jsonb DEFAULT NULL::jsonb, p_ip_address inet DEFAULT NULL::inet, p_user_agent text DEFAULT NULL::text, p_resource character varying DEFAULT NULL::character varying, p_resource_id character varying DEFAULT NULL::character varying, p_status character varying DEFAULT 'success'::character varying, p_description text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_id UUID;
  v_has_table BOOLEAN;
  v_old_col BOOLEAN;
  v_new_col BOOLEAN;
  v_det_col BOOLEAN;
  v_res_col BOOLEAN;
  v_status_col BOOLEAN;
  v_desc_col BOOLEAN;
  v_ip_col BOOLEAN;
  v_ua_col BOOLEAN;
  v_user_col BOOLEAN;
  v_email_col BOOLEAN;
  v_name_col BOOLEAN;
  v_email TEXT;
  v_name  TEXT;
BEGIN
  v_has_table := EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'audit_logs'
  );

  IF NOT v_has_table THEN
    RETURN NULL;
  END IF;

  v_old_col    := EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'audit_logs' AND column_name = 'old_values');
  v_new_col    := EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'audit_logs' AND column_name = 'new_values');
  v_det_col    := EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'audit_logs' AND column_name = 'details');
  v_res_col    := EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'audit_logs' AND column_name = 'resource');
  v_status_col := EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'audit_logs' AND column_name = 'status');
  v_desc_col   := EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'audit_logs' AND column_name = 'description');
  v_ip_col     := EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'audit_logs' AND column_name = 'ip_address');
  v_ua_col     := EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'audit_logs' AND column_name = 'user_agent');
  v_user_col   := EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'audit_logs' AND column_name = 'user_id');
  v_email_col  := EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'audit_logs' AND column_name = 'admin_email');
  v_name_col   := EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'audit_logs' AND column_name = 'admin_name');

  -- Capture user identity at write-time
  IF p_user_id IS NOT NULL AND v_email_col THEN
    EXECUTE 'SELECT email FROM users WHERE id = $1 LIMIT 1' INTO v_email USING p_user_id;
    EXECUTE 'SELECT name FROM users WHERE id = $1 LIMIT 1' INTO v_name  USING p_user_id;
  END IF;

  EXECUTE format(
    'INSERT INTO audit_logs (
        user_id, action, entity_type, entity_id,
        old_values, new_values, details,
        resource, resource_id, status, description,
        ip_address, user_agent, admin_email, admin_name
     ) VALUES (
        $1, $2, $3, $4,
        $5, $6, $7,
        $8, $9, $10, $11,
        $12, $13, $14, $15
     )
     RETURNING id',
    'audit_logs'
  )
  USING
    p_user_id, p_action, p_entity_type, p_entity_id,
    CASE WHEN v_old_col THEN p_old_values ELSE NULL END,
    CASE WHEN v_new_col THEN p_new_values ELSE NULL END,
    CASE WHEN v_det_col THEN p_details    ELSE NULL END,
    CASE WHEN v_res_col THEN p_resource   ELSE NULL END,
    CASE WHEN v_res_col THEN p_resource_id ELSE NULL END,
    CASE WHEN v_status_col THEN p_status  ELSE NULL END,
    CASE WHEN v_desc_col THEN p_description ELSE NULL END,
    CASE WHEN v_ip_col THEN p_ip_address  ELSE NULL END,
    CASE WHEN v_ua_col THEN p_user_agent  ELSE NULL END,
    CASE WHEN v_email_col THEN v_email     ELSE NULL END,
    CASE WHEN v_name_col  THEN v_name      ELSE NULL END
  INTO v_id;

  RETURN v_id;
END;
$function$;
CREATE OR REPLACE FUNCTION public.prevent_public_id_uuid_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF NEW.public_id_uuid IS DISTINCT FROM OLD.public_id_uuid THEN
    RAISE EXCEPTION 'public_id_uuid is immutable on table % (record %)',
      TG_TABLE_NAME, OLD.id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.restore_record(p_table_name text, p_id integer)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF p_table_name IS NULL OR p_id IS NULL THEN
    RAISE EXCEPTION 'restore_record: table_name and id are required';
  END IF;

  EXECUTE format(
    'UPDATE %I
        SET is_deleted = false,
            is_active  = true,
            deleted_at = NULL,
            deleted_by = NULL,
            updated_at = NOW()
      WHERE id = $1',
    p_table_name
  ) USING p_id;
END;
$function$;
CREATE OR REPLACE FUNCTION public.rls_apply_if_table_exists(p_table text, p_sql text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name = p_table
  ) THEN
    EXECUTE p_sql;
  ELSE
    RAISE DEBUG 'rls_apply_if_table_exists: skipping %, table missing', p_table;
  END IF;
END;
$function$;
CREATE OR REPLACE FUNCTION public.rls_auto_enable()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  r        RECORD;
  v_schema TEXT;
  v_table  TEXT;
BEGIN
  FOR r IN
    SELECT * FROM pg_event_trigger_ddl_commands()
     WHERE command_tag = 'CREATE TABLE'
  LOOP
    v_schema := split_part(r.object_identity, '.', 1);
    v_table  := split_part(r.object_identity, '.', 2);

    -- Strip surrounding quotes if present
    v_schema := trim(both '"' from v_schema);
    v_table  := trim(both '"' from v_table);

    IF v_schema = 'public' AND v_table <> '' THEN
      -- Idempotent: enable only if not already enabled
      IF NOT EXISTS (
        SELECT 1 FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public'
           AND c.relname = v_table
           AND c.relrowsecurity = true
      ) THEN
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
      END IF;
    END IF;
  END LOOP;
END;
$function$;
CREATE OR REPLACE FUNCTION public.set_prefixed_public_id()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  prefix TEXT := TG_ARGV[0];
BEGIN
  -- Ensure a uuid companion exists, then derive the prefixed id from it
  -- so public_id and public_id_uuid stay consistent on insert.
  IF NEW.public_id_uuid IS NULL THEN
    NEW.public_id_uuid := gen_random_uuid();
  END IF;
  IF NEW.public_id IS NULL OR NEW.public_id = '' THEN
    NEW.public_id := prefix || NEW.public_id_uuid::text;
  END IF;
  RETURN NEW;
EXCEPTION WHEN undefined_column THEN
  -- Table lacks public_id/public_id_uuid on this install — never crash.
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.set_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.soft_delete_record(p_table_name text, p_id integer, p_user_id integer)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF p_table_name IS NULL OR p_id IS NULL THEN
    RAISE EXCEPTION 'soft_delete_record: table_name and id are required';
  END IF;

  EXECUTE format(
    'UPDATE %I
        SET is_deleted = true,
            is_active  = false,
            deleted_at = NOW(),
            deleted_by = $1,
            updated_at = NOW()
      WHERE id = $2',
    p_table_name
  ) USING p_user_id, p_id;
END;
$function$;
CREATE OR REPLACE FUNCTION public.sync_community_votes_to_group_post_likes()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Try to insert into group_post_likes (legacy table)
    IF EXISTS (SELECT 1 FROM information_schema.tables
                WHERE table_schema = 'public' AND table_name = 'group_post_likes') THEN
      BEGIN
        INSERT INTO group_post_likes (post_id, user_id, created_at, updated_at)
        VALUES (NEW.post_id, NEW.user_id, NOW(), NOW())
        ON CONFLICT (post_id, user_id) DO UPDATE
          SET updated_at = NOW();
      EXCEPTION WHEN undefined_column THEN
        NULL;
      END;
    END IF;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM information_schema.tables
                WHERE table_schema = 'public' AND table_name = 'group_post_likes') THEN
      BEGIN
        DELETE FROM group_post_likes
         WHERE post_id = OLD.post_id AND user_id = OLD.user_id;
      EXCEPTION WHEN undefined_column THEN
        NULL;
      END;
    END IF;
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$function$;
CREATE OR REPLACE FUNCTION public.sync_tag_configs_contract()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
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
$function$;
CREATE OR REPLACE FUNCTION public.sync_users_full_name()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF NEW.full_name IS NULL OR NEW.full_name = OLD.name OR NEW.full_name = '' THEN
    NEW.full_name := NEW.name;
  END IF;
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.sync_users_pii_enc()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog', 'pg_temp'
AS $function$
      DECLARE
        pii_key text := current_setting('app.pgcrypto_key', true);
      BEGIN
        IF pii_key IS NOT NULL AND pii_key <> '' THEN
          IF NEW.mobile IS NOT NULL THEN
            NEW.phone_enc := encrypt_pii(NEW.mobile);
          END IF;
          IF NEW.date_of_birth IS NOT NULL THEN
            NEW.dob_enc := encrypt_pii(NEW.date_of_birth::text);
          END IF;
          IF NEW.location IS NOT NULL THEN
            NEW.location_enc := encrypt_pii(NEW.location);
          END IF;
          IF NEW.education IS NOT NULL THEN
            NEW.education_enc := encrypt_pii(NEW.education);
          END IF;
          IF NEW.bio IS NOT NULL THEN
            NEW.bio_enc := encrypt_pii(NEW.bio);
          END IF;
        END IF;
        RETURN NEW;
      END;
      $function$;
CREATE OR REPLACE FUNCTION public.trigger_update_study_material_counts()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  -- function logic
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.update_embeddings_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END
$function$;
CREATE OR REPLACE FUNCTION public.update_study_material_counts()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_id INTEGER;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_id := OLD.study_material_id;
  ELSIF TG_OP = 'UPDATE' THEN
    -- If the FK was reassigned, recompute both sides
    IF NEW.study_material_id IS DISTINCT FROM OLD.study_material_id THEN
      PERFORM update_study_material_counts(OLD.study_material_id);
      v_id := NEW.study_material_id;
    ELSE
      v_id := NEW.study_material_id;
    END IF;
  ELSE -- INSERT
    v_id := NEW.study_material_id;
  END IF;

  IF v_id IS NOT NULL THEN
    PERFORM update_study_material_counts(v_id);
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  ELSE
    RETURN NEW;
  END IF;
END;
$function$;
CREATE OR REPLACE FUNCTION public.update_study_material_counts(p_study_material_id integer)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_chapter_count INTEGER := 0;
  v_video_count  INTEGER := 0;
  v_pdf_count    INTEGER := 0;
  v_test_count   INTEGER := 0;
BEGIN
  IF p_study_material_id IS NULL THEN
    RETURN;
  END IF;

  -- Ensure count columns exist on study_materials
  IF EXISTS (SELECT 1 FROM information_schema.tables
             WHERE table_schema = 'public' AND table_name = 'study_materials') THEN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_name = 'study_materials' AND column_name = 'chapter_count') THEN
      ALTER TABLE study_materials ADD COLUMN chapter_count INTEGER DEFAULT 0;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_name = 'study_materials' AND column_name = 'video_count') THEN
      ALTER TABLE study_materials ADD COLUMN video_count INTEGER DEFAULT 0;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_name = 'study_materials' AND column_name = 'pdf_count') THEN
      ALTER TABLE study_materials ADD COLUMN pdf_count INTEGER DEFAULT 0;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_name = 'study_materials' AND column_name = 'test_count') THEN
      ALTER TABLE study_materials ADD COLUMN test_count INTEGER DEFAULT 0;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_name = 'study_materials' AND column_name = 'total_count') THEN
      ALTER TABLE study_materials ADD COLUMN total_count INTEGER DEFAULT 0;
    END IF;
  END IF;

  -- chapters.study_material_id (if present)
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'chapters' AND column_name = 'study_material_id') THEN
    EXECUTE 'SELECT COUNT(*)::int FROM chapters
             WHERE study_material_id = $1
               AND COALESCE(is_deleted, false) = false
               AND COALESCE(is_active, true) = true'
      INTO v_chapter_count USING p_study_material_id;
  END IF;

  -- subject_videos.study_material_id (if present)
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'subject_videos' AND column_name = 'study_material_id') THEN
    EXECUTE 'SELECT COUNT(*)::int FROM subject_videos
             WHERE study_material_id = $1
               AND COALESCE(is_deleted, false) = false
               AND COALESCE(is_active, true) = true'
      INTO v_video_count USING p_study_material_id;
  END IF;

  -- subject_pdfs.study_material_id (if present)
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'subject_pdfs' AND column_name = 'study_material_id') THEN
    EXECUTE 'SELECT COUNT(*)::int FROM subject_pdfs
             WHERE study_material_id = $1
               AND COALESCE(is_deleted, false) = false
               AND COALESCE(is_active, true) = true'
      INTO v_pdf_count USING p_study_material_id;
  END IF;

  -- topic_tests.study_material_id (if present)
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'topic_tests' AND column_name = 'study_material_id') THEN
    EXECUTE 'SELECT COUNT(*)::int FROM topic_tests
             WHERE study_material_id = $1
               AND COALESCE(is_deleted, false) = false
               AND COALESCE(is_active, true) = true'
      INTO v_test_count USING p_study_material_id;
  END IF;

  -- tests.study_material_id (if present) — added to v_test_count
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'tests' AND column_name = 'study_material_id') THEN
    EXECUTE '
      SELECT v_test_count + COUNT(*)::int FROM tests
      WHERE study_material_id = $1
        AND COALESCE(is_deleted, false) = false
        AND COALESCE(is_active, true) = true'
      INTO v_test_count USING p_study_material_id;
  END IF;

  -- Update the parent study_materials row
  IF EXISTS (SELECT 1 FROM information_schema.tables
             WHERE table_schema = 'public' AND table_name = 'study_materials') THEN
    EXECUTE '
      UPDATE study_materials
         SET chapter_count = $1,
             video_count  = $2,
             pdf_count    = $3,
             test_count   = $4,
             total_count  = $1 + $2 + $3 + $4,
             updated_at   = NOW()
       WHERE id = $5'
      USING v_chapter_count, v_video_count, v_pdf_count, v_test_count, p_study_material_id;
  END IF;
END;
$function$;
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$function$;
