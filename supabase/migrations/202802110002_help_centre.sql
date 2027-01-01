-- Help Centre overhaul. Additive only: the released screens keep working after
-- this is applied (help_article keeps its columns, including the text category).
CREATE TABLE IF NOT EXISTS public.help_category (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  description text,
  icon_key text,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.help_category (slug, name, description, icon_key, sort_order) VALUES
  ('getting-started', 'Getting started', 'Sign in, find your way around and take your first steps.', 'compass', 1),
  ('people-membership', 'People & membership', 'Organisations, members and directories.', 'users', 2),
  ('events', 'Events', 'Find, book and manage events and tickets.', 'calendar', 3),
  ('learning-cpd', 'Learning & CPD', 'Courses, learning and professional development.', 'graduation', 4),
  ('community-opportunities', 'Community & opportunities', 'Groups, forums, jobs and volunteering.', 'handshake', 5),
  ('content-resources', 'Content & resources', 'News, articles and resources.', 'book', 6),
  ('website-portal', 'Website & portal', 'Build and manage your website and portal.', 'globe', 7),
  ('communications', 'Communications', 'Email and messages.', 'mail', 8),
  ('forms-operations', 'Forms & operations', 'Forms, submissions and day-to-day processes.', 'clipboard', 9),
  ('finance-balances', 'Finance & balances', 'Payments, invoices and balances.', 'wallet', 10),
  ('sales-fundraising', 'Sales & fundraising', 'Fundraising campaigns, donations and sales.', 'gift', 11),
  ('my-account', 'My account', 'Your profile, preferences and membership.', 'user', 12),
  ('system-access', 'System & access', 'Roles, permissions and settings.', 'shield', 13)
ON CONFLICT (slug) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.help_video (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading','processing','ready','failed')),
  environment text NOT NULL,
  mux_upload_id text,
  mux_asset_id text,
  mux_playback_id text,
  duration_seconds numeric,
  original_filename text,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.help_article
  ADD COLUMN IF NOT EXISTS category_id uuid REFERENCES public.help_category(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS audiences text[] NOT NULL DEFAULT '{members}',
  ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS package_feature text,
  ADD COLUMN IF NOT EXISTS example_question text,
  ADD COLUMN IF NOT EXISTS featured boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS recommended boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS related_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS video_id uuid REFERENCES public.help_video(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS chapters jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS transcript jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS last_reviewed_at date,
  ADD COLUMN IF NOT EXISTS published_at timestamptz;

ALTER TABLE public.help_article DROP CONSTRAINT IF EXISTS help_article_status_check;
ALTER TABLE public.help_article ADD CONSTRAINT help_article_status_check
  CHECK (status IN ('draft','published','archived'));

-- Unpublished edits of a published guide, kept apart so they cannot be served.
CREATE TABLE IF NOT EXISTS public.help_article_draft (
  article_id uuid PRIMARY KEY REFERENCES public.help_article(id) ON DELETE CASCADE,
  data jsonb NOT NULL,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.help_article_revision (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id uuid NOT NULL REFERENCES public.help_article(id) ON DELETE CASCADE,
  action text NOT NULL,
  snapshot jsonb NOT NULL,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS help_article_revision_article_idx
  ON public.help_article_revision (article_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.help_slug_alias (
  slug text PRIMARY KEY,
  article_id uuid NOT NULL REFERENCES public.help_article(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- No viewer identity is kept.
CREATE TABLE IF NOT EXISTS public.help_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id uuid NOT NULL REFERENCES public.help_article(id) ON DELETE CASCADE,
  helpful boolean NOT NULL,
  comment text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.help_article_chunk
  ADD COLUMN IF NOT EXISTS start_seconds integer,
  ADD COLUMN IF NOT EXISTS anchor text;

-- Search is restricted to the guides the asker may read before ranking.
CREATE OR REPLACE FUNCTION public.match_help_guide_chunks(
  query_embedding vector(1536), match_count integer, article_ids uuid[]
) RETURNS TABLE (
  article_id uuid, chunk_index integer, content text, feature_gates text[],
  start_seconds integer, anchor text, similarity double precision
) LANGUAGE sql STABLE SET search_path = public, extensions AS $$
  SELECT c.article_id, c.chunk_index, c.content, c.feature_gates, c.start_seconds, c.anchor,
         1 - (c.embedding <=> query_embedding)
  FROM public.help_article_chunk c
  WHERE c.embedding IS NOT NULL AND c.article_id = ANY (article_ids)
  ORDER BY c.embedding <=> query_embedding
  LIMIT match_count;
$$;
REVOKE ALL ON FUNCTION public.match_help_guide_chunks(vector, integer, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_help_guide_chunks(vector, integer, uuid[]) TO service_role;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['help_category','help_video','help_article_draft','help_article_revision','help_slug_alias','help_feedback'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $$;

-- Place existing guides in the new topics.
UPDATE public.help_article a SET category_id = c.id
FROM public.help_category c
WHERE a.category_id IS NULL AND c.slug = CASE
  WHEN a.slug = 'filling-in-forms' THEN 'forms-operations'
  WHEN a.slug = 'member-and-organisation-directories' THEN 'people-membership'
  WHEN a.slug = 'user-my-bookings' THEN 'events'
  WHEN a.category = 'Getting started' THEN 'getting-started'
  WHEN a.category = 'CRM' THEN 'people-membership'
  WHEN a.category = 'Events' THEN 'events'
  WHEN a.category IN ('Community','Jobs') THEN 'community-opportunities'
  WHEN a.category IN ('Content Publishing','Resources','News & Articles') THEN 'content-resources'
  WHEN a.category = 'Forms' THEN 'forms-operations'
  WHEN a.category = 'Balances' THEN 'finance-balances'
  WHEN a.category = 'Fundraising' THEN 'sales-fundraising'
  WHEN a.category = 'Your account' THEN 'my-account'
END;

UPDATE public.help_article SET audiences = '{members,organisation_contacts,administrators}'
  WHERE slug IN ('getting-started','getting-help');
UPDATE public.help_article SET audiences = '{organisation_contacts}'
  WHERE slug IN ('getting-started-organisation-contact','managing-your-organisation-profile');
UPDATE public.help_article SET audiences = '{administrators}'
  WHERE slug IN ('organisation-onboarding-for-administrators','gocardless-monthly-membership-invoicing',
    'running-in-person-events-checkin','event-sponsors','forms-due-diligence-dashboard',
    'forms-managing-submissions','managing-fundraising-campaigns','creating-resources');
UPDATE public.help_article SET example_question = 'How do I book an event?' WHERE slug = 'browsing-and-booking-events';
UPDATE public.help_article SET example_question = 'How do I update my profile?' WHERE slug = 'your-profile-and-account';
UPDATE public.help_article SET published_at = updated_at WHERE status = 'published' AND published_at IS NULL;

-- First video guide, as a draft until the recording is supplied.
INSERT INTO public.help_article (slug, title, category, category_id, summary, body, status, sort_order,
  required_feature, audiences, tags, example_question, chapters, related_ids)
SELECT 'using-organisations', 'Using the Organisations screen', 'CRM', c.id,
  'Find organisations, configure filters, save filtered views and customise how records are displayed.',
$body$## Open Organisations
Select **Admin** below Ask Bert, expand People & membership, then select Organisations under Records.

## Find the right filter
Use Search filters…, type membership, and select Organisation membership type. This is different from Search organisations…, which searches the records themselves.

## Apply a filter
Select **is any of**, then choose one or more values, for example Employer membership — small teams. Wait for the results to update. Combine filters if you need to.

## Save a filtered view
- Open the No view list and choose Save current as new view...
- Name the view, and choose whether to apply it automatically.
- The saved view stores your filters, columns and sorting.
- Choose Clear filters (no view) to see the full list again.

## Reorder filters
Drag a filter by its six-dot handle to move the ones you use most higher. This does not change any records.

## Choose visible columns
Open Columns, then Configure Columns. Use the eye icon to show or hide a column. The Organisation column is always shown. You can also show your own fields, such as membership type.

## Reorder columns
Drag one column above another, for example Members above Group.

## Switch between list and cards
Use the controls at the top right. The same matching records are shown in a different layout.
$body$,
  'draft', 0, 'crm.organisations', '{administrators}',
  '{organisation,organizations,organisations,filter,search filters,saved views,columns,drag to reorder,list,cards,membership type,CRM}',
  'How do I filter organisations?',
  (SELECT jsonb_agg(jsonb_build_object('title', t, 'start_seconds', NULL, 'anchor', a) ORDER BY n)
     FROM (VALUES (1,'Open Organisations','open-organisations'), (2,'Find the right filter','find-the-right-filter'),
       (3,'Apply a filter','apply-a-filter'), (4,'Save a filtered view','save-a-filtered-view'),
       (5,'Reorder filters','reorder-filters'), (6,'Choose visible columns','choose-visible-columns'),
       (7,'Reorder columns','reorder-columns'), (8,'List and cards','switch-between-list-and-cards')) v(n,t,a)),
  COALESCE((SELECT array_agg(id) FROM public.help_article WHERE slug = 'organisation-onboarding-for-administrators'), '{}')
FROM public.help_category c WHERE c.slug = 'people-membership'
ON CONFLICT (slug) DO NOTHING;
