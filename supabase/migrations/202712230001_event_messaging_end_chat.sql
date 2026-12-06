-- End the currently observed delegate turn without inventing a staff message.
-- Install on the verified external target only after separate owner approval.
BEGIN;
LOCK TABLE public.event_message_thread IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE public.event_message_resolution (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id uuid NOT NULL REFERENCES public.event_message_thread(id) ON DELETE CASCADE,
  through_sequence integer NOT NULL CHECK (through_sequence > 0),
  ended_by text NOT NULL CHECK (ended_by ~ '^(member|tenant_user):[0-9a-f-]{36}$'),
  ended_by_name text NOT NULL CHECK (char_length(btrim(ended_by_name)) BETWEEN 1 AND 200),
  ended_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (thread_id,through_sequence),
  FOREIGN KEY (thread_id,through_sequence) REFERENCES public.event_message(thread_id,sequence) ON DELETE CASCADE
);
ALTER TABLE public.event_message_resolution ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_message_resolution FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.event_messaging_resolution_immutable() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='DELETE' AND NOT EXISTS (SELECT 1 FROM public.event_message_thread WHERE id=OLD.thread_id) THEN RETURN OLD; END IF;
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Chat resolution receipts are immutable';
END $$;
REVOKE ALL ON FUNCTION public.event_messaging_resolution_immutable() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER event_messaging_resolution_immutable BEFORE UPDATE OR DELETE ON public.event_message_resolution
  FOR EACH ROW EXECUTE FUNCTION public.event_messaging_resolution_immutable();

ALTER TABLE public.event_messaging_signal DROP CONSTRAINT event_messaging_signal_kind_check;
ALTER TABLE public.event_messaging_signal ADD CONSTRAINT event_messaging_signal_kind_check
  CHECK (kind IN ('message','read','removed','resolved'));

-- Preserve installed ownership, ACLs, settings and unrelated function logic.
-- Abort instead of silently overwriting a function whose relevant contract
-- changed. There is intentionally no customer backfill and no replay mode.
DO $patch$
DECLARE change record; definition text;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ('public.event_messaging_thread_json(uuid,uuid,text)'::regprocedure,
     $old$'needsReply',coalesce(t.last_sender_role='delegate',false),$old$,
     $new$'needsReply',coalesce(t.last_sender_role='delegate',false) AND NOT EXISTS (
       SELECT 1 FROM public.event_message_resolution z WHERE z.thread_id=t.id AND z.through_sequence=t.last_sequence),
     'resolution',(SELECT jsonb_build_object('throughSequence',z.through_sequence,'endedAt',z.ended_at,
       'endedBy',jsonb_build_object('id',z.ended_by,'name',z.ended_by_name))
       FROM public.event_message_resolution z WHERE z.thread_id=t.id AND z.through_sequence=t.last_sequence),$new$),
    ('public.event_messaging_fetch(uuid,text,uuid,text,text,uuid,uuid,jsonb,text,integer)'::regprocedure,
     $old$WHERE q.last_sender_role='delegate'$old$,
     $new$WHERE q.last_sender_role='delegate' AND NOT EXISTS (
       SELECT 1 FROM public.event_message_resolution z WHERE z.thread_id=q.id AND z.through_sequence=q.last_sequence)$new$),
    ('public.event_messaging_ready()'::regprocedure,
     $old$jsonb_build_object('eventMessagingV1',true,$old$,
     $new$jsonb_build_object('endChatV1',true,'eventMessagingV1',true,$new$)
  ) AS patches(signature,before_text,after_text)
  LOOP
    definition:=pg_get_functiondef(change.signature);
    IF length(definition)-length(replace(definition,change.before_text,''))<>length(change.before_text) THEN
      RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Event messaging contract changed; review before installing End chat';
    END IF;
    EXECUTE replace(definition,change.before_text,change.after_text);
  END LOOP;
END $patch$;

CREATE FUNCTION public.event_messaging_end_chat(
  p_tenant uuid,p_event_type text,p_event uuid,p_thread uuid,p_actor text,p_name text,p_through integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE t public.event_message_thread; receipt public.event_message_resolution;
BEGIN
  IF p_tenant IS NULL OR p_event IS NULL OR p_thread IS NULL OR p_event_type IS NULL
    OR p_event_type NOT IN ('simple','complex') OR p_actor IS NULL OR p_actor !~ '^(member|tenant_user):[0-9a-f-]{36}$'
    OR p_name IS NULL OR char_length(btrim(p_name)) NOT BETWEEN 1 AND 200 OR p_through IS NULL OR p_through<1 THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='Invalid chat resolution';
  END IF;
  -- This is the same row lock used by send: either ordering with a concurrent
  -- delegate send leaves the new delegate message unresolved.
  SELECT * INTO t FROM public.event_message_thread WHERE tenant_id=p_tenant AND event_type=p_event_type
    AND event_id=p_event AND id=p_thread FOR UPDATE;
  IF t.id IS NULL THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='Thread not found'; END IF;
  IF t.last_sequence<>p_through OR t.last_sender_role IS DISTINCT FROM 'delegate' THEN
    RAISE EXCEPTION USING ERRCODE='PT409',MESSAGE='Conversation changed; review latest messages';
  END IF;
  SELECT * INTO receipt FROM public.event_message_resolution WHERE thread_id=t.id AND through_sequence=p_through;
  IF FOUND THEN
    RETURN jsonb_build_object('thread',public.event_messaging_thread_json(p_tenant,t.id,p_actor),'ended',true,'replayed',true);
  END IF;
  INSERT INTO public.event_message_resolution(thread_id,through_sequence,ended_by,ended_by_name)
    VALUES(t.id,p_through,p_actor,btrim(p_name));
  PERFORM public.event_messaging_emit(t,'resolved');
  RETURN jsonb_build_object('thread',public.event_messaging_thread_json(p_tenant,t.id,p_actor),'ended',true,'replayed',false);
END $$;
REVOKE ALL ON FUNCTION public.event_messaging_end_chat(uuid,text,uuid,uuid,text,text,integer)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.event_messaging_end_chat(uuid,text,uuid,uuid,text,text,integer) TO service_role;
COMMIT;
