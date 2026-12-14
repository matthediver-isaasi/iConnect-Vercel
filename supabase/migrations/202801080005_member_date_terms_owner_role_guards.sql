BEGIN;

-- On Supabase managed Postgres, SECURITY DEFINER RPCs (including
-- promote_form_communication_finalization, claim_form_communication_finalization,
-- finish_form_communication_finalization, and extend_member_date_term) are owned
-- by the non-superuser `postgres` role. Permit trusted database-owner roles
-- (`postgres` and `supabase_admin`) alongside `service_role` and superusers while
-- continuing to reject `anon`, `authenticated`, and any other unprivileged role.

CREATE OR REPLACE FUNCTION public.guard_member_date_schedule() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF (NEW.term_end_mode='member_date_field' OR (TG_OP='UPDATE' AND OLD.term_end_mode='member_date_field'))
    AND current_user NOT IN ('service_role','postgres','supabase_admin')
    AND NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper) THEN
    RAISE EXCEPTION 'Member date schedules require the protected server path';
  END IF;
  IF TG_OP='UPDATE' AND (NEW.term_end_mode IS DISTINCT FROM OLD.term_end_mode
      OR NEW.term_end_field_id IS DISTINCT FROM OLD.term_end_field_id)
    AND EXISTS(SELECT 1 FROM public.member_membership_history WHERE config_id=OLD.id) THEN
    RAISE EXCEPTION 'Create a new schedule to change the term policy after memberships have been issued';
  END IF;
  IF NEW.term_end_mode NOT IN ('standard','member_date_field') THEN
    RAISE EXCEPTION 'Invalid membership term end mode';
  END IF;
  IF NEW.term_end_mode = 'standard' THEN
    IF NEW.term_end_field_id IS NOT NULL THEN RAISE EXCEPTION 'Standard term cannot select a date field'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.structure_scope_type IS DISTINCT FROM 'member' OR NEW.pricing_model IS DISTINCT FROM 'flat'
    OR NEW.flat_cost IS DISTINCT FROM 0 OR coalesce(NEW.dd_enabled,false)
    OR coalesce(NEW.card_monthly_enabled,false) OR coalesce(NEW.prorata_enabled,false)
    OR coalesce(NEW.free_period_amount,0) <> 0 OR coalesce(NEW.rollover_enabled,false) THEN
    RAISE EXCEPTION 'Member-date terms require an individual flat no-charge schedule without instalments or discounts';
  END IF;
  PERFORM 1 FROM public.preference_field p WHERE p.id=NEW.term_end_field_id
    AND p.tenant_id=NEW.tenant_id AND p.entity_scope='member' AND p.field_type='date'
    AND p.is_active IS TRUE AND p.custom_object_id IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Select an active member date field belonging to this tenant'; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.guard_member_date_history() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE cfg public.membership_tier_config; owner_id uuid; date_value text;
BEGIN
  IF TG_OP='INSERT' THEN
    PERFORM 1 FROM public.member WHERE id=NEW.member_id AND tenant_id=NEW.tenant_id FOR UPDATE;
  END IF;
  IF TG_OP='UPDATE' AND OLD.term_source_snapshot IS NOT NULL THEN
    IF NEW.renewal_policy_snapshot IS DISTINCT FROM OLD.renewal_policy_snapshot THEN
      RAISE EXCEPTION 'Member date-term renewal policy is immutable';
    END IF;
    IF NEW.term_source_snapshot IS DISTINCT FROM OLD.term_source_snapshot
      OR NEW.member_id IS DISTINCT FROM OLD.member_id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
      OR NEW.config_id IS DISTINCT FROM OLD.config_id OR NEW.term_start_date IS DISTINCT FROM OLD.term_start_date THEN
      RAISE EXCEPTION 'Member date-term evidence is immutable';
    END IF;
    IF (NEW.term_end_date IS DISTINCT FROM OLD.term_end_date OR
        NEW.membership_renewal_date IS DISTINCT FROM OLD.membership_renewal_date)
       AND current_setting('app.member_date_extension',true) IS DISTINCT FROM OLD.id::text THEN
      RAISE EXCEPTION 'Use the audited manual extension action';
    END IF;
  END IF;
  SELECT * INTO cfg FROM public.membership_tier_config WHERE id=NEW.config_id AND tenant_id=NEW.tenant_id;
  IF (cfg.term_end_mode='member_date_field' OR NEW.term_source_snapshot IS NOT NULL
      OR (TG_OP='UPDATE' AND OLD.term_source_snapshot IS NOT NULL))
    AND current_user NOT IN ('service_role','postgres','supabase_admin')
    AND NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper) THEN
    RAISE EXCEPTION 'Member date terms require the protected server path';
  END IF;
  -- The administrator's existing creation RPC writes explicit term dates but
  -- does not carry the new snapshot column. Derive it only from saved evidence.
  IF TG_OP='INSERT' AND NEW.term_source_snapshot IS NULL AND cfg.term_end_mode='member_date_field' THEN
    SELECT value INTO STRICT date_value FROM public.member_preference_value
      WHERE member_id=NEW.member_id AND field_id=cfg.term_end_field_id;
    IF date_value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR date_value::date IS DISTINCT FROM NEW.term_end_date THEN
      RAISE EXCEPTION 'Saved member date changed; request a fresh preview';
    END IF;
    NEW.term_source_snapshot := jsonb_build_object('version',1,'type','member_date_field',
      'tenant_id',NEW.tenant_id,'member_id',NEW.member_id,'field_id',cfg.term_end_field_id,
      'end_date',NEW.term_end_date,'grace_days',coalesce(to_jsonb(cfg)->>'renewal_grace_days','0')::integer);
  END IF;
  IF NEW.term_source_snapshot IS NULL THEN
    IF cfg.term_end_mode='member_date_field' THEN RAISE EXCEPTION 'A verified member date-term snapshot is required'; END IF;
    IF NEW.term_start_date IS NOT NULL AND NEW.term_end_date IS NOT NULL
      AND coalesce(NEW.status,'') NOT IN ('expired_checkout','voided','cancelled')
      AND coalesce(NEW.payment_status,'') NOT IN ('voided','cancelled')
      AND EXISTS(SELECT 1 FROM public.member_membership_history h WHERE h.tenant_id=NEW.tenant_id
        AND h.member_id=NEW.member_id AND h.id<>NEW.id AND h.term_source_snapshot IS NOT NULL
        AND coalesce(h.status,'') NOT IN ('expired_checkout','voided','cancelled')
        AND coalesce(h.payment_status,'') NOT IN ('voided','cancelled')
        AND daterange(h.term_start_date,h.term_end_date,'[]') && daterange(NEW.term_start_date,NEW.term_end_date,'[]')) THEN
      RAISE EXCEPTION 'Membership overlaps an existing member-date term';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.term_source_snapshot->>'type' IS DISTINCT FROM 'member_date_field'
    OR cfg.term_end_mode IS DISTINCT FROM 'member_date_field'
    OR NEW.annual_cost IS DISTINCT FROM 0 OR NEW.final_cost IS DISTINCT FROM 0
    OR NEW.total_with_vat IS DISTINCT FROM 0 OR coalesce(NEW.vat_amount,0) <> 0
    OR NEW.billing_agreement_id IS NOT NULL OR NEW.term_key IS NOT NULL
    OR NEW.term_start_date IS NULL OR NEW.term_end_date IS NULL OR NEW.term_end_date < NEW.term_start_date
    OR NEW.membership_renewal_date IS DISTINCT FROM NEW.term_end_date+1
    OR NEW.term_source_snapshot->>'tenant_id' IS DISTINCT FROM NEW.tenant_id::text
    OR NEW.term_source_snapshot->>'member_id' IS DISTINCT FROM NEW.member_id::text THEN
    RAISE EXCEPTION 'Invalid no-charge member date-term record';
  END IF;
  IF TG_OP='INSERT' OR OLD.term_source_snapshot IS NULL THEN
    -- member_date_saved_renewal_policy_v1
    NEW.renewal_policy_snapshot := to_jsonb(cfg);
    -- A no-charge form completion has no external payment rail. Keep it
    -- compatible with the non-recurring manual-membership display.
    IF NEW.payment_method IS NULL THEN NEW.payment_method := 'manual'; END IF;
    IF NEW.term_source_snapshot->>'field_id' IS DISTINCT FROM cfg.term_end_field_id::text
      OR (NEW.term_source_snapshot->>'end_date')::date IS DISTINCT FROM NEW.term_end_date THEN
      RAISE EXCEPTION 'Term date evidence does not match schedule';
    END IF;
    SELECT id INTO owner_id FROM public.member WHERE id=NEW.member_id AND tenant_id=NEW.tenant_id FOR UPDATE;
    IF owner_id IS NULL THEN RAISE EXCEPTION 'Member does not belong to tenant'; END IF;
    IF EXISTS (SELECT 1 FROM public.member_membership_history h WHERE h.member_id=NEW.member_id
      AND h.tenant_id=NEW.tenant_id AND h.id<>NEW.id
      AND coalesce(h.status,'') NOT IN ('expired_checkout','voided','cancelled')
      AND coalesce(h.payment_status,'') NOT IN ('voided','cancelled')
      AND (h.term_start_date IS NULL OR h.term_end_date IS NULL OR
        daterange(h.term_start_date,h.term_end_date,'[]') && daterange(NEW.term_start_date,NEW.term_end_date,'[]'))) THEN
      RAISE EXCEPTION 'Existing membership overlaps or needs historical review';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.guard_form_date_membership_config() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF (NEW.date_membership_config_id IS NOT NULL OR (TG_OP='UPDATE' AND OLD.date_membership_config_id IS NOT NULL))
    AND current_user NOT IN ('service_role','postgres','supabase_admin')
    AND NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper) THEN
    RAISE EXCEPTION 'Date-based membership configuration requires the protected server path';
  END IF;
  IF NEW.date_membership_config_id IS NULL THEN RETURN NEW; END IF;
  IF to_jsonb(NEW)->>'form_type'='survey' OR coalesce((to_jsonb(NEW)->>'is_anonymous')::boolean,false)
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(to_jsonb(NEW)->'fields','[]')) x
      WHERE x->>'type' IN ('payment','membership_payment')) THEN
    RAISE EXCEPTION 'No-charge submission membership cannot be combined with surveys or payment fields';
  END IF;
  PERFORM 1 FROM public.membership_tier_config WHERE id=NEW.date_membership_config_id
    AND tenant_id=NEW.tenant_id AND term_end_mode='member_date_field' AND structure_scope_type='member' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Select a date-based member schedule belonging to this tenant'; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.complete_form_date_membership() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE f public.form; cfg public.membership_tier_config; prior public.member_membership_history;
  end_value text; ends date; starts date := (now() AT TIME ZONE 'UTC')::date;
  field_value text; new_history uuid; saved public.form_date_membership_completion;
BEGIN
  SELECT * INTO f FROM public.form WHERE id=NEW.form_id AND tenant_id=NEW.tenant_id;
  IF f.date_membership_config_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO saved FROM public.form_date_membership_completion WHERE submission_id=NEW.id;
  IF FOUND THEN
    IF saved.member_id IS DISTINCT FROM NEW.created_member_id OR saved.tenant_id IS DISTINCT FROM NEW.tenant_id THEN
      RAISE EXCEPTION 'Membership completion identity cannot change';
    END IF;
    RETURN NEW;
  END IF;
  IF current_user NOT IN ('service_role','postgres','supabase_admin')
    AND NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper) THEN
    IF NEW.entity_processing_completed_at IS NOT NULL THEN
      RAISE EXCEPTION 'Membership completion requires the protected submission processor';
    END IF;
    RETURN NEW;
  END IF;
  -- Enabling the feature must never backfill old, already-processed submissions.
  IF TG_OP='UPDATE' AND OLD.entity_processing_completed_at IS NOT NULL
    AND (NOT coalesce((to_jsonb(f)->>'due_diligence_required')::boolean,false)
      OR lower(coalesce(OLD.status,''))='approved'
      OR lower(coalesce(NEW.status,''))<>'approved') THEN RETURN NEW; END IF;
  IF NEW.entity_processing_completed_at IS NULL OR NEW.created_member_id IS NULL
    OR NEW.is_anonymous IS TRUE OR lower(coalesce(NEW.status,'')) IN ('rejected','declined','cancelled','spam','draft')
    OR (coalesce((to_jsonb(f)->>'due_diligence_required')::boolean,false) AND lower(coalesce(NEW.status,''))<>'approved') THEN
    RETURN NEW;
  END IF;
  PERFORM 1 FROM public.member WHERE id=NEW.created_member_id AND tenant_id=NEW.tenant_id
    AND NOT coalesce(membership_paused,false) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Membership owner is unavailable or paused'; END IF;
  SELECT * INTO cfg FROM public.membership_tier_config WHERE id=f.date_membership_config_id
    AND tenant_id=NEW.tenant_id AND term_end_mode='member_date_field' AND is_active IS TRUE
    AND (effective_from IS NULL OR effective_from<=starts) AND (effective_to IS NULL OR effective_to>=starts) FOR SHARE;
  IF cfg.id IS NULL THEN RAISE EXCEPTION 'The configured membership schedule is not currently available'; END IF;
  IF cfg.structure_field_id IS NOT NULL THEN
    SELECT value INTO STRICT field_value FROM public.member_preference_value
      WHERE member_id=NEW.created_member_id AND field_id=cfg.structure_field_id;
    IF field_value IS DISTINCT FROM cfg.structure_match_value THEN
      RAISE EXCEPTION 'The submitted membership class does not match the selected schedule';
    END IF;
  END IF;
  IF EXISTS(SELECT 1 FROM public.membership_billing_agreements WHERE tenant_id=NEW.tenant_id
    AND member_id=NEW.created_member_id AND status NOT IN ('cancelled','canceled','completed','expired')) THEN
    RAISE EXCEPTION 'An existing payment arrangement must be reviewed';
  END IF;
  SELECT value INTO STRICT end_value FROM public.member_preference_value
    WHERE member_id=NEW.created_member_id AND field_id=cfg.term_end_field_id;
  IF end_value IS NULL OR end_value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
    RAISE EXCEPTION 'A valid membership end date is required';
  END IF;
  ends := end_value::date;
  IF ends<starts THEN RAISE EXCEPTION 'The membership end date has already passed'; END IF;
  -- Repeated forms may acknowledge the same active term, never extend it.
  SELECT * INTO prior FROM public.member_membership_history WHERE tenant_id=NEW.tenant_id AND member_id=NEW.created_member_id
    AND term_end_date>=starts AND status NOT IN ('expired_checkout','voided','cancelled')
    ORDER BY term_start_date DESC LIMIT 1;
  IF prior.id IS NOT NULL THEN
    IF prior.term_source_snapshot->>'type' IS DISTINCT FROM 'member_date_field'
      OR prior.config_id IS DISTINCT FROM cfg.id OR prior.term_end_date IS DISTINCT FROM ends OR prior.payment_status<>'paid' THEN
      RAISE EXCEPTION 'An active membership exists; changes require an administrator';
    END IF;
    new_history := prior.id;
  ELSE
    INSERT INTO public.member_membership_history(tenant_id,member_id,config_id,membership_year,tier_label,
      annual_cost,final_cost,total_with_vat,vat_amount,currency,billing_period,status,payment_status,paid_at,
      term_start_date,term_end_date,membership_renewal_date,term_source_snapshot,notes)
    VALUES(NEW.tenant_id,NEW.created_member_id,cfg.id,'member-date:'||starts||':'||ends,cfg.name,
      0,0,0,0,coalesce(cfg.currency,'GBP'),'annual','active','paid',now(),
      starts,ends,ends+1,jsonb_build_object('version',1,'type','member_date_field','tenant_id',NEW.tenant_id,
        'member_id',NEW.created_member_id,'field_id',cfg.term_end_field_id,'end_date',ends,
        'grace_days',coalesce(cfg.renewal_grace_days,0),'submission_id',NEW.id),
      'No-charge membership confirmed through form submission.')
    RETURNING id INTO new_history;
  END IF;
  INSERT INTO public.form_date_membership_completion(submission_id,tenant_id,member_id,history_id)
    VALUES(NEW.id,NEW.tenant_id,NEW.created_member_id,new_history);
  RETURN NEW;
END $$;

COMMIT;
