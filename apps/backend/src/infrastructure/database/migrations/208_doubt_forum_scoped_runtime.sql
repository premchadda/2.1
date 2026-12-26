-- Restore the mounted doubt forum for the restricted backend connection.
-- Browser role policies/ACLs are deliberately untouched. Reply acceptance,
-- voting and reply-linked parent status changes are narrow atomic operations,
-- not an unrestricted application reply UPDATE policy.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- The definer functions intentionally fail closed if an installation owner
-- cannot see the complete parent/reply/actor rows. Verify this before installing.
DO $migration$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_class c
    WHERE c.oid IN ('public.users'::regclass, 'public.doubts'::regclass,
                    'public.doubt_replies'::regclass)
      AND c.relrowsecurity
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles r
                      WHERE r.rolname = CURRENT_USER AND (r.rolsuper OR r.rolbypassrls))
      AND (c.relforcerowsecurity OR NOT pg_catalog.pg_has_role(c.relowner, 'USAGE'))
  ) THEN
    RAISE EXCEPTION '208 requires a migration owner able to enforce full doubt forum row checks';
  END IF;
END
$migration$;

-- Restrict direct writes to the columns used by the mounted create/edit
-- and existing administrator moderation routes. Immutable ownership and
-- normalized counters/acceptance cannot be changed via arbitrary UPDATE.
REVOKE INSERT, UPDATE, DELETE ON public.doubts, public.doubt_replies FROM trstprep_app;
GRANT INSERT (user_id, user_name, user_email, title, description, category, tags,
              status, views, is_active)
  ON public.doubts TO trstprep_app;
GRANT UPDATE (title, description, category, tags, status, is_active, is_deleted,
              deleted_at, deleted_by, deleted_reason, updated_at)
  ON public.doubts TO trstprep_app;
GRANT INSERT (doubt_id, user_id, user_name, user_email, content, is_accepted,
              is_active, upvotes)
  ON public.doubt_replies TO trstprep_app;

-- The general public read policy from 194 remains permissive; an app-only
-- restrictive policy additionally respects hidden moderation state. Only a
-- persisted active moderator can inspect retired rows for admin moderation.
CREATE POLICY doubts_api_moderator_select ON public.doubts
  FOR SELECT TO trstprep_app
  USING ((SELECT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = public.current_user_id_setting() AND u.is_active IS TRUE
      AND u.is_deleted IS NOT TRUE AND u.role = 'admin' AND public.current_is_admin() IS TRUE
  )));
CREATE POLICY doubts_api_visible_select_guard ON public.doubts
  AS RESTRICTIVE FOR SELECT TO trstprep_app
  USING ((is_active IS TRUE AND is_deleted IS NOT TRUE AND status IS DISTINCT FROM 'hidden')
    OR (SELECT EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id = public.current_user_id_setting() AND u.is_active IS TRUE
        AND u.is_deleted IS NOT TRUE AND u.role = 'admin' AND public.current_is_admin() IS TRUE
    )));

CREATE POLICY doubts_api_create ON public.doubts FOR INSERT TO trstprep_app
  WITH CHECK (true);
CREATE POLICY doubts_api_create_guard ON public.doubts
  AS RESTRICTIVE FOR INSERT TO trstprep_app
  WITH CHECK (
    user_id = (SELECT public.current_user_id_setting())
    AND (SELECT EXISTS (SELECT 1 FROM public.users u
      WHERE u.id = public.current_user_id_setting() AND u.is_active IS TRUE AND u.is_deleted IS NOT TRUE))
    AND is_active IS TRUE AND is_deleted IS NOT TRUE AND status = 'open'
    AND is_resolved IS NOT TRUE AND COALESCE(upvotes, 0) = 0 AND COALESCE(views, 0) = 0
    AND deleted_at IS NULL AND deleted_by IS NULL
  );

CREATE POLICY doubts_api_edit ON public.doubts FOR UPDATE TO trstprep_app
  USING (true) WITH CHECK (true);
CREATE POLICY doubts_api_edit_guard ON public.doubts
  AS RESTRICTIVE FOR UPDATE TO trstprep_app
  USING (
    (is_active IS TRUE AND is_deleted IS NOT TRUE AND status IS DISTINCT FROM 'hidden'
      AND user_id = (SELECT public.current_user_id_setting())
      AND (SELECT EXISTS (SELECT 1 FROM public.users u
        WHERE u.id = public.current_user_id_setting() AND u.is_active IS TRUE AND u.is_deleted IS NOT TRUE)))
    OR (SELECT EXISTS (SELECT 1 FROM public.users u
      WHERE u.id = public.current_user_id_setting() AND u.is_active IS TRUE
        AND u.is_deleted IS NOT TRUE AND u.role = 'admin' AND public.current_is_admin() IS TRUE))
  )
  WITH CHECK (
    (is_active IS TRUE AND is_deleted IS NOT TRUE AND status IS DISTINCT FROM 'hidden'
      AND deleted_by IS NULL AND deleted_at IS NULL AND deleted_reason IS NULL
      AND user_id = (SELECT public.current_user_id_setting())
      AND (SELECT EXISTS (SELECT 1 FROM public.users u
        WHERE u.id = public.current_user_id_setting() AND u.is_active IS TRUE AND u.is_deleted IS NOT TRUE)))
    OR (SELECT EXISTS (SELECT 1 FROM public.users u
      WHERE u.id = public.current_user_id_setting() AND u.is_active IS TRUE
        AND u.is_deleted IS NOT TRUE AND u.role = 'admin' AND public.current_is_admin() IS TRUE))
  );

CREATE POLICY doubt_replies_api_read ON public.doubt_replies FOR SELECT TO trstprep_app
  USING (true);
CREATE POLICY doubt_replies_api_visible_guard ON public.doubt_replies
  AS RESTRICTIVE FOR SELECT TO trstprep_app
  USING (
    is_active IS TRUE AND is_deleted IS NOT TRUE
    AND EXISTS (SELECT 1 FROM public.doubts d WHERE d.id = doubt_replies.doubt_id
      AND d.is_active IS TRUE AND d.is_deleted IS NOT TRUE AND d.status IS DISTINCT FROM 'hidden')
  );
-- Private invoker helper executes only inside the migration-owned mutation
-- functions. Actor is the trusted per-request GUC, checked against a live
-- persisted user; a boolean admin claim alone is insufficient.
CREATE FUNCTION public.doubt_request_actor()
RETURNS TABLE(actor_id integer, moderator boolean)
LANGUAGE sql STABLE
SET search_path = pg_catalog, pg_temp
AS $function$
  SELECT u.id, COALESCE(u.role = 'admin' AND public.current_is_admin() IS TRUE, false)
  FROM public.users u
  WHERE u.id = public.current_user_id_setting()
    AND u.is_active IS TRUE AND u.is_deleted IS NOT TRUE
$function$;

-- Serialize a new reply with parent acceptance/vote/moderation BEFORE
-- the FK takes its KEY SHARE lock. The generated public ID can make a parent
-- UPDATE acquire a stronger lock, so taking FOR UPDATE first prevents a
-- lock-upgrade cycle. Only the restricted app role may execute this boolean
-- guard; it returns no parent data and never mutates a row.
CREATE FUNCTION public.doubt_lock_reply_parent(p_doubt_id integer)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
AS $function$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.doubt_request_actor()) THEN
    RETURN false;
  END IF;
  PERFORM 1 FROM public.doubts d WHERE d.id = p_doubt_id
    AND d.is_active IS TRUE AND d.is_deleted IS NOT TRUE AND d.status IS DISTINCT FROM 'hidden'
    FOR UPDATE;
  RETURN FOUND;
END
$function$;

CREATE POLICY doubt_replies_api_create ON public.doubt_replies FOR INSERT TO trstprep_app
  WITH CHECK (true);
CREATE POLICY doubt_replies_api_create_guard ON public.doubt_replies
  AS RESTRICTIVE FOR INSERT TO trstprep_app
  WITH CHECK (
    user_id = (SELECT public.current_user_id_setting())
    AND (SELECT EXISTS (SELECT 1 FROM public.users u
      WHERE u.id = public.current_user_id_setting() AND u.is_active IS TRUE AND u.is_deleted IS NOT TRUE))
    AND is_active IS TRUE AND is_deleted IS NOT TRUE AND is_accepted IS NOT TRUE
    AND COALESCE(upvotes, 0) = 0 AND upvoted_by = '[]'::jsonb
    AND deleted_at IS NULL AND deleted_by IS NULL
    AND public.doubt_lock_reply_parent(doubt_id)
  );

-- The insert guard and every parent mutation acquire the same strongest
-- parent lock first, before any reply target or foreign-key row lock.
-- Every target is validated before changing prior acceptance state.
CREATE FUNCTION public.doubt_accept_reply(p_doubt_id integer, p_reply_id integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
AS $function$
DECLARE
  v_actor integer;
  v_admin boolean;
  v_owner integer;
  v_result jsonb;
BEGIN
  SELECT a.actor_id, a.moderator INTO v_actor, v_admin FROM public.doubt_request_actor() a;
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Doubt forum actor required' USING ERRCODE = '42501';
  END IF;
  SELECT d.user_id INTO v_owner FROM public.doubts d
   WHERE d.id = p_doubt_id AND d.is_active IS TRUE AND d.is_deleted IS NOT TRUE
      AND d.status IS DISTINCT FROM 'hidden'
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Doubt or reply not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_owner <> v_actor AND NOT v_admin THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.doubt_replies r
   WHERE r.id = p_reply_id AND r.doubt_id = p_doubt_id
     AND r.is_active IS TRUE AND r.is_deleted IS NOT TRUE
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Doubt or reply not found' USING ERRCODE = 'P0002';
  END IF;
  UPDATE public.doubt_replies r SET is_accepted = false, updated_at = now()
   WHERE r.doubt_id = p_doubt_id AND r.id <> p_reply_id AND r.is_accepted IS TRUE
     AND r.is_active IS TRUE AND r.is_deleted IS NOT TRUE;
  UPDATE public.doubt_replies r SET is_accepted = true, updated_at = now()
   WHERE r.id = p_reply_id AND r.doubt_id = p_doubt_id
   RETURNING jsonb_build_object('id', r.id, 'public_id', r.public_id, 'doubt_id', r.doubt_id,
     'user_id', r.user_id, 'user_name', r.user_name, 'content', r.content,
     'is_accepted', r.is_accepted, 'is_active', r.is_active, 'upvotes', r.upvotes,
     'created_at', r.created_at, 'updated_at', r.updated_at)
   INTO v_result;
  UPDATE public.doubts d SET status = 'answered', updated_at = now() WHERE d.id = p_doubt_id;
  RETURN v_result;
END
$function$;

-- Keep the existing JSON-array vote ledger (including historical string
-- IDs), never reset malformed state or increment a duplicate. Parent/target
-- row locks make concurrent same-actor votes atomic.
CREATE FUNCTION public.doubt_upvote_reply(p_doubt_id integer, p_reply_id integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
AS $function$
DECLARE
  v_actor integer;
  v_voters jsonb;
  v_result jsonb;
BEGIN
  SELECT a.actor_id INTO v_actor FROM public.doubt_request_actor() a;
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Doubt forum actor required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.doubts d WHERE d.id = p_doubt_id
    AND d.is_active IS TRUE AND d.is_deleted IS NOT TRUE AND d.status IS DISTINCT FROM 'hidden'
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Doubt or reply not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT COALESCE(r.upvoted_by, '[]'::jsonb) INTO v_voters FROM public.doubt_replies r
    WHERE r.id = p_reply_id AND r.doubt_id = p_doubt_id
      AND r.is_active IS TRUE AND r.is_deleted IS NOT TRUE
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Doubt or reply not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(v_voters) <> 'array' THEN
    RAISE EXCEPTION 'Invalid existing vote data' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_voters) v(id)
     WHERE CASE jsonb_typeof(v.id)
       WHEN 'number' THEN (v.id #>> '{}')::numeric = v_actor::numeric
       WHEN 'string' THEN (v.id #>> '{}') ~ ('^[[:space:]]*0*' || v_actor::text || '[[:space:]]*$')
       ELSE false END) THEN
    RAISE EXCEPTION 'You have already upvoted this reply' USING ERRCODE = '23505';
  END IF;
  UPDATE public.doubt_replies r SET
    upvoted_by = v_voters || jsonb_build_array(v_actor), upvotes = COALESCE(r.upvotes, 0) + 1,
    updated_at = now()
   WHERE r.id = p_reply_id AND r.doubt_id = p_doubt_id
   RETURNING jsonb_build_object('id', r.id, 'public_id', r.public_id, 'doubt_id', r.doubt_id,
     'user_id', r.user_id, 'user_name', r.user_name, 'content', r.content,
     'is_accepted', r.is_accepted, 'is_active', r.is_active, 'upvotes', r.upvotes,
     'created_at', r.created_at, 'updated_at', r.updated_at)
   INTO v_result;
  RETURN v_result;
END
$function$;

-- Public owner delete is a soft delete only, using server-derived actor.
-- Existing admin moderation can also use its column-scoped UPDATE and
-- admin-only retired-row SELECT for RETURNING.
CREATE FUNCTION public.doubt_soft_delete(p_doubt_id integer)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
AS $function$
DECLARE
  v_actor integer;
  v_admin boolean;
  v_owner integer;
BEGIN
  SELECT a.actor_id, a.moderator INTO v_actor, v_admin FROM public.doubt_request_actor() a;
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Doubt forum actor required' USING ERRCODE = '42501';
  END IF;
  SELECT d.user_id INTO v_owner FROM public.doubts d
   WHERE d.id = p_doubt_id AND d.is_active IS TRUE AND d.is_deleted IS NOT TRUE
     AND d.status IS DISTINCT FROM 'hidden'
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Doubt not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_owner <> v_actor AND NOT v_admin THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  UPDATE public.doubts d SET is_deleted = true, is_active = false,
    deleted_by = v_actor, deleted_at = now(), updated_at = now()
   WHERE d.id = p_doubt_id;
  RETURN FOUND;
END
$function$;

-- Called on the same transaction as a new reply. Validate the actor's
-- exact reply and parent under the shared lock even when not marking
-- answered, so a concurrent soft-delete cannot commit a false-success reply.
CREATE FUNCTION public.doubt_mark_answered(p_doubt_id integer, p_reply_id integer,
                                           p_mark_answered boolean DEFAULT true)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
AS $function$
DECLARE
  v_actor integer;
BEGIN
  SELECT a.actor_id INTO v_actor FROM public.doubt_request_actor() a;
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Doubt forum actor required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.doubts d WHERE d.id = p_doubt_id
    AND d.is_active IS TRUE AND d.is_deleted IS NOT TRUE AND d.status IS DISTINCT FROM 'hidden'
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Doubt or reply not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM 1 FROM public.doubt_replies r WHERE r.id = p_reply_id AND r.doubt_id = p_doubt_id
    AND r.user_id = v_actor AND r.is_active IS TRUE AND r.is_deleted IS NOT TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Doubt or reply not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_mark_answered IS TRUE THEN
    UPDATE public.doubts d SET status = 'answered', updated_at = now()
     WHERE d.id = p_doubt_id AND d.status IN ('open','pending');
  END IF;
  RETURN true;
END
$function$;

REVOKE ALL ON FUNCTION public.doubt_request_actor(), public.doubt_lock_reply_parent(integer),
  public.doubt_accept_reply(integer,integer), public.doubt_upvote_reply(integer,integer),
  public.doubt_soft_delete(integer), public.doubt_mark_answered(integer,integer,boolean)
  FROM PUBLIC, anon, authenticated, service_role, trstprep_app;
GRANT EXECUTE ON FUNCTION public.doubt_lock_reply_parent(integer), public.doubt_accept_reply(integer,integer),
  public.doubt_upvote_reply(integer,integer), public.doubt_soft_delete(integer),
  public.doubt_mark_answered(integer,integer,boolean) TO trstprep_app;

-- Fail closed on inherited grants that would allow an application caller to
-- write the protected fields. Browser policies and table ACLs are unchanged.
DO $migration$
BEGIN
  IF has_table_privilege('trstprep_app','public.doubt_replies','UPDATE,DELETE')
     OR has_any_column_privilege('trstprep_app','public.doubt_replies','UPDATE')
     OR has_table_privilege('trstprep_app','public.doubts','DELETE')
     OR has_column_privilege('trstprep_app','public.doubts','user_id','UPDATE')
     OR has_column_privilege('trstprep_app','public.doubts','upvotes','UPDATE')
     OR has_column_privilege('trstprep_app','public.doubts','is_resolved','UPDATE')
     OR has_column_privilege('trstprep_app','public.doubt_replies','upvoted_by','INSERT')
  THEN
    RAISE EXCEPTION '208 found inherited application write privilege outside allowed columns';
  END IF;
END
$migration$;

COMMIT;
