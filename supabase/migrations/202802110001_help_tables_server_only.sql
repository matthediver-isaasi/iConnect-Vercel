-- Help Centre content is read and written only by the server (service role).
-- The anon key ships in the web bundle, so without this any visitor could edit
-- help articles and the help search index directly.
ALTER TABLE public.help_article ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.help_article_chunk ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.help_article, public.help_article_chunk FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.help_article, public.help_article_chunk TO service_role;
