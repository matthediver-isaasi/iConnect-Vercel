import { supabase } from '../_lib/database.js';
import { syncCampaignEvents, fetchMailgunEvents, fetchMailgunEventPage } from '../_lib/mailgunEventSync.js';
import { recoverCampaignAcceptance, requeueVerifiedUnacceptedProcessing } from '../_lib/campaignAcceptanceRecovery.js';
import { finalizeCampaignDelivery } from '../_lib/campaignClaimJournal.js';
import { syncEventEmailDeliveries } from '../_lib/eventEmailDelivery.js';

const OVERALL_BUDGET_MS = 55_000;
const MIN_USEFUL_BUDGET_MS = 12_000;
const SINGLE_CAMPAIGN_CAP_MS = 45_000;
const MULTI_CAMPAIGN_CAP_MS = 18_000;
const BUDGET_RESERVE_MS = 2_000;
const RECENT_CAMPAIGN_WINDOW_MS = 48 * 60 * 60 * 1000;
const ROTATION_WINDOW_MS = 6 * 60 * 60 * 1000;

function rotateArray(items, slot) {
  if (items.length <= 1) return items;
  const offset = ((slot % items.length) + items.length) % items.length;
  if (offset === 0) return items;
  return [...items.slice(offset), ...items.slice(0, offset)];
}

/**
 * Order campaigns for the scheduled sync cron so that:
 * 1. Active 'sending' campaigns always run acceptance recovery first.
 * 2. Recent engagement-syncable campaigns (last 48h) are prioritized ahead of
 *    older campaigns, and rotated across cron runs so one large recent campaign
 *    cannot permanently starve another recent campaign.
 * 3. Older campaigns in the 30-day window are also rotated across cron runs so
 *    every campaign receives turns over time.
 */
export function orderCampaignsForSync(campaigns, nowMs = Date.now(), rotationWindowMs = ROTATION_WINDOW_MS) {
  const sending = [];
  const recent = [];
  const older = [];
  const recentCutoffMs = nowMs - RECENT_CAMPAIGN_WINDOW_MS;

  for (const campaign of campaigns || []) {
    if (campaign.status === 'sending') {
      sending.push(campaign);
      continue;
    }
    const sentAtMs = campaign.sent_at ? new Date(campaign.sent_at).getTime() : 0;
    if (Number.isFinite(sentAtMs) && sentAtMs >= recentCutoffMs) {
      recent.push(campaign);
    } else {
      older.push(campaign);
    }
  }

  const slot = Math.floor(nowMs / rotationWindowMs);
  return [
    ...sending,
    ...rotateArray(recent, slot),
    ...rotateArray(older, slot),
  ];
}

/**
 * Allocate a fair per-campaign time budget so a single large campaign cannot
 * consume the entire 55s cron window when other campaigns still need syncing.
 */
export function computePerCampaignBudget(remainingMs, remainingCampaignCount) {
  const usable = remainingMs - BUDGET_RESERVE_MS;
  if (usable < MIN_USEFUL_BUDGET_MS) return 0;
  if (remainingCampaignCount <= 1) {
    return Math.min(usable, SINGLE_CAMPAIGN_CAP_MS);
  }
  const fairShare = Math.floor(usable / remainingCampaignCount);
  return Math.min(usable, Math.max(MIN_USEFUL_BUDGET_MS, Math.min(MULTI_CAMPAIGN_CAP_MS, fairShare)));
}

export default async function handler(req, res) {
  const authHeader = req.headers.authorization;
  const cronSecret = process.env.CRON_SECRET;

  if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
    console.log('[cron/sync-mailgun-events] Unauthorized request');
    return res.status(401).json({ error: 'Unauthorized' });
  }

  if (!supabase) {
    return res.status(500).json({ error: 'Database not configured' });
  }

  const startTime = Date.now();

  try {
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

    const { data: campaigns, error: campaignsError } = await supabase
      .from('email_campaign')
      .select('id, tenant_id, from_email, status, sent_at')
      .in('status', ['sent', 'paused', 'sending'])
      .gte('sent_at', thirtyDaysAgo)
      .order('sent_at', { ascending: false });

    if (campaignsError) {
      console.error('[cron/sync-mailgun-events] Failed to fetch campaigns:', campaignsError.message);
      return res.status(500).json({ error: 'Failed to fetch campaigns' });
    }

    const campaignList = campaigns || [];
    console.log(`[cron/sync-mailgun-events] Found ${campaignList.length} campaigns sent in the last 30 days`);

    const tenantDomains = new Map();
    const tenantIds = [...new Set(campaignList.map(c => c.tenant_id))];
    if (tenantIds.length) {
      const { data: tenants, error: tenantsError } = await supabase
        .from('tenant')
        .select('id, settings')
        .in('id', tenantIds);

      if (tenantsError) {
        console.error('[cron/sync-mailgun-events] Failed to fetch tenants:', tenantsError.message);
        return res.status(500).json({ error: 'Failed to fetch tenant settings' });
      }

      for (const t of (tenants || [])) {
        const domain = t.settings?.email_domain?.domain;
        if (domain) tenantDomains.set(t.id, domain);
      }
    }

    // Reconcile unresolved transport outcomes before spending the budget on
    // engagement history, and rotate engagement-syncable campaigns across runs
    // so one large recent campaign cannot starve other campaigns.
    const orderedCampaigns = orderCampaignsForSync(campaignList, startTime);
    let remainingSyncable = orderedCampaigns.filter(
      c => c.status !== 'sending' && tenantDomains.has(c.tenant_id)
    ).length;

    const results = [];
    let campaignsSynced = 0;
    let totalProcessed = 0;
    let totalSkipped = 0;
    let totalErrors = 0;

    for (let idx = 0; idx < orderedCampaigns.length; idx++) {
      if (Date.now()+6000>=startTime+OVERALL_BUDGET_MS) break;
      const campaign = orderedCampaigns[idx];
      if (['sending','paused'].includes(campaign.status)) {
        const domain=tenantDomains.get(campaign.tenant_id);
        if (domain) {
          try {
            const recovered=await recoverCampaignAcceptance(supabase,campaign,domain,fetchMailgunEvents,
              Math.min(startTime+OVERALL_BUDGET_MS-2000,Date.now()+20000));
            if (campaign.status==='sending') {
              // Hands-off one-time auto-requeue for recipients stuck >15m that
              // Mailgun confirmed were never accepted (capped at 1 auto-retry so
              // it can never loop).
              const autoRequeue = await requeueVerifiedUnacceptedProcessing(
                supabase,
                campaign,
                { maxPriorClaims: 1 },
              );
              if (autoRequeue.requeued > 0) {
                console.log(`[Campaign acceptance recovery] Auto-requeued ${autoRequeue.requeued} verified-unsent recipients for ${campaign.id}`);
              }
              if (recovered || autoRequeue.requeued > 0) {
                await finalizeCampaignDelivery(supabase,campaign.id,campaign.tenant_id);
              }
            }
          } catch(error) {
            totalErrors++;
            console.error('[Campaign acceptance recovery] Failed:',campaign.id,error.message);
          }
        }
      }
      // The general engagement synchronizer persists whole recipient snapshots.
      // Do not race it against active send-result writes; the acceptance-only
      // path above uses a processing CAS and never regresses engagement history.
      if (campaign.status==='sending') continue;
      const elapsed = Date.now() - startTime;
      const remaining = OVERALL_BUDGET_MS - elapsed;

      if (remaining < 5_000) {
        console.log(`[cron/sync-mailgun-events] Time budget exhausted after ${campaignsSynced} campaigns, ${orderedCampaigns.length - idx} remaining`);
        break;
      }

      const emailDomain = tenantDomains.get(campaign.tenant_id);
      if (!emailDomain) {
        console.log(`[cron/sync-mailgun-events] Skipping campaign ${campaign.id} - no email domain for tenant ${campaign.tenant_id}`);
        continue;
      }

      const perCampaignBudget = computePerCampaignBudget(remaining, remainingSyncable);
      remainingSyncable = Math.max(0, remainingSyncable - 1);

      if (perCampaignBudget < MIN_USEFUL_BUDGET_MS) {
        console.log(`[cron/sync-mailgun-events] Insufficient time remaining (${Math.round(remaining / 1000)}s) for another campaign, stopping after ${campaignsSynced} synced, ${orderedCampaigns.length - idx} remaining`);
        break;
      }

      try {
        const result = await syncCampaignEvents(campaign, emailDomain, campaign.tenant_id, perCampaignBudget);

        campaignsSynced++;
        totalProcessed += result.processed;
        totalSkipped += result.skipped;
        totalErrors += result.errors;

        results.push({
          campaignId: campaign.id,
          tenantId: campaign.tenant_id,
          processed: result.processed,
          skipped: result.skipped,
          errors: result.errors,
          elapsedSeconds: result.elapsedSeconds,
        });

        if (result.timedOut) {
          console.log(`[cron/sync-mailgun-events] Campaign ${campaign.id} hit its time budget, moving on`);
        }
      } catch (err) {
        console.error(`[cron/sync-mailgun-events] Error syncing campaign ${campaign.id}:`, err.message);
        totalErrors++;
        results.push({
          campaignId: campaign.id,
          tenantId: campaign.tenant_id,
          error: err.message,
        });
      }
    }

    // Event email (confirmation/reminder/follow-up) recovery uses whatever
    // budget the campaigns left. Rows record the domain they were sent from.
    let eventEmailSync = null;
    if (Date.now() + 8000 < startTime + OVERALL_BUDGET_MS) {
      try {
        eventEmailSync = await syncEventEmailDeliveries(supabase, fetchMailgunEvents, {
          defaultDomain: process.env.MAILGUN_DOMAIN || null,
          deadline: startTime + OVERALL_BUDGET_MS - BUDGET_RESERVE_MS,
          fetchNext: fetchMailgunEventPage,
        });
        totalErrors += eventEmailSync.errors;
      } catch (err) {
        totalErrors++;
        console.error('[cron/sync-mailgun-events] Event email recovery failed:', err.message);
        eventEmailSync = { error: err.message };
      }
    }

    const totalElapsed = Math.round((Date.now() - startTime) / 1000);
    console.log(`[cron/sync-mailgun-events] Complete: ${campaignsSynced}/${campaignList.length} campaigns synced, ${totalProcessed} events processed, ${totalSkipped} skipped, ${totalErrors} errors, ${totalElapsed}s`);

    return res.json({
      success: true,
      campaigns_found: campaignList.length,
      event_email_sync: eventEmailSync,
      campaigns_synced: campaignsSynced,
      total_processed: totalProcessed,
      total_skipped: totalSkipped,
      total_errors: totalErrors,
      elapsed_seconds: totalElapsed,
      details: results,
    });
  } catch (error) {
    console.error('[cron/sync-mailgun-events] Error:', error);
    return res.status(500).json({ error: 'Failed to run scheduled Mailgun sync', details: error.message });
  }
}
