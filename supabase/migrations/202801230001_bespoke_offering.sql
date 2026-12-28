-- Bespoke: a fourth, enquiry-only commercial offering shown beside the plans,
-- and the enquiries it receives. Nothing here is a subscription: no plan,
-- price, tenant or permission is changed, and nothing is charged.
--
-- Apply once. The offering starts unpublished.

BEGIN;

CREATE TABLE IF NOT EXISTS public.bespoke_offering (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  published BOOLEAN NOT NULL DEFAULT FALSE,
  name TEXT NOT NULL DEFAULT '',
  subtitle TEXT NOT NULL DEFAULT '',
  price_heading TEXT NOT NULL DEFAULT '',
  price_description TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  benefits JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(benefits) = 'array'),
  cta_text TEXT NOT NULL DEFAULT '',
  cta_url TEXT NOT NULL DEFAULT '',
  revision INTEGER NOT NULL DEFAULT 1,
  updated_by_email TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.bespoke_enquiry (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference TEXT NOT NULL UNIQUE,
  submission_key UUID NOT NULL UNIQUE,
  interest TEXT NOT NULL DEFAULT 'bespoke' CHECK (interest = 'bespoke'),
  ip_hash TEXT,
  full_name TEXT NOT NULL,
  job_title TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL,
  organisation_name TEXT NOT NULL,
  telephone TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  member_count TEXT NOT NULL DEFAULT '',
  current_system TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS bespoke_enquiry_created ON public.bespoke_enquiry (created_at DESC);

INSERT INTO public.bespoke_offering (id, name, subtitle, price_heading, price_description, description, benefits, cta_text, cta_url)
VALUES (TRUE, 'Bespoke', 'Built around your organisation.', 'Let’s talk.', 'Individually scoped projects and licensing',
  'A fully tailored iConnect solution, designed and delivered in partnership with your team.',
  '["Strategic consultancy and discovery","Dedicated end-to-end project management","Bespoke development and integrations","Complex data migration and workflows","Tailored implementation, training and support"]'::jsonb,
  'Discuss your project', '/saas/bespoke')
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.bespoke_offering ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bespoke_enquiry ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bespoke_offering, public.bespoke_enquiry FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, UPDATE ON public.bespoke_offering TO service_role;
GRANT SELECT, INSERT ON public.bespoke_enquiry TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
