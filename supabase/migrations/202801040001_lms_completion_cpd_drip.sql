BEGIN;
SET LOCAL lock_timeout = '5s';

-- LMS Completion, CPD Ledger Integration, Certificates, and Drip Notification Schema Extension
-- 1. Extend member_cpd_points_ledger with entry_kind = 'lms_course_completion'
--    and an idempotent SECURITY DEFINER RPC record_lms_cpd_points_award().
-- 2. Extend lms_course_completion with immutable completion_snapshot and
--    per-channel idempotent fulfillment tracking (CPD, certificate, email).
-- 3. Extend lms_drip_notification_log to allow atomic 'claimed' status and
--    provider_message_id tracking.

-- ============================================================================
-- 1. member_cpd_points_ledger: support lms_course_completion awards
-- ============================================================================
ALTER TABLE public.member_cpd_points_ledger
  ADD COLUMN IF NOT EXISTS lms_completion_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS uq_member_cpd_points_lms_completion
  ON public.member_cpd_points_ledger (tenant_id, lms_completion_id)
  WHERE lms_completion_id IS NOT NULL;

-- Preserve all existing event/import/correction/manual_award check predicates.
DO $$
DECLARE
  n text;
  predicate text;
BEGIN
  FOREACH n IN ARRAY ARRAY['cpd_entry_kind', 'cpd_entry_sign', 'cpd_entry_context'] LOOP
    SELECT pg_get_expr(conbin, conrelid)
      INTO predicate
      FROM pg_constraint
     WHERE conrelid = 'public.member_cpd_points_ledger'::regclass
       AND conname = n;
    IF predicate IS NOT NULL AND position('lms_course_completion' in predicate) = 0 THEN
      EXECUTE format('ALTER TABLE public.member_cpd_points_ledger DROP CONSTRAINT %I', n);
      EXECUTE format(
        'ALTER TABLE public.member_cpd_points_ledger ADD CONSTRAINT %I CHECK (entry_kind = ''lms_course_completion'' OR (%s))',
        n,
        predicate
      );
    END IF;
  END LOOP;
END $$;

ALTER TABLE public.member_cpd_points_ledger
  DROP CONSTRAINT IF EXISTS cpd_lms_context;

ALTER TABLE public.member_cpd_points_ledger
  ADD CONSTRAINT cpd_lms_context CHECK ((
    (
      entry_kind = 'lms_course_completion'
      AND lms_completion_id IS NOT NULL
      AND points_value > 0
      AND points_value < 100000000000000
      AND activity_date IS NOT NULL
      AND length(btrim(activity_title)) BETWEEN 1 AND 300
      AND NULLIF(btrim(created_by), '') IS NOT NULL
      AND event_id IS NULL AND event_type IS NULL
      AND booking_id IS NULL AND booking_type IS NULL
      AND award_trigger IS NULL AND occurrence_key IS NULL
      AND rule_id IS NULL AND rule_snapshot IS NULL
      AND import_batch_id IS NULL AND source_system IS NULL
      AND source_entry_id IS NULL AND source_metadata IS NULL
      AND row_hash IS NULL AND reversal_of IS NULL AND correction_of IS NULL
      AND manual_key IS NULL AND manual_certificate IS NULL
    )
    OR (
      entry_kind <> 'lms_course_completion'
      AND lms_completion_id IS NULL
    )
  ) IS TRUE);

CREATE OR REPLACE FUNCTION public.validate_lms_cpd_award()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.entry_kind = 'lms_course_completion' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.member
      WHERE tenant_id = NEW.tenant_id
        AND id = NEW.member_id
    ) THEN
      RAISE EXCEPTION 'Invalid LMS CPD member scope';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.validate_lms_cpd_award() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS validate_lms_cpd_award ON public.member_cpd_points_ledger;
CREATE TRIGGER validate_lms_cpd_award
  BEFORE INSERT ON public.member_cpd_points_ledger
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_lms_cpd_award();

CREATE OR REPLACE FUNCTION public.record_lms_cpd_points_award(
  p_tenant_id uuid,
  p_member_id uuid,
  p_completion_id uuid,
  p_points numeric,
  p_title text,
  p_date date,
  p_actor text DEFAULT 'system:lms-completion'
)
RETURNS public.member_cpd_points_ledger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  existing public.member_cpd_points_ledger%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role required';
  END IF;

  IF p_tenant_id IS NULL
     OR p_member_id IS NULL
     OR p_completion_id IS NULL
     OR p_points IS NULL
     OR p_points <= 0
     OR p_points >= 100000000000000
     OR p_points <> round(p_points, 6)
     OR p_date IS NULL
     OR p_title IS NULL
     OR length(btrim(p_title)) NOT BETWEEN 1 AND 300
     OR NULLIF(btrim(p_actor), '') IS NULL
  THEN
    RAISE EXCEPTION 'Invalid LMS CPD points award' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.member
    WHERE tenant_id = p_tenant_id
      AND id = p_member_id
  ) THEN
    RAISE EXCEPTION 'Member not found' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(p_tenant_id::text || ':lms-cpd:' || p_completion_id::text, 0)
  );

  SELECT *
    INTO existing
    FROM public.member_cpd_points_ledger
   WHERE tenant_id = p_tenant_id
     AND lms_completion_id = p_completion_id;

  IF FOUND THEN
    RETURN existing;
  END IF;

  INSERT INTO public.member_cpd_points_ledger (
    tenant_id,
    member_id,
    entry_kind,
    points_value,
    activity_date,
    activity_title,
    created_by,
    lms_completion_id,
    evidence_type
  )
  VALUES (
    p_tenant_id,
    p_member_id,
    'lms_course_completion',
    p_points,
    p_date,
    btrim(p_title),
    btrim(p_actor),
    p_completion_id,
    'lms_course_completion'
  )
  RETURNING * INTO existing;

  RETURN existing;
END;
$$;

REVOKE ALL ON FUNCTION public.record_lms_cpd_points_award(uuid, uuid, uuid, numeric, text, date, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_lms_cpd_points_award(uuid, uuid, uuid, numeric, text, date, text)
  TO service_role;

-- ============================================================================
-- 2. lms_course_completion: immutable completion snapshot & fulfillment state
-- ============================================================================
ALTER TABLE public.lms_course_completion
  ADD COLUMN IF NOT EXISTS completion_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS cpd_award_status text NOT NULL DEFAULT 'not_applicable',
  ADD COLUMN IF NOT EXISTS cpd_award_error text,
  ADD COLUMN IF NOT EXISTS certificate_status text NOT NULL DEFAULT 'not_applicable',
  ADD COLUMN IF NOT EXISTS certificate_key text,
  ADD COLUMN IF NOT EXISTS certificate_error text,
  ADD COLUMN IF NOT EXISTS completion_email_status text NOT NULL DEFAULT 'not_applicable',
  ADD COLUMN IF NOT EXISTS completion_email_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS completion_email_message_id text,
  ADD COLUMN IF NOT EXISTS completion_email_error text;

ALTER TABLE public.lms_course_completion
  DROP CONSTRAINT IF EXISTS lms_course_completion_cpd_award_status_check;
ALTER TABLE public.lms_course_completion
  ADD CONSTRAINT lms_course_completion_cpd_award_status_check
  CHECK (cpd_award_status IN ('not_applicable', 'pending', 'awarded', 'failed'));

ALTER TABLE public.lms_course_completion
  DROP CONSTRAINT IF EXISTS lms_course_completion_certificate_status_check;
ALTER TABLE public.lms_course_completion
  ADD CONSTRAINT lms_course_completion_certificate_status_check
  CHECK (certificate_status IN ('not_applicable', 'pending', 'issued', 'failed'));

ALTER TABLE public.lms_course_completion
  DROP CONSTRAINT IF EXISTS lms_course_completion_email_status_check;
ALTER TABLE public.lms_course_completion
  ADD CONSTRAINT lms_course_completion_email_status_check
  CHECK (completion_email_status IN ('not_applicable', 'pending', 'claimed', 'sent', 'failed'));

-- Protect immutable historical completion fields from silent alteration once recorded.
CREATE OR REPLACE FUNCTION public.protect_lms_course_completion_snapshot()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.enrolment_id IS DISTINCT FROM OLD.enrolment_id
     OR NEW.course_id IS DISTINCT FROM OLD.course_id
     OR NEW.member_id IS DISTINCT FROM OLD.member_id
     OR NEW.completed_at IS DISTINCT FROM OLD.completed_at
     OR (OLD.completion_snapshot <> '{}'::jsonb AND NEW.completion_snapshot IS DISTINCT FROM OLD.completion_snapshot)
  THEN
    RAISE EXCEPTION 'LMS course completion snapshot and identity are immutable';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_lms_course_completion_snapshot ON public.lms_course_completion;
CREATE TRIGGER protect_lms_course_completion_snapshot
  BEFORE UPDATE ON public.lms_course_completion
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_lms_course_completion_snapshot();

-- ============================================================================
-- 3. lms_drip_notification_log: atomic claim status & provider message ID
-- ============================================================================
ALTER TABLE public.lms_drip_notification_log
  DROP CONSTRAINT IF EXISTS lms_drip_notification_log_status_check;

ALTER TABLE public.lms_drip_notification_log
  ADD CONSTRAINT lms_drip_notification_log_status_check
  CHECK (status IN ('pending', 'claimed', 'sent', 'skipped', 'failed'));

ALTER TABLE public.lms_drip_notification_log
  ADD COLUMN IF NOT EXISTS provider_message_id text;

-- ============================================================================
-- 4. issued_cpd_certificate: allow LMS course completion certificates
-- ============================================================================
DO $$
DECLARE
  r record;
BEGIN
  IF to_regclass('public.issued_cpd_certificate') IS NOT NULL THEN
    -- Relax capture_reason CHECK to include 'lms_course_completion'
    FOR r IN
      SELECT conname, pg_get_expr(conbin, conrelid) AS expr
      FROM pg_constraint
      WHERE conrelid = 'public.issued_cpd_certificate'::regclass
        AND contype = 'c'
        AND pg_get_expr(conbin, conrelid) LIKE '%capture_reason%'
    LOOP
      IF position('lms_course_completion' in r.expr) = 0 THEN
        EXECUTE format('ALTER TABLE public.issued_cpd_certificate DROP CONSTRAINT %I', r.conname);
        EXECUTE format(
          'ALTER TABLE public.issued_cpd_certificate ADD CONSTRAINT %I CHECK (capture_reason = ''lms_course_completion'' OR (%s))',
          r.conname,
          r.expr
        );
      END IF;
    END LOOP;

    -- Relax certificate_key CHECK to include 'lms:<uuid>'
    FOR r IN
      SELECT conname, pg_get_expr(conbin, conrelid) AS expr
      FROM pg_constraint
      WHERE conrelid = 'public.issued_cpd_certificate'::regclass
        AND contype = 'c'
        AND pg_get_expr(conbin, conrelid) LIKE '%certificate_key%'
    LOOP
      IF position('lms:' in r.expr) = 0 AND position('|lms' in r.expr) = 0 THEN
        EXECUTE format('ALTER TABLE public.issued_cpd_certificate DROP CONSTRAINT %I', r.conname);
        EXECUTE format(
          'ALTER TABLE public.issued_cpd_certificate ADD CONSTRAINT %I CHECK (certificate_key ~ ''^lms:[0-9a-f-]{36}$'' OR (%s))',
          r.conname,
          r.expr
        );
      END IF;
    END LOOP;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
