-- NEW migration; review/install separately. Never replay session_surveys.
BEGIN;
DO $preflight$ BEGIN
  IF to_regprocedure('public.session_survey_ready()') IS NULL
    OR to_regprocedure('public.create_session_survey_submission(jsonb,jsonb,uuid)') IS NULL
    OR to_regprocedure('public.accept_session_anonymous_survey_completion(jsonb,jsonb,uuid,text,text,uuid)') IS NULL THEN
    RAISE EXCEPTION 'Install/verify the separately approved session survey prerequisite; do not replay historical migrations';
  END IF;
END $preflight$;
CREATE TABLE public.native_survey_attempt (
  key_hash text PRIMARY KEY CHECK(key_hash ~ '^[a-f0-9]{64}$'),
  tenant_id uuid, member_id uuid, assignment_id uuid, snapshot_id uuid,
  snapshot_hash text, payload_mac text,
  outcome text NOT NULL CHECK(outcome IN ('accepted','confirmed_duplicate','not_accepted','expired')),
  code text NOT NULL,
  expires_on date NOT NULL DEFAULT ((clock_timestamp() AT TIME ZONE 'UTC')::date+30),
  CHECK(outcome='expired' OR (tenant_id IS NOT NULL AND member_id IS NOT NULL
    AND assignment_id IS NOT NULL AND snapshot_id IS NOT NULL
    AND snapshot_hash ~ '^[a-f0-9]{64}$' AND payload_mac ~ '^[a-f0-9]{64}$'))
);
-- No response/answer ID, raw retry key, raw payload, plain answer digest,
-- booking identifier or precise acceptance timestamp in this identity ledger.
ALTER TABLE public.native_survey_attempt ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.native_survey_attempt FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX native_survey_attempt_expiry ON public.native_survey_attempt(expires_on) WHERE outcome<>'expired';

CREATE FUNCTION public.native_survey_expire() RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE n bigint;
BEGIN
  UPDATE public.native_survey_attempt SET outcome='expired',code='ATTEMPT_EXPIRED',
    tenant_id=NULL,member_id=NULL,assignment_id=NULL,snapshot_id=NULL,snapshot_hash=NULL,payload_mac=NULL
    WHERE expires_on<=(clock_timestamp() AT TIME ZONE 'UTC')::date AND outcome<>'expired';
  GET DIAGNOSTICS n=ROW_COUNT;
  RETURN n;
END $$;

CREATE FUNCTION public.native_survey_receipt(p_scope jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.native_survey_attempt;
BEGIN
  -- Same key lock as acceptance. A read waits for an in-flight commit instead
  -- of falsely reporting "not accepted" while it is committing.
  PERFORM pg_advisory_xact_lock(hashtextextended('native-survey:'||(p_scope->>'key_hash'),0));
  SELECT * INTO r FROM public.native_survey_attempt WHERE key_hash=p_scope->>'key_hash' FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"outcome":"unresolved","code":"ATTEMPT_UNKNOWN"}'::jsonb; END IF;
  IF r.expires_on<=(clock_timestamp() AT TIME ZONE 'UTC')::date OR r.outcome='expired' THEN
    UPDATE public.native_survey_attempt SET outcome='expired',code='ATTEMPT_EXPIRED',
      tenant_id=NULL,member_id=NULL,assignment_id=NULL,snapshot_id=NULL,snapshot_hash=NULL,payload_mac=NULL
      WHERE key_hash=r.key_hash AND outcome<>'expired';
    RETURN '{"outcome":"unresolved","code":"ATTEMPT_EXPIRED"}'::jsonb;
  END IF;
  IF (r.tenant_id,r.member_id,r.assignment_id,r.snapshot_id,r.snapshot_hash) IS DISTINCT FROM
    ((p_scope->>'tenant_id')::uuid,(p_scope->>'member_id')::uuid,
     (p_scope->>'assignment_id')::uuid,(p_scope->>'snapshot_id')::uuid,p_scope->>'snapshot_hash') THEN
    RETURN '{"outcome":"unresolved","code":"ATTEMPT_CONTEXT_CONFLICT"}'::jsonb;
  END IF;
  IF p_scope ? 'payload_mac' AND r.payload_mac IS DISTINCT FROM p_scope->>'payload_mac' THEN
    RETURN '{"outcome":"unresolved","code":"ATTEMPT_PAYLOAD_CONFLICT"}'::jsonb;
  END IF;
  RETURN jsonb_build_object('outcome',r.outcome,'code',r.code,'replayed',true,'expiresOn',r.expires_on);
END $$;

CREATE FUNCTION public.native_survey_attempt(p_scope jsonb,p_guard jsonb,p_submission jsonb,
  p_answers jsonb,p_booking uuid,p_rejection text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE previous jsonb; result jsonb; f public.form; a public.event_survey_assignment;
  v public.survey_version; m public.member; b public.complex_event_booking;
  guard jsonb; outcome text:='accepted'; reason text:='ACCEPTED'; anon boolean;
  t uuid:=(p_scope->>'tenant_id')::uuid; mid uuid:=(p_scope->>'member_id')::uuid;
  aid uuid:=(p_scope->>'assignment_id')::uuid; sid uuid:=(p_scope->>'snapshot_id')::uuid;
BEGIN
  IF NOT coalesce(p_scope->>'key_hash' ~ '^[a-f0-9]{64}$',false)
    OR NOT coalesce(p_scope->>'payload_mac' ~ '^[a-f0-9]{64}$',false)
    OR NOT coalesce(p_scope->>'snapshot_hash' ~ '^[a-f0-9]{64}$',false)
    OR t IS NULL OR mid IS NULL OR aid IS NULL OR sid IS NULL THEN
    RAISE EXCEPTION 'Invalid native attempt' USING ERRCODE='22023';
  END IF;
  previous:=public.native_survey_receipt(p_scope);
  IF previous->>'code'<>'ATTEMPT_UNKNOWN' THEN RETURN previous; END IF;
  SELECT * INTO a FROM public.event_survey_assignment WHERE id=aid AND tenant_id=t;
  SELECT * INTO m FROM public.member WHERE id=mid AND tenant_id=t FOR SHARE;
  IF a.id IS NULL OR m.id IS NULL OR coalesce(btrim(m.email),'')='' THEN
    RAISE EXCEPTION 'Invalid native scope' USING ERRCODE='22023';
  END IF;
  -- Matches the old session acceptance lock order; publication shares the form
  -- row lock. Retry receipt lookup intentionally precedes all mutable gates.
  PERFORM pg_advisory_xact_lock(hashtextextended(t::text||':'||a.form_id::text,0));
  SELECT * INTO f FROM public.form WHERE id=a.form_id AND tenant_id=t FOR UPDATE;
  SELECT * INTO a FROM public.event_survey_assignment WHERE id=aid AND tenant_id=t FOR SHARE;
  SELECT * INTO v FROM public.survey_version WHERE id=sid AND tenant_id=t AND form_id=f.id FOR SHARE;
  SELECT jsonb_object_agg(k,to_jsonb(f)->k) INTO guard FROM jsonb_object_keys(p_guard) k;
  IF v.id IS NULL OR v.version_number IS DISTINCT FROM (f.survey_settings->>'current_version')::integer
    OR guard IS DISTINCT FROM p_guard THEN outcome:='not_accepted'; reason:='STALE_SNAPSHOT';
  ELSIF p_rejection IS NOT NULL THEN outcome:='not_accepted'; reason:=p_rejection;
  ELSIF f.form_type IS DISTINCT FROM 'survey' OR NOT coalesce(f.is_active,false)
    OR f.survey_settings->>'status' IS DISTINCT FROM 'published'
    OR (f.deactivate_at IS NOT NULL AND f.deactivate_at<=clock_timestamp())
    OR a.status IS DISTINCT FROM 'active' THEN outcome:='not_accepted'; reason:='SESSION_SURVEY_INELIGIBLE';
  ELSE
    BEGIN
      -- Service parameters must match the authenticated receipt scope.
      IF (p_submission->>'tenant_id')::uuid IS DISTINCT FROM t
        OR (p_submission->>'survey_assignment_id')::uuid IS DISTINCT FROM aid
        OR (p_submission->>'form_id')::uuid IS DISTINCT FROM f.id
        OR (p_submission->>'survey_version_id')::uuid IS DISTINCT FROM sid THEN
        RAISE EXCEPTION 'Invalid native submission scope' USING ERRCODE='22023';
      END IF;
      SELECT * INTO b FROM public.complex_event_booking WHERE id=p_booking AND tenant_id=t FOR UPDATE;
      IF b.id IS NULL OR lower(btrim(b.attendee_email)) IS DISTINCT FROM lower(btrim(m.email)) THEN
        RAISE EXCEPTION 'Attendee required' USING ERRCODE='PT409';
      END IF;
      anon:=coalesce((p_submission->>'is_anonymous')::boolean,false);
      IF anon THEN
        IF v.survey_settings->>'anonymous_completion_version' IS DISTINCT FROM '1'
          OR coalesce(v.survey_settings->>'response_identity','') NOT IN ('anonymous','anonymous_dedupe')
          THEN RAISE EXCEPTION 'Native identity mismatch' USING ERRCODE='22023'; END IF;
        result:=public.accept_session_anonymous_survey_completion(p_submission,p_answers,mid,NULL,
          p_scope->>'key_hash',p_booking);
      ELSE
        IF coalesce(v.survey_settings->>'response_identity','identified')<>'identified'
          THEN RAISE EXCEPTION 'Native identity mismatch' USING ERRCODE='22023'; END IF;
        PERFORM public.create_session_survey_submission(p_submission,p_answers,p_booking);
      END IF;
    EXCEPTION
      WHEN unique_violation THEN
        -- A constraint collision alone isn't evidence of a prior response.
        IF (anon AND EXISTS(SELECT 1 FROM public.survey_completion c WHERE c.tenant_id=t
              AND c.form_id=f.id AND c.assignment_id=aid AND c.recipient_email=lower(btrim(m.email))))
          OR (NOT anon AND p_submission->>'survey_respondent_key' IS NOT NULL
            AND EXISTS(SELECT 1 FROM public.form_submission s WHERE s.tenant_id=t
              AND s.form_id=f.id AND s.survey_assignment_id=aid
              AND s.survey_respondent_key=p_submission->>'survey_respondent_key')) THEN
          outcome:='confirmed_duplicate'; reason:='DUPLICATE_SURVEY_RESPONSE';
        ELSE RAISE; END IF;
      WHEN SQLSTATE 'PT409' THEN outcome:='not_accepted'; reason:='SESSION_SURVEY_STATE_CHANGED';
    END;
  END IF;
  INSERT INTO public.native_survey_attempt(key_hash,tenant_id,member_id,assignment_id,snapshot_id,
    snapshot_hash,payload_mac,outcome,code)
    VALUES(p_scope->>'key_hash',t,mid,aid,sid,p_scope->>'snapshot_hash',p_scope->>'payload_mac',outcome,reason);
  RETURN jsonb_build_object('outcome',outcome,'code',reason,'replayed',false,
    'expiresOn',(clock_timestamp() AT TIME ZONE 'UTC')::date+30);
END $$;
CREATE FUNCTION public.native_survey_ready() RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$ SELECT true $$;
REVOKE ALL ON FUNCTION public.native_survey_receipt(jsonb),public.native_survey_attempt(jsonb,jsonb,jsonb,jsonb,uuid,text),
  public.native_survey_ready(),public.native_survey_expire() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.native_survey_receipt(jsonb),public.native_survey_attempt(jsonb,jsonb,jsonb,jsonb,uuid,text),
  public.native_survey_ready(),public.native_survey_expire() TO service_role;
COMMIT;
