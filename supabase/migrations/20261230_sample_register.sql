-- Per-tenant register of seeded sample records and assets (Task: safe, removable
-- sample content).
--
-- Tables with an is_sample column keep using it. The register adds what the flag
-- cannot express: records in tables without the flag, seeded storage objects,
-- and an administrator's "Keep this" choice.
--
-- Server-only: RLS is on with no policies and only service_role has grants.
-- Idempotent - safe to re-run.

CREATE TABLE IF NOT EXISTS public.sample_register (
  tenant_id  uuid        NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
  kind       text        NOT NULL CHECK (kind IN ('record', 'asset')),
  source     text        NOT NULL,  -- table name, or storage bucket for assets
  ref        text        NOT NULL,  -- record id, or object path for assets
  kept       boolean     NOT NULL DEFAULT false,
  kept_at    timestamptz,
  kept_by    text,
  snapshot   jsonb,                 -- seeded values, to detect later edits
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, kind, source, ref)
);

CREATE INDEX IF NOT EXISTS idx_sample_register_record
  ON public.sample_register (source, ref) WHERE kind = 'record';

ALTER TABLE public.sample_register ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sample_register FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.sample_register FROM service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sample_register TO service_role;

-- Records seeded by the old method are already flagged; list them too.
INSERT INTO public.sample_register (tenant_id, kind, source, ref)
SELECT tenant_id, 'record', 'member', id::text FROM public.member WHERE is_sample AND tenant_id IS NOT NULL
UNION ALL
SELECT tenant_id, 'record', 'organization', id::text FROM public.organization WHERE is_sample AND tenant_id IS NOT NULL
UNION ALL
SELECT tenant_id, 'record', 'event', id::text FROM public.event WHERE is_sample AND tenant_id IS NOT NULL
UNION ALL
SELECT tenant_id, 'record', 'blog_post', id::text FROM public.blog_post WHERE is_sample AND tenant_id IS NOT NULL
UNION ALL
SELECT tenant_id, 'record', 'resource', id::text FROM public.resource WHERE is_sample AND tenant_id IS NOT NULL
ON CONFLICT DO NOTHING;

-- Some tables that can point at an event, member or organisation are RPC-only:
-- service_role cannot read them. Removal still has to know whether they refer to
-- a sample item, so this answers that one question and nothing else.
CREATE OR REPLACE FUNCTION public.sample_referenced_ids(p_table text, p_column text, p_ids text[])
RETURNS SETOF text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_table IS NULL OR p_column IS NULL OR NOT (p_table = ANY (ARRAY[
      'event_announcement', 'event_announcement_device', 'event_funnel_confirmation',
      'event_funnel_entry', 'event_funnel_entry_request', 'event_funnel_hold',
      'event_funnel_inventory_evidence', 'event_funnel_offer_policy', 'event_funnel_order_booking',
      'event_funnel_session', 'event_funnel_settled_line', 'event_funnel_ticket_entry',
      'event_funnel_training_reservation', 'event_message_thread', 'event_messaging_saved_answer',
      'event_messaging_signal', 'native_survey_attempt'
    ])) OR NOT (p_column = ANY (ARRAY['member_id', 'organization_id', 'event_id', 'simple_event_id'])) THEN
    RAISE EXCEPTION 'Unsupported sample reference check' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = p_table AND column_name = p_column) THEN
    RETURN;
  END IF;
  RETURN QUERY EXECUTE format(
    'SELECT DISTINCT %1$I::text FROM public.%2$I WHERE %1$I::text = ANY ($1)', p_column, p_table)
    USING p_ids;
END;
$$;

REVOKE ALL ON FUNCTION public.sample_referenced_ids(text, text, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sample_referenced_ids(text, text, text[]) TO service_role;
