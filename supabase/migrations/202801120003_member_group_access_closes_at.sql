-- Add optional scheduled auto-close timestamp to member_group.
-- When access_closes_at is set and <= NOW(), the group is automatically hidden
-- from member-facing surfaces (mobile app and /MemberGroups).

ALTER TABLE public.member_group
  ADD COLUMN IF NOT EXISTS access_closes_at timestamptz NULL;

COMMENT ON COLUMN public.member_group.access_closes_at IS
  'Optional UTC timestamp after which the group is automatically hidden from member-facing surfaces (web /MemberGroups and mobile Member Groups). NULL means no scheduled close.';

NOTIFY pgrst, 'reload schema';
