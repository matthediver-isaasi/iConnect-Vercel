-- Skip taking a FOR UPDATE row lock on public.email_campaign inside
-- guard_campaign_work() for post-send tracking status updates on
-- public.email_campaign_recipient (delivered, opened, clicked, bounced,
-- complained, unsubscribed, failed, cancelled, sent) where campaign_id
-- is unchanged. Those transitions enforce no lifecycle rule in this
-- trigger; taking FOR UPDATE on the single email_campaign row per
-- email_event / link-click / webhook serialized all tracking traffic
-- behind one tuple lock and saturated PostgREST connections.

CREATE OR REPLACE FUNCTION public.guard_campaign_work()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE c public.email_campaign%rowtype;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.campaign_id IS DISTINCT FROM OLD.campaign_id THEN
    RAISE EXCEPTION 'Campaign work cannot be moved between campaigns' USING ERRCODE = '55000';
  END IF;

  IF TG_TABLE_NAME = 'email_campaign_recipient'
     AND TG_OP = 'UPDATE'
     AND NEW.status NOT IN ('pending', 'processing', 'sending') THEN
    RETURN NEW;
  END IF;

  SELECT * INTO c FROM public.email_campaign WHERE id = NEW.campaign_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Campaign not found' USING ERRCODE = 'P0002'; END IF;

  IF TG_TABLE_NAME = 'email_campaign_recipient' THEN
    IF NEW.status IN ('pending', 'processing', 'sending') AND c.archived_at IS NOT NULL THEN
      RAISE EXCEPTION 'Archived campaign cannot claim recipients; Restore first' USING ERRCODE = '55000';
    END IF;
    IF NEW.status IN ('processing', 'sending') AND
      (TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status) AND c.status <> 'sending' THEN
      RAISE EXCEPTION 'Campaign is not authorized to claim recipients' USING ERRCODE = '55000';
    END IF;
  ELSIF c.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'Archived campaign cannot create delivery work; Restore first' USING ERRCODE = '55000';
  END IF;

  RETURN NEW;
END $function$;
