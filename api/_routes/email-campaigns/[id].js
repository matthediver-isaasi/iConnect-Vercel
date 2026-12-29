import { getTenantContext, hasAdminAccess } from '../../_lib/tenantContext.js';
import { getCampaignEmailComposition } from '../../_lib/campaignEmailComposition.js';
import { prepareCampaignBatchRender } from '../../_lib/campaignService.js';
import { supabase } from '../../_lib/database.js';
import { campaignLifecycle, campaignLifecycleError } from '../../_lib/campaignLifecycle.js';
import { readCampaignTimings } from '../../_lib/campaignTimings.js';
import { validateCampaignInboxOption } from '../../_lib/campaignInboxOption.js';
import { getCampaign, updateCampaign, confirmCampaignCategoryReconfiguration, deleteCampaign, duplicateCampaign, cancelCampaign, pauseCampaign, resumeCampaign, getCampaignStats, getClickHeatmapData, getCampaignRecipients } from '../../_lib/campaignService.js';
import { recoverUnsubmittedCampaignClaims, finalizeCampaignDelivery } from '../../_lib/campaignClaimJournal.js';
import { recoverCampaignAcceptance, markVerifiedUnacceptedProcessingFailed, countVerifiedUnacceptedProcessing, requeueVerifiedUnacceptedProcessing, retryFailedCampaignRecipients } from '../../_lib/campaignAcceptanceRecovery.js';
import { fetchMailgunEvents } from '../../_lib/mailgunEventSync.js';

export default async function handler(req, res) {
  const tenantContext = await getTenantContext(req);
  if (!tenantContext.tenantId) {
    return res.status(401).json({ error: 'Unauthorized - workspace required' });
  }

  const { tenantId } = tenantContext;
  const { id } = req.query;
  if (['POST', 'PATCH', 'PUT'].includes(req.method)) {
    if (!tenantContext.isAuthenticated) return res.status(401).json({ error: 'Authentication required' });
    if (tenantContext.tenantMismatch || !await hasAdminAccess(tenantContext)) {
      return res.status(403).json({ error: 'Workspace administrator access required' });
    }
  }
  const lifecycleRequest = req.method === 'DELETE'
    || (req.method === 'POST' && ['archive', 'restore'].includes(req.body?.action));
  if (lifecycleRequest) {
    if (!tenantContext.isAuthenticated) return res.status(401).json({ error: 'Authentication required' });
    if (tenantContext.tenantMismatch || !await hasAdminAccess(tenantContext)) {
      return res.status(403).json({ error: 'Workspace administrator access required to archive, restore or delete campaigns.' });
    }
  }

  if (!id) {
    return res.status(400).json({ error: 'Campaign ID required' });
  }

  if (req.method === 'GET') {
    // Administrative reads share the list endpoint's authority. Group managers
    // retain their separately group-scoped /api/member-campaigns/:id endpoint.
    if (!tenantContext.isAuthenticated) return res.status(401).json({ error: 'Authentication required' });
    if (tenantContext.tenantMismatch || !await hasAdminAccess(tenantContext)) {
      return res.status(403).json({ error: 'Workspace administrator access required' });
    }
    if (req.query.removal === 'true') {
      if (!tenantContext.isAuthenticated) return res.status(401).json({ error: 'Authentication required' });
      if (tenantContext.tenantMismatch || !await hasAdminAccess(tenantContext)) {
        return res.status(403).json({ error: 'Workspace administrator access required' });
      }
      const { data, error } = await supabase.rpc('campaign_removal_eligibility', {
        p_campaign: id, p_tenant: tenantId,
      });
      if (error) {
        const result = campaignLifecycleError(error);
        return res.status(result.statusCode).json(result);
      }
      if (!data) return res.status(503).json({ error: 'Removal eligibility is unavailable.' });
      return res.json(data);
    }
    if (req.query.timings === 'true') {
      if (!tenantContext.isAuthenticated) return res.status(401).json({ error: 'Authentication required' });
      if (tenantContext.tenantMismatch || !await hasAdminAccess(tenantContext)) {
        return res.status(403).json({ error: 'Workspace administrator access required' });
      }
      try {
        const result = await readCampaignTimings(supabase, id, tenantId);
        return result ? res.status(200).json(result) : res.status(404).json({ error: 'Campaign not found' });
      } catch (error) {
        console.error('[Campaign timings] Read failed:', error.code || 'unknown');
        return res.status(500).json({ error: 'Unable to load campaign timings.' });
      }
    }
    const { stats, heatmap } = req.query;

    if (stats === 'true') {
      const result = await getCampaignStats(id, tenantId);
      if (!result.success) {
        return res.status(500).json({ error: result.error });
      }
      return res.json(result);
    }

    if (heatmap === 'true') {
      const result = await getClickHeatmapData(id, tenantId);
      if (!result.success) {
        return res.status(500).json({ error: result.error });
      }
      return res.json(result);
    }

    if (req.query.recipients === 'true') {
      const result = await getCampaignRecipients(id, tenantId);
      if (!result.success) {
        return res.status(500).json({ error: result.error });
      }
      return res.json(result);
    }

    const result = await getCampaign(id, tenantId);
    if (!result.success) {
      return res.status(result.error === 'Campaign not found' ? 404 : 500).json({ error: result.error });
    }

    if (req.query.preview === 'true') {
      const composition = getCampaignEmailComposition(result.campaign);
      if (composition.slotValues) {
        const rendered = prepareCampaignBatchRender(result.campaign, composition);
        // Resolve from the saved campaign, never today's linked template.
        return res.json({ ...result.campaign, design_json: null, html_content: rendered.html, subject: rendered.subject });
      }
    }
    return res.json(result.campaign);
  }

  if (req.method === 'POST') {
    const { action } = req.body || {};
    if (action === 'archive' || action === 'restore') {
      const result = await campaignLifecycle(supabase, id, tenantId, action);
      if (!result.success) return res.status(result.statusCode || 500).json(result);
      return res.json(result);
    }

    if (action === 'reconcile') {
      try {
        const started = Date.now();
        const { data: campaign, error: campErr } = await supabase
          .from('email_campaign')
          .select('id, tenant_id, status, sent_at, archived_at')
          .eq('id', id)
          .eq('tenant_id', tenantId)
          .maybeSingle();
        if (campErr) throw campErr;
        if (!campaign) return res.status(404).json({ error: 'Campaign not found' });

        const { data: tenant, error: tenantErr } = await supabase
          .from('tenant')
          .select('settings')
          .eq('id', tenantId)
          .maybeSingle();
        if (tenantErr) throw tenantErr;
        const emailDomain = tenant?.settings?.email_domain?.domain || process.env.MAILGUN_DOMAIN;
        if (!emailDomain) return res.status(400).json({ error: 'No email domain configured for this workspace' });

        const unsubmittedRecovered = await recoverUnsubmittedCampaignClaims(supabase, campaign.id);
        let checked = 0;
        let mailgunConfirmed = 0;
        let batchIncomplete = false;
        let requeued = 0;
        let markedFailed = 0;

        if (req.body?.requeueUnaccepted === true) {
          const rq = await requeueVerifiedUnacceptedProcessing(supabase, campaign);
          if (!rq.success) return res.status(rq.statusCode || 400).json({ error: rq.error });
          requeued = rq.requeued || 0;
        } else if (req.body?.markUnacceptedFailed === true) {
          markedFailed = await markVerifiedUnacceptedProcessingFailed(supabase, campaign.id);
        } else {
          const reconcileDeadline = started + 40_000;
          // Check up to 4 pages (400 rows) per click, stopping as soon as all
          // stalled rows have been verified once (never re-checking the same batch).
          let prevUnchecked = Infinity;
          for (let pass = 0; pass < 4 && Date.now() + 6000 < reconcileDeadline; pass++) {
            const acceptance = await recoverCampaignAcceptance(
              supabase,
              campaign,
              emailDomain,
              fetchMailgunEvents,
              reconcileDeadline,
              { detailed: true },
            );
            checked += acceptance.checked || 0;
            mailgunConfirmed += acceptance.recovered || 0;
            if (acceptance.batchIncomplete) {
              batchIncomplete = true;
              break;
            }
            if ((acceptance.checked || 0) < 100) break;
            const [{ count: curProc }, curVerified] = await Promise.all([
              supabase.from('email_campaign_recipient').select('id', { count: 'exact', head: true }).eq('campaign_id', campaign.id).eq('status', 'processing'),
              countVerifiedUnacceptedProcessing(supabase, campaign.id),
            ]);
            const curUnchecked = Math.max(0, (curProc || 0) - curVerified);
            if (curUnchecked === 0 || curUnchecked >= prevUnchecked) break;
            prevUnchecked = curUnchecked;
          }
        }
        await finalizeCampaignDelivery(supabase, campaign.id, tenantId);
        const [{ count: remainingProcessing, error: remErr }, verifiedUnacceptedCount] = await Promise.all([
          supabase
            .from('email_campaign_recipient')
            .select('id', { count: 'exact', head: true })
            .eq('campaign_id', campaign.id)
            .eq('status', 'processing'),
          countVerifiedUnacceptedProcessing(supabase, campaign.id),
        ]);
        if (remErr) throw remErr;
        const remaining = remainingProcessing || 0;
        const remainingUnchecked = Math.max(0, remaining - verifiedUnacceptedCount);

        return res.json({
          success: true,
          unsubmittedRecovered,
          checked,
          mailgunConfirmed,
          requeued,
          markedFailed,
          remainingProcessing: remaining,
          verifiedUnacceptedCount,
          remainingUnchecked,
          batchIncomplete: batchIncomplete || remainingUnchecked > 0,
        });
      } catch (err) {
        console.error('[api/email-campaigns] Reconcile error:', err);
        return res.status(500).json({ error: err?.message || 'Reconciliation failed' });
      }
    }

    if (action === 'retry_failed') {
      try {
        const { data: campaign, error: campErr } = await supabase
          .from('email_campaign')
          .select('id, tenant_id, status, archived_at')
          .eq('id', id)
          .eq('tenant_id', tenantId)
          .maybeSingle();
        if (campErr) throw campErr;
        if (!campaign) return res.status(404).json({ error: 'Campaign not found' });

        const result = await retryFailedCampaignRecipients(supabase, campaign);
        if (!result.success) {
          return res.status(result.statusCode || 400).json({ error: result.error });
        }
        return res.json(result);
      } catch (err) {
        console.error('[api/email-campaigns] Retry failed recipients error:', err);
        return res.status(500).json({ error: err?.message || 'Unable to retry failed recipients' });
      }
    }
    if (action === 'duplicate') {
      const result = await duplicateCampaign(id, tenantId, tenantContext.memberId);
      if (!result.success) {
        return res.status(500).json({ error: result.error });
      }
      return res.status(201).json(result.campaign);
    }
    if (action === 'cancel') {
      if (!tenantContext.memberId) {
        return res.status(401).json({ error: 'Authentication required to cancel a campaign' });
      }
      const result = await cancelCampaign(id, tenantId, tenantContext.memberId);
      if (!result.success) {
        const statusCode = result.error?.includes('Cannot cancel') || result.error?.includes('already changed') ? 400 : result.error?.includes('not found') ? 404 : 500;
        return res.status(statusCode).json({ error: result.error });
      }
      return res.json(result);
    }
    if (action === 'pause') {
      if (!tenantContext.memberId) {
        return res.status(401).json({ error: 'Authentication required to pause a campaign' });
      }
      const result = await pauseCampaign(id, tenantId, tenantContext.memberId);
      if (!result.success) {
        const statusCode = result.error?.includes('Cannot pause') || result.error?.includes('changed before') ? 400 : result.error?.includes('not found') ? 404 : 500;
        return res.status(statusCode).json({ error: result.error });
      }
      return res.json(result);
    }
    if (action === 'resume') {
      if (!tenantContext.memberId) {
        return res.status(401).json({ error: 'Authentication required to resume a campaign' });
      }
      const result = await resumeCampaign(id, tenantId, tenantContext.memberId);
      if (!result.success) {
        const statusCode = result.statusCode || (result.error?.includes('Cannot resume') || result.error?.includes('Nothing to resume') || result.error?.includes('changed before') ? 400 : result.error?.includes('not found') ? 404 : 500);
        return res.status(statusCode).json({ error: result.error });
      }
      return res.json(result);
    }
    return res.status(400).json({ error: 'Invalid action' });
  }

  if (req.method === 'PATCH' || req.method === 'PUT') {
    const updates = req.body;
    try { validateCampaignInboxOption(updates); }
    catch (error) { return res.status(400).json({ error: error.message }); }
    // Delivery status is server-owned; accepting it here would bypass send,
    // schedule, resume, and category-review claim gates.
    delete updates.status;
    delete updates.archived_at;
    const confirmsCategoryReview = updates.category_review_confirmed === true;
    const deliberatelySavedCategory = Object.prototype.hasOwnProperty.call(updates, 'communication_category_id');
    const deliberatelySavedAudience = ['target_audiences', 'target_type', 'target_ids']
      .some((field) => Object.prototype.hasOwnProperty.call(updates, field));
    if (confirmsCategoryReview && (!deliberatelySavedCategory || !deliberatelySavedAudience)) {
      return res.status(400).json({
        error: 'Confirming category review requires deliberately saving both audience and communication category settings.',
        code: 'CATEGORY_RECONFIGURATION_REQUIRED',
      });
    }
    if (confirmsCategoryReview && !await hasAdminAccess(tenantContext)) {
      return res.status(403).json({ error: 'Admin access required to confirm category reconfiguration.' });
    }

    if (updates.target_type === 'all_members') {
      return res.status(400).json({ error: 'Setting target_type to all_members is not allowed. Please select a specific audience.' });
    }
    if (Array.isArray(updates.target_audiences)) {
      for (const seg of updates.target_audiences) {
        if (seg.type === 'all_members') {
          return res.status(400).json({ error: 'Audience segment type all_members is not allowed. Please select a specific audience.' });
        }
      }
    }

    const allowedStatuses = confirmsCategoryReview
      ? ['draft', 'scheduled', 'paused']
      : ['draft', 'scheduled'];
    const result = await updateCampaign(id, updates, tenantId, { allowedStatuses });

    if (!result.success) {
      return res.status(
        result.statusCode
          || (result.code === 'CAMPAIGN_STATE_CONFLICT' ? 409
            : result.code === 'AUDIENCE_LIST_REPLACEMENT_REQUIRED' ? 400 : 500)
      ).json({ error: result.error, code: result.code });
    }

    if (confirmsCategoryReview) {
      const confirmed = await confirmCampaignCategoryReconfiguration(id, tenantId);
      if (!confirmed.success) {
        return res.status(400).json({
          error: confirmed.error || 'The deleted category references have not been fully reconfigured.',
          code: 'CATEGORY_RECONFIGURATION_INVALID',
        });
      }
      return res.json(confirmed.campaign);
    }

    return res.json(result.campaign);
  }

  if (req.method === 'DELETE') {
    const result = await deleteCampaign(id, tenantId);

    if (!result.success) {
      return res.status(result.statusCode || 500).json({ error: result.error, code: result.code });
    }

    return res.json({ success: true });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
