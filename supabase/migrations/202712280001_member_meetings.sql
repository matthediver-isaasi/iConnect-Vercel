BEGIN;
SET LOCAL lock_timeout = '5s';

-- Install this migration only after explicit rollout approval. No historical replay.
CREATE TABLE public.crm_member_meeting (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  request_payload jsonb NOT NULL,
  occurred_at timestamptz NOT NULL,
  timezone text NOT NULL,
  local_time timestamp NOT NULL,
  format text NOT NULL CHECK (format IN ('online','in_person')),
  location text CHECK (length(location) <= 1000),
  notes text NOT NULL CHECK (length(btrim(notes)) BETWEEN 1 AND 20000),
  created_by_kind text NOT NULL CHECK (created_by_kind IN ('member','tenant_user')),
  created_by_id text NOT NULL,
  created_by_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (format <> 'in_person' OR coalesce(length(btrim(location)) > 0,false)),
  UNIQUE (tenant_id,id),
  UNIQUE (tenant_id,created_by_kind,created_by_id,request_id)
);
CREATE TABLE public.crm_member_meeting_attendee (
  tenant_id uuid NOT NULL,
  meeting_id uuid NOT NULL,
  member_id uuid NOT NULL REFERENCES public.member(id) ON DELETE CASCADE,
  name text NOT NULL,
  PRIMARY KEY (meeting_id,member_id),
  FOREIGN KEY (tenant_id,meeting_id) REFERENCES public.crm_member_meeting(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX crm_meeting_attendee_member ON public.crm_member_meeting_attendee(tenant_id,member_id,meeting_id);
CREATE INDEX crm_meeting_history ON public.crm_member_meeting(tenant_id,occurred_at DESC,id DESC);
CREATE TABLE public.crm_member_meeting_action (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  meeting_id uuid NOT NULL,
  position integer NOT NULL CHECK (position BETWEEN 0 AND 29),
  text text NOT NULL CHECK (length(btrim(text)) BETWEEN 1 AND 2000),
  -- Intentionally NOT cascading foreign keys: deletion must not permit recreation.
  card_id uuid,
  board_id uuid,
  task_created_at timestamptz,
  UNIQUE (meeting_id,position),
  FOREIGN KEY (tenant_id,meeting_id) REFERENCES public.crm_member_meeting(tenant_id,id) ON DELETE CASCADE,
  CHECK ((card_id IS NULL AND board_id IS NULL AND task_created_at IS NULL)
    OR (card_id IS NOT NULL AND board_id IS NOT NULL AND task_created_at IS NOT NULL))
);

CREATE FUNCTION public.crm_meeting_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME='crm_member_meeting_action' THEN
    IF (to_jsonb(NEW)-ARRAY['card_id','board_id','task_created_at'])
      IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['card_id','board_id','task_created_at'])
      OR OLD.task_created_at IS NOT NULL THEN
      RAISE EXCEPTION 'Meeting actions are immutable' USING ERRCODE='PT409';
    END IF;
  ELSE
    RAISE EXCEPTION 'Meeting records are immutable' USING ERRCODE='PT409';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER crm_meeting_immutable BEFORE UPDATE ON public.crm_member_meeting
FOR EACH ROW EXECUTE FUNCTION public.crm_meeting_immutable();
CREATE TRIGGER crm_meeting_attendee_immutable BEFORE UPDATE ON public.crm_member_meeting_attendee
FOR EACH ROW EXECUTE FUNCTION public.crm_meeting_immutable();
CREATE TRIGGER crm_meeting_action_immutable BEFORE UPDATE ON public.crm_member_meeting_action
FOR EACH ROW EXECUTE FUNCTION public.crm_meeting_immutable();

CREATE FUNCTION public.record_crm_member_meeting(
  p_tenant uuid,p_kind text,p_actor text,p_name text,p_request uuid,p_payload jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE m public.crm_member_meeting; v_local timestamp; v_at timestamptz; ids uuid[]; n integer;
BEGIN
  IF p_kind NOT IN ('member','tenant_user') OR nullif(btrim(p_actor),'') IS NULL
    OR nullif(btrim(p_name),'') IS NULL OR p_request IS NULL THEN
    RAISE EXCEPTION 'Recorder is required' USING ERRCODE='22023';
  END IF;
  -- Serialize the idempotency key, including the first insert.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_tenant::text||p_kind||p_actor||p_request::text,0));
  SELECT * INTO m FROM public.crm_member_meeting WHERE tenant_id=p_tenant
    AND created_by_kind=p_kind AND created_by_id=p_actor AND request_id=p_request;
  IF FOUND THEN
    IF m.request_payload IS DISTINCT FROM p_payload THEN
      RAISE EXCEPTION 'This request already recorded a different meeting' USING ERRCODE='PT409';
    END IF;
    RETURN jsonb_build_object('meetingId',m.id,'attendeeIds',p_payload->'attendeeIds');
  END IF;
  IF jsonb_typeof(p_payload->'attendeeIds') IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_payload->'attendeeIds') NOT BETWEEN 1 AND 50
    OR jsonb_typeof(p_payload->'actions') IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_payload->'actions') > 30 THEN
    RAISE EXCEPTION 'Invalid attendees or actions' USING ERRCODE='22023';
  END IF;
  SELECT array_agg(value::uuid) INTO ids FROM jsonb_array_elements_text(p_payload->'attendeeIds');
  IF NOT (p_payload->>'memberId')::uuid = ANY(ids)
    OR cardinality(ids) <> (SELECT count(DISTINCT x) FROM unnest(ids) x) THEN
    RAISE EXCEPTION 'Include the current member without duplicate attendees' USING ERRCODE='22023';
  END IF;
  -- Locks keep tenant validation and attendee insertion atomic with member changes.
  PERFORM id FROM public.member WHERE tenant_id=p_tenant AND id=ANY(ids)
    AND coalesce(email,'') !~* '^deleted_.+@deleted[.]local$' ORDER BY id FOR SHARE;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n <> cardinality(ids) THEN
    RAISE EXCEPTION 'An attendee is unavailable in this tenant' USING ERRCODE='22023';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=p_payload->>'timezone') THEN
    RAISE EXCEPTION 'Invalid timezone' USING ERRCODE='22023';
  END IF;
  v_local := (p_payload->>'localTime')::timestamp;
  v_at := v_local AT TIME ZONE (p_payload->>'timezone');
  IF v_local IS NULL OR v_local <> date_trunc('minute',v_local)
    OR (v_at AT TIME ZONE (p_payload->>'timezone')) <> v_local
    OR v_at > clock_timestamp()+interval '1 minute' OR v_at < '1900-01-01'::timestamptz THEN
    RAISE EXCEPTION 'Enter a valid past meeting date and time' USING ERRCODE='22023';
  END IF;
  INSERT INTO public.crm_member_meeting(tenant_id,request_id,request_payload,occurred_at,timezone,local_time,
    format,location,notes,created_by_kind,created_by_id,created_by_name)
  VALUES(p_tenant,p_request,p_payload,v_at,p_payload->>'timezone',v_local,p_payload->>'format',
    nullif(btrim(p_payload->>'location'),''),p_payload->>'notes',p_kind,p_actor,p_name) RETURNING * INTO m;
  INSERT INTO public.crm_member_meeting_attendee(tenant_id,meeting_id,member_id,name)
    SELECT p_tenant,m.id,id,coalesce(nullif(btrim(concat_ws(' ',first_name,last_name)),''),'Member')
    FROM public.member WHERE tenant_id=p_tenant AND id=ANY(ids);
  INSERT INTO public.crm_member_meeting_action(tenant_id,meeting_id,position,text)
    SELECT p_tenant,m.id,(ordinality-1)::integer,value
    FROM jsonb_array_elements_text(p_payload->'actions') WITH ORDINALITY;
  RETURN jsonb_build_object('meetingId',m.id,'attendeeIds',to_jsonb(ids));
END $$;

CREATE FUNCTION public.list_crm_member_meetings(p_tenant uuid,p_member uuid,p_cursor jsonb DEFAULT NULL,p_meeting uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE rows jsonb; next_cursor jsonb;
BEGIN
  WITH page AS (
    SELECT m.* FROM public.crm_member_meeting m
    JOIN public.crm_member_meeting_attendee a ON a.meeting_id=m.id AND a.tenant_id=m.tenant_id
    WHERE m.tenant_id=p_tenant AND a.member_id=p_member
      AND (p_meeting IS NULL OR m.id=p_meeting)
      AND (p_cursor IS NULL OR (m.occurred_at,m.id) <
        ((p_cursor->>'at')::timestamptz,(p_cursor->>'id')::uuid))
    ORDER BY m.occurred_at DESC,m.id DESC LIMIT 21
  ) SELECT coalesce(jsonb_agg(
    (to_jsonb(page)-ARRAY['request_payload','request_id','created_by_kind','created_by_id','tenant_id'])
    ||jsonb_build_object(
      'attendees',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.member_id,'name',a.name) ORDER BY a.name,a.member_id),'[]')
        FROM public.crm_member_meeting_attendee a WHERE a.meeting_id=page.id),
      'actions',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'text',x.text,
        'card_id',x.card_id,'board_id',x.board_id,'task_created',x.task_created_at IS NOT NULL) ORDER BY x.position),'[]')
        FROM public.crm_member_meeting_action x WHERE x.meeting_id=page.id))
    ORDER BY occurred_at DESC,id DESC),'[]') INTO rows FROM page;
  IF jsonb_array_length(rows)>20 THEN
    next_cursor := jsonb_build_object('at',rows->19->>'occurred_at','id',rows->19->>'id');
    rows := rows-20;
  END IF;
  RETURN jsonb_build_object('meetings',rows,'nextCursor',next_cursor);
END $$;

CREATE FUNCTION public.convert_crm_meeting_action(
  p_tenant uuid,p_member uuid,p_action uuid,p_identity uuid,
  p_board uuid DEFAULT NULL,p_list uuid DEFAULT NULL,p_board_name text DEFAULT NULL,p_list_name text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE a public.crm_member_meeting_action; b public.project_board; l public.project_list;
  c public.project_card; membership public.project_board_member; source text;
BEGIN
  IF p_identity IS NULL THEN RAISE EXCEPTION 'Project identity required' USING ERRCODE='42501'; END IF;
  SELECT * INTO a FROM public.crm_member_meeting_action WHERE tenant_id=p_tenant AND id=p_action FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.crm_member_meeting_attendee
    WHERE tenant_id=p_tenant AND meeting_id=a.meeting_id AND member_id=p_member) THEN
    RAISE EXCEPTION 'Meeting action not found' USING ERRCODE='P0002';
  END IF;
  IF a.task_created_at IS NOT NULL THEN
    -- A receipt is permanent even after the destination is deleted.
    RETURN jsonb_build_object('boardId',a.board_id,'cardId',a.card_id,'alreadyCreated',true);
  END IF;
  IF p_board IS NULL THEN
    IF length(btrim(p_board_name)) NOT BETWEEN 1 AND 240 OR p_board_name IS NULL
      OR length(btrim(p_list_name)) NOT BETWEEN 1 AND 240 OR p_list_name IS NULL THEN
      RAISE EXCEPTION 'Board and initial list names are required' USING ERRCODE='22023';
    END IF;
    INSERT INTO public.project_board(tenant_id,name,visibility,created_by)
      VALUES(p_tenant,btrim(p_board_name),'private',p_identity) RETURNING * INTO b;
    -- Compatible with the established automatic creator-Owner trigger.
    INSERT INTO public.project_board_member(board_id,identity_id,role,added_by)
      VALUES(b.id,p_identity,'owner',p_identity) ON CONFLICT(board_id,identity_id) DO NOTHING;
    INSERT INTO public.project_list(board_id,name,position) VALUES(b.id,btrim(p_list_name),0) RETURNING * INTO l;
  ELSE
    SELECT * INTO b FROM public.project_board WHERE id=p_board AND tenant_id=p_tenant FOR UPDATE;
    IF NOT FOUND OR b.is_archived THEN RAISE EXCEPTION 'Board is unavailable' USING ERRCODE='42501'; END IF;
    SELECT * INTO membership FROM public.project_board_member
      WHERE board_id=b.id AND identity_id=p_identity FOR UPDATE;
    IF NOT FOUND OR membership.role NOT IN ('owner','admin','member') THEN
      RAISE EXCEPTION 'Writable board membership required' USING ERRCODE='42501';
    END IF;
    SELECT * INTO l FROM public.project_list WHERE id=p_list AND board_id=b.id FOR UPDATE;
    IF NOT FOUND OR l.is_archived THEN RAISE EXCEPTION 'List is unavailable' USING ERRCODE='42501'; END IF;
  END IF;
  source := '/members/'||p_member::text||'?tab=communications&meeting='||a.meeting_id::text;
  INSERT INTO public.project_card(board_id,list_id,title,description,position,created_by,settings)
    VALUES(b.id,l.id,left(a.text,240),a.text||E'\n\nMeeting CRM context: '||source,
      coalesce((SELECT max(position)+1 FROM public.project_card WHERE list_id=l.id),0),p_identity,
      jsonb_build_object('crm_meeting_source',jsonb_build_object('member_id',p_member,'meeting_id',a.meeting_id))) RETURNING * INTO c;
  INSERT INTO public.project_card_activity(card_id,identity_id,action_type,action_data)
    VALUES(c.id,p_identity,'created',jsonb_build_object('title',c.title));
  UPDATE public.crm_member_meeting_action SET card_id=c.id,board_id=b.id,task_created_at=clock_timestamp() WHERE id=a.id;
  RETURN jsonb_build_object('boardId',b.id,'cardId',c.id,'card',to_jsonb(c),'alreadyCreated',false);
END $$;

ALTER TABLE public.crm_member_meeting ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_member_meeting_attendee ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_member_meeting_action ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_member_meeting,public.crm_member_meeting_attendee,public.crm_member_meeting_action
  FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.crm_member_meeting,public.crm_member_meeting_attendee,public.crm_member_meeting_action TO service_role;
REVOKE ALL ON FUNCTION public.crm_meeting_immutable() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.record_crm_member_meeting(uuid,text,text,text,uuid,jsonb),
  public.list_crm_member_meetings(uuid,uuid,jsonb,uuid),
  public.convert_crm_meeting_action(uuid,uuid,uuid,uuid,uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_crm_member_meeting(uuid,text,text,text,uuid,jsonb),
  public.list_crm_member_meetings(uuid,uuid,jsonb,uuid),
  public.convert_crm_meeting_action(uuid,uuid,uuid,uuid,uuid,uuid,text,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
