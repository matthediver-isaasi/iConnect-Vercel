-- One immutable booking per ticket entitlement, not one booking per person/event.
-- Does not finalize orders, rewrite existing bookings, merge people or issue access.
-- Install only in a coordinated release: recovery workers can retry payable orders
-- as soon as the former event/email constraint is removed.
BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE public.complex_event_booking IN SHARE ROW EXCLUSIVE MODE;

DO $guard$
BEGIN
  IF to_regclass('public.idx_ceb_event_email_unique') IS NULL
    OR to_regclass('public.idx_ceb_event_ticket_email_unique') IS NOT NULL THEN
    RAISE EXCEPTION 'Unexpected complex booking identity installation state; inspect before applying';
  END IF;
  IF pg_get_indexdef('public.idx_ceb_event_email_unique'::regclass) IS DISTINCT FROM
    'CREATE UNIQUE INDEX idx_ceb_event_email_unique ON public.complex_event_booking USING btree (tenant_id, event_id, lower(attendee_email)) WHERE (status = ANY (ARRAY[''confirmed''::text, ''pending''::text]))' THEN
    RAISE EXCEPTION 'Complex booking identity index changed; review migration against current schema';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.complex_event_booking a
    JOIN public.complex_event_booking b ON b.tenant_id=a.tenant_id AND b.event_id=a.event_id AND b.id>a.id
      AND lower(btrim(b.attendee_email))=lower(btrim(a.attendee_email))
    WHERE a.status IN ('confirmed','pending') AND b.status IN ('confirmed','pending')
      AND (NULLIF(btrim(a.ticket_class_id),'') IS NULL OR NULLIF(btrim(b.ticket_class_id),'') IS NULL)
  ) THEN
    RAISE EXCEPTION 'Legacy complex booking identity collisions require explicit review; no rows changed';
  END IF;
END $guard$;

-- Build before removing the old guard. Whitespace-normalized legacy collisions
-- abort the entire migration; they are never silently merged or discarded.
CREATE UNIQUE INDEX idx_ceb_event_ticket_email_unique
  ON public.complex_event_booking
  (tenant_id, event_id, lower(btrim(attendee_email)), (NULLIF(btrim(ticket_class_id), '')))
  NULLS NOT DISTINCT WHERE status IN ('confirmed', 'pending');

CREATE FUNCTION public.guard_complex_event_ticket_identity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $fn$
DECLARE lock_key bigint;
BEGIN
  -- A repeatable snapshot cannot observe a legacy-vs-typed writer that committed
  -- while this trigger waited for its lock. Do not accept a stale absence check.
  IF current_setting('transaction_isolation') NOT IN ('read committed','read uncommitted') THEN
    RAISE EXCEPTION 'Complex booking writes require read committed isolation' USING ERRCODE='PT409';
  END IF;
  -- All writers (including generic entity writes, imports, transfers and admin
  -- corrections) serialize legacy-vs-typed checks on this person/event.
  -- Sort OLD and NEW keys so re-parenting cannot evade or invert the lock.
  FOR lock_key IN
    SELECT DISTINCT k FROM unnest(ARRAY[
      hashtextextended(jsonb_build_array(NEW.tenant_id,NEW.event_id,lower(btrim(NEW.attendee_email)))::text, 720118),
      CASE WHEN TG_OP='UPDATE' THEN
        hashtextextended(jsonb_build_array(OLD.tenant_id,OLD.event_id,lower(btrim(OLD.attendee_email)))::text, 720118)
      END
    ]) k WHERE k IS NOT NULL ORDER BY k
  LOOP
    PERFORM pg_advisory_xact_lock(lock_key);
  END LOOP;
  IF NEW.status IN ('confirmed','pending') AND EXISTS (
    SELECT 1 FROM public.complex_event_booking b
    WHERE b.tenant_id=NEW.tenant_id AND b.event_id=NEW.event_id AND b.id<>NEW.id
      AND lower(btrim(b.attendee_email))=lower(btrim(NEW.attendee_email))
      AND b.status IN ('confirmed','pending')
      AND (NULLIF(btrim(b.ticket_class_id),'') IS NULL OR NULLIF(btrim(NEW.ticket_class_id),'') IS NULL
        OR btrim(b.ticket_class_id)=btrim(NEW.ticket_class_id))
  ) THEN
    RAISE EXCEPTION 'COMPLEX_TICKET_ALREADY_REGISTERED'
      USING ERRCODE='23505', CONSTRAINT='idx_ceb_event_ticket_email_unique';
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.guard_complex_event_ticket_identity() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER complex_event_ticket_identity_guard
  BEFORE INSERT OR UPDATE ON public.complex_event_booking
  FOR EACH ROW EXECUTE FUNCTION public.guard_complex_event_ticket_identity();
DROP INDEX public.idx_ceb_event_email_unique;

-- Sales roster/staff registration has earlier event-wide duplicate checks.
-- Keep the original simple-event branch and every financial/capacity statement.
-- Exact anchors fail closed if those functions have evolved. CREATE OR REPLACE
-- preserves existing owner and grants; no historical migration is replayed.
DO $sales$
DECLARE patch record; target regprocedure; definition text;
BEGIN
  FOR patch IN SELECT * FROM (VALUES
    ('public.save_sales_purchaser_slot(uuid,text,uuid,uuid,integer,uuid,jsonb,boolean,text,jsonb)',
      $old$EXECUTE format('SELECT id FROM public.%I WHERE tenant_id=$1 AND event_id=$2 AND status=''confirmed''
      AND lower(attendee_email)=lower($3) AND ($4 IS NULL OR id<>$4) LIMIT 1',v_booking_table)
      INTO booked USING p_tenant,a.event_id,p_details->>'email',s.booking_id;$old$,
      $new$IF a.event_reference_kind='complex' THEN
      SELECT b.id INTO booked FROM public.complex_event_booking b
        WHERE b.tenant_id=p_tenant AND b.event_id=a.event_id AND b.status IN ('confirmed','pending')
          AND lower(btrim(b.attendee_email))=lower(btrim(p_details->>'email'))
          AND (s.booking_id IS NULL OR b.id<>s.booking_id)
          AND (NULLIF(btrim(b.ticket_class_id),'') IS NULL OR NULLIF(btrim(a.ticket_type_id),'') IS NULL
            OR btrim(b.ticket_class_id)=btrim(a.ticket_type_id)) LIMIT 1;
    ELSE
      EXECUTE format('SELECT id FROM public.%I WHERE tenant_id=$1 AND event_id=$2 AND status=''confirmed''
      AND lower(attendee_email)=lower($3) AND ($4 IS NULL OR id<>$4) LIMIT 1',v_booking_table)
      INTO booked USING p_tenant,a.event_id,p_details->>'email',s.booking_id;
    END IF;$new$),
    ('public.add_sales_allocation_attendee(uuid,uuid,uuid,jsonb,boolean,text,uuid)',
      $old$EXECUTE format('SELECT jsonb_build_object(''name'',btrim(concat_ws('' '',attendee_first_name,attendee_last_name)),
      ''email'',attendee_email,''ticket'',ticket_class_name) FROM public.%I
    WHERE tenant_id=$1 AND event_id=$2 AND status=''confirmed'' AND lower(btrim(attendee_email))=$3
    ORDER BY created_at LIMIT 1',v_table) INTO v_match USING p_tenant,a.event_id,v_email;$old$,
      $new$IF a.event_reference_kind='complex' THEN
    SELECT jsonb_build_object('name',btrim(concat_ws(' ',b.attendee_first_name,b.attendee_last_name)),
      'email',b.attendee_email,'ticket',b.ticket_class_name) INTO v_match
      FROM public.complex_event_booking b
      WHERE b.tenant_id=p_tenant AND b.event_id=a.event_id AND b.status IN ('confirmed','pending')
        AND lower(btrim(b.attendee_email))=v_email
        AND (NULLIF(btrim(b.ticket_class_id),'') IS NULL OR NULLIF(btrim(a.ticket_type_id),'') IS NULL
          OR btrim(b.ticket_class_id)=btrim(a.ticket_type_id)) ORDER BY b.created_at LIMIT 1;
  ELSE
    EXECUTE format('SELECT jsonb_build_object(''name'',btrim(concat_ws('' '',attendee_first_name,attendee_last_name)),
      ''email'',attendee_email,''ticket'',ticket_class_name) FROM public.%I
    WHERE tenant_id=$1 AND event_id=$2 AND status=''confirmed'' AND lower(btrim(attendee_email))=$3
    ORDER BY created_at LIMIT 1',v_table) INTO v_match USING p_tenant,a.event_id,v_email;
  END IF;$new$),
    ('public.add_sales_allocation_attendee(uuid,uuid,uuid,jsonb,boolean,text,uuid)',
      $old$AND ia.event_id=a.event_id
      AND i.delegate_email=v_email$old$,
      $new$AND ia.event_id=a.event_id
      AND (a.event_reference_kind<>'complex' OR ia.ticket_type_id=a.ticket_type_id)
      AND i.delegate_email=v_email$new$),
    ('public.add_sales_allocation_attendee(uuid,uuid,uuid,jsonb,boolean,text,uuid)',
      $old$EXECUTE format('SELECT jsonb_build_object(''name'',btrim(concat_ws('' '',attendee_first_name,attendee_last_name)),
        ''email'',attendee_email,''ticket'',ticket_class_name) FROM public.%I
      WHERE tenant_id=$1 AND event_id=$2 AND status=''confirmed''
        AND lower(btrim(attendee_first_name))=lower($3) AND lower(btrim(attendee_last_name))=lower($4)
      ORDER BY created_at LIMIT 1',v_table) INTO v_match USING p_tenant,a.event_id,v_first,v_last;$old$,
      $new$IF a.event_reference_kind='complex' THEN
      SELECT jsonb_build_object('name',btrim(concat_ws(' ',b.attendee_first_name,b.attendee_last_name)),
        'email',b.attendee_email,'ticket',b.ticket_class_name) INTO v_match
        FROM public.complex_event_booking b
        WHERE b.tenant_id=p_tenant AND b.event_id=a.event_id AND b.status IN ('confirmed','pending')
          AND lower(btrim(b.attendee_first_name))=lower(v_first) AND lower(btrim(b.attendee_last_name))=lower(v_last)
          AND (NULLIF(btrim(b.ticket_class_id),'') IS NULL OR NULLIF(btrim(a.ticket_type_id),'') IS NULL
            OR btrim(b.ticket_class_id)=btrim(a.ticket_type_id)) ORDER BY b.created_at LIMIT 1;
    ELSE
      EXECUTE format('SELECT jsonb_build_object(''name'',btrim(concat_ws('' '',attendee_first_name,attendee_last_name)),
        ''email'',attendee_email,''ticket'',ticket_class_name) FROM public.%I
      WHERE tenant_id=$1 AND event_id=$2 AND status=''confirmed''
        AND lower(btrim(attendee_first_name))=lower($3) AND lower(btrim(attendee_last_name))=lower($4)
      ORDER BY created_at LIMIT 1',v_table) INTO v_match USING p_tenant,a.event_id,v_first,v_last;
    END IF;$new$)
  ) AS x(signature, before_text, after_text)
  LOOP
    target:=to_regprocedure(patch.signature);
    IF target IS NULL THEN CONTINUE; END IF;
    definition:=pg_get_functiondef(target);
    IF strpos(definition,patch.before_text)=0 OR
      strpos(substr(definition,strpos(definition,patch.before_text)+length(patch.before_text)),patch.before_text)>0 THEN
      RAISE EXCEPTION 'Sales booking identity function drift: %',patch.signature;
    END IF;
    EXECUTE replace(definition,patch.before_text,patch.after_text);
  END LOOP;
END $sales$;
COMMIT;
