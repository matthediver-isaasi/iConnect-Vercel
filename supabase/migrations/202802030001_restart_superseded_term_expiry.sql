-- A restarted cancelled Direct Debit or card plan ends by marking the replaced
-- term 'expired' (apply_post_grace_record_dates). The commitment guard compared
-- that old term with the new agreement and rejected it, so a paid restart could
-- never be completed. Allow exactly that status-only change on a term already
-- linked to restart supersession evidence. Changes no rows.
BEGIN;
DO $migration$
DECLARE
  source text := pg_get_functiondef('public.enforce_rolling_membership_commitment()'::regprocedure);
  anchor text := '  -- post_grace_exact_date_transition_v1';
BEGIN
  IF position('restart_superseded_term_expiry_v1' IN source) > 0 THEN RETURN; END IF;
  IF (length(source) - length(replace(source, anchor, ''))) / length(anchor) <> 1 THEN
    RAISE EXCEPTION 'Commitment guard differs from the reviewed definition';
  END IF;
  EXECUTE replace(source, anchor, $block$  -- restart_superseded_term_expiry_v1
  IF TG_OP='UPDATE' AND TG_TABLE_NAME='member_membership_history' THEN
    IF to_jsonb(NEW)->>'status'='expired'
      AND to_jsonb(NEW)-ARRAY['status','updated_at'] = to_jsonb(OLD)-ARRAY['status','updated_at']
      AND public.membership_restart_superseded_history((to_jsonb(OLD)->>'id')::uuid)
    THEN RETURN NEW; END IF;
  END IF;
$block$ || anchor);
END
$migration$;
COMMIT;
