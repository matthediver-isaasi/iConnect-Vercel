-- Forum push notification topic + per-thread mute/accept preferences for mobile push notifications.
-- Install only with explicit owner approval. No sends occur during this migration.
BEGIN;

-- 1. Add module-level `forums` toggle to mobile_push_preference (defaults to true, matching other topics).
ALTER TABLE public.mobile_push_preference
  ADD COLUMN IF NOT EXISTS forums boolean NOT NULL DEFAULT true;

-- 2. Expand mobile_push_cursor.source_key CHECK constraint to allow 'forums'.
ALTER TABLE public.mobile_push_cursor
  DROP CONSTRAINT IF EXISTS mobile_push_cursor_source_key_check;

ALTER TABLE public.mobile_push_cursor
  ADD CONSTRAINT mobile_push_cursor_source_key_check
  CHECK (source_key IN (
    'inbox_campaign',
    'inbox_transactional',
    'inbox_project',
    'news',
    'blogs',
    'jobs',
    'resources',
    'forums'
  ));

-- 3. Expand mobile_push_delivery.topic CHECK constraint to allow 'forums'.
ALTER TABLE public.mobile_push_delivery
  DROP CONSTRAINT IF EXISTS mobile_push_delivery_topic_check;

ALTER TABLE public.mobile_push_delivery
  ADD CONSTRAINT mobile_push_delivery_topic_check
  CHECK (topic IN ('inbox', 'news', 'blogs', 'jobs', 'resources', 'forums'));

-- 4. Per-user, per-thread push notification override table.
--    Absence of a row means "inherit the user's module-level forums preference".
--    enabled = false silences push notifications for that specific thread.
--    enabled = true explicitly accepts push notifications for that specific thread
--    (while master all_enabled and topics.forums are on).
CREATE TABLE IF NOT EXISTS public.mobile_push_forum_thread_preference (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  member_id uuid REFERENCES public.member(id) ON DELETE SET NULL,
  thread_id uuid NOT NULL REFERENCES public.forum_thread(id) ON DELETE CASCADE,
  enabled boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (tenant_id, user_id, thread_id)
);

CREATE INDEX IF NOT EXISTS mobile_push_forum_thread_pref_thread
  ON public.mobile_push_forum_thread_preference (tenant_id, thread_id);

CREATE INDEX IF NOT EXISTS mobile_push_forum_thread_pref_user_state
  ON public.mobile_push_forum_thread_preference (tenant_id, user_id, enabled, updated_at DESC);

-- Private RLS table: service_role only (matches mobile_push_* tables).
ALTER TABLE public.mobile_push_forum_thread_preference ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.mobile_push_forum_thread_preference
  FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.mobile_push_forum_thread_preference
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
