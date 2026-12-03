-- Administrator-confirmed links between provider participants and bookings.
--
-- Zoom reports for registration-off meetings carry no email or registrant ID
-- for most guests, so automatic identity cannot match them. An administrator
-- may link each provider participant (one Zoom join, identified by Zoom's
-- per-report participant ID) to one booking of the same event. Links are
-- durable evidence: they survive later provider syncs, and an undo records who
-- removed the link and when instead of deleting it.
--
-- Outcomes are still materialized only through replace_attendance_report_snapshot;
-- this table never changes outcomes by itself.

DO $$
BEGIN
  IF to_regclass('public.attendance_manual_match') IS NOT NULL THEN
    RAISE EXCEPTION 'attendance_manual_match already exists; do not replay this migration';
  END IF;
END $$;

CREATE TABLE public.attendance_manual_match (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  provider text NOT NULL CHECK (provider IN ('zoom')),
  attendance_target_id uuid NOT NULL REFERENCES public.attendance_target(id) ON DELETE CASCADE,
  provider_participant_id text NOT NULL CHECK (length(provider_participant_id) BETWEEN 1 AND 300),
  participant_name text CHECK (participant_name IS NULL OR length(participant_name) <= 500),
  booking_type text NOT NULL CHECK (booking_type IN ('booking', 'complex_event_booking')),
  booking_id uuid NOT NULL,
  linked_by text NOT NULL CHECK (length(linked_by) BETWEEN 1 AND 200),
  linked_at timestamptz NOT NULL DEFAULT now(),
  unlinked_by text CHECK (unlinked_by IS NULL OR length(unlinked_by) BETWEEN 1 AND 200),
  unlinked_at timestamptz,
  unlink_reason text CHECK (unlink_reason IS NULL OR unlink_reason IN ('admin_undo')),
  CHECK ((unlinked_at IS NULL) = (unlinked_by IS NULL)),
  CHECK ((unlinked_at IS NULL) = (unlink_reason IS NULL))
);

-- One active booking per provider participant on a target.
CREATE UNIQUE INDEX attendance_manual_match_active_participant
  ON public.attendance_manual_match (tenant_id, provider, attendance_target_id, provider_participant_id)
  WHERE unlinked_at IS NULL;

CREATE INDEX attendance_manual_match_target
  ON public.attendance_manual_match (tenant_id, attendance_target_id);

CREATE INDEX attendance_manual_match_booking
  ON public.attendance_manual_match (tenant_id, booking_type, booking_id);

-- Link evidence is immutable; the only permitted change is a single undo.
CREATE FUNCTION public.attendance_manual_match_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Allowed only as a cascade from a deleted attendance target.
    IF pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'attendance manual links are retained; record an undo instead';
  END IF;
  IF OLD.unlinked_at IS NOT NULL THEN
    RAISE EXCEPTION 'attendance manual link is already undone';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.provider IS DISTINCT FROM OLD.provider
     OR NEW.attendance_target_id IS DISTINCT FROM OLD.attendance_target_id
     OR NEW.provider_participant_id IS DISTINCT FROM OLD.provider_participant_id
     OR NEW.participant_name IS DISTINCT FROM OLD.participant_name
     OR NEW.booking_type IS DISTINCT FROM OLD.booking_type
     OR NEW.booking_id IS DISTINCT FROM OLD.booking_id
     OR NEW.linked_by IS DISTINCT FROM OLD.linked_by
     OR NEW.linked_at IS DISTINCT FROM OLD.linked_at THEN
    RAISE EXCEPTION 'attendance manual link evidence cannot be changed';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER attendance_manual_match_guard_update
  BEFORE UPDATE ON public.attendance_manual_match
  FOR EACH ROW EXECUTE FUNCTION public.attendance_manual_match_guard();

-- Direct deletes are refused; cascades from a deleted attendance target run
-- at trigger depth > 1 and are allowed.
CREATE TRIGGER attendance_manual_match_guard_delete
  BEFORE DELETE ON public.attendance_manual_match
  FOR EACH ROW EXECUTE FUNCTION public.attendance_manual_match_guard();

ALTER TABLE public.attendance_manual_match ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.attendance_manual_match FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.attendance_manual_match TO service_role;
-- Hosted default privileges also grant DELETE/TRUNCATE; links are never deleted.
REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.attendance_manual_match FROM service_role;
REVOKE ALL ON FUNCTION public.attendance_manual_match_guard() FROM PUBLIC, anon, authenticated;
