-- Campaign claim journal: release unsubmitted claims when a recipient leaves
-- 'processing' without a provider submission (consent cancellation, hard-bounce
-- suppression, unsubscribe, rate-limit failure, ...).
--
-- Before this, those exits left an open, unsubmitted claim behind. Unsubmitted
-- recovery took the first 100 such claims ordered by recipient_id and could
-- never act on them, so a campaign with >=100 cancelled recipients permanently
-- starved recovery of genuinely interrupted recipients.
--
-- Submitted claims are deliberately left untouched: submission_started_at is
-- delivery evidence, and recipients with a submitted claim are reconciled only
-- from positive provider evidence, never by automatic resend.

CREATE OR REPLACE FUNCTION public.campaign_release_claim_on_recipient_exit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 UPDATE public.campaign_batch_claim SET released_at=clock_timestamp()
  WHERE recipient_id=NEW.id AND released_at IS NULL AND submission_started_at IS NULL;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.campaign_release_claim_on_recipient_exit() FROM PUBLIC,anon,authenticated;

DROP TRIGGER IF EXISTS campaign_release_claim_on_recipient_exit ON public.email_campaign_recipient;
CREATE TRIGGER campaign_release_claim_on_recipient_exit
 AFTER UPDATE OF status ON public.email_campaign_recipient
 FOR EACH ROW WHEN (OLD.status='processing' AND NEW.status IS DISTINCT FROM 'processing')
 EXECUTE FUNCTION public.campaign_release_claim_on_recipient_exit();

-- Only claims whose recipient is still processing are recoverable. Filtering
-- here keeps recovery correct even if a stale claim survives some other path.
CREATE OR REPLACE FUNCTION public.campaign_recover_unsubmitted_claims(p_campaign_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE j public.campaign_batch_claim; n integer:=0;
BEGIN
 FOR j IN SELECT c.* FROM public.campaign_batch_claim c
  JOIN public.email_campaign_recipient r ON r.id=c.recipient_id AND r.campaign_id=c.campaign_id
  WHERE c.campaign_id=p_campaign_id
  AND c.released_at IS NULL AND c.submission_started_at IS NULL
  AND c.claimed_at<clock_timestamp()-interval '15 minutes'
  AND r.status='processing' AND r.sent_at IS NULL AND r.mailgun_message_id IS NULL
  ORDER BY c.recipient_id LIMIT 100 FOR UPDATE OF c SKIP LOCKED LOOP
  UPDATE public.email_campaign_recipient SET status='pending'
   WHERE id=j.recipient_id AND campaign_id=p_campaign_id AND status='processing'
   AND sent_at IS NULL AND mailgun_message_id IS NULL
   AND EXISTS(SELECT FROM public.email_campaign WHERE id=p_campaign_id AND status='sending');
  IF FOUND THEN
   UPDATE public.campaign_batch_claim SET released_at=clock_timestamp() WHERE token=j.token;
   n:=n+1;
  END IF;
 END LOOP;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.campaign_recover_unsubmitted_claims(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.campaign_recover_unsubmitted_claims(uuid) TO service_role;

-- Submitted-but-unconfirmed recipients are checked against provider events.
-- Provider event history expires after a few days, so check more per run.
CREATE OR REPLACE FUNCTION public.campaign_acceptance_candidates(p_campaign_id uuid,p_tenant_id uuid)
RETURNS SETOF jsonb LANGUAGE sql SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT to_jsonb(r) FROM public.email_campaign_recipient r
 JOIN public.email_campaign c ON c.id=r.campaign_id AND c.tenant_id=p_tenant_id
 LEFT JOIN public.campaign_acceptance_check x ON x.recipient_id=r.id
 WHERE r.campaign_id=p_campaign_id AND r.status='processing'
 AND c.status IN ('sending','paused') AND c.sent_at<clock_timestamp()-interval '15 minutes'
 ORDER BY x.checked_at NULLS FIRST,r.id LIMIT 100;
$$;
REVOKE ALL ON FUNCTION public.campaign_acceptance_candidates(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.campaign_acceptance_candidates(uuid,uuid) TO service_role;

-- One-off cleanup: release existing stale unsubmitted claims on recipients that
-- already left processing. No recipient row changes; no email is sent.
UPDATE public.campaign_batch_claim c SET released_at=clock_timestamp()
 FROM public.email_campaign_recipient r
 WHERE r.id=c.recipient_id AND c.released_at IS NULL AND c.submission_started_at IS NULL
 AND r.status<>'processing';
