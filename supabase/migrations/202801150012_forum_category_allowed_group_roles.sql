-- Per-forum group role access control for Member Group forums.
-- Empty array '{}' means all members who can access the group's forum;
-- non-empty array restricts visibility/access to members holding at least one
-- of those group_role values (plus active group admins and tenant/forum admins).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE public.forum_category
  ADD COLUMN IF NOT EXISTS allowed_group_roles text[] NOT NULL DEFAULT '{}'::text[];

NOTIFY pgrst, 'reload schema';

COMMIT;
