-- Prerequisite: 202612310060_event_email_follow_ups.sql
-- Apply only to verified DEST with owner approval. No queue writes or grants.
BEGIN;
ALTER TABLE public.event_email
  ADD COLUMN IF NOT EXISTS follow_up_attendees_only boolean NOT NULL DEFAULT false;
COMMIT;
