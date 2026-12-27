-- Safe tenant deletion.
--
-- Apply once. Changes no data: it closes old public functions, adds three
-- service-only ones, stops new
-- sessions for a tenant that is locked for deletion, and lets the system role
-- rule allow the roles of the one tenant being deleted.

BEGIN;

-- An older delete function, callable with the public key.
DROP FUNCTION IF EXISTS public.platform_delete_tenant(TEXT);

-- The role protection switches were callable with the public key too. The
-- server keeps them until no deployment uses the old delete flow.
DO $$
BEGIN
  IF to_regprocedure('public.disable_role_protection_trigger()') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.disable_role_protection_trigger(), public.enable_role_protection_trigger()
      FROM PUBLIC, anon, authenticated;
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.prevent_system_role_modification()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF TG_OP = 'DELETE' AND OLD.is_system = true
     -- Set only inside platform_delete_tenant, for that transaction.
     AND OLD.tenant_id::text IS DISTINCT FROM NULLIF(current_setting('app.deleting_tenant', true), '') THEN
    RAISE EXCEPTION 'Cannot delete system role: %', OLD.name;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.is_system = true THEN
    IF NEW.name != OLD.name THEN
      RAISE EXCEPTION 'Cannot rename system role: %', OLD.name;
    END IF;
    IF NEW.is_system = false OR NEW.is_system IS NULL THEN
      NEW.is_system := true;
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$function$;

-- Every login (web, mobile, team) is a session row, so refusing the row refuses
-- the login.
CREATE OR REPLACE FUNCTION public.refuse_locked_tenant_session()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  s JSONB := NEW.sess::jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM tenant WHERE status = 'deleting') THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1 FROM tenant t WHERE t.status = 'deleting' AND (
      t.id::text IN (s->>'tenantId', s->>'preservedTenantId')
      OR EXISTS (SELECT 1 FROM member m WHERE m.tenant_id = t.id
                   AND m.id::text IN (s->>'memberId', s->>'preservedMemberId')))
  ) THEN
    RAISE EXCEPTION 'This organisation is being deleted';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS refuse_locked_tenant_session ON public.session;
CREATE TRIGGER refuse_locked_tenant_session BEFORE INSERT OR UPDATE ON public.session
  FOR EACH ROW EXECUTE FUNCTION public.refuse_locked_tenant_session();

-- Locks the tenant and signs everyone out. Safe to call again.
CREATE OR REPLACE FUNCTION public.platform_lock_tenant(p_tenant UUID)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET statement_timeout = '60s'
AS $$
DECLARE
  signed_out INTEGER;
BEGIN
  UPDATE tenant
     SET status = 'deleting',
         settings = COALESCE(settings::jsonb, '{}'::jsonb) || jsonb_build_object('deletion',
           COALESCE(settings::jsonb->'deletion', jsonb_build_object('previous_status', status, 'locked_at', now())))
   WHERE id = p_tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'Tenant not found'; END IF;

  WITH ids AS (
    SELECT p_tenant::text AS id
    UNION SELECT id::text FROM member WHERE tenant_id = p_tenant
    UNION SELECT id::text FROM tenant_user WHERE tenant_id = p_tenant
  )
  DELETE FROM session s
   WHERE s.sess::jsonb->>'tenantId' = p_tenant::text
      OR s.sess::jsonb->>'preservedTenantId' = p_tenant::text
      OR s.sess::jsonb->>'memberId' IN (SELECT id FROM ids)
      OR s.sess::jsonb->>'preservedMemberId' IN (SELECT id FROM ids)
      OR s.sess::jsonb->>'tenantUserId' IN (SELECT id FROM ids);
  GET DIAGNOSTICS signed_out = ROW_COUNT;
  RETURN signed_out;
END
$$;

CREATE OR REPLACE FUNCTION public.platform_unlock_tenant(p_tenant UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE tenant
     SET status = COALESCE(settings::jsonb->'deletion'->>'previous_status', 'active'),
         settings = settings::jsonb - 'deletion'
   WHERE id = p_tenant AND status = 'deleting';
END
$$;

-- Deletes one locked tenant in a single transaction: everything goes, or
-- nothing does.
CREATE OR REPLACE FUNCTION public.platform_delete_tenant(p_tenant UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET statement_timeout = '120s'
AS $$
DECLARE
  r RECORD;
  n BIGINT;
  pass_total BIGINT;
  failure TEXT;
  counts JSONB := '{}'::jsonb;
  crossed BOOLEAN;
BEGIN
  PERFORM 1 FROM tenant WHERE id = p_tenant AND status = 'deleting' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lock the tenant before deleting it'; END IF;

  -- Refuse if another tenant's record points at one of this tenant's records,
  -- because deleting could then change that tenant's data.
  FOR r IN
    SELECT c.conrelid::regclass AS child, a.attname AS col, c.confrelid::regclass AS parent, pa.attname AS pcol
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      JOIN pg_attribute pa ON pa.attrelid = c.confrelid AND pa.attnum = c.confkey[1]
     WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1 AND c.connamespace = 'public'::regnamespace
       AND c.confrelid <> 'public.tenant'::regclass AND a.attname <> 'tenant_id'
       AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.conrelid AND x.attname = 'tenant_id' AND NOT x.attisdropped)
       AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.confrelid AND x.attname = 'tenant_id' AND NOT x.attisdropped)
  LOOP
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s ch JOIN %s p ON ch.%I = p.%I
                     WHERE p.tenant_id = %L AND ch.tenant_id IS NOT NULL AND ch.tenant_id <> %L)',
                   r.child, r.parent, r.col, r.pcol, p_tenant, p_tenant) INTO crossed;
    IF crossed THEN
      RAISE EXCEPTION 'Another organisation''s % records refer to this one (%). Nothing was deleted.', r.child, r.col;
    END IF;
  END LOOP;

  PERFORM set_config('app.deleting_tenant', p_tenant::text, true);

  -- Records that belong to the tenant only through a parent.
  FOR r IN SELECT * FROM (VALUES
    ('member_note', 'target_member_id', 'member'),
    ('organization_note', 'organization_id', 'organization'),
    ('booking', 'event_id', 'event'),
    ('program_ticket', 'event_id', 'event'),
    ('form_submission', 'form_id', 'form'),
    ('team_member', 'member_id', 'member'),
    ('role_member_field_permission', 'role_id', 'role'),
    ('role_organization_field_permission', 'role_id', 'role'),
    ('tenant_user_credentials', 'tenant_user_id', 'tenant_user'),
    ('card', 'deck_id', 'card_deck')
  ) AS v(child, col, parent)
  LOOP
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = r.child AND column_name = r.col);
    BEGIN
      EXECUTE format('DELETE FROM public.%I WHERE %I::text IN (SELECT id::text FROM public.%I WHERE tenant_id = %L)',
                     r.child, r.col, r.parent, p_tenant);
      GET DIAGNOSTICS n = ROW_COUNT;
      IF n > 0 THEN counts := counts || jsonb_build_object(r.child, n); END IF;
    EXCEPTION WHEN foreign_key_violation THEN NULL; -- retried by the passes below
    END;
  END LOOP;

  -- Every table carrying this tenant's id. Repeat until foreign keys between
  -- them are satisfied.
  LOOP
    pass_total := 0;
    failure := NULL;
    FOR r IN
      SELECT c.table_name, c.column_name
        FROM information_schema.columns c
        JOIN information_schema.tables t USING (table_schema, table_name)
       WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE' AND c.table_name <> 'tenant'
         AND (c.column_name = 'tenant_id' OR (c.table_name = 'xero_token' AND c.column_name = 'app_tenant_id'))
         -- Keys declared ON DELETE SET NULL are meant to outlive the tenant.
         AND NOT EXISTS (SELECT 1 FROM pg_constraint k
           JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
          WHERE k.contype = 'f' AND k.confrelid = 'public.tenant'::regclass AND k.confdeltype = 'n'
            AND k.conrelid = format('public.%I', c.table_name)::regclass AND a.attname = c.column_name)
    LOOP
      BEGIN
        EXECUTE format('DELETE FROM public.%I WHERE %I = %L', r.table_name, r.column_name, p_tenant);
        GET DIAGNOSTICS n = ROW_COUNT;
        IF n > 0 THEN
          pass_total := pass_total + n;
          counts := counts || jsonb_build_object(r.table_name, COALESCE((counts->>r.table_name)::bigint, 0) + n);
        END IF;
      EXCEPTION
        WHEN invalid_text_representation THEN
          NULL; -- a tenant_id of another kind (not this platform's tenant)
        WHEN OTHERS THEN
          failure := format('%s: %s', r.table_name, SQLERRM);
      END;
    END LOOP;
    EXIT WHEN pass_total = 0;
  END LOOP;

  IF failure IS NOT NULL THEN
    RAISE EXCEPTION 'Nothing was deleted. Blocked by %', failure;
  END IF;

  DELETE FROM tenant WHERE id = p_tenant;
  PERFORM set_config('app.deleting_tenant', '', true);
  RETURN counts;
END
$$;

REVOKE ALL ON FUNCTION public.refuse_locked_tenant_session(), public.platform_lock_tenant(UUID),
  public.platform_unlock_tenant(UUID), public.platform_delete_tenant(UUID) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.platform_lock_tenant(UUID), public.platform_unlock_tenant(UUID),
  public.platform_delete_tenant(UUID) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
