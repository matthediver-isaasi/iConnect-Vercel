-- Sample events, learning and community content: what removal needs from the
-- database. Functions only; no tables and no data changes.
--
-- 1. Group membership history is written by triggers and the server may not
--    delete it, so a removed sample group would leave its history behind.
-- 2. One more column for the reference check on tables the server cannot read.
--
-- Needs public.sample_register (20261230_sample_register.sql). Without this
-- update the Industry Content Library is not used for new workspaces.
-- Idempotent - safe to re-run.

-- Purges the history of one deleted group that is listed as sample content.
-- A group that still exists, or was never a sample, is left alone.
CREATE OR REPLACE FUNCTION public.sample_purge_group_history(p_tenant_id uuid, p_group_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  removed integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.sample_register
                  WHERE tenant_id = p_tenant_id AND kind = 'record'
                    AND source = 'member_group' AND ref = p_group_id::text)
     OR EXISTS (SELECT 1 FROM public.member_group WHERE id = p_group_id) THEN
    RETURN 0;
  END IF;
  DELETE FROM public.member_group_membership_history
   WHERE tenant_id = p_tenant_id AND group_id = p_group_id;
  GET DIAGNOSTICS removed = ROW_COUNT;
  DELETE FROM public.member_group_history_group
   WHERE tenant_id = p_tenant_id AND group_id = p_group_id;
  RETURN removed;
END;
$$;

REVOKE ALL ON FUNCTION public.sample_purge_group_history(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sample_purge_group_history(uuid, uuid) TO service_role;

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
    ])) OR NOT (p_column = ANY (ARRAY['member_id', 'organization_id', 'event_id', 'simple_event_id', 'complex_event_id'])) THEN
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

NOTIFY pgrst, 'reload schema';
