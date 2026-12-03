BEGIN;
-- Public guests may join a waiting list for tickets that guests could book.
-- They have no member owner; a hashed, single-purpose removal token is their
-- only management credential. Member and guest-import rows are unchanged.
ALTER TABLE public.event_waiting_registration
  ADD COLUMN guest_email text,
  ADD COLUMN removal_token_hash text,
  ADD COLUMN removal_token_expires_at timestamptz,
  ADD COLUMN removal_token_used_at timestamptz,
  ADD COLUMN confirmation_sent_at timestamptz,
  ADD COLUMN confirmation_lease_until timestamptz;
ALTER TABLE public.event_waiting_registration DROP CONSTRAINT waiting_registration_source_check;
ALTER TABLE public.event_waiting_registration ADD CONSTRAINT waiting_registration_source_check CHECK (
  (registration_source='member' AND booker_member_id IS NOT NULL AND import_provenance IS NULL
    AND guest_email IS NULL AND removal_token_hash IS NULL)
  OR (registration_source='guest_import' AND booker_member_id IS NULL
    AND import_provenance IS NOT NULL
    AND jsonb_typeof(import_provenance)='object'
    AND import_provenance ?& ARRAY['source_booking_id','source_sha256','actor']
    AND guest_email IS NULL AND removal_token_hash IS NULL)
  OR (registration_source='guest_self' AND booker_member_id IS NULL AND import_provenance IS NULL
    AND guest_email IS NOT NULL AND guest_email=lower(trim(guest_email))
    AND removal_token_hash ~ '^[0-9a-f]{64}$' AND removal_token_expires_at IS NOT NULL)
);
CREATE UNIQUE INDEX event_waiting_guest_self_key ON public.event_waiting_registration
  (tenant_id,idempotency_key) WHERE registration_source='guest_self';
CREATE UNIQUE INDEX event_waiting_removal_token ON public.event_waiting_registration
  (removal_token_hash) WHERE removal_token_hash IS NOT NULL;

-- Guest self-service entries never claim a member identity.
CREATE OR REPLACE FUNCTION public.guard_waiting_entry_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE parent public.event_waiting_registration;
BEGIN
  SELECT * INTO parent FROM public.event_waiting_registration WHERE id=NEW.registration_id;
  IF NOT FOUND OR ROW(NEW.tenant_id,NEW.event_id,NEW.event_kind,NEW.booker_member_id)
    IS DISTINCT FROM ROW(parent.tenant_id,parent.event_id,parent.event_kind,parent.booker_member_id)
    OR (parent.registration_source IN ('guest_import','guest_self') AND NEW.member_id IS NOT NULL)
    OR (parent.registration_source='guest_self' AND lower(trim(NEW.email)) IS DISTINCT FROM parent.guest_email) THEN
    RAISE EXCEPTION 'Waiting entry owner does not match registration';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.create_guest_event_waiting_registration(
  p_tenant_id uuid, p_event_id uuid, p_event_kind text, p_idempotency_key uuid, p_request_hash text,
  p_entry jsonb, p_removal_token_hash text, p_removal_expires_at timestamptz
) RETURNS TABLE(registration_id uuid, confirmation text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE existing event_waiting_registration; v_event jsonb; v_id uuid; v_email text;
BEGIN
  v_email:=lower(trim(p_entry->>'email'));
  IF p_tenant_id IS NULL OR p_event_id IS NULL OR p_idempotency_key IS NULL
    OR p_event_kind IS NULL OR p_event_kind NOT IN ('simple','complex')
    OR nullif(p_request_hash,'') IS NULL OR jsonb_typeof(p_entry) IS DISTINCT FROM 'object'
    OR coalesce(v_email,'') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    OR nullif(trim(p_entry->>'first_name'),'') IS NULL OR nullif(trim(p_entry->>'last_name'),'') IS NULL
    OR coalesce(p_removal_token_hash,'') !~ '^[0-9a-f]{64}$'
    OR p_removal_expires_at IS NULL OR p_removal_expires_at <= now() THEN
    RAISE EXCEPTION 'Invalid guest waiting list registration';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_tenant_id::text||':waiting-guest:'||p_idempotency_key::text,0));
  SELECT * INTO existing FROM event_waiting_registration r WHERE r.tenant_id=p_tenant_id
    AND r.registration_source='guest_self' AND r.idempotency_key=p_idempotency_key FOR UPDATE;
  IF FOUND THEN
    IF existing.request_hash IS DISTINCT FROM p_request_hash THEN
      RAISE EXCEPTION 'Registration retry differs from original';
    END IF;
    -- Only one request at a time may deliver a link. A retry rotates the
    -- token only once no earlier delivery is confirmed or still in flight, so
    -- it can never invalidate a link that another request is sending.
    IF existing.confirmation_sent_at IS NOT NULL OR existing.removal_token_used_at IS NOT NULL THEN
      RETURN QUERY SELECT existing.id, 'already_sent'::text;
    ELSIF existing.confirmation_lease_until > now() THEN
      RETURN QUERY SELECT existing.id, 'pending'::text;
    ELSE
      UPDATE event_waiting_registration SET removal_token_hash=p_removal_token_hash,
        removal_token_expires_at=p_removal_expires_at, confirmation_lease_until=now()+interval '5 minutes'
        WHERE id=existing.id;
      RETURN QUERY SELECT existing.id, 'send'::text;
    END IF;
    RETURN;
  END IF;
  IF p_event_kind='simple' THEN
    SELECT to_jsonb(e) INTO v_event FROM event e WHERE id=p_event_id AND tenant_id=p_tenant_id FOR SHARE;
  ELSE
    SELECT to_jsonb(e) INTO v_event FROM complex_event e WHERE id=p_event_id AND tenant_id=p_tenant_id FOR SHARE;
  END IF;
  IF v_event IS NULL OR (v_event->>'waiting_list_enabled')::boolean IS NOT TRUE
    OR coalesce(v_event->>'status','') NOT IN ('published','tbc','immediate')
    OR coalesce(v_event->>'event_state','') IN ('cancelled','cancelling','closed','completed')
    OR (nullif(v_event->>'registration_closes_at','') IS NOT NULL
        AND (v_event->>'registration_closes_at')::timestamptz <= now()) THEN
    RAISE EXCEPTION 'Waiting list is not accepting registrations';
  END IF;
  IF nullif(v_event->>'member_group_id','') IS NOT NULL
    AND (v_event->>'group_event_public')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'Group membership is required';
  END IF;
  INSERT INTO event_waiting_registration(tenant_id,event_id,event_kind,booker_member_id,idempotency_key,request_hash,
    registration_source,guest_email,removal_token_hash,removal_token_expires_at,confirmation_lease_until)
  VALUES(p_tenant_id,p_event_id,p_event_kind,NULL,p_idempotency_key,p_request_hash,
    'guest_self',v_email,p_removal_token_hash,p_removal_expires_at,now()+interval '5 minutes')
  RETURNING id INTO v_id;
  INSERT INTO event_waiting_entry(registration_id,tenant_id,event_id,event_kind,booker_member_id,member_id,
    first_name,last_name,email,job_title,ticket_class_id,ticket_name,advertised_price,currency,session_ids,attendee_details,
    event_title,event_start_date,event_end_date,event_location)
  VALUES(v_id,p_tenant_id,p_event_id,p_event_kind,NULL,NULL,
    trim(p_entry->>'first_name'),trim(p_entry->>'last_name'),v_email,nullif(trim(p_entry->>'job_title'),''),
    p_entry->>'ticket_class_id',p_entry->>'ticket_name',(p_entry->>'advertised_price')::numeric,p_entry->>'currency',
    coalesce(p_entry->'session_ids','[]'),coalesce(p_entry->'attendee_details','{}'),
    v_event->>'title',v_event->>'start_date',v_event->>'end_date',v_event->>'location');
  RETURN QUERY SELECT v_id, 'send'::text;
END $$;

-- Token reads/withdrawals are tenant-bound; unknown and wrong-tenant tokens
-- are indistinguishable. States: active, withdrawn, expired, invalid.
CREATE FUNCTION public.read_guest_event_waiting_entry(p_tenant_id uuid, p_token_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r event_waiting_registration; e event_waiting_entry;
BEGIN
  IF p_tenant_id IS NULL OR coalesce(p_token_hash,'') !~ '^[0-9a-f]{64}$' THEN RETURN jsonb_build_object('state','invalid'); END IF;
  SELECT * INTO r FROM event_waiting_registration WHERE tenant_id=p_tenant_id
    AND registration_source='guest_self' AND removal_token_hash=p_token_hash;
  IF NOT FOUND THEN RETURN jsonb_build_object('state','invalid'); END IF;
  SELECT * INTO e FROM event_waiting_entry WHERE event_waiting_entry.registration_id=r.id ORDER BY created_at, id LIMIT 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('state','invalid'); END IF;
  RETURN jsonb_build_object(
    'state', CASE WHEN r.removal_token_used_at IS NOT NULL OR e.status='withdrawn' THEN 'withdrawn'
      WHEN r.removal_token_expires_at <= now() THEN 'expired' ELSE 'active' END,
    'entry', jsonb_build_object('event_id',e.event_id,'event_kind',e.event_kind,'event_title',e.event_title,
      'event_start_date',e.event_start_date,'event_end_date',e.event_end_date,'event_location',e.event_location,
      'ticket_name',e.ticket_name,'first_name',e.first_name));
END $$;

CREATE FUNCTION public.withdraw_guest_event_waiting_entry(p_tenant_id uuid, p_token_hash text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r event_waiting_registration; v_count integer;
BEGIN
  IF p_tenant_id IS NULL OR coalesce(p_token_hash,'') !~ '^[0-9a-f]{64}$' THEN RETURN 'invalid'; END IF;
  SELECT * INTO r FROM event_waiting_registration WHERE tenant_id=p_tenant_id
    AND registration_source='guest_self' AND removal_token_hash=p_token_hash FOR UPDATE;
  IF NOT FOUND THEN RETURN 'invalid'; END IF;
  IF r.removal_token_used_at IS NOT NULL THEN RETURN 'withdrawn'; END IF;
  IF r.removal_token_expires_at <= now() THEN RETURN 'expired'; END IF;
  UPDATE event_waiting_entry SET status='withdrawn',withdrawn_at=now(),withdrawn_by=NULL
    WHERE tenant_id=p_tenant_id AND event_waiting_entry.registration_id=r.id AND status='active';
  GET DIAGNOSTICS v_count=ROW_COUNT;
  UPDATE event_waiting_registration SET removal_token_used_at=now() WHERE id=r.id;
  RETURN CASE WHEN v_count>0 THEN 'removed' ELSE 'withdrawn' END;
END $$;

CREATE FUNCTION public.mark_guest_waiting_confirmation_sent(p_tenant_id uuid, p_registration_id uuid, p_token_hash text)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=public,pg_temp AS $$
  -- Only the link actually sent is recorded; a concurrent rotation stays unsent.
  WITH updated AS (UPDATE event_waiting_registration SET confirmation_sent_at=now(),confirmation_lease_until=NULL
    WHERE tenant_id=p_tenant_id AND id=p_registration_id AND registration_source='guest_self'
      AND removal_token_hash=p_token_hash AND confirmation_sent_at IS NULL RETURNING 1)
  SELECT EXISTS(SELECT 1 FROM updated);
$$;

-- A failed send releases its own lease so a retry may issue a new link.
CREATE FUNCTION public.release_guest_waiting_confirmation(p_tenant_id uuid, p_registration_id uuid, p_token_hash text)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=public,pg_temp AS $$
  WITH updated AS (UPDATE event_waiting_registration SET confirmation_lease_until=NULL
    WHERE tenant_id=p_tenant_id AND id=p_registration_id AND registration_source='guest_self'
      AND removal_token_hash=p_token_hash AND confirmation_sent_at IS NULL RETURNING 1)
  SELECT EXISTS(SELECT 1 FROM updated);
$$;

REVOKE ALL ON FUNCTION public.create_guest_event_waiting_registration(uuid,uuid,text,uuid,text,jsonb,text,timestamptz),
  public.read_guest_event_waiting_entry(uuid,text), public.withdraw_guest_event_waiting_entry(uuid,text),
  public.mark_guest_waiting_confirmation_sent(uuid,uuid,text),
  public.release_guest_waiting_confirmation(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_guest_event_waiting_registration(uuid,uuid,text,uuid,text,jsonb,text,timestamptz),
  public.read_guest_event_waiting_entry(uuid,text), public.withdraw_guest_event_waiting_entry(uuid,text),
  public.mark_guest_waiting_confirmation_sent(uuid,uuid,text),
  public.release_guest_waiting_confirmation(uuid,uuid,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
