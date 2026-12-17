-- Composite indexes on public.email_campaign_recipient to eliminate
-- 4,800+ row heap scans per Mailgun webhook lookup, batch claim, and
-- enrichCampaignCounts progress poll.
-- Note: Applied CONCURRENTLY on DEST without locking reads/writes.

CREATE INDEX IF NOT EXISTS idx_email_campaign_recipient_campaign_status
  ON public.email_campaign_recipient (campaign_id, status);

CREATE INDEX IF NOT EXISTS idx_email_campaign_recipient_campaign_email_lower
  ON public.email_campaign_recipient (campaign_id, lower(email));
