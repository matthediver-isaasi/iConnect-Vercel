-- Allow recording/backfilling purchase_order_number on sales_accounting_invoice_link
-- for the Pending Purchase Orders report and PO submission workflow without mutating
-- immutable accepted sales_quote_version snapshots or linkage source fields.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE public.sales_accounting_invoice_link
  ADD COLUMN IF NOT EXISTS purchase_order_number text;

CREATE OR REPLACE FUNCTION public.guard_sales_accounting_invoice_link()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE source_version uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT quote_version_id INTO source_version FROM public.sales_commercial_sale
      WHERE tenant_id = NEW.tenant_id AND id = NEW.sale_id;
    IF source_version IS NULL OR source_version <> NEW.quote_version_id THEN
      RAISE EXCEPTION 'Invoice link quote version must equal sale quote version' USING ERRCODE = '23503';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['provider_invoice_number','provider_invoice_url','provider_status',
      'provider_status_raw','status_refreshed_at','updated_at','purchase_order_number'])
     <> (to_jsonb(OLD) - ARRAY['provider_invoice_number','provider_invoice_url','provider_status',
      'provider_status_raw','status_refreshed_at','updated_at','purchase_order_number']) THEN
    RAISE EXCEPTION 'Accounting invoice linkage source fields are immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $function$;

NOTIFY pgrst, 'reload schema';

COMMIT;
