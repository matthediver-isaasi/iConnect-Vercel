-- Event-specific shared staff answers. No messages are sent by this migration.
-- Install separately on the verified external target after owner approval.
BEGIN;

CREATE TABLE public.event_messaging_saved_answer (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN ('simple','complex')),
  event_id uuid NOT NULL,
  simple_event_id uuid GENERATED ALWAYS AS
    (CASE WHEN event_type='simple' THEN event_id END) STORED REFERENCES public.event(id) ON DELETE CASCADE,
  complex_event_id uuid GENERATED ALWAYS AS
    (CASE WHEN event_type='complex' THEN event_id END) STORED REFERENCES public.complex_event(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 4000),
  creator_key text NOT NULL CHECK (creator_key ~ '^(tenant_user|member):[0-9a-fA-F-]{36}$'),
  creator_name text NOT NULL CHECK (char_length(btrim(creator_name)) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX event_messaging_saved_answer_event_idx ON public.event_messaging_saved_answer
  (tenant_id,event_type,event_id,created_at,id);
ALTER TABLE public.event_messaging_saved_answer ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_messaging_saved_answer FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.event_messaging_saved_answers(
  p_tenant uuid,p_event_type text,p_event uuid,p_action text,p_actor text,p_name text,
  p_text text DEFAULT NULL,p_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  v_row public.event_messaging_saved_answer%ROWTYPE;
  v_answer jsonb;
  v_replayed boolean := false;
BEGIN
  IF p_tenant IS NULL OR p_event IS NULL OR p_event_type IS NULL OR p_event_type NOT IN ('simple','complex')
      OR p_action IS NULL OR p_action NOT IN ('list','create') THEN
    RAISE EXCEPTION 'Invalid saved-answer scope' USING ERRCODE='22023';
  END IF;
  IF p_actor IS NULL OR p_actor !~ '^(tenant_user|member):[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    RAISE EXCEPTION 'Staff identity required' USING ERRCODE='42501';
  END IF;
  -- All creates for an event lock its parent, bounding the list at 200 under
  -- concurrency and serializing with event deletion (including cascades).
  IF p_event_type='simple' THEN
    PERFORM 1 FROM public.event e WHERE e.id=p_event AND e.tenant_id=p_tenant FOR UPDATE;
  ELSE
    PERFORM 1 FROM public.complex_event e WHERE e.id=p_event AND e.tenant_id=p_tenant FOR UPDATE;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'Event not found' USING ERRCODE='P0002'; END IF;
  IF p_action='list' THEN
    RETURN jsonb_build_object('answers',COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id',a.id,'text',a.body,'createdBy',jsonb_build_object('name',a.creator_name),'createdAt',a.created_at
      ) ORDER BY a.created_at,a.id)
      FROM public.event_messaging_saved_answer a
      WHERE a.tenant_id=p_tenant AND a.event_type=p_event_type AND a.event_id=p_event
    ),'[]'::jsonb));
  END IF;
  IF p_id IS NULL OR p_text IS NULL OR char_length(btrim(p_text)) NOT BETWEEN 1 AND 4000
      OR p_name IS NULL OR char_length(btrim(p_name)) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Invalid saved answer' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_row FROM public.event_messaging_saved_answer WHERE id=p_id;
  IF FOUND THEN
    IF v_row.tenant_id<>p_tenant OR v_row.event_type<>p_event_type OR v_row.event_id<>p_event
        OR v_row.creator_key<>p_actor OR v_row.body<>btrim(p_text) THEN
      RAISE EXCEPTION 'Saved answer identity conflict' USING ERRCODE='PT409';
    END IF;
    v_replayed := true;
  ELSE
    IF (SELECT count(*) FROM public.event_messaging_saved_answer a
        WHERE a.tenant_id=p_tenant AND a.event_type=p_event_type AND a.event_id=p_event)>=200 THEN
      RAISE EXCEPTION 'Saved answer limit reached' USING ERRCODE='PT429';
    END IF;
    BEGIN
      INSERT INTO public.event_messaging_saved_answer(id,tenant_id,event_type,event_id,body,creator_key,creator_name)
        VALUES(p_id,p_tenant,p_event_type,p_event,btrim(p_text),p_actor,btrim(p_name)) RETURNING * INTO v_row;
    EXCEPTION WHEN unique_violation THEN
      -- A simultaneous request on a different event may have claimed this id.
      RAISE EXCEPTION 'Saved answer identity conflict' USING ERRCODE='PT409';
    END;
  END IF;
  v_answer := jsonb_build_object('id',v_row.id,'text',v_row.body,
    'createdBy',jsonb_build_object('name',v_row.creator_name),'createdAt',v_row.created_at);
  RETURN jsonb_build_object('answer',v_answer,'replayed',v_replayed);
END $$;
REVOKE ALL ON FUNCTION public.event_messaging_saved_answers(uuid,text,uuid,text,text,text,text,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.event_messaging_saved_answers(uuid,text,uuid,text,text,text,text,uuid) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
