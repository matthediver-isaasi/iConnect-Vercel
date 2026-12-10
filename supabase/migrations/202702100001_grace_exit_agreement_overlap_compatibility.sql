-- Exclude verified payment-grace-exited history rows from the agreement
-- overlap check in enforce_rolling_membership_commitment, matching the
-- member_membership_history_rolling_no_overlap GiST index and
-- membership_restart_superseded_history(id).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE OR REPLACE FUNCTION public.membership_payment_grace_exited_history(p_history_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM public.membership_payment_grace_exit e
    JOIN public.member_membership_history h
      ON h.payment_grace_exit_id = e.id AND h.id = e.history_id
    WHERE e.history_id = p_history_id
  );
$$;
REVOKE ALL ON FUNCTION public.membership_payment_grace_exited_history(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.membership_payment_grace_exited_history(uuid) TO authenticated, service_role;

DO $patch$
DECLARE
  definition text;
  anchor text := 'AND NOT public.membership_restart_superseded_history(id)';
BEGIN
  IF to_regprocedure('public.enforce_rolling_membership_commitment()') IS NULL THEN
    RETURN;
  END IF;
  definition := pg_get_functiondef('public.enforce_rolling_membership_commitment()'::regprocedure);
  IF position('membership_payment_grace_exited_history' IN definition) > 0 THEN
    RETURN;
  END IF;
  IF position(anchor IN definition) = 0 THEN
    RAISE EXCEPTION 'Expected overlap anchor missing from enforce_rolling_membership_commitment';
  END IF;
  definition := replace(
    definition,
    anchor,
    anchor || ' AND NOT public.membership_payment_grace_exited_history(id)'
  );
  EXECUTE definition;
END $patch$;

COMMIT;
