-- guard_sales_scheduled_whole_invoice() is attached to both
-- sales_accounting_invoice_attempt (no quote_version_id column) and
-- sales_accounting_invoice_link (has quote_version_id).
-- PL/pgSQL plans an entire IF expression before short-circuiting, so
-- referencing NEW.quote_version_id in the same IF as
-- TG_TABLE_NAME='sales_accounting_invoice_link' failed with 42703 on every
-- whole-sale invoice attempt insert. Nest the table check and read
-- quote_version_id via to_jsonb(NEW) so both tables plan cleanly.
CREATE OR REPLACE FUNCTION public.guard_sales_scheduled_whole_invoice()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF (TG_TABLE_NAME = 'sales_accounting_invoice_attempt' OR to_jsonb(NEW)->>'schedule_id' IS NULL) AND EXISTS(
    SELECT 1 FROM sales_commercial_sale s JOIN sales_quote_version v ON v.tenant_id = s.tenant_id AND v.id = s.quote_version_id
    WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.sale_id AND v.billing_schedule IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Scheduled sales cannot use the whole-sale invoice writer';
  END IF;
  IF TG_TABLE_NAME = 'sales_accounting_invoice_link' THEN
    IF to_jsonb(NEW)->>'schedule_id' IS NOT NULL AND NOT EXISTS(
      SELECT 1 FROM sales_invoice_schedule s
      WHERE s.tenant_id = NEW.tenant_id
        AND s.id = (to_jsonb(NEW)->>'schedule_id')::uuid
        AND s.sale_id = NEW.sale_id
        AND s.quote_version_id = (to_jsonb(NEW)->>'quote_version_id')::uuid
        AND s.provider = NEW.provider
    ) THEN
      RAISE EXCEPTION 'Invoice schedule source mismatch';
    END IF;
  END IF;
  RETURN NEW;
END $$;
