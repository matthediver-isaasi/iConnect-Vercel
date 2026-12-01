-- Automatic adoption of a new production release by the authenticated funnel
-- workers (owner-approved policy, 1 December 2026).
--
-- Previously only the explicitly recorded `verified_release` could report
-- health, so every production deploy paused funnel checkout until an operator
-- re-verified the commit. The application already admits only an authenticated
-- (CRON_SECRET) production runtime (VERCEL_ENV=production) with a valid commit
-- SHA; this function now adopts that release when the existing activation
-- contract is in force. Compatibility remains enforced by runtime/reader/worker
-- version 1 and the installed-schema check. Activation itself is never granted
-- here: disabled workers, a missing verified release or incomplete schema still
-- require the manual path. A release replaced within the last ten minutes is not
-- re-adopted, so an invocation finishing on the outgoing deployment cannot flip
-- production back. Each adoption is appended to verification_evidence.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION public.event_funnel_worker_admission(p_worker text,p_version integer,p_release text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.event_funnel_rollout; ready jsonb; updates jsonb; recently_replaced boolean;
BEGIN
 IF p_worker NOT IN ('recovery','reversals') OR p_worker IS NULL OR p_version IS DISTINCT FROM 1 THEN
   RAISE EXCEPTION 'Unsupported funnel worker' USING ERRCODE='22023';
 END IF;
 -- Row lock serializes concurrent adoption by both schedules.
 SELECT * INTO r FROM public.event_funnel_rollout WHERE singleton FOR UPDATE;
 IF r.verified_release IS NULL OR p_release IS NULL OR p_release !~ '^[a-f0-9]{40,64}$' THEN
   RETURN jsonb_build_object('version',1,'enabled',false);
 END IF;
 IF p_release IS DISTINCT FROM r.verified_release THEN
   IF NOT (r.workers_enabled AND r.reader_version=1 AND r.worker_version=1
       AND coalesce((public.event_funnel_readiness()->>'schemaReady')::boolean,false)) THEN
     RETURN jsonb_build_object('version',1,'enabled',false);
   END IF;
   updates := CASE WHEN jsonb_typeof(r.verification_evidence->'releaseUpdates')='array'
     THEN r.verification_evidence->'releaseUpdates' ELSE '[]'::jsonb END;
   SELECT EXISTS(SELECT 1 FROM jsonb_array_elements(updates) e
     WHERE jsonb_typeof(e)='object' AND e->>'from'=p_release
       AND coalesce(e->>'at','') ~ '^\d{4}-\d{2}-\d{2}[T ]'
       AND (e->>'at')::timestamptz > clock_timestamp()-interval '10 minutes')
     INTO recently_replaced;
   IF recently_replaced THEN
     RETURN jsonb_build_object('version',1,'enabled',false);
   END IF;
   updates := updates || jsonb_build_array(jsonb_build_object(
     'at',clock_timestamp(),'from',r.verified_release,'to',p_release,
     'evidence','Automatic: authenticated production scheduled worker ('||p_worker||') reported this release with runtime version 1',
     'approvedBy','automatic production release adoption (owner-approved policy 2026-12-01)'));
   -- Retain the most recent 50 release updates.
   IF jsonb_array_length(updates) > 50 THEN
     SELECT jsonb_agg(e ORDER BY o) INTO updates FROM jsonb_array_elements(updates) WITH ORDINALITY t(e,o)
       WHERE o > jsonb_array_length(updates)-50;
   END IF;
   UPDATE public.event_funnel_rollout
     SET verified_release=p_release,
         verification_evidence=jsonb_set(verification_evidence,'{releaseUpdates}',updates)
     WHERE singleton;
 END IF;
 INSERT INTO public.event_funnel_worker_health(worker,runtime_version,release,seen_at)
   VALUES(p_worker,p_version,p_release,clock_timestamp())
   ON CONFLICT(worker) DO UPDATE SET runtime_version=excluded.runtime_version,
     release=excluded.release,seen_at=excluded.seen_at;
 ready:=public.event_funnel_readiness();
 -- Recovery must remain available when NEW purchasing is paused.
 RETURN jsonb_build_object('version',1,'enabled',ready->'workersEnabled');
END $$;
REVOKE ALL ON FUNCTION public.event_funnel_worker_admission(text,integer,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.event_funnel_worker_admission(text,integer,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
