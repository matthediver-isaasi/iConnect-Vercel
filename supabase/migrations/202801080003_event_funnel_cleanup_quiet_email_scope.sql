-- event_email has no tenant_id column: templates belong to their event, and
-- events belong to one tenant. Earlier migration 202711280001 fixed three
-- funnel delivery functions but missed event_funnel_cancellation_cleanup_quiet.
-- The function already loads the cancelled booking with tenant_id=p_tenant and
-- scopes templates by template.event_id=(booking->>'event_id')::uuid plus the
-- simple/complex model. Remove the nonexistent template.tenant_id predicate.
DO $$
DECLARE
  def text;
  needle text;
BEGIN
  SELECT pg_get_functiondef('public.event_funnel_cancellation_cleanup_quiet(uuid,uuid,uuid,uuid)'::regprocedure)
    INTO def;
  needle := 'WHERE template.tenant_id=p_tenant AND template.event_id=(booking->>''event_id'')::uuid';
  IF position(needle IN def) = 0 THEN
    RAISE EXCEPTION 'Unexpected event_funnel_cancellation_cleanup_quiet baseline';
  END IF;
  def := replace(def, needle, 'WHERE template.event_id=(booking->>''event_id'')::uuid');
  EXECUTE def;
END $$;
-- CREATE OR REPLACE keeps existing owner, SECURITY DEFINER, search_path, and grants unchanged.
