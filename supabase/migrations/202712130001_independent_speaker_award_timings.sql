-- Forward-only coordinated rollout, AFTER the training scope/rollout set.
-- Prepare only: installation and draining all old workers require approval.
BEGIN;
DO $$
BEGIN
  IF (SELECT phase FROM public.speaker_rollout_control WHERE singleton) IS DISTINCT FROM 'paused' THEN
    RAISE EXCEPTION 'Drain all speaker workers and pause the coordinated rollout before installation';
  END IF;
END $$;

ALTER TABLE public.speaker_award_grant
  ADD COLUMN lifecycle_version integer,
  ADD COLUMN badge_state text,
  ADD COLUMN voucher_state text,
  ADD COLUMN badge_due_at timestamptz,
  ADD COLUMN voucher_due_at timestamptz,
  ADD COLUMN badge_issued_at timestamptz,
  ADD COLUMN voucher_issued_at timestamptz,
  ADD COLUMN badge_error text,
  ADD COLUMN voucher_error text,
  ADD COLUMN voucher_code text,
  ADD COLUMN badge_notified_at timestamptz,
  ADD COLUMN badge_member_notified_at timestamptz,
  ADD COLUMN badge_org_notified_at timestamptz,
  ADD COLUMN badge_member_notify_lease_at timestamptz,
  ADD COLUMN badge_org_notify_lease_at timestamptz,
  ADD COLUMN voucher_notified_at timestamptz,
  ADD COLUMN voucher_member_notified_at timestamptz,
  ADD COLUMN voucher_org_notified_at timestamptz,
  ADD COLUMN voucher_member_notify_lease_at timestamptz,
  ADD COLUMN voucher_org_notify_lease_at timestamptz;
ALTER TABLE public.speaker_award_grant
  ADD CONSTRAINT speaker_reward_states CHECK (
    (badge_state IS NULL OR badge_state IN ('waiting_assignment','waiting_start','waiting_end','blocked_boundary','retry','issued','skipped_excluded','skipped_no_award','skipped_no_member','cancelled'))
    AND (voucher_state IS NULL OR voucher_state IN ('waiting_assignment','waiting_start','waiting_end','blocked_boundary','retry','issued','skipped_excluded','skipped_no_award','skipped_no_member','cancelled')));
ALTER TABLE public.event ADD COLUMN speaker_award_attempted_at timestamptz;
ALTER TABLE public.complex_event ADD COLUMN speaker_award_attempted_at timestamptz;
ALTER TABLE public.event ADD COLUMN speaker_award_lifecycle_version integer;
ALTER TABLE public.complex_event ADD COLUMN speaker_award_lifecycle_version integer;
ALTER TABLE public.event_agenda_item ADD COLUMN speaker_award_lifecycle_version integer;
CREATE INDEX speaker_badge_notice_pending ON public.speaker_award_grant(created_at,id)
  WHERE lifecycle_version=1 AND badge_issued_at IS NOT NULL AND badge_notified_at IS NULL;
CREATE INDEX speaker_voucher_notice_pending ON public.speaker_award_grant(created_at,id)
  WHERE lifecycle_version=1 AND voucher_issued_at IS NOT NULL AND voucher_notified_at IS NULL;

CREATE FUNCTION public.protect_speaker_reward_evidence() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE reward text; suffix text;
BEGIN
  IF OLD.lifecycle_version=1 THEN
    IF NEW.lifecycle_version IS DISTINCT FROM OLD.lifecycle_version THEN RAISE EXCEPTION 'Reward lifecycle is immutable'; END IF;
    IF OLD.voucher_id IS NOT NULL AND (NEW.voucher_id,NEW.voucher_value,NEW.organization_id,NEW.member_id,NEW.voucher_issued_at)
      IS DISTINCT FROM (OLD.voucher_id,OLD.voucher_value,OLD.organization_id,OLD.member_id,OLD.voucher_issued_at) THEN
      RAISE EXCEPTION 'Issued speaker voucher evidence is immutable';
    END IF;
    IF OLD.badge_issued_at IS NOT NULL AND (NEW.member_badge_id,NEW.badge_id,NEW.member_id,NEW.badge_issued_at)
      IS DISTINCT FROM (OLD.member_badge_id,OLD.badge_id,OLD.member_id,OLD.badge_issued_at) THEN
      RAISE EXCEPTION 'Issued speaker badge evidence is immutable';
    END IF;
    FOREACH reward IN ARRAY ARRAY['badge','voucher'] LOOP
      FOREACH suffix IN ARRAY ARRAY['_notified_at','_member_notified_at','_org_notified_at'] LOOP
        IF to_jsonb(OLD)->>(reward||suffix) IS NOT NULL
          AND to_jsonb(NEW)->>(reward||suffix) IS DISTINCT FROM to_jsonb(OLD)->>(reward||suffix) THEN
          RAISE EXCEPTION 'Speaker reward delivery evidence is immutable';
        END IF;
      END LOOP;
    END LOOP;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER protect_speaker_reward_evidence BEFORE UPDATE ON public.speaker_award_grant
  FOR EACH ROW EXECUTE FUNCTION public.protect_speaker_reward_evidence();

CREATE FUNCTION public.speaker_reward_timing(value text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
  SELECT CASE WHEN value IN ('on_assignment','immediate','assignment','at_assignment') THEN 'on_assignment'
    WHEN value IN ('event_end','end','at_end','on_end') THEN 'event_end' ELSE 'event_start' END
$$;

-- Invalid/missing/ambiguous boundaries are explicitly blocked, never start-time fallbacks.
CREATE FUNCTION public.speaker_reward_boundary(doc jsonb,zone text,agenda boolean,ending boolean)
RETURNS timestamptz LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE result timestamptz; value text;
BEGIN
  value:=doc->>CASE WHEN ending THEN 'end_date' ELSE 'start_date' END;
  IF agenda AND ending THEN value:=COALESCE(NULLIF(value,''),doc->>'start_date'); END IF;
  IF NULLIF(value,'') IS NULL THEN RETURN NULL; END IF;
  IF agenda THEN
    result:=public.speaker_agenda_instant(value::date,
      NULLIF(doc->>CASE WHEN ending THEN 'end_time' ELSE 'start_time' END,'')::time,zone,ending);
  ELSIF value ~ '(Z|[+-][0-9]{2}:[0-9]{2})$' THEN result:=value::timestamptz;
  ELSE
    result:=public.speaker_agenda_instant(value::date,
      CASE WHEN length(value)>10 THEN value::timestamp::time ELSE NULL END,zone,ending);
  END IF;
  IF NOT isfinite(result) THEN RETURN NULL; END IF;
  RETURN result;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $$;

CREATE FUNCTION public.speaker_reward_end_due(doc jsonb,zone text,agenda boolean)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT COALESCE(ending>=starting AND ending<=now(),false)
  FROM (SELECT public.speaker_reward_boundary(doc,zone,agenda,false) starting,
    public.speaker_reward_boundary(doc,zone,agenda,true) ending) bounds
$$;

-- Pin which OLD completed scopes are still live at installation. Testing an
-- editable date against a rollout timestamp on every run would let rescheduling
-- reopen history. Future assignment badges must still earn their start voucher.
CREATE TABLE public.speaker_award_live_scope (
  tenant_id uuid NOT NULL,
  event_type text NOT NULL CHECK(event_type IN ('event','complex_event')),
  event_id uuid NOT NULL,
  agenda_item_id uuid,
  captured_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX speaker_award_live_scope_identity ON public.speaker_award_live_scope
  (tenant_id,event_type,event_id,COALESCE(agenda_item_id,'00000000-0000-0000-0000-000000000000'::uuid));
ALTER TABLE public.speaker_award_live_scope ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.speaker_award_live_scope FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.speaker_award_live_scope TO service_role;
INSERT INTO public.speaker_award_live_scope(tenant_id,event_type,event_id,agenda_item_id)
  SELECT tenant_id,'event',id,NULL::uuid FROM public.event e
    WHERE NOT COALESCE(is_training,false) AND status='published' AND event_state IS DISTINCT FROM 'draft'
      AND public.speaker_reward_boundary(to_jsonb(e),timezone,false,false)>=now()
  UNION ALL SELECT tenant_id,'complex_event',id,NULL::uuid FROM public.complex_event e
    WHERE status='published' AND event_state IS DISTINCT FROM 'draft'
      AND public.speaker_reward_boundary(to_jsonb(e),timezone,false,false)>=now()
  UNION ALL SELECT a.tenant_id,'event',a.event_id,a.id FROM public.event_agenda_item a
    JOIN public.event e ON e.id=a.event_id AND e.tenant_id=a.tenant_id
    WHERE e.is_training AND e.status='published' AND e.event_state IS DISTINCT FROM 'draft'
      AND public.speaker_reward_boundary(to_jsonb(a),e.timezone,true,false)>=now();

-- Children and award processing lock the same parent BEFORE reading live references.
CREATE FUNCTION public.lock_speaker_award_parent() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE doc jsonb; typ text; parent uuid;
BEGIN
  doc:=CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  typ:=CASE WHEN TG_TABLE_NAME='event_agenda_item' THEN 'event' ELSE 'complex_event' END;
  parent:=(doc->>CASE WHEN typ='event' THEN 'event_id' ELSE 'complex_event_id' END)::uuid;
  IF TG_OP='UPDATE' AND (NEW.tenant_id,NEW.id) IS DISTINCT FROM (OLD.tenant_id,OLD.id) THEN
    RAISE EXCEPTION 'Speaker source identity is immutable';
  END IF;
  IF TG_TABLE_NAME='complex_event_session' AND TG_OP='UPDATE' THEN
    IF NEW.complex_event_id IS DISTINCT FROM OLD.complex_event_id THEN RAISE EXCEPTION 'Speaker source parent is immutable'; END IF;
  END IF;
  EXECUTE format('SELECT 1 FROM public.%I WHERE tenant_id=$1 AND id=$2 FOR UPDATE',typ)
    USING (doc->>'tenant_id')::uuid,parent;
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
CREATE TRIGGER lock_speaker_award_parent BEFORE INSERT OR UPDATE OR DELETE ON public.event_agenda_item
  FOR EACH ROW EXECUTE FUNCTION public.lock_speaker_award_parent();
CREATE TRIGGER lock_speaker_award_parent BEFORE INSERT OR UPDATE OR DELETE ON public.complex_event_session
  FOR EACH ROW EXECUTE FUNCTION public.lock_speaker_award_parent();

-- One transaction per reward. A failed voucher does not roll back a badge (or vice versa).
CREATE FUNCTION public.process_speaker_award_scope(p_tenant uuid,p_type text,p_event uuid,p_line uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE e jsonb; doc jsonb; cfg jsonb; o jsonb; s public.speaker; m public.member;
  g public.speaker_award_grant; bid uuid; val numeric; expiry text; mb uuid; vid uuid;
  started timestamptz; ended timestamptz; boundary timestamptz; timing text; reward text;
  state text; problem text; results jsonb:='[]'; cutoff timestamptz; held boolean; wanted boolean;
  recovered public.voucher;
  live_legacy boolean;
BEGIN
  IF p_type NOT IN ('event','complex_event') THEN RAISE EXCEPTION 'Invalid event type'; END IF;
  EXECUTE format('SELECT to_jsonb(e) FROM public.%I e WHERE tenant_id=$1 AND id=$2 FOR UPDATE',p_type)
    INTO e USING p_tenant,p_event;
  IF e IS NULL THEN RETURN results; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_tenant::text||p_type||p_event::text,4838));
  IF e->>'status'<>'published' OR e->>'event_state'='draft' THEN RETURN results; END IF;
  IF p_type='event' AND e->>'is_training'='true' THEN
    IF p_line IS NULL OR e->>'speaker_scope_ready' IS DISTINCT FROM 'true' THEN RETURN results; END IF;
    SELECT to_jsonb(a) INTO doc FROM public.event_agenda_item a
      WHERE a.tenant_id=p_tenant AND a.event_id=p_event AND a.id=p_line;
    IF doc IS NULL THEN RETURN results; END IF;
    started:=public.speaker_reward_boundary(doc,e->>'timezone',true,false);
    SELECT starts_at INTO cutoff FROM public.training_speaker_scope_policy WHERE singleton;
    -- Preserve the existing manual allocation/backfill boundary.
    IF started IS NOT NULL AND started<cutoff THEN RETURN results; END IF;
  ELSE
    IF p_line IS NOT NULL THEN RAISE EXCEPTION 'Invalid agenda scope'; END IF;
    doc:=e;
    started:=public.speaker_reward_boundary(doc,e->>'timezone',false,false);
  END IF;
  ended:=public.speaker_reward_boundary(doc,e->>'timezone',p_line IS NOT NULL,true);
  IF started IS NULL OR ended<started THEN ended:=NULL; END IF;
  cfg:=doc->'speaker_award_config';
  SELECT EXISTS(SELECT 1 FROM public.speaker_award_live_scope scope WHERE scope.tenant_id=p_tenant
    AND scope.event_type=p_type AND scope.event_id=p_event AND scope.agenda_item_id IS NOT DISTINCT FROM p_line) INTO live_legacy;
  IF (doc->>'speaker_awards_granted_at' IS NULL OR live_legacy) AND doc->>'speaker_award_lifecycle_version' IS NULL THEN
    IF p_line IS NULL THEN
      EXECUTE format('UPDATE public.%I SET speaker_award_lifecycle_version=1 WHERE tenant_id=$1 AND id=$2',p_type) USING p_tenant,p_event;
    ELSE UPDATE public.event_agenda_item SET speaker_award_lifecycle_version=1 WHERE tenant_id=p_tenant AND id=p_line;
    END IF;
    doc:=doc||'{"speaker_award_lifecycle_version":1}';
  END IF;
  -- Cancel only pending intentions. Financial and badge evidence is retained.
  UPDATE public.speaker_award_grant gr SET status='cancelled',
    badge_state=CASE WHEN badge_issued_at IS NULL THEN 'cancelled' ELSE badge_state END,
    voucher_state=CASE WHEN voucher_issued_at IS NULL THEN 'cancelled' ELSE voucher_state END
    WHERE gr.tenant_id=p_tenant AND gr.event_type=p_type AND gr.event_id=p_event
      AND gr.agenda_item_id IS NOT DISTINCT FROM p_line AND gr.lifecycle_version=1
      AND NOT EXISTS(SELECT 1 FROM public.speaker sp WHERE sp.id=gr.speaker_id AND sp.tenant_id=p_tenant
        AND CASE WHEN p_line IS NOT NULL THEN COALESCE(doc->'speaker_ids','[]') ? sp.id::text
          ELSE EXISTS(SELECT 1 FROM public.speaker_recognition_references(p_tenant,p_type,p_event) refs WHERE refs.speaker_id=sp.id) END);
  FOR s IN SELECT sp.* FROM public.speaker sp WHERE sp.tenant_id=p_tenant
    AND CASE WHEN p_line IS NOT NULL THEN COALESCE(doc->'speaker_ids','[]') ? sp.id::text
      ELSE EXISTS(SELECT 1 FROM public.speaker_recognition_references(p_tenant,p_type,p_event) refs WHERE refs.speaker_id=sp.id) END
    ORDER BY sp.id FOR SHARE LOOP
    SELECT * INTO g FROM public.speaker_award_grant WHERE tenant_id=p_tenant AND event_type=p_type
      AND event_id=p_event AND agenda_item_id IS NOT DISTINCT FROM p_line AND speaker_id=s.id FOR UPDATE;
    -- Never reopen completed historical grants or parents/lines, even after edits.
    IF g.id IS NOT NULL AND g.lifecycle_version IS NULL AND g.status<>'pending' AND NOT live_legacy THEN CONTINUE; END IF;
    IF g.id IS NULL AND doc->>'speaker_awards_granted_at' IS NOT NULL
      AND doc->>'speaker_award_lifecycle_version' IS NULL THEN CONTINUE; END IF;
    SELECT * INTO m FROM public.member WHERE tenant_id=p_tenant AND
      (id=s.member_id OR (NULLIF(trim(s.email),'') IS NOT NULL AND lower(trim(email))=lower(trim(s.email))))
      ORDER BY (id=s.member_id) DESC NULLS LAST,id LIMIT 1 FOR SHARE;
    IF g.id IS NULL THEN
      INSERT INTO public.speaker_award_grant(tenant_id,event_type,event_id,agenda_item_id,speaker_id,speaker_name,
        member_id,organization_id,status,lifecycle_version,agenda_snapshot)
      VALUES(p_tenant,p_type,p_event,p_line,s.id,s.full_name,m.id,m.organization_id,'pending',1,
        CASE WHEN p_line IS NULL THEN NULL ELSE doc||jsonb_build_object('event_title',e->>'title','timezone',e->>'timezone') END)
      RETURNING * INTO g;
    ELSIF g.lifecycle_version IS NULL THEN
      -- Upgrade only genuinely unfinished intentions. Do not replay earlier delivery.
      UPDATE public.speaker_award_grant SET lifecycle_version=1,
        voucher_code='SPK-'||upper(left(replace(id::text,'-',''),10)),
        badge_issued_at=CASE WHEN member_badge_id IS NOT NULL THEN created_at END,
        voucher_issued_at=CASE WHEN voucher_id IS NOT NULL THEN created_at END,
        badge_notified_at=CASE WHEN member_badge_id IS NOT NULL THEN notified_at END,
        badge_member_notified_at=CASE WHEN member_badge_id IS NOT NULL THEN member_notified_at END,
        voucher_notified_at=CASE WHEN voucher_id IS NOT NULL THEN notified_at END,
        voucher_member_notified_at=CASE WHEN voucher_id IS NOT NULL THEN member_notified_at END,
        voucher_org_notified_at=CASE WHEN voucher_id IS NOT NULL THEN org_notified_at END
        WHERE id=g.id RETURNING * INTO g;
    END IF;
    o:=COALESCE(cfg->'overrides'->s.id::text,'{}');
    FOREACH reward IN ARRAY ARRAY['badge','voucher'] LOOP
      problem:=NULL; boundary:=NULL; state:=NULL;
      timing:=public.speaker_reward_timing(cfg->>(reward||'_timing'));
      -- Recover an old JS worker's create-before-ledger-write crash using its
      -- ORIGINAL deterministic code, not the new full-UUID code. Never mint a
      -- replacement for financial evidence which already exists.
      IF reward='voucher' AND g.voucher_id IS NULL AND g.voucher_code IS NOT NULL THEN
        BEGIN
          SELECT * INTO recovered FROM public.voucher WHERE tenant_id=p_tenant AND code=g.voucher_code FOR UPDATE;
          IF FOUND THEN
            IF (recovered.organization_id,recovered.value) IS DISTINCT FROM (g.organization_id,g.voucher_value) THEN
              RAISE EXCEPTION 'Legacy voucher code conflict; administrator review required';
            END IF;
            UPDATE public.speaker_award_grant SET voucher_id=recovered.id,
              voucher_issued_at=COALESCE(recovered.issued_at,g.created_at) WHERE id=g.id RETURNING * INTO g;
          END IF;
        EXCEPTION WHEN OTHERS THEN state:='retry'; problem:=left(SQLERRM,500);
        END;
      END IF;
      -- Issued evidence wins over config, identity, exclusions and removal/re-addition.
      IF state='retry' THEN NULL;
      ELSIF (reward='badge' AND (g.badge_issued_at IS NOT NULL OR g.member_badge_id IS NOT NULL))
        OR (reward='voucher' AND g.voucher_id IS NOT NULL) THEN
        state:='issued'; boundary:=CASE reward WHEN 'badge' THEN g.badge_due_at ELSE g.voucher_due_at END;
      ELSE
        BEGIN
          IF cfg->>'enabled' IS DISTINCT FROM 'true' THEN state:='skipped_no_award';
          ELSIF o->>'excluded'='true' THEN state:='skipped_excluded';
          ELSE
          IF reward='badge' THEN
            bid:=NULLIF(COALESCE(NULLIF(o->>'badge_id',''),cfg->'default'->>'badge_id'),'')::uuid;
          ELSE
            val:=NULLIF(COALESCE(o->>'voucher_value',cfg->'default'->>'voucher_value'),'')::numeric;
            expiry:=NULLIF(COALESCE(NULLIF(o->>'voucher_expiry',''),cfg->'default'->>'voucher_expiry'),'');
          END IF;
          wanted:=CASE WHEN reward='badge' THEN bid IS NOT NULL ELSE COALESCE(val>0,false) END;
          IF cfg->>'enabled' IS DISTINCT FROM 'true' OR NOT wanted THEN state:='skipped_no_award';
          ELSIF o->>'excluded'='true' THEN state:='skipped_excluded';
          ELSIF g.member_id IS DISTINCT FROM m.id AND (g.member_badge_id IS NOT NULL OR g.voucher_id IS NOT NULL) THEN
            state:='retry'; problem:='Recipient changed after issuance; administrator review required';
          ELSIF m.id IS NULL OR (reward='voucher' AND (m.organization_id IS NULL OR NOT EXISTS(
            SELECT 1 FROM public.organization org WHERE org.id=m.organization_id AND org.tenant_id=p_tenant))) THEN state:='skipped_no_member';
          ELSE
            boundary:=CASE timing WHEN 'on_assignment' THEN g.created_at
              WHEN 'event_end' THEN ended ELSE started END;
            IF boundary IS NULL THEN state:='blocked_boundary'; problem:='Missing or invalid '||timing||' boundary';
            ELSIF boundary>now() THEN state:=CASE timing WHEN 'event_end' THEN 'waiting_end' ELSE 'waiting_start' END;
            ELSIF reward='voucher' THEN
              IF expiry IS NULL THEN RAISE EXCEPTION 'Voucher expiry is required'; END IF;
              INSERT INTO public.voucher(tenant_id,organization_id,code,value,description,expires_at,issued_at,status,funding_source,created_by)
                VALUES(p_tenant,m.organization_id,COALESCE(g.voucher_code,'SPK-'||replace(g.id::text,'-','')),val,
                  'Speaker award — '||COALESCE(e->>'title','Event')||' — '||COALESCE(s.full_name,'Speaker'),
                  expiry::timestamptz,now(),'active','Speaker award','system:speaker-awards') RETURNING id INTO vid;
              UPDATE public.speaker_award_grant SET voucher_id=vid,voucher_value=val,
                member_id=m.id,organization_id=m.organization_id,voucher_issued_at=now() WHERE id=g.id;
              state:='issued';
            ELSE
              PERFORM 1 FROM public.badge WHERE tenant_id=p_tenant AND id=bid FOR SHARE;
              IF NOT FOUND THEN RAISE EXCEPTION 'Badge is not available in this tenant'; END IF;
              PERFORM pg_advisory_xact_lock(hashtextextended(p_tenant::text||m.id::text||bid::text,5674));
              SELECT id INTO mb FROM public.member_badge WHERE tenant_id=p_tenant AND member_id=m.id
                AND badge_id=bid AND revoked_at IS NULL;
              held:=mb IS NOT NULL;
              IF NOT held THEN
                INSERT INTO public.member_badge(tenant_id,badge_id,member_id,source,source_ref,created_by,awarded_by_type,awarded_by_label)
                  VALUES(p_tenant,bid,m.id,'speaker_award',p_type||':'||p_event::text,'system:speaker-awards','system','Speaker awards automation')
                  RETURNING id INTO mb;
              END IF;
              UPDATE public.speaker_award_grant SET member_badge_id=mb,badge_id=bid,member_id=m.id,badge_issued_at=now(),
                badge_notified_at=CASE WHEN held THEN now() ELSE badge_notified_at END WHERE id=g.id;
              state:='issued';
            END IF;
          END IF;
          END IF;
        EXCEPTION WHEN OTHERS THEN state:='retry'; problem:=left(SQLERRM,500);
        END;
      END IF;
      IF reward='badge' THEN
        UPDATE public.speaker_award_grant SET badge_state=state,badge_due_at=boundary,badge_error=problem WHERE id=g.id;
      ELSE
        UPDATE public.speaker_award_grant SET voucher_state=state,voucher_due_at=boundary,voucher_error=problem WHERE id=g.id;
      END IF;
      SELECT * INTO g FROM public.speaker_award_grant WHERE id=g.id;
    END LOOP;
    UPDATE public.speaker_award_grant SET status=CASE
      WHEN badge_state IN ('waiting_assignment','waiting_start','waiting_end','blocked_boundary','retry')
        OR voucher_state IN ('waiting_assignment','waiting_start','waiting_end','blocked_boundary','retry') THEN 'pending'
      WHEN badge_state='issued' OR voucher_state='issued' THEN 'granted'
      WHEN badge_state='skipped_excluded' OR voucher_state='skipped_excluded' THEN 'skipped_excluded'
      WHEN badge_state='skipped_no_member' OR voucher_state='skipped_no_member' THEN 'skipped_no_member'
      ELSE 'skipped_no_award' END,
      removal_reconciled_at=NULL,removal_revoke_requested=NULL
      WHERE id=g.id RETURNING * INTO g;
    results:=results||jsonb_build_array(jsonb_build_object('grant_id',g.id,'speaker_id',s.id,'agenda_item_id',p_line,
      'status',g.status,'badge_state',g.badge_state,'voucher_state',g.voucher_state));
  END LOOP;
  RETURN results;
END $$;

CREATE OR REPLACE FUNCTION public.reconcile_removed_speaker_award_grant(
  p_tenant_id uuid,p_grant_id uuid,p_revoke boolean,p_actor_type text,p_actor_id uuid,p_actor_label text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE g public.speaker_award_grant; mb public.member_badge; did_revoke boolean:=false;
BEGIN
  SELECT * INTO g FROM public.speaker_award_grant WHERE tenant_id=p_tenant_id AND id=p_grant_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Speaker award grant not found'; END IF;
  EXECUTE format('SELECT 1 FROM public.%I WHERE tenant_id=$1 AND id=$2 FOR UPDATE',g.event_type) USING p_tenant_id,g.event_id;
  SELECT * INTO g FROM public.speaker_award_grant WHERE tenant_id=p_tenant_id AND id=p_grant_id FOR UPDATE;
  IF (g.agenda_item_id IS NULL AND EXISTS(SELECT 1 FROM public.speaker_recognition_references(p_tenant_id,g.event_type,g.event_id)
       refs WHERE refs.speaker_id=g.speaker_id))
    OR (g.agenda_item_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.event_agenda_item a
       WHERE a.tenant_id=p_tenant_id AND a.event_id=g.event_id AND a.id=g.agenda_item_id
         AND COALESCE(to_jsonb(a.speaker_ids),'[]') ? g.speaker_id::text)) THEN
    RETURN jsonb_build_object('status','current_assignment','revoked',false);
  END IF;
  IF g.removal_reconciled_at IS NOT NULL THEN
    RETURN jsonb_build_object('status','already_processed','revoked',false,'revoke_requested',g.removal_revoke_requested);
  END IF;
  UPDATE public.speaker_award_grant SET status='cancelled',removal_reconciled_at=now(),removal_revoke_requested=p_revoke,
    badge_state=CASE WHEN lifecycle_version=1 AND badge_issued_at IS NULL THEN 'cancelled' ELSE badge_state END,
    voucher_state=CASE WHEN lifecycle_version=1 AND voucher_issued_at IS NULL THEN 'cancelled' ELSE voucher_state END WHERE id=g.id;
  IF p_revoke AND g.member_badge_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(p_tenant_id::text||g.member_id::text||g.badge_id::text,5674));
    SELECT * INTO mb FROM public.member_badge WHERE tenant_id=p_tenant_id AND id=g.member_badge_id FOR UPDATE;
    IF mb.source='speaker_award' AND mb.revoked_at IS NULL
      AND EXISTS(SELECT 1 FROM public.speaker_award_grant creator WHERE creator.tenant_id=p_tenant_id
        AND creator.member_badge_id=mb.id AND mb.source_ref=creator.event_type||':'||creator.event_id::text)
      AND NOT EXISTS(SELECT 1 FROM public.speaker_award_grant other WHERE other.tenant_id=p_tenant_id
        AND other.id<>g.id AND other.member_badge_id=mb.id
        AND (other.status IN ('granted','pending') OR other.removal_revoke_requested=false)) THEN
      UPDATE public.member_badge SET revoked_at=now(),revoked_by_type=COALESCE(p_actor_type,'system'),
        revoked_by_id=p_actor_id,revoked_by_label=COALESCE(p_actor_label,'Speaker assignment reconciliation') WHERE id=mb.id;
      did_revoke:=true;
    END IF;
  END IF;
  RETURN jsonb_build_object('status','processed','revoked',did_revoke,'revoke_requested',p_revoke);
END $$;

CREATE OR REPLACE FUNCTION public.process_training_speaker_awards(p_tenant uuid,p_event uuid,p_assignment boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE a record; results jsonb:='[]';
BEGIN
  PERFORM 1 FROM public.event WHERE tenant_id=p_tenant AND id=p_event AND is_training FOR UPDATE;
  IF NOT FOUND THEN RETURN results; END IF;
  FOR a IN SELECT id FROM public.event_agenda_item WHERE tenant_id=p_tenant AND event_id=p_event ORDER BY sort_order,id LOOP
    results:=results||public.process_speaker_award_scope(p_tenant,'event',p_event,a.id);
  END LOOP;
  RETURN results;
END $$;

-- Fair discovery includes assignment recovery, future/end work and blocked
-- boundaries. Old completed parents are excluded unless new lifecycle rows exist.
CREATE FUNCTION public.speaker_award_event_queue(p_limit integer DEFAULT 20) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT COALESCE(jsonb_agg(jsonb_build_object('eventType',typ,'event',doc) ORDER BY attempted NULLS FIRST,id),'[]')
 FROM (
  SELECT * FROM (
   SELECT 'event' typ,to_jsonb(e) doc,e.id,e.speaker_award_attempted_at attempted FROM public.event e
    WHERE NOT COALESCE(e.is_training,false) AND e.status='published' AND e.event_state IS DISTINCT FROM 'draft'
      AND (e.speaker_award_config IS NOT NULL OR EXISTS(SELECT 1 FROM public.speaker_award_grant g
        WHERE g.tenant_id=e.tenant_id AND g.event_type='event' AND g.event_id=e.id AND g.lifecycle_version=1))
      AND (e.speaker_awards_granted_at IS NULL OR EXISTS(
        SELECT 1 FROM public.speaker_award_grant g WHERE g.tenant_id=e.tenant_id AND g.event_type='event' AND g.event_id=e.id AND g.lifecycle_version=1)
        OR EXISTS(SELECT 1 FROM public.speaker_award_live_scope scope WHERE scope.tenant_id=e.tenant_id AND scope.event_type='event' AND scope.event_id=e.id))
   UNION ALL
   SELECT 'complex_event',to_jsonb(e),e.id,e.speaker_award_attempted_at FROM public.complex_event e
    WHERE e.status='published' AND e.event_state IS DISTINCT FROM 'draft'
      AND (e.speaker_award_config IS NOT NULL OR EXISTS(SELECT 1 FROM public.speaker_award_grant g
        WHERE g.tenant_id=e.tenant_id AND g.event_type='complex_event' AND g.event_id=e.id AND g.lifecycle_version=1))
      AND (e.speaker_awards_granted_at IS NULL OR EXISTS(
        SELECT 1 FROM public.speaker_award_grant g WHERE g.tenant_id=e.tenant_id AND g.event_type='complex_event' AND g.event_id=e.id AND g.lifecycle_version=1)
        OR EXISTS(SELECT 1 FROM public.speaker_award_live_scope scope WHERE scope.tenant_id=e.tenant_id AND scope.event_type='complex_event' AND scope.event_id=e.id))
  ) candidates ORDER BY attempted NULLS FIRST,id LIMIT LEAST(GREATEST(p_limit,1),100)
 ) selected
$$;

-- The recognition path must not issue end badges at start. Certificates keep
-- their existing start gate; already-issued member badges remain authoritative.
DO $$
DECLARE definition text; signature text; needle text;
BEGIN
  FOREACH signature IN ARRAY ARRAY['public.sync_legacy_speaker_recognition(uuid,text,uuid)',
    'public.sync_training_speaker_recognition(uuid,uuid)'] LOOP
    SELECT pg_get_functiondef(signature::regprocedure) INTO definition;
    -- Accept read aliases everywhere, including speaker-only recognition.
    definition:=replace(definition,'cfg->>''badge_timing''','public.speaker_reward_timing(cfg->>''badge_timing'')');
    -- A start-time certificate snapshot cannot suppress a later external badge.
    definition:=replace(definition,
      'IF recipient IS NULL AND due AND',
      'IF recipient IS NULL AND due AND public.speaker_reward_timing(cfg->>''badge_timing'')<>''event_end'' AND');
    definition:=replace(definition,
      'ended:=public.speaker_agenda_instant(COALESCE(a.end_date,a.start_date),a.end_time,e.timezone,true);',
      'ended:=public.speaker_reward_boundary(to_jsonb(a),e.timezone,true,true);');
    needle:='SELECT to_jsonb(badge) INTO b FROM';
    IF strpos(definition,needle)=0 THEN RAISE EXCEPTION 'Unexpected recognition implementation: %',signature; END IF;
    definition:=replace(definition,needle,
      'IF public.speaker_reward_timing(cfg->>''badge_timing'')=''event_end'' AND g.member_badge_id IS NULL
        AND NOT public.speaker_reward_end_due('||
        CASE WHEN signature LIKE '%sync_legacy_%' THEN 'e,e->>''timezone'',false)'
          ELSE 'to_jsonb(a),e.timezone,true)' END ||
        ' THEN bid:=NULL; END IF;
        IF recipient IS NULL AND bid IS NOT NULL AND g.lifecycle_version=1 THEN
          UPDATE public.speaker_recognition r SET badge_id=COALESCE(r.badge_id,bid)
          WHERE r.tenant_id=p_tenant AND r.event_id=p_event AND r.speaker_id=s.id
            AND r.member_id IS NULL AND r.agenda_item_id IS NOT DISTINCT FROM '||
            CASE WHEN signature LIKE '%sync_legacy_%' THEN 'NULL::uuid' ELSE 'a.id' END||';
        END IF; '||needle);
    EXECUTE definition;
  END LOOP;
  SELECT pg_get_functiondef('public.reactivate_speaker_award_grant(uuid,uuid,uuid,uuid,uuid,numeric,boolean)'::regprocedure) INTO definition;
  IF strpos(definition,'retained_badge := NULL;')=0 THEN RAISE EXCEPTION 'Unexpected legacy reactivation implementation'; END IF;
  definition:=replace(definition,'retained_badge := NULL;',
    'IF g.lifecycle_version=1 THEN RETURN to_jsonb(g); END IF; retained_badge := NULL;');
  EXECUTE definition;
END $$;

REVOKE ALL ON FUNCTION public.speaker_reward_timing(text),public.speaker_reward_boundary(jsonb,text,boolean,boolean),
 public.speaker_reward_end_due(jsonb,text,boolean),public.protect_speaker_reward_evidence(),
 public.lock_speaker_award_parent(),public.process_speaker_award_scope(uuid,text,uuid,uuid),
 public.process_training_speaker_awards(uuid,uuid,boolean),public.speaker_award_event_queue(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.process_speaker_award_scope(uuid,text,uuid,uuid),
 public.process_training_speaker_awards(uuid,uuid,boolean),public.speaker_award_event_queue(integer) TO service_role;
-- Superseded helper must not remain a second, stale-removal entry point.
REVOKE ALL ON FUNCTION public.reconcile_removed_legacy_speaker_award_grant(uuid,uuid,boolean,text,uuid,text) FROM service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
