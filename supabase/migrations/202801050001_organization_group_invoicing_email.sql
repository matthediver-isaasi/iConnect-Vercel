-- Add core invoicing_email column to organization_group so Organisation Groups
-- can store a dedicated billing email alongside their structured invoicing
-- address in public.invoicing_address_private.
ALTER TABLE public.organization_group
  ADD COLUMN IF NOT EXISTS invoicing_email text;
