-- Send Survey (registrant) invitations share the attendee's booking/assignment
-- entitlement but keep their own delivery evidence. Never impersonate a
-- certificate or campaign delivery. Apply on DEST only, AFTER
-- 202612310050_registrant_survey_delivery.sql and the 20261121..20261201
-- survey invitation / anonymous completion migrations.
-- Runner: scripts/apply-registrant-survey-invitations.mjs (dry-run by default).
BEGIN;

-- Delivery evidence: inserted pending; pending resolves to accepted, failed or
-- unknown; unknown may only be reconciled to accepted or failed. Accepted and
-- failed rows are immutable, so an accepted row can safely authorise links.
CREATE OR REPLACE FUNCTION public.guard_registrant_survey_delivery() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $fn$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' OR NEW.recipient IS DISTINCT FROM lower(trim(NEW.recipient)) THEN
      RAISE EXCEPTION 'Survey email delivery must start pending for a normalised recipient';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - 'status' - 'provider_message_id' - 'updated_at')
      IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'provider_message_id' - 'updated_at')
    OR NOT ((OLD.status = 'pending' AND NEW.status IN ('accepted', 'failed', 'unknown'))
      OR (OLD.status = 'unknown' AND NEW.status IN ('accepted', 'failed')))
  THEN RAISE EXCEPTION 'Survey email delivery is immutable once resolved'; END IF;
  RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION public.guard_registrant_survey_delivery() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_registrant_survey_delivery ON public.registrant_survey_delivery;
CREATE TRIGGER guard_registrant_survey_delivery BEFORE INSERT OR UPDATE ON public.registrant_survey_delivery
  FOR EACH ROW EXECUTE FUNCTION public.guard_registrant_survey_delivery();

ALTER TABLE public.certificate_survey_credential ADD COLUMN IF NOT EXISTS registrant_delivery_id uuid
  REFERENCES public.registrant_survey_delivery(id);
ALTER TABLE public.certificate_survey_credential DROP CONSTRAINT IF EXISTS survey_credential_one_delivery;
ALTER TABLE public.certificate_survey_credential ADD CONSTRAINT survey_credential_one_delivery
  CHECK (num_nonnulls(delivery_id, campaign_delivery_id, registrant_delivery_id) = 1);
CREATE INDEX IF NOT EXISTS certificate_survey_credential_registrant_delivery_idx
  ON public.certificate_survey_credential(registrant_delivery_id);

-- Service-only common read model. The discriminator prevents an equal UUID in
-- different ledgers from substituting one kind of delivery for another.
CREATE OR REPLACE VIEW public.survey_invitation_delivery AS
  SELECT id, tenant_id, booking_source, booking_id, status, 'certificate'::text AS kind
    FROM public.attendee_cpd_certificate_delivery
  UNION ALL
  SELECT id, tenant_id, booking_source, booking_id, status, 'campaign'::text AS kind
    FROM public.campaign_survey_delivery
  UNION ALL
  SELECT id, tenant_id, booking_source, booking_id, status, 'registrant'::text AS kind
    FROM public.registrant_survey_delivery;
REVOKE ALL ON public.survey_invitation_delivery FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.survey_invitation_delivery TO service_role;

CREATE OR REPLACE FUNCTION public.guard_certificate_survey_credential() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $fn$
BEGIN
  IF TG_OP = 'INSERT' AND NOT EXISTS (
    SELECT 1 FROM public.certificate_survey_entitlement e
    JOIN public.survey_invitation_delivery d ON
      ((d.kind = 'certificate' AND d.id = NEW.delivery_id)
        OR (d.kind = 'campaign' AND d.id = NEW.campaign_delivery_id)
        OR (d.kind = 'registrant' AND d.id = NEW.registrant_delivery_id))
    WHERE e.id = NEW.entitlement_id AND d.tenant_id = e.tenant_id
      AND d.booking_source = e.booking_source AND d.booking_id = e.booking_id AND d.status = 'pending'
      AND (d.kind = 'certificate'
        OR (d.kind = 'campaign' AND EXISTS (
          SELECT 1 FROM public.campaign_survey_delivery cd
          JOIN public.event_survey_assignment a ON a.id = e.assignment_id AND a.tenant_id = e.tenant_id
          WHERE cd.id = NEW.campaign_delivery_id AND cd.source_email = e.recipient_email
            AND cd.event_type = a.event_type
            AND cd.event_id = CASE WHEN a.event_type = 'event' THEN a.event_id ELSE a.complex_event_id END
        ))
        -- A Send Survey delivery is for exactly one assignment and recipient.
        OR (d.kind = 'registrant' AND EXISTS (
          SELECT 1 FROM public.registrant_survey_delivery rd
          WHERE rd.id = NEW.registrant_delivery_id AND rd.assignment_id = e.assignment_id
            AND rd.recipient = e.recipient_email
        )))
  ) THEN RAISE EXCEPTION 'Survey credential must belong to its pending delivery'; END IF;
  IF TG_OP = 'UPDATE' AND (
    (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at)
    OR NEW.entitlement_id IS DISTINCT FROM OLD.entitlement_id
    OR NEW.delivery_id IS DISTINCT FROM OLD.delivery_id
    OR NEW.campaign_delivery_id IS DISTINCT FROM OLD.campaign_delivery_id
    OR NEW.registrant_delivery_id IS DISTINCT FROM OLD.registrant_delivery_id
    OR NEW.token_hash IS DISTINCT FROM OLD.token_hash
  ) THEN RAISE EXCEPTION 'Survey credential scope and delivery state are immutable'; END IF;
  RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION public.guard_certificate_survey_credential() FROM PUBLIC, anon, authenticated;

-- Extend the deployed redemption functions in place. Each replacement must
-- match exactly once; anything unexpected fails closed for review. Reruns are
-- no-ops once the registrant branch is present.
DO $migration$
DECLARE
  definition text;
  old_text text;
  new_text text;
  matches int;
  v_ref text;
BEGIN
  -- Certificate-style (identified) submission.
  definition := pg_get_functiondef('public.create_certificate_survey_submission(jsonb,jsonb,text)'::regprocedure);
  IF position('registrant_delivery_id' IN definition) = 0 THEN
    FOREACH v_ref IN ARRAY ARRAY['c', 'v_credential'] LOOP
      new_text := format('(d.kind = ''campaign'' AND d.id = %s.campaign_delivery_id) OR (d.kind = ''registrant'' AND d.id = %s.registrant_delivery_id))', v_ref, v_ref);
      old_text := format('(d.kind = ''campaign'' AND d.id = %s.campaign_delivery_id))', v_ref);
      matches := (length(definition) - length(replace(definition, old_text, ''))) / length(old_text);
      IF matches <> 1 THEN
        RAISE EXCEPTION 'Unexpected survey submission function; review migration before applying';
      END IF;
      definition := replace(definition, old_text, new_text);
    END LOOP;
    EXECUTE definition;
  END IF;

  -- Enhanced anonymous completion.
  definition := pg_get_functiondef('public.accept_anonymous_survey_completion(jsonb,jsonb,uuid,text,text)'::regprocedure);
  IF position('registrant_delivery_id' IN definition) = 0 THEN
    old_text := 'OR (d.kind=''campaign'' AND d.id=v_credential.campaign_delivery_id))';
    new_text := 'OR (d.kind=''campaign'' AND d.id=v_credential.campaign_delivery_id)
          OR (d.kind=''registrant'' AND d.id=v_credential.registrant_delivery_id))';
    matches := (length(definition) - length(replace(definition, old_text, ''))) / length(old_text);
    IF matches <> 1 THEN
      RAISE EXCEPTION 'Unexpected anonymous survey acceptance function; review migration before applying';
    END IF;
    EXECUTE replace(definition, old_text, new_text);
  END IF;

  -- Explicit attendee profile confirmation.
  definition := pg_get_functiondef('public.confirm_survey_invitation_attendee(uuid,uuid,uuid,uuid,bigint,bigint,bigint,text)'::regprocedure);
  IF position('registrant_delivery_id' IN definition) = 0 THEN
    old_text := '  IF c.campaign_delivery_id IS NOT NULL THEN';
    new_text := '  IF c.registrant_delivery_id IS NOT NULL THEN
    SELECT status=''accepted'' INTO delivery_ok FROM public.registrant_survey_delivery
      WHERE id=c.registrant_delivery_id AND tenant_id=p_tenant_id
        AND booking_source=g.booking_source AND booking_id=g.booking_id
        AND assignment_id=g.assignment_id FOR SHARE;
  ELSIF c.campaign_delivery_id IS NOT NULL THEN';
    matches := (length(definition) - length(replace(definition, old_text, ''))) / length(old_text);
    IF matches <> 1 THEN
      RAISE EXCEPTION 'Unexpected invitation attendee confirmation function; review migration before applying';
    END IF;
    EXECUTE replace(definition, old_text, new_text);
  END IF;
END;
$migration$;
-- CREATE OR REPLACE keeps grants on existing functions, but re-issue the
-- lockdown so a fresh installation is never PUBLIC-executable.
REVOKE ALL ON FUNCTION public.create_certificate_survey_submission(jsonb,jsonb,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_certificate_survey_submission(jsonb,jsonb,text) TO service_role;
REVOKE ALL ON FUNCTION public.accept_anonymous_survey_completion(jsonb,jsonb,uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accept_anonymous_survey_completion(jsonb,jsonb,uuid,text,text) TO service_role;
REVOKE ALL ON FUNCTION public.confirm_survey_invitation_attendee(uuid,uuid,uuid,uuid,bigint,bigint,bigint,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_survey_invitation_attendee(uuid,uuid,uuid,uuid,bigint,bigint,bigint,text) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
