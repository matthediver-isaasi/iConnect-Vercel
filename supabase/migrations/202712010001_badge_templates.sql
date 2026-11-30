-- Badge templates (Premium Badge Print Station, phase 1).
--
-- A template has one editable draft (badge_template.draft_definition) and an
-- append-only list of published versions. Published versions and image assets
-- are immutable: UPDATE is always rejected and DELETE is only possible when the
-- owning tenant itself is being removed. All tables are service-role only; the
-- admin API enforces tenant scope and the events.badge-templates capability.
--
-- Installation requires owner approval.
BEGIN;

CREATE TABLE IF NOT EXISTS public.badge_template (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  description text CHECK (description IS NULL OR length(description) <= 1000),
  draft_definition jsonb NOT NULL CHECK (jsonb_typeof(draft_definition) = 'object'),
  draft_revision integer NOT NULL DEFAULT 1 CHECK (draft_revision >= 1),
  current_version integer CHECK (current_version IS NULL OR current_version >= 1),
  archived_at timestamptz,
  created_by text,
  updated_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS badge_template_tenant_idx ON public.badge_template (tenant_id, archived_at, name);

CREATE TABLE IF NOT EXISTS public.badge_template_version (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  template_id uuid NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  name text NOT NULL,
  definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'),
  definition_sha256 text NOT NULL CHECK (definition_sha256 ~ '^[a-f0-9]{64}$'),
  render_version integer NOT NULL CHECK (render_version >= 1),
  published_by text,
  published_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (template_id, version),
  FOREIGN KEY (tenant_id, template_id) REFERENCES public.badge_template (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS badge_template_version_tenant_idx ON public.badge_template_version (tenant_id, template_id, version DESC);

-- Content-addressed image blobs (logos, background artwork). Small and
-- immutable, so published versions can always be re-rendered exactly.
CREATE TABLE IF NOT EXISTS public.badge_template_asset (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  mime_type text NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg')),
  width integer NOT NULL CHECK (width > 0),
  height integer NOT NULL CHECK (height > 0),
  byte_size integer NOT NULL CHECK (byte_size BETWEEN 1 AND 2097152),
  content_base64 text NOT NULL,
  original_filename text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, sha256)
);

CREATE OR REPLACE FUNCTION public.badge_template_immutable_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM public.tenant WHERE id = OLD.tenant_id) THEN
    RETURN OLD; -- tenant removal cascade
  END IF;
  RAISE EXCEPTION '% rows are immutable', TG_TABLE_NAME USING ERRCODE = '55000';
END $$;

DROP TRIGGER IF EXISTS badge_template_version_immutable ON public.badge_template_version;
CREATE TRIGGER badge_template_version_immutable BEFORE UPDATE OR DELETE ON public.badge_template_version
FOR EACH ROW EXECUTE FUNCTION public.badge_template_immutable_guard();
DROP TRIGGER IF EXISTS badge_template_asset_immutable ON public.badge_template_asset;
CREATE TRIGGER badge_template_asset_immutable BEFORE UPDATE OR DELETE ON public.badge_template_asset
FOR EACH ROW EXECUTE FUNCTION public.badge_template_immutable_guard();

-- Optimistic draft save. Returns the updated row; PT409 when the draft changed elsewhere.
CREATE OR REPLACE FUNCTION public.save_badge_template_draft(
  p_tenant uuid, p_template uuid, p_expected_revision integer,
  p_name text, p_description text, p_definition jsonb, p_actor text
) RETURNS public.badge_template
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t public.badge_template;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service role required' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(p_definition) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'definition must be an object' USING ERRCODE = '22023'; END IF;
  SELECT * INTO t FROM public.badge_template WHERE id = p_template AND tenant_id = p_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Badge template not found' USING ERRCODE = 'P0002'; END IF;
  IF t.archived_at IS NOT NULL THEN RAISE EXCEPTION 'Archived templates cannot be edited' USING ERRCODE = 'PT409'; END IF;
  IF t.draft_revision IS DISTINCT FROM p_expected_revision THEN
    RAISE EXCEPTION 'This badge template changed elsewhere. Reload before saving.' USING ERRCODE = 'PT409';
  END IF;
  UPDATE public.badge_template SET name = btrim(p_name), description = p_description, draft_definition = p_definition,
    draft_revision = t.draft_revision + 1, updated_by = p_actor, updated_at = now()
  WHERE id = t.id RETURNING * INTO t;
  RETURN t;
END $$;

-- Publish the current draft as the next immutable version. The caller passes
-- the definition it validated; publishing fails if the draft differs.
CREATE OR REPLACE FUNCTION public.publish_badge_template(
  p_tenant uuid, p_template uuid, p_expected_revision integer,
  p_definition jsonb, p_definition_sha256 text, p_render_version integer, p_actor text
) RETURNS public.badge_template_version
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t public.badge_template; v public.badge_template_version; next_version integer;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'service role required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO t FROM public.badge_template WHERE id = p_template AND tenant_id = p_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Badge template not found' USING ERRCODE = 'P0002'; END IF;
  IF t.archived_at IS NOT NULL THEN RAISE EXCEPTION 'Archived templates cannot be published' USING ERRCODE = 'PT409'; END IF;
  IF t.draft_revision IS DISTINCT FROM p_expected_revision OR t.draft_definition IS DISTINCT FROM p_definition THEN
    RAISE EXCEPTION 'This badge template changed elsewhere. Reload before publishing.' USING ERRCODE = 'PT409';
  END IF;
  SELECT COALESCE(max(version), 0) + 1 INTO next_version FROM public.badge_template_version WHERE template_id = t.id;
  INSERT INTO public.badge_template_version (tenant_id, template_id, version, name, definition, definition_sha256, render_version, published_by)
  VALUES (t.tenant_id, t.id, next_version, t.name, t.draft_definition, p_definition_sha256, p_render_version, p_actor)
  RETURNING * INTO v;
  UPDATE public.badge_template SET current_version = next_version, updated_by = p_actor, updated_at = now() WHERE id = t.id;
  RETURN v;
END $$;

ALTER TABLE public.badge_template ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.badge_template_version ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.badge_template_asset ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.badge_template, public.badge_template_version, public.badge_template_asset FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.badge_template TO service_role;
GRANT SELECT, INSERT ON public.badge_template_version, public.badge_template_asset TO service_role;
REVOKE ALL ON FUNCTION public.save_badge_template_draft(uuid, uuid, integer, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.publish_badge_template(uuid, uuid, integer, jsonb, text, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.badge_template_immutable_guard() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_badge_template_draft(uuid, uuid, integer, text, text, jsonb, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.publish_badge_template(uuid, uuid, integer, jsonb, text, integer, text) TO service_role;

-- RBAC: new leaf under Events. Fail closed for every existing and future role
-- except Super Admin; access is granted explicitly in Role Access.
LOCK TABLE public.role IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE public.role_access_item IN SHARE ROW EXCLUSIVE MODE;
DO $$
DECLARE parent uuid;
BEGIN
  SELECT id INTO STRICT parent FROM public.role_access_item WHERE item_key = 'events' AND item_type = 'module' AND is_active;
  IF NOT EXISTS (SELECT 1 FROM public.role_access_item WHERE item_key = 'events.badge-templates') THEN
    INSERT INTO public.role_access_item (item_type, item_key, label, parent_id, display_order, is_active)
    VALUES ('page', 'events.badge-templates', 'Badge Templates', parent, 110, true);
  END IF;
END $$;
UPDATE public.role SET excluded_features =
  CASE WHEN regexp_replace(lower(name), '[ _-]', '', 'g') = 'superadmin'
  THEN array_remove(coalesce(excluded_features, ARRAY[]::text[]), 'events.badge-templates')
  ELSE array_append(coalesce(excluded_features, ARRAY[]::text[]), 'events.badge-templates') END
WHERE regexp_replace(lower(name), '[ _-]', '', 'g') = 'superadmin'
  OR NOT ('events.badge-templates' = ANY (coalesce(excluded_features, ARRAY[]::text[])));
CREATE OR REPLACE FUNCTION public.default_badge_templates_permission() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF regexp_replace(lower(coalesce(NEW.name, '')), '[ _-]', '', 'g') <> 'superadmin'
    AND NOT ('events.badge-templates' = ANY (coalesce(NEW.excluded_features, ARRAY[]::text[]))) THEN
    NEW.excluded_features := array_append(coalesce(NEW.excluded_features, ARRAY[]::text[]), 'events.badge-templates');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS default_badge_templates_permission ON public.role;
CREATE TRIGGER default_badge_templates_permission BEFORE INSERT ON public.role
FOR EACH ROW EXECUTE FUNCTION public.default_badge_templates_permission();

COMMIT;
