-- Staff add named attendees to places reserved by an accepted Sales proposal.
-- Reuses the delegate invitation claim so capacity, legacy seat counters and
-- proposal value attribution behave exactly as purchaser/delegate registration.
-- Duplicate checks run under the event lock and return a result without writing.
BEGIN;
CREATE FUNCTION public.add_sales_allocation_attendee(
  p_tenant uuid, p_allocation uuid, p_command uuid, p_details jsonb,
  p_allow_name_match boolean, p_actor_kind text, p_actor_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $fn$
DECLARE a public.sales_commercial_allocation; e jsonb; t record; v_key text; v_inv public.sales_commercial_allocation_invitation;
  v_table text; v_email text; v_first text; v_last text; v_match jsonb; v_org uuid; v_hash text; v_inv_id uuid;
  booking jsonb; cols text; vals text; v_booking uuid; capacity jsonb; expired record;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service role required' USING ERRCODE='42501'; END IF;
  IF p_tenant IS NULL OR p_allocation IS NULL OR p_command IS NULL OR p_actor_id IS NULL
    OR p_actor_kind NOT IN ('tenant_user','member') OR jsonb_typeof(p_details) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid attendee request' USING ERRCODE='22023';
  END IF;
  v_first:=btrim(COALESCE(p_details->>'first_name',''));
  v_last:=btrim(COALESCE(p_details->>'last_name',''));
  v_email:=lower(btrim(COALESCE(p_details->>'email','')));
  IF v_first='' OR v_last='' OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    OR length(v_first)>200 OR length(v_last)>200 OR length(v_email)>254 THEN
    RAISE EXCEPTION 'Enter the attendee''s first name, last name and a valid email' USING ERRCODE='22023';
  END IF;
  SELECT * INTO a FROM public.sales_commercial_allocation WHERE tenant_id=p_tenant AND id=p_allocation;
  IF NOT FOUND THEN RAISE EXCEPTION 'Reservation not found' USING ERRCODE='P0002'; END IF;
  -- Shared lock order: event -> invitation rows -> ticket advisory lock.
  IF a.event_reference_kind='simple' THEN
    SELECT to_jsonb(x) INTO e FROM public.event x WHERE tenant_id=p_tenant AND id=a.event_id FOR UPDATE;
  ELSE
    SELECT to_jsonb(x) INTO e FROM public.complex_event x WHERE tenant_id=p_tenant AND id=a.event_id FOR UPDATE;
  END IF;
  IF e IS NULL THEN RAISE EXCEPTION 'The reserved event is unavailable' USING ERRCODE='22023'; END IF;
  v_key:='staff-attendee:'||p_command::text;
  SELECT * INTO v_inv FROM public.sales_commercial_allocation_invitation
    WHERE tenant_id=p_tenant AND allocation_id=p_allocation AND idempotency_key=v_key;
  IF FOUND THEN
    IF v_inv.delegate_email IS DISTINCT FROM v_email THEN
      RAISE EXCEPTION 'Retry details changed' USING ERRCODE='PT409';
    END IF;
    RETURN jsonb_build_object('status','added','bookingId',v_inv.booking_id,'replayed',true);
  END IF;
  v_table:=CASE WHEN a.event_reference_kind='complex' THEN 'complex_event_booking' ELSE 'booking' END;

  EXECUTE format('SELECT jsonb_build_object(''name'',btrim(concat_ws('' '',attendee_first_name,attendee_last_name)),
      ''email'',attendee_email,''ticket'',ticket_class_name) FROM public.%I
    WHERE tenant_id=$1 AND event_id=$2 AND status=''confirmed'' AND lower(btrim(attendee_email))=$3
    ORDER BY created_at LIMIT 1',v_table) INTO v_match USING p_tenant,a.event_id,v_email;
  IF v_match IS NOT NULL THEN RETURN jsonb_build_object('status','already_registered','existing',v_match); END IF;

  SELECT jsonb_build_object('name',btrim(concat_ws(' ',i.delegate_first_name,i.delegate_last_name)),'email',i.delegate_email)
    INTO v_match FROM public.sales_commercial_allocation_invitation i
    JOIN public.sales_commercial_allocation ia ON ia.tenant_id=i.tenant_id AND ia.id=i.allocation_id
    WHERE i.tenant_id=p_tenant AND ia.event_reference_kind=a.event_reference_kind AND ia.event_id=a.event_id
      AND i.delegate_email=v_email AND i.claimed_at IS NULL AND i.released_at IS NULL AND i.expires_at>now() LIMIT 1;
  IF v_match IS NOT NULL THEN RETURN jsonb_build_object('status','invited','existing',v_match); END IF;

  IF NOT COALESCE(p_allow_name_match,false) THEN
    EXECUTE format('SELECT jsonb_build_object(''name'',btrim(concat_ws('' '',attendee_first_name,attendee_last_name)),
        ''email'',attendee_email,''ticket'',ticket_class_name) FROM public.%I
      WHERE tenant_id=$1 AND event_id=$2 AND status=''confirmed''
        AND lower(btrim(attendee_first_name))=lower($3) AND lower(btrim(attendee_last_name))=lower($4)
      ORDER BY created_at LIMIT 1',v_table) INTO v_match USING p_tenant,a.event_id,v_first,v_last;
    IF v_match IS NOT NULL THEN RETURN jsonb_build_object('status','name_match','existing',v_match); END IF;
  END IF;

  -- Release expired invitations before the ticket lock, as reservation does.
  PERFORM id FROM public.sales_commercial_allocation_invitation
    WHERE tenant_id=p_tenant AND allocation_id=p_allocation AND claimed_at IS NULL AND released_at IS NULL
      AND expires_at<=now() ORDER BY id FOR UPDATE;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    CASE WHEN a.event_reference_kind='complex' THEN 'cx:' ELSE '' END||a.event_id::text||':'||a.ticket_type_id,0));
  FOR expired IN SELECT id FROM public.sales_commercial_allocation_invitation
    WHERE tenant_id=p_tenant AND allocation_id=p_allocation AND claimed_at IS NULL AND released_at IS NULL
      AND expires_at<=now() ORDER BY id
  LOOP
    UPDATE public.sales_commercial_allocation_invitation SET released_at=now() WHERE id=expired.id;
    INSERT INTO public.sales_commercial_allocation_movement(tenant_id,allocation_id,movement_kind,places,
      idempotency_key,actor_kind,actor_id,metadata)
    VALUES(p_tenant,p_allocation,'unreserved',1,'invite-expired:'||expired.id,'system',expired.id,
      jsonb_build_object('invitationId',expired.id));
  END LOOP;
  SELECT * INTO t FROM public.sales_commercial_allocation_totals WHERE allocation_id=p_allocation;
  IF t.named+t.reserved>=t.remaining THEN RETURN jsonb_build_object('status','full'); END IF;

  SELECT o.organization_id INTO v_org FROM public.sales_commercial_sale s
    JOIN public.opportunity o ON o.tenant_id=s.tenant_id AND o.id=s.opportunity_id
    WHERE s.tenant_id=p_tenant AND s.id=a.sale_id;
  v_hash:=encode(extensions.gen_random_bytes(32),'hex');
  INSERT INTO public.sales_commercial_allocation_invitation(tenant_id,allocation_id,manager_id,organization_id,
    token_hash,delegate_email,delegate_first_name,delegate_last_name,expires_at,idempotency_key,actor_kind,actor_id)
  VALUES(p_tenant,p_allocation,NULL,v_org,decode(v_hash,'hex'),v_email,v_first,v_last,now()+interval '1 hour',
    v_key,p_actor_kind,p_actor_id) RETURNING id INTO v_inv_id;
  INSERT INTO public.sales_commercial_allocation_movement(tenant_id,allocation_id,movement_kind,places,
    idempotency_key,actor_kind,actor_id,metadata)
  VALUES(p_tenant,p_allocation,'reserved',1,v_key,p_actor_kind,p_actor_id,
    jsonb_build_object('invitationId',v_inv_id,'source','staff_attendee'));

  booking:=jsonb_build_object('id',extensions.gen_random_uuid(),'tenant_id',p_tenant,'event_id',a.event_id,
    'organization_id',v_org,'member_id',NULL,'status','confirmed','payment_method','free','payment_status','paid',
    'attendee_first_name',v_first,'attendee_last_name',v_last,'attendee_email',v_email,
    'attendee_phone',NULLIF(btrim(COALESCE(p_details->>'phone','')),''),
    'attendee_job_title',NULLIF(btrim(COALESCE(p_details->>'job_title','')),''),
    'guest_organisation_name',NULLIF(btrim(COALESCE(p_details->>'organization','')),''),
    'attendee_organization',NULLIF(btrim(COALESCE(p_details->>'organization','')),''),
    'ticket_class_id',a.ticket_type_id,
    'ticket_class_name',COALESCE(a.ticket_snapshot->>'ticket_name',a.ticket_snapshot->>'name','Ticket'),
    'ticket_price',0,'total_cost',0,'voucher_amount',0,'training_fund_amount',0,'account_amount',0,
    'is_guest_booking',true,'is_one_off_event',true,'booking_reference','PR-'||extensions.gen_random_uuid()::text,
    'check_in_token',encode(extensions.gen_random_bytes(24),'hex'),'created_at',clock_timestamp());
  SELECT string_agg(format('%I',key),','),string_agg(format('(x.r).%I',key),',') INTO cols,vals
    FROM jsonb_object_keys(booking) key WHERE EXISTS(SELECT 1 FROM information_schema.columns c
      WHERE c.table_schema='public' AND c.table_name=v_table AND c.column_name=key);
  EXECUTE format('INSERT INTO public.%I (%s) SELECT %s FROM
    (SELECT jsonb_populate_record(NULL::public.%I,$1) r) x RETURNING id',v_table,cols,vals,v_table)
    INTO v_booking USING booking;
  PERFORM public.claim_sales_allocation_invitation_with_event_seat(v_hash,a.event_reference_kind,v_booking);
  capacity:=public.sales_capacity_state(a.event_reference_kind,a.event_id,a.ticket_type_id);
  IF (capacity->>'ok')::boolean IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Ticket capacity unavailable' USING ERRCODE='23514';
  END IF;
  RETURN jsonb_build_object('status','added','bookingId',v_booking,'replayed',false);
END $fn$;
REVOKE ALL ON FUNCTION public.add_sales_allocation_attendee(uuid,uuid,uuid,jsonb,boolean,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.add_sales_allocation_attendee(uuid,uuid,uuid,jsonb,boolean,text,uuid) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
