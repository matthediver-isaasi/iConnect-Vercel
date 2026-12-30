-- Industry Content Library: AI generation (story profiles and batched runs).
-- Needs 202801310001 first. No tenant data changes.
--
-- Apply once.

BEGIN;

ALTER TABLE public.industry ADD COLUMN IF NOT EXISTS story_profile JSONB NOT NULL DEFAULT '{}'::jsonb
  CHECK (jsonb_typeof(story_profile) = 'object');

-- Platform-level AI usage belongs to no tenant. Tenant reports filter by tenant_id.
ALTER TABLE public.ai_usage_event ALTER COLUMN tenant_id DROP NOT NULL;

CREATE TABLE IF NOT EXISTS public.industry_generation_job (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  industry_id UUID NOT NULL REFERENCES public.industry(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'completed_with_errors', 'cancelled')),
  options JSONB NOT NULL DEFAULT '{}'::jsonb,
  steps JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(steps) = 'array'),
  revision INTEGER NOT NULL DEFAULT 1,
  lease_until TIMESTAMPTZ,
  created_by_email TEXT,
  updated_by_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- One unfinished run per industry, so two cannot write over each other.
CREATE UNIQUE INDEX IF NOT EXISTS industry_generation_one_running
  ON public.industry_generation_job (industry_id) WHERE status = 'running';
CREATE INDEX IF NOT EXISTS industry_generation_job_recent
  ON public.industry_generation_job (industry_id, created_at DESC);

-- A run is audited when it starts and when its status changes, not every step.
CREATE OR REPLACE FUNCTION public.industry_generation_record() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = NEW.status THEN RETURN NULL; END IF;
  END IF;
  INSERT INTO public.industry_content_audit (entity, action, industry_id, record_id, title, actor_email, after_state)
  VALUES (TG_TABLE_NAME,
    CASE WHEN TG_OP = 'INSERT' THEN 'started'
         WHEN NEW.status = 'running' THEN 'retried'
         ELSE replace(NEW.status, '_', ' ') END,
    NEW.industry_id, NEW.id, NEW.title, NEW.updated_by_email,
    jsonb_build_object('status', NEW.status, 'options', NEW.options, 'steps', NEW.steps));
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS industry_generation_record ON public.industry_generation_job;
CREATE TRIGGER industry_generation_record AFTER INSERT OR UPDATE ON public.industry_generation_job
  FOR EACH ROW EXECUTE FUNCTION public.industry_generation_record();

-- A duplicated industry keeps its story.
CREATE OR REPLACE FUNCTION public.industry_duplicate(p_source UUID, p_code TEXT, p_name TEXT, p_actor TEXT) RETURNS UUID
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE copy_id UUID;
BEGIN
  INSERT INTO public.industry (code, name, description, icon, active, story_profile, updated_by_email)
  SELECT p_code, p_name, description, icon, FALSE, story_profile, p_actor FROM public.industry WHERE id = p_source
  RETURNING id INTO copy_id;
  IF copy_id IS NULL THEN
    RAISE EXCEPTION 'That industry no longer exists' USING ERRCODE = 'PT404';
  END IF;
  INSERT INTO public.industry_content_item
    (industry_id, library_key, type, title, content, refs, status, min_level, creation_method, created_by_email, updated_by_email)
  SELECT copy_id, library_key, type, title, content, refs, status, min_level, creation_method, p_actor, p_actor
  FROM public.industry_content_item WHERE industry_id = p_source;
  RETURN copy_id;
END $$;

ALTER TABLE public.industry_generation_job ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.industry_generation_job FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.industry_generation_job TO service_role;
REVOKE ALL ON FUNCTION public.industry_generation_record() FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
