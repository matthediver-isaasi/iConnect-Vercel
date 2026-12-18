BEGIN;

-- 1. Allow 'disconnected' status on member_group_connection while preserving
--    all historical message rows and keeping the message-insert trigger
--    (status = 'accepted' required) enforced at the database layer.
ALTER TABLE public.member_group_connection
  DROP CONSTRAINT IF EXISTS member_group_connection_status_check;

ALTER TABLE public.member_group_connection
  ADD CONSTRAINT member_group_connection_status_check
  CHECK (status IN ('pending', 'accepted', 'declined', 'disconnected'));

ALTER TABLE public.member_group_connection
  ADD COLUMN IF NOT EXISTS disconnected_at timestamptz NULL;

-- 2. Directional per-group member blocks (blocker_member_id -> blocked_member_id).
CREATE TABLE IF NOT EXISTS public.member_group_connection_block (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  group_id uuid NOT NULL,
  blocker_member_id uuid NOT NULL,
  blocked_member_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT member_group_connection_block_distinct
    CHECK (blocker_member_id <> blocked_member_id),
  CONSTRAINT member_group_connection_block_unique
    UNIQUE (tenant_id, group_id, blocker_member_id, blocked_member_id),
  CONSTRAINT member_group_connection_block_group_scope
    FOREIGN KEY (group_id, tenant_id)
    REFERENCES public.member_group(id, tenant_id)
    ON DELETE CASCADE,
  CONSTRAINT member_group_connection_block_blocker_scope
    FOREIGN KEY (blocker_member_id, tenant_id)
    REFERENCES public.member(id, tenant_id)
    ON DELETE CASCADE,
  CONSTRAINT member_group_connection_block_blocked_scope
    FOREIGN KEY (blocked_member_id, tenant_id)
    REFERENCES public.member(id, tenant_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_mgcb_tenant_group_blocker
  ON public.member_group_connection_block(tenant_id, group_id, blocker_member_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_mgcb_tenant_group_blocked
  ON public.member_group_connection_block(tenant_id, group_id, blocked_member_id);

-- 3. Per-member, per-group connection visibility preference (defaults to visible
--    when no row exists; preserves existing connections when hidden).
CREATE TABLE IF NOT EXISTS public.member_group_connection_preference (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  group_id uuid NOT NULL,
  member_id uuid NOT NULL,
  is_visible boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT member_group_connection_preference_unique
    UNIQUE (tenant_id, group_id, member_id),
  CONSTRAINT member_group_connection_preference_group_scope
    FOREIGN KEY (group_id, tenant_id)
    REFERENCES public.member_group(id, tenant_id)
    ON DELETE CASCADE,
  CONSTRAINT member_group_connection_preference_member_scope
    FOREIGN KEY (member_id, tenant_id)
    REFERENCES public.member(id, tenant_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_mgcp_tenant_group_hidden
  ON public.member_group_connection_preference(tenant_id, group_id, member_id)
  WHERE is_visible = false;

-- Lock down direct PostgREST access; API handlers read/write through service_role.
ALTER TABLE public.member_group_connection_block ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_group_connection_preference ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.member_group_connection_block FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.member_group_connection_preference FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.member_group_connection_block TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.member_group_connection_preference TO service_role;

DROP POLICY IF EXISTS member_group_connection_block_service_role ON public.member_group_connection_block;
CREATE POLICY member_group_connection_block_service_role
  ON public.member_group_connection_block
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS member_group_connection_preference_service_role ON public.member_group_connection_preference;
CREATE POLICY member_group_connection_preference_service_role
  ON public.member_group_connection_preference
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

NOTIFY pgrst, 'reload schema';

COMMIT;
