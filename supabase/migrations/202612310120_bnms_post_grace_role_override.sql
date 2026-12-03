-- Owner-approved BNMS post-grace CPD Guest outcome (2026-12-03).
--
-- 1. A second approved expiry-only policy variant: identical to the login-only
--    policy, but it also moves the member to CPD Guest. Only BNMS, only the
--    CPD Guest role; the existing login-only snapshot remains valid.
-- 2. Dated, immutable post-grace role overrides for BNMS member histories whose
--    immutable purchase snapshot (reconstructed terms) or immutable expiry-only
--    assignment says renewal_change_role=false. Neither source row is edited;
--    the expiry run reads the override when it journals the expiry action and
--    records it in membership_expiry_action.details.
--
-- Do not apply to DEST until the owner has approved this migration and the
-- dry-run member list (scripts/plan-bnms-post-grace-guest-overrides.mjs).
BEGIN;

ALTER TABLE public.membership_expiry_policy_assignment
  DROP CONSTRAINT membership_expiry_policy_assignment_policy_snapshot_check;
ALTER TABLE public.membership_expiry_policy_assignment
  ADD CONSTRAINT membership_expiry_policy_assignment_policy_snapshot_check CHECK (
    policy_snapshot = '{
      "renewal_open_days":90,"renewal_grace_days":90,"renewal_disable_login":true,
      "renewal_change_role":false,"renewal_fallback_role_id":null
    }'::jsonb
    OR (tenant_id = 'ff2df806-b321-4254-b651-3af11fccf1db'::uuid AND policy_snapshot = '{
      "renewal_open_days":90,"renewal_grace_days":90,"renewal_disable_login":true,
      "renewal_change_role":true,"renewal_fallback_role_id":"b640bd84-3d84-4cde-9f27-c3e80edb762f"
    }'::jsonb));

CREATE TABLE public.membership_post_grace_role_override (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id)
    CHECK (tenant_id = 'ff2df806-b321-4254-b651-3af11fccf1db'::uuid),
  history_type text NOT NULL CHECK (history_type = 'member'),
  history_id uuid NOT NULL UNIQUE REFERENCES public.member_membership_history(id),
  member_id uuid NOT NULL REFERENCES public.member(id),
  term_end_date date NOT NULL,
  grace_end_date date NOT NULL CHECK (grace_end_date >= term_end_date),
  basis text NOT NULL CHECK (basis IN ('reconstructed_snapshot', 'expiry_only_assignment')),
  -- The immutable source policy at approval time, so the differing outcome is explainable.
  source_policy jsonb NOT NULL,
  target_role_id uuid NOT NULL REFERENCES public.role(id)
    CHECK (target_role_id = 'b640bd84-3d84-4cde-9f27-c3e80edb762f'::uuid),
  effective_from date NOT NULL,
  approval_source text NOT NULL CHECK (approval_source = 'operator'),
  approval_reference text NOT NULL CHECK (length(trim(approval_reference)) > 0),
  approved_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.membership_post_grace_role_override ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.membership_post_grace_role_override FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.membership_post_grace_role_override TO service_role;

CREATE FUNCTION public.guard_membership_post_grace_role_override()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE h public.member_membership_history%ROWTYPE;
  a public.membership_expiry_policy_assignment%ROWTYPE;
  source jsonb;
  grace integer;
  expected_grace_end date;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Post-grace role overrides are immutable';
  END IF;
  SELECT * INTO h FROM public.member_membership_history WHERE id = NEW.history_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Post-grace override history not found'; END IF;
  IF h.tenant_id IS DISTINCT FROM NEW.tenant_id OR h.member_id IS DISTINCT FROM NEW.member_id
    OR h.term_end_date IS DISTINCT FROM NEW.term_end_date
    OR h.expiry_enforced_at IS NOT NULL
    OR h.status IN ('cancelled', 'void', 'scheduled')
    OR NOT EXISTS (SELECT FROM public.member m WHERE m.id = NEW.member_id AND m.tenant_id = NEW.tenant_id)
    THEN RAISE EXCEPTION 'Post-grace override history/owner binding is invalid'; END IF;
  -- A completed or pending expiry journal already fixed the outcome.
  IF EXISTS (SELECT FROM public.membership_expiry_action x WHERE x.tenant_id = NEW.tenant_id
      AND x.history_type = 'member' AND x.history_id = NEW.history_id)
    THEN RAISE EXCEPTION 'Post-grace override history already has an expiry journal'; END IF;
  PERFORM 1 FROM public.role r WHERE r.id = NEW.target_role_id AND r.tenant_id = NEW.tenant_id
    AND r.name = 'CPD Guest' AND coalesce(r.is_admin, false) = false
    AND coalesce(r.is_tenant_admin, false) = false FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Post-grace override target role unavailable'; END IF;

  IF NEW.basis = 'reconstructed_snapshot' THEN
    IF h.commitment_snapshot IS NULL OR jsonb_typeof(h.commitment_snapshot->'config') IS DISTINCT FROM 'object'
      THEN RAISE EXCEPTION 'Post-grace override requires a purchase snapshot'; END IF;
    source := jsonb_build_object(
      'renewal_open_days', h.commitment_snapshot->'config'->'renewal_open_days',
      'renewal_grace_days', h.commitment_snapshot->'config'->'renewal_grace_days',
      'renewal_disable_login', h.commitment_snapshot->'config'->'renewal_disable_login',
      'renewal_change_role', h.commitment_snapshot->'config'->'renewal_change_role',
      'renewal_fallback_role_id', h.commitment_snapshot->'config'->'renewal_fallback_role_id');
    grace := (h.commitment_snapshot->'config'->>'renewal_grace_days')::integer;
    -- Rolling terms anchor grace at the next start (the day after term end).
    expected_grace_end := CASE WHEN h.term_key IS NOT NULL OR h.commitment_snapshot->>'start_mode' = 'immediate'
        OR h.commitment_snapshot->'config'->>'start_mode' = 'immediate'
      THEN h.membership_renewal_date + grace ELSE h.term_end_date + grace END;
    IF h.term_key IS NOT NULL AND h.membership_renewal_date IS DISTINCT FROM h.term_end_date + 1
      THEN RAISE EXCEPTION 'Post-grace override term dates are inconsistent'; END IF;
  ELSIF NEW.basis = 'expiry_only_assignment' THEN
    SELECT * INTO a FROM public.membership_expiry_policy_assignment
      WHERE history_id = NEW.history_id AND tenant_id = NEW.tenant_id FOR SHARE;
    IF NOT FOUND OR a.member_id IS DISTINCT FROM NEW.member_id OR a.expiry_date IS DISTINCT FROM NEW.term_end_date
      THEN RAISE EXCEPTION 'Post-grace override requires the expiry-only assignment'; END IF;
    source := a.policy_snapshot;
    grace := (a.policy_snapshot->>'renewal_grace_days')::integer;
    expected_grace_end := a.expiry_date + grace;
  ELSE
    RAISE EXCEPTION 'Unknown post-grace override basis';
  END IF;
  IF source->'renewal_change_role' IS DISTINCT FROM 'false'::jsonb
    OR NEW.source_policy IS DISTINCT FROM source
    OR expected_grace_end IS NULL OR NEW.grace_end_date IS DISTINCT FROM expected_grace_end
    THEN RAISE EXCEPTION 'Post-grace override source policy or grace end does not match'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_membership_post_grace_role_override() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER membership_post_grace_role_override_guard
BEFORE INSERT OR UPDATE OR DELETE ON public.membership_post_grace_role_override
FOR EACH ROW EXECUTE FUNCTION public.guard_membership_post_grace_role_override();

COMMIT;
NOTIFY pgrst, 'reload schema';
