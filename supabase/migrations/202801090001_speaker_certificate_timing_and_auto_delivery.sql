-- Independent speaker certificate timing (on_assignment, event_start, event_end)
-- and forward-only automatic speaker certificate email cutoff.
--
-- Preserves all historical completed events:
--   - Missing certificate_timing defaults to 'event_start' via public.speaker_reward_timing.
--   - speaker_recognition_policy.auto_email_starts_at pins the automatic-email
--     boundary at installation so historical issued certificates are never
--     retroactively emailed.
--   - Does not touch existing issued PDFs, delivery ledger rows, or grants.

ALTER TABLE public.speaker_recognition_policy
  ADD COLUMN IF NOT EXISTS auto_email_starts_at timestamptz NOT NULL DEFAULT now();

CREATE OR REPLACE FUNCTION public.sync_legacy_speaker_recognition(p_tenant uuid, p_type text, p_event uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE e jsonb; cfg jsonb; o jsonb; s record; g speaker_award_grant%ROWTYPE;
  b jsonb; t jsonb; fields jsonb; bid uuid; tid uuid; recipient uuid; due boolean; cutoff timestamptz;
  cert_timing text; cert_due boolean;
BEGIN
  IF p_type NOT IN ('event','complex_event') THEN RAISE EXCEPTION 'Invalid event type'; END IF;
  EXECUTE format('SELECT to_jsonb(e) FROM public.%I e WHERE tenant_id=$1 AND id=$2 FOR UPDATE',p_type)
    INTO e USING p_tenant,p_event;
  IF e IS NULL THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_tenant::text||p_type||p_event::text,4838));
  cfg:=e->'speaker_award_config';
  due:=(e->>'start_date')::timestamptz <= now();
  cert_timing:=public.speaker_reward_timing(cfg->>'certificate_timing');
  cert_due:=CASE
    WHEN cert_timing='on_assignment' THEN true
    WHEN cert_timing='event_end' THEN public.speaker_reward_end_due(e,e->>'timezone',false)
    ELSE due
  END;
  SELECT starts_at INTO cutoff FROM speaker_recognition_policy WHERE singleton;
  UPDATE speaker_recognition r SET status='revoked',revoked_at=COALESCE(revoked_at,now())
    WHERE tenant_id=p_tenant AND event_type=p_type AND event_id=p_event
      AND (NOT EXISTS (SELECT 1 FROM speaker_recognition_references(p_tenant,p_type,p_event) refs WHERE refs.speaker_id=r.speaker_id)
        OR e->>'status'<>'published' OR e->>'event_state'='draft'
        OR (r.pdf_path IS NULL AND r.certificate_template_id IS NOT NULL AND
          (cfg->>'enabled' IS DISTINCT FROM 'true' OR cfg->'overrides'->r.speaker_id::text->>'excluded'='true')));
  -- Cancelling a pending certificate must not cancel a successfully awarded
  -- badge. Keep its immutable certificate intent for audit, but remove it from
  -- the issuance queue. Completion performs this same live-policy check.
  UPDATE speaker_recognition r SET certificate_status='unavailable',
    error='Certificate disabled before issuance'
    WHERE tenant_id=p_tenant AND event_type=p_type AND event_id=p_event
      AND pdf_path IS NULL AND certificate_template_id IS NOT NULL
      AND (cfg->>'enabled' IS DISTINCT FROM 'true'
        OR cfg->'overrides'->r.speaker_id::text->>'excluded'='true'
        OR CASE WHEN COALESCE(cfg->'overrides'->r.speaker_id::text,'{}') ? 'certificate_template_id'
          THEN NULLIF(cfg->'overrides'->r.speaker_id::text->>'certificate_template_id','')
          ELSE NULLIF(cfg->'default'->>'certificate_template_id','') END IS NULL);
  -- The deployment boundary intentionally excludes all already-started events.
  IF (e->>'start_date')::timestamptz < cutoff OR e->>'status'<>'published'
    OR e->>'event_state'='draft' THEN RETURN; END IF;
  IF cfg->>'enabled' IS DISTINCT FROM 'true' THEN
    IF due THEN EXECUTE format('UPDATE public.%I SET speaker_recognition_processed_at=now() WHERE tenant_id=$1 AND id=$2',p_type) USING p_tenant,p_event; END IF;
    RETURN;
  END IF;
  FOR s IN SELECT sp.* FROM speaker sp JOIN speaker_recognition_references(p_tenant,p_type,p_event) refs ON refs.speaker_id=sp.id LOOP
    o:=COALESCE(cfg->'overrides'->s.id::text,'{}');
    IF o->>'excluded'='true' THEN CONTINUE; END IF;
    tid:=CASE WHEN o ? 'certificate_template_id' THEN NULLIF(o->>'certificate_template_id','')::uuid
      ELSE NULLIF(cfg->'default'->>'certificate_template_id','')::uuid END;
    bid:=COALESCE(NULLIF(o->>'badge_id',''),NULLIF(cfg->'default'->>'badge_id',''))::uuid;
    IF cert_due IS DISTINCT FROM true THEN tid:=NULL;
    ELSIF tid IS NOT NULL AND cert_timing<>'on_assignment' AND e->>'speaker_recognition_processed_at' IS NOT NULL THEN
      -- Once scheduled recognition has been captured, later configuration
      -- edits or late additions cannot retrospectively create certificates.
      SELECT certificate_template_id INTO tid FROM speaker_recognition
        WHERE tenant_id=p_tenant AND event_type=p_type AND event_id=p_event AND speaker_id=s.id;
    END IF;
    IF due IS DISTINCT FROM true AND COALESCE(public.speaker_reward_timing(cfg->>'badge_timing'),'event_start')<>'on_assignment' THEN bid:=NULL; END IF;
    SELECT * INTO g FROM speaker_award_grant WHERE tenant_id=p_tenant AND event_type=p_type AND event_id=p_event AND speaker_id=s.id;
    recipient:=COALESCE(g.member_id,s.member_id);
    -- Member recognition must have real member-badge evidence. External badge
    -- recognition is independent and never fakes member-badge eligibility.
    IF recipient IS NOT NULL THEN
      bid:=CASE WHEN g.member_badge_id IS NOT NULL THEN g.badge_id ELSE NULL END;
    END IF;
    IF recipient IS NULL AND due AND public.speaker_reward_timing(cfg->>'badge_timing')<>'event_end' AND e->>'speaker_recognition_processed_at' IS NOT NULL
      AND COALESCE(public.speaker_reward_timing(cfg->>'badge_timing'),'event_start')<>'on_assignment' THEN
      SELECT badge_id INTO bid FROM speaker_recognition
        WHERE tenant_id=p_tenant AND event_type=p_type AND event_id=p_event AND speaker_id=s.id;
    END IF;
    IF public.speaker_reward_timing(cfg->>'badge_timing')='event_end' AND g.member_badge_id IS NULL
        AND NOT public.speaker_reward_end_due(e,e->>'timezone',false) THEN bid:=NULL; END IF;
    IF recipient IS NULL AND bid IS NOT NULL AND g.lifecycle_version=1 THEN
      UPDATE public.speaker_recognition r SET badge_id=COALESCE(r.badge_id,bid)
      WHERE r.tenant_id=p_tenant AND r.event_id=p_event AND r.speaker_id=s.id
        AND r.member_id IS NULL AND r.agenda_item_id IS NOT DISTINCT FROM NULL::uuid;
    END IF;
    SELECT to_jsonb(badge) INTO b FROM badge WHERE tenant_id=p_tenant AND id=bid;
    IF b IS NULL THEN bid:=NULL; END IF;
    IF tid IS NULL AND bid IS NULL THEN CONTINUE; END IF;
    SELECT to_jsonb(ct) INTO t FROM cpd_certificate_template ct WHERE tenant_id=p_tenant AND id=tid;
    SELECT COALESCE(jsonb_agg(to_jsonb(p) ORDER BY page_number,display_order,p.id),'[]') INTO fields
      FROM cpd_certificate_placeholder p WHERE tenant_id=p_tenant AND template_id=tid;
    INSERT INTO speaker_recognition(tenant_id,event_type,event_id,speaker_id,member_id,grant_id,badge_id,member_badge_id,
      certificate_template_id,certificate_status,snapshot)
    VALUES (p_tenant,p_type,p_event,s.id,recipient,g.id,bid,g.member_badge_id,tid,
      CASE WHEN tid IS NULL THEN 'unavailable' ELSE 'pending' END,
      jsonb_build_object('speaker_name',s.full_name,'speaker_email',s.email,'organization',s.organization,
        'event_title',e->>'title','event_start_date',e->>'start_date','event_end_date',e->>'end_date','event_timezone',e->>'timezone',
        'badge',b,'badge_evidence',CASE WHEN recipient IS NULL THEN 'speaker_recognition' ELSE 'member_badge' END,
        'template',t,'placeholders',fields,'member_id',recipient))
    ON CONFLICT (tenant_id,event_type,event_id,speaker_id) WHERE agenda_item_id IS NULL DO UPDATE SET
      -- Re-additions retain original identity and artifact. Changed ownership
      -- never inherits an old recipient's recognition.
      status=CASE WHEN speaker_recognition.member_id IS NOT DISTINCT FROM EXCLUDED.member_id THEN 'active' ELSE speaker_recognition.status END,
      revoked_at=CASE WHEN speaker_recognition.member_id IS NOT DISTINCT FROM EXCLUDED.member_id THEN NULL ELSE speaker_recognition.revoked_at END,
      -- A member badge can succeed after the independent certificate already
      -- did. Refresh real grant evidence, never the immutable certificate
      -- snapshot, and never award a second badge here.
      badge_id=CASE WHEN speaker_recognition.member_id=EXCLUDED.member_id AND EXCLUDED.member_badge_id IS NOT NULL
        THEN EXCLUDED.badge_id ELSE speaker_recognition.badge_id END,
      member_badge_id=CASE WHEN speaker_recognition.member_id=EXCLUDED.member_id AND EXCLUDED.member_badge_id IS NOT NULL
        THEN EXCLUDED.member_badge_id ELSE speaker_recognition.member_badge_id END,
      grant_id=CASE WHEN speaker_recognition.member_id=EXCLUDED.member_id AND EXCLUDED.member_badge_id IS NOT NULL
        THEN EXCLUDED.grant_id ELSE speaker_recognition.grant_id END,
      certificate_template_id=CASE WHEN speaker_recognition.certificate_template_id IS NULL AND speaker_recognition.member_id IS NOT DISTINCT FROM EXCLUDED.member_id
        THEN EXCLUDED.certificate_template_id ELSE speaker_recognition.certificate_template_id END,
      certificate_status=CASE WHEN EXCLUDED.certificate_template_id IS NOT NULL
        AND (speaker_recognition.certificate_template_id IS NULL OR speaker_recognition.certificate_status='unavailable')
        AND speaker_recognition.member_id IS NOT DISTINCT FROM EXCLUDED.member_id THEN 'pending' ELSE speaker_recognition.certificate_status END,
      snapshot=CASE WHEN speaker_recognition.certificate_template_id IS NULL AND EXCLUDED.certificate_template_id IS NOT NULL
        AND speaker_recognition.member_id IS NOT DISTINCT FROM EXCLUDED.member_id
        THEN EXCLUDED.snapshot
        ELSE speaker_recognition.snapshot END;
  END LOOP;
  IF due AND (cert_timing<>'event_end' OR cert_due) THEN
    EXECUTE format('UPDATE public.%I SET speaker_recognition_processed_at=now() WHERE tenant_id=$1 AND id=$2',p_type) USING p_tenant,p_event;
  END IF;
END $function$;

CREATE OR REPLACE FUNCTION public.sync_training_speaker_recognition(p_tenant uuid, p_event uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE e public.event; a public.event_agenda_item; s public.speaker; g public.speaker_award_grant;
  cfg jsonb; o jsonb; bid uuid; tid uuid; recipient uuid; due boolean; cutoff timestamptz;
  started timestamptz; ended timestamptz; b jsonb; t jsonb; fields jsonb;
  cert_timing text; cert_due boolean;
BEGIN
  SELECT * INTO e FROM public.event WHERE tenant_id=p_tenant AND id=p_event AND is_training FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT starts_at INTO cutoff FROM public.training_speaker_scope_policy WHERE singleton;
  -- Only scoped rows participate; legacy artifacts are not relabelled/revoked.
  UPDATE public.speaker_recognition r SET status='revoked',revoked_at=COALESCE(revoked_at,now())
    WHERE r.tenant_id=p_tenant AND r.event_type='event' AND r.event_id=p_event AND r.agenda_item_id IS NOT NULL
    AND (e.status<>'published' OR e.event_state='draft' OR NOT EXISTS (
      SELECT 1 FROM public.event_agenda_item line_ref WHERE line_ref.tenant_id=p_tenant AND line_ref.event_id=p_event AND line_ref.id=r.agenda_item_id
        AND COALESCE(to_jsonb(line_ref.speaker_ids),'[]') ? r.speaker_id::text
        AND EXISTS(SELECT 1 FROM public.speaker WHERE id=r.speaker_id AND tenant_id=p_tenant)
    ));
  IF NOT e.speaker_scope_ready OR e.status<>'published' OR e.event_state='draft' THEN RETURN; END IF;
  FOR a IN SELECT * FROM public.event_agenda_item WHERE tenant_id=p_tenant AND event_id=p_event ORDER BY sort_order,id LOOP
    cfg:=a.speaker_award_config;
    UPDATE public.speaker_recognition r SET certificate_status='unavailable',error='Certificate disabled before issuance'
      WHERE r.tenant_id=p_tenant AND r.event_id=p_event AND r.agenda_item_id=a.id AND r.pdf_path IS NULL
      AND (cfg->>'enabled' IS DISTINCT FROM 'true' OR cfg->'overrides'->r.speaker_id::text->>'excluded'='true'
        OR CASE WHEN COALESCE(cfg->'overrides'->r.speaker_id::text,'{}') ? 'certificate_template_id'
          THEN NULLIF(cfg->'overrides'->r.speaker_id::text->>'certificate_template_id','')
          ELSE NULLIF(cfg->'default'->>'certificate_template_id','') END IS NULL);
    started:=public.speaker_agenda_instant(a.start_date,a.start_time,e.timezone);
    ended:=public.speaker_reward_boundary(to_jsonb(a),e.timezone,true,true);
    IF started<cutoff THEN
      UPDATE public.speaker_recognition SET certificate_status='unavailable',error='Agenda item predates scoped recognition'
        WHERE tenant_id=p_tenant AND event_id=p_event AND agenda_item_id=a.id AND pdf_path IS NULL;
      CONTINUE;
    END IF;
    IF cfg->>'enabled' IS DISTINCT FROM 'true' THEN CONTINUE; END IF;
    due:=started<=now();
    cert_timing:=public.speaker_reward_timing(cfg->>'certificate_timing');
    cert_due:=CASE
      WHEN cert_timing='on_assignment' THEN true
      WHEN cert_timing='event_end' THEN public.speaker_reward_end_due(to_jsonb(a),e.timezone,true)
      ELSE due
    END;
    FOR s IN SELECT sp.* FROM public.speaker sp WHERE sp.tenant_id=p_tenant AND COALESCE(to_jsonb(a.speaker_ids),'[]') ? sp.id::text LOOP
      o:=COALESCE(cfg->'overrides'->s.id::text,'{}');
      IF o->>'excluded'='true' THEN CONTINUE; END IF;
      tid:=CASE WHEN o ? 'certificate_template_id' THEN NULLIF(o->>'certificate_template_id','')::uuid
        ELSE NULLIF(cfg->'default'->>'certificate_template_id','')::uuid END;
      bid:=NULLIF(COALESCE(o->>'badge_id',cfg->'default'->>'badge_id'),'')::uuid;
      IF cert_due IS DISTINCT FROM true THEN tid:=NULL;
      ELSIF tid IS NOT NULL AND cert_timing<>'on_assignment' AND a.speaker_recognition_processed_at IS NOT NULL THEN
        SELECT r.certificate_template_id INTO tid FROM public.speaker_recognition r WHERE r.tenant_id=p_tenant
          AND r.event_id=p_event AND r.agenda_item_id=a.id AND r.speaker_id=s.id;
      END IF;
      IF NOT due AND public.speaker_reward_timing(cfg->>'badge_timing') IS DISTINCT FROM 'on_assignment' THEN bid:=NULL; END IF;
      SELECT * INTO g FROM public.speaker_award_grant WHERE tenant_id=p_tenant AND event_id=p_event AND agenda_item_id=a.id AND speaker_id=s.id;
      SELECT matched.id INTO recipient FROM public.member matched WHERE matched.tenant_id=p_tenant
        AND (matched.id=s.member_id OR (NULLIF(trim(s.email),'') IS NOT NULL AND lower(trim(matched.email))=lower(trim(s.email))))
        ORDER BY (matched.id=s.member_id) DESC NULLS LAST,matched.id LIMIT 1;
      recipient:=COALESCE(g.member_id,recipient);
      IF recipient IS NOT NULL THEN bid:=CASE WHEN g.member_badge_id IS NOT NULL THEN g.badge_id ELSE NULL END; END IF;
      IF recipient IS NULL AND due AND public.speaker_reward_timing(cfg->>'badge_timing')<>'event_end' AND a.speaker_recognition_processed_at IS NOT NULL
        AND public.speaker_reward_timing(cfg->>'badge_timing') IS DISTINCT FROM 'on_assignment' THEN
        SELECT r.badge_id INTO bid FROM public.speaker_recognition r WHERE r.tenant_id=p_tenant
          AND r.event_id=p_event AND r.agenda_item_id=a.id AND r.speaker_id=s.id;
      END IF;
      IF public.speaker_reward_timing(cfg->>'badge_timing')='event_end' AND g.member_badge_id IS NULL
        AND NOT public.speaker_reward_end_due(to_jsonb(a),e.timezone,true) THEN bid:=NULL; END IF;
      IF recipient IS NULL AND bid IS NOT NULL AND g.lifecycle_version=1 THEN
        UPDATE public.speaker_recognition r SET badge_id=COALESCE(r.badge_id,bid)
        WHERE r.tenant_id=p_tenant AND r.event_id=p_event AND r.speaker_id=s.id
          AND r.member_id IS NULL AND r.agenda_item_id IS NOT DISTINCT FROM a.id;
      END IF;
      SELECT to_jsonb(badge) INTO b FROM public.badge WHERE id=bid AND tenant_id=p_tenant;
      IF b IS NULL THEN bid:=NULL; END IF;
      IF bid IS NULL AND tid IS NULL THEN CONTINUE; END IF;
      SELECT to_jsonb(ct) INTO t FROM public.cpd_certificate_template ct WHERE id=tid AND tenant_id=p_tenant;
      SELECT COALESCE(jsonb_agg(to_jsonb(p) ORDER BY page_number,display_order,p.id),'[]') INTO fields
        FROM public.cpd_certificate_placeholder p WHERE tenant_id=p_tenant AND template_id=tid;
      INSERT INTO public.speaker_recognition(tenant_id,event_type,event_id,agenda_item_id,speaker_id,member_id,grant_id,
        badge_id,member_badge_id,certificate_template_id,certificate_status,snapshot)
      VALUES(p_tenant,'event',p_event,a.id,s.id,recipient,g.id,bid,g.member_badge_id,tid,
        CASE WHEN tid IS NULL THEN 'unavailable' ELSE 'pending' END,
        jsonb_build_object('speaker_name',s.full_name,'speaker_email',s.email,'organization',s.organization,'member_id',recipient,
          'event_title',e.title,'event_start_date',e.start_date,'event_end_date',e.end_date,'event_timezone',e.timezone,
          'agenda_item_id',a.id,'agenda_description',a.description,'agenda_start_date',started,'agenda_end_date',ended,
          'badge',b,'badge_evidence',CASE WHEN recipient IS NULL THEN 'speaker_recognition' ELSE 'member_badge' END,
          'template',t,'placeholders',fields))
      ON CONFLICT(tenant_id,event_id,agenda_item_id,speaker_id) WHERE agenda_item_id IS NOT NULL DO UPDATE SET
        status=CASE WHEN speaker_recognition.member_id IS NOT DISTINCT FROM EXCLUDED.member_id THEN 'active' ELSE speaker_recognition.status END,
        revoked_at=CASE WHEN speaker_recognition.member_id IS NOT DISTINCT FROM EXCLUDED.member_id THEN NULL ELSE speaker_recognition.revoked_at END,
        badge_id=CASE WHEN EXCLUDED.member_badge_id IS NOT NULL AND speaker_recognition.member_id=EXCLUDED.member_id THEN EXCLUDED.badge_id ELSE speaker_recognition.badge_id END,
        member_badge_id=CASE WHEN EXCLUDED.member_badge_id IS NOT NULL AND speaker_recognition.member_id=EXCLUDED.member_id THEN EXCLUDED.member_badge_id ELSE speaker_recognition.member_badge_id END,
        grant_id=CASE WHEN EXCLUDED.member_badge_id IS NOT NULL AND speaker_recognition.member_id=EXCLUDED.member_id THEN EXCLUDED.grant_id ELSE speaker_recognition.grant_id END,
        certificate_template_id=CASE WHEN speaker_recognition.certificate_template_id IS NULL AND speaker_recognition.member_id IS NOT DISTINCT FROM EXCLUDED.member_id THEN EXCLUDED.certificate_template_id ELSE speaker_recognition.certificate_template_id END,
        certificate_status=CASE WHEN speaker_recognition.certificate_template_id IS NULL AND EXCLUDED.certificate_template_id IS NOT NULL
          AND speaker_recognition.member_id IS NOT DISTINCT FROM EXCLUDED.member_id THEN 'pending' ELSE speaker_recognition.certificate_status END,
        snapshot=CASE WHEN speaker_recognition.certificate_template_id IS NULL AND EXCLUDED.certificate_template_id IS NOT NULL
          AND speaker_recognition.member_id IS NOT DISTINCT FROM EXCLUDED.member_id THEN EXCLUDED.snapshot ELSE speaker_recognition.snapshot END;
    END LOOP;
    IF due AND (cert_timing<>'event_end' OR cert_due) THEN
      UPDATE public.event_agenda_item SET speaker_recognition_processed_at=now() WHERE id=a.id;
    END IF;
  END LOOP;
END $function$;

REVOKE ALL ON FUNCTION public.sync_legacy_speaker_recognition(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_legacy_speaker_recognition(uuid, text, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.sync_training_speaker_recognition(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_training_speaker_recognition(uuid, uuid) TO service_role;
