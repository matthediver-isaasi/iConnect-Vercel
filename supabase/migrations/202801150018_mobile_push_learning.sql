-- LMS push notification topic (`learning`) for drip lesson unlocks and marked assessments.
-- Install only with explicit owner approval. No sends occur during this migration.
BEGIN;

-- 1. Add module-level `learning` toggle to mobile_push_preference (defaults to true, matching other topics).
ALTER TABLE public.mobile_push_preference
  ADD COLUMN IF NOT EXISTS learning boolean NOT NULL DEFAULT true;

-- 2. Expand mobile_push_cursor.source_key CHECK constraint to allow learning sources.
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
    'forums',
    'learning_drip',
    'learning_assessment'
  ));

-- 3. Expand mobile_push_delivery.topic CHECK constraint to allow 'learning'.
ALTER TABLE public.mobile_push_delivery
  DROP CONSTRAINT IF EXISTS mobile_push_delivery_topic_check;

ALTER TABLE public.mobile_push_delivery
  ADD CONSTRAINT mobile_push_delivery_topic_check
  CHECK (topic IN ('inbox', 'news', 'blogs', 'jobs', 'resources', 'forums', 'learning'));

NOTIFY pgrst, 'reload schema';
COMMIT;
