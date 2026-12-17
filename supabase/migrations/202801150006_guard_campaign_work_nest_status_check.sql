-- Fix PL/pgSQL field-resolution error (`record "new" has no field "status"`)
-- in public.guard_campaign_work() when triggered on public.campaign_preparation
-- (which has no `status` column). Nesting the `NEW.status` check inside
-- `IF TG_TABLE_NAME = 'email_campaign_recipient' THEN` ensures PL/pgSQL never
-- plans or evaluates `NEW.status` for other tables sharing this trigger.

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

  IF TG_TABLE_NAME = 'email_campaign_recipient' THEN
    IF TG_OP = 'UPDATE' AND NEW.status NOT IN ('pending', 'processing', 'sending') THEN
      RETURN NEW;
    END IF;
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
