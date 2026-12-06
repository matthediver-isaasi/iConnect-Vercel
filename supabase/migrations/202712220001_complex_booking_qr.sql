-- One immutable ticket identity; arrival and session attendance are independent.
-- Owner approval required before installation. No backfill and no token rotation.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SELECT pg_advisory_xact_lock(hashtext('complex_booking_qr_v1'));

CREATE TABLE public.complex_event_booking_checkin (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL UNIQUE REFERENCES public.complex_event_booking(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL,
  complex_event_id uuid NOT NULL,
  token text NOT NULL UNIQUE CHECK (token ~ '^[0-9a-f]{48}$'),
  checked_in_at timestamptz,
  checked_in_by text,
  check_in_reversed_at timestamptz,
  check_in_reversed_by text,
  check_in_reversal_reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX complex_booking_checkin_event_idx
  ON public.complex_event_booking_checkin(tenant_id, complex_event_id, booking_id);
ALTER TABLE public.complex_event_booking_checkin ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.complex_event_booking_checkin FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.complex_event_booking_checkin TO service_role;

CREATE FUNCTION public.complex_booking_qr_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP='UPDATE' AND (NEW.id,NEW.booking_id,NEW.tenant_id,NEW.complex_event_id,NEW.token,NEW.created_at)
    IS DISTINCT FROM (OLD.id,OLD.booking_id,OLD.tenant_id,OLD.complex_event_id,OLD.token,OLD.created_at) THEN
    RAISE EXCEPTION 'Ticket identity is immutable' USING ERRCODE='23514';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.complex_event_booking b WHERE b.id=NEW.booking_id
    AND b.tenant_id=NEW.tenant_id AND b.event_id=NEW.complex_event_id) THEN
    RAISE EXCEPTION 'Ticket scope mismatch' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER complex_booking_qr_guard BEFORE INSERT OR UPDATE ON public.complex_event_booking_checkin
  FOR EACH ROW EXECUTE FUNCTION public.complex_booking_qr_guard();

CREATE FUNCTION public.complex_booking_qr_prepare(p_tenant uuid,p_booking uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE b public.complex_event_booking%ROWTYPE; e public.complex_event%ROWTYPE; v_token text;
BEGIN
  SELECT * INTO b FROM public.complex_event_booking WHERE id=p_booking AND tenant_id=p_tenant FOR UPDATE;
  IF NOT FOUND OR b.status IS DISTINCT FROM 'confirmed' THEN
    RAISE EXCEPTION 'Confirmed ticket not found' USING ERRCODE='P0002';
  END IF;
  SELECT * INTO e FROM public.complex_event WHERE id=b.event_id AND tenant_id=p_tenant FOR SHARE;
  IF NOT FOUND OR coalesce(e.is_online,false) OR e.qr_on_confirmation IS FALSE THEN
    RAISE EXCEPTION 'Ticket QR is unavailable' USING ERRCODE='PT409';
  END IF;
  INSERT INTO public.complex_event_booking_checkin(booking_id,tenant_id,complex_event_id,token)
    VALUES(b.id,p_tenant,b.event_id,encode(extensions.gen_random_bytes(24),'hex'))
    ON CONFLICT(booking_id) DO NOTHING;
  SELECT token INTO STRICT v_token FROM public.complex_event_booking_checkin
    WHERE booking_id=b.id AND tenant_id=p_tenant AND complex_event_id=b.event_id;
  RETURN v_token;
END $$;

-- A service-only defence at the write boundary. The application projects scope
-- using shared/complexTicketSessionScope.js; parity is covered by the SQL tests.
-- Row/table SHARE locks keep ticket/day/track changes from racing admission.
CREATE FUNCTION public.complex_booking_qr_attendance(
  p_tenant uuid,p_event uuid,p_token text,p_mode text,p_session uuid,
  p_actor text,p_operation text DEFAULT 'mark',p_reason text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_booking uuid; v_legacy_session uuid; b public.complex_event_booking%ROWTYPE;
  e public.complex_event%ROWTYPE; s public.complex_event_session%ROWTYPE;
  t public.complex_event_ticket_class%ROWTYPE; a public.complex_event_booking_checkin%ROWTYPE;
  c public.complex_event_session_checkin%ROWTYPE; v_links text[]; v_selected text[];
  v_now timestamptz := clock_timestamp(); v_already boolean; v_tz text; v_changed integer;
BEGIN
  IF p_mode IS NULL OR p_mode NOT IN ('arrival','session') OR p_operation IS NULL
    OR p_operation NOT IN ('mark','undo') OR
    (p_mode='session' AND p_session IS NULL) OR (p_mode='arrival' AND p_session IS NOT NULL)
    OR p_actor IS NULL OR p_actor !~ '^(tenant_user|member):[A-Za-z0-9][A-Za-z0-9_-]{0,127}$'
    OR (p_operation='undo' AND nullif(btrim(p_reason),'') IS NULL) THEN
    RAISE EXCEPTION 'Explicit valid scan context is required' USING ERRCODE='22023';
  END IF;
  SELECT booking_id INTO v_booking FROM public.complex_event_booking_checkin
    WHERE token=p_token AND tenant_id=p_tenant AND complex_event_id=p_event;
  IF v_booking IS NULL THEN
    SELECT booking_id,session_id INTO v_booking,v_legacy_session FROM public.complex_event_session_checkin
      WHERE token=p_token AND tenant_id=p_tenant AND complex_event_id=p_event;
    IF v_legacy_session IS NOT NULL AND p_mode='session' AND v_legacy_session<>p_session THEN
      RAISE EXCEPTION 'This legacy code belongs to another session' USING ERRCODE='PT409';
    END IF;
  END IF;
  SELECT * INTO b FROM public.complex_event_booking
    WHERE id=v_booking AND tenant_id=p_tenant AND event_id=p_event FOR UPDATE;
  IF NOT FOUND OR b.status IS DISTINCT FROM 'confirmed' THEN
    RAISE EXCEPTION 'Confirmed ticket not found' USING ERRCODE='P0002';
  END IF;
  SELECT * INTO e FROM public.complex_event WHERE id=p_event AND tenant_id=p_tenant FOR SHARE;
  IF NOT FOUND OR coalesce(e.is_online,false) THEN
    RAISE EXCEPTION 'In-person event not found' USING ERRCODE='P0002';
  END IF;
  IF p_mode='session' THEN
    LOCK TABLE public.complex_event_session_track IN SHARE MODE;
    SELECT * INTO s FROM public.complex_event_session
      WHERE id=p_session AND tenant_id=p_tenant AND complex_event_id=p_event FOR SHARE;
    IF NOT FOUND OR coalesce(s.is_online,false) THEN
      RAISE EXCEPTION 'In-person session not found' USING ERRCODE='P0002';
    END IF;
    IF b.ticket_class_id IS NOT NULL AND p_operation='mark' THEN
      IF b.ticket_class_id::text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'Ticket class unavailable' USING ERRCODE='PT409';
      END IF;
      SELECT * INTO t FROM public.complex_event_ticket_class
        WHERE id=b.ticket_class_id::uuid AND tenant_id=p_tenant AND complex_event_id=p_event FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Ticket class unavailable' USING ERRCODE='PT409'; END IF;
      SELECT coalesce(array_agg(DISTINCT id),ARRAY[]::text[]) INTO v_links FROM (
        SELECT s.complex_event_track_id::text id WHERE s.complex_event_track_id IS NOT NULL
        UNION
        SELECT j.complex_event_track_id::text FROM public.complex_event_session_track j
          WHERE j.complex_event_session_id=s.id
      ) q;
      SELECT coalesce(array_agg(value),ARRAY[]::text[]) INTO v_selected
        FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(to_jsonb(t)->'linked_track_ids')='array'
          THEN to_jsonb(t)->'linked_track_ids' ELSE '[]'::jsonb END);
      IF NOT coalesce(t.all_tracks,false) AND
        (cardinality(v_selected)=0 OR (cardinality(v_links)>0 AND NOT v_links && v_selected)) THEN
        RAISE EXCEPTION 'Ticket does not cover this session track' USING ERRCODE='PT409';
      END IF;
      IF t.all_days IS FALSE THEN
        v_tz:=coalesce(nullif(e.timezone,''),'Europe/London');
        IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name=v_tz) THEN v_tz:='Europe/London'; END IF;
        IF s.start_time IS NULL OR NOT coalesce(t.valid_days,'[]'::jsonb) ?
          to_char(s.start_time::timestamptz AT TIME ZONE v_tz,'YYYY-MM-DD') THEN
          RAISE EXCEPTION 'Ticket does not cover this session day' USING ERRCODE='PT409';
        END IF;
      END IF;
    END IF;
  END IF;
  -- Preserve issued codes if QR-on-confirmation is subsequently disabled.
  -- This toggle controls display/preparation, not the validity of printed badges.
  INSERT INTO public.complex_event_booking_checkin(booking_id,tenant_id,complex_event_id,token)
    VALUES(b.id,p_tenant,p_event,encode(extensions.gen_random_bytes(24),'hex'))
    ON CONFLICT(booking_id) DO NOTHING;
  SELECT * INTO STRICT a FROM public.complex_event_booking_checkin WHERE booking_id=b.id;
  IF p_mode='arrival' THEN
    v_already:=a.checked_in_at IS NOT NULL;
    IF p_operation='mark' AND NOT v_already THEN
      UPDATE public.complex_event_booking_checkin SET checked_in_at=v_now,checked_in_by=p_actor WHERE booking_id=b.id;
    ELSIF p_operation='undo' THEN
      UPDATE public.complex_event_booking_checkin SET checked_in_at=NULL,checked_in_by=NULL,
        check_in_reversed_at=v_now,check_in_reversed_by=p_actor,check_in_reversal_reason=p_reason WHERE booking_id=b.id;
    END IF;
  ELSE
    SELECT * INTO c FROM public.complex_event_session_checkin
      WHERE tenant_id=p_tenant AND complex_event_id=p_event AND booking_id=b.id AND session_id=p_session FOR UPDATE;
    v_already:=c.checked_in_at IS NOT NULL;
    IF p_operation='mark' THEN
      INSERT INTO public.complex_event_session_checkin(tenant_id,complex_event_id,booking_id,session_id,token,checked_in_at,checked_in_by)
        VALUES(p_tenant,p_event,b.id,p_session,encode(extensions.gen_random_bytes(24),'hex'),v_now,p_actor)
        ON CONFLICT(booking_id,session_id) DO UPDATE
          SET checked_in_at=EXCLUDED.checked_in_at,checked_in_by=EXCLUDED.checked_in_by
          WHERE complex_event_session_checkin.checked_in_at IS NULL;
      GET DIAGNOSTICS v_changed = ROW_COUNT;
      IF v_changed=0 THEN v_already:=true; END IF;
      UPDATE public.complex_event_booking_checkin SET checked_in_at=v_now,checked_in_by=p_actor
        WHERE booking_id=b.id AND checked_in_at IS NULL;
    ELSIF c.id IS NOT NULL THEN
      UPDATE public.complex_event_session_checkin SET checked_in_at=NULL,checked_in_by=NULL,
        check_in_reversed_at=v_now,check_in_reversed_by=p_actor,check_in_reversal_reason=p_reason WHERE id=c.id;
    END IF;
  END IF;
  RETURN jsonb_build_object('bookingId',b.id,'alreadyCheckedIn',v_already);
END $$;

-- A constant capability is safe because installation is atomic. No new client
-- may send scan-context mutations until this function is available.
CREATE FUNCTION public.complex_booking_qr_ready() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$ SELECT true $$;

REVOKE ALL ON FUNCTION public.complex_booking_qr_guard() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.complex_booking_qr_prepare(uuid,uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.complex_booking_qr_attendance(uuid,uuid,text,text,uuid,text,text,text) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.complex_booking_qr_ready() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.complex_booking_qr_prepare(uuid,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.complex_booking_qr_attendance(uuid,uuid,text,text,uuid,text,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.complex_booking_qr_ready() TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
