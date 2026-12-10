BEGIN;
SET LOCAL lock_timeout = '5s';

-- LMS Core and Course Editor Schema
-- Multi-tenant Learning Management System tables with composite tenant-scoped
-- foreign keys, RLS, and service_role-only grants.

-- 1. Tenant Learning Settings
CREATE TABLE IF NOT EXISTS public.lms_tenant_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenant(id) ON DELETE CASCADE,
  default_video_watch_threshold_percent integer NOT NULL DEFAULT 90
    CHECK (default_video_watch_threshold_percent BETWEEN 1 AND 100),
  default_sequential_learning boolean NOT NULL DEFAULT false,
  default_course_categories jsonb NOT NULL DEFAULT '[]'::jsonb,
  default_currency text NOT NULL DEFAULT 'GBP'
    CHECK (length(btrim(default_currency)) BETWEEN 3 AND 10),
  default_catalogue_visibility text NOT NULL DEFAULT 'members_only'
    CHECK (default_catalogue_visibility IN ('members_only', 'public', 'private')),
  default_drip_notifications_enabled boolean NOT NULL DEFAULT true,
  default_certificate_template_id uuid,
  learner_catalogue_title text NOT NULL DEFAULT 'Course Catalogue'
    CHECK (length(btrim(learner_catalogue_title)) BETWEEN 1 AND 120),
  learner_my_learning_title text NOT NULL DEFAULT 'My Learning'
    CHECK (length(btrim(learner_my_learning_title)) BETWEEN 1 AND 120),
  updated_by_kind text CHECK (updated_by_kind IS NULL OR updated_by_kind IN ('member', 'tenant_user', 'platform_owner', 'system')),
  updated_by_id text,
  updated_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Courses
CREATE TABLE IF NOT EXISTS public.lms_course (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 300),
  slug text NOT NULL CHECK (length(btrim(slug)) BETWEEN 1 AND 180),
  description text NOT NULL DEFAULT '',
  learning_objectives jsonb NOT NULL DEFAULT '[]'::jsonb,
  banner_image_url text,
  category text,
  estimated_duration_minutes integer CHECK (estimated_duration_minutes IS NULL OR estimated_duration_minutes >= 0),
  tutor_name text,
  tutor_title text,
  tutor_bio text,
  tutor_avatar_url text,
  tutor_member_id uuid,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  sequential_learning boolean NOT NULL DEFAULT false,
  -- Forward-compatible fields for Access, Enrolment & Completion tasks
  visibility text NOT NULL DEFAULT 'members_only'
    CHECK (visibility IN ('members_only', 'public', 'private', 'restricted')),
  enrolment_mode text NOT NULL DEFAULT 'open'
    CHECK (enrolment_mode IN ('open', 'approval', 'invite_only', 'paid')),
  price_amount numeric(12, 2) CHECK (price_amount IS NULL OR price_amount >= 0),
  currency text NOT NULL DEFAULT 'GBP',
  access_rules jsonb NOT NULL DEFAULT '{}'::jsonb,
  completion_rules jsonb NOT NULL DEFAULT '{}'::jsonb,
  cpd_points numeric(8, 2) CHECK (cpd_points IS NULL OR cpd_points >= 0),
  certificate_template_id uuid,
  published_at timestamptz,
  archived_at timestamptz,
  created_by_kind text CHECK (created_by_kind IS NULL OR created_by_kind IN ('member', 'tenant_user', 'platform_owner', 'system')),
  created_by_id text,
  created_by_name text,
  updated_by_kind text CHECK (updated_by_kind IS NULL OR updated_by_kind IN ('member', 'tenant_user', 'platform_owner', 'system')),
  updated_by_id text,
  updated_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_lms_course_tenant_status_updated
  ON public.lms_course (tenant_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_lms_course_tenant_category
  ON public.lms_course (tenant_id, category)
  WHERE category IS NOT NULL;

-- 3. Optional Course Modules
CREATE TABLE IF NOT EXISTS public.lms_course_module (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  course_id uuid NOT NULL,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 300),
  description text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  availability_mode text NOT NULL DEFAULT 'immediate'
    CHECK (availability_mode IN ('immediate', 'days_after_enrolment', 'specific_date', 'after_previous')),
  availability_days_after_enrolment integer
    CHECK (availability_days_after_enrolment IS NULL OR availability_days_after_enrolment >= 0),
  availability_date timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, course_id)
    REFERENCES public.lms_course (tenant_id, id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_lms_course_module_course_order
  ON public.lms_course_module (tenant_id, course_id, sort_order, created_at);

-- 4. Lessons (module_id is optional so courses can have flat lessons or module-grouped lessons)
CREATE TABLE IF NOT EXISTS public.lms_lesson (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  course_id uuid NOT NULL,
  module_id uuid,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 300),
  summary text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  estimated_duration_minutes integer CHECK (estimated_duration_minutes IS NULL OR estimated_duration_minutes >= 0),
  is_required boolean NOT NULL DEFAULT true,
  availability_mode text NOT NULL DEFAULT 'immediate'
    CHECK (availability_mode IN ('immediate', 'days_after_enrolment', 'specific_date', 'after_previous')),
  availability_days_after_enrolment integer
    CHECK (availability_days_after_enrolment IS NULL OR availability_days_after_enrolment >= 0),
  availability_date timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, course_id)
    REFERENCES public.lms_course (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, module_id)
    REFERENCES public.lms_course_module (tenant_id, id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_lms_lesson_course_module_order
  ON public.lms_lesson (tenant_id, course_id, module_id, sort_order, created_at);

-- 5. Flexible Lesson Content Blocks
CREATE TABLE IF NOT EXISTS public.lms_lesson_block (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  course_id uuid NOT NULL,
  lesson_id uuid NOT NULL,
  block_type text NOT NULL CHECK (
    block_type IN ('rich_text', 'image', 'video', 'audio', 'pdf', 'resource', 'external_link', 'event_webinar')
  ),
  title text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  content jsonb NOT NULL DEFAULT '{}'::jsonb,
  video_asset_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, course_id)
    REFERENCES public.lms_course (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, lesson_id)
    REFERENCES public.lms_lesson (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, video_asset_id)
    REFERENCES public.video_asset (tenant_id, id)
    ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_lms_lesson_block_lesson_order
  ON public.lms_lesson_block (tenant_id, lesson_id, sort_order, created_at);

CREATE INDEX IF NOT EXISTS idx_lms_lesson_block_video_asset
  ON public.lms_lesson_block (tenant_id, video_asset_id)
  WHERE video_asset_id IS NOT NULL;

-- 6. Course Prerequisites
CREATE TABLE IF NOT EXISTS public.lms_course_prerequisite (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  course_id uuid NOT NULL,
  prerequisite_course_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (course_id <> prerequisite_course_id),
  UNIQUE (tenant_id, course_id, prerequisite_course_id),
  FOREIGN KEY (tenant_id, course_id)
    REFERENCES public.lms_course (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, prerequisite_course_id)
    REFERENCES public.lms_course (tenant_id, id)
    ON DELETE CASCADE
);

-- 7. Course Enrolments
CREATE TABLE IF NOT EXISTS public.lms_enrolment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  course_id uuid NOT NULL,
  member_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'completed', 'cancelled', 'expired', 'pending_payment')),
  source text NOT NULL DEFAULT 'self'
    CHECK (source IN ('self', 'admin', 'purchase', 'voucher', 'training_fund')),
  progress_percent numeric(5, 2) NOT NULL DEFAULT 0
    CHECK (progress_percent >= 0 AND progress_percent <= 100),
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  completed_at timestamptz,
  expires_at timestamptz,
  payment_reference text,
  amount_paid numeric(12, 2) CHECK (amount_paid IS NULL OR amount_paid >= 0),
  currency text,
  enrolled_by_kind text CHECK (enrolled_by_kind IS NULL OR enrolled_by_kind IN ('member', 'tenant_user', 'platform_owner', 'system')),
  enrolled_by_id text,
  enrolled_by_name text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, course_id, member_id),
  FOREIGN KEY (tenant_id, course_id)
    REFERENCES public.lms_course (tenant_id, id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_lms_enrolment_tenant_course_status
  ON public.lms_enrolment (tenant_id, course_id, status);

CREATE INDEX IF NOT EXISTS idx_lms_enrolment_tenant_member
  ON public.lms_enrolment (tenant_id, member_id, enrolled_at DESC);

-- 8. Lesson Progress
CREATE TABLE IF NOT EXISTS public.lms_lesson_progress (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  enrolment_id uuid NOT NULL,
  course_id uuid NOT NULL,
  lesson_id uuid NOT NULL,
  member_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'not_started'
    CHECK (status IN ('not_started', 'in_progress', 'completed')),
  started_at timestamptz,
  completed_at timestamptz,
  last_accessed_at timestamptz,
  completion_source text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, enrolment_id, lesson_id),
  FOREIGN KEY (tenant_id, enrolment_id)
    REFERENCES public.lms_enrolment (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, course_id)
    REFERENCES public.lms_course (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, lesson_id)
    REFERENCES public.lms_lesson (tenant_id, id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_lms_lesson_progress_member_course
  ON public.lms_lesson_progress (tenant_id, member_id, course_id);

-- 9. Video Progress (per lesson video block)
CREATE TABLE IF NOT EXISTS public.lms_video_progress (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  enrolment_id uuid NOT NULL,
  course_id uuid NOT NULL,
  lesson_id uuid NOT NULL,
  lesson_block_id uuid NOT NULL,
  video_asset_id uuid,
  member_id uuid NOT NULL,
  watched_seconds numeric(12, 3) NOT NULL DEFAULT 0 CHECK (watched_seconds >= 0),
  duration_seconds numeric(12, 3) CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  watched_percent numeric(5, 2) NOT NULL DEFAULT 0 CHECK (watched_percent >= 0 AND watched_percent <= 100),
  resume_position_seconds numeric(12, 3) NOT NULL DEFAULT 0 CHECK (resume_position_seconds >= 0),
  watched_segments jsonb NOT NULL DEFAULT '[]'::jsonb,
  threshold_percent integer CHECK (threshold_percent IS NULL OR threshold_percent BETWEEN 1 AND 100),
  threshold_met boolean NOT NULL DEFAULT false,
  threshold_met_at timestamptz,
  last_watched_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, enrolment_id, lesson_block_id),
  FOREIGN KEY (tenant_id, enrolment_id)
    REFERENCES public.lms_enrolment (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, course_id)
    REFERENCES public.lms_course (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, lesson_id)
    REFERENCES public.lms_lesson (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, lesson_block_id)
    REFERENCES public.lms_lesson_block (tenant_id, id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_lms_video_progress_member_course
  ON public.lms_video_progress (tenant_id, member_id, course_id);

-- 10. Assessments (Quizzes & Assignments)
CREATE TABLE IF NOT EXISTS public.lms_assessment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  course_id uuid NOT NULL,
  module_id uuid,
  lesson_id uuid,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 300),
  description text NOT NULL DEFAULT '',
  assessment_type text NOT NULL DEFAULT 'quiz'
    CHECK (assessment_type IN ('quiz', 'assignment')),
  passing_score_percent numeric(5, 2) CHECK (passing_score_percent IS NULL OR (passing_score_percent >= 0 AND passing_score_percent <= 100)),
  max_attempts integer CHECK (max_attempts IS NULL OR max_attempts > 0),
  time_limit_minutes integer CHECK (time_limit_minutes IS NULL OR time_limit_minutes > 0),
  is_required boolean NOT NULL DEFAULT true,
  randomize_questions boolean NOT NULL DEFAULT false,
  show_correct_answers boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, course_id)
    REFERENCES public.lms_course (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, module_id)
    REFERENCES public.lms_course_module (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, lesson_id)
    REFERENCES public.lms_lesson (tenant_id, id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_lms_assessment_course
  ON public.lms_assessment (tenant_id, course_id, sort_order);

-- 11. Assessment Questions
CREATE TABLE IF NOT EXISTS public.lms_assessment_question (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  assessment_id uuid NOT NULL,
  question_type text NOT NULL
    CHECK (question_type IN ('multiple_choice', 'multi_select', 'true_false', 'short_text', 'long_text', 'file_upload')),
  prompt text NOT NULL CHECK (length(btrim(prompt)) >= 1),
  options jsonb NOT NULL DEFAULT '[]'::jsonb,
  correct_answer jsonb,
  points numeric(8, 2) NOT NULL DEFAULT 1 CHECK (points >= 0),
  explanation text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  is_required boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, assessment_id)
    REFERENCES public.lms_assessment (tenant_id, id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_lms_assessment_question_order
  ON public.lms_assessment_question (tenant_id, assessment_id, sort_order);

-- 12. Assessment Attempts
CREATE TABLE IF NOT EXISTS public.lms_assessment_attempt (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  enrolment_id uuid NOT NULL,
  assessment_id uuid NOT NULL,
  member_id uuid NOT NULL,
  attempt_number integer NOT NULL DEFAULT 1 CHECK (attempt_number >= 1),
  status text NOT NULL DEFAULT 'in_progress'
    CHECK (status IN ('in_progress', 'submitted', 'pending_marking', 'passed', 'failed')),
  answers jsonb NOT NULL DEFAULT '{}'::jsonb,
  auto_score numeric(8, 2) CHECK (auto_score IS NULL OR auto_score >= 0),
  manual_score numeric(8, 2) CHECK (manual_score IS NULL OR manual_score >= 0),
  total_score numeric(8, 2) CHECK (total_score IS NULL OR total_score >= 0),
  max_score numeric(8, 2) CHECK (max_score IS NULL OR max_score >= 0),
  score_percent numeric(5, 2) CHECK (score_percent IS NULL OR (score_percent >= 0 AND score_percent <= 100)),
  passed boolean,
  feedback text,
  marked_by_kind text CHECK (marked_by_kind IS NULL OR marked_by_kind IN ('member', 'tenant_user', 'platform_owner', 'system')),
  marked_by_id text,
  marked_by_name text,
  marked_at timestamptz,
  started_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, enrolment_id, assessment_id, attempt_number),
  FOREIGN KEY (tenant_id, enrolment_id)
    REFERENCES public.lms_enrolment (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, assessment_id)
    REFERENCES public.lms_assessment (tenant_id, id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_lms_assessment_attempt_marking
  ON public.lms_assessment_attempt (tenant_id, status, submitted_at DESC);

-- 13. Assignment Submissions
CREATE TABLE IF NOT EXISTS public.lms_assignment_submission (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  enrolment_id uuid NOT NULL,
  assessment_id uuid NOT NULL,
  attempt_id uuid,
  member_id uuid NOT NULL,
  submission_text text NOT NULL DEFAULT '',
  attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'submitted', 'under_review', 'passed', 'failed', 'resubmission_requested')),
  score numeric(8, 2) CHECK (score IS NULL OR score >= 0),
  max_score numeric(8, 2) CHECK (max_score IS NULL OR max_score >= 0),
  feedback text,
  marked_by_kind text CHECK (marked_by_kind IS NULL OR marked_by_kind IN ('member', 'tenant_user', 'platform_owner', 'system')),
  marked_by_id text,
  marked_by_name text,
  marked_at timestamptz,
  submitted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, enrolment_id)
    REFERENCES public.lms_enrolment (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, assessment_id)
    REFERENCES public.lms_assessment (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, attempt_id)
    REFERENCES public.lms_assessment_attempt (tenant_id, id)
    ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_lms_assignment_submission_status
  ON public.lms_assignment_submission (tenant_id, status, submitted_at DESC);

-- 14. Course Completions
CREATE TABLE IF NOT EXISTS public.lms_course_completion (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  enrolment_id uuid NOT NULL,
  course_id uuid NOT NULL,
  member_id uuid NOT NULL,
  completed_at timestamptz NOT NULL DEFAULT now(),
  completion_method text NOT NULL DEFAULT 'automatic'
    CHECK (completion_method IN ('automatic', 'admin_override')),
  cpd_points_awarded numeric(8, 2) CHECK (cpd_points_awarded IS NULL OR cpd_points_awarded >= 0),
  cpd_record_id uuid,
  certificate_number text,
  certificate_template_id uuid,
  certificate_url text,
  certificate_issued_at timestamptz,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, enrolment_id),
  FOREIGN KEY (tenant_id, enrolment_id)
    REFERENCES public.lms_enrolment (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, course_id)
    REFERENCES public.lms_course (tenant_id, id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_lms_course_completion_member
  ON public.lms_course_completion (tenant_id, member_id, completed_at DESC);

-- 15. Drip Notification Logs
CREATE TABLE IF NOT EXISTS public.lms_drip_notification_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  enrolment_id uuid NOT NULL,
  course_id uuid NOT NULL,
  member_id uuid NOT NULL,
  target_type text NOT NULL CHECK (target_type IN ('module', 'lesson')),
  target_id uuid NOT NULL,
  scheduled_for timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'skipped', 'failed')),
  sent_at timestamptz,
  error_message text,
  email_log_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, enrolment_id, target_type, target_id),
  FOREIGN KEY (tenant_id, enrolment_id)
    REFERENCES public.lms_enrolment (tenant_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, course_id)
    REFERENCES public.lms_course (tenant_id, id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_lms_drip_notification_schedule
  ON public.lms_drip_notification_log (tenant_id, status, scheduled_for);

-- 16. LMS Audit Logs
CREATE TABLE IF NOT EXISTS public.lms_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  entity_type text NOT NULL CHECK (length(btrim(entity_type)) BETWEEN 1 AND 80),
  entity_id text NOT NULL CHECK (length(btrim(entity_id)) BETWEEN 1 AND 200),
  action text NOT NULL CHECK (length(btrim(action)) BETWEEN 1 AND 80),
  summary text NOT NULL DEFAULT '',
  actor_kind text CHECK (actor_kind IS NULL OR actor_kind IN ('member', 'tenant_user', 'platform_owner', 'system')),
  actor_id text,
  actor_name text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lms_audit_log_tenant_entity_created
  ON public.lms_audit_log (tenant_id, entity_type, entity_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_lms_audit_log_tenant_created
  ON public.lms_audit_log (tenant_id, created_at DESC);

-- Enable Row Level Security on all LMS tables
ALTER TABLE public.lms_tenant_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lms_course ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lms_course_module ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lms_lesson ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lms_lesson_block ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lms_course_prerequisite ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lms_enrolment ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lms_lesson_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lms_video_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lms_assessment ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lms_assessment_question ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lms_assessment_attempt ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lms_assignment_submission ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lms_course_completion ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lms_drip_notification_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lms_audit_log ENABLE ROW LEVEL SECURITY;

-- Strict role grants: server-only via service_role
REVOKE ALL ON
  public.lms_tenant_settings,
  public.lms_course,
  public.lms_course_module,
  public.lms_lesson,
  public.lms_lesson_block,
  public.lms_course_prerequisite,
  public.lms_enrolment,
  public.lms_lesson_progress,
  public.lms_video_progress,
  public.lms_assessment,
  public.lms_assessment_question,
  public.lms_assessment_attempt,
  public.lms_assignment_submission,
  public.lms_course_completion,
  public.lms_drip_notification_log,
  public.lms_audit_log
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.lms_tenant_settings,
  public.lms_course,
  public.lms_course_module,
  public.lms_lesson,
  public.lms_lesson_block,
  public.lms_course_prerequisite,
  public.lms_enrolment,
  public.lms_lesson_progress,
  public.lms_video_progress,
  public.lms_assessment,
  public.lms_assessment_question,
  public.lms_assessment_attempt,
  public.lms_assignment_submission,
  public.lms_course_completion,
  public.lms_drip_notification_log,
  public.lms_audit_log
TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
