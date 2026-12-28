-- Customer case studies for the iConnect website, managed in platform admin.
-- Creates one new table and the first (published) story. Nothing else changes.
--
-- Apply once.

BEGIN;

CREATE TABLE IF NOT EXISTS public.case_study (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  organisation_name TEXT NOT NULL,
  organisation_type TEXT NOT NULL DEFAULT '',
  headline TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  challenge TEXT NOT NULL DEFAULT '',
  change TEXT NOT NULL DEFAULT '',
  impact TEXT NOT NULL DEFAULT '',
  story_html TEXT NOT NULL DEFAULT '',
  stats JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(stats) = 'array'),
  video_playback_id TEXT NOT NULL DEFAULT '',
  video_shape TEXT NOT NULL DEFAULT 'portrait' CHECK (video_shape IN ('portrait', 'landscape')),
  video_caption TEXT NOT NULL DEFAULT '',
  logo_url TEXT NOT NULL DEFAULT '',
  poster_url TEXT NOT NULL DEFAULT '',
  thumbnail_url TEXT NOT NULL DEFAULT '',
  pdf_url TEXT NOT NULL DEFAULT '',
  seo_title TEXT NOT NULL DEFAULT '',
  seo_description TEXT NOT NULL DEFAULT '',
  featured BOOLEAN NOT NULL DEFAULT FALSE,
  published BOOLEAN NOT NULL DEFAULT FALSE,
  display_order INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 1,
  updated_by_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS case_study_one_featured ON public.case_study (featured) WHERE featured;

INSERT INTO public.case_study (slug, organisation_name, organisation_type, headline, summary, challenge, change, impact,
  stats, video_playback_id, video_caption, featured, published)
VALUES ('graduate-futures-institute', 'Graduate Futures Institute', 'Professional body',
  'More time for members. A system the whole team uses.',
  'How Graduate Futures Institute moved from spreadsheets and an underused CRM to one platform the whole team uses every day.',
  'A passionate team was relying on spreadsheets and an underused CRM. An internal replacement project had not delivered the system they needed.',
  'iConnect brought membership, the website, portal, events, sponsorship and the job board together. Communities of Practice gained the tools to connect, share resources and run their own activities.',
  'The whole team now uses iConnect in their daily work, with less time absorbed by administration and more time to support members.',
  '[{"value":"5,000+","label":"Individual members through university memberships"},{"value":"200+","label":"Organisational memberships"},{"value":"All 12","label":"Staff using iConnect daily"}]',
  'M00500H2dgodjBetBo01lb78Jtrtks4uqn6YqoU38Rjavc', 'Mat Henderson, CEO and founder of isaasi', TRUE, TRUE)
ON CONFLICT (slug) DO NOTHING;

ALTER TABLE public.case_study ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.case_study FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.case_study TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
