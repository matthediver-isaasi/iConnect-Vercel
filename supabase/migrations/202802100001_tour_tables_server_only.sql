-- Page tour tables were readable and writable with the public browser key.
-- The app reaches them only through the server (service role).
ALTER TABLE public.tour_group ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tour_step ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.tour_group, public.tour_step FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tour_group, public.tour_step TO service_role;
