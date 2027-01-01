-- Which standard tours each person has closed. Server (service role) only.
CREATE TABLE IF NOT EXISTS public.tour_progress (
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  person_key text NOT NULL,
  tour_key text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  status text NOT NULL CHECK (status IN ('completed', 'dismissed')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, person_key, tour_key)
);
ALTER TABLE public.tour_progress ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.tour_progress FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tour_progress TO service_role;
