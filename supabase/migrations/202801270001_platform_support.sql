-- Support requests from workspace administrators to the isaasi team.
-- Separate from member support (support_ticket): server access only.
--
-- Apply once.

BEGIN;

CREATE TABLE IF NOT EXISTS public.platform_support_ticket (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_number BIGINT GENERATED ALWAYS AS IDENTITY (START WITH 1001) UNIQUE,
  tenant_id UUID NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('bug', 'feature_request', 'how_to', 'general')),
  priority TEXT NOT NULL CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),
  subject TEXT NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 200),
  description TEXT NOT NULL CHECK (char_length(description) BETWEEN 1 AND 10000),
  attachments JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(attachments) = 'array'),
  requester_id TEXT,
  requester_name TEXT NOT NULL DEFAULT '',
  requester_email TEXT NOT NULL,
  -- iconn.app or a test copy: where links in the requester's emails open.
  origin_domain TEXT NOT NULL,
  awaiting_team BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id)
);
CREATE INDEX IF NOT EXISTS platform_support_ticket_tenant ON public.platform_support_ticket (tenant_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS platform_support_ticket_status ON public.platform_support_ticket (status, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.platform_support_reply (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id UUID NOT NULL,
  tenant_id UUID NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  author_type TEXT NOT NULL CHECK (author_type IN ('tenant', 'team')),
  author_name TEXT NOT NULL DEFAULT '',
  author_email TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL CHECK (char_length(message) BETWEEN 1 AND 10000),
  attachments JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(attachments) = 'array'),
  is_internal BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (NOT (is_internal AND author_type = 'tenant')),
  FOREIGN KEY (ticket_id, tenant_id) REFERENCES public.platform_support_ticket (id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS platform_support_reply_ticket ON public.platform_support_reply (ticket_id, created_at);

-- A visible reply moves the ticket on in the same transaction: a workspace reply
-- reopens a resolved or closed ticket. Internal notes change nothing.
CREATE OR REPLACE FUNCTION public.platform_support_apply_reply() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.is_internal THEN RETURN NEW; END IF;
  UPDATE public.platform_support_ticket
     SET awaiting_team = (NEW.author_type = 'tenant'),
         status = CASE WHEN NEW.author_type = 'tenant' AND status IN ('resolved', 'closed') THEN 'open' ELSE status END,
         updated_at = now()
   WHERE id = NEW.ticket_id;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.platform_support_apply_reply() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS platform_support_apply_reply ON public.platform_support_reply;
CREATE TRIGGER platform_support_apply_reply AFTER INSERT ON public.platform_support_reply
  FOR EACH ROW EXECUTE FUNCTION public.platform_support_apply_reply();

ALTER TABLE public.platform_support_ticket ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_support_reply ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_support_ticket, public.platform_support_reply FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.platform_support_ticket, public.platform_support_reply TO service_role;

-- Private attachment bucket, reached only through the server.
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('platform-support', 'platform-support', FALSE, 10485760)
ON CONFLICT (id) DO UPDATE SET public = FALSE, file_size_limit = 10485760;
-- Also guards against any broad storage policy that already exists.
DROP POLICY IF EXISTS platform_support_service_only ON storage.objects;
CREATE POLICY platform_support_service_only ON storage.objects AS RESTRICTIVE
  FOR ALL TO anon, authenticated
  USING (bucket_id <> 'platform-support') WITH CHECK (bucket_id <> 'platform-support');

NOTIFY pgrst, 'reload schema';
COMMIT;
