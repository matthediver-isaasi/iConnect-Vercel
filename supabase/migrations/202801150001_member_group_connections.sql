BEGIN;

-- Ensure composite parent identities exist for tenant-scoped foreign keys.
CREATE UNIQUE INDEX IF NOT EXISTS member_group_tenant_identity
  ON public.member_group(id, tenant_id);

CREATE UNIQUE INDEX IF NOT EXISTS member_tenant_identity
  ON public.member(id, tenant_id);

-- Per-group member-to-member connection requests and accepted connections.
-- Canonical pair ordering (member_a_id < member_b_id) prevents duplicate
-- bidirectional rows between the same two members in a group.
CREATE TABLE IF NOT EXISTS public.member_group_connection (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  group_id uuid NOT NULL,
  member_a_id uuid NOT NULL,
  member_b_id uuid NOT NULL,
  requester_id uuid NOT NULL,
  recipient_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'declined')),
  accepted_at timestamptz NULL,
  declined_at timestamptz NULL,
  last_message_at timestamptz NULL,
  last_message_preview text NULL,
  member_a_last_read_at timestamptz NULL,
  member_b_last_read_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT member_group_connection_pair_order
    CHECK (member_a_id < member_b_id),
  CONSTRAINT member_group_connection_roles_valid
    CHECK (
      requester_id IN (member_a_id, member_b_id)
      AND recipient_id IN (member_a_id, member_b_id)
      AND requester_id <> recipient_id
    ),
  CONSTRAINT member_group_connection_pair_unique
    UNIQUE (tenant_id, group_id, member_a_id, member_b_id),
  CONSTRAINT member_group_connection_group_scope
    FOREIGN KEY (group_id, tenant_id)
    REFERENCES public.member_group(id, tenant_id)
    ON DELETE CASCADE,
  CONSTRAINT member_group_connection_member_a_scope
    FOREIGN KEY (member_a_id, tenant_id)
    REFERENCES public.member(id, tenant_id)
    ON DELETE CASCADE,
  CONSTRAINT member_group_connection_member_b_scope
    FOREIGN KEY (member_b_id, tenant_id)
    REFERENCES public.member(id, tenant_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_mgc_tenant_group_member_a
  ON public.member_group_connection(tenant_id, group_id, member_a_id, status);

CREATE INDEX IF NOT EXISTS idx_mgc_tenant_group_member_b
  ON public.member_group_connection(tenant_id, group_id, member_b_id, status);

CREATE INDEX IF NOT EXISTS idx_mgc_tenant_group_recipient_pending
  ON public.member_group_connection(tenant_id, group_id, recipient_id)
  WHERE status = 'pending';

-- Direct 1-to-1 conversation messages for an accepted group connection.
CREATE TABLE IF NOT EXISTS public.member_group_connection_message (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  group_id uuid NOT NULL,
  connection_id uuid NOT NULL
    REFERENCES public.member_group_connection(id) ON DELETE CASCADE,
  sender_member_id uuid NOT NULL,
  content text NOT NULL CHECK (length(btrim(content)) BETWEEN 1 AND 5000),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT member_group_connection_message_sender_scope
    FOREIGN KEY (sender_member_id, tenant_id)
    REFERENCES public.member(id, tenant_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_mgcm_connection_created
  ON public.member_group_connection_message(connection_id, created_at ASC, id ASC);

CREATE INDEX IF NOT EXISTS idx_mgcm_tenant_group_connection
  ON public.member_group_connection_message(tenant_id, group_id, connection_id);

-- Enforce immutable identity and canonical pair order on connections.
CREATE OR REPLACE FUNCTION public.guard_member_group_connection_scope() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.tenant_id, NEW.group_id, NEW.member_a_id, NEW.member_b_id)
     IS DISTINCT FROM (OLD.tenant_id, OLD.group_id, OLD.member_a_id, OLD.member_b_id) THEN
    RAISE EXCEPTION 'Member group connection identity cannot be changed' USING ERRCODE = '23514';
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.guard_member_group_connection_scope() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS member_group_connection_scope_guard ON public.member_group_connection;
CREATE TRIGGER member_group_connection_scope_guard
  BEFORE INSERT OR UPDATE ON public.member_group_connection
  FOR EACH ROW EXECUTE FUNCTION public.guard_member_group_connection_scope();

-- Enforce that messages can only be written to an accepted connection in the
-- same tenant and group, by one of the two connected members.
CREATE OR REPLACE FUNCTION public.guard_member_group_connection_message_scope() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  conn record;
BEGIN
  SELECT tenant_id, group_id, member_a_id, member_b_id, status
    INTO conn
    FROM public.member_group_connection
   WHERE id = NEW.connection_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Connection does not exist' USING ERRCODE = '23503';
  END IF;

  IF conn.tenant_id <> NEW.tenant_id OR conn.group_id <> NEW.group_id THEN
    RAISE EXCEPTION 'Message scope does not match connection' USING ERRCODE = '23514';
  END IF;

  IF conn.status <> 'accepted' THEN
    RAISE EXCEPTION 'Messages require an accepted connection' USING ERRCODE = '23514';
  END IF;

  IF NEW.sender_member_id <> conn.member_a_id AND NEW.sender_member_id <> conn.member_b_id THEN
    RAISE EXCEPTION 'Sender is not a participant in this connection' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.guard_member_group_connection_message_scope() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS member_group_connection_message_scope_guard ON public.member_group_connection_message;
CREATE TRIGGER member_group_connection_message_scope_guard
  BEFORE INSERT ON public.member_group_connection_message
  FOR EACH ROW EXECUTE FUNCTION public.guard_member_group_connection_message_scope();

-- Lock down direct PostgREST access; API handlers read/write through service_role.
ALTER TABLE public.member_group_connection ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_group_connection_message ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.member_group_connection FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.member_group_connection_message FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.member_group_connection TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.member_group_connection_message TO service_role;

DROP POLICY IF EXISTS member_group_connection_service_role ON public.member_group_connection;
CREATE POLICY member_group_connection_service_role
  ON public.member_group_connection
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS member_group_connection_message_service_role ON public.member_group_connection_message;
CREATE POLICY member_group_connection_message_service_role
  ON public.member_group_connection_message
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

NOTIFY pgrst, 'reload schema';

COMMIT;
