BEGIN;

-- Fix member_start_owner_fence() so a voided admin-started membership no longer
-- blocks a replacement payment arrangement (for example Direct Debit after
-- Admin unpaid membership cancellation voids an unpaid upfront invoice).
-- Paid and unpaid admin-start rows retain their exact existing protections.
DO $$
DECLARE
  definition text;
  needle text := $needle$      IF r.payment_status NOT IN ('paid','voided')
        OR (r.term_end_date >= (now() AT TIME ZONE 'UTC')::date
          AND (candidate_start IS NULL OR candidate_start <= r.term_end_date)) THEN$needle$;
  replacement text := $replacement$      IF r.payment_status NOT IN ('paid','voided')
        OR (r.payment_status IS DISTINCT FROM 'voided'
          AND r.term_end_date >= (now() AT TIME ZONE 'UTC')::date
          AND (candidate_start IS NULL OR candidate_start <= r.term_end_date)) THEN$replacement$;
BEGIN
  SELECT pg_get_functiondef('public.member_start_owner_fence()'::regprocedure) INTO definition;
  IF definition IS NULL THEN
    RAISE EXCEPTION 'public.member_start_owner_fence() not found; review schema before installation';
  END IF;
  IF position('r.payment_status IS DISTINCT FROM ''voided''' IN definition) > 0 THEN
    RAISE EXCEPTION 'member_start_voided_fence_fix already installed; do not replay';
  END IF;
  IF (length(definition) - length(replace(definition, needle, ''))) / length(needle) <> 1 THEN
    RAISE EXCEPTION 'member_start_owner_fence() definition drifted from reviewed source; review before installation';
  END IF;
  EXECUTE replace(definition, needle, replacement);
END $$;

COMMIT;
