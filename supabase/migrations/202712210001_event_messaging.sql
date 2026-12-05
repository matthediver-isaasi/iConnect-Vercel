-- Private event support threads. Install on the verified external target only
-- after owner approval. No historical migrations or customer backfill required.
BEGIN;

CREATE TABLE public.event_message_thread (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN ('simple','complex')),
  event_id uuid NOT NULL,
  member_id uuid NOT NULL REFERENCES public.member(id) ON DELETE CASCADE,
  member_name text NOT NULL,
  last_sequence integer NOT NULL DEFAULT 0 CHECK (last_sequence >= 0),
  last_sender_role text CHECK (last_sender_role IN ('delegate','staff')),
  last_message_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (tenant_id,event_type,event_id,member_id)
);
CREATE INDEX event_message_thread_event_idx ON public.event_message_thread
  (tenant_id,event_type,event_id,last_message_at DESC,id DESC) WHERE last_sequence > 0;

CREATE TABLE public.event_message (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id uuid NOT NULL REFERENCES public.event_message_thread(id) ON DELETE CASCADE,
  sequence integer NOT NULL CHECK (sequence > 0),
  client_message_id uuid NOT NULL,
  sender_key text NOT NULL,
  sender_role text NOT NULL CHECK (sender_role IN ('delegate','staff')),
  sender_name text NOT NULL CHECK (length(sender_name) BETWEEN 1 AND 200),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL,
  UNIQUE (thread_id,sequence),
  UNIQUE (thread_id,sender_key,client_message_id)
);
CREATE INDEX event_message_actor_rate_idx ON public.event_message(sender_key,created_at DESC);
CREATE TABLE public.event_message_read (
  thread_id uuid NOT NULL REFERENCES public.event_message_thread(id) ON DELETE CASCADE,
  actor_key text NOT NULL,
  last_sequence integer NOT NULL CHECK (last_sequence >= 0),
  PRIMARY KEY (thread_id,actor_key)
);

-- Realtime transports identifiers only. HTTP re-authorises every content read.
CREATE TABLE public.event_messaging_signal (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN ('simple','complex')),
  event_id uuid NOT NULL,
  thread_id uuid NOT NULL,
  member_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('message','read','removed')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX event_messaging_signal_created_idx ON public.event_messaging_signal(created_at);

ALTER TABLE public.event_message_thread ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_message ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_message_read ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_messaging_signal ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_message_thread,public.event_message,public.event_message_read,
  public.event_messaging_signal FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON SEQUENCE public.event_messaging_signal_id_seq FROM PUBLIC,anon,authenticated,service_role;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='event_messaging_live') THEN
    CREATE ROLE event_messaging_live NOLOGIN NOINHERIT;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='supabase_realtime_admin') THEN
    BEGIN
      GRANT event_messaging_live TO supabase_realtime_admin;
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE NOTICE 'Reserved Realtime role: hosted superuser may assume the signal role; verify a live subscription after deployment';
    END;
  END IF;
END $$;
GRANT USAGE ON SCHEMA public TO event_messaging_live;
GRANT SELECT ON public.event_messaging_signal TO event_messaging_live;
CREATE POLICY event_messaging_signal_scope ON public.event_messaging_signal
  FOR SELECT TO event_messaging_live USING (
    tenant_id::text = (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'tenant_id')
    AND event_id::text = (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'event_id')
    AND event_type = (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'event_type')
    AND (
      nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'scope' = 'staff'
      OR (
        nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'scope' = 'delegate'
        AND member_id::text = (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'member_id')
      )
    )
  );
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname='supabase_realtime') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.event_messaging_signal;
  END IF;
END $$;

CREATE FUNCTION public.event_messaging_emit(p_thread public.event_message_thread,p_kind text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.tenant WHERE id=p_thread.tenant_id) THEN RETURN; END IF;
  INSERT INTO public.event_messaging_signal(tenant_id,event_type,event_id,thread_id,member_id,kind)
    VALUES(p_thread.tenant_id,p_thread.event_type,p_thread.event_id,p_thread.id,p_thread.member_id,p_kind);
  -- Wake-ups are not history; bound their retention without a new worker.
  IF random()<0.02 THEN DELETE FROM public.event_messaging_signal WHERE created_at<clock_timestamp()-interval '1 day'; END IF;
END $$;

CREATE FUNCTION public.event_messaging_thread_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF (NEW.tenant_id,NEW.event_type,NEW.event_id,NEW.member_id) IS DISTINCT FROM
       (OLD.tenant_id,OLD.event_type,OLD.event_id,OLD.member_id) THEN
      RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Thread identity is immutable';
    END IF;
    RETURN NEW;
  END IF;
  PERFORM 1 FROM public.member WHERE id=NEW.member_id AND tenant_id=NEW.tenant_id FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='Member not found'; END IF;
  IF NEW.event_type='simple' THEN
    PERFORM 1 FROM public.event WHERE id=NEW.event_id AND tenant_id=NEW.tenant_id FOR KEY SHARE;
  ELSE
    PERFORM 1 FROM public.complex_event WHERE id=NEW.event_id AND tenant_id=NEW.tenant_id FOR KEY SHARE;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='Event not found'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER event_messaging_thread_guard BEFORE INSERT OR UPDATE ON public.event_message_thread
  FOR EACH ROW EXECUTE FUNCTION public.event_messaging_thread_guard();

CREATE FUNCTION public.event_messaging_message_immutable() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF TG_OP='DELETE' AND NOT EXISTS (SELECT 1 FROM public.event_message_thread WHERE id=OLD.thread_id) THEN RETURN OLD; END IF;
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Sent messages cannot be edited or deleted';
END $$;
CREATE TRIGGER event_messaging_message_immutable BEFORE UPDATE OR DELETE ON public.event_message
  FOR EACH ROW EXECUTE FUNCTION public.event_messaging_message_immutable();

CREATE FUNCTION public.event_messaging_removed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN PERFORM public.event_messaging_emit(OLD,'removed'); RETURN OLD; END $$;
CREATE TRIGGER event_messaging_removed AFTER DELETE ON public.event_message_thread
  FOR EACH ROW EXECUTE FUNCTION public.event_messaging_removed();
CREATE FUNCTION public.event_messaging_event_removed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  DELETE FROM public.event_message_thread WHERE tenant_id=OLD.tenant_id AND event_id=OLD.id
    AND event_type=CASE WHEN TG_TABLE_NAME='event' THEN 'simple' ELSE 'complex' END;
  RETURN OLD;
END $$;
CREATE TRIGGER event_messaging_event_removed AFTER DELETE ON public.event
  FOR EACH ROW EXECUTE FUNCTION public.event_messaging_event_removed();
CREATE TRIGGER event_messaging_complex_removed AFTER DELETE ON public.complex_event
  FOR EACH ROW EXECUTE FUNCTION public.event_messaging_event_removed();

CREATE FUNCTION public.event_messaging_message_json(p public.event_message) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT jsonb_build_object('id',(p).id,'threadId',(p).thread_id,'sequence',(p).sequence,
    'clientMessageId',(p).client_message_id,'text',(p).body,'createdAt',(p).created_at,
    'sender',jsonb_build_object('id',(p).sender_key,'role',(p).sender_role,'name',(p).sender_name))
$$;
CREATE FUNCTION public.event_messaging_thread_json(p_tenant uuid,p_thread uuid,p_actor text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT jsonb_build_object('id',t.id,'eventId',t.event_id,'eventType',t.event_type,
    'member',jsonb_build_object('id',t.member_id,'name',t.member_name),
    'lastSequence',t.last_sequence,'lastMessageAt',t.last_message_at,
    'needsReply',coalesce(t.last_sender_role='delegate',false),
    'unread',t.last_sequence>coalesce(r.last_sequence,0),
    'lastMessage',(SELECT public.event_messaging_message_json(m) FROM public.event_message m
      WHERE m.thread_id=t.id AND m.sequence=t.last_sequence))
  FROM public.event_message_thread t LEFT JOIN public.event_message_read r ON r.thread_id=t.id AND r.actor_key=p_actor
  WHERE t.tenant_id=p_tenant AND t.id=p_thread
$$;

CREATE FUNCTION public.event_messaging_ready() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT jsonb_build_object('eventMessagingV1',true,'realtimeV1',EXISTS(
    SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime'
      AND schemaname='public' AND tablename='event_messaging_signal'))
$$;

CREATE FUNCTION public.event_messaging_send(
  p_tenant uuid,p_event_type text,p_event uuid,p_member uuid,p_thread uuid,
  p_actor text,p_sender_role text,p_sender_name text,p_member_name text,p_text text,p_client_message_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE t public.event_message_thread; m public.event_message; v_time timestamptz; v_text text;
BEGIN
  v_text:=btrim(p_text,E' \t\r\n');
  IF p_tenant IS NULL OR p_event IS NULL OR p_event_type IS NULL OR p_sender_role IS NULL
    OR p_event_type NOT IN ('simple','complex') OR p_sender_role NOT IN ('delegate','staff')
    OR p_actor IS NULL OR p_actor !~ '^(member|tenant_user):[0-9a-f-]{36}$'
    OR p_sender_name IS NULL OR length(p_sender_name) NOT BETWEEN 1 AND 200
    OR v_text IS NULL OR length(v_text) NOT BETWEEN 1 AND 4000 OR p_client_message_id IS NULL
    OR (p_sender_role='delegate' AND (p_member IS NULL OR p_actor<>'member:'||p_member::text))
    OR (p_sender_role='staff' AND p_thread IS NULL)
  THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Invalid message'; END IF;
  IF p_sender_role='delegate' THEN
    -- A retry finds the same unique thread even if the first response was lost.
    INSERT INTO public.event_message_thread(tenant_id,event_type,event_id,member_id,member_name)
      VALUES(p_tenant,p_event_type,p_event,p_member,left(coalesce(nullif(p_member_name,''),'Delegate'),200))
      ON CONFLICT(tenant_id,event_type,event_id,member_id) DO NOTHING;
    SELECT * INTO t FROM public.event_message_thread WHERE tenant_id=p_tenant AND event_type=p_event_type
      AND event_id=p_event AND member_id=p_member FOR UPDATE;
    IF p_thread IS NOT NULL AND p_thread IS DISTINCT FROM t.id THEN
      RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='Thread not found';
    END IF;
  ELSE
    SELECT * INTO t FROM public.event_message_thread WHERE tenant_id=p_tenant AND event_type=p_event_type
      AND event_id=p_event AND id=p_thread FOR UPDATE;
  END IF;
  IF t.id IS NULL THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='Thread not found'; END IF;
  SELECT * INTO m FROM public.event_message WHERE thread_id=t.id AND sender_key=p_actor AND client_message_id=p_client_message_id;
  IF FOUND THEN
    IF m.body<>v_text OR m.sender_role<>p_sender_role THEN
      RAISE EXCEPTION USING ERRCODE='PT409',MESSAGE='This message identifier was already used for different content';
    END IF;
    RETURN jsonb_build_object('message',public.event_messaging_message_json(m),'threadId',t.id,'replayed',true);
  END IF;
  IF (SELECT count(*) FROM public.event_message WHERE thread_id=t.id AND sender_key=p_actor
      AND created_at>clock_timestamp()-interval '1 minute')>=30 THEN
    RAISE EXCEPTION USING ERRCODE='PT429',MESSAGE='Please wait before sending more messages';
  END IF;
  v_time:=greatest(clock_timestamp(),coalesce(t.last_message_at,clock_timestamp())+interval '1 microsecond');
  INSERT INTO public.event_message(thread_id,sequence,client_message_id,sender_key,sender_role,sender_name,body,created_at)
    VALUES(t.id,t.last_sequence+1,p_client_message_id,p_actor,p_sender_role,p_sender_name,v_text,v_time) RETURNING * INTO m;
  UPDATE public.event_message_thread SET last_sequence=m.sequence,last_sender_role=p_sender_role,last_message_at=v_time,
    member_name=CASE WHEN p_sender_role='delegate' THEN left(coalesce(nullif(p_member_name,''),member_name),200) ELSE member_name END
    WHERE id=t.id RETURNING * INTO t;
  INSERT INTO public.event_message_read(thread_id,actor_key,last_sequence) VALUES(t.id,p_actor,m.sequence)
    ON CONFLICT(thread_id,actor_key) DO UPDATE SET last_sequence=greatest(event_message_read.last_sequence,EXCLUDED.last_sequence);
  PERFORM public.event_messaging_emit(t,'message');
  RETURN jsonb_build_object('message',public.event_messaging_message_json(m),'threadId',t.id,'replayed',false);
END $$;

CREATE FUNCTION public.event_messaging_mark_read(
  p_tenant uuid,p_event_type text,p_event uuid,p_thread uuid,p_member uuid,p_actor text,p_through integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE t public.event_message_thread; v_sequence integer; v_changed integer;
BEGIN
  SELECT * INTO t FROM public.event_message_thread WHERE tenant_id=p_tenant AND event_type=p_event_type
    AND event_id=p_event AND id=p_thread AND (p_member IS NULL OR member_id=p_member) FOR UPDATE;
  IF t.id IS NULL THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='Thread not found'; END IF;
  IF p_actor IS NULL OR p_actor !~ '^(member|tenant_user):[0-9a-f-]{36}$'
    OR p_through IS NULL OR p_through<0 OR p_through>t.last_sequence THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Invalid read position';
  END IF;
  INSERT INTO public.event_message_read(thread_id,actor_key,last_sequence) VALUES(t.id,p_actor,p_through)
    ON CONFLICT(thread_id,actor_key) DO UPDATE SET last_sequence=EXCLUDED.last_sequence
    WHERE event_message_read.last_sequence<EXCLUDED.last_sequence;
  GET DIAGNOSTICS v_changed=ROW_COUNT;
  SELECT last_sequence INTO v_sequence FROM public.event_message_read WHERE thread_id=t.id AND actor_key=p_actor;
  IF v_changed>0 THEN PERFORM public.event_messaging_emit(t,'read'); END IF;
  RETURN jsonb_build_object('readThrough',v_sequence);
END $$;

CREATE FUNCTION public.event_messaging_fetch(
  p_tenant uuid,p_event_type text,p_event uuid,p_actor text,p_action text,
  p_member uuid DEFAULT NULL,p_thread uuid DEFAULT NULL,p_cursor jsonb DEFAULT NULL,
  p_search text DEFAULT '',p_after integer DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE t public.event_message_thread; v_rows jsonb; v_summary jsonb; v_more boolean; v_cursor jsonb;
BEGIN
  IF p_action IN ('summary','threads') THEN
    IF p_member IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Staff access required'; END IF;
    SELECT jsonb_build_object('unansweredCount',count(*) FILTER(WHERE q.last_sender_role='delegate'),
      'unreadCount',count(*) FILTER(WHERE q.last_sequence>coalesce(r.last_sequence,0))) INTO v_summary
      FROM public.event_message_thread q LEFT JOIN public.event_message_read r ON r.thread_id=q.id AND r.actor_key=p_actor
      WHERE q.tenant_id=p_tenant AND q.event_type=p_event_type AND q.event_id=p_event AND q.last_sequence>0;
    IF p_action='summary' THEN RETURN v_summary; END IF;
    SELECT coalesce(jsonb_agg(public.event_messaging_thread_json(p_tenant,q.id,p_actor)
      ORDER BY q.last_message_at DESC,q.id DESC),'[]'::jsonb) INTO v_rows
      FROM (SELECT x.id,x.last_message_at FROM public.event_message_thread x
        WHERE x.tenant_id=p_tenant AND x.event_type=p_event_type AND x.event_id=p_event AND x.last_sequence>0
          AND (coalesce(p_search,'')='' OR strpos(lower(x.member_name),lower(p_search))>0)
          AND (p_cursor IS NULL OR (x.last_message_at,x.id)<((p_cursor->>'time')::timestamptz,(p_cursor->>'id')::uuid))
        ORDER BY x.last_message_at DESC,x.id DESC LIMIT 51) q;
    v_more:=jsonb_array_length(v_rows)>50;
    IF v_more THEN
      v_rows:=v_rows-50;
      v_cursor:=jsonb_build_object('time',v_rows->49->>'lastMessageAt','id',v_rows->49->>'id');
    END IF;
    RETURN jsonb_build_object('threads',v_rows,'nextCursor',v_cursor,'summary',v_summary);
  END IF;
  IF p_action='own-thread' AND p_member IS NOT NULL THEN
    SELECT * INTO t FROM public.event_message_thread WHERE tenant_id=p_tenant AND event_type=p_event_type
      AND event_id=p_event AND member_id=p_member;
    RETURN jsonb_build_object('thread',public.event_messaging_thread_json(p_tenant,t.id,p_actor));
  END IF;
  IF p_action<>'messages' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Invalid read action'; END IF;
  SELECT * INTO t FROM public.event_message_thread WHERE tenant_id=p_tenant AND event_type=p_event_type
    AND event_id=p_event AND id=p_thread AND (p_member IS NULL OR member_id=p_member);
  IF t.id IS NULL THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='Thread not found'; END IF;
  IF p_after IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(public.event_messaging_message_json(q::public.event_message) ORDER BY q.sequence),'[]'::jsonb) INTO v_rows
      FROM (SELECT * FROM public.event_message WHERE thread_id=t.id AND sequence>p_after ORDER BY sequence LIMIT 51) q;
    v_more:=jsonb_array_length(v_rows)>50;
    IF v_more THEN v_rows:=v_rows-50; END IF;
    RETURN jsonb_build_object('thread',public.event_messaging_thread_json(p_tenant,t.id,p_actor),
      'messages',v_rows,'nextCursor',NULL,'nextAfterSequence',CASE WHEN v_more THEN (v_rows->49->>'sequence')::integer END);
  END IF;
  SELECT coalesce(jsonb_agg(public.event_messaging_message_json(q::public.event_message) ORDER BY q.sequence),'[]'::jsonb) INTO v_rows
    FROM (SELECT * FROM public.event_message WHERE thread_id=t.id
      AND (p_cursor IS NULL OR sequence<(p_cursor->>'sequence')::integer) ORDER BY sequence DESC LIMIT 51) q;
  v_more:=jsonb_array_length(v_rows)>50;
  IF v_more THEN v_rows:=v_rows-0; v_cursor:=jsonb_build_object('sequence',(v_rows->0->>'sequence')::integer); END IF;
  RETURN jsonb_build_object('thread',public.event_messaging_thread_json(p_tenant,t.id,p_actor),
    'messages',v_rows,'nextCursor',v_cursor,'nextAfterSequence',NULL);
END $$;

-- No direct anonymous/authenticated/service writes. Only the HTTPS API receives
-- service RPC execution, after fresh identity and event/ownership checks.
DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname LIKE 'event_messaging_%'
  LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',f.signature); END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION public.event_messaging_ready(),
  public.event_messaging_send(uuid,text,uuid,uuid,uuid,text,text,text,text,text,uuid),
  public.event_messaging_mark_read(uuid,text,uuid,uuid,uuid,text,integer),
  public.event_messaging_fetch(uuid,text,uuid,text,text,uuid,uuid,jsonb,text,integer) TO service_role;
COMMIT;
