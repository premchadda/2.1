BEGIN;
SET LOCAL lock_timeout = '5s';

-- Preserve access on legacy single-admin installs before removing the runtime
-- fallback. Skip installs that already use explicit permission assignments.
DO $$
DECLARE
  admin_account public.users.id%TYPE;
  admin_role public.roles.id%TYPE;
  matched_permissions integer;
BEGIN
  LOCK TABLE public.user_roles, public.role_permissions IN SHARE ROW EXCLUSIVE MODE;
  IF EXISTS (SELECT 1 FROM public.user_roles)
     OR EXISTS (SELECT 1 FROM public.role_permissions) THEN RETURN; END IF;

  SELECT min(id) INTO admin_account FROM public.users
  WHERE role = 'admin' AND is_active AND NOT COALESCE(is_deleted,false) AND deleted_at IS NULL
  HAVING count(*) = 1;
  SELECT id INTO admin_role FROM public.roles WHERE name = 'admin';
  IF admin_account IS NULL OR admin_role IS NULL THEN RETURN; END IF;

  -- Some installations only seeded legacy resource names such as audit_logs.
  -- Add the missing keys used by the middleware's former fallback.
  INSERT INTO public.permissions(name, resource, action)
  SELECT resource || ':' || verb, resource,
    CASE verb WHEN 'view' THEN 'read' WHEN 'edit' THEN 'update' ELSE verb END
  FROM unnest(ARRAY['users','tests','content','settings','monetization',
    'communications','moderation','audit','analytics']) AS domains(resource)
  CROSS JOIN unnest(ARRAY['view','create','edit','delete']) AS actions(verb)
  ON CONFLICT DO NOTHING;

  INSERT INTO public.role_permissions(role_id, permission_id)
  SELECT admin_role, id FROM public.permissions
  WHERE name ~ '^(users|tests|content|settings|monetization|communications|moderation|audit|analytics):(view|create|edit|delete)$';
  GET DIAGNOSTICS matched_permissions = ROW_COUNT;
  IF matched_permissions <> 36 THEN
    RAISE EXCEPTION 'Existing administrator permission catalog requires explicit setup';
  END IF;

  INSERT INTO public.user_roles(user_id, role_id) VALUES (admin_account, admin_role);
END $$;

COMMIT;
