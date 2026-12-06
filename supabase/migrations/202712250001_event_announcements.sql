-- Manual, parent-event announcements. Install only with explicit owner approval.
-- No sends, credential configuration or push enablement occur in this migration.
BEGIN;
CREATE TABLE public.event_announcement (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK(event_type IN ('simple','complex')),
  event_id uuid NOT NULL,
  event_title text NOT NULL,
  title text NOT NULL CHECK(char_length(title) BETWEEN 1 AND 160),
  body text NOT NULL CHECK(char_length(body) BETWEEN 1 AND 4000),
  publisher text NOT NULL,
  publication_id uuid NOT NULL,
  published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  eligible_delegates integer NOT NULL,
  opted_in_devices integer NOT NULL,
  UNIQUE(tenant_id,publisher,publication_id)
);
CREATE INDEX event_announcement_feed ON public.event_announcement(tenant_id,published_at DESC,id DESC);
CREATE TABLE public.event_announcement_read (
  announcement_id uuid NOT NULL REFERENCES public.event_announcement(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  read_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(announcement_id,user_id)
);
CREATE TABLE public.event_announcement_device (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id text NOT NULL,
  app_environment text NOT NULL CHECK(app_environment IN ('development','production')),
  installation_id uuid NOT NULL,
  revision bigint NOT NULL CHECK(revision >= 1),
  tenant_id uuid REFERENCES public.tenant(id) ON DELETE SET NULL,
  user_id text NOT NULL,
  member_id uuid REFERENCES public.member(id) ON DELETE SET NULL,
  session_hash text NOT NULL,
  attendee_email text NOT NULL,
  token text,
  platform text CHECK(platform IN ('ios','android')),
  active boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(application_id,app_environment,installation_id)
);
CREATE UNIQUE INDEX event_announcement_device_token ON public.event_announcement_device(application_id,app_environment,token)
  WHERE active;
CREATE INDEX event_announcement_device_session ON public.event_announcement_device(session_hash);
CREATE TABLE public.event_announcement_delivery (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  announcement_id uuid NOT NULL REFERENCES public.event_announcement(id) ON DELETE CASCADE,
  device_id uuid NOT NULL REFERENCES public.event_announcement_device(id) ON DELETE CASCADE,
  device_revision bigint NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','claimed','accepted','failed','unknown','cancelled')),
  submission_status text CHECK(submission_status IN ('accepted','failed','unknown')),
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  claim_id uuid,
  claimed_at timestamptz,
  ticket_id text,
  receipt_status text CHECK(receipt_status IN ('ok','error')),
  receipt_checked_at timestamptz,
  error_code text,
  UNIQUE(announcement_id,device_id)
);
CREATE INDEX event_announcement_delivery_work ON public.event_announcement_delivery(status,available_at,id);
CREATE TABLE public.event_announcement_worker (
  app_environment text PRIMARY KEY CHECK(app_environment IN ('development','production')),
  application_id text NOT NULL,
  version integer NOT NULL,
  heartbeat_at timestamptz NOT NULL
);
ALTER TABLE public.event_announcement ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_announcement_read ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_announcement_device ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_announcement_delivery ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_announcement_worker ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_announcement, public.event_announcement_read, public.event_announcement_device,
  public.event_announcement_delivery, public.event_announcement_worker FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.event_announcement_require_service() RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF coalesce(auth.role(),'') <> 'service_role' THEN
    RAISE EXCEPTION 'Service access required' USING ERRCODE='42501';
  END IF;
END $$;
CREATE FUNCTION public.event_announcement_emails(p_tenant uuid,p_type text,p_event uuid) RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT DISTINCT lower(btrim(b.attendee_email)) FROM public.booking b
  JOIN public.event e ON e.id=b.event_id AND e.tenant_id=b.tenant_id
  WHERE p_type='simple' AND e.tenant_id=p_tenant AND e.id=p_event AND NOT coalesce(e.is_complex,false)
    AND b.status='confirmed' AND nullif(btrim(b.attendee_email),'') IS NOT NULL
  UNION
  SELECT DISTINCT lower(btrim(b.attendee_email)) FROM public.complex_event_booking b
  JOIN public.complex_event e ON e.id=b.event_id AND e.tenant_id=b.tenant_id
  WHERE p_type='complex' AND e.tenant_id=p_tenant AND e.id=p_event
    AND b.status='confirmed' AND nullif(btrim(b.attendee_email),'') IS NOT NULL;
$$;
CREATE FUNCTION public.event_announcement_session_valid(d public.event_announcement_device) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT EXISTS(SELECT 1 FROM public.session s
    WHERE encode(sha256(convert_to(s.sid,'UTF8')),'hex')=d.session_hash AND s.expire>clock_timestamp()
      AND s.sess::jsonb->>'authMethod'='bearer'
      AND s.sess::jsonb->>'tenantId'=d.tenant_id::text
      AND coalesce(s.sess::jsonb->>'tenantUserId',s.sess::jsonb->>'memberId')=d.user_id);
$$;
CREATE FUNCTION public.event_announcement_audience(p_tenant uuid,p_type text,p_event uuid,p_environment text,p_application text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  WITH emails AS MATERIALIZED(SELECT public.event_announcement_emails(p_tenant,p_type,p_event) email),
  devices AS MATERIALIZED(SELECT d.id,d.revision FROM public.event_announcement_device d
    JOIN emails e ON e.email=d.attendee_email WHERE d.tenant_id=p_tenant AND d.active
      AND d.application_id=p_application AND d.app_environment=p_environment AND public.event_announcement_session_valid(d))
  SELECT jsonb_build_object('eligibleDelegates',(SELECT count(*) FROM emails),
    'optedInDevices',(SELECT count(*) FROM devices),
    'fingerprint',md5(coalesce((SELECT jsonb_agg(email ORDER BY email)::text FROM emails),'[]') ||
      coalesce((SELECT jsonb_agg(jsonb_build_array(id,revision) ORDER BY id)::text FROM devices),'[]')));
$$;
CREATE FUNCTION public.event_announcement_counts(a public.event_announcement) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT jsonb_build_object('eligibleDelegates',a.eligible_delegates,'optedInDevices',a.opted_in_devices,
    'queued',count(*) FILTER(WHERE d.status IN ('queued','claimed')),
    'accepted',count(*) FILTER(WHERE d.submission_status='accepted'),
    'failed',count(*) FILTER(WHERE d.submission_status='failed' OR (d.receipt_status='error' AND d.error_code<>'RECEIPT_EXPIRED')),
    'unknown',count(*) FILTER(WHERE d.status='unknown' OR d.submission_status='unknown' OR d.error_code='RECEIPT_EXPIRED'),
    'cancelled',count(*) FILTER(WHERE d.status='cancelled'),
    'read',(SELECT count(*) FROM public.event_announcement_read r WHERE r.announcement_id=a.id))
  FROM public.event_announcement_delivery d WHERE d.announcement_id=a.id;
$$;

CREATE FUNCTION public.event_announcement_store(p_action text,p_tenant uuid,p_user text,p_member uuid,
 p_email text,p_session_hash text,p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE a public.event_announcement; d public.event_announcement_device; audience jsonb; v_id uuid;
  v_environment text:=p_data->>'appEnvironment'; v_type text:=p_data->>'eventType'; v_event uuid:=(p_data->>'eventId')::uuid;
  v_email text:=lower(btrim(p_email)); v_title text; v_revision bigint; v_installation uuid; v_conflict public.event_announcement_device;
BEGIN
  PERFORM public.event_announcement_require_service();
  IF p_action='ready' THEN
    RETURN jsonb_build_object('ready',true,'pushWorkerReady',EXISTS(SELECT 1 FROM public.event_announcement_worker
      WHERE app_environment=v_environment AND application_id=p_data->>'applicationId'
      AND version=1 AND heartbeat_at>clock_timestamp()-interval '5 minutes'));
  END IF;
  IF p_action IN ('preview','publish','history') THEN
    IF v_type='simple' THEN SELECT e.title INTO v_title FROM public.event e
      WHERE e.id=v_event AND e.tenant_id=p_tenant AND NOT coalesce(e.is_complex,false);
    ELSIF v_type='complex' THEN SELECT e.title INTO v_title FROM public.complex_event e WHERE e.id=v_event AND e.tenant_id=p_tenant;
    END IF;
    IF v_title IS NULL THEN RAISE EXCEPTION 'Event not found' USING ERRCODE='P0002'; END IF;
    IF p_action='history' THEN
      RETURN jsonb_build_object('items',coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id',x.id,'title',x.title,'body',x.body,'publishedAt',x.published_at,
        'counts',public.event_announcement_counts(x)) ORDER BY x.published_at DESC,x.id DESC)
        FROM (SELECT * FROM public.event_announcement WHERE tenant_id=p_tenant AND event_type=v_type
          AND event_id=v_event ORDER BY published_at DESC,id DESC LIMIT 100) x),'[]'::jsonb));
    END IF;
    -- Device mutations use the same lock; publication audience and queue are one snapshot.
    PERFORM pg_advisory_xact_lock(hashtextextended('event-announcement-devices',0));
    IF p_action='publish' THEN
      SELECT * INTO a FROM public.event_announcement
        WHERE tenant_id=p_tenant AND publisher=p_user AND publication_id=(p_data->>'publicationId')::uuid;
      IF FOUND THEN
        IF ROW(a.title,a.body,a.event_type,a.event_id) IS DISTINCT FROM
          ROW(p_data->>'title',p_data->>'body',v_type,v_event) THEN
          RAISE EXCEPTION 'Publication ID was used with different content' USING ERRCODE='PT409';
        END IF;
        RETURN jsonb_build_object('announcementId',a.id,'counts',public.event_announcement_counts(a),'replayed',true);
      END IF;
    END IF;
    audience:=public.event_announcement_audience(p_tenant,v_type,v_event,v_environment,p_data->>'applicationId');
    IF p_action='preview' THEN RETURN audience; END IF;
    IF audience->>'fingerprint' IS DISTINCT FROM p_data->>'audienceFingerprint' THEN
      RAISE EXCEPTION 'Audience changed; preview again' USING ERRCODE='PT409';
    END IF;
    INSERT INTO public.event_announcement(tenant_id,event_type,event_id,event_title,title,body,publisher,publication_id,
      eligible_delegates,opted_in_devices)
    VALUES(p_tenant,v_type,v_event,v_title,p_data->>'title',p_data->>'body',p_user,(p_data->>'publicationId')::uuid,
      (audience->>'eligibleDelegates')::integer,(audience->>'optedInDevices')::integer) RETURNING * INTO a;
    INSERT INTO public.event_announcement_delivery(announcement_id,device_id,device_revision)
    SELECT a.id,x.id,x.revision FROM public.event_announcement_device x
      WHERE x.tenant_id=p_tenant AND x.active AND x.application_id=p_data->>'applicationId' AND x.app_environment=v_environment
        AND public.event_announcement_session_valid(x)
        AND x.attendee_email IN(SELECT public.event_announcement_emails(p_tenant,v_type,v_event));
    RETURN jsonb_build_object('announcementId',a.id,'counts',public.event_announcement_counts(a),'replayed',false);
  END IF;
  IF p_action='replay' THEN
    SELECT * INTO a FROM public.event_announcement WHERE tenant_id=p_tenant AND publisher=p_user
      AND publication_id=(p_data->>'publicationId')::uuid;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF ROW(a.title,a.body,a.event_type,a.event_id) IS DISTINCT FROM ROW(p_data->>'title',p_data->>'body',v_type,v_event) THEN
      RAISE EXCEPTION 'Publication ID was used with different content' USING ERRCODE='PT409'; END IF;
    RETURN jsonb_build_object('announcementId',a.id,'counts',public.event_announcement_counts(a),'replayed',true);
  END IF;
  IF p_action IN ('list','detail','read') THEN
    IF p_action IN ('detail','read') THEN
      SELECT * INTO a FROM public.event_announcement x WHERE x.id=(p_data->>'announcementId')::uuid
        AND x.tenant_id=p_tenant AND v_email IN(SELECT public.event_announcement_emails(p_tenant,x.event_type,x.event_id));
      IF NOT FOUND THEN RAISE EXCEPTION 'Announcement not found' USING ERRCODE='P0002'; END IF;
      IF p_action='read' THEN
        INSERT INTO public.event_announcement_read(announcement_id,user_id) VALUES(a.id,p_user) ON CONFLICT DO NOTHING;
        RETURN jsonb_build_object('announcementId',a.id,'isRead',true);
      END IF;
      RETURN jsonb_build_object('announcement',jsonb_build_object('id',a.id,'eventId',a.event_id,'eventType',a.event_type,
        'eventTitle',a.event_title,'title',a.title,'body',a.body,'publishedAt',a.published_at,'isRead',
        EXISTS(SELECT 1 FROM public.event_announcement_read WHERE announcement_id=a.id AND user_id=p_user)));
    END IF;
    RETURN jsonb_build_object('items',coalesce((SELECT jsonb_agg(jsonb_build_object('id',x.id,'eventId',x.event_id,
      'eventType',x.event_type,'eventTitle',x.event_title,'title',x.title,'body',x.body,'publishedAt',x.published_at,
      'isRead',EXISTS(SELECT 1 FROM public.event_announcement_read WHERE announcement_id=x.id AND user_id=p_user))
      ORDER BY x.published_at DESC,x.id DESC) FROM (
        SELECT n.* FROM public.event_announcement n WHERE n.tenant_id=p_tenant
        AND v_email IN(SELECT public.event_announcement_emails(p_tenant,n.event_type,n.event_id))
        AND ((p_data->>'beforeAt') IS NULL OR (n.published_at,n.id)<((p_data->>'beforeAt')::timestamptz,(p_data->>'beforeId')::uuid))
        ORDER BY n.published_at DESC,n.id DESC LIMIT 21) x),'[]'::jsonb),
      'unreadCount',(SELECT count(*) FROM public.event_announcement n WHERE n.tenant_id=p_tenant
        AND v_email IN(SELECT public.event_announcement_emails(p_tenant,n.event_type,n.event_id))
        AND NOT EXISTS(SELECT 1 FROM public.event_announcement_read r WHERE r.announcement_id=n.id AND r.user_id=p_user)));
  END IF;
  IF p_action IN ('device','register-device','unregister-device') THEN
    v_installation:=(p_data->>'installationId')::uuid;
    IF p_action='device' THEN
      RETURN jsonb_build_object('pushEnabled',EXISTS(SELECT 1 FROM public.event_announcement_device x
        WHERE x.application_id=p_data->>'applicationId' AND x.app_environment=v_environment AND x.installation_id=v_installation AND x.active
          AND x.tenant_id=p_tenant AND x.user_id=p_user AND x.session_hash=p_session_hash
          AND public.event_announcement_session_valid(x)));
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('event-announcement-devices',0));
    v_revision:=(p_data->>'deviceRevision')::bigint;
    SELECT * INTO d FROM public.event_announcement_device WHERE application_id=p_data->>'applicationId'
      AND app_environment=v_environment AND installation_id=v_installation FOR NO KEY UPDATE;
    IF d.id IS NOT NULL AND (v_revision<d.revision OR (v_revision=d.revision AND (
        d.tenant_id IS DISTINCT FROM p_tenant OR d.user_id IS DISTINCT FROM p_user OR d.session_hash IS DISTINCT FROM p_session_hash
        OR d.active IS DISTINCT FROM (p_action='register-device')
        OR (p_action='register-device' AND ROW(d.token,d.platform) IS DISTINCT FROM ROW(p_data->>'expoPushToken',p_data->>'platform'))))) THEN
      RAISE EXCEPTION 'Stale or conflicting device revision' USING ERRCODE='PT409';
    END IF;
    IF d.id IS NOT NULL AND p_action='unregister-device' AND
      ROW(d.tenant_id,d.user_id,d.session_hash) IS DISTINCT FROM ROW(p_tenant,p_user,p_session_hash) THEN
      RAISE EXCEPTION 'This installation has a newer owner' USING ERRCODE='PT409';
    END IF;
    IF d.id IS NOT NULL AND v_revision=d.revision THEN RETURN jsonb_build_object('pushEnabled',d.active); END IF;
    IF p_action='register-device' THEN
      -- Do not silently steal a token from another installation's newer revision stream.
      SELECT * INTO v_conflict FROM public.event_announcement_device WHERE application_id=p_data->>'applicationId' AND app_environment=v_environment
        AND token=p_data->>'expoPushToken' AND active AND installation_id<>v_installation;
      IF FOUND THEN RAISE EXCEPTION 'Push token belongs to another active installation; disable it first' USING ERRCODE='PT409'; END IF;
    END IF;
    INSERT INTO public.event_announcement_device(application_id,app_environment,installation_id,revision,tenant_id,user_id,member_id,
      session_hash,attendee_email,token,platform,active)
    VALUES(p_data->>'applicationId',v_environment,v_installation,v_revision,p_tenant,p_user,p_member,p_session_hash,v_email,
      CASE WHEN p_action='register-device' THEN p_data->>'expoPushToken' END,p_data->>'platform',p_action='register-device')
    ON CONFLICT(application_id,app_environment,installation_id) DO UPDATE SET revision=EXCLUDED.revision,tenant_id=EXCLUDED.tenant_id,
      user_id=EXCLUDED.user_id,member_id=EXCLUDED.member_id,session_hash=EXCLUDED.session_hash,
      attendee_email=EXCLUDED.attendee_email,token=EXCLUDED.token,platform=EXCLUDED.platform,active=EXCLUDED.active,updated_at=clock_timestamp()
    RETURNING * INTO d;
    IF d.active AND NOT public.event_announcement_session_valid(d) THEN
      RAISE EXCEPTION 'Session was revoked' USING ERRCODE='42501'; END IF;
    UPDATE public.event_announcement_delivery SET status='cancelled',error_code='BINDING_CHANGED'
      WHERE device_id=d.id AND status IN ('queued','claimed');
    RETURN jsonb_build_object('pushEnabled',d.active);
  END IF;
  RAISE EXCEPTION 'Unknown announcement action' USING ERRCODE='22023';
END $$;

CREATE FUNCTION public.event_announcement_device_orphaned() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF NEW.tenant_id IS NULL OR (OLD.member_id IS NOT NULL AND NEW.member_id IS NULL
    AND NEW.user_id=OLD.user_id AND NEW.session_hash=OLD.session_hash) THEN
    NEW.active:=false; NEW.token:=NULL; NEW.updated_at:=clock_timestamp();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER event_announcement_device_orphaned BEFORE UPDATE OF tenant_id,member_id
ON public.event_announcement_device FOR EACH ROW EXECUTE FUNCTION public.event_announcement_device_orphaned();

-- Server-only outbox transport. Never forward its result to a browser/mobile client.
CREATE FUNCTION public.event_announcement_worker_store(p_action text,p_environment text,p_application text,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE j public.event_announcement_delivery; d public.event_announcement_device; a public.event_announcement;
  v_session text; v_status text; v_result jsonb; v_receipt jsonb; v_error text:=left(p_data->>'errorCode',80);
BEGIN
  PERFORM public.event_announcement_require_service();
  IF p_action='heartbeat' THEN
    INSERT INTO public.event_announcement_worker VALUES(p_environment,p_application,1,clock_timestamp())
    ON CONFLICT(app_environment) DO UPDATE SET application_id=p_application,version=1,heartbeat_at=clock_timestamp();
    RETURN jsonb_build_object('ready',true);
  END IF;
  IF p_action='receipt-batch' THEN
    IF jsonb_typeof(p_data->'receipts')<>'array' OR jsonb_array_length(p_data->'receipts')>100 THEN
      RAISE EXCEPTION 'Invalid receipt batch' USING ERRCODE='22023'; END IF;
    -- All multi-device writers take device locks in UUID order, before job locks.
    PERFORM y.id FROM public.event_announcement_device y WHERE y.app_environment=p_environment
      AND y.application_id=p_application AND y.id IN(SELECT x.device_id FROM public.event_announcement_delivery x
        WHERE x.id IN(SELECT (value->>'id')::uuid FROM jsonb_array_elements(p_data->'receipts')))
      ORDER BY y.id FOR NO KEY UPDATE;
    FOR v_receipt IN SELECT value FROM jsonb_array_elements(p_data->'receipts')
    LOOP PERFORM public.event_announcement_worker_store('receipt',p_environment,p_application,v_receipt); END LOOP;
    RETURN jsonb_build_object('recorded',true);
  END IF;
  IF p_action='claim' THEN
    -- An expired in-flight claim is uncertain, never an instruction to resend.
    UPDATE public.event_announcement_delivery x SET status='unknown',submission_status='unknown',error_code='CLAIM_EXPIRED'
      FROM public.event_announcement_device y WHERE x.device_id=y.id AND y.app_environment=p_environment
      AND y.application_id=p_application AND x.status='claimed' AND x.claimed_at<clock_timestamp()-interval '5 minutes';
    UPDATE public.event_announcement_delivery x SET status='cancelled',error_code='NO_LONGER_ELIGIBLE'
      FROM public.event_announcement_device y,public.event_announcement n WHERE x.device_id=y.id AND x.announcement_id=n.id
      AND y.app_environment=p_environment AND y.application_id=p_application AND x.status='queued'
      AND (NOT y.active OR y.revision<>x.device_revision OR NOT public.event_announcement_session_valid(y)
        OR y.attendee_email NOT IN(SELECT public.event_announcement_emails(n.tenant_id,n.event_type,n.event_id)));
    WITH picked AS(SELECT x.id FROM public.event_announcement_delivery x
      JOIN public.event_announcement_device y ON y.id=x.device_id
      WHERE y.app_environment=p_environment AND y.application_id=p_application AND x.status='queued'
      AND x.available_at<=clock_timestamp() ORDER BY x.available_at,x.id FOR UPDATE OF x SKIP LOCKED LIMIT 10),
      claimed AS(UPDATE public.event_announcement_delivery x SET status='claimed',claim_id=gen_random_uuid(),
        claimed_at=clock_timestamp(),attempts=attempts+1 FROM picked WHERE x.id=picked.id RETURNING x.id,x.claim_id)
      SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'claimId',claim_id)),'[]'::jsonb) INTO v_result FROM claimed;
    RETURN v_result;
  END IF;
  IF p_action IN ('context','complete') THEN
    IF p_action='complete' THEN
      PERFORM y.id FROM public.event_announcement_device y JOIN public.event_announcement_delivery x ON x.device_id=y.id
        WHERE x.id=(p_data->>'id')::uuid AND y.app_environment=p_environment AND y.application_id=p_application FOR NO KEY UPDATE OF y;
    END IF;
    SELECT x.* INTO j FROM public.event_announcement_delivery x JOIN public.event_announcement_device y ON y.id=x.device_id
      WHERE x.id=(p_data->>'id')::uuid AND x.claim_id=(p_data->>'claimId')::uuid AND x.status IN ('claimed','cancelled')
        AND y.app_environment=p_environment AND y.application_id=p_application FOR UPDATE OF x;
    IF NOT FOUND THEN RETURN NULL; END IF;
    SELECT * INTO d FROM public.event_announcement_device WHERE id=j.device_id;
    SELECT * INTO a FROM public.event_announcement WHERE id=j.announcement_id;
    IF p_action='context' THEN
      IF j.status<>'claimed' THEN RETURN NULL; END IF;
      IF NOT d.active OR d.revision<>j.device_revision OR NOT public.event_announcement_session_valid(d)
        OR d.attendee_email NOT IN(SELECT public.event_announcement_emails(a.tenant_id,a.event_type,a.event_id)) THEN
        UPDATE public.event_announcement_delivery SET status='cancelled',error_code='NO_LONGER_ELIGIBLE' WHERE id=j.id;
        RETURN NULL;
      END IF;
      SELECT s.sid INTO v_session FROM public.session s
        WHERE encode(sha256(convert_to(s.sid,'UTF8')),'hex')=d.session_hash AND s.expire>clock_timestamp();
      IF v_session IS NULL THEN RETURN NULL; END IF;
      RETURN jsonb_build_object('id',j.id,'claimId',j.claim_id,'announcementId',a.id,'eventId',a.event_id,
        'eventType',a.event_type,'tenantId',d.tenant_id,'userId',d.user_id,'token',d.token,'sessionId',v_session);
    END IF;
    v_status:=p_data->>'status';
    IF v_status NOT IN ('accepted','failed','unknown','cancelled','queued') THEN
      RAISE EXCEPTION 'Invalid delivery outcome' USING ERRCODE='22023'; END IF;
    IF v_status='queued' AND j.attempts>=5 THEN v_status:='failed'; END IF;
    UPDATE public.event_announcement_delivery SET status=CASE WHEN j.status='cancelled' THEN 'cancelled' ELSE v_status END,
      submission_status=CASE WHEN v_status IN ('accepted','failed','unknown') THEN v_status END,
      ticket_id=left(p_data->>'ticketId',128),
      error_code=v_error,available_at=clock_timestamp()+make_interval(secs=>least(3600,30*power(2,j.attempts)::integer))
      WHERE id=j.id;
    IF v_error='DeviceNotRegistered' THEN
      UPDATE public.event_announcement_device SET active=false,token=NULL,updated_at=clock_timestamp()
        WHERE id=d.id AND revision=j.device_revision;
      UPDATE public.event_announcement_delivery SET status='cancelled',error_code='DEVICE_UNREGISTERED'
        WHERE device_id=d.id AND device_revision=j.device_revision AND status IN ('queued','claimed');
    END IF;
    RETURN jsonb_build_object('recorded',true);
  END IF;
  IF p_action='receipts' THEN
    UPDATE public.event_announcement_delivery x SET receipt_status='error',error_code='RECEIPT_EXPIRED',
      receipt_checked_at=clock_timestamp() FROM public.event_announcement_device y
      WHERE y.id=x.device_id AND y.app_environment=p_environment AND y.application_id=p_application
      AND x.submission_status='accepted' AND x.receipt_status IS NULL AND x.claimed_at<clock_timestamp()-interval '24 hours';
    RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',x.id,'ticketId',x.ticket_id)) FROM (
      SELECT j2.id,j2.ticket_id FROM public.event_announcement_delivery j2
      JOIN public.event_announcement_device y ON y.id=j2.device_id
      WHERE y.app_environment=p_environment AND y.application_id=p_application AND j2.submission_status='accepted'
      AND j2.receipt_status IS NULL AND j2.ticket_id IS NOT NULL AND j2.claimed_at<clock_timestamp()-interval '15 minutes'
      AND (j2.receipt_checked_at IS NULL OR j2.receipt_checked_at<clock_timestamp()-interval '5 minutes')
      ORDER BY j2.claimed_at,j2.id LIMIT 100) x),'[]'::jsonb);
  END IF;
  IF p_action='receipt' THEN
    PERFORM y.id FROM public.event_announcement_device y JOIN public.event_announcement_delivery x ON x.device_id=y.id
      WHERE x.id=(p_data->>'id')::uuid AND y.app_environment=p_environment AND y.application_id=p_application FOR NO KEY UPDATE OF y;
    SELECT x.* INTO j FROM public.event_announcement_delivery x JOIN public.event_announcement_device y ON y.id=x.device_id
      WHERE x.id=(p_data->>'id')::uuid AND x.ticket_id=p_data->>'ticketId' AND x.submission_status='accepted'
        AND x.receipt_status IS NULL AND y.app_environment=p_environment AND y.application_id=p_application FOR UPDATE OF x;
    IF NOT FOUND THEN RETURN NULL; END IF;
    UPDATE public.event_announcement_delivery SET receipt_status=p_data->>'receiptStatus',receipt_checked_at=clock_timestamp(),
      error_code=v_error WHERE id=j.id;
    IF v_error='DeviceNotRegistered' THEN
      UPDATE public.event_announcement_device SET active=false,token=NULL,updated_at=clock_timestamp()
        WHERE id=j.device_id AND revision=j.device_revision;
      UPDATE public.event_announcement_delivery SET status='cancelled',error_code='DEVICE_UNREGISTERED'
        WHERE device_id=j.device_id AND device_revision=j.device_revision AND status IN ('queued','claimed');
    END IF;
    RETURN jsonb_build_object('recorded',true);
  END IF;
  RAISE EXCEPTION 'Invalid worker action' USING ERRCODE='22023';
END $$;

-- Server-side logout/session replacement fences; expiry is also checked on every claim.
CREATE FUNCTION public.event_announcement_session_revoked() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF NEW.sid=OLD.sid AND NEW.expire>clock_timestamp()
      AND ROW(NEW.sess::jsonb->>'authMethod',NEW.sess::jsonb->>'tenantId',
        coalesce(NEW.sess::jsonb->>'tenantUserId',NEW.sess::jsonb->>'memberId'))
      IS NOT DISTINCT FROM ROW(OLD.sess::jsonb->>'authMethod',OLD.sess::jsonb->>'tenantId',
        coalesce(OLD.sess::jsonb->>'tenantUserId',OLD.sess::jsonb->>'memberId')) THEN RETURN NEW; END IF;
  END IF;
  PERFORM d.id FROM public.event_announcement_device d
    WHERE session_hash=encode(sha256(convert_to(OLD.sid,'UTF8')),'hex') AND active ORDER BY d.id FOR NO KEY UPDATE;
  WITH revoked AS (UPDATE public.event_announcement_device SET active=false,token=NULL,updated_at=clock_timestamp()
    WHERE session_hash=encode(sha256(convert_to(OLD.sid,'UTF8')),'hex') AND active RETURNING id)
  UPDATE public.event_announcement_delivery SET status='cancelled',error_code='SESSION_REVOKED'
    WHERE device_id IN(SELECT id FROM revoked) AND status IN ('queued','claimed');
  RETURN NULL;
END $$;
CREATE TRIGGER event_announcement_session_revoked AFTER DELETE OR UPDATE ON public.session
FOR EACH ROW EXECUTE FUNCTION public.event_announcement_session_revoked();

-- Explicit sender permission, denied initially even for administrator roles.
-- Live installations need not have a unique constraint on item_key.
LOCK TABLE public.role_access_item IN SHARE ROW EXCLUSIVE MODE;
DO $permission$
DECLARE parent uuid;
BEGIN
  SELECT id INTO STRICT parent FROM public.role_access_item
    WHERE item_key='events' AND item_type='module' AND is_active;
  IF NOT EXISTS(SELECT 1 FROM public.role_access_item WHERE item_key='events.announcements') THEN
    INSERT INTO public.role_access_item(item_type,item_key,label,parent_id,display_order,is_active)
    VALUES('page','events.announcements','Event Announcements',parent,99,true);
  ELSIF (SELECT count(*) FROM public.role_access_item WHERE item_key='events.announcements')<>1
    OR NOT EXISTS(SELECT 1 FROM public.role_access_item WHERE item_key='events.announcements'
      AND item_type='page' AND parent_id=parent AND is_active) THEN
    RAISE EXCEPTION 'Invalid existing announcement permission';
  END IF;
END $permission$;
UPDATE public.role SET excluded_features=array_append(coalesce(excluded_features,ARRAY[]::text[]),'events.announcements')
WHERE NOT ('events.announcements'=ANY(coalesce(excluded_features,ARRAY[]::text[])));
CREATE FUNCTION public.event_announcement_new_role() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  NEW.excluded_features:=array_append(array_remove(coalesce(NEW.excluded_features,ARRAY[]::text[]),'events.announcements'),'events.announcements');
  RETURN NEW;
END $$;
CREATE TRIGGER event_announcement_new_role BEFORE INSERT ON public.role
FOR EACH ROW EXECUTE FUNCTION public.event_announcement_new_role();

DO $$
DECLARE p regprocedure;
BEGIN
  FOR p IN SELECT x.oid::regprocedure FROM pg_proc x JOIN pg_namespace n ON n.oid=x.pronamespace
    WHERE n.nspname='public' AND left(x.proname,19)='event_announcement_'
  LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',p); END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION public.event_announcement_store(text,uuid,text,uuid,text,text,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.event_announcement_worker_store(text,text,text,jsonb) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
