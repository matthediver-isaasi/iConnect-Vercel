-- Industry Content Library: platform-level sample content, edited in platform admin.
-- New tables, functions and one private bucket only. No tenant data changes.
-- Server access only; every change and deletion is written to an audit table.
--
-- Apply once.

BEGIN;

CREATE TABLE IF NOT EXISTS public.industry (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Saved on workspaces as their organisation type, so it never changes.
  code TEXT NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9_]{2,60}$'),
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 200),
  icon TEXT NOT NULL DEFAULT 'MoreHorizontal',
  active BOOLEAN NOT NULL DEFAULT FALSE,
  display_order INTEGER NOT NULL DEFAULT 1000,
  revision INTEGER NOT NULL DEFAULT 1,
  updated_by_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  content_changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS industry_name_unique ON public.industry (lower(name));

CREATE TABLE IF NOT EXISTS public.industry_content_item (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  industry_id UUID NOT NULL REFERENCES public.industry(id) ON DELETE CASCADE,
  -- How items refer to each other; kept when an industry is duplicated.
  library_key TEXT NOT NULL CHECK (library_key ~ '^[a-z0-9_-]{3,80}$'),
  -- Types are defined in the application registry, so new ones need no migration.
  type TEXT NOT NULL CHECK (type ~ '^[a-z0-9_]{2,60}$'),
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  content JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(content) = 'object'),
  refs JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(refs) = 'array'),
  status TEXT NOT NULL DEFAULT 'inactive' CHECK (status IN ('active', 'inactive')),
  min_level TEXT CHECK (min_level IN ('core', 'growth', 'pro')),
  creation_method TEXT NOT NULL DEFAULT 'manual' CHECK (creation_method IN ('manual', 'ai')),
  revision INTEGER NOT NULL DEFAULT 1,
  created_by_email TEXT,
  updated_by_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (industry_id, library_key)
);

-- Uploaded files are never overwritten, so copies of an item may share them.
CREATE TABLE IF NOT EXISTS public.industry_content_asset (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('image', 'document')),
  file_name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  storage_path TEXT NOT NULL UNIQUE,
  uploaded_by_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.industry_content_audit (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entity TEXT NOT NULL,
  action TEXT NOT NULL,
  industry_id UUID,
  record_id UUID NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  actor_email TEXT,
  before_state JSONB,
  after_state JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS industry_content_audit_industry ON public.industry_content_audit (industry_id, id DESC);

CREATE OR REPLACE FUNCTION public.industry_content_record() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  old_row JSONB := CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END;
  new_row JSONB := CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END;
  row_now JSONB := COALESCE(new_row, old_row);
  what TEXT := CASE TG_OP WHEN 'INSERT' THEN 'created' WHEN 'DELETE' THEN 'deleted' ELSE 'updated' END;
  owner_id UUID;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- The "last updated" stamp is not a change of its own.
    IF old_row - 'content_changed_at' = new_row - 'content_changed_at' THEN RETURN NULL; END IF;
    IF old_row->>'status' IS DISTINCT FROM new_row->>'status' THEN
      what := CASE new_row->>'status' WHEN 'active' THEN 'activated' ELSE 'deactivated' END;
    ELSIF old_row->>'active' IS DISTINCT FROM new_row->>'active' THEN
      what := CASE new_row->>'active' WHEN 'true' THEN 'activated' ELSE 'deactivated' END;
    END IF;
  END IF;

  owner_id := CASE TG_TABLE_NAME
    WHEN 'industry' THEN (row_now->>'id')::uuid
    ELSE (row_now->>'industry_id')::uuid END;

  INSERT INTO public.industry_content_audit (entity, action, industry_id, record_id, title, actor_email, before_state, after_state)
  VALUES (TG_TABLE_NAME, what, owner_id, (row_now->>'id')::uuid,
    COALESCE(row_now->>'title', row_now->>'name', row_now->>'file_name', ''),
    -- A delete carries no editor, so the deleting function names one.
    COALESCE(NULLIF(current_setting('app.industry_actor', TRUE), ''), row_now->>'updated_by_email', row_now->>'uploaded_by_email'),
    old_row, new_row);

  IF TG_TABLE_NAME = 'industry_content_item' THEN
    UPDATE public.industry SET content_changed_at = clock_timestamp() WHERE id = owner_id;
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS industry_content_record ON public.industry;
CREATE TRIGGER industry_content_record AFTER INSERT OR UPDATE OR DELETE ON public.industry
  FOR EACH ROW EXECUTE FUNCTION public.industry_content_record();
DROP TRIGGER IF EXISTS industry_content_record ON public.industry_content_item;
CREATE TRIGGER industry_content_record AFTER INSERT OR UPDATE OR DELETE ON public.industry_content_item
  FOR EACH ROW EXECUTE FUNCTION public.industry_content_record();
DROP TRIGGER IF EXISTS industry_content_record ON public.industry_content_asset;
CREATE TRIGGER industry_content_record AFTER INSERT OR UPDATE OR DELETE ON public.industry_content_asset
  FOR EACH ROW EXECUTE FUNCTION public.industry_content_record();

-- The setup wizard requires a choice, so one industry must stay on offer.
CREATE OR REPLACE FUNCTION public.industry_keep_one_active() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.active AND NOT NEW.active THEN
    PERFORM pg_advisory_xact_lock(hashtext('industry_keep_one_active'));
    IF NOT EXISTS (SELECT 1 FROM public.industry WHERE active AND id <> NEW.id) THEN
      RAISE EXCEPTION 'At least one industry must stay active' USING ERRCODE = 'PT409';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS industry_keep_one_active ON public.industry;
CREATE TRIGGER industry_keep_one_active BEFORE UPDATE OF active ON public.industry
  FOR EACH ROW EXECUTE FUNCTION public.industry_keep_one_active();

-- One row per industry with its counts, as a single value (no row cap).
CREATE OR REPLACE FUNCTION public.industry_content_overview() RETURNS JSONB
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT COALESCE(jsonb_agg(row_data ORDER BY display_order, name), '[]'::jsonb) FROM (
    SELECT i.display_order, i.name, jsonb_build_object(
      'id', i.id, 'code', i.code, 'name', i.name, 'description', i.description, 'icon', i.icon,
      'active', i.active, 'revision', i.revision,
      'item_count', count(c.id), 'active_count', count(c.id) FILTER (WHERE c.status = 'active'),
      'last_updated', GREATEST(i.updated_at, i.content_changed_at)) AS row_data
    FROM public.industry i LEFT JOIN public.industry_content_item c ON c.industry_id = i.id
    GROUP BY i.id) rows
$$;

-- A new industry with a copy of everything in another. Starts switched off.
CREATE OR REPLACE FUNCTION public.industry_duplicate(p_source UUID, p_code TEXT, p_name TEXT, p_actor TEXT) RETURNS UUID
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE copy_id UUID;
BEGIN
  INSERT INTO public.industry (code, name, description, icon, active, updated_by_email)
  SELECT p_code, p_name, description, icon, FALSE, p_actor FROM public.industry WHERE id = p_source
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

CREATE OR REPLACE FUNCTION public.industry_content_set_status(p_industry UUID, p_ids UUID[], p_status TEXT, p_actor TEXT) RETURNS INTEGER
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE changed INTEGER;
BEGIN
  UPDATE public.industry_content_item
     SET status = p_status, revision = revision + 1, updated_by_email = p_actor, updated_at = now()
   WHERE industry_id = p_industry AND id = ANY(p_ids) AND status <> p_status;
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed;
END $$;

CREATE OR REPLACE FUNCTION public.industry_content_delete(p_industry UUID, p_ids UUID[], p_actor TEXT) RETURNS INTEGER
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE removed INTEGER;
BEGIN
  PERFORM set_config('app.industry_actor', p_actor, TRUE);
  DELETE FROM public.industry_content_item WHERE industry_id = p_industry AND id = ANY(p_ids);
  GET DIAGNOSTICS removed = ROW_COUNT;
  PERFORM set_config('app.industry_actor', '', TRUE);
  RETURN removed;
END $$;

-- The organisation types the setup wizard already uses, with their saved codes.
INSERT INTO public.industry (code, name, description, icon, active, display_order, updated_by_email) VALUES
  ('professional_body', 'Professional body or institute', 'Professional membership and chartered bodies', 'Landmark', TRUE, 10, 'migration'),
  ('trade_association', 'Trade or industry association', 'Industry networks and representative bodies', 'Briefcase', TRUE, 20, 'migration'),
  ('learned_society', 'Learned or specialist society', 'Scientific, academic and specialist societies', 'FlaskConical', TRUE, 30, 'migration'),
  ('charity', 'Charity or non-profit', 'Charities, foundations and voluntary organisations', 'Heart', TRUE, 40, 'migration'),
  ('education', 'Education or training provider', 'Education and professional development', 'GraduationCap', TRUE, 50, 'migration'),
  ('accreditation_body', 'Accreditation or certification body', 'Professional standards and qualifications', 'Award', TRUE, 60, 'migration'),
  ('alumni', 'Alumni network', 'Former students and alumni communities', 'Users', TRUE, 70, 'migration'),
  ('club_community', 'Club or community group', 'Social, sports and faith-based communities', 'MessageCircle', TRUE, 80, 'migration'),
  ('other', 'Other organisation', 'An organisation not listed above', 'MoreHorizontal', TRUE, 2000, 'migration')
ON CONFLICT DO NOTHING;

ALTER TABLE public.industry ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.industry_content_item ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.industry_content_asset ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.industry_content_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.industry, public.industry_content_item, public.industry_content_asset, public.industry_content_audit
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.industry, public.industry_content_item TO service_role;
GRANT SELECT, INSERT ON public.industry_content_asset, public.industry_content_audit TO service_role;

REVOKE ALL ON FUNCTION public.industry_content_record(), public.industry_keep_one_active(),
  public.industry_content_overview(), public.industry_duplicate(UUID, TEXT, TEXT, TEXT),
  public.industry_content_set_status(UUID, UUID[], TEXT, TEXT), public.industry_content_delete(UUID, UUID[], TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.industry_content_overview(), public.industry_duplicate(UUID, TEXT, TEXT, TEXT),
  public.industry_content_set_status(UUID, UUID[], TEXT, TEXT), public.industry_content_delete(UUID, UUID[], TEXT)
  TO service_role;

-- Private library files, reached only through the server.
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('industry-library', 'industry-library', FALSE, 20971520)
ON CONFLICT (id) DO UPDATE SET public = FALSE, file_size_limit = 20971520;
DROP POLICY IF EXISTS industry_library_service_only ON storage.objects;
CREATE POLICY industry_library_service_only ON storage.objects AS RESTRICTIVE
  FOR ALL TO anon, authenticated
  USING (bucket_id <> 'industry-library') WITH CHECK (bucket_id <> 'industry-library');

NOTIFY pgrst, 'reload schema';
COMMIT;
