-- Add nullable engagement timestamp columns for web login, mobile login, and
-- mobile activity on public.member, and conditionally backfill web/mobile login
-- timestamps from existing forward-only member_lifecycle_login_evidence rows.
-- Existing last_activity values and Auto Archive evidence contracts are untouched.
BEGIN;

ALTER TABLE public.member
  ADD COLUMN IF NOT EXISTS last_login timestamptz,
  ADD COLUMN IF NOT EXISTS last_mobile_login timestamptz,
  ADD COLUMN IF NOT EXISTS last_mobile_activity timestamptz;

DO $$
BEGIN
  IF to_regclass('public.member_lifecycle_login_evidence') IS NOT NULL THEN
    UPDATE public.member m
    SET
      last_login = CASE
        WHEN ev.latest_web_login IS NULL THEN m.last_login
        WHEN m.last_login IS NULL THEN ev.latest_web_login
        ELSE GREATEST(m.last_login, ev.latest_web_login)
      END,
      last_mobile_login = CASE
        WHEN ev.latest_mobile_login IS NULL THEN m.last_mobile_login
        WHEN m.last_mobile_login IS NULL THEN ev.latest_mobile_login
        ELSE GREATEST(m.last_mobile_login, ev.latest_mobile_login)
      END
    FROM (
      SELECT
        member_id,
        MAX(occurred_at) FILTER (WHERE source IN ('password', 'google', 'password_setup')) AS latest_web_login,
        MAX(occurred_at) FILTER (WHERE source = 'mobile_password') AS latest_mobile_login
      FROM public.member_lifecycle_login_evidence
      GROUP BY member_id
    ) ev
    WHERE m.id = ev.member_id
      AND (
        (ev.latest_web_login IS NOT NULL AND (m.last_login IS NULL OR ev.latest_web_login > m.last_login))
        OR (ev.latest_mobile_login IS NOT NULL AND (m.last_mobile_login IS NULL OR ev.latest_mobile_login > m.last_mobile_login))
      );
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
