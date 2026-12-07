-- Event deletion detaches cancelled registrations before removing the event
-- row (booking.event_id is also ON DELETE SET NULL). The shared-checkout
-- financial guard treats event_id as protected, so a funnel-owned booking that
-- was already cancelled through the allocation-aware reversal blocked both the
-- detach and the event delete.
--
-- Narrow exception: an already-cancelled, funnel-owned registration may have
-- event_id cleared (never re-pointed) only while its event is being deleted,
-- i.e. the event row is in 'cancelling' or no longer exists (FK SET NULL).
-- Every other protected field, active registration and re-parenting stays
-- blocked. The immutable funnel link keeps the original event_id for recovery.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$
DECLARE def text;needle text:='IF to_jsonb(OLD)->k IS DISTINCT FROM to_jsonb(NEW)->k THEN';
BEGIN
 SELECT pg_get_functiondef('public.event_funnel_booking_financial_guard()'::regprocedure) INTO def;
 IF (length(def)-length(replace(def,needle,'')))/length(needle)<>1 THEN
   RAISE EXCEPTION 'Unexpected financial guard baseline';
 END IF;
 IF position('event_deletion_detach' IN def)>0 THEN RAISE EXCEPTION 'Event deletion detach already installed';END IF;
 EXECUTE replace(def,needle,$patch$
 -- event_deletion_detach
 IF k='event_id' AND OLD.event_id IS NOT NULL AND NEW.event_id IS NULL
   AND OLD.status='cancelled' AND NEW.status='cancelled' AND (
     (TG_TABLE_NAME='booking' AND NOT EXISTS(SELECT 1 FROM public.event e
       WHERE e.id=OLD.event_id AND e.status IS DISTINCT FROM 'cancelling'))
     OR (TG_TABLE_NAME='complex_event_booking' AND NOT EXISTS(SELECT 1 FROM public.complex_event e
       WHERE e.id=OLD.event_id AND e.status IS DISTINCT FROM 'cancelling'))
 ) THEN CONTINUE;END IF;
 $patch$||needle);
END $$;
REVOKE ALL ON FUNCTION public.event_funnel_booking_financial_guard() FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
