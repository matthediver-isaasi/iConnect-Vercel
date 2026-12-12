-- Marker table distinguishing never-initialised tenants from tenants whose
-- admin explicitly saved an empty LMIC country list (see api/_lib/tenantLmicCodes.js
-- and api/admin/settings/lmic-countries.js).

CREATE TABLE IF NOT EXISTS public.tenant_lmic_seed (
  tenant_id uuid PRIMARY KEY,
  seeded_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.tenant_lmic_seed ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.tenant_lmic_seed FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tenant_lmic_seed TO service_role;

INSERT INTO public.tenant_lmic_seed (tenant_id)
SELECT DISTINCT c.tenant_id
FROM public.tenant_lmic_country c
JOIN public.tenant t ON t.id = c.tenant_id
ON CONFLICT (tenant_id) DO NOTHING;

NOTIFY pgrst, 'reload schema';
