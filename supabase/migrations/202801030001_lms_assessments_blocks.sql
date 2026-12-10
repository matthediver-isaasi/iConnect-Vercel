BEGIN;
SET LOCAL lock_timeout = '5s';

-- LMS Assessments & Manual Marking Schema Extension
-- 1. Allow inline quiz and assignment blocks on lms_lesson_block and link them
--    to lms_assessment via a tenant-scoped composite foreign key.
-- 2. Support resubmission_requested status, per-question manual marks, and
--    preserved randomized question order on lms_assessment_attempt.

ALTER TABLE public.lms_lesson_block
  DROP CONSTRAINT IF EXISTS lms_lesson_block_block_type_check;

ALTER TABLE public.lms_lesson_block
  ADD CONSTRAINT lms_lesson_block_block_type_check
  CHECK (
    block_type IN (
      'rich_text',
      'image',
      'video',
      'audio',
      'pdf',
      'resource',
      'external_link',
      'event_webinar',
      'quiz',
      'assignment'
    )
  );

ALTER TABLE public.lms_lesson_block
  ADD COLUMN IF NOT EXISTS assessment_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'lms_lesson_block_tenant_assessment_fkey'
      AND conrelid = 'public.lms_lesson_block'::regclass
  ) THEN
    ALTER TABLE public.lms_lesson_block
      ADD CONSTRAINT lms_lesson_block_tenant_assessment_fkey
      FOREIGN KEY (tenant_id, assessment_id)
      REFERENCES public.lms_assessment (tenant_id, id)
      ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_lms_lesson_block_assessment
  ON public.lms_lesson_block (tenant_id, assessment_id)
  WHERE assessment_id IS NOT NULL;

ALTER TABLE public.lms_assessment_attempt
  DROP CONSTRAINT IF EXISTS lms_assessment_attempt_status_check;

ALTER TABLE public.lms_assessment_attempt
  ADD CONSTRAINT lms_assessment_attempt_status_check
  CHECK (
    status IN (
      'in_progress',
      'submitted',
      'pending_marking',
      'passed',
      'failed',
      'resubmission_requested'
    )
  );

ALTER TABLE public.lms_assessment_attempt
  ADD COLUMN IF NOT EXISTS question_marks jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.lms_assessment_attempt
  ADD COLUMN IF NOT EXISTS question_order jsonb NOT NULL DEFAULT '[]'::jsonb;

NOTIFY pgrst, 'reload schema';
COMMIT;
