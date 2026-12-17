-- Remove the synchronous UPDATE public.email_campaign inside
-- count_iconnect_link_request() so concurrent recipient link clicks
-- never contend on (or deadlock with) the single email_campaign row.
-- Atomic per-recipient click_count, clicked_at, delivered_at, and status
-- updates on public.email_campaign_recipient remain unchanged, and
-- enrichCampaignCounts rolls up authoritative clicked_count/delivered_count
-- from email_campaign_recipient.

CREATE OR REPLACE FUNCTION public.count_iconnect_link_request()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE r public.email_campaign_recipient%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.email_campaign_recipient WHERE id = NEW.recipient_id FOR UPDATE;
  IF NOT FOUND OR r.campaign_id IS DISTINCT FROM NEW.campaign_id THEN
    RAISE EXCEPTION 'Click recipient/campaign mismatch';
  END IF;
  UPDATE public.email_campaign_recipient SET
    click_count = coalesce(click_count, 0) + 1,
    clicked_at = coalesce(clicked_at, NEW.clicked_at, NEW.created_at, now()),
    delivered_at = coalesce(delivered_at, NEW.clicked_at, NEW.created_at, now()),
    status = CASE WHEN status IN ('pending', 'sending', 'processing', 'sent', 'delivered', 'opened') THEN 'clicked' ELSE status END
  WHERE id = r.id;
  RETURN NEW;
END $function$;
