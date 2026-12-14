// A post-send unsubscribe is engagement history, not an unsent exclusion.
export function isExcludedCampaignRecipient(row) {
  return row.status === 'cancelled' ||
    (row.status === 'unsubscribed' && !row.sent_at && !row.mailgun_message_id);
}

export function campaignRecipientLabel(row) {
  if (row.inbox_published_at) return 'Inbox published — email excluded by consent';
  if (isExcludedCampaignRecipient(row)) {
    if (/hard.bounced address/i.test(row.error_message || '')) return 'Skipped — hard-bounce suppression';
    if (row.status === 'unsubscribed') return 'Skipped — consent exclusion';
    return 'Skipped — not sent';
  }
  if (row.status === 'processing') return 'Awaiting reconciliation';
  if (row.status === 'pending') return 'Queued';
  return row.status;
}

export const RECONCILIATION_GUIDANCE = 'Check the recipient list and provider delivery logs with an administrator. Reconcile existing message evidence before any resend; do not resume, duplicate or retry these recipients to resolve uncertainty.';

export function campaignDisplayStatus(campaign) {
  const summary = campaign.delivery_summary;
  if (campaign.status === 'sending' && summary?.reconciliationAlert) return 'needs_attention';
  if (campaign.status === 'sent' && summary?.failed > 0) return 'completed_with_failures';
  return campaign.status;
}

export const STALE_CLAIM_THRESHOLD_MS = 10 * 60 * 1000;

// When claim timestamps are available, base the alert on actual stale claims
// (>10 minutes) rather than total campaign age so healthy long sends remain
// "Sending". Falls back to the legacy campaign-age rule when no claim rows exist.
export function campaignReconciliationAlert(campaign, processing, now = Date.now(), claimMeta = null) {
  if (!processing) return null;
  if (claimMeta && typeof claimMeta.staleClaimCount === 'number') {
    const stale = claimMeta.staleClaimCount;
    const ended = ['sent', 'failed', 'cancelled', 'paused'].includes(campaign.status);
    if (stale === 0 && !ended) return null;
    const count = stale > 0 ? stale : processing;
    const oldest = claimMeta.oldestClaimedAt ? new Date(claimMeta.oldestClaimedAt).toISOString() : null;
    return {
      count,
      basis: 'stale_claim',
      oldestClaimedAt: oldest,
      message: oldest
        ? `${count} recipient${count === 1 ? '' : 's'} stalled in processing (oldest claim ${oldest}). Use Reconcile with Mailgun to check provider delivery evidence.`
        : `${count} recipient${count === 1 ? '' : 's'} await reconciliation. Use Reconcile with Mailgun to check provider delivery evidence.`,
    };
  }
  const start = Date.parse(campaign.sent_at);
  const created = Date.parse(campaign.created_at);
  const validStart = Number.isFinite(start) && (!Number.isFinite(created) || start >= created) && start <= now;
  const attention = !validStart || now - start >= 30 * 60 * 1000 ||
    ['sent', 'failed', 'cancelled', 'paused'].includes(campaign.status);
  if (!attention) return null;
  return {
    count: processing,
    basis: validStart ? 'campaign_age' : 'unknown_start',
    message: validStart
      ? `${processing} recipients await reconciliation. Campaign started ${new Date(start).toISOString()}; individual processing start times are not recorded.`
      : `${processing} recipients await reconciliation; a reliable campaign start time is unavailable.`,
  };
}
