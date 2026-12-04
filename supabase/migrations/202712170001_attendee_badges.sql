-- Owner-approved installation is a separate operation. Do not replay historical
-- migrations. Requires badge templates and Print Stations; no data backfill.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
DO $$ BEGIN
  IF to_regclass('public.event_badge_record') IS NOT NULL OR
    NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.print_job'::regclass
      AND conname='print_job_attendee_kind_check'
      AND pg_get_constraintdef(oid) = 'CHECK ((attendee_kind = ANY (ARRAY[''booking''::text, ''complex_event_booking''::text])))') THEN
    RAISE EXCEPTION 'Attendee badge migration already installed or print identity contract changed; inspect before installation';
  END IF;
END $$;

CREATE TABLE public.event_badge_record (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN ('simple','complex')),
  event_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('booking','complex_event_booking','manual_badge')),
  subject_id uuid NOT NULL,
  fields jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(fields) = 'object'),
  revision bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL,
  UNIQUE (tenant_id,kind,subject_id),
  CHECK (kind <> 'manual_badge' OR id = subject_id)
);
CREATE INDEX event_badge_manual_list ON public.event_badge_record
  (tenant_id,event_type,event_id,id DESC) WHERE kind = 'manual_badge';
CREATE TABLE public.event_badge_request (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  fingerprint text NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,request_id)
);
ALTER TABLE public.event_badge_record ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_badge_request ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_badge_record, public.event_badge_request FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.event_badge_record, public.event_badge_request TO service_role;
CREATE TRIGGER event_badge_request_immutable BEFORE UPDATE OR DELETE ON public.event_badge_request
  FOR EACH ROW EXECUTE FUNCTION public.print_append_only_guard();

-- Widen only the identity check; do not change the job/payload immutability
-- trigger or masquerade as a booking/test job.
ALTER TABLE public.print_job DROP CONSTRAINT print_job_attendee_kind_check;
ALTER TABLE public.print_job ADD CONSTRAINT print_job_attendee_kind_check
  CHECK (attendee_kind IN ('booking','complex_event_booking','manual_badge'));
CREATE INDEX event_badge_audit_subject ON public.print_audit_log
  (tenant_id, (details->>'kind'), (details->>'subject_id'),id DESC)
  WHERE action IN ('badge.created','badge.updated');

CREATE FUNCTION public.event_badge_snapshot(p_tenant uuid,p_kind text,p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  b jsonb; m jsonb; r public.event_badge_record; v_count int; v_event_type text;
  v_fields jsonb; v_org text; v_state text; v_basis jsonb;
BEGIN
  PERFORM public.print_require_service();
  SELECT * INTO r FROM public.event_badge_record
    WHERE tenant_id=p_tenant AND kind=p_kind AND subject_id=p_id;
  IF p_kind='manual_badge' THEN
    IF r.id IS NULL THEN RAISE EXCEPTION 'Badge not found' USING ERRCODE='P0002'; END IF;
    RETURN jsonb_build_object('kind',p_kind,'id',p_id,'eventId',r.event_id,'eventType',r.event_type,
      'label','Manual badge','fields',r.fields,'version',r.revision::text,
      'crm',jsonb_build_object('state','none'),'createdAt',r.created_at,'createdBy',r.created_by);
  ELSIF p_kind='booking' THEN
    SELECT to_jsonb(x) INTO b FROM public.booking x WHERE id=p_id AND tenant_id=p_tenant;
    v_event_type:='simple';
  ELSIF p_kind='complex_event_booking' THEN
    SELECT to_jsonb(x) INTO b FROM public.complex_event_booking x WHERE id=p_id AND tenant_id=p_tenant;
    v_event_type:='complex';
  ELSE RAISE EXCEPTION 'Unknown badge identity' USING ERRCODE='22023';
  END IF;
  IF b IS NULL OR b->>'status' IS DISTINCT FROM 'confirmed' THEN
    RAISE EXCEPTION 'Attendee not found' USING ERRCODE='P0002';
  END IF;
  -- Exact literal comparison: ILIKE would treat attendee '%'/'_' as patterns.
  SELECT count(*) INTO v_count FROM public.member
    WHERE tenant_id=p_tenant AND nullif(lower(btrim(email)),'')=nullif(lower(btrim(b->>'attendee_email')),'');
  IF v_count=1 THEN
    SELECT to_jsonb(x) INTO m FROM public.member x WHERE tenant_id=p_tenant
      AND lower(btrim(email))=lower(btrim(b->>'attendee_email'));
  END IF;
  v_state:=CASE WHEN v_count=1 THEN 'linked' WHEN v_count>1 THEN 'ambiguous' ELSE 'guest' END;
  v_org:=coalesce(nullif(btrim(CASE WHEN p_kind='booking' THEN b->>'guest_organisation_name'
    ELSE b->>'attendee_organization' END),''),'');
  IF v_org='' THEN
    SELECT name INTO v_org FROM public.organization WHERE tenant_id=p_tenant
      AND id=coalesce(nullif(b->>'organization_id',''),nullif(m->>'organization_id',''))::uuid;
  END IF;
  v_fields:=jsonb_build_object(
    'first_name',coalesce(b->>'attendee_first_name',''),
    'last_name',coalesce(b->>'attendee_last_name',''),
    'job_title',coalesce(nullif(b->>'attendee_job_title',''),m->>'job_title',''),
    'organisation',coalesce(v_org,''));
  -- Presence (not truthiness) preserves deliberate clears.
  IF r.fields ? 'organisation' THEN v_fields:=jsonb_set(v_fields,'{organisation}',r.fields->'organisation'); END IF;
  IF r.fields ? 'job_title' THEN v_fields:=jsonb_set(v_fields,'{job_title}',r.fields->'job_title'); END IF;
  v_basis:=jsonb_build_object('fields',v_fields,'email',b->'attendee_email',
    'member',CASE WHEN m IS NOT NULL THEN jsonb_build_object('id',m->'id','first_name',m->'first_name',
      'last_name',m->'last_name','job_title',m->'job_title') END,
    'crmState',v_state,'revision',coalesce(r.revision,0));
  RETURN jsonb_build_object('kind',p_kind,'id',p_id,'eventId',b->'event_id','eventType',v_event_type,
    'label','Registered attendee','fields',v_fields,'version',md5(v_basis::text),
    'badgeAllowed',coalesce((b->>'badge')::boolean,true),
    'crm',jsonb_build_object('state',v_state,'memberId',m->'id'));
END $$;

CREATE FUNCTION public.event_badge_save(
  p_tenant uuid,p_event_type text,p_event uuid,p_kind text,p_id uuid,
  p_version text,p_fields jsonb,p_request uuid,p_fingerprint text,p_actor text,p_can_crm boolean,p_create boolean DEFAULT false
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  v_before jsonb; v_after jsonb; v_fields jsonb; v_result jsonb; v_request public.event_badge_request;
  v_id uuid:=p_id; v_crm uuid; v_key text; v_value jsonb; v_revision bigint;
BEGIN
  PERFORM public.print_require_service();
  IF p_request IS NULL OR p_actor IS NULL OR p_fingerprint IS NULL THEN
    RAISE EXCEPTION 'Request identity required' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_tenant::text||p_request::text,0));
  SELECT * INTO v_request FROM public.event_badge_request WHERE tenant_id=p_tenant AND request_id=p_request;
  IF FOUND THEN
    IF v_request.fingerprint<>p_fingerprint THEN
      RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE='PT409';
    END IF;
    RETURN v_request.result;
  END IF;
  IF NOT public.print_event_exists(p_tenant,p_event_type,p_event) THEN
    RAISE EXCEPTION 'Event not found' USING ERRCODE='P0002';
  END IF;
  IF p_fields IS NULL OR jsonb_typeof(p_fields)<>'object' THEN
    RAISE EXCEPTION 'Fields must be an object' USING ERRCODE='22023';
  END IF;
  FOR v_key,v_value IN SELECT * FROM jsonb_each(p_fields) LOOP
    IF v_key NOT IN ('first_name','last_name','job_title','organisation')
      AND NOT (p_kind='manual_badge' AND v_key='registration.designation') THEN
      RAISE EXCEPTION 'Unsupported badge field' USING ERRCODE='22023';
    END IF;
    IF jsonb_typeof(v_value)<>'string' OR length(v_value#>>'{}')>200 THEN
      RAISE EXCEPTION 'Badge fields must be text of up to 200 characters' USING ERRCODE='22023';
    END IF;
  END LOOP;
  IF p_create THEN
    IF p_kind<>'manual_badge' THEN RAISE EXCEPTION 'Only manual badges can be created' USING ERRCODE='22023'; END IF;
    v_id:=gen_random_uuid();
    v_fields:=jsonb_build_object('first_name','','last_name','','job_title','','organisation','')||p_fields;
  ELSE
    -- A common record lock serializes competing saves even before an override exists.
    IF p_kind='booking' AND p_event_type='simple' THEN
      PERFORM 1 FROM public.booking WHERE tenant_id=p_tenant AND id=p_id AND event_id=p_event FOR UPDATE;
    ELSIF p_kind='complex_event_booking' AND p_event_type='complex' THEN
      PERFORM 1 FROM public.complex_event_booking WHERE tenant_id=p_tenant AND id=p_id AND event_id=p_event FOR UPDATE;
    ELSIF p_kind='manual_badge' THEN
      PERFORM 1 FROM public.event_badge_record WHERE tenant_id=p_tenant AND kind=p_kind AND subject_id=p_id
        AND event_type=p_event_type AND event_id=p_event FOR UPDATE;
    ELSE RAISE EXCEPTION 'Badge not found' USING ERRCODE='P0002';
    END IF;
    IF NOT FOUND THEN RAISE EXCEPTION 'Badge not found' USING ERRCODE='P0002'; END IF;
    v_before:=public.event_badge_snapshot(p_tenant,p_kind,p_id);
    v_crm:=nullif(v_before#>>'{crm,memberId}','')::uuid;
    IF v_crm IS NOT NULL THEN
      PERFORM 1 FROM public.member WHERE tenant_id=p_tenant AND id=v_crm FOR UPDATE;
      v_before:=public.event_badge_snapshot(p_tenant,p_kind,p_id);
    END IF;
    IF v_before->>'version' IS DISTINCT FROM p_version THEN
      RAISE EXCEPTION 'BADGE_VERSION_CONFLICT' USING ERRCODE='PT409';
    END IF;
    IF p_kind<>'manual_badge' AND (p_fields ?| ARRAY['first_name','last_name','job_title']) THEN
      IF v_before#>>'{crm,state}'='ambiguous' THEN
        RAISE EXCEPTION 'Attendee CRM identity is ambiguous' USING ERRCODE='42501';
      END IF;
      IF v_before#>>'{crm,state}'='linked' AND NOT coalesce(p_can_crm,false) THEN
        RAISE EXCEPTION 'CRM member edit permission required' USING ERRCODE='42501';
      END IF;
    END IF;
    v_fields:=(v_before->'fields')||p_fields;
  END IF;
  IF btrim(coalesce(v_fields->>'first_name','')||coalesce(v_fields->>'last_name',''))='' THEN
    RAISE EXCEPTION 'Enter at least one name' USING ERRCODE='22023';
  END IF;
  IF NOT p_create AND p_kind<>'manual_badge' THEN
    IF p_kind='booking' THEN
      UPDATE public.booking SET
        attendee_first_name=CASE WHEN p_fields ? 'first_name' THEN p_fields->>'first_name' ELSE attendee_first_name END,
        attendee_last_name=CASE WHEN p_fields ? 'last_name' THEN p_fields->>'last_name' ELSE attendee_last_name END,
        attendee_job_title=CASE WHEN p_fields ? 'job_title' THEN p_fields->>'job_title' ELSE attendee_job_title END
      WHERE tenant_id=p_tenant AND id=p_id;
    ELSE
      UPDATE public.complex_event_booking SET
        attendee_first_name=CASE WHEN p_fields ? 'first_name' THEN p_fields->>'first_name' ELSE attendee_first_name END,
        attendee_last_name=CASE WHEN p_fields ? 'last_name' THEN p_fields->>'last_name' ELSE attendee_last_name END,
        attendee_job_title=CASE WHEN p_fields ? 'job_title' THEN p_fields->>'job_title' ELSE attendee_job_title END
      WHERE tenant_id=p_tenant AND id=p_id;
    END IF;
    IF v_before#>>'{crm,state}'='linked' AND (p_fields ?| ARRAY['first_name','last_name','job_title']) THEN
      UPDATE public.member SET
        first_name=CASE WHEN p_fields ? 'first_name' THEN p_fields->>'first_name' ELSE first_name END,
        last_name=CASE WHEN p_fields ? 'last_name' THEN p_fields->>'last_name' ELSE last_name END,
        job_title=CASE WHEN p_fields ? 'job_title' THEN p_fields->>'job_title' ELSE job_title END
      WHERE tenant_id=p_tenant AND id=v_crm;
    END IF;
  END IF;
  INSERT INTO public.event_badge_record(id,tenant_id,event_type,event_id,kind,subject_id,fields,created_by,updated_by)
  VALUES(CASE WHEN p_kind='manual_badge' THEN v_id ELSE gen_random_uuid() END,
    p_tenant,p_event_type,p_event,p_kind,v_id,
    CASE WHEN p_kind='manual_badge' THEN v_fields ELSE p_fields-'first_name'-'last_name' END,p_actor,p_actor)
  ON CONFLICT(tenant_id,kind,subject_id) DO UPDATE
    SET fields=event_badge_record.fields||EXCLUDED.fields,revision=event_badge_record.revision+1,updated_at=now(),updated_by=p_actor;
  v_after:=public.event_badge_snapshot(p_tenant,p_kind,v_id);
  PERFORM public.print_audit(p_tenant,CASE WHEN p_create THEN 'badge.created' ELSE 'badge.updated' END,
    p_actor,NULL,NULL,NULL,p_event_type,p_event,jsonb_build_object('kind',p_kind,'subject_id',v_id,
      'request_id',p_request,'before',v_before->'fields','after',v_after->'fields','crm_member_id',v_crm));
  v_result:=jsonb_build_object('badge',v_after,'requestId',p_request);
  INSERT INTO public.event_badge_request(tenant_id,request_id,fingerprint,result)
    VALUES(p_tenant,p_request,p_fingerprint,v_result);
  RETURN v_result;
END $$;

-- Queue the approved snapshot and journal the outcome in the same transaction.
-- Repeated/uncertain requests return the retained job, even after data changes.
CREATE FUNCTION public.event_badge_enqueue(
  p_tenant uuid,p_kind text,p_id uuid,p_version text,p_request uuid,p_fingerprint text,
  p_station uuid,p_payload jsonb,p_template uuid,p_template_version integer,p_name text,p_actor text,p_original uuid,p_mode text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  v_req public.event_badge_request; v_snap jsonb; v_job public.print_job; s public.print_station;
  v_result jsonb; v_created boolean; v_copies integer; v_enabled boolean; v_key text;
BEGIN
  PERFORM public.print_require_service();
  PERFORM pg_advisory_xact_lock(hashtextextended(p_tenant::text||p_request::text,0));
  SELECT * INTO v_req FROM public.event_badge_request WHERE tenant_id=p_tenant AND request_id=p_request;
  IF FOUND THEN
    IF v_req.fingerprint<>p_fingerprint THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE='PT409'; END IF;
    RETURN v_req.result;
  END IF;
  -- Also serialize the first badge and explicit reprints of one subject.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_tenant::text||p_kind||p_id::text,1));
  IF p_kind='booking' THEN
    PERFORM 1 FROM public.booking WHERE tenant_id=p_tenant AND id=p_id FOR UPDATE;
  ELSIF p_kind='complex_event_booking' THEN
    PERFORM 1 FROM public.complex_event_booking WHERE tenant_id=p_tenant AND id=p_id FOR UPDATE;
  ELSIF p_kind='manual_badge' THEN
    PERFORM 1 FROM public.event_badge_record WHERE tenant_id=p_tenant AND kind=p_kind AND subject_id=p_id FOR UPDATE;
  END IF;
  v_snap:=public.event_badge_snapshot(p_tenant,p_kind,p_id);
  IF v_snap#>>'{crm,memberId}' IS NOT NULL THEN
    PERFORM 1 FROM public.member WHERE tenant_id=p_tenant AND id=(v_snap#>>'{crm,memberId}')::uuid FOR UPDATE;
    v_snap:=public.event_badge_snapshot(p_tenant,p_kind,p_id);
  END IF;
  IF v_snap->>'version' IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'BADGE_PREVIEW_STALE' USING ERRCODE='PT409'; END IF;
  IF v_snap->>'badgeAllowed'='false' THEN RAISE EXCEPTION 'This attendee does not need a badge' USING ERRCODE='PT409'; END IF;
  SELECT * INTO s FROM public.print_station WHERE tenant_id=p_tenant AND id=p_station FOR SHARE;
  IF s.id IS NULL OR s.event_type<>v_snap->>'eventType' OR s.event_id<>(v_snap->>'eventId')::uuid THEN
    RAISE EXCEPTION 'Print Station not found for this event' USING ERRCODE='P0002';
  END IF;
  SELECT enabled,default_copies INTO v_enabled,v_copies FROM public.event_badge_print_settings
    WHERE tenant_id=p_tenant AND event_type=s.event_type AND event_id=s.event_id;
  IF NOT coalesce(v_enabled,false) THEN RAISE EXCEPTION 'Badge printing is disabled' USING ERRCODE='PT409'; END IF;
  IF EXISTS(SELECT 1 FROM public.print_job WHERE tenant_id=p_tenant AND attendee_kind=p_kind AND attendee_id=p_id
    AND status NOT IN ('PRINTED','FAILED','CANCELLED')) THEN
    RAISE EXCEPTION 'This badge is still being printed' USING ERRCODE='PT409';
  END IF;
  v_key:=CASE WHEN p_original IS NULL THEN 'badge:'||p_tenant||':'||p_kind||':'||p_id ELSE 'badge-print:'||p_tenant||':'||p_request END;
  IF p_original IS NOT NULL THEN
    SELECT * INTO v_job FROM public.print_job WHERE tenant_id=p_tenant AND id=p_original;
    IF v_job.attendee_kind IS DISTINCT FROM p_kind OR v_job.attendee_id IS DISTINCT FROM p_id THEN
      RAISE EXCEPTION 'Print job not found' USING ERRCODE='P0002';
    END IF;
  END IF;
  SELECT job,created INTO v_result,v_created FROM public.print_job_create(
    p_tenant,p_station,p_kind,p_id,p_name,'badge',v_copies,p_payload,(p_payload->>'render_version')::int,
    p_template,p_template_version,v_key,p_actor,p_original,p_mode,'Attendee badge workflow');
  IF NOT v_created AND EXISTS(SELECT 1 FROM public.print_job WHERE id=(v_result->>'id')::uuid
    AND (render_payload IS DISTINCT FROM p_payload OR copies IS DISTINCT FROM v_copies)) THEN
    RAISE EXCEPTION 'BADGE_PREVIEW_STALE' USING ERRCODE='PT409';
  END IF;
  v_result:=jsonb_build_object('job',v_result,'created',v_created);
  INSERT INTO public.event_badge_request VALUES(p_tenant,p_request,p_fingerprint,v_result,now());
  RETURN v_result;
END $$;

CREATE FUNCTION public.event_badge_ready() RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN PERFORM public.print_require_service(); RETURN true; END $$;

DO $$ DECLARE f record; BEGIN
  FOR f IN SELECT p.oid::regprocedure sig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname IN ('event_badge_snapshot','event_badge_save','event_badge_enqueue','event_badge_ready')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f.sig);
  END LOOP;
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;
