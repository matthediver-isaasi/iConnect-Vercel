-- Deleting a whole tenant was refused once it had a campaign that was not a
-- draft (new workspaces get sample sent campaigns). Only the tenant being
-- deleted by platform_delete_tenant is exempt; every other campaign rule,
-- including the checks for unfinished delivery, stays.
--
-- Apply once. Changes no data.

BEGIN;

CREATE OR REPLACE FUNCTION public.guard_campaign_lifecycle()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE permitted boolean; old_content jsonb; new_content jsonb;
  mutable_fields text[]:=ARRAY[
    'archived_at','updated_at',
    'sent_count','delivered_count','opened_count','clicked_count','bounced_count',
    'unsubscribed_count','complained_count','failed_count',
    'category_review_required','category_review_reason','category_review_marked_at',
    'deleted_category_id','deleted_category_name'
  ];
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.archived_at IS NOT NULL THEN
      RAISE EXCEPTION 'Use campaign lifecycle Archive' USING ERRCODE='55000';
    END IF;
    RETURN NEW;
  END IF;
  SELECT EXISTS(SELECT 1 FROM public.campaign_lifecycle_permit
    WHERE transaction_id=txid_current() AND campaign_id=OLD.id) INTO permitted;
  IF TG_OP='DELETE' THEN
    -- Preserve the existing tenant/group guarded draft-delete contract.
    IF NOT permitted AND (OLD.status<>'draft' OR OLD.archived_at IS NOT NULL)
       -- Set only inside platform_delete_tenant, for that transaction.
       AND OLD.tenant_id::text IS DISTINCT FROM NULLIF(current_setting('app.deleting_tenant', true), '') THEN
      RAISE EXCEPTION 'Use campaign lifecycle Delete' USING ERRCODE='55000';
    END IF;
    PERFORM public.campaign_lifecycle_assert_idle(OLD.id);
    IF EXISTS(SELECT 1 FROM public.campaign_survey_delivery WHERE campaign_id=OLD.id) THEN
      RAISE EXCEPTION 'Campaign has protected survey provenance; use Archive instead' USING ERRCODE='55000';
    END IF;
    DELETE FROM public.member_inbox_message_state s USING public.email_campaign_recipient r
      WHERE r.campaign_id=OLD.id AND s.recipient_id=r.id AND s.tenant_id=OLD.tenant_id;
    RETURN OLD;
  END IF;
  IF NEW.archived_at IS DISTINCT FROM OLD.archived_at AND NOT permitted THEN
    RAISE EXCEPTION 'Use campaign lifecycle Archive or Restore' USING ERRCODE='55000';
  END IF;
  IF NEW.archived_at IS NOT NULL AND NEW.status IN ('scheduled','preparing','sending','paused') THEN
    RAISE EXCEPTION 'Archived campaigns cannot enter delivery; Restore first' USING ERRCODE='55000';
  END IF;
  IF OLD.archived_at IS NOT NULL THEN
    -- Deny new/future content fields by default. Tracking counters remain
    -- writable for late webhooks and live-count enrichment. Lifecycle's private
    -- capability permits archive metadata only, not concurrent content edits.
    old_content:=to_jsonb(OLD)-mutable_fields;
    new_content:=to_jsonb(NEW)-mutable_fields;
    -- Category deletion may clear a now-invalid category and mark review.
    -- Never allow assigning/replacing an archived campaign's category.
    IF to_jsonb(NEW)->>'communication_category_id' IS NULL
      AND to_jsonb(NEW)->>'category_review_required'='true'
      AND to_jsonb(NEW)->>'deleted_category_id' IS NOT NULL
      AND to_jsonb(NEW)->'category_review_reason'->>'code'='deleted_communication_category' THEN
      old_content:=old_content-'communication_category_id';
      new_content:=new_content-'communication_category_id';
    END IF;
    IF new_content IS DISTINCT FROM old_content THEN
      RAISE EXCEPTION 'Archived campaign content is read-only; Restore before editing' USING ERRCODE='55000';
    END IF;
  END IF;
  RETURN NEW;
END $function$;

COMMIT;
