import { supabase as rawSupabase } from './database.js';
import { packageGate } from './packageGate.js';
import { validateAudienceOrganizationGroups, matchOrganizationGroupMembers } from './audienceOrganizationGroups.js';
import { buildOptionValueOrConditions } from './prefValueOptionFilter.js';
import { campaignLifecycle, archivedCampaignConflict, campaignLifecycleError } from './campaignLifecycle.js';
import { readCampaignList, isMissingCampaignArchiveColumn } from './campaignReads.js';
import { recordedAudienceAttendance } from './campaignRecordedAttendance.js';
import { loadCampaignEngagement } from './campaignEngagement.js';
import { campaignAddressSuppressed } from './emailBounceService.js';
import { enrichCampaignPreparationList } from './campaignPreparationList.js';
import {
  preparationDatabase, preparationContext, preparationStep,
  prepareCampaignAudience, PREPARATION_BUDGET_MS,
  isRetryablePreparationError,
} from './campaignPreparation.js';
import { resolvePreparationChunk } from './campaignPreparationStream.js';
import { discoverAudienceCustomObjects, resolveCustomObjectConditions, validateCustomObjectCondition, validateAudienceCustomObjects } from './audienceCustomObjects.js';
import { sendEmail, replacePlaceholders, sendPreparedCampaignBatch } from './emailService.js';
import { BULK_TRANSPORT, bulkCampaignCompatible, newCampaignTransport } from './campaignBulkTransport.js';
import { finishPreparedCampaignBatch } from './campaignBulkDrain.js';
import { transitionCampaignClaims, recoverUnsubmittedCampaignClaims, finalizeCampaignDelivery } from './campaignClaimJournal.js';
import { recoverCampaignAcceptance, requeueVerifiedUnacceptedProcessing } from './campaignAcceptanceRecovery.js';
import { fetchMailgunEvents } from './mailgunEventSync.js';
import { persistCampaignDeliveryProvenance, verifyCampaignDeliveryProvenance } from './campaignDeliveryProvenance.js';
import { bulkRecipientEligibility } from './campaignBulkEligibility.js';
import { cachedRead } from './shortTtlCache.js';
import {
  categoryEmailSource, unrestrictedEmailSource, mergeCategoryEmailSources,
  categoryEmailDecisions, hasCategoryEmailScope, createCategoryEmailSubmissionGate,
  currentCategoryEmailAllowed, CATEGORY_EMAIL_POLICY_EXCLUSION,
} from './campaignCategoryEmailPolicy.js';
import { validateCampaignInboxOption, publishCampaignInbox } from './campaignInboxOption.js';
import { campaignAddressConsent, campaignLifecycleSuppressedAddresses } from './campaignAddressConsent.js';
import { lifecycleVisibilityInstalled } from './memberLifecycleVisibility.js';
import { jobCategoryCampaignMembers } from './jobAlerts.js';
import { resolveWaitingAudience, activeWaitingEmails, campaignWaitingIds } from './eventWaitingAudience.js';
import { fittingCampaignBatchSize } from './campaignBulkTransport.js';
import { drainCampaignRecipients as drainRecipients, campaignSendConcurrency } from './campaignDrain.js';
import { createCampaignRecipientClaimer } from './campaignRecipientClaims.js';
import { readCampaignDeliverySummary } from './campaignDeliverySummary.js';
import { replaceBookingPlaceholders } from './eventConfirmationEmail.js';
import { addBookingIdToFormLinks, loadBookingFormLinkContext } from './eventEmailFormLinks.js';
import { resolveCampaignAttendeeContent } from './campaignAttendeeContent.js';
import { prepareCampaignSurveyDelivery, finishCampaignSurveyDelivery } from './campaignSurveyDelivery.js';
import { buildQrImageUrl, ensureBookingToken, ensureComplexSessionTokens } from './checkinTokens.js';
import { bookingQrReady, ensureComplexBookingToken } from './bookingQr.js';
import { sanitizeSlotHtml, htmlSlotToPlainText } from './slotHtmlSanitizer.js';
import { getPublicBaseUrl } from './publicBaseUrl.js';
import { getTenantBaseUrl } from './tenantBaseUrl.js';
export { getTenantBaseUrl };
import { resolveCampaignEventSurvey, replaceEventSurvey } from './campaignEventSurvey.js';
import { resolveEventEmailContext } from './eventEmailContext.js';
import { resolveCampaignEventSponsors, replaceEventSponsors } from './eventEmailSponsors.js';
import {
  getCampaignEmailComposition,
  isStandaloneCampaignPreferencePlaceholder,
} from './campaignEmailComposition.js';
import {
  filterExplicitCategorySubscribers,
  isActiveCommunicationMember,
  mergeExternalCategorySubscribers,
} from '../../shared/communicationCategoryMembership.js';
import crypto from 'crypto';
import { resolveSpeakerAudience, validateSpeakerAudienceSegments } from './eventSpeakerAudience.js';
import { resolveEventSurveyAudience, audienceRows } from './eventSurveyAudience.js';
import { getMemberEmsAccess, requireGroupAccess, resolveMemberCampaignSender, validateStoredMemberCampaign } from './memberGroupEmsAccess.js';
import { sampleAddresses } from './sampleGuard.js';

const APP_DOMAIN = process.env.APP_DOMAIN || 'iconn.app';
const BATCH_SIZE = 100;
// 60s serverless limit: leave room for Mailgun's 15s socket timeout, DB
// bookkeeping and the HTTP response. Never abandon an in-flight provider call.
const CAMPAIGN_WORK_BUDGET_MS = 38_000;
const SUPABASE_PAGE_SIZE = 1000;
// Maximum UUIDs per PostgREST `in` filter. Supabase echoes the full request URL
// in a Content-Location response header; Node's fetch rejects response headers
// over 16 KB, which 400+ UUIDs exceed (500 IDs ~ 20 KB -> "fetch failed").
// 200 IDs keeps the header near 9 KB.
export const ID_FILTER_BATCH_SIZE = 200;
// Independent read batches run a few at a time: sequential round trips made
// large audience previews exceed the 60s serverless limit. Results keep batch
// order; the first failure rejects the whole run.
const READ_BATCH_CONCURRENCY = 6;
export async function mapBatchesConcurrently(items, batchSize, worker, concurrency = READ_BATCH_CONCURRENCY) {
  const batches = [];
  for (let index = 0; index < items.length; index += batchSize) batches.push(items.slice(index, index + batchSize));
  const results = new Array(batches.length);
  let next = 0;
  const run = async () => {
    while (next < batches.length) {
      const index = next++;
      results[index] = await worker(batches[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, batches.length) }, run));
  return results;
}
const supabase = preparationDatabase(rawSupabase);

export function campaignHasTime(deadline, now = Date.now()) {
  return now < deadline;
}

export async function drainCampaignRecipients(options) {
  return drainRecipients(options);
}

// Only read queries are abortable. Mutations (survey grants, QR token writes,
// delivery state) must always be awaited to completion, never raced away.
export function campaignReadBudget(db, deadline) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(0, deadline - Date.now()));
  const yieldError = () => Object.assign(new Error('Campaign preparation deadline exhausted'), { code: 'PREPARATION_YIELD' });
  const wrap = (query, wasMutation = false) => {
    let mutation = wasMutation;
    const proxy = new Proxy(query, {
      get(target, key) {
        if (key === 'then') return (resolve, reject) => {
          if (mutation) return target.then(resolve, reject);
          if (controller.signal.aborted) return Promise.reject(yieldError()).then(resolve, reject);
          const runnable = typeof target.abortSignal === 'function'
            ? (target.abortSignal(controller.signal) || target)
            : target;
          return Promise.resolve(runnable).then(
            result => {
              if (controller.signal.aborted && result?.error) throw yieldError();
              return result;
            },
            error => {
              throw controller.signal.aborted ? yieldError() : error;
            },
          ).then(resolve, reject);
        };
        const method = target[key];
        if (typeof method !== 'function') return method;
        return (...args) => {
          if (['insert', 'update', 'upsert', 'delete'].includes(key)) mutation = true;
          if (!mutation && ['single', 'maybeSingle'].includes(key)) {
            if (controller.signal.aborted) throw yieldError();
            if (typeof target.abortSignal === 'function') target.abortSignal(controller.signal);
          }
          const next = method.apply(target, args);
          return next === target ? proxy : next && typeof next.then === 'function' ? wrap(next, mutation) : next;
        };
      },
    });
    return proxy;
  };
  return { db: new Proxy(db, {
    get(target, key) {
      if (key === 'from') return table => wrap(target.from(table));
      return target[key];
    },
  }), signal: controller.signal, dispose: () => clearTimeout(timer) };
}

async function fetchAllRows(queryBuilder) {
  const allRows = [];
  let offset = 0;
  while (true) {
    const { data, error } = await queryBuilder(offset, SUPABASE_PAGE_SIZE);
    if (error) throw error;
    if (!data || data.length === 0) break;
    allRows.push(...data);
    if (data.length < SUPABASE_PAGE_SIZE) break;
    offset += SUPABASE_PAGE_SIZE;
  }
  return allRows;
}

const CAMPAIGN_COUNTS_ACTIVE_TTL_MS = 5_000;
const CAMPAIGN_COUNTS_FINAL_TTL_MS = 30_000;

async function enrichCampaignCounts(campaign) {
  if (!supabase || !campaign || !campaign.id) return campaign;
  // Include 'paused' so the UI shows up-to-date counts on a paused campaign,
  // and include all final states ('sent', 'failed', 'cancelled') so the UI
  // can detect "stuck with pending recipients" cases and offer Resume.
  if (!['sent', 'sending', 'preparing', 'paused', 'failed', 'cancelled'].includes(campaign.status)) return campaign;

  const isActive = ['sending', 'preparing', 'paused'].includes(campaign.status);
  const ttlMs = isActive ? CAMPAIGN_COUNTS_ACTIVE_TTL_MS : CAMPAIGN_COUNTS_FINAL_TTL_MS;
  const cacheKey = `campaign_counts:${campaign.id}:${campaign.status}`;

  try {
    const counts = await cachedRead(cacheKey, async () => {
      const [
        sentResult, openedResult, clickedResult, deliveredResult,
        bouncedResult, complainedResult, unsubscribedResult,
        pendingSentResult, pendingResult, failedResult, deliverySummary,
      ] = await Promise.all([
        supabase.from('email_campaign_recipient').select('*', { count: 'exact', head: true })
          .eq('campaign_id', campaign.id).in('status', ['sent', 'delivered', 'opened', 'clicked']),
        supabase.from('email_campaign_recipient').select('*', { count: 'exact', head: true })
          .eq('campaign_id', campaign.id).gt('open_count', 0),
        supabase.from('email_campaign_recipient').select('*', { count: 'exact', head: true })
          .eq('campaign_id', campaign.id).gt('click_count', 0),
        supabase.from('email_campaign_recipient').select('*', { count: 'exact', head: true })
          .eq('campaign_id', campaign.id).in('status', ['delivered', 'opened', 'clicked']),
        supabase.from('email_campaign_recipient').select('*', { count: 'exact', head: true })
          .eq('campaign_id', campaign.id).eq('status', 'bounced'),
        supabase.from('email_campaign_recipient').select('*', { count: 'exact', head: true })
          .eq('campaign_id', campaign.id).eq('status', 'complained'),
        supabase.from('email_campaign_recipient').select('*', { count: 'exact', head: true })
          .eq('campaign_id', campaign.id).eq('status', 'unsubscribed'),
        supabase.from('email_campaign_recipient').select('*', { count: 'exact', head: true })
          .eq('campaign_id', campaign.id).eq('status', 'sent')
          .not('mailgun_message_id', 'is', null)
          .lt('sent_at', new Date(Date.now() - 5 * 60 * 1000).toISOString()),
        // pending_count drives the UI's "Resume sending" affordance on
        // campaigns that ended (sent/failed/cancelled) but still have rows
        // sitting in 'pending' or 'processing' (the GRAFTAs-style stuck state).
        supabase.from('email_campaign_recipient').select('*', { count: 'exact', head: true })
          .eq('campaign_id', campaign.id).in('status', ['pending', 'processing']),
        supabase.from('email_campaign_recipient').select('*', { count: 'exact', head: true })
          .eq('campaign_id', campaign.id).eq('status', 'failed'),
        readCampaignDeliverySummary(supabase, campaign),
      ]);

      if (sentResult.error) throw sentResult.error;
      if (openedResult.error) throw openedResult.error;
      if (clickedResult.error) throw clickedResult.error;
      if (deliveredResult.error) throw deliveredResult.error;
      if (bouncedResult.error) throw bouncedResult.error;
      if (complainedResult.error) throw complainedResult.error;
      if (unsubscribedResult.error) throw unsubscribedResult.error;
      if (failedResult.error) throw failedResult.error;

      const liveSentCount = sentResult.count || 0;
      const liveOpenedCount = openedResult.count || 0;
      const liveClickedCount = clickedResult.count || 0;
      const liveDeliveredCount = deliveredResult.count || 0;
      const liveBouncedCount = bouncedResult.count || 0;
      const liveComplainedCount = complainedResult.count || 0;
      const liveUnsubscribedCount = unsubscribedResult.count || 0;
      const likelyDeliveredCount = (pendingSentResult.count || 0);
      const livePendingCount = pendingResult?.count || 0;
      const liveFailedCount = failedResult.count || 0;

      const needsUpdate = campaign.sent_count !== liveSentCount ||
        campaign.opened_count !== liveOpenedCount ||
        campaign.clicked_count !== liveClickedCount ||
        campaign.delivered_count !== liveDeliveredCount ||
        (campaign.bounced_count ?? 0) !== liveBouncedCount ||
        (campaign.complained_count ?? 0) !== liveComplainedCount ||
        (campaign.unsubscribed_count ?? 0) !== liveUnsubscribedCount;

      if (needsUpdate) {
        supabase.from('email_campaign').update({
          sent_count: liveSentCount,
          opened_count: liveOpenedCount,
          clicked_count: liveClickedCount,
          delivered_count: liveDeliveredCount,
          bounced_count: liveBouncedCount,
          complained_count: liveComplainedCount,
          unsubscribed_count: liveUnsubscribedCount,
        }).eq('id', campaign.id).eq('tenant_id', campaign.tenant_id)
          .then(({ error }) => {
            if (error) console.warn('[Campaign Service] Failed to persist enriched counts for campaign', campaign.id, error.message);
          });
      }

      return {
        sent_count: liveSentCount,
        opened_count: liveOpenedCount,
        clicked_count: liveClickedCount,
        delivered_count: liveDeliveredCount,
        bounced_count: liveBouncedCount,
        complained_count: liveComplainedCount,
        unsubscribed_count: liveUnsubscribedCount,
        likely_delivered_count: likelyDeliveredCount,
        pending_count: livePendingCount,
        queued_count: deliverySummary.queued,
        processing_count: deliverySummary.processing,
        failed_count: liveFailedCount,
        delivery_summary: deliverySummary
      };
    }, { ttlMs });

    return {
      ...campaign,
      ...counts
    };
  } catch (err) {
    console.warn('[Campaign Service] Failed to enrich campaign counts:', campaign.id, err.message);
    return campaign;
  }
}

const LIVE_LIST_ENRICH_RECENT_MS = 24 * 60 * 60 * 1000;
const LIVE_LIST_ENRICH_CONCURRENCY = 5;

function needsLiveListEnrichment(campaign) {
  if (!campaign || !campaign.id) return false;
  if (['sending', 'preparing', 'paused', 'failed', 'cancelled'].includes(campaign.status)) return true;
  if (campaign.status !== 'sent') return false;
  // Re-check sent campaigns that finished recently or have fewer sent than total_recipients
  // (e.g. stuck with pending rows). Older completed sent campaigns already carry persisted counts.
  const total = Number(campaign.total_recipients) || 0;
  const sent = Number(campaign.sent_count) || 0;
  if (total > 0 && sent < total) return true;
  const completedMs = campaign.completed_at ? Date.parse(campaign.completed_at) : NaN;
  if (!Number.isFinite(completedMs)) return true;
  return (Date.now() - completedMs) < LIVE_LIST_ENRICH_RECENT_MS;
}

async function enrichCampaignsBounded(campaigns) {
  const results = new Array(campaigns.length);
  let nextIndex = 0;
  const worker = async () => {
    while (nextIndex < campaigns.length) {
      const idx = nextIndex++;
      const c = campaigns[idx];
      results[idx] = needsLiveListEnrichment(c) ? await enrichCampaignCounts(c) : c;
    }
  };
  const workers = Array.from({ length: Math.min(LIVE_LIST_ENRICH_CONCURRENCY, campaigns.length) }, worker);
  await Promise.all(workers);
  return results;
}

export async function getCampaigns(tenantId, options = {}) {
  if (!supabase || !tenantId) {
    return { success: false, error: 'Database not configured or missing workspace' };
  }

  try {
    const archive = options.archive || 'active';
    if (!['active', 'archived', 'all'].includes(archive)) {
      return { success: false, error: 'Invalid archive filter', statusCode: 400 };
    }
    const data = await readCampaignList(supabase, tenantId, { ...options, archive });

    const campaigns = data || [];
    const enriched = await enrichCampaignsBounded(campaigns);
    const withPreparation = await enrichCampaignPreparationList(supabase, tenantId, enriched);

    return { success: true, campaigns: withPreparation };
  } catch (err) {
    console.error('[Campaign Service] Error fetching campaigns:', err);
    if (isMissingCampaignArchiveColumn(err)) return campaignLifecycleError(err);
    return { success: false, error: err.message, code: err.code, statusCode: 500 };
  }
}

export async function getCampaign(campaignId, tenantId) {
  if (!supabase) {
    return { success: false, error: 'Database not configured' };
  }

  try {
    const { data, error } = await supabase
      .from('email_campaign')
      .select('*')
      .eq('id', campaignId)
      .eq('tenant_id', tenantId)
      .single();

    if (error) throw error;
    const enriched = await enrichCampaignCounts(data);
    if (data?.preparation_generation && data.status !== 'sent') {
      const { data: preparation, error: preparationError } = await supabase.from('campaign_preparation')
        .select('phase,segment,cursor,total,last_error,updated_at')
        .eq('id', data.preparation_generation).eq('campaign_id', data.id).maybeSingle();
      if (preparationError) throw preparationError;
      enriched.preparation = preparation;
    }
    return { success: true, campaign: enriched };
  } catch (err) {
    console.error('[Campaign Service] Error fetching campaign:', err);
    return { success: false, error: err.message };
  }
}

/**
 * Pure predicate: is this email_template row a visual-builder template?
 * True only when editor_type==='visual' AND design_json normalizes to an object
 * carrying a blocks array. Legacy plain-HTML templates (editor_type 'html', no
 * design_json) return false. Mirrors isVisualTemplate() in GroupEmail.jsx.
 */
export function isVisualTemplateRecord(tpl) {
  if (!tpl || tpl.editor_type !== 'visual') return false;
  let design = tpl.design_json;
  if (typeof design === 'string') {
    try { design = JSON.parse(design); } catch { return false; }
  }
  return !!(design && typeof design === 'object' && Array.isArray(design.blocks));
}

// Normalize a design_json value (object or JSON string) to an object or null.
function normalizeDesignJson(design) {
  if (!design) return null;
  if (typeof design === 'string') {
    try { const p = JSON.parse(design); return p && typeof p === 'object' ? p : null; }
    catch { return null; }
  }
  return typeof design === 'object' ? design : null;
}

/**
 * Collect every dynamic slot token from a design's block tree (top-level
 * blocks, section children, and column blocks). Server mirror of
 * extractDynamicSlots() in client/src/components/email-builder/types.js.
 * Dynamic blocks count as fill-in slots: `dynamic_text` and `dynamic_image`
 * contribute their `token`; `dynamic_button` contributes both its `token`
 * (button text) and its `linkToken` (link URL). Returns a Set of token strings.
 */
export function extractDynamicSlotTokens(design) {
  const root = normalizeDesignJson(design);
  const blocks = Array.isArray(root) ? root : (root?.blocks || []);
  const tokens = new Set();
  const visit = (block) => {
    if (!block || typeof block !== 'object') return;
    if ((block.type === 'dynamic_text' || block.type === 'dynamic_image' || block.type === 'dynamic_button') && block.token) {
      tokens.add(block.token);
    }
    if (block.type === 'dynamic_button' && block.linkToken) tokens.add(block.linkToken);
    if (Array.isArray(block.children)) block.children.forEach(visit);
    if (Array.isArray(block.columns)) {
      block.columns.forEach((col) => { if (Array.isArray(col?.blocks)) col.blocks.forEach(visit); });
    }
  };
  blocks.forEach(visit);
  return tokens;
}

/**
 * Collect the set of DYNAMIC TEXT tokens only (rich-text formatting is allowed
 * exclusively on dynamic_text slots — image URLs and button text/link stay
 * plain). Used to validate a client-supplied richSlots marker list.
 */
export function extractDynamicTextSlotTokens(design) {
  const root = normalizeDesignJson(design);
  const blocks = Array.isArray(root) ? root : (root?.blocks || []);
  const tokens = new Set();
  const visit = (block) => {
    if (!block || typeof block !== 'object') return;
    if (block.type === 'dynamic_text' && block.token) tokens.add(block.token);
    if (Array.isArray(block.children)) block.children.forEach(visit);
    if (Array.isArray(block.columns)) {
      block.columns.forEach((col) => { if (Array.isArray(col?.blocks)) col.blocks.forEach(visit); });
    }
  };
  blocks.forEach(visit);
  return tokens;
}

/**
 * Collect the set of PRIMARY dynamic tokens (the keys used in DYN_BLOCK markers
 * and in the hiddenSlots list) — i.e. every dynamic block's `token`, but NOT a
 * dynamic_button's `linkToken` (a link cannot be hidden independently of its
 * button). Used to validate/filter a client-supplied hiddenSlots list.
 */
export function extractHideableSlotTokens(design) {
  const root = normalizeDesignJson(design);
  const blocks = Array.isArray(root) ? root : (root?.blocks || []);
  const tokens = new Set();
  const visit = (block) => {
    if (!block || typeof block !== 'object') return;
    if ((block.type === 'dynamic_text' || block.type === 'dynamic_image' || block.type === 'dynamic_button') && block.token) {
      tokens.add(block.token);
    }
    if (Array.isArray(block.children)) block.children.forEach(visit);
    if (Array.isArray(block.columns)) {
      block.columns.forEach((col) => { if (Array.isArray(col?.blocks)) col.blocks.forEach(visit); });
    }
  };
  blocks.forEach(visit);
  return tokens;
}

/**
 * Pure predicate: is this email_template row a visual-builder template?
 * (kept for callers that only need a yes/no check.)
 */
export async function assertVisualTemplateForCampaign(templateId, tenantId) {
  const resolved = await resolveMemberCampaignTemplateContent({ templateId, tenantId });
  return resolved.ok ? { ok: true } : { ok: false, error: resolved.error };
}

/**
 * Resolve the CANONICAL content a member (Group Email) campaign must persist
 * for a given visual template, accepting ONLY per-send slot values from the
 * client. This is the server-side lock for the template-driven flow:
 *   - email_template_id is REQUIRED (a member campaign cannot be freeform).
 *   - the template must be a visual-builder template (editor_type='visual').
 *   - the template must be opted in for member-group use (member_group_opt_in=true).
 *   - if the template has a non-empty member_group_classification_ids allowlist,
 *     the group's classification_id must appear in it. A group with no
 *     classification_id (null / undefined) is ONLY permitted for templates whose
 *     allowlist is empty (= "all classifications").
 *   - html_content is pinned to the template body (client-supplied HTML is
 *     ignored — layout cannot be altered outside slot values).
 *   - design_json is pinned to the template design; the only client-controlled
 *     part is design_json.slotValues, and that is filtered down to the tokens
 *     actually declared by the template's Dynamic Text blocks.
 * Returns { ok, html_content, design_json, email_template_id } on success,
 * else { ok:false, error }.
 *
 * @param {object} opts
 * @param {string}        opts.templateId
 * @param {string}        opts.tenantId
 * @param {object}        [opts.requestedSlotValues]
 * @param {string[]}      [opts.requestedHiddenSlots]
 * @param {string|null}   [opts.groupClassificationId]  - classification_id of the
 *   member group that owns this campaign. Pass null/undefined for unclassified groups.
 */
export async function resolveMemberCampaignTemplateContent({ templateId, tenantId, requestedSlotValues, requestedHiddenSlots, requestedRichSlots, groupClassificationId } = {}) {
  if (!templateId || templateId === 'none' || templateId === '') {
    return { ok: false, error: 'A visual email template is required.' };
  }
  if (!supabase) return { ok: false, error: 'Database not configured' };
  try {
    const { data, error } = await supabase
      .from('email_template')
      .select('id, editor_type, design_json, body, member_group_opt_in, member_group_classification_ids')
      .eq('id', templateId)
      .eq('tenant_id', tenantId)
      .single();
    if (error || !data) return { ok: false, error: 'Selected template was not found.' };
    if (!isVisualTemplateRecord(data)) {
      return { ok: false, error: 'Group emails can only use visual-builder templates.' };
    }

    // Opt-in check: template must explicitly allow member-group use.
    if (!data.member_group_opt_in) {
      return { ok: false, error: 'The selected template is not available for member group emails.' };
    }

    // Classification check: empty allowlist = all; non-empty = only listed IDs.
    const allowedClassifications = Array.isArray(data.member_group_classification_ids)
      ? data.member_group_classification_ids.filter(Boolean)
      : [];
    if (allowedClassifications.length > 0) {
      // Non-empty allowlist: group must have a classification that's in the list.
      if (!groupClassificationId || !allowedClassifications.includes(String(groupClassificationId))) {
        return { ok: false, error: 'The selected template is not available for this group\'s classification.' };
      }
    }
    // Empty allowlist + opt-in true = available to all classifications (including no-classification groups).

    const design = normalizeDesignJson(data.design_json) || {};
    const tokens = extractDynamicSlotTokens(design);
    const slotValues = {};
    if (requestedSlotValues && typeof requestedSlotValues === 'object') {
      for (const token of tokens) {
        if (Object.prototype.hasOwnProperty.call(requestedSlotValues, token)) {
          const v = requestedSlotValues[token];
          slotValues[token] = v == null ? '' : String(v);
        }
      }
    }

    // hiddenSlots: per-send list of primary dynamic tokens the sender chose to
    // hide. Filter to tokens actually declared by the template so a client can
    // never inject arbitrary marker keys.
    const hideable = extractHideableSlotTokens(design);
    const hiddenSlots = [];
    if (Array.isArray(requestedHiddenSlots)) {
      for (const token of requestedHiddenSlots) {
        if (typeof token === 'string' && hideable.has(token) && !hiddenSlots.includes(token)) {
          hiddenSlots.push(token);
        }
      }
    }

    // richSlots: per-send marker for slot values authored as rich HTML in the
    // TipTap slot editor. Only dynamic_text tokens may be marked rich — image
    // and button slots stay plain — so a client can never flip a URL/text slot
    // into raw-HTML injection mode. Rich values are additionally sanitized so
    // the persisted design never carries scripts/dangerous markup.
    const richables = extractDynamicTextSlotTokens(design);
    const richSlots = [];
    if (Array.isArray(requestedRichSlots)) {
      for (const token of requestedRichSlots) {
        if (typeof token === 'string' && richables.has(token) && !richSlots.includes(token)) {
          richSlots.push(token);
        }
      }
    }
    for (const token of richSlots) {
      if (Object.prototype.hasOwnProperty.call(slotValues, token)) {
        slotValues[token] = sanitizeSlotHtml(slotValues[token]);
      }
    }

    return {
      ok: true,
      email_template_id: data.id,
      html_content: data.body || '',
      design_json: { ...design, slotValues, hiddenSlots, richSlots },
    };
  } catch (err) {
    console.error('[Campaign Service] Error resolving template content:', err);
    return { ok: false, error: err.message };
  }
}

export async function createCampaign(campaignData, tenantId, createdBy) {
  if (!supabase || !tenantId) {
    return { success: false, error: 'Database not configured or missing workspace' };
  }

  try {
    const cleanedData = { ...campaignData };
    validateCampaignInboxOption(cleanedData);
    delete cleanedData.archived_at;
    delete cleanedData.delivery_transport;
    delete cleanedData.delivery_transport_pinned_at;
    await validateAudienceCustomObjects(supabase, tenantId, cleanedData.target_audiences);
    await validateAudienceOrganizationGroups(supabase, tenantId, cleanedData.target_audiences);
    await validateSpeakerAudienceSegments(supabase, tenantId, cleanedData.target_audiences);
    if (cleanedData.event_survey_context?.event_id) {
      await resolveEventEmailContext(supabase, cleanedData.event_survey_context, tenantId);
    }
    delete cleanedData.category_review_required;
    delete cleanedData.category_review_reason;
    delete cleanedData.category_review_marked_at;
    delete cleanedData.deleted_category_id;
    delete cleanedData.deleted_category_name;
    delete cleanedData.category_review_confirmed;
    const listValidation = await validateCampaignAudienceLists(cleanedData, tenantId);
    if (!listValidation.valid) {
      return { success: false, error: listValidation.reason, code: 'AUDIENCE_LIST_REPLACEMENT_REQUIRED' };
    }
    if (cleanedData.scheduled_at === '' || cleanedData.scheduled_at === undefined) {
      cleanedData.scheduled_at = null;
    }
    if (cleanedData.email_template_id === '' || cleanedData.email_template_id === 'none') {
      cleanedData.email_template_id = null;
    }
    if (cleanedData.communication_category_id === '') {
      cleanedData.communication_category_id = null;
    }

    const { data, error } = await supabase
      .from('email_campaign')
      .insert({
        ...cleanedData,
        tenant_id: tenantId,
        created_by: createdBy,
        status: 'draft'
      })
      .select()
      .single();

    if (error) throw error;
    return { success: true, campaign: data };
  } catch (err) {
    console.error('[Campaign Service] Error creating campaign:', err);
    return { success: false, error: err.message };
  }
}

function campaignConflict() {
  return { success: false, statusCode: 409, code: 'CAMPAIGN_STATE_CONFLICT', error: 'Campaign changed or sending has already begun. Refresh and try again.' };
}

function matchCampaignValue(query, field, value) {
  return value == null ? query.is(field, null) : query.eq(field, value);
}

function nextCampaignUpdatedAt(previous) {
  // Keep schedule generations distinct even when return/reschedule requests
  // complete within the same millisecond (or the application clock moves back).
  const previousMs = Date.parse(previous);
  return new Date(Math.max(Date.now(), Number.isFinite(previousMs) ? previousMs + 1 : 0)).toISOString();
}

export async function updateCampaign(campaignId, updates, tenantId, options = {}) {
  if (!supabase) {
    return { success: false, error: 'Database not configured' };
  }

  try {
    const cleanedUpdates = { ...updates };
    validateCampaignInboxOption(cleanedUpdates);
    delete cleanedUpdates.archived_at;
    delete cleanedUpdates.status;
    delete cleanedUpdates.tenant_id;
    delete cleanedUpdates.id;
    delete cleanedUpdates.delivery_transport;
    delete cleanedUpdates.delivery_transport_pinned_at;
    await validateAudienceCustomObjects(supabase, tenantId, cleanedUpdates.target_audiences);
    await validateAudienceOrganizationGroups(supabase, tenantId, cleanedUpdates.target_audiences);
    await validateSpeakerAudienceSegments(supabase, tenantId, cleanedUpdates.target_audiences);
    delete cleanedUpdates.category_review_required;
    delete cleanedUpdates.category_review_reason;
    delete cleanedUpdates.category_review_marked_at;
    delete cleanedUpdates.deleted_category_id;
    delete cleanedUpdates.deleted_category_name;
    delete cleanedUpdates.category_review_confirmed;
    if (cleanedUpdates.scheduled_at === '' || cleanedUpdates.scheduled_at === undefined) {
      cleanedUpdates.scheduled_at = null;
    }
    if (cleanedUpdates.email_template_id === '' || cleanedUpdates.email_template_id === 'none') {
      cleanedUpdates.email_template_id = null;
    }
    if (cleanedUpdates.communication_category_id === '') {
      cleanedUpdates.communication_category_id = null;
    }

    const { data: existing, error: existingError } = await supabase
      .from('email_campaign')
      .select('*')
      .eq('id', campaignId)
      .eq('tenant_id', tenantId)
      .single();
    if (existingError) throw existingError;
    if (existing.archived_at) return archivedCampaignConflict(existing);
    const allowedStatuses = Array.isArray(options.allowedStatuses) && options.allowedStatuses.length > 0
      ? options.allowedStatuses
      : null;
    if (options.expectedStatus && existing.status !== options.expectedStatus) {
      return campaignConflict();
    }
    if (allowedStatuses && !allowedStatuses.includes(existing.status)) {
      return campaignConflict();
    }
    if (cleanedUpdates.event_survey_context?.event_id) {
      await resolveEventEmailContext(supabase, cleanedUpdates.event_survey_context, tenantId);
    }
    const listValidation = await validateCampaignAudienceLists(
      { ...existing, ...cleanedUpdates },
      tenantId,
    );
    if (!listValidation.valid) {
      return { success: false, error: listValidation.reason, code: 'AUDIENCE_LIST_REPLACEMENT_REQUIRED' };
    }

    let updateQuery = supabase
      .from('email_campaign')
      .update({
        ...cleanedUpdates,
        updated_at: nextCampaignUpdatedAt(existing.updated_at)
      })
      .eq('id', campaignId)
      .eq('tenant_id', tenantId)
      .is('archived_at', null);
    if (options.expectedStatus) updateQuery = updateQuery.eq('status', options.expectedStatus);
    if (allowedStatuses) updateQuery = updateQuery.in('status', allowedStatuses);
    const { data, error } = await updateQuery.select().maybeSingle();

    if (error) throw error;
    if (!data) return campaignConflict();
    return { success: true, campaign: data };
  } catch (err) {
    console.error('[Campaign Service] Error updating campaign:', err);
    return { success: false, error: err.message };
  }
}

export async function confirmCampaignCategoryReconfiguration(campaignId, tenantId) {
  if (!supabase) return { success: false, error: 'Database not configured' };
  const { data, error } = await supabase.rpc('clear_email_campaign_category_review', {
    p_tenant_id: tenantId,
    p_campaign_id: campaignId,
  });
  if (error) return { success: false, error: error.message, code: error.code };
  return { success: true, campaign: data };
}

export async function duplicateCampaign(campaignId, tenantId, createdBy) {
  if (!supabase) {
    return { success: false, error: 'Database not configured' };
  }

  try {
    const { data: original, error: fetchError } = await supabase
      .from('email_campaign')
      .select('*')
      .eq('id', campaignId)
      .eq('tenant_id', tenantId)
      .single();

    if (fetchError) throw fetchError;
    if (!original) return { success: false, error: 'Campaign not found' };
    const listValidation = await validateCampaignAudienceLists(original, tenantId);

    const {
      id, created_at, updated_at, status, sent_at, scheduled_at, archived_at,
      preparation_generation, preparation_actor_member_id, completed_at,
      cancelled_at, cancelled_by, paused_at, paused_by, pause_reason, total_recipients,
      sent_count, delivered_count, opened_count, clicked_count,
      bounced_count, complained_count, unsubscribed_count,
      ...cloneFields
    } = original;
    delete cloneFields.delivery_transport;
    delete cloneFields.delivery_transport_pinned_at;

    const { data: newCampaign, error: insertError } = await supabase
      .from('email_campaign')
      .insert({
        ...cloneFields,
        name: `${original.name} (Copy)`,
        status: 'draft',
        category_review_required: original.category_review_required || !listValidation.valid,
        category_review_reason: original.category_review_reason || (!listValidation.valid ? {
          code: 'affected_audience_list',
          message: listValidation.reason,
        } : null),
        category_review_marked_at: original.category_review_marked_at
          || (!listValidation.valid ? new Date().toISOString() : null),
        created_by: createdBy || original.created_by,
        sent_count: 0,
        delivered_count: 0,
        opened_count: 0,
        clicked_count: 0,
        bounced_count: 0,
        complained_count: 0,
        unsubscribed_count: 0
      })
      .select()
      .single();

    if (insertError) throw insertError;
    return { success: true, campaign: newCampaign };
  } catch (err) {
    console.error('[Campaign Service] Error duplicating campaign:', err);
    return { success: false, error: err.message };
  }
}

export async function cancelCampaign(campaignId, tenantId, cancelledBy = null) {
  if (!supabase) {
    return { success: false, error: 'Database not configured' };
  }

  try {
    const { data: campaign, error: fetchError } = await supabase
      .from('email_campaign')
      .select('id, status, name, total_recipients')
      .eq('id', campaignId)
      .eq('tenant_id', tenantId)
      .single();

    if (fetchError || !campaign) {
      return { success: false, error: 'Campaign not found' };
    }

    if (campaign.status !== 'sending' && campaign.status !== 'scheduled' && campaign.status !== 'preparing' && campaign.status !== 'paused') {
      return { success: false, error: `Cannot cancel campaign with status: ${campaign.status}. Only sending, paused, or scheduled campaigns can be cancelled.` };
    }

    const cancelledAt = new Date().toISOString();
    const { data: updatedRows, error: updateError } = await supabase
      .from('email_campaign')
      .update({
        status: 'cancelled',
        cancelled_at: cancelledAt,
        cancelled_by: cancelledBy,
        updated_at: cancelledAt
      })
      .eq('id', campaignId)
      .eq('tenant_id', tenantId)
      .in('status', ['sending', 'scheduled', 'preparing', 'paused'])
      .select('id');

    if (updateError) throw updateError;

    if (!updatedRows || updatedRows.length === 0) {
      return { success: false, error: `Campaign status has already changed and cannot be cancelled. Current status: ${campaign.status}` };
    }

    let cancelledRecipients = 0;
    let alreadySent = 0;

    const { count: pendingCount } = await supabase
      .from('email_campaign_recipient')
      .select('*', { count: 'exact', head: true })
      .eq('campaign_id', campaignId)
      .eq('status', 'pending');

    if (pendingCount > 0) {
      const { error: recipientError } = await supabase
        .from('email_campaign_recipient')
        .update({ status: 'cancelled' })
        .eq('campaign_id', campaignId)
        .eq('status', 'pending');

      if (recipientError) {
        console.error('[Campaign Service] Error cancelling pending recipients:', recipientError);
        return { success: false, error: 'Campaign status set to cancelled but failed to cancel pending recipients. Please retry or check manually.' };
      }
    }

    cancelledRecipients = pendingCount || 0;

    const { count: sentCount } = await supabase
      .from('email_campaign_recipient')
      .select('*', { count: 'exact', head: true })
      .eq('campaign_id', campaignId)
      .in('status', ['sent', 'delivered', 'opened', 'clicked']);

    alreadySent = sentCount || 0;

    console.log(`[Campaign Service] Campaign ${campaignId} (${campaign.name}) CANCELLED by ${cancelledBy || 'unknown'} — ${alreadySent} already sent, ${cancelledRecipients} cancelled`);

    return {
      success: true,
      cancelled: true,
      campaignId,
      campaignName: campaign.name,
      alreadySent,
      cancelledRecipients,
      cancelledAt
    };
  } catch (err) {
    console.error('[Campaign Service] Error cancelling campaign:', err);
    return { success: false, error: err.message };
  }
}

// Pause an in-flight campaign. Allowed from 'sending' or 'preparing'. The
// campaign is flipped to 'paused' so the cron worker (which only looks for
// status='sending') will stop picking it up. Recipient rows remain in their
// current 'pending'/'processing' state — they are NOT cancelled, so the
// operator can resume from the exact same point with resumeCampaign().
//
// Note about in-flight sends: sendBatch owns at most its bounded slot count
// (default two, maximum four) per invocation. An already-submitted Mailgun
// call cannot be interrupted; other rows stay pending for a later resume.
export async function pauseCampaign(campaignId, tenantId, pausedBy = null) {
  if (!supabase) {
    return { success: false, error: 'Database not configured' };
  }

  try {
    const { data: campaign, error: fetchError } = await supabase
      .from('email_campaign')
      .select('id, status, name')
      .eq('id', campaignId)
      .eq('tenant_id', tenantId)
      .single();

    if (fetchError || !campaign) {
      return { success: false, error: 'Campaign not found' };
    }

    if (campaign.status !== 'sending' && campaign.status !== 'preparing') {
      return { success: false, error: `Cannot pause campaign with status: ${campaign.status}. Only sending or preparing campaigns can be paused.` };
    }

    const pausedAt = new Date().toISOString();
    // Atomic claim — only flip if the status hasn't changed in the meantime
    // (the campaign could have just finished in the millisecond between the
    // fetch above and now).
    const { data: updatedRows, error: updateError } = await supabase
      .from('email_campaign')
      .update({ status: 'paused', updated_at: pausedAt })
      .eq('id', campaignId)
      .eq('tenant_id', tenantId)
      .in('status', ['sending', 'preparing'])
      .select('id');

    if (updateError) throw updateError;

    if (!updatedRows || updatedRows.length === 0) {
      return { success: false, error: `Campaign status changed before pause could be applied. Current status: ${campaign.status}` };
    }

    const { count: pendingCount } = await supabase
      .from('email_campaign_recipient')
      .select('*', { count: 'exact', head: true })
      .eq('campaign_id', campaignId)
      .in('status', ['pending', 'processing']);

    console.log(`[Campaign Service] Campaign ${campaignId} (${campaign.name}) PAUSED by ${pausedBy || 'unknown'} — ${pendingCount || 0} recipients pending`);

    return {
      success: true,
      paused: true,
      campaignId,
      campaignName: campaign.name,
      previousStatus: campaign.status,
      pendingCount: pendingCount || 0,
      pausedAt,
    };
  } catch (err) {
    console.error('[Campaign Service] Error pausing campaign:', err);
    return { success: false, error: err.message };
  }
}

// Resume a campaign back to 'sending' so the cron drains its remaining
// pending recipients. Handles two distinct scenarios:
//
//   1) Normal resume: campaign is 'paused' (operator hit Pause).
//   2) Stuck recovery: campaign is 'sent', 'failed', or 'cancelled' but
//      still has pending/processing recipient rows (e.g. the GRAFTAs
//      incident, or any future race / timeout that left rows orphaned).
//
// In BOTH cases we refuse to act unless there are pending rows to drain.
// Processing-only rows need provider reconciliation, not another submission;
// resuming a fully-completed campaign would be
// a no-op at best and confusing at worst. completed_at and cancelled_at
// are cleared so the cron's mark-sent path can set completed_at correctly
// when the drain finishes.
export async function resumeCampaign(campaignId, tenantId, resumedBy = null, options = {}) {
  if (!supabase) {
    return { success: false, error: 'Database not configured' };
  }

  try {
    const { data: campaign, error: fetchError } = await supabase
      .from('email_campaign')
      .select('*')
      .eq('id', campaignId)
      .eq('tenant_id', tenantId)
      .single();

    if (fetchError || !campaign) {
      return { success: false, error: 'Campaign not found' };
    }
    if (campaign.archived_at) return archivedCampaignConflict(campaign);
    if ((Object.hasOwn(options, 'expectedStatus') && campaign.status !== options.expectedStatus) ||
        (Object.hasOwn(options, 'expectedUpdatedAt') && campaign.updated_at !== options.expectedUpdatedAt)) {
      return campaignConflict();
    }
    if (campaign.category_review_required) {
      return { success: false, error: 'Campaign requires audience and category review before it can resume.' };
    }
    const listValidation = await validateCampaignAudienceLists(campaign, tenantId);
    if (!listValidation.valid) return { success: false, error: listValidation.reason };

    const resumableFromPaused = campaign.status === 'paused';
    await resolveCampaignEventSurvey(supabase, campaign, tenantId);
    const resumableFromStuck = ['sent', 'failed', 'cancelled'].includes(campaign.status);

    if (!resumableFromPaused && !resumableFromStuck) {
      return { success: false, error: `Cannot resume campaign with status: ${campaign.status}. Only paused or finished campaigns with remaining recipients can be resumed.` };
    }

    // A resume is a new authorization to submit the remaining recipients.
    // Validate before counting recipients or changing campaign state so legacy
    // campaigns with malformed stored senders remain completely untouched.
    const senderValidation = validateCampaignSenderEmail(campaign.from_email);
    if (!senderValidation.valid) {
      return { success: false, error: senderValidation.error, code: 'INVALID_SENDER_EMAIL' };
    }

    if (campaign.preparation_generation) {
      const { data: preparation, error } = await supabase.from('campaign_preparation')
        .select('phase').eq('id', campaign.preparation_generation).maybeSingle();
      if (error) throw error;
      if (preparation && preparation.phase !== 'complete') {
        if (!['paused', 'failed'].includes(campaign.status)) {
          return { success: false, error: 'Cancelled or incomplete preparation cannot resume delivery.' };
        }
        const resumed = await preparationStep(supabase, campaign.preparation_generation,
          crypto.randomUUID(), 'resume');
        return { success: true, status: resumed.status, preparationPending: true, campaignId };
      }
    }

    const { count: pendingCount, error: pendingError } = await supabase
      .from('email_campaign_recipient')
      .select('*', { count: 'exact', head: true })
      .eq('campaign_id', campaignId)
      .eq('status', 'pending');
    if (pendingError) throw pendingError;

    if (!pendingCount || pendingCount === 0) {
      const { count: processingCount, error: processingError } = await supabase
        .from('email_campaign_recipient').select('*', { count: 'exact', head: true })
        .eq('campaign_id', campaignId).eq('status', 'processing');
      if (processingError) throw processingError;
      return { success: false, error: processingCount
        ? `${processingCount} processing recipients require provider reconciliation before this campaign can finish; none are safe to retry.`
        : 'Nothing to resume — there are no pending recipients for this campaign.' };
    }

    const resumedAt = nextCampaignUpdatedAt(campaign.updated_at);
    // Atomic flip: only proceed if the status is still what we read above.
    // Clear completed_at + cancelled_at so the cron's completion path will
    // set them correctly when the drain actually finishes.
    let resumeQuery = supabase
      .from('email_campaign')
      .update({
        status: 'sending',
        completed_at: null,
        cancelled_at: null,
        cancelled_by: null,
        updated_at: resumedAt,
      })
      .eq('id', campaignId)
      .eq('tenant_id', tenantId)
      .eq('status', campaign.status)
      .eq('category_review_required', false);
    resumeQuery = campaign.updated_at == null
      ? resumeQuery.is('updated_at', null)
      : resumeQuery.eq('updated_at', campaign.updated_at);
    const { data: updatedRows, error: updateError } = await resumeQuery.select('id');

    if (updateError) throw updateError;

    if (!updatedRows || updatedRows.length === 0) {
      return campaignConflict();
    }

    // Only pending rows can be claimed by the cron. Cancelled rows stay
    // cancelled; processing rows require provider reconciliation.

    const reason = resumableFromPaused ? 'paused' : `stuck-${campaign.status}`;
    console.log(`[Campaign Service] Campaign ${campaignId} (${campaign.name}) RESUMED by ${resumedBy || 'unknown'} from '${campaign.status}' → 'sending' (${pendingCount} pending recipients to drain). Reason: ${reason}`);

    return {
      success: true,
      resumed: true,
      campaignId,
      campaignName: campaign.name,
      previousStatus: campaign.status,
      pendingCount,
      resumedAt,
      stuckRecovery: resumableFromStuck,
    };
  } catch (err) {
    console.error('[Campaign Service] Error resuming campaign:', err);
    return { success: false, error: err.message };
  }
}

export async function returnScheduledCampaignToDraft(campaignId, tenantId) {
  if (!supabase) return { success: false, error: 'Database not configured' };
  try {
    const { data: existing, error: readError } = await supabase.from('email_campaign')
      .select('updated_at').eq('id', campaignId).eq('tenant_id', tenantId)
      .eq('status', 'scheduled').maybeSingle();
    if (readError) throw readError;
    if (!existing) return campaignConflict();
    // One atomic transition: a send claim and this update cannot both win.
    let query = supabase.from('email_campaign')
      .update({ status: 'draft', scheduled_at: null, updated_at: nextCampaignUpdatedAt(existing.updated_at) })
      .eq('id', campaignId)
      .eq('tenant_id', tenantId)
      .eq('status', 'scheduled');
    query = matchCampaignValue(query, 'updated_at', existing.updated_at);
    const { data, error } = await query.select().maybeSingle();
    if (error) throw error;
    return data ? { success: true, campaign: data } : campaignConflict();
  } catch (err) {
    return { success: false, error: err.message };
  }
}

export async function deleteCampaign(campaignId, tenantId, options = {}) {
  if (!supabase) {
    return { success: false, error: 'Database not configured' };
  }

  try {
    if (options.expectedStatus) {
      // Recipient and tracking FKs cascade. Never delete children before the
      // guarded parent delete: a competing send may have claimed the row.
      const { data, error } = await supabase.from('email_campaign').delete()
        .eq('id', campaignId)
        .eq('tenant_id', tenantId)
        .is('archived_at', null)
        .eq('status', options.expectedStatus)
        .select('id')
        .maybeSingle();
      if (error) throw error;
      return data ? { success: true } : campaignConflict();
    }
    return await campaignLifecycle(supabase, campaignId, tenantId, 'delete');
  } catch (err) {
    console.error('[Campaign Service] Error deleting campaign:', err);
    return campaignLifecycleError(err);
  }
}

export function generateTrackingToken(campaignId, recipientId, linkIndex) {
  const data = `${campaignId}:${recipientId}:${linkIndex}`;
  return Buffer.from(data).toString('base64url');
}

// Decode the HTML entities a stored href can carry (most importantly &amp;,
// which the rich-text editor writes for a typed `&`) back to their literal
// characters. Without this the entity is percent-encoded verbatim into the
// tracking redirect and survives the round-trip, splitting query strings into
// bogus params like `amp;booking_id` instead of `booking_id`.
function decodeHtmlEntitiesInUrl(url) {
  if (!url) return url;
  return url
    .replace(/&amp;/gi, '&')
    .replace(/&#0*38;/g, '&')
    .replace(/&#x0*26;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&#x0*27;/gi, "'");
}

export function rewriteLinksForTracking(html, campaignId, recipientId, tenantSlug, requestHost = null) {
  if (!html) return html;

  const baseUrl = getTenantBaseUrl(tenantSlug, requestHost);
  let linkIndex = 0;

  const rewritten = html.replace(
    /<a\s+([^>]*href=["'])([^"']+)(["'][^>]*)>/gi,
    (match, prefix, url, suffix) => {
      if (url.startsWith('#') || url.startsWith('mailto:') || url.startsWith('tel:')) {
        return match;
      }

      // Campaign preference aliases are intentionally resolved only after the
      // final tenant footer has been composed. A placeholder that is the whole
      // href must therefore remain reserved here rather than being encoded
      // inside a click-tracking redirect as a literal {{...}} destination.
      if (isStandaloneCampaignPreferencePlaceholder(url)) {
        return match;
      }

      if (url.includes('/email-preferences')) {
        return match;
      }

      // Normalize entity-encoded ampersands (and other entities) to their
      // literal form before wrapping, so the destination link carried in the
      // tracking redirect uses single `&` separators and its query params
      // arrive intact.
      const cleanUrl = decodeHtmlEntitiesInUrl(url);
      // Never encode capabilities into the tracking query (or its logs).
      // Direct fragment links also avoid provider/click analytics ingestion.
      if (cleanUrl.includes('#certificate_grant=')) return match;

      const token = generateTrackingToken(campaignId, recipientId, linkIndex);
      const trackUrl = `${baseUrl}/api/track/click?t=${token}&url=${encodeURIComponent(cleanUrl)}`;
      linkIndex++;

      return `<a ${prefix}${trackUrl}${suffix}>`;
    }
  );

  return rewritten;
}

// Helper to fetch all members with pagination (bypasses Supabase 1000 row limit)
async function fetchAllMembersPaginated(tenantId, selectFields, filters = {}) {
  const allRecords = [];
  const batchSize = 1000;
  let offset = 0;
  let hasMore = true;

  while (hasMore) {
    let query = supabase
      .from('member')
      .select(selectFields)
      .eq('tenant_id', tenantId)
      .not('email', 'ilike', 'deleted_%@deleted.local');

    // Apply optional filters
    if (filters.roleIds && filters.roleIds.length > 0) {
      query = query.in('role_id', filters.roleIds);
    }
    if (filters.memberIds && filters.memberIds.length > 0) {
      query = query.in('id', filters.memberIds);
    }

    query = query
      .order('id', { ascending: true })
      .range(offset, offset + batchSize - 1);

    const { data: batch, error } = await query;

    if (error) {
      console.error('[Campaign Service] Pagination error:', error);
      if (filters.throwOnError) throw error;
      break;
    }

    if (batch && batch.length > 0) {
      allRecords.push(...batch);
      offset += batch.length;
      hasMore = batch.length === batchSize;
    } else {
      hasMore = false;
    }
  }

  return allRecords;
}

const ALLOWED_SEGMENT_TYPES = new Set([
  'audience_list', 'individual_members', 'role', 'organisation', 
  'communication_category', 'form', 'member_group', 'member_group_admins', 'event_attendees',
  'event_form', 'field_filter', 'event_speakers', 'event_waiting_list'
]);

const AUDIENCE_LIST_REPLACEMENT_MESSAGE =
  'This campaign references an audience list affected by a deleted communication category. Replace every disabled list with a new reviewed list before previewing, saving, scheduling, resuming, or sending.';

function directAudienceListIds(campaign) {
  const ids = [];
  if (campaign?.target_type === 'audience_list' && Array.isArray(campaign.target_ids)) {
    ids.push(...campaign.target_ids);
  }
  for (const segment of Array.isArray(campaign?.target_audiences) ? campaign.target_audiences : []) {
    if (segment?.type === 'audience_list' && Array.isArray(segment.ids)) ids.push(...segment.ids);
  }
  return [...new Set(ids.filter(Boolean).map(String))];
}

export async function validateCampaignAudienceLists(campaign, tenantId) {
  const pending = directAudienceListIds(campaign);
  const visited = new Set();
  while (pending.length > 0) {
    const batch = [...new Set(pending.splice(0).filter((id) => !visited.has(id)))];
    if (batch.length === 0) continue;
    batch.forEach((id) => visited.add(id));
    const { data, error } = await supabase
      .from('audience_list')
      .select('id, name, target_audiences, category_review_required')
      .eq('tenant_id', tenantId)
      .in('id', batch);
    if (error) return { valid: false, reason: `Unable to validate audience lists: ${error.message}` };
    if ((data || []).length !== batch.length || (data || []).some((list) => list.category_review_required)) {
      return { valid: false, reason: AUDIENCE_LIST_REPLACEMENT_MESSAGE };
    }
    for (const list of data || []) {
      for (const segment of Array.isArray(list.target_audiences) ? list.target_audiences : []) {
        if (segment?.type === 'event_waiting_list') {
          return { valid: false, reason: 'Select Event waiting list directly on the campaign, not through a saved audience list.' };
        }
        if (segment?.type === 'audience_list' && Array.isArray(segment.ids)) {
          pending.push(...segment.ids.filter(Boolean).map(String));
        }
      }
    }
  }
  return { valid: true };
}

function validateCampaignTargeting(campaign) {
  try { campaignWaitingIds(campaign); }
  catch (error) { return { valid: false, reason: error.message }; }
  const audiences = campaign.target_audiences;
  const hasAudiences = Array.isArray(audiences) && audiences.length > 0;

  if (hasAudiences) {
    for (const segment of audiences) {
      if (!segment.type || !ALLOWED_SEGMENT_TYPES.has(segment.type)) {
        return { valid: false, reason: `Invalid or disallowed audience segment type: "${segment.type}". Campaigns cannot target all members.` };
      }
      if (segment.type === 'field_filter') {
        if (!Array.isArray(segment.filter_groups) || segment.filter_groups.length === 0) {
          return { valid: false, reason: 'Field filter segment has no filter groups configured.' };
        }
      } else if (segment.type === 'event_form') {
        if (!segment.form_id && (!Array.isArray(segment.ids) || segment.ids.length !== 1)) {
          return { valid: false, reason: 'Event form segment must reference exactly one form.' };
        }
        if (typeof segment.received !== 'boolean') {
          return { valid: false, reason: 'Event form segment must specify a Received/Not Received choice.' };
        }
      } else if (segment.type !== 'all_members' && (!Array.isArray(segment.ids) || segment.ids.length === 0)) {
        return { valid: false, reason: `Audience segment "${segment.type}" has no IDs configured.` };
      }
    }
    return { valid: true };
  }

  if (campaign.target_type && campaign.target_type !== 'all_members' && 
      ALLOWED_SEGMENT_TYPES.has(campaign.target_type) &&
      Array.isArray(campaign.target_ids) && campaign.target_ids.length > 0) {
    return { valid: true };
  }

  return { valid: false, reason: 'Campaign has no audience targeting configured. Please select an audience list before sending.' };
}

async function getAudienceListRecipients(targetIds, tenantId, visitedListIds = new Set(), inheritedBypassOptOut = false) {
  const listIds = [...new Set((targetIds || []).filter(Boolean))]
    .filter((listId) => !visitedListIds.has(listId));
  if (listIds.length === 0) return [];

  const { data: lists, error: listsError } = await supabase
    .from('audience_list')
    .select('id, target_audiences, ignore_opt_outs, category_review_required')
    .eq('tenant_id', tenantId)
    .in('id', listIds);
  if (listsError) throw listsError;
  if ((lists || []).length !== listIds.length || (lists || []).some((list) => list.category_review_required)) {
    throw new Error(AUDIENCE_LIST_REPLACEMENT_MESSAGE);
  }

  const recipients = [];
  for (const list of lists || []) {
    const visitedForChildren = new Set(visitedListIds);
    visitedForChildren.add(list.id);
    const bypassOptOut = inheritedBypassOptOut || list.ignore_opt_outs === true;

    const contacts = await fetchAllRows((offset, pageSize) => supabase
      .from('audience_list_external_contact')
      .select('id, email, first_name, last_name')
      .eq('tenant_id', tenantId)
      .eq('audience_list_id', list.id)
      .order('id', { ascending: true })
      .range(offset, offset + pageSize - 1));

    for (const contact of contacts) {
      if (!contact.email) continue;
      recipients.push({
        id: contact.id,
        member_id: null,
        email: contact.email,
        first_name: contact.first_name,
        last_name: contact.last_name,
        ...(bypassOptOut ? { bypass_opt_out: true } : {}),
      });
    }

    for (const segment of Array.isArray(list.target_audiences) ? list.target_audiences : []) {
      const segmentRecipients = segment.type === 'audience_list'
        ? await getAudienceListRecipients(
          segment.ids || [],
          tenantId,
          visitedForChildren,
          bypassOptOut,
        )
        : await getRecipientsForSegment(segment.type, segment.ids || [], tenantId, segment);

      if (bypassOptOut) {
        for (const recipient of segmentRecipients) recipient.bypass_opt_out = true;
      }
      recipients.push(...segmentRecipients);
    }
  }

  return recipients;
}

async function getExplicitCategoryMemberRecipients(categoryIds, tenantId) {
  const preferences = await fetchAllRows((offset, pageSize) => supabase
    .from('member_communication_preference')
    .select('id, member_id, category_id, is_subscribed')
    .eq('tenant_id', tenantId)
    .in('category_id', categoryIds)
    .eq('is_subscribed', true)
    .order('id', { ascending: true })
    .range(offset, offset + pageSize - 1));
  const subscribedMemberIds = [...new Set(preferences.map(({ member_id }) => member_id).filter(Boolean))];
  const batches = await mapBatchesConcurrently(subscribedMemberIds, ID_FILTER_BATCH_SIZE, async (memberIds) => {
    const members = await fetchAllMembersPaginated(
      tenantId,
      'id, email, first_name, last_name, role_id, login_enabled, communications_opted_out_all',
      { memberIds, throwOnError: true }
    );
    return filterExplicitCategorySubscribers(
      members,
      preferences,
      categoryIds,
      { includeGlobalOptOuts: true }
    ).map(member => ({ ...member, category_email_provenance: categoryEmailSource(
      preferences.filter(p => p.member_id === member.id).map(p => p.category_id),
    ) }));
  });

  return batches.flat();
}

async function getRecipientsForSegment(targetType, targetIds, tenantId, segmentData = null) {
  if (targetType === 'event_waiting_list') return resolveWaitingAudience(supabase, tenantId, targetIds);
  if (targetType === 'event_speakers') return resolveSpeakerAudience(supabase, tenantId, segmentData);
  if (targetType === 'event_form' && segmentData?.form_id) targetIds = [segmentData.form_id];
  if (targetType === 'event_form' && targetIds.length !== 1) throw new Error('Select exactly one event form or survey');
  let recipients = [];

  if (!targetType) return recipients;

  if (targetType === 'communication_category' && targetIds.length > 0) {
    recipients = await getExplicitCategoryMemberRecipients(targetIds, tenantId);

    const allExtSubscribers = [];
    let extOffset = 0;
    const extBatchSize = 1000;
    let hasMoreExt = true;

    while (hasMoreExt) {
      const { data: extBatch, error: extError } = await supabase
        .from('email_subscriber')
        .select('id, email, first_name, last_name, communication_category_id')
        .eq('tenant_id', tenantId)
        .in('communication_category_id', targetIds)
        .eq('opted_out', false)
        .order('id', { ascending: true })
        .range(extOffset, extOffset + extBatchSize - 1);
      if (extError) throw extError;

      if (extBatch && extBatch.length > 0) {
        allExtSubscribers.push(...extBatch);
        extOffset += extBatch.length;
        hasMoreExt = extBatch.length === extBatchSize;
      } else {
        hasMoreExt = false;
      }
    }

    if (allExtSubscribers.length > 0) {
      const tenantMembers = await fetchAllMembersPaginated(
        tenantId,
        'id, email',
        { throwOnError: true }
      );
      recipients = mergeExternalCategorySubscribers(
        recipients,
        allExtSubscribers,
        tenantMembers
      );
      for (const recipient of recipients) {
        if (!recipient.category_email_provenance) recipient.category_email_provenance = categoryEmailSource(
          allExtSubscribers.filter(s => s.email?.trim().toLowerCase() === recipient.email?.trim().toLowerCase()).map(s => s.communication_category_id));
      }
    }
  } else if (targetType === 'member_group' && targetIds.length > 0) {
    // Optional in-group role restriction (used by member-side group emails so
    // a Chair can email only Treasurers within their group). Tenant-admin
    // callers don't pass `roles`, preserving the existing wide behavior.
    const roleFilter = segmentData && Array.isArray(segmentData.roles) && segmentData.roles.length > 0
      ? segmentData.roles
      : null;

    const allAssignments = [];
    let assignmentOffset = 0;
    const assignmentBatchSize = 1000;
    let hasMoreAssignments = true;
    const nowIso = preparationContext.getStore()?.at || new Date().toISOString();

    while (hasMoreAssignments) {
      let q = supabase
        .from('member_group_assignment')
        .select('member_id, group_role, expires_at')
        .in('group_id', targetIds);
      if (roleFilter) q = q.in('group_role', roleFilter);
      const { data: batch } = await q.range(assignmentOffset, assignmentOffset + assignmentBatchSize - 1);

      if (batch && batch.length > 0) {
        allAssignments.push(...batch);
        assignmentOffset += batch.length;
        hasMoreAssignments = batch.length === assignmentBatchSize;
      } else {
        hasMoreAssignments = false;
      }
    }

    // Drop expired assignments client-side (tolerates NULL expires_at).
    const liveAssignments = allAssignments.filter(a => a.member_id && (!a.expires_at || new Date(a.expires_at).toISOString() > nowIso));
    const memberIds = [...new Set(liveAssignments.map(a => a.member_id))];

    if (memberIds.length === 0 && roleFilter) {
      console.log(`[Campaign Service] member_group resolver: 0 members for group(s) ${targetIds.join(',')} after role filter [${roleFilter.join(',')}]`);
    }

    if (memberIds.length > 0) {
      const allMembers = [];
      const idBatchSize = ID_FILTER_BATCH_SIZE;
      
      for (let i = 0; i < memberIds.length; i += idBatchSize) {
        const idBatch = memberIds.slice(i, i + idBatchSize);
        const { data: members } = await supabase
          .from('member')
          .select('id, email, first_name, last_name, communications_opted_out_all')
          .eq('tenant_id', tenantId)
          .in('id', idBatch)
          .not('email', 'ilike', 'deleted_%@deleted.local');
        
        if (members) allMembers.push(...members);
      }

      recipients = allMembers.filter(m => m.email);
    }
  } else if (targetType === 'member_group_admins' && targetIds.length > 0) {
    // Task #2981: only the admins of the selected groups. Admin status is the
    // per-assignment is_group_admin flag (legacy leadership roles retired)
    // plus a non-expired expires_at, mirroring memberGroupAdminAccess.js.
    const allAssignments = [];
    let assignmentOffset = 0;
    const assignmentBatchSize = 1000;
    let hasMoreAssignments = true;
    const nowIso = preparationContext.getStore()?.at || new Date().toISOString();

    while (hasMoreAssignments) {
      const { data: batch } = await supabase
        .from('member_group_assignment')
        .select('member_id, expires_at, is_group_admin')
        .in('group_id', targetIds)
        .eq('is_group_admin', true)
        .range(assignmentOffset, assignmentOffset + assignmentBatchSize - 1);

      if (batch && batch.length > 0) {
        allAssignments.push(...batch);
        assignmentOffset += batch.length;
        hasMoreAssignments = batch.length === assignmentBatchSize;
      } else {
        hasMoreAssignments = false;
      }
    }

    const liveAssignments = allAssignments.filter(a =>
      a.member_id
      && a.is_group_admin === true
      && (!a.expires_at || new Date(a.expires_at).toISOString() > nowIso)
    );
    const memberIds = [...new Set(liveAssignments.map(a => a.member_id))];

    if (memberIds.length > 0) {
      const allMembers = [];
      const idBatchSize = ID_FILTER_BATCH_SIZE;

      for (let i = 0; i < memberIds.length; i += idBatchSize) {
        const idBatch = memberIds.slice(i, i + idBatchSize);
        const { data: members } = await supabase
          .from('member')
          .select('id, email, first_name, last_name, communications_opted_out_all')
          .eq('tenant_id', tenantId)
          .in('id', idBatch)
          .not('email', 'ilike', 'deleted_%@deleted.local');

        if (members) allMembers.push(...members);
      }

      recipients = allMembers.filter(m => m.email);
    }
  } else if (targetType === 'role' && targetIds.length > 0) {
    const members = await fetchAllMembersPaginated(
      tenantId,
      'id, email, first_name, last_name, communications_opted_out_all',
      { roleIds: targetIds }
    );

    recipients = members.filter(m => m.email);
  } else if (targetType === 'all_members') {
    const members = await fetchAllMembersPaginated(
      tenantId,
      'id, email, first_name, last_name, communications_opted_out_all'
    );

    recipients = members.filter(m => m.email);
  } else if (targetType === 'individual_members' && targetIds.length > 0) {
    const allMembers = [];
    const idBatchSize = ID_FILTER_BATCH_SIZE;

    for (let i = 0; i < targetIds.length; i += idBatchSize) {
      const idBatch = targetIds.slice(i, i + idBatchSize);
      const { data: members } = await supabase
        .from('member')
        .select('id, email, first_name, last_name, communications_opted_out_all')
        .eq('tenant_id', tenantId)
        .in('id', idBatch)
        .not('email', 'ilike', 'deleted_%@deleted.local');

      if (members) allMembers.push(...members);
    }

    recipients = allMembers.filter(m => m.email);
  } else if (targetType === 'form' && targetIds.length > 0) {
    const { data: forms } = await supabase
      .from('form')
      .select('id, name, communication_category_id')
      .eq('tenant_id', tenantId)
      .in('id', targetIds);

    if (forms && forms.length > 0) {
      const categoryIds = [...new Set(forms.map(f => f.communication_category_id).filter(Boolean))];
      const formIds = forms.map(f => f.id);

      if (categoryIds.length > 0) {
        recipients = await getExplicitCategoryMemberRecipients(categoryIds, tenantId);
      }

      const subscribers = await fetchAllRows((offset, pageSize) => supabase
        .from('email_subscriber')
        .select('id, email, first_name, last_name, form_id, communication_category_id')
        .eq('tenant_id', tenantId)
        .eq('opted_out', false)
        .in('form_id', formIds)
        .order('id', { ascending: true })
        .range(offset, offset + pageSize - 1));

      if (subscribers.length > 0) {
        const categorizedFormIds = new Set(
          forms
            .filter(({ communication_category_id }) => Boolean(communication_category_id))
            .map(({ id }) => id)
        );
        const categorySubscribers = subscribers.filter(({ form_id }) => categorizedFormIds.has(form_id));
        const uncategorizedSubscribers = subscribers.filter(({ form_id }) => !categorizedFormIds.has(form_id));
        const tenantMembers = categorySubscribers.length > 0
          ? await fetchAllMembersPaginated(
            tenantId,
            'id, email',
            { throwOnError: true }
          )
          : [];
        recipients = mergeExternalCategorySubscribers(
          recipients,
          categorySubscribers,
          tenantMembers
        );
        recipients = mergeExternalCategorySubscribers(
          recipients,
          uncategorizedSubscribers,
          []
        );
        for (const recipient of recipients) {
          if (!recipient.category_email_provenance) {
            const subscriber = subscribers.find(s => s.id === recipient.id);
            const categoryId = forms.find(f => f.id === subscriber?.form_id)?.communication_category_id;
            recipient.category_email_provenance = categoryId ? categoryEmailSource([categoryId]) : unrestrictedEmailSource();
          }
        }
      }
    }
  } else if (targetType === 'fundraisers') {
    const campaignFilter = targetIds.includes('all') ? null : targetIds;

    let allTeamMembers = [];
    let tmOffset = 0;
    const tmBatchSize = 1000;
    let hasMoreTm = true;

    while (hasMoreTm) {
      let query = supabase
        .from('fundraising_team_member')
        .select('id, email, first_name, last_name, campaign_id')
        .eq('tenant_id', tenantId);

      if (campaignFilter && campaignFilter.length > 0) {
        query = query.in('campaign_id', campaignFilter);
      }

      const { data: batch } = await query.range(tmOffset, tmOffset + tmBatchSize - 1);

      if (batch && batch.length > 0) {
        allTeamMembers.push(...batch);
        tmOffset += batch.length;
        hasMoreTm = batch.length === tmBatchSize;
      } else {
        hasMoreTm = false;
      }
    }

    recipients = allTeamMembers
      .filter(tm => tm.email)
      .map(tm => ({
        id: tm.id,
        member_id: null,
        email: tm.email,
        first_name: tm.first_name,
        last_name: tm.last_name
      }));

  } else if (targetType === 'donors') {
    const campaignFilter = targetIds.includes('all') ? null : targetIds;

    let allDonations = [];
    let donOffset = 0;
    const donBatchSize = 1000;
    let hasMoreDon = true;

    while (hasMoreDon) {
      let query = supabase
        .from('fundraising_donation')
        .select('id, donor_name, donor_email, campaign_id')
        .eq('tenant_id', tenantId)
        .eq('payment_status', 'succeeded');

      if (campaignFilter && campaignFilter.length > 0) {
        query = query.in('campaign_id', campaignFilter);
      }

      const { data: batch } = await query.range(donOffset, donOffset + donBatchSize - 1);

      if (batch && batch.length > 0) {
        allDonations.push(...batch);
        donOffset += batch.length;
        hasMoreDon = batch.length === donBatchSize;
      } else {
        hasMoreDon = false;
      }
    }

    recipients = allDonations
      .filter(d => d.donor_email)
      .map(d => {
        const nameParts = (d.donor_name || '').split(' ');
        return {
          id: d.id,
          member_id: null,
          email: d.donor_email,
          first_name: nameParts[0] || '',
          last_name: nameParts.slice(1).join(' ') || ''
        };
      });
  } else if (targetType === 'event_attendees' && targetIds.length > 0) {
    // Per-event ticket-type selection: { [eventId]: 'all' | [{id, name}] }
    // When a specific selection exists for an event, only include bookings whose
    // ticket class matches. Absent or 'all' means include all confirmed attendees.
    const ticketTypeSel = (segmentData && segmentData.ticket_type_selection) || null;

    // Per-event attendance selection: { [eventId]: 'all' | 'attended' | 'not_attended' }
    // Absent or 'all' means include all confirmed bookings regardless of check-in.
    const attendanceSelRaw = (segmentData && segmentData.attendance_selection) || null;
    const attendanceSel = attendanceSelRaw && typeof attendanceSelRaw === 'object'
      ? Object.fromEntries(
          Object.entries(attendanceSelRaw).filter(([, v]) => v === 'attended' || v === 'not_attended')
        )
      : null;
    const hasAttendanceFilter = attendanceSel && Object.keys(attendanceSel).length > 0;

    const NO_TICKET_TYPE_SENTINEL = '__no_ticket_type__';

    const shouldKeepBooking = (row, isComplex) => {
      if (!ticketTypeSel) return true;
      const sel = ticketTypeSel[row.event_id];
      if (!sel || sel === 'all' || !Array.isArray(sel) || sel.length === 0) return true;

      // "No ticket type" sentinel: bookings with neither a ticket class id nor name
      const hasNoTicketType = !row.ticket_class_id && !row.ticket_class_name;
      const sentinelSelected = sel.some(tc => tc.id === NO_TICKET_TYPE_SENTINEL);
      if (hasNoTicketType && sentinelSelected) return true;

      // Named-tier matching — exclude the sentinel so it doesn't pollute id/name lists
      const namedSel = sel.filter(tc => tc.id !== NO_TICKET_TYPE_SENTINEL);
      if (isComplex) {
        const selectedIds = namedSel.map(tc => tc.id).filter(Boolean);
        const selectedNamesLower = namedSel.map(tc => tc.name).filter(Boolean).map(n => n.toLowerCase());
        if (row.ticket_class_id && selectedIds.includes(row.ticket_class_id)) return true;
        if (row.ticket_class_name && selectedNamesLower.includes(row.ticket_class_name.toLowerCase())) return true;
        return false;
      } else {
        const selectedNamesLower = namedSel.map(tc => tc.name).filter(Boolean).map(n => n.toLowerCase());
        if (row.ticket_class_name && selectedNamesLower.includes(row.ticket_class_name.toLowerCase())) return true;
        return false;
      }
    };

    const collectBookings = async (table, isComplex) => {
      const rows = [];
      const idBatchSize = 200;
      // Simple bookings carry check-in state directly; complex bookings need
      // their id so session check-ins can be looked up afterwards.
      const selectCols = hasAttendanceFilter
        ? (isComplex
            ? 'id, event_id, ticket_class_id, ticket_class_name, attendee_email, attendee_first_name, attendee_last_name, member_id'
            : 'id, event_id, ticket_class_id, ticket_class_name, attendee_email, attendee_first_name, attendee_last_name, member_id, checked_in_at')
        : 'event_id, ticket_class_id, ticket_class_name, attendee_email, attendee_first_name, attendee_last_name, member_id';
      for (let i = 0; i < targetIds.length; i += idBatchSize) {
        const idBatch = targetIds.slice(i, i + idBatchSize);
        let offset = 0;
        const pageSize = 1000;
        let hasMore = true;
        while (hasMore) {
          const { data, error } = await supabase
            .from(table)
            .select(selectCols)
            .eq('tenant_id', tenantId)
            .eq('status', 'confirmed')
            .in('event_id', idBatch)
            .order('id')
            .range(offset, offset + pageSize - 1);
          if (error) {
            console.error(`[EventAttendees] ${table} query error:`, error);
            throw new Error('Unable to load event audience bookings', { cause: error });
          }
          if (data && data.length > 0) {
            const kept = ticketTypeSel ? data.filter(row => shouldKeepBooking(row, isComplex)) : data;
            rows.push(...kept);
            offset += data.length;
            hasMore = true;
          } else {
            hasMore = false;
          }
        }
      }
      return rows;
    };

    let [regularBookings, complexBookings] = await Promise.all([
      collectBookings('booking', false),
      collectBookings('complex_event_booking', true),
    ]);

    if (hasAttendanceFilter) {
      const [recordedRegular, recordedComplex] = await Promise.all([
        recordedAudienceAttendance(supabase, tenantId, 'booking', regularBookings.filter(row => attendanceSel[row.event_id]).map(row => row.id)),
        recordedAudienceAttendance(supabase, tenantId, 'complex_event_booking', complexBookings.filter(row => attendanceSel[row.event_id]).map(row => row.id)),
      ]);
      // Complex events: attended = at least one session check-in with checked_in_at set.
      const complexIdsNeedingLookup = complexBookings
        .filter(row => attendanceSel[row.event_id])
        .map(row => row.id)
        .filter(Boolean);
      const attendedComplexBookingIds = new Set();
      const ckBatchSize = 200;
      for (let i = 0; i < complexIdsNeedingLookup.length; i += ckBatchSize) {
        const idBatch = complexIdsNeedingLookup.slice(i, i + ckBatchSize);
        let offset = 0;
        const pageSize = 1000;
        let hasMore = true;
        while (hasMore) {
          const { data, error } = await supabase
            .from('complex_event_session_checkin')
            .select('booking_id')
            .eq('tenant_id', tenantId)
            .in('booking_id', idBatch)
            .not('checked_in_at', 'is', null)
            .order('booking_id').order('session_id')
            .range(offset, offset + pageSize - 1);
          if (error) {
            console.error('[EventAttendees] session check-in lookup error:', error);
            throw new Error('Unable to verify session attendance', { cause: error });
          }
          if (data && data.length > 0) {
            for (const ck of data) attendedComplexBookingIds.add(ck.booking_id);
            offset += data.length;
            hasMore = true;
          } else {
            hasMore = false;
          }
        }
      }

      const keepByAttendance = (row, attended) => {
        const sel = attendanceSel[row.event_id];
        if (!sel) return true;
        return sel === 'attended' ? attended : !attended;
      };

      regularBookings = regularBookings.filter(row => keepByAttendance(row, !!row.checked_in_at || recordedRegular.has(row.id)));
      complexBookings = complexBookings.filter(row => keepByAttendance(row, attendedComplexBookingIds.has(row.id) || recordedComplex.has(row.id)));
    }

    const bookingRows = [...regularBookings, ...complexBookings];

    if (bookingRows.length > 0) {
      const isDeletedEmail = (email) => /^deleted_.*@deleted\.local$/i.test(email || '');

      // Attendees identified directly by attendee_email.
      const attendeeByEmail = new Map(); // emailKey -> { email, first_name, last_name }
      // Bookings with no attendee_email fall back to the booker member.
      const fallbackBookerIds = new Set();

      for (const row of bookingRows) {
        const attendeeEmail = (row.attendee_email || '').trim();
        if (attendeeEmail) {
          if (isDeletedEmail(attendeeEmail)) continue;
          const key = attendeeEmail.toLowerCase();
          if (!attendeeByEmail.has(key)) {
            attendeeByEmail.set(key, {
              email: attendeeEmail,
              first_name: row.attendee_first_name || '',
              last_name: row.attendee_last_name || '',
            });
          }
        } else if (row.member_id) {
          fallbackBookerIds.add(row.member_id);
        }
      }

      // Resolve attendee emails to member rows (so members get id + opt-out flag).
      const memberByEmail = new Map(); // emailKey -> member row
      const attendeeEmailArr = [...attendeeByEmail.values()].map((a) => a.email);
      const emailBatchSize = 200;
      for (let i = 0; i < attendeeEmailArr.length; i += emailBatchSize) {
        const batch = attendeeEmailArr.slice(i, i + emailBatchSize);
        // Use the same bounded, deterministic identity selection as durable
        // preparation (highest member ID), rather than unspecified row order.
        const { data: members, error } = await supabase.rpc('campaign_preparation_email_members', {
          p_tenant: tenantId, p_emails: batch.map(email => email.trim().toLowerCase()), p_trim: false,
        });
        if (error) throw error;
        if (!Array.isArray(members)) throw new Error('Campaign email identity lookup returned invalid data');
        if (members) {
          for (const m of members) {
            if (!m.email) continue;
            memberByEmail.set(m.email.toLowerCase(), m);
          }
        }
      }

      // Resolve fallback booker member_ids to member rows.
      const fallbackMembers = [];
      const fallbackIdArr = [...fallbackBookerIds];
      const idBatchSize = ID_FILTER_BATCH_SIZE;
      for (let i = 0; i < fallbackIdArr.length; i += idBatchSize) {
        const batch = fallbackIdArr.slice(i, i + idBatchSize);
        const { data: members, error } = await supabase
          .from('member')
          .select('id, email, first_name, last_name, communications_opted_out_all')
          .eq('tenant_id', tenantId)
          .in('id', batch)
          .not('email', 'ilike', 'deleted_%@deleted.local').order('id');
        if (error) throw error;
        if (members) fallbackMembers.push(...members);
      }

      const seenEmails = new Set();
      const pushMember = (m) => {
        if (!m.email || isDeletedEmail(m.email)) return;
        const key = m.email.toLowerCase();
        if (seenEmails.has(key)) return;
        seenEmails.add(key);
        recipients.push({
          id: m.id,
          member_id: m.id,
          email: m.email,
          first_name: m.first_name,
          last_name: m.last_name,
          communications_opted_out_all: m.communications_opted_out_all,
        });
      };

      // Attendees: prefer the matching member row; otherwise include as a guest.
      for (const [key, attendee] of attendeeByEmail) {
        const member = memberByEmail.get(key);
        if (member) {
          pushMember(member);
        } else {
          if (seenEmails.has(key)) continue;
          seenEmails.add(key);
          recipients.push({
            id: null,
            member_id: null,
            email: attendee.email,
            first_name: attendee.first_name,
            last_name: attendee.last_name,
          });
        }
      }

      // Legacy bookings with no attendee_email: include the booker.
      for (const m of fallbackMembers) {
        pushMember(m);
      }
    }
  } else if (targetType === 'event_form' && targetIds.length > 0) {
    const formId = targetIds[0];
    const received = segmentData ? segmentData.received === true : true;

    const { data: form, error: formLookupError } = await supabase
      .from('form')
      .select('id, name, tenant_id, is_event_related, related_event_id, fields, form_type, survey_settings')
      .eq('id', formId)
      .eq('tenant_id', tenantId)
      .maybeSingle();

    if (formLookupError) throw new Error('Form targeting policy could not be verified');
    if (!form) throw new Error('Event form is missing or inaccessible');
    const completionEmails = null;
    if (form.form_type === 'survey' || segmentData?.survey_assignment_id || segmentData?.assignment_id) {
      const attendees = await resolveEventSurveyAudience(supabase, tenantId, {
        ...segmentData, form_id: formId,
      }, form);
      const memberByEmail = new Map();
      for (let offset = 0; offset < attendees.length; offset += 200) {
        const batch = attendees.slice(offset, offset + 200).map(a => a.email);
        const members = await audienceRows(() => supabase.from('member')
          .select('id, email, first_name, last_name, communications_opted_out_all')
          .eq('tenant_id', tenantId).or(buildEmailCaseInsensitiveOr(batch)),
        'Survey recipient communication preferences');
        for (const member of members) {
          const key = member.email?.trim().toLowerCase();
          const previous = memberByEmail.get(key);
          // Duplicate CRM identities must not hide an opt-out.
          memberByEmail.set(key, { ...member,
            communications_opted_out_all: member.communications_opted_out_all || previous?.communications_opted_out_all });
        }
      }
      for (const attendee of attendees) {
        const member = memberByEmail.get(attendee.email);
        recipients.push(member ? { ...attendee, id: member.id, member_id: member.id,
          communications_opted_out_all: member.communications_opted_out_all } : attendee);
      }
    } else if (form && form.is_event_related && form.related_event_id) {
      const eventId = form.related_event_id;
      const fields = Array.isArray(form.fields) ? form.fields : [];
      const isDeletedEmail = (email) => /^deleted_.*@deleted\.local$/i.test(email || '');
      const isEmail = (v) => typeof v === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

      // Gather confirmed attendees from both booking tables, de-duped by email.
      const collectBookings = async (table) => {
        const rows = [];
        let offset = 0;
        const pageSize = 1000;
        let hasMore = true;
        while (hasMore) {
          const { data, error } = await supabase
            .from(table)
            .select('attendee_email, attendee_first_name, attendee_last_name, member_id')
            .eq('tenant_id', tenantId)
            .eq('status', 'confirmed')
            .eq('event_id', eventId)
            .order('id', { ascending: true })
            .range(offset, offset + pageSize - 1);
          if (error) {
            if (completionEmails) throw new Error('Survey attendee audience could not be loaded');
            console.error(`[EventForm] ${table} query error:`, error);
            break;
          }
          if (data && data.length > 0) {
            rows.push(...data);
            offset += data.length;
            hasMore = data.length === pageSize;
          } else {
            hasMore = false;
          }
        }
        return rows;
      };

      const [regularBookings, complexBookings] = await Promise.all([
        collectBookings('booking'),
        collectBookings('complex_event_booking'),
      ]);
      const bookingRows = [...regularBookings, ...complexBookings];

      const attendeeByEmail = new Map(); // emailKey -> { email, first_name, last_name }
      const fallbackBookerIds = new Set();
      for (const row of bookingRows) {
        const attendeeEmail = (row.attendee_email || '').trim();
        if (attendeeEmail) {
          if (isDeletedEmail(attendeeEmail)) continue;
          const key = attendeeEmail.toLowerCase();
          if (!attendeeByEmail.has(key)) {
            attendeeByEmail.set(key, {
              email: attendeeEmail,
              first_name: row.attendee_first_name || '',
              last_name: row.attendee_last_name || '',
            });
          }
        } else if (row.member_id) {
          fallbackBookerIds.add(row.member_id);
        }
      }

      // Resolve fallback booker member_ids to member rows (gives them an email).
      const fallbackMembers = [];
      const fallbackIdArr = [...fallbackBookerIds];
      const idBatchSize = ID_FILTER_BATCH_SIZE;
      for (let i = 0; i < fallbackIdArr.length; i += idBatchSize) {
        const batch = fallbackIdArr.slice(i, i + idBatchSize);
        const { data: members, error: memberLookupError } = await supabase
          .from('member')
          .select('id, email, first_name, last_name, communications_opted_out_all')
          .eq('tenant_id', tenantId)
          .in('id', batch)
          .not('email', 'ilike', 'deleted_%@deleted.local');
        if (memberLookupError && completionEmails) throw new Error('Survey attendee identities could not be loaded');
        if (members) fallbackMembers.push(...members);
      }
      const fallbackMemberByEmail = new Map();
      for (const m of fallbackMembers) {
        const attendeeEmail = (m.email || '').trim();
        if (!attendeeEmail || isDeletedEmail(attendeeEmail)) continue;
        const key = attendeeEmail.toLowerCase();
        if (!attendeeByEmail.has(key)) {
          attendeeByEmail.set(key, {
            email: attendeeEmail,
            first_name: m.first_name || '',
            last_name: m.last_name || '',
          });
        }
        fallbackMemberByEmail.set(key, m);
      }

      // Load all submissions for the form and extract submitter emails using the
      // three-tier fallback (column -> email-typed/named field -> any email value).
      const extractSubmissionEmail = (submission) => {
        if (isEmail(submission.submitted_by_email)) return submission.submitted_by_email.trim();
        const data = submission.submission_data || {};
        for (const field of fields) {
          if (!field || !field.id) continue;
          const idLower = (field.id || '').toLowerCase();
          const labelLower = (field.label || '').toLowerCase();
          const looksLikeEmail =
            field.type === 'email' ||
            idLower.includes('email') || idLower.includes('e-mail') ||
            labelLower.includes('email') || labelLower.includes('e-mail');
          if (!looksLikeEmail) continue;
          const val = data[field.id];
          if (isEmail(val)) return val.trim();
        }
        for (const value of Object.values(data)) {
          if (isEmail(value)) return value.trim();
        }
        return null;
      };

      const submittedEmails = completionEmails || new Set();
      let subOffset = 0;
      const subPageSize = 1000;
      let hasMoreSubs = true;
      while (!completionEmails && hasMoreSubs) {
        const { data: subs, error: subError } = await supabase
          .from('form_submission')
          .select('id, submitted_by_email, submission_data')
          .eq('form_id', formId)
          .eq('tenant_id', tenantId)
          .range(subOffset, subOffset + subPageSize - 1);
        if (subError) {
          console.error('[EventForm] form_submission query error:', subError);
          break;
        }
        if (subs && subs.length > 0) {
          for (const s of subs) {
            const email = extractSubmissionEmail(s);
            if (email) submittedEmails.add(email.toLowerCase());
          }
          subOffset += subs.length;
          hasMoreSubs = subs.length === subPageSize;
        } else {
          hasMoreSubs = false;
        }
      }

      // Keep attendees who have (received) / haven't (not received) submitted.
      const keptAttendees = [];
      for (const [key, attendee] of attendeeByEmail) {
        const hasSubmitted = submittedEmails.has(key);
        if (received ? hasSubmitted : !hasSubmitted) keptAttendees.push({ key, attendee });
      }

      // Resolve kept attendee emails to member rows so members get id + opt-out.
      const memberByEmail = new Map();
      const keptEmailArr = keptAttendees.map((k) => k.attendee.email);
      const emailBatchSize = 200;
      for (let i = 0; i < keptEmailArr.length; i += emailBatchSize) {
        const batch = keptEmailArr.slice(i, i + emailBatchSize);
        const { data: members, error: memberLookupError } = await supabase
          .from('member')
          .select('id, email, first_name, last_name, communications_opted_out_all')
          .eq('tenant_id', tenantId)
          .or(buildEmailCaseInsensitiveOr(batch));
        if (memberLookupError && completionEmails) throw new Error('Survey recipient communication preferences could not be verified');
        if (members) {
          for (const m of members) {
            if (!m.email) continue;
            memberByEmail.set(m.email.toLowerCase(), m);
          }
        }
      }

      const seenEmails = new Set();
      for (const { key, attendee } of keptAttendees) {
        const member = memberByEmail.get(key) || fallbackMemberByEmail.get(key);
        if (member) {
          if (!member.email || isDeletedEmail(member.email)) continue;
          const mKey = member.email.toLowerCase();
          if (seenEmails.has(mKey)) continue;
          seenEmails.add(mKey);
          recipients.push({
            id: member.id,
            member_id: member.id,
            email: member.email,
            first_name: member.first_name,
            last_name: member.last_name,
            communications_opted_out_all: member.communications_opted_out_all,
          });
        } else {
          if (seenEmails.has(key)) continue;
          seenEmails.add(key);
          recipients.push({
            id: null,
            member_id: null,
            email: attendee.email,
            first_name: attendee.first_name,
            last_name: attendee.last_name,
          });
        }
      }
    }
  } else if (targetType === 'audience_list' && targetIds.length > 0) {
    recipients = await getAudienceListRecipients(targetIds, tenantId);
  } else if (targetType === 'field_filter' && segmentData) {
    await validateAudienceOrganizationGroups(supabase, tenantId, [segmentData]);
    const ALLOWED_CORE_MEMBER_KEYS = new Set(['first_name', 'last_name', 'email', 'job_title', 'role_id', 'login_enabled', 'communications_opted_out_all']);
    const ALLOWED_CORE_ORG_KEYS = new Set(['name', 'status']);
    const ALLOWED_CORE_EVENT_KEYS = new Set(['attended_event']);
    const ALLOWED_OPERATORS = new Set(['equals', 'not_equals', 'contains', 'is_empty', 'is_not_empty', 'is_true', 'is_false', 'greater_than', 'less_than', 'before', 'after', 'is_one_of', 'is_not_one_of']);
    const ALLOWED_SCOPES = new Set(['member', 'organization', 'event']);

    const filterGroups = segmentData.filter_groups || [];
    const customConditions = filterGroups.flatMap(g => g.conditions || []).filter(c => c.entity_scope === 'custom_object');
    const customMetadata = customConditions.length ? await discoverAudienceCustomObjects(supabase, tenantId) : [];
    customConditions.forEach(c => validateCustomObjectCondition(c, customMetadata));
    if (filterGroups.length > 0) {
      const groupMemberSets = [];

      for (const group of filterGroups) {
        const conditions = (group.conditions || []).filter(c => {
          if (c.entity_scope === 'custom_object' || c.entity_scope === 'organization_group') return true;
          if (!ALLOWED_SCOPES.has(c.entity_scope)) return false;
          if (!ALLOWED_OPERATORS.has(c.operator)) return false;
          if (c.entity_scope === 'event') {
            if (!ALLOWED_CORE_EVENT_KEYS.has(c.field_key)) return false;
            if (c.operator !== 'is_one_of' && c.operator !== 'is_not_one_of') return false;
          } else if (c.field_type === 'core') {
            const allowedKeys = c.entity_scope === 'member' ? ALLOWED_CORE_MEMBER_KEYS : ALLOWED_CORE_ORG_KEYS;
            if (!allowedKeys.has(c.field_key)) return false;
          }
          return true;
        });
        if (conditions.length === 0) continue;

        const memberConditions = conditions.filter(c => c.entity_scope === 'member');
        const orgConditions = conditions.filter(c => c.entity_scope === 'organization');
        const eventConditions = conditions.filter(c => c.entity_scope === 'event');

        let memberIds = null;
        let groupOwnerMatches = null;
        const groupConditions = conditions.filter(c => c.entity_scope === 'organization_group');
        if (groupConditions.length) {
          for (let offset = 0; ; offset += 200) {
            const { data, error } = await supabase.from('member').select('id,organization_id,organization_group_id')
              .eq('tenant_id', tenantId).not('email', 'ilike', 'deleted_%@deleted.local')
              .order('id').range(offset, offset + 199);
            if (error) throw error;
            if (!Array.isArray(data)) throw new Error('Organisation Group members could not be loaded.');
            let ids = new Set(data.map(m => m.id));
            for (const c of groupConditions) {
              const matched = await matchOrganizationGroupMembers(supabase, tenantId, data, c, applyPrefValueCondition);
              ids = new Set([...ids].filter(id => matched.has(id)));
            }
            groupOwnerMatches ??= new Set();
            ids.forEach(id => groupOwnerMatches.add(id));
            if (data.length < 200) break;
          }
        }

        if (memberConditions.length > 0) {
          const coreMemberConds = memberConditions.filter(c => c.field_type === 'core');
          const customMemberConds = memberConditions.filter(c => c.field_type === 'custom');

          let coreMatchedIds = null;
          if (coreMemberConds.length > 0) {
            let query = supabase
              .from('member')
              .select('id')
              .eq('tenant_id', tenantId)
              .not('email', 'ilike', 'deleted_%@deleted.local');

            for (const cond of coreMemberConds) {
              query = applyConditionToQuery(query, cond.field_key, cond.operator, cond.value, cond.data_type);
            }

            const allIds = [];
            let offset = 0;
            const batchSize = 1000;
            let hasMore = true;
            while (hasMore) {
              const { data: batch, error } = await query.order('id').range(offset, offset + batchSize - 1);
              if (error) throw error;
              if (batch && batch.length > 0) {
                allIds.push(...batch.map(r => r.id));
                offset += batch.length;
                hasMore = batch.length === batchSize;
              } else { hasMore = false; }
            }
            coreMatchedIds = new Set(allIds);
          }

          let customMatchedIds = null;
          for (const cond of customMemberConds) {
            const selectCols = (cond.data_type === 'number' || cond.data_type === 'decimal') && (cond.operator === 'greater_than' || cond.operator === 'less_than') ? 'member_id, value' : 'member_id';
            let query = supabase
              .from('member_preference_value')
              .select(selectCols)
              .eq('field_id', cond.field_key);

            const { query: filteredQuery, postFilter } = applyPrefValueCondition(query, cond.operator, cond.value, cond.data_type);
            query = filteredQuery;

            const allRows = [];
            let offset = 0;
            const batchSize = 1000;
            let hasMore = true;
            while (hasMore) {
              const { data: batch, error } = await query.order('id').range(offset, offset + batchSize - 1);
              if (error) throw error;
              if (batch && batch.length > 0) {
                allRows.push(...batch);
                offset += batch.length;
                hasMore = batch.length === batchSize;
              } else { hasMore = false; }
            }

            const filteredRows = postFilter ? postFilter(allRows) : allRows;
            const allMemberIds = filteredRows.map(r => r.member_id);

            const condSet = new Set(allMemberIds);
            if (cond.operator === 'is_empty') {
              let allMembersQuery = supabase
                .from('member')
                .select('id')
                .eq('tenant_id', tenantId)
                .not('email', 'ilike', 'deleted_%@deleted.local');
              const allMembers = [];
              let mOffset = 0;
              let mHasMore = true;
              while (mHasMore) {
                const { data: mBatch } = await allMembersQuery.range(mOffset, mOffset + batchSize - 1);
                if (mBatch && mBatch.length > 0) {
                  allMembers.push(...mBatch.map(r => r.id));
                  mOffset += mBatch.length;
                  mHasMore = mBatch.length === batchSize;
                } else { mHasMore = false; }
              }
              const hasValueSet = new Set();
              let hvQuery = supabase
                .from('member_preference_value')
                .select('member_id')
                .eq('field_id', cond.field_key)
                .not('value', 'is', null)
                .neq('value', '')
                .neq('value', '[]');
              let hvOffset = 0;
              let hvHasMore = true;
              while (hvHasMore) {
                const { data: hvBatch } = await hvQuery.range(hvOffset, hvOffset + batchSize - 1);
                if (hvBatch && hvBatch.length > 0) {
                  hvBatch.forEach(r => hasValueSet.add(r.member_id));
                  hvOffset += hvBatch.length;
                  hvHasMore = hvBatch.length === batchSize;
                } else { hvHasMore = false; }
              }
              const emptySet = new Set(allMembers.filter(id => !hasValueSet.has(id)));
              customMatchedIds = customMatchedIds ? new Set([...customMatchedIds].filter(id => emptySet.has(id))) : emptySet;
            } else {
              customMatchedIds = customMatchedIds ? new Set([...customMatchedIds].filter(id => condSet.has(id))) : condSet;
            }
          }

          if (coreMatchedIds !== null && customMatchedIds !== null) {
            memberIds = new Set([...coreMatchedIds].filter(id => customMatchedIds.has(id)));
          } else if (coreMatchedIds !== null) {
            memberIds = coreMatchedIds;
          } else if (customMatchedIds !== null) {
            memberIds = customMatchedIds;
          }
        }

        if (orgConditions.length > 0) {
          const coreOrgConds = orgConditions.filter(c => c.field_type === 'core');
          const customOrgConds = orgConditions.filter(c => c.field_type === 'custom');

          let matchedOrgIds = null;

          if (coreOrgConds.length > 0) {
            let query = supabase
              .from('organization')
              .select('id')
              .eq('tenant_id', tenantId);

            for (const cond of coreOrgConds) {
              query = applyConditionToQuery(query, cond.field_key, cond.operator, cond.value, cond.data_type);
            }

            const allOrgIds = [];
            let offset = 0;
            const batchSize = 1000;
            let hasMore = true;
            while (hasMore) {
              const { data: batch, error } = await query.range(offset, offset + batchSize - 1);
              if (error) { console.error('[FieldFilter] core org query error:', error); break; }
              if (batch && batch.length > 0) {
                allOrgIds.push(...batch.map(r => r.id));
                offset += batch.length;
                hasMore = batch.length === batchSize;
              } else { hasMore = false; }
            }
            matchedOrgIds = new Set(allOrgIds);
          }

          for (const cond of customOrgConds) {
            const selectCols = (cond.data_type === 'number' || cond.data_type === 'decimal') && (cond.operator === 'greater_than' || cond.operator === 'less_than') ? 'organization_id, value' : 'organization_id';
            let query = supabase
              .from('organization_preference_value')
              .select(selectCols)
              .eq('field_id', cond.field_key);

            const { query: filteredQuery, postFilter } = applyPrefValueCondition(query, cond.operator, cond.value, cond.data_type);
            query = filteredQuery;

            const allRows = [];
            let offset = 0;
            const batchSize = 1000;
            let hasMore = true;
            while (hasMore) {
              const { data: batch, error } = await query.range(offset, offset + batchSize - 1);
              if (error) { console.error('[FieldFilter] custom org query error:', error); break; }
              if (batch && batch.length > 0) {
                allRows.push(...batch);
                offset += batch.length;
                hasMore = batch.length === batchSize;
              } else { hasMore = false; }
            }

            const filteredRows = postFilter ? postFilter(allRows) : allRows;
            const allOrgIds = filteredRows.map(r => r.organization_id);

            const condSet = new Set(allOrgIds);
            if (cond.operator === 'is_empty') {
              let allOrgsQuery = supabase
                .from('organization')
                .select('id')
                .eq('tenant_id', tenantId);
              const allOrgs = [];
              let oOffset = 0;
              let oHasMore = true;
              while (oHasMore) {
                const { data: oBatch } = await allOrgsQuery.range(oOffset, oOffset + batchSize - 1);
                if (oBatch && oBatch.length > 0) {
                  allOrgs.push(...oBatch.map(r => r.id));
                  oOffset += oBatch.length;
                  oHasMore = oBatch.length === batchSize;
                } else { oHasMore = false; }
              }
              const hasValueSet = new Set();
              let hvQuery = supabase
                .from('organization_preference_value')
                .select('organization_id')
                .eq('field_id', cond.field_key)
                .not('value', 'is', null)
                .neq('value', '')
                .neq('value', '[]');
              let hvOffset = 0;
              let hvHasMore = true;
              while (hvHasMore) {
                const { data: hvBatch } = await hvQuery.range(hvOffset, hvOffset + batchSize - 1);
                if (hvBatch && hvBatch.length > 0) {
                  hvBatch.forEach(r => hasValueSet.add(r.organization_id));
                  hvOffset += hvBatch.length;
                  hvHasMore = hvBatch.length === batchSize;
                } else { hvHasMore = false; }
              }
              const emptySet = new Set(allOrgs.filter(id => !hasValueSet.has(id)));
              matchedOrgIds = matchedOrgIds ? new Set([...matchedOrgIds].filter(id => emptySet.has(id))) : emptySet;
            } else {
              matchedOrgIds = matchedOrgIds ? new Set([...matchedOrgIds].filter(id => condSet.has(id))) : condSet;
            }
          }

          if (matchedOrgIds && matchedOrgIds.size > 0) {
            const orgIdArr = [...matchedOrgIds];
            const orgMemberIds = new Set();
            const idBatchSize = ID_FILTER_BATCH_SIZE;
            for (let i = 0; i < orgIdArr.length; i += idBatchSize) {
              const idBatch = orgIdArr.slice(i, i + idBatchSize);
              const members = await fetchAllRows((offset, size) => supabase
                .from('member')
                .select('id')
                .eq('tenant_id', tenantId)
                .in('organization_id', idBatch)
                .not('email', 'ilike', 'deleted_%@deleted.local')
                .order('id').range(offset, offset + size - 1));
              if (members) members.forEach(m => orgMemberIds.add(m.id));
            }
            memberIds = memberIds ? new Set([...memberIds].filter(id => orgMemberIds.has(id))) : orgMemberIds;
          } else if (matchedOrgIds && matchedOrgIds.size === 0) {
            memberIds = new Set();
          }
        }

        if (groupOwnerMatches !== null) {
          memberIds = memberIds === null ? groupOwnerMatches : new Set([...memberIds].filter(id => groupOwnerMatches.has(id)));
        }

        if (eventConditions.length > 0) {
          let eventMatchedIds = null;
          let allTenantMemberIds = null;

          const fetchAllTenantMemberIds = async () => {
            if (allTenantMemberIds) return allTenantMemberIds;
            const ids = new Set();
            const pageSize = 1000;
            let offset = 0;
            let hasMore = true;
            while (hasMore) {
              const { data: batch, error } = await supabase
                .from('member')
                .select('id')
                .eq('tenant_id', tenantId)
                .not('email', 'ilike', 'deleted_%@deleted.local')
                .range(offset, offset + pageSize - 1);
              if (error) { console.error('[FieldFilter] all-members query error:', error); break; }
              if (batch && batch.length > 0) {
                batch.forEach(r => ids.add(r.id));
                offset += batch.length;
                hasMore = batch.length === pageSize;
              } else { hasMore = false; }
            }
            allTenantMemberIds = ids;
            return ids;
          };

          const collectAttendeeIds = async (eventIds) => {
            const ids = new Set();
            if (!Array.isArray(eventIds) || eventIds.length === 0) return ids;
            const attendeeEmails = new Map(); // emailKey -> original email
            const fallbackBookerIds = new Set();
            for (const table of ['booking', 'complex_event_booking']) {
              const idBatchSize = 200;
              for (let i = 0; i < eventIds.length; i += idBatchSize) {
                const idBatch = eventIds.slice(i, i + idBatchSize);
                let offset = 0;
                const pageSize = 1000;
                let hasMore = true;
                while (hasMore) {
                  const { data, error } = await supabase
                    .from(table)
                    .select('attendee_email, member_id')
                    .eq('tenant_id', tenantId)
                    .eq('status', 'confirmed')
                    .in('event_id', idBatch)
                    .range(offset, offset + pageSize - 1);
                  if (error) {
                    console.error(`[FieldFilter] ${table} event-attendee query error:`, error);
                    break;
                  }
                  if (data && data.length > 0) {
                    for (const row of data) {
                      const email = (row.attendee_email || '').trim();
                      if (email) {
                        attendeeEmails.set(email.toLowerCase(), email);
                      } else if (row.member_id) {
                        fallbackBookerIds.add(row.member_id);
                      }
                    }
                    offset += data.length;
                    hasMore = data.length === pageSize;
                  } else { hasMore = false; }
                }
              }
            }
            // Legacy rows with no attendee_email fall back to the booker member.
            for (const id of fallbackBookerIds) ids.add(id);
            // Resolve attendee emails to member IDs; guests with no member row are
            // naturally excluded (this filter operates in a member-scope context).
            const emailArr = [...attendeeEmails.values()];
            const emailBatchSize = 200;
            for (let i = 0; i < emailArr.length; i += emailBatchSize) {
              const batch = emailArr.slice(i, i + emailBatchSize);
              const { data: members, error } = await supabase
                .from('member')
                .select('id, email')
                .eq('tenant_id', tenantId)
                .or(buildEmailCaseInsensitiveOr(batch));
              if (error) {
                console.error('[FieldFilter] attendee-email member lookup error:', error);
                continue;
              }
              if (members) members.forEach((m) => ids.add(m.id));
            }
            return ids;
          };

          for (const cond of eventConditions) {
            const eventIds = Array.isArray(cond.value) ? cond.value : (cond.value ? [cond.value] : []);
            if (eventIds.length === 0) continue;
            const attendeeIds = await collectAttendeeIds(eventIds);
            let condSet;
            if (cond.operator === 'is_one_of') {
              condSet = attendeeIds;
            } else {
              const all = await fetchAllTenantMemberIds();
              condSet = new Set([...all].filter(id => !attendeeIds.has(id)));
            }
            eventMatchedIds = eventMatchedIds
              ? new Set([...eventMatchedIds].filter(id => condSet.has(id)))
              : condSet;
          }

          if (eventMatchedIds !== null) {
            memberIds = memberIds !== null
              ? new Set([...memberIds].filter(id => eventMatchedIds.has(id)))
              : eventMatchedIds;
          }
        }

        const customIds = await resolveCustomObjectConditions(supabase, tenantId,
          conditions.filter(c => c.entity_scope === 'custom_object'), customMetadata);
        if (customIds !== null) {
          memberIds = memberIds === null ? customIds : new Set([...memberIds].filter(id => customIds.has(id)));
        }
        if (memberIds !== null) {
          groupMemberSets.push(memberIds);
        }
      }

      if (groupMemberSets.length > 0) {
        const unionIds = new Set();
        for (const s of groupMemberSets) {
          for (const id of s) unionIds.add(id);
        }

        if (unionIds.size > 0) {
          const idArr = [...unionIds];
          const idBatchSize = 100;
          for (let i = 0; i < idArr.length; i += idBatchSize) {
            const idBatch = idArr.slice(i, i + idBatchSize);
            const { data: members, error: memberError } = await supabase
              .from('member')
              .select('id, email, first_name, last_name, communications_opted_out_all')
              .eq('tenant_id', tenantId)
              .in('id', idBatch)
              .not('email', 'ilike', 'deleted_%@deleted.local');
            if (memberError) throw memberError;
            if (members) recipients.push(...members.filter(m => m.email));
          }
        }
      }
    }
  }

  return recipients;
}

// Builds a PostgREST `.or()` clause that matches the `email` column
// case-insensitively against an exact list of emails. Like-wildcards (% _ \)
// and or-reserved chars (\ ( ) , ") are escaped so each entry behaves as an
// exact (case-insensitive) equality rather than a pattern.
function buildEmailCaseInsensitiveOr(emails) {
  const escapeLike = (s) => String(s).replace(/([%_\\])/g, '\\$1');
  const escapeOr = (s) => String(s).replace(/([\\(),"])/g, '\\$1');
  return emails
    .map((e) => `email.ilike."${escapeOr(escapeLike(e))}"`)
    .join(',');
}

export function applyConditionToQuery(query, fieldKey, operator, value, dataType) {
  switch (operator) {
    case 'equals':
      return query.eq(fieldKey, value);
    case 'not_equals':
      return query.neq(fieldKey, value);
    case 'contains':
      return query.ilike(fieldKey, `%${value}%`);
    case 'is_empty':
      return query.or(`${fieldKey}.is.null,${fieldKey}.eq.`);
    case 'is_not_empty':
      return query.not(fieldKey, 'is', null).neq(fieldKey, '');
    case 'is_true':
      return query.eq(fieldKey, true);
    case 'is_false':
      return query.eq(fieldKey, false);
    case 'greater_than':
      return query.gt(fieldKey, value);
    case 'less_than':
      return query.lt(fieldKey, value);
    case 'before':
      return query.lt(fieldKey, value);
    case 'after':
      return query.gt(fieldKey, value);
    case 'is_one_of':
      if (Array.isArray(value)) {
        return query.in(fieldKey, value);
      }
      return query.eq(fieldKey, value);
    default:
      return query.eq(fieldKey, value);
  }
}

export function applyPrefValueCondition(query, operator, value, dataType) {
  const isNumericType = dataType === 'number' || dataType === 'decimal';
  const isMultiSelectType = dataType === 'picklist' || dataType === 'list' || dataType === 'multiselect' || dataType === 'multi_select' || dataType === 'countries' || dataType === 'country';
  switch (operator) {
    case 'equals':
      if (dataType === 'picklist' || dataType === 'dropdown' || isMultiSelectType) {
        return { query: query.or(buildOptionValueOrConditions([value])), postFilter: null };
      }
      return { query: query.eq('value', String(value)), postFilter: null };
    case 'not_equals':
      return { query: query.neq('value', String(value)), postFilter: null };
    case 'contains':
      if (isMultiSelectType && value && (!Array.isArray(value) || value.length)) {
        return {
          query: query.or(buildOptionValueOrConditions(Array.isArray(value) ? value : [value])),
          postFilter: null,
        };
      }
      return { query: query.ilike('value', `%${value}%`), postFilter: null };
    case 'is_not_empty':
      return { query: query.not('value', 'is', null).neq('value', '').neq('value', '[]'), postFilter: null };
    case 'is_true':
      return { query: query.eq('value', 'true'), postFilter: null };
    case 'is_false':
      return { query: query.or('value.eq.false,value.eq.,value.is.null'), postFilter: null };
    case 'greater_than':
      if (isNumericType) {
        const numVal = Number(value);
        return { query: query.not('value', 'is', null).neq('value', ''), postFilter: (rows) => rows.filter(r => { const n = parseFloat(r.value); return !isNaN(n) && n > numVal; }) };
      }
      return { query: query.gt('value', String(value)), postFilter: null };
    case 'less_than':
      if (isNumericType) {
        const numVal = Number(value);
        return { query: query.not('value', 'is', null).neq('value', ''), postFilter: (rows) => rows.filter(r => { const n = parseFloat(r.value); return !isNaN(n) && n < numVal; }) };
      }
      return { query: query.lt('value', String(value)), postFilter: null };
    case 'before':
      return { query: query.lt('value', String(value)), postFilter: null };
    case 'after':
      return { query: query.gt('value', String(value)), postFilter: null };
    case 'is_one_of':
      if (dataType === 'picklist' || dataType === 'dropdown' || isMultiSelectType) {
        const values = Array.isArray(value) ? value : [value];
        if (values.length) return { query: query.or(buildOptionValueOrConditions(values)), postFilter: null };
      }
      if (Array.isArray(value)) {
        return { query: query.in('value', value.map(String)), postFilter: null };
      }
      return { query: query.eq('value', String(value)), postFilter: null };
    case 'is_empty':
      return { query, postFilter: null };
    default:
      return { query: query.eq('value', String(value)), postFilter: null };
  }
}

export async function getTargetRecipients(campaign, tenantId, countOnly = false, detailedLists = false) {
  if (!supabase) {
    return { success: false, error: 'Database not configured' };
  }

  try {
    const listValidation = await validateCampaignAudienceLists(campaign, tenantId);
    if (!listValidation.valid) {
      return { success: false, error: listValidation.reason, code: 'AUDIENCE_LIST_REPLACEMENT_REQUIRED' };
    }
    let allRecipients = [];

    const audiences = campaign.target_audiences;
    if (Array.isArray(audiences) && audiences.length > 0) {
      for (const segment of audiences) {
        const segRecipients = await getRecipientsForSegment(segment.type, segment.ids || [], tenantId, segment);
        allRecipients.push(...segRecipients);
      }
    } else {
      const segRecipients = await getRecipientsForSegment(campaign.target_type, campaign.target_ids || [], tenantId);
      allRecipients.push(...segRecipients);
    }

    const deletedPattern = /^deleted_.*@deleted\.local$/i;
    allRecipients = allRecipients.filter(r => r.email && !deletedPattern.test(r.email));

    // If the campaign / audience list is configured to ignore opt-outs, mark
    // every resolved recipient so the suppression steps below skip them.
    if (campaign.ignore_opt_outs === true) {
      for (const r of allRecipients) r.bypass_opt_out = true;
    }
    const independentInbox = campaign.deliver_to_inbox_when_opted_out === true;
    if (independentInbox) {
      for (const r of allRecipients) r.bypass_opt_out = false;
    }
    const inboxAudience = independentInbox
      ? allRecipients.filter(r => r.member_id !== null && (r.member_id || r.id))
      : [];
    const addressConsent = independentInbox
      ? await campaignAddressConsent(supabase, tenantId, allRecipients.map(r => r.email), campaign.communication_category_id)
      : null;

    const totalAudience = allRecipients.length;
    const rawAudienceList = detailedLists ? allRecipients.map(r => ({ email: r.email, first_name: r.first_name, last_name: r.last_name })) : null;
    for (const recipient of allRecipients) {
      recipient.category_email_provenance ||= unrestrictedEmailSource();
    }
    const categoryOrganizationDecisions = await categoryEmailDecisions(supabase, allRecipients, campaign, tenantId);
    const organizationExcluded = categoryOrganizationDecisions.filter(allowed => !allowed).length;
    allRecipients = allRecipients.filter((recipient, index) => categoryOrganizationDecisions[index]);

    // Step 1: Remove members with global opt-out (communications_opted_out_all flag)
    // Recipients carrying bypass_opt_out (from an "ignore opt-outs" audience list)
    // are exempt from every opt-out suppression step below.
    const beforeGlobal = allRecipients.length;
    const globalFlagRemoved = detailedLists ? allRecipients.filter(r => r.bypass_opt_out !== true &&
      (r.communications_opted_out_all === true || addressConsent?.global.has(r.email.trim().toLowerCase()))) : [];
    allRecipients = allRecipients.filter(r => r.bypass_opt_out === true ||
      (r.communications_opted_out_all !== true && !addressConsent?.global.has(r.email.trim().toLowerCase())));

    // Step 1b: Remove emails with global unsubscribe record
    let globalUnsubscribes = [];
    if (allRecipients.some((recipient) => recipient.bypass_opt_out !== true)) {
      const data = await fetchAllRows((offset, size) => supabase
        .from('email_unsubscribe')
        .select('email')
        .eq('tenant_id', tenantId)
        .eq('unsubscribe_type', 'all').order('id')
        .range(offset, offset + size - 1));
      globalUnsubscribes = data || [];
    }

    const globalUnsubSet = new Set((globalUnsubscribes || []).map(u => u.email.trim().toLowerCase()));
    const globalEmailRemoved = detailedLists ? allRecipients.filter(r => r.bypass_opt_out !== true && globalUnsubSet.has(r.email.trim().toLowerCase())) : [];
    allRecipients = allRecipients.filter(r => r.bypass_opt_out === true || !globalUnsubSet.has(r.email.trim().toLowerCase()));
    const globalOptOuts = beforeGlobal - allRecipients.length;
    const globalOptOutList = detailedLists
      ? [...globalFlagRemoved, ...globalEmailRemoved].map(r => ({ email: r.email, first_name: r.first_name, last_name: r.last_name }))
      : null;

    // Step 2: Filter by campaign's communication category (subscription category funnel)
    let categoryOptOuts = 0;
    let categoryOptOutList = detailedLists ? [] : null;
    const communicationCategoryId = campaign.communication_category_id;
    if (communicationCategoryId && allRecipients.some((recipient) => recipient.bypass_opt_out !== true)) {
      const beforeCategory = allRecipients.length;
      if (detailedLists && addressConsent) {
        categoryOptOutList.push(...allRecipients.filter(r => addressConsent.category.has(r.email.trim().toLowerCase()))
          .map(r => ({ email: r.email, first_name: r.first_name, last_name: r.last_name })));
      }
      allRecipients = allRecipients.filter(r => !addressConsent?.category.has(r.email.trim().toLowerCase()));
      const resolveMemberId = (r) => {
        if (r.member_id === null) return null;
        return r.member_id || r.id;
      };
      const memberIds = [...new Set(allRecipients.map(resolveMemberId).filter(Boolean))];

      if (memberIds.length > 0) {
        const subscribedMemberIds = new Set();
        const activeMemberIds = new Set();
        const PAGE_SIZE = 100;

        await mapBatchesConcurrently(memberIds, PAGE_SIZE, async (batch) => {
          const [{ data: prefs, error: prefError }, { data: members, error: memberError }] = await Promise.all([
            supabase
              .from('member_communication_preference')
              .select('member_id')
              .eq('tenant_id', tenantId)
              .eq('category_id', communicationCategoryId)
              .eq('is_subscribed', true)
              .in('member_id', batch),
            supabase
              .from('member')
              .select('id, email, login_enabled')
              .eq('tenant_id', tenantId)
              .in('id', batch),
          ]);

          if (prefError) throw prefError;
          if (memberError) throw memberError;

          if (prefs && prefs.length > 0) {
            for (const p of prefs) {
              subscribedMemberIds.add(p.member_id);
            }
          }
          for (const member of members || []) {
            if (isActiveCommunicationMember(member)) activeMemberIds.add(member.id);
          }
        });

        const excludedCount = memberIds.length - subscribedMemberIds.size;
        console.log(`[Campaign Service] Category subscription filter: ${subscribedMemberIds.size} members subscribed, ${excludedCount} excluded (no record or unsubscribed) for category ${communicationCategoryId}`);

        if (detailedLists) {
          const catMemberRemoved = allRecipients.filter(r => {
            const memberId = resolveMemberId(r);
            if (!memberId) return false;
            if (!activeMemberIds.has(memberId)) return true;
            return r.bypass_opt_out !== true && !subscribedMemberIds.has(memberId);
          });
          categoryOptOutList.push(...catMemberRemoved.map(r => ({ email: r.email, first_name: r.first_name, last_name: r.last_name })));
        }

        allRecipients = allRecipients.filter(r => {
          const memberId = resolveMemberId(r);
          if (!memberId) return true;
          if (!activeMemberIds.has(memberId)) return false;
          if (r.bypass_opt_out === true) return true;
          return subscribedMemberIds.has(memberId);
        });
      }

      // Also filter external subscribers who opted out of this category
      const categoryUnsubscribes = await fetchAllRows((offset, size) => supabase
        .from('email_unsubscribe')
        .select('email')
        .eq('tenant_id', tenantId)
        .eq('unsubscribe_type', 'category')
        .eq('communication_category_id', communicationCategoryId).order('id')
        .range(offset, offset + size - 1));

      if (categoryUnsubscribes && categoryUnsubscribes.length > 0) {
        const categoryUnsubSet = new Set(categoryUnsubscribes.map(u => u.email.trim().toLowerCase()));
        if (detailedLists) {
          const catEmailRemoved = allRecipients.filter(r => r.bypass_opt_out !== true && categoryUnsubSet.has(r.email.trim().toLowerCase()));
          categoryOptOutList.push(...catEmailRemoved.map(r => ({ email: r.email, first_name: r.first_name, last_name: r.last_name })));
        }
        allRecipients = allRecipients.filter(r => r.bypass_opt_out === true || !categoryUnsubSet.has(r.email.trim().toLowerCase()));
      }
      categoryOptOuts = beforeCategory - allRecipients.length;
    }

    // Deduplicate by email
    const beforeDedup = allRecipients.length;
    const uniqueRecipients = [];
    const seenEmails = new Set();
    const byEmail = new Map();
    for (const r of allRecipients) {
      const emailLower = r.email.toLowerCase();
      if (!seenEmails.has(emailLower)) {
        seenEmails.add(emailLower);
        uniqueRecipients.push(r);
        byEmail.set(emailLower, r);
      } else {
        const existing = byEmail.get(emailLower);
        existing.category_email_provenance = mergeCategoryEmailSources(existing.category_email_provenance, r.category_email_provenance);
      }
    }
    const duplicatesRemoved = beforeDedup - uniqueRecipients.length;

    let emailEligible = uniqueRecipients.length;
    for (const r of inboxAudience) {
      const emailLower = r.email.toLowerCase();
      if (!seenEmails.has(emailLower)) {
        seenEmails.add(emailLower);
        uniqueRecipients.push({ ...r, inbox_only: true, bypass_opt_out: false });
      }
    }
    const lifecycleSuppressed=await campaignLifecycleSuppressedAddresses(supabase,tenantId,uniqueRecipients.map(row=>row.email));
    const lifecycleExcluded=uniqueRecipients.filter(row=>lifecycleSuppressed.has(row.email.trim().toLowerCase())).length;
    for(let index=uniqueRecipients.length-1;index>=0;index--){
      if(lifecycleSuppressed.has(uniqueRecipients[index].email.trim().toLowerCase()))uniqueRecipients.splice(index,1);
    }
    const sampled=await sampleAddresses(supabase,tenantId,uniqueRecipients.map(row=>row.email));
    for(let index=uniqueRecipients.length-1;index>=0;index--){
      if(sampled.has(uniqueRecipients[index].email.trim().toLowerCase()))uniqueRecipients.splice(index,1);
    }
    emailEligible=uniqueRecipients.filter(row=>!row.inbox_only).length;
    const stats = {
      organizationExcluded,
      lifecycleExcluded,
      emailEligible,
      inboxOnly: uniqueRecipients.length - emailEligible,
      totalAudience,
      globalOptOuts,
      categoryOptOuts,
      duplicatesRemoved,
      finalCount: uniqueRecipients.length,
    };

    if (countOnly) {
      return { success: true, count: uniqueRecipients.length, stats };
    }

    const result = { success: true, recipients: uniqueRecipients, stats };
    if (detailedLists) {
      result.detailedLists = {
        audience: rawAudienceList,
        globalOptOuts: globalOptOutList,
        categoryOptOuts: categoryOptOutList,
      };
    }
    return result;
  } catch (err) {
    if (err.code === 'PREPARATION_YIELD') throw err;
    console.error('[Campaign Service] Error getting recipients:', err);
    return { success: false, error: err.message };
  }
}

const CAMPAIGN_SENDER_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Validate the literal sender stored on a campaign. Sending code deliberately
 * does not fall back to tenant defaults: the operator must correct and save
 * the campaign so the sender shown in the editor is the sender submitted.
 */
export function validateCampaignSenderEmail(fromEmail) {
  const value = typeof fromEmail === 'string' ? fromEmail.trim() : '';
  if (value && value === fromEmail && CAMPAIGN_SENDER_EMAIL_REGEX.test(value)) {
    return { valid: true };
  }

  const displayedValue = value || '(empty)';
  return {
    valid: false,
    error: `Sender email address "${displayedValue}" is invalid. Enter a valid email address (for example, name@example.com) in Sender Information, save the campaign, and try again.`,
  };
}

export async function scheduleCampaign(campaignId, tenantId, scheduledAt, options = {}) {
  if (!supabase) {
    return { success: false, error: 'Database not configured' };
  }

  try {
    const { success, campaign, error } = await getCampaign(campaignId, tenantId);
    if (!success || !campaign) {
      return { success: false, error: error || 'Campaign not found' };
    }
    if (campaign.archived_at) return archivedCampaignConflict(campaign);
    await resolveCampaignEventSurvey(supabase, campaign, tenantId);
    if (Object.hasOwn(options, 'expectedUpdatedAt') && campaign.updated_at !== options.expectedUpdatedAt) {
      return campaignConflict();
    }

    const senderValidation = validateCampaignSenderEmail(campaign.from_email);
    if (!senderValidation.valid) {
      return { success: false, error: senderValidation.error, code: 'INVALID_SENDER_EMAIL' };
    }

    if (campaign.status !== 'draft') {
      return { success: false, error: `Cannot schedule campaign with status: ${campaign.status}` };
    }
    if (campaign.category_review_required) {
      return { success: false, error: 'Campaign requires audience and category review before it can be scheduled.' };
    }
    const listValidation = await validateCampaignAudienceLists(campaign, tenantId);
    if (!listValidation.valid) return { success: false, error: listValidation.reason };

    const targetingValidation = validateCampaignTargeting(campaign);
    if (!targetingValidation.valid) {
      console.error(`[Campaign Service] BLOCKED SCHEDULE: Campaign ${campaignId} - ${targetingValidation.reason}`);
      return { success: false, error: targetingValidation.reason };
    }

    let scheduleQuery = supabase
      .from('email_campaign')
      .update({ 
        status: 'scheduled', 
        scheduled_at: scheduledAt.toISOString(),
        preparation_actor_member_id: options.initiatingMemberId || null,
        updated_at: nextCampaignUpdatedAt(campaign.updated_at)
      })
      .eq('id', campaignId)
      .eq('tenant_id', tenantId)
      .eq('status', options.expectedStatus || 'draft')
      .eq('category_review_required', false);
    scheduleQuery = matchCampaignValue(scheduleQuery, 'updated_at',
      Object.hasOwn(options, 'expectedUpdatedAt') ? options.expectedUpdatedAt : campaign.updated_at);
    const { data: scheduledRows, error: updateError } = await scheduleQuery.select('id');

    if (updateError) {
      throw updateError;
    }
    if (!scheduledRows || scheduledRows.length !== 1) {
      return campaignConflict();
    }

    console.log(`[Campaign Service] Campaign ${campaignId} scheduled for ${scheduledAt.toISOString()}`);
    return { 
      success: true, 
      scheduled: true,
      scheduledAt: scheduledAt.toISOString()
    };
  } catch (err) {
    console.error('[Campaign Service] Error scheduling campaign:', err);
    return { success: false, error: err.message };
  }
}

export async function processScheduledCampaigns(options = {}) {
  if (!supabase) {
    return { success: false, error: 'Database not configured' };
  }

  try {
    const deadline = options.deadline ?? Date.now() + CAMPAIGN_WORK_BUDGET_MS;
    const now = new Date().toISOString();
    
    // Find all scheduled campaigns that are due
    const { data: dueCampaigns, error: fetchError } = await supabase
      .from('email_campaign')
      .select('id, tenant_id, name, scheduled_at, updated_at')
      .eq('status', 'scheduled')
      .is('archived_at', null)
      .eq('category_review_required', false)
      .lte('scheduled_at', now);

    if (fetchError) {
      throw fetchError;
    }

    const scheduledResults = [];
    if (dueCampaigns && dueCampaigns.length > 0) {
      for (const campaign of dueCampaigns) {
        // Leave a preparation margin; recipient resolution/insert is not
        // safely interruptible once this campaign claims 'preparing'.
        if (deadline - Date.now() < 10_000) break;
        // Back to draft, so an upgrade never sends a campaign that is by then out of date.
        if (!(await packageGate.allows(campaign.tenant_id, { any: ['email-campaigns', 'member-groups'] }, { db: supabase }))) {
          await returnScheduledCampaignToDraft(campaign.id, campaign.tenant_id);
          continue;
        }
        console.log(`[Campaign Service] Processing scheduled campaign: ${campaign.id} (${campaign.name})`);
        const result = await sendCampaign(campaign.id, campaign.tenant_id, null, {
          expectedStatus: 'scheduled',
          expectedScheduledAt: campaign.scheduled_at,
          expectedUpdatedAt: campaign.updated_at,
        });
        scheduledResults.push({
          campaignId: campaign.id,
          name: campaign.name,
          ...result
        });
      }
    }

    // Preparation has its own smaller budget; a huge audience cannot consume
    // the entire delivery window for already-ready campaigns.
    const preparationResult = campaignHasTime(deadline)
      ? await processPreparingCampaigns({ deadline: Math.min(deadline, Date.now() + PREPARATION_BUDGET_MS) })
      : { success: true, processed: 0, budgetExhausted: true };
    const sendingResult = campaignHasTime(deadline)
      ? await processSendingCampaigns({ deadline })
      : { success: true, processed: 0, campaigns: [], budgetExhausted: true };
    if (!sendingResult.success || !preparationResult.success) return {
      success: false, error: preparationResult.error || sendingResult.error,
      campaigns: scheduledResults, preparingCampaigns: preparationResult, sendingCampaigns: sendingResult,
    };

    return { 
      success: true, 
      processed: scheduledResults.length,
      campaigns: scheduledResults,
      sendingCampaigns: sendingResult,
      preparingCampaigns: preparationResult,
      budgetExhausted: scheduledResults.length < (dueCampaigns?.length || 0) || sendingResult.budgetExhausted === true,
    };
  } catch (err) {
    console.error('[Campaign Service] Error processing scheduled campaigns:', err);
    return { success: false, error: err.message };
  }
}

// Pure decision predicate for processSendingCampaigns(). Extracted so it can
// be unit-tested without a database. Returns true ONLY when it is safe to
// flip a 'sending' campaign to 'sent'. The race fix is the `anyRowCount === 0`
// branch: a campaign with no recipient rows at all is mid-insert, not done.
export function shouldMarkCampaignSent({ pendingCount, processingCount, anyRowCount }) {
  if ((pendingCount || 0) > 0) return false;
  if ((processingCount || 0) > 0) return false;
  if (!anyRowCount || anyRowCount === 0) return false;
  return true;
}

export async function processPreparingCampaigns(options = {}) {
  const deadline = options.deadline ?? Date.now() + PREPARATION_BUDGET_MS;
  const { data: campaigns, error } = await supabase.from('campaign_preparation')
    .select('id,campaign_id,tenant_id,email_campaign!inner(status,preparation_generation,archived_at)')
    .is('email_campaign.archived_at', null)
    .eq('email_campaign.status', 'preparing').neq('phase', 'complete')
    .order('updated_at').limit(20);
  if (error) return { success: false, error: error.message };
  const results = [];
  for (const campaign of campaigns || []) {
    if (Date.now() >= deadline - 2000) break;
    if (campaign.email_campaign?.preparation_generation !== campaign.id) continue;
    try {
      results.push({ campaignId: campaign.campaign_id, ...await prepareCampaignAudience({
        db: rawSupabase, generation: campaign.id, deadline,
        onMetrics: metrics => console.log('[Campaign Service] Preparation aggregate', {
          campaignId: campaign.campaign_id, ...metrics,
        }),
        // Quota approval/reservation and promotion are serialized in the RPC,
        // not a racy application-level read/count followed by an insert.
        resolveChunk: input => resolvePreparationChunk({ ...input,
          conditions: { applyConditionToQuery, applyPrefValueCondition } }),
        quota: async () => ({ ok: true }),
        authorize: async snapshot => {
          const budget = campaignReadBudget(rawSupabase, deadline - 1500);
          try {
            await preparationContext.run({ db: budget.db }, async () => {
              const gate = await checkCampaignBatchGate(snapshot.id, snapshot.tenant_id, snapshot, true);
              if (!gate.allowed) throw Object.assign(new Error(gate.error || 'Campaign preparation is paused or cancelled'), {
                retryable: gate.retryable === true || gate.stopped === true,
              });
              const lists = await validateCampaignAudienceLists(snapshot, snapshot.tenant_id);
              if (!lists.valid) throw new Error(lists.reason);
              const targeting = validateCampaignTargeting(snapshot);
              if (!targeting.valid) throw new Error(targeting.reason);
            });
          } finally { budget.dispose(); }
        },
      }) });
    } catch (error) {
      results.push({ campaignId: campaign.id, success: false, error: error.message });
    }
  }
  const failures = results.filter(result => !result.success);
  return { success: failures.length === 0, processed: results.length, campaigns: results,
    ...(failures.length ? { error: failures.map(result => `${result.campaignId}: ${result.error || 'Audience preparation failed'}`).join('; ') } : {}),
    budgetExhausted: Date.now() >= deadline - 2000 };
}

// Legacy preparations have no completion proof. Never infer readiness from
// recipient existence; an interrupted bulk insert may have inserted a prefix.
async function recoverStuckPreparingCampaigns(deadline) {
  const STALE_PREPARING_MS = 5 * 60 * 1000; // 5 minutes
  const cutoffIso = new Date(Date.now() - STALE_PREPARING_MS).toISOString();

  const { data: stuck, error } = await supabase
    .from('email_campaign')
    .select('id, tenant_id, name, updated_at')
    .eq('status', 'preparing')
    .is('preparation_generation', null)
    .eq('category_review_required', false)
    .lt('updated_at', cutoffIso);

  if (error) {
    console.warn('[Campaign Service] recoverStuckPreparingCampaigns failed to fetch:', error.message);
    return;
  }

  if (!stuck || stuck.length === 0) return;

  for (const c of stuck) {
    if (deadline != null && !campaignHasTime(deadline)) break;
    console.warn(`[Campaign Service] Legacy preparation ${c.id} requires audience reconciliation; refusing automatic promotion`);
    const { error: recoveryError } = await supabase.from('email_campaign')
      .update({ status: 'failed', category_review_required: true, updated_at: new Date().toISOString() })
      .eq('id', c.id).eq('tenant_id', c.tenant_id)
      .eq('status', 'preparing').eq('updated_at', c.updated_at)
      .is('preparation_generation', null)
      .eq('category_review_required', false);
    if (recoveryError) console.error(`[Campaign Service] Failed to recover preparation ${c.id}:`, recoveryError);
  }
}

// IMPORTANT — race-condition fix: this worker MUST NOT mark a campaign as
// 'sent' unless recipient rows actually exist for it. Without that guard, a
// campaign that has just been flipped to status='sending' but is still in
// the middle of resolving its audience (no recipient rows yet) would be
// prematurely marked 'sent', and only the first batch would be delivered.
// See sendCampaign() for the matching protection (interim 'preparing' status).
export async function processSendingCampaigns(options = {}) {
  if (!supabase) {
    return { success: false, error: 'Database not configured' };
  }

  try {
    const deadline = options.deadline ?? Date.now() + CAMPAIGN_WORK_BUDGET_MS;
    const concurrency = campaignSendConcurrency(options.concurrency ?? process.env.CAMPAIGN_SEND_CONCURRENCY);
    // A faster drain must not merely finish the same 100 rows earlier and
    // wait for the next cron tick. Still bounded: default 800, maximum 1600,
    // shared across slots, with the unchanged invocation-wide 38s deadline.
    const workerBatchSize = BATCH_SIZE * concurrency;
    // Legacy preparations without a completion proof require review. Modern
    // generations are resumed only by their checkpointed preparation worker.
    await recoverStuckPreparingCampaigns(deadline);

    const { data: sendingCampaigns, error: fetchError } = await supabase
      .from('email_campaign')
      .select('*')
      .eq('status', 'sending')
      .is('archived_at', null)
      .eq('category_review_required', false)
      // The last worked campaign moves to the back after its progress update.
      .order('updated_at', { ascending: true });

    if (fetchError) throw fetchError;

    if (!sendingCampaigns || sendingCampaigns.length === 0) {
      return { success: true, processed: 0, campaigns: [] };
    }

    const results = [];
    for (const sc of sendingCampaigns) {
      if (!campaignHasTime(deadline)) break;
      try {
        await resolveCampaignEventSurvey(supabase, sc, sc.tenant_id);
      } catch (error) {
        results.push({ campaignId: sc.id, error: error.message });
        continue;
      }
      await recoverUnsubmittedCampaignClaims(supabase, sc.id);
      const { count: pendingCount, error: pendingReadError } = await supabase
        .from('email_campaign_recipient')
        .select('*', { count: 'exact', head: true })
        .eq('campaign_id', sc.id)
        .eq('status', 'pending');

      if (pendingReadError) throw pendingReadError;
      const { count: processingCount, error: processingReadError } = await supabase
        .from('email_campaign_recipient')
        .select('*', { count: 'exact', head: true })
        .eq('campaign_id', sc.id)
        .eq('status', 'processing');

      if (processingReadError) throw processingReadError;
      if ((!pendingCount || pendingCount === 0) && (!processingCount || processingCount === 0)) {
        // Race-condition guard: refuse to mark sent if NO recipient rows
        // exist at all for this campaign id. That state means another
        // worker (or sendCampaign itself) is still in the middle of
        // inserting recipients — completing here would orphan all of them.
        const { count: anyRowCount, error: totalReadError } = await supabase
          .from('email_campaign_recipient')
          .select('*', { count: 'exact', head: true })
          .eq('campaign_id', sc.id);

        if (totalReadError) throw totalReadError;
        if (!shouldMarkCampaignSent({
          pendingCount: pendingCount || 0,
          processingCount: processingCount || 0,
          anyRowCount: anyRowCount || 0,
        })) {
          console.warn(`[Campaign Service] Campaign ${sc.id} (${sc.name}) is in 'sending' but has zero recipient rows — skipping (likely mid-insert by another worker)`);
          results.push({ campaignId: sc.id, name: sc.name, status: 'skipped', reason: 'no_recipient_rows' });
          continue;
        }

        const outcome = await getCampaignSendOutcome(sc.id, 'sending');
        const completion = await finalizeCampaignDelivery(supabase, sc.id, sc.tenant_id);
        if (!completion.complete) {
          const freshCampaign = await getCampaign(sc.id, sc.tenant_id);
          results.push({ campaignId: sc.id, name: sc.name, ...outcome, status: freshCampaign.campaign?.status || 'changed', remaining: 0 });
          continue;
        }
        console.log(`[Campaign Service] Campaign ${sc.id} (${sc.name}) completed with status '${outcome.status}'`);
        results.push({ campaignId: sc.id, name: sc.name, ...outcome, remaining: 0 });
        continue;
      }

      if ((!pendingCount || pendingCount === 0) && processingCount > 0) {
        // Check Mailgun for positive acceptance evidence and auto-requeue any
        // >15m-old rows Mailgun confirmed were never accepted (capped at 1
        // automatic retry via maxPriorClaims so it can never loop).
        let recovered = 0;
        let requeued = 0;
        try {
          const { data: tenantRow } = await supabase
            .from('tenant')
            .select('settings')
            .eq('id', sc.tenant_id)
            .maybeSingle();
          const emailDomain = tenantRow?.settings?.email_domain?.domain || process.env.MAILGUN_DOMAIN;
          if (emailDomain && campaignHasTime(deadline)) {
            recovered = await recoverCampaignAcceptance(
              supabase,
              sc,
              emailDomain,
              fetchMailgunEvents,
              Math.min(deadline, Date.now() + 25_000),
            );
            const autoRequeue = await requeueVerifiedUnacceptedProcessing(
              supabase,
              sc,
              { maxPriorClaims: 1 },
            );
            requeued = autoRequeue.requeued || 0;
            if (recovered > 0 || requeued > 0) {
              console.log(`[Campaign Service] Auto-reconciled campaign ${sc.id}: ${recovered} confirmed in Mailgun, ${requeued} verified-unsent re-queued`);
              await finalizeCampaignDelivery(supabase, sc.id, sc.tenant_id);
            }
          }
        } catch (reconcileError) {
          console.error(`[Campaign Service] Auto-reconcile failed for campaign ${sc.id}:`, reconcileError?.message || reconcileError);
        }
        results.push({ campaignId: sc.id, name: sc.name, status: 'processing', processing: processingCount, recovered, requeued });
        continue;
      }

      console.log(`[Campaign Service] Continuing campaign ${sc.id} (${sc.name}) - ${pendingCount} pending`);

      const campaignResult = await getCampaign(sc.id, sc.tenant_id);
      if (!campaignResult.success || !campaignResult.campaign) {
        console.error(`[Campaign Service] Could not load campaign ${sc.id}`);
        continue;
      }

      const campaign = campaignResult.campaign;

      if (campaign.status === 'cancelled') {
        console.log(`[Campaign Service] Campaign ${sc.id} (${sc.name}) was cancelled — stopping batch processing`);
        results.push({ campaignId: sc.id, name: sc.name, status: 'cancelled' });
        continue;
      }

      const tenant = await cachedRead(`tenant_send_meta:${sc.tenant_id}`, async () => {
        const { data, error } = await supabase
          .from('tenant')
          .select('slug, domain')
          .eq('id', sc.tenant_id)
          .single();
        if (error) throw error;
        return data;
      }, { ttlMs: 60_000 });

      const tenantSlug = tenant?.slug || '';
      // Worker has no browser Host header. Use only this campaign tenant's
      // configured custom host so queued Send Now retains tenant-owned links.
      const tenantHost = /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(tenant?.domain || '')
        ? tenant.domain : null;

      const batchResult = await sendBatch(sc.id, sc.tenant_id, campaign, tenantSlug, tenantHost, workerBatchSize, { deadline, concurrency });
      if (batchResult.batchMetrics?.stopReason === 'rate_limit') {
        results.push({ campaignId: sc.id, ...batchResult });
        // Shared provider pressure: do not move on to another campaign during
        // this invocation. No durable Retry-After/backoff is implied here.
        return { success: true, processed: results.length, campaigns: results,
          stopReason: 'rate_limit', budgetExhausted: !campaignHasTime(deadline) };
      }

      if (batchResult.blocked) {
        console.error(`[Campaign Service] Campaign ${sc.id} (${sc.name}) blocked before submission: ${batchResult.error}`);
        results.push({
          campaignId: sc.id,
          name: sc.name,
          status: batchResult.status || campaign.status,
          blocked: true,
          code: batchResult.code,
          error: batchResult.error,
          remaining: batchResult.remaining,
        });
        continue;
      }

      if (batchResult.remaining === 0) {
        const freshCampaign = await getCampaign(sc.id, sc.tenant_id);
        if (freshCampaign.campaign?.status === 'cancelled' || freshCampaign.campaign?.status === 'paused') {
          console.log(`[Campaign Service] Campaign ${sc.id} was ${freshCampaign.campaign.status} during batch — preserving status`);
          results.push({ campaignId: sc.id, name: sc.name, ...batchResult, status: freshCampaign.campaign.status });
          continue;
        }
        const completion = await finalizeCampaignDelivery(supabase, sc.id, sc.tenant_id);
        if (!completion.complete) {
          results.push({ campaignId: sc.id, status: completion.status, reason: 'completion_recheck' });
          continue;
        }
        console.log(`[Campaign Service] Campaign ${sc.id} (${sc.name}) completed with status '${batchResult.status}'`);
      }

      results.push({
        campaignId: sc.id,
        name: sc.name,
        sent: batchResult.sent,
        failed: batchResult.failed,
        pending: batchResult.pending,
        queued: batchResult.queued,
        processing: batchResult.processing,
        errors: batchResult.errors,
        status: batchResult.status,
        error: batchResult.error,
        remaining: batchResult.remaining
      });
    }

    return { success: true, processed: results.length, campaigns: results, budgetExhausted: !campaignHasTime(deadline) };
  } catch (err) {
    console.error('[Campaign Service] Error processing sending campaigns:', err);
    return { success: false, error: err.message };
  }
}

// Replace Dynamic Text slot tokens ({{dynamic_N}}) with the single per-send
// values captured when the campaign was composed. Slot values are the same for
// every recipient (one value per send, not per-recipient). Missing values
// resolve to an empty string so no raw {{dynamic_N}} token leaks.
// Escape a plain-text slot value for safe injection into HTML, converting
// newlines to <br> so multi-line values keep their line breaks.
export function encodeSlotValueForHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\r\n|\r|\n/g, '<br>');
}

// Replace {{token}} placeholders with per-send slot values.
// Pass { html: true } when filling an HTML body: plain-text values are
// HTML-escaped and newlines become <br>. Leave it off for subjects/plain text
// (no tags injected).
// Pass { richSlots: [tokens...] } (from design_json.richSlots) to mark slots
// whose value is rich HTML from the TipTap slot editor: in html mode those are
// injected as sanitized HTML instead of being escaped; in subject/plain mode
// they are flattened to plain text so no markup ever reaches a subject.
export function applyDynamicSlotValues(html, slotValues, options = {}) {
  if (!html || !slotValues || typeof slotValues !== 'object') return html;
  const asHtml = !!options.html;
  const richSet = new Set(Array.isArray(options.richSlots) ? options.richSlots.filter((t) => typeof t === 'string') : []);
  let out = html;
  for (const [token, value] of Object.entries(slotValues)) {
    if (!token) continue;
    if (token.toLowerCase() === 'event_survey_url') continue;
    const re = new RegExp(`\\{\\{\\s*${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\}\\}`, 'gi');
    const raw = value == null ? '' : String(value);
    let replacement;
    if (richSet.has(token)) {
      replacement = asHtml ? sanitizeSlotHtml(raw) : htmlSlotToPlainText(raw);
    } else {
      replacement = asHtml ? encodeSlotValueForHtml(raw) : raw;
    }
    // Function replacer so '$' sequences in values are inserted literally.
    out = out.replace(re, () => replacement);
  }
  return out;
}

const EVENT_QR_BLOCK_RE = /<!--\s*EVENT_QR_BLOCK:START\s*-->[\s\S]*?<!--\s*EVENT_QR_BLOCK:END\s*-->/gi;

// Matches a single DYN_BLOCK region for a specific token, including the markers.
function dynBlockRegionRe(token) {
  const safe = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`<!--\\s*DYN_BLOCK:START:${safe}\\s*-->[\\s\\S]*?<!--\\s*DYN_BLOCK:END:${safe}\\s*-->`, 'gi');
}

// Strip any DYN_BLOCK START/END marker comments left in the html (for the
// dynamic elements that were NOT hidden, the markers are just noise to remove).
const DYN_BLOCK_MARKER_RE = /<!--\s*DYN_BLOCK:(START|END):[^>]*?-->/gi;

// Remove the hidden dynamic regions entirely, then clean up the remaining
// (non-hidden) markers so they never appear in the delivered email.
export function stripHiddenDynamicRegions(html, hiddenSlots) {
  if (!html) return html;
  let out = html;
  if (Array.isArray(hiddenSlots)) {
    for (const token of hiddenSlots) {
      if (typeof token === 'string' && token) {
        out = out.replace(dynBlockRegionRe(token), '');
      }
    }
  }
  out = out.replace(DYN_BLOCK_MARKER_RE, '');
  return out;
}

function buildQrReqFromHost(requestHost) {
  if (!requestHost) return null;
  const host = String(requestHost).split(',')[0].trim();
  if (!host) return null;
  return { headers: { host, 'x-forwarded-host': host, 'x-forwarded-proto': 'https' } };
}

async function loadAudienceListsForScope(db, tenantId, targetIds) {
  const ids = [...new Set((targetIds || []).filter(Boolean))].sort();
  if (ids.length === 0) return [];
  const fetchLists = async () => {
    const { data, error } = await db
      .from('audience_list')
      .select('id, target_audiences')
      .eq('tenant_id', tenantId)
      .in('id', ids);
    if (error) throw error;
    return data || [];
  };
  if (db !== supabase) return fetchLists();
  return cachedRead(`audience_list_scope:${tenantId}:${ids.join(',')}`, fetchLists, { ttlMs: 60_000 });
}

// Resolve the event ids a campaign's QR block should be scoped to. Returns an
// array of event ids when the campaign targets event-attendees (directly or via
// an audience_list whose saved segments are event_attendees), or null when no
// event scope can be determined (fall back to all the recipient's bookings).
async function resolveCampaignEventScope(campaign, tenantId, db = supabase) {
  // Direct event-attendees targeting.
  if (campaign.target_type === 'event_attendees'
    && Array.isArray(campaign.target_ids) && campaign.target_ids.length > 0) {
    const ids = [...new Set(campaign.target_ids.filter(Boolean))];
    return ids.length > 0 ? ids : null;
  }

  // Audience list whose saved segments include event_attendees.
  if (campaign.target_type === 'audience_list'
    && Array.isArray(campaign.target_ids) && campaign.target_ids.length > 0) {
    try {
      const lists = await loadAudienceListsForScope(db, tenantId, campaign.target_ids);
      const eventIds = new Set();
      for (const list of lists || []) {
        const segs = list.target_audiences;
        if (!Array.isArray(segs)) continue;
        for (const seg of segs) {
          if (seg?.type === 'event_attendees' && Array.isArray(seg.ids)) {
            for (const id of seg.ids) if (id) eventIds.add(id);
          }
        }
      }
      if (eventIds.size > 0) return [...eventIds];
    } catch (e) {
      console.warn('[Campaign QR] audience_list event scope failed:', e?.message);
    }
  }

  return null;
}

// Resolve the per-recipient entrance QR image URL for an Event QR block.
// Returns a hosted PNG URL for the first confirmed in-person booking the
// recipient holds, matched by the recipient's email against the booking's
// attendee_email (so the QR is the attendee's own entrance code, not the
// booker's), or null when there is no in-person booking (online events / no
// booking). Works for member and guest attendees alike — matching is driven
// by email, consistent with how the event-attendees audience list is built.
async function resolveEventQrImageUrl(recipient, campaign, tenantId, requestHost, db = supabase, signal = null) {
  if (campaignWaitingIds(campaign)) return null;
  const email = (recipient?.email || '').trim();
  if (!email) return null;
  const escapeLike = (s) => String(s).replace(/([%_\\])/g, '\\$1');
  const emailLike = escapeLike(email);
  const eventIds = await resolveCampaignEventScope(campaign, tenantId, db);
  const req = buildQrReqFromHost(requestHost);

  // 1. Simple bookings — match by attendee email, one token per booking, skip
  //    online events.
  try {
    let q = db
      .from('booking')
      .select('id, event_id, status')
      .eq('tenant_id', tenantId)
      .ilike('attendee_email', emailLike)
      .eq('status', 'confirmed');
    if (eventIds) q = q.in('event_id', eventIds);
    const { data: bookings } = await q;
    if (bookings && bookings.length > 0) {
      const evIds = [...new Set(bookings.map(b => b.event_id).filter(Boolean))];
      const { data: events } = await db
        .from('event')
        .select('id, is_online')
        .in('id', evIds);
      const onlineMap = {};
      for (const e of events || []) onlineMap[e.id] = !!e.is_online;
      for (const b of bookings) {
        if (onlineMap[b.event_id]) continue;
        if (signal?.aborted) return null; // token creation may write; never begin it after expiry
        const token = await ensureBookingToken(b.id, tenantId);
        if (token) return buildQrImageUrl(token, req);
      }
    }
  } catch (e) {
    console.warn('[Campaign QR] simple booking lookup failed:', e?.message);
  }

  // 2. Complex bookings — match by attendee email, one token per in-person
  //    session; use the first.
  try {
    let q = db
      .from('complex_event_booking')
      .select('id, event_id, ticket_class_id, status, tenant_id')
      .eq('tenant_id', tenantId)
      .ilike('attendee_email', emailLike)
      .eq('status', 'confirmed');
    if (eventIds) q = q.in('event_id', eventIds);
    const { data: cbookings } = await q;
    for (const cb of cbookings || []) {
      if (signal?.aborted) return null;
      if (await bookingQrReady(db)) {
        const token = await ensureComplexBookingToken(cb.id, tenantId, { db });
        return buildQrImageUrl(token, req);
      }
      const sessions = await ensureComplexSessionTokens(cb, tenantId);
      if (sessions && sessions.length > 0 && sessions[0].token) {
        return buildQrImageUrl(sessions[0].token, req);
      }
    }
  } catch (e) {
    console.warn('[Campaign QR] complex booking lookup failed:', e?.message);
  }

  return null;
}

// Resolve the event ids a campaign's booking tokens should be scoped to. Reuses
// the QR event-scope (event_attendees / audience_list event_attendees segments)
// and additionally resolves event_form targets (and event_form audience
// segments) to their related event, so a booking lookup can be pinned to the
// campaign's event rather than matching any of the recipient's bookings.
async function resolveCampaignBookingEventScope(campaign, tenantId, db = supabase) {
  const scope = await resolveCampaignEventScope(campaign, tenantId, db);
  if (scope && scope.length > 0) return scope;

  const formIds = new Set();
  if (campaign.target_type === 'event_form'
    && Array.isArray(campaign.target_ids) && campaign.target_ids.length > 0) {
    for (const id of campaign.target_ids) if (id) formIds.add(id);
  } else if (campaign.target_type === 'audience_list'
    && Array.isArray(campaign.target_ids) && campaign.target_ids.length > 0) {
    try {
      const lists = await loadAudienceListsForScope(db, tenantId, campaign.target_ids);
      for (const list of lists || []) {
        const segs = list.target_audiences;
        if (!Array.isArray(segs)) continue;
        for (const seg of segs) {
          if (seg?.type === 'event_form' && Array.isArray(seg.ids)) {
            for (const id of seg.ids) if (id) formIds.add(id);
          }
        }
      }
    } catch (e) {
      console.warn('[Campaign Booking] audience_list event_form scope failed:', e?.message);
    }
  }

  if (formIds.size === 0) return null;
  try {
    const { data: forms } = await db
      .from('form')
      .select('id, related_event_id')
      .eq('tenant_id', tenantId)
      .in('id', [...formIds]);
    const eventIds = [...new Set((forms || []).map(f => f.related_event_id).filter(Boolean))];
    return eventIds.length > 0 ? eventIds : null;
  } catch (e) {
    console.warn('[Campaign Booking] form->event resolution failed:', e?.message);
    return null;
  }
}

// Resolve the recipient's OWN booking row (attendee-level, unique id) for
// [[booking.*]] token substitution in a campaign send. Matches by the
// recipient's email against attendee_email (so each colleague booked together
// gets their own row, not the booking-group reference), falling back to the
// booker member for legacy bookings with no attendee_email. Scoped to the
// campaign's event(s) when determinable. Returns a normalized booking object
// (the fields replaceBookingPlaceholders consumes) or null when none matches.
async function resolveRecipientBooking(recipient, campaign, tenantId, db = supabase) {
  if (campaignWaitingIds(campaign)) return null;
  const email = (recipient?.email || '').trim();
  const memberId = recipient?.member_id || null;
  if (!email && !memberId) return null;

  const escapeLike = (s) => String(s).replace(/([%_\\])/g, '\\$1');
  const eventIds = await resolveCampaignBookingEventScope(campaign, tenantId, db);

  const normalize = (row, totalKey) => ({
    id: row.id,
    event_id: row.event_id || null,
    booking_reference: row.booking_reference,
    ticket_class_name: row.ticket_class_name,
    ticket_price: row.ticket_price,
    total_cost: row[totalKey],
  });

  const lookup = async (table, totalKey) => {
    const sel = `id, event_id, booking_reference, ticket_class_name, ticket_price, ${totalKey}, attendee_email, member_id, created_at`;
    // Attendee-level match: the recipient is the attendee.
    if (email) {
      let q = db
        .from(table)
        .select(sel)
        .eq('tenant_id', tenantId)
        .ilike('attendee_email', escapeLike(email))
        .eq('status', 'confirmed')
        .order('created_at', { ascending: false })
        .limit(1);
      if (eventIds) q = q.in('event_id', eventIds);
      const { data } = await q;
      if (data && data.length > 0) return normalize(data[0], totalKey);
    }
    // Booker fallback: legacy booking with no attendee_email, keyed by booker.
    if (memberId) {
      let q = db
        .from(table)
        .select(sel)
        .eq('tenant_id', tenantId)
        .eq('member_id', memberId)
        .eq('status', 'confirmed')
        .order('created_at', { ascending: false })
        .limit(50);
      if (eventIds) q = q.in('event_id', eventIds);
      const { data } = await q;
      const row = (data || []).find(r => !(r.attendee_email || '').trim());
      if (row) return normalize(row, totalKey);
    }
    return null;
  };

  try {
    const simple = await lookup('booking', 'total_cost');
    if (simple) return simple;
  } catch (e) {
    console.warn('[Campaign Booking] simple booking lookup failed:', e?.message);
  }
  try {
    const complex = await lookup('complex_event_booking', 'total_paid');
    if (complex) return complex;
  } catch (e) {
    console.warn('[Campaign Booking] complex booking lookup failed:', e?.message);
  }

  return null;
}

// Event-scoped campaigns: append the recipient's own booking ID to links that
// point at booking-prefill forms linked to the booking's event, mirroring
// event confirmation/reminder/follow-up emails. Only applies when the campaign
// has an event scope and the resolved booking belongs to it. Must run BEFORE
// rewriteLinksForTracking so the parameter is carried inside the tracked URL.
// Failures leave the links exactly as authored.
export async function addCampaignBookingFormLinks(html, {
  campaign, tenantId, db = supabase, getBooking, loadContext = loadBookingFormLinkContext,
} = {}) {
  if (!html || !/\bhref\s*=/i.test(html) || typeof getBooking !== 'function') return html;
  try {
    const eventIds = await resolveCampaignBookingEventScope(campaign, tenantId, db);
    if (!eventIds || eventIds.length === 0) return html;
    const booking = await getBooking();
    if (!booking?.id || !booking.event_id || !eventIds.includes(booking.event_id)) return html;
    const context = await loadContext(db, { tenantId, eventId: booking.event_id });
    return addBookingIdToFormLinks(html, { ...context, bookingId: booking.id });
  } catch (err) {
    console.warn('[Campaign] booking form links skipped:', err?.message || err);
    return html;
  }
}

async function preparedRecipientStillConsents(db, recipient, campaign, tenantId) {
  if (await lifecycleVisibilityInstalled(db) &&
      (await campaignAddressConsent(db, tenantId, [recipient.email], null)).lifecycle.has(recipient.email.trim().toLowerCase())) {
    return false;
  }
  if (campaign.deliver_to_inbox_when_opted_out === true) {
    const decisions = await bulkRecipientEligibility(db, [{ recipient }], campaign, tenantId);
    return decisions.get(recipient.id) === 'ready';
  }
  const waitingEmails = await activeWaitingEmails(db, tenantId, campaign, [recipient.email]);
  if (waitingEmails && !waitingEmails.has(recipient.email.trim().toLowerCase())) return false;
  const jobMembers = await jobCategoryCampaignMembers(db, tenantId, campaign.communication_category_id,
    recipient.member_id ? [recipient.member_id] : []);
  if (jobMembers && !jobMembers.has(recipient.member_id)) return false;
  if (!campaign.preparation_generation) return true;
  const { data: staged, error } = await db.from('campaign_preparation_recipient')
    .select('recipient').eq('generation', campaign.preparation_generation)
    .eq('recipient_id', recipient.id).single();
  if (error || !staged) throw new Error('Prepared recipient consent provenance is unavailable');
  if (staged.recipient.bypass_opt_out === true) return true;
  if (recipient.member_id) {
    const { data: member, error } = await db.from('member')
      .select('id,email,login_enabled,communications_opted_out_all')
      .eq('id', recipient.member_id).eq('tenant_id', tenantId).maybeSingle();
    if (error) throw error;
    if (!member || member.communications_opted_out_all === true ||
        member.email?.trim().toLowerCase() !== recipient.email.trim().toLowerCase()) return false;
    if (campaign.communication_category_id) {
      if (!isActiveCommunicationMember(member)) return false;
      const { data: preference, error } = await db.from('member_communication_preference')
        .select('member_id').eq('tenant_id', tenantId).eq('member_id', member.id)
        .eq('category_id', campaign.communication_category_id).eq('is_subscribed', true).maybeSingle();
      if (error) throw error;
      if (!preference) return false;
    }
  }
  const escapedEmail = recipient.email.trim().replace(/[\\%_]/g, '\\$&');
  const { data: unsubscribes, error: unsubscribeError } = await db.from('email_unsubscribe')
    .select('unsubscribe_type,communication_category_id').eq('tenant_id', tenantId)
    .ilike('email', escapedEmail);
  if (unsubscribeError) throw unsubscribeError;
  return !(unsubscribes || []).some(row => row.unsubscribe_type === 'all' ||
    (campaign.communication_category_id && row.unsubscribe_type === 'category' &&
      row.communication_category_id === campaign.communication_category_id));
}

// Reuse only pure transformations of the immutable campaign snapshot. Event,
// survey, QR, booking, consent and authorization remain fresh per recipient.
export function prepareCampaignBatchRender(campaign, designInfo) {
  let html = stripHiddenDynamicRegions(campaign.html_content || '', designInfo?.hiddenSlots);
  let subject = campaign.subject || '';
  if (designInfo?.slotValues) {
    html = applyDynamicSlotValues(html, designInfo.slotValues, { html: true, richSlots: designInfo.richSlots });
    subject = applyDynamicSlotValues(subject, designInfo.slotValues, { richSlots: designInfo.richSlots });
  }
  return Object.freeze({ html, subject });
}

export function campaignNeedsRecipientOrganization(html, subject) {
  // replacePlaceholders supports both scoped and direct field aliases. Keep
  // enrichment for every token which could read the organization object.
  return /(?:\[\[|\{\{)(?:organization(?:[._]|\]\]|\}\})|member\.organization|record\.organization|(?:(?:member|record)\.)?(?:name|phone|invoicing_email)(?:\]\]|\}\}))/i.test(`${subject || ''}\n${html || ''}`);
}

// Retries use the original envelope's mode, never a later campaign edit.
export function campaignRecipientTestMode(recipient, campaign) {
  return typeof recipient.delivery_is_test === 'boolean'
    ? recipient.delivery_is_test : campaign.is_test_mode === true;
}

export async function sendToRecipient(recipient, campaign, tenantId, tenantSlug, requestHost, designInfo, testDestination = null, options = {}) {
  const timingStartedAt = Date.now();
  let timingStage = 'renderMs';
  let timingStageAt = timingStartedAt;
  const stageTimings = { renderMs: 0, preProviderGateMs: 0, providerMs: 0, persistenceMs: 0 };
  const nextTimingStage = stage => {
    stageTimings[timingStage] += Math.max(0, Date.now() - timingStageAt);
    timingStage = stage;
    timingStageAt = Date.now();
  };
  let surveyDelivery = null;
  let providerAccepted = false;
  let deliveryUncertain = false;
  let providerSubmitted = false;
  const budget = !testDestination && options.recheckBeforeProvider && options.deadline != null
    ? campaignReadBudget(supabase, options.deadline) : null;
  const recipientDb = budget?.db || supabase;
  try {
    if (!testDestination && recipient.inbox_published_at) return 'inbox_only';
    let html = options.batchRender?.html ?? campaign.html_content ?? '';
    let subject = options.batchRender?.subject ?? campaign.subject ?? '';

    // Hidden dynamic elements: remove their whole DYN_BLOCK region (and clean up
    // the remaining non-hidden markers) BEFORE filling in slot values, so a
    // hidden element never appears — and its tokens never resolve — in the send.
    if (!options.batchRender) html = stripHiddenDynamicRegions(html, designInfo?.hiddenSlots);

    // Dynamic Text slots: single per-send values, identical for every recipient.
    // Resolve before any per-recipient placeholder substitution.
    if (!options.batchRender && designInfo?.slotValues) {
      html = applyDynamicSlotValues(html, designInfo.slotValues, { html: true, richSlots: designInfo.richSlots });
      subject = applyDynamicSlotValues(subject, designInfo.slotValues, { richSlots: designInfo.richSlots });
    }
    surveyDelivery = await prepareCampaignSurveyDelivery({
      db: recipientDb, campaign: { ...campaign, html_content: html, subject }, tenantId, recipient,
      destination: testDestination || recipient.email, test: Boolean(testDestination || campaignRecipientTestMode(recipient, campaign)),
    });
    if (surveyDelivery?.alreadyAccepted) {
      if (testDestination) return { success: true, alreadyAccepted: true };
      await verifyCampaignDeliveryProvenance(supabase, campaign.id, recipient.id);
      const { error } = await supabase.from('email_campaign_recipient')
        .update({ status: 'sent', sent_at: new Date().toISOString() })
        .eq('id', recipient.id).eq('status', 'processing');
      if (error) throw new Error('Could not reconcile accepted campaign survey delivery.');
      return 'sent';
    }
    if (surveyDelivery) {
      html = surveyDelivery.html;
      subject = surveyDelivery.subject;
    }
    const attendeeContent = await resolveCampaignAttendeeContent(recipientDb, { ...campaign, html_content: html, subject }, tenantId, recipient);
    html = attendeeContent.html;
    subject = attendeeContent.subject;
    const surveyUrl = await resolveCampaignEventSurvey(recipientDb, { ...campaign, html_content: html, subject }, tenantId);
    const sponsors = await resolveCampaignEventSponsors(recipientDb, { ...campaign, html_content: html, subject }, tenantId);
    if (sponsors !== null) html = replaceEventSponsors(html, sponsors);
    if (surveyUrl) {
      html = replaceEventSurvey(html, surveyUrl);
      subject = replaceEventSurvey(subject, surveyUrl);
    }

    const recipientName = `${recipient.first_name || ''} ${recipient.last_name || ''}`.trim() || '';
    html = html.replace(/\{\{recipient_name\}\}/gi, recipientName);
    html = html.replace(/\{\{first_name\}\}/gi, recipient.first_name || '');
    html = html.replace(/\{\{last_name\}\}/gi, recipient.last_name || '');
    html = html.replace(/\{\{email\}\}/gi, recipient.email || '');
    subject = subject.replace(/\{\{recipient_name\}\}/gi, recipientName);
    subject = subject.replace(/\{\{first_name\}\}/gi, recipient.first_name || '');

    // Event QR block: resolve a per-recipient entrance QR image, or strip the
    // block entirely when the recipient has no in-person booking (online
    // events / no booking → nothing rendered).
    if (html.includes('EVENT_QR_BLOCK') || html.includes('{{event_qr_image_url}}')) {
      let qrUrl = null;
      try {
        qrUrl = await resolveEventQrImageUrl(recipient, campaign, tenantId, requestHost, recipientDb, budget?.signal);
      } catch (qrErr) {
        console.warn('[Campaign QR] resolution failed for recipient', recipient.id, qrErr?.message);
      }
      if (qrUrl) {
        html = html.replace(/\{\{event_qr_image_url\}\}/gi, qrUrl);
        html = html.replace(/<!--\s*EVENT_QR_BLOCK:(START|END)\s*-->/gi, '');
      } else {
        html = html.replace(EVENT_QR_BLOCK_RE, '');
        html = html.replace(/<img[^>]*\{\{event_qr_image_url\}\}[^>]*>/gi, '');
        html = html.replace(/\{\{event_qr_image_url\}\}/gi, '');
      }
    }

    // Build recipient-specific campaign preference destinations here, but
    // reserve their aliases until sendEmail has composed any runtime footer.
    // replacePlaceholders also deliberately preserves these reserved aliases.
    const tenantBaseUrl = getTenantBaseUrl(tenantSlug, requestHost);
    const trackingToken = testDestination ? null : generateTrackingToken(campaign.id, recipient.id, 0);
    const preferencesUrl = testDestination ? '#' : `${tenantBaseUrl}/email-preferences?t=${trackingToken}`;
    const oneClickUnsubscribeUrl = testDestination ? undefined : `${tenantBaseUrl}/api/email-campaigns/unsubscribe?t=${trackingToken}&confirm=true`;
    // Resolve [[member.*]] / [[organization.*]] tokens for this recipient.
    // {{set_password_url}} is intentionally not minted in bulk campaigns
    // (see docs/email-placeholder-audit.md caveats).
    let recipientOrg = null;
    if (recipient.member_id && campaignNeedsRecipientOrganization(html, subject)) {
      try {
        const { data: memberRow } = await recipientDb
          .from('member')
          .select('organization_id, organization:organization_id(id,name,phone,invoicing_email)')
          .eq('id', recipient.member_id)
          .eq('tenant_id', tenantId)
          .maybeSingle();
        if (memberRow?.organization) recipientOrg = memberRow.organization;
      } catch (orgErr) {
        console.warn('[Campaign] organization enrichment failed for recipient', recipient.id, orgErr?.message);
      }
    }
    const memberLikeRecipient = {
      id: recipient.member_id || '',
      first_name: recipient.first_name || '',
      last_name: recipient.last_name || '',
      full_name: `${recipient.first_name || ''} ${recipient.last_name || ''}`.trim(),
      email: recipient.email || '',
      organization_id: recipientOrg?.id || null,
      organization: recipientOrg || null,
    };
    const placeholderContext = {
      tenantId,
      memberId: recipient.member_id || null,
      organizationId: recipientOrg?.id || null,
      tenantBaseUrl,
    };
    html = replacePlaceholders(html, 'member', memberLikeRecipient, placeholderContext);
    subject = replacePlaceholders(subject, 'member', memberLikeRecipient, placeholderContext);
    if (recipientOrg) {
      html = replacePlaceholders(html, 'organization', recipientOrg, placeholderContext);
      subject = replacePlaceholders(subject, 'organization', recipientOrg, placeholderContext);
    }

    // Resolve [[booking.*]] tokens against the recipient's own booking row.
    // Must run BEFORE rewriteLinksForTracking so a resolved id ends up inside
    // the tracked URL. When the recipient has no matching booking the tokens
    // resolve to empty (an empty booking object), matching how other unmatched
    // placeholders behave rather than leaking the raw [[booking.id]] text.
    // The booking is resolved at most once and shared with the form-link step.
    let bookingLookup = null;
    const getRecipientBooking = () => (bookingLookup ??= resolveRecipientBooking(recipient, campaign, tenantId, recipientDb)
      .catch((bookingErr) => {
        console.warn('[Campaign] booking resolution failed for recipient', recipient.id, bookingErr?.message);
        return null;
      }));
    if (/\[\[booking\.|\{\{booking_/i.test(html) || /\[\[booking\.|\{\{booking_/i.test(subject)) {
      const booking = await getRecipientBooking();
      html = replaceBookingPlaceholders(html, booking || {});
      subject = replaceBookingPlaceholders(subject, booking || {});
    }
    html = await addCampaignBookingFormLinks(html, { campaign, tenantId, db: recipientDb, getBooking: getRecipientBooking });

    if (!testDestination) html = rewriteLinksForTracking(html, campaign.id, recipient.id, tenantSlug, requestHost);

    if (testDestination && surveyDelivery) html = `<p><strong>TEST: These are real attendee survey invitations. Open signed out/private to check access; do not submit a response.</strong></p>${html}`;
    // Survey/booking personalization can take seconds. Recheck immediately
    // before the provider call so a pause/cancellation during rendering wins.
    if (!testDestination && (options.recheckBeforeProvider || campaign.deliver_to_inbox_when_opted_out === true) && !options.prepareOnly) {
      nextTimingStage('preProviderGateMs');
      try {
        if (budget?.signal.aborted) throw new Error('Campaign preparation deadline exhausted');
        const categoryPolicyAllowed = await currentCategoryEmailAllowed(
          recipientDb, recipient, campaign, tenantId, options.categoryEmailGate);
        if (!categoryPolicyAllowed || !await preparedRecipientStillConsents(recipientDb, recipient, campaign, tenantId)) {
          if (campaign.deliver_to_inbox_when_opted_out === true) {
            const eligibility = await bulkRecipientEligibility(recipientDb, [{ recipient }], campaign, tenantId);
            if (eligibility.get(recipient.id) === 'inbox_only' && !campaignRecipientTestMode(recipient, campaign)) {
              const gate = await checkCampaignBatchGate(campaign.id, tenantId, campaign);
              if (!gate.allowed || options.shouldStop?.()) {
                if (surveyDelivery?.deliveryId) await finishCampaignSurveyDelivery(supabase, surveyDelivery.deliveryId, false);
                await releaseClaimedRecipients([recipient], gate.cancelled ? 'cancelled' : 'pending');
                return 'stopped';
              }
              const composed = await sendEmail({
                to: recipient.email, subject, html, tenantId,
                from: campaign.from_name ? `${campaign.from_name} <${campaign.from_email}>` : campaign.from_email,
                skipFooter: designInfo.skipFooter, contentWidth: designInfo.contentWidth,
                campaignPreferences: { preferencesUrl }, resolveTransactionalPreferences: false,
                disableTracking: true,
              }, { prepareOnly: true });
              if (!composed.prepared) throw new Error(composed.error || 'Inbox content could not be finalized');
              await publishCampaignInbox(supabase, campaign, recipient, {
                subject: composed.prepared.messageData.subject, html: composed.prepared.messageData.html,
              });
              return 'inbox_only';
            }
          }
          if (surveyDelivery?.deliveryId) await finishCampaignSurveyDelivery(supabase, surveyDelivery.deliveryId, false);
          await releaseClaimedRecipients([recipient], categoryPolicyAllowed ? 'unsubscribed' : 'cancelled',
            categoryPolicyAllowed ? null : CATEGORY_EMAIL_POLICY_EXCLUSION);
          return 'stopped';
        }
        const gate = await checkCampaignBatchGate(campaign.id, tenantId, campaign);
        if (!gate.allowed || options.shouldStop?.() || (options.deadline != null && !campaignHasTime(options.deadline))) {
          if (surveyDelivery?.deliveryId) await finishCampaignSurveyDelivery(supabase, surveyDelivery.deliveryId, false);
          await releaseClaimedRecipients([recipient], gate.cancelled ? 'cancelled' : 'pending');
          return 'stopped';
        }
      } catch (gateError) {
        // Verification/release failed: no provider call was made. Preserve
        // ownership for reconciliation instead of labelling a never-sent
        // message as a provider rejection.
        console.error(`[Campaign Service] Pre-submission gate failed for ${recipient.id}:`, gateError);
        if (budget?.signal.aborted) {
          try {
            if (surveyDelivery?.deliveryId) await finishCampaignSurveyDelivery(supabase, surveyDelivery.deliveryId, false);
            await releaseClaimedRecipients([recipient]);
          } catch (releaseError) {
            console.error(`[Campaign Service] Could not release expired recipient ${recipient.id}:`, releaseError);
          }
        }
        return 'stopped';
      }
    }
    // Hard-bounce suppression is independent of consent exceptions and includes
    // campaigns queued before the bounce. A failed check must never send.
    if (!options.prepareOnly && await campaignAddressSuppressed(recipientDb, tenantId, testDestination || recipient.email)) {
      if (testDestination) return { success: false, error: 'Hard-bounced address: campaign sends are paused' };
      if (surveyDelivery?.deliveryId) await finishCampaignSurveyDelivery(supabase, surveyDelivery.deliveryId, false);
      const { error } = await supabase.from('email_campaign_recipient')
        .update({ status: 'cancelled', error_message: 'Hard-bounced address: campaign sends are paused' })
        .eq('id', recipient.id).eq('status', 'processing');
      if (error) throw error;
      return 'cancelled';
    }
    // Another slot can observe a stop while this slot checks bounce suppression.
    if (!testDestination && (options.shouldStop?.() ||
        (options.deadline != null && !campaignHasTime(options.deadline)))) {
      if (surveyDelivery?.deliveryId) await finishCampaignSurveyDelivery(supabase, surveyDelivery.deliveryId, false);
      await releaseClaimedRecipients([recipient]);
      return 'stopped';
    }
    providerSubmitted = Boolean(testDestination && !options.prepareOnly);
    nextTimingStage('providerMs');
    const result = await sendEmail({
      to: testDestination || recipient.email,
      subject: testDestination ? `[TEST] ${subject}` : subject,
      html: html,
      from: campaign.from_name ? `${campaign.from_name} <${campaign.from_email}>` : campaign.from_email,
      tenantId: tenantId,
      skipFooter: designInfo.skipFooter,
      contentWidth: designInfo.contentWidth,
      enableTracking: !testDestination,
      disableTracking: Boolean(surveyDelivery),
      unsubscribeUrl: oneClickUnsubscribeUrl,
      campaignPreferences: {
        preferencesUrl,
      },
      resolveTransactionalPreferences: false,
      campaignDeadlineAt: testDestination ? null : options.deadline,
      testMode: testDestination ? false : campaignRecipientTestMode(recipient, campaign)
    }, options.prepareOnly ? { prepareOnly: true } : testDestination ? {} : {
      beforeSubmit: async messageData => {
        if (!await currentCategoryEmailAllowed(supabase, recipient, campaign, tenantId, options.categoryEmailGate)) {
          throw new Error(CATEGORY_EMAIL_POLICY_EXCLUSION);
        }
        if ((hasCategoryEmailScope(campaign) || campaign.deliver_to_inbox_when_opted_out === true) &&
            !await preparedRecipientStillConsents(supabase, recipient, campaign, tenantId)) {
          throw new Error('Email consent changed before submission; email was not sent');
        }
        await transitionCampaignClaims(supabase, [recipient], 'submit');
        await persistCampaignDeliveryProvenance(supabase, campaign.id, [{ recipient }], messageData);
        providerSubmitted = true;
      },
    });
    if (options.prepareOnly && result.prepared) return { recipient, prepared: result.prepared };
    nextTimingStage('persistenceMs');

    if (result.provenanceError && !testDestination) options.stop?.('provenance_error');
    if (result.rateLimited && !testDestination) options.stop?.('rate_limit');
    if (result.notSubmitted || (result.rateLimited && !result.ambiguousEffect)) {
      if (testDestination) {
        // Source-recipient tests may record survey provenance, but must never
        // change the real campaign recipient's delivery state, even on 429 or
        // a transport admission/deadline refusal.
        if (surveyDelivery?.deliveryId) await finishCampaignSurveyDelivery(supabase, surveyDelivery.deliveryId, false);
        return result;
      }
      try {
        if (surveyDelivery?.deliveryId) await finishCampaignSurveyDelivery(supabase, surveyDelivery.deliveryId, false);
        if (result.rateLimited) {
          // Confirmed provider rejection, not an ambiguous acceptance. Without
          // a durable retry embargo, pending would automatically replay on the
          // next cron tick. Preserve failed semantics and require operator action.
          const { error } = await supabase.from('email_campaign_recipient')
            .update({ status: 'failed', error_message: result.error || 'Provider rate limit (429)' })
            .eq('id', recipient.id).eq('status', 'processing');
          if (error) throw error;
        } else {
          await releaseClaimedRecipients([recipient]);
        }
        return result.rateLimited ? 'rate_limited' : 'stopped';
      } catch (releaseError) {
        console.error(`[Campaign Service] Could not release unsubmitted recipient ${recipient.id}:`, releaseError);
        return 'stopped';
      }
    }
    providerAccepted = Boolean(result.success);
    deliveryUncertain = Boolean(result.ambiguousEffect);
    if (!deliveryUncertain) await finishCampaignSurveyDelivery(supabase, surveyDelivery?.deliveryId, providerAccepted);
    // Tests record survey provenance, never campaign-recipient delivery state.
    if (testDestination) return result;
    if (result.success) {
      const { error } = await supabase
        .from('email_campaign_recipient')
        .update({
          status: 'sent',
          sent_at: new Date().toISOString(),
          mailgun_message_id: result.messageId ? result.messageId.replace(/^<|>$/g, '') : result.messageId
        })
        .eq('id', recipient.id)
        .eq('status', 'processing');
      if (error) throw error;
      return 'sent';
    } else {
      if (deliveryUncertain) {
        // The provider may have accepted this message. Preserve processing
        // for operator/provider reconciliation; never silently retry it.
        console.warn(`[Campaign Service] Ambiguous delivery for recipient ${recipient.id}: ${result.error}`);
        return 'processing';
      }
      const { error } = await supabase
        .from('email_campaign_recipient')
        .update({
          status: 'failed',
          error_message: result.error
        })
        .eq('id', recipient.id)
        .eq('status', 'processing');
      if (error) throw error;
      return 'failed';
    }
  } catch (err) {
    if (budget?.signal.aborted && !providerSubmitted && !surveyDelivery?.alreadyAccepted) {
      try {
        if (surveyDelivery?.deliveryId) await finishCampaignSurveyDelivery(supabase, surveyDelivery.deliveryId, false);
        await releaseClaimedRecipients([recipient]);
        return 'stopped';
      } catch (cleanupError) {
        console.error(`[Campaign Service] Could not release expired preparation ${recipient.id}:`, cleanupError);
        return 'stopped'; // row remains processing for reconciliation
      }
    }
    // Unknown acceptance must remain processing, not falsely marked failed.
    if (!providerSubmitted && !providerAccepted && !deliveryUncertain && surveyDelivery) {
      try { await finishCampaignSurveyDelivery(supabase, surveyDelivery.deliveryId, false); } catch {}
    }
    console.error(`[Campaign Service] Error sending to ${recipient.email}:`, err);
    if (testDestination) return { success: false, error: err.message };
    if (surveyDelivery?.alreadyAccepted) return 'processing';
    if (providerSubmitted || deliveryUncertain || /campaign survey delivery acceptance is unresolved/i.test(err.message || '')) return 'processing';
    if (providerAccepted || deliveryUncertain) return 'processing';
    const { error } = await supabase
      .from('email_campaign_recipient')
      .update({
        status: 'failed',
        error_message: err.message
      })
      .eq('id', recipient.id)
      .eq('status', 'processing');
    if (error) console.error(`[Campaign Service] Could not record failure for recipient ${recipient.id}:`, error);
    return 'failed';
  } finally {
    budget?.dispose();
    nextTimingStage('persistenceMs');
    options.onTiming?.(stageTimings);
  }
}

export function determineCampaignSendOutcome({
  campaignStatus = 'sending',
  sent = 0,
  failed = 0,
  queued = 0,
  processing = 0,
  excluded = 0,
  errors = [],
} = {}) {
  const pending = queued + processing;
  const result = {
    status: campaignStatus,
    sent,
    failed,
    pending,
    queued,
    processing,
    awaitingReconciliation: processing,
    excluded,
    errors,
    complete: pending === 0,
  };

  // An operator decision always wins over a delivery outcome. In particular,
  // an in-flight request must never turn a paused/cancelled campaign into sent.
  if (campaignStatus === 'cancelled' || campaignStatus === 'paused') return result;
  if (pending > 0) return { ...result, status: 'sending', complete: false };

  if (sent === 0 && failed > 0) {
    const firstError = errors[0]?.error;
    return {
      ...result,
      status: 'failed',
      error: `No emails were sent; all ${failed} recipient ${failed === 1 ? 'delivery' : 'deliveries'} failed.${firstError ? ` First error: ${firstError}` : ''}`,
    };
  }

  return { ...result, status: 'sent' };
}

export async function getCampaignSendOutcome(campaignId, campaignStatus = 'sending') {
  const [failureResult, deliverySummary] = await Promise.all([
    supabase
      .from('email_campaign_recipient')
      .select('email, error_message')
      .eq('campaign_id', campaignId)
      .eq('status', 'failed')
      .not('error_message', 'is', null)
      .limit(20),
    readCampaignDeliverySummary(supabase, { id: campaignId, status: campaignStatus }),
  ]);
  if (failureResult.error) throw failureResult.error;

  const errors = (failureResult.data || []).map(row => ({
    email: row.email,
    error: row.error_message,
  }));
  return determineCampaignSendOutcome({
    campaignStatus,
    sent: deliverySummary.sent,
    failed: deliverySummary.failed,
    queued: deliverySummary.queued,
    processing: deliverySummary.processing,
    excluded: deliverySummary.excluded,
    errors,
  });
}

export async function checkCampaignBatchGate(campaignId, tenantId, campaign, preparing = false) {
  const { data: currentCampaign, error } = await supabase
    .from('email_campaign')
    .select('*')
    .eq('id', campaignId)
    .eq('tenant_id', tenantId)
    .single();

  if (error || !currentCampaign) {
    return {
      allowed: false,
      blocked: true,
      code: 'CAMPAIGN_SEND_GATE_UNAVAILABLE',
      retryable: Boolean(error && isRetryablePreparationError(error)),
      error: 'Campaign could not be verified before sending. No recipients were claimed or submitted; try again after confirming the campaign still exists.',
    };
  }
  if (currentCampaign.archived_at) {
    return { allowed: false, blocked: true, ...archivedCampaignConflict(currentCampaign) };
  }

  try {
    await resolveCampaignEventSurvey(supabase, currentCampaign, tenantId);
  } catch (error) {
    if (error?.code === 'PREPARATION_YIELD') throw error;
    return { allowed: false, blocked: true, code: 'EVENT_SURVEY_UNAVAILABLE', error: error.message,
      retryable: isRetryablePreparationError(error) };
  }

  if (currentCampaign.status === 'cancelled' || currentCampaign.status === 'paused') {
    return {
      allowed: false,
      stopped: true,
      campaign: currentCampaign,
      cancelled: currentCampaign.status === 'cancelled',
      paused: currentCampaign.status === 'paused',
    };
  }

  if (currentCampaign.category_review_required) {
    return {
      allowed: false,
      blocked: true,
      reviewRequired: true,
      campaign: currentCampaign,
      code: 'CAMPAIGN_REVIEW_REQUIRED',
      error: 'Campaign requires audience and category review before sending can continue.',
    };
  }

  if (currentCampaign.status !== (preparing ? 'preparing' : 'sending')) {
    return {
      allowed: false,
      blocked: true,
      campaign: currentCampaign,
      code: 'CAMPAIGN_NOT_SENDING',
      error: `Campaign cannot submit recipients while its status is "${currentCampaign.status}".`,
    };
  }

  if (currentCampaign.preparation_generation !== campaign.preparation_generation ||
      (preparing && currentCampaign.updated_at !== campaign.updated_at)) {
    return { allowed: false, error: 'Campaign preparation generation changed.' };
  }

  const authorityMemberId = currentCampaign.preparation_actor_member_id || currentCampaign.created_by_member_id;
  if (currentCampaign.member_group_id && authorityMemberId) {
    if (currentCampaign.preparation_actor_member_id !== campaign.preparation_actor_member_id) {
      return { allowed: false, error: 'Campaign initiating group administrator changed.' };
    }
    const authority = await getMemberEmsAccess(authorityMemberId, tenantId);
    const group = requireGroupAccess(authority.groups || [], currentCampaign.member_group_id);
    if (authority.error || !group) {
      return { allowed: false, blocked: true, code: 'MEMBER_GROUP_AUTHORITY_REVOKED',
        error: authority.error || 'Campaign group administrator access has been revoked; no further recipients will be sent.',
        campaign: currentCampaign };
    }
    const validation = await validateStoredMemberCampaign(currentCampaign, tenantId, group);
    const snapshotValidation = validation.ok
      ? await validateStoredMemberCampaign(campaign, tenantId, group) : validation;
    if (!snapshotValidation.ok) {
      return { allowed: false, blocked: true, code: 'MEMBER_CAMPAIGN_AUTHORITY_CHANGED',
        error: snapshotValidation.error, campaign: currentCampaign };
    }
  } else if (currentCampaign.member_group_id) {
    // A tenant-created campaign can also be submitted through the member
    // route. No initiating actor is persisted for that route, so do not
    // impersonate its creator (or deny ordinary tenant-admin campaigns).
    // The member-shaped shared group/template policy is still rechecked.
    const scoped = row => row.member_group_id === currentCampaign.member_group_id
      && row.target_type === 'member_group'
      && Array.isArray(row.target_ids) && row.target_ids.length === 1
      && row.target_ids[0] === row.member_group_id
      && Array.isArray(row.target_audiences) && row.target_audiences.length === 1
      && row.target_audiences[0]?.type === 'member_group'
      && Array.isArray(row.target_audiences[0].ids)
      && row.target_audiences[0].ids.length === 1
      && row.target_audiences[0].ids[0] === row.member_group_id
      && row.communication_category_id == null && row.ignore_opt_outs !== true;
    const { data: group, error: groupError } = await supabase.from('member_group')
      .select('id, name, is_active, roles, classification_id')
      .eq('id', currentCampaign.member_group_id).eq('tenant_id', tenantId).maybeSingle();
    if (groupError || !group?.is_active) {
      return { allowed: false, blocked: true, code: 'MEMBER_CAMPAIGN_AUTHORITY_CHANGED',
        error: 'Campaign group is no longer active for this workspace.', campaign: currentCampaign };
    }
    let template = null;
    if (currentCampaign.email_template_id) {
      const { data, error } = await supabase.from('email_template')
        .select('id, member_group_opt_in, member_group_classification_ids')
        .eq('id', currentCampaign.email_template_id).eq('tenant_id', tenantId).maybeSingle();
      if (error || !data) {
        return { allowed: false, blocked: true, code: 'MEMBER_CAMPAIGN_AUTHORITY_CHANGED',
          error: 'Campaign template is no longer available for this workspace.', campaign: currentCampaign };
      }
      template = data;
    }
    if (scoped(currentCampaign) || scoped(campaign)) {
      if (!scoped(currentCampaign) || !scoped(campaign) ||
          campaign.email_template_id !== currentCampaign.email_template_id) {
        return { allowed: false, blocked: true, code: 'MEMBER_CAMPAIGN_AUTHORITY_CHANGED',
          error: 'Group campaign scope or template changed before delivery.', campaign: currentCampaign };
      }
      const allowedRoles = new Set(group?.roles || []);
      const roles = currentCampaign.target_audiences[0].roles;
      const classifications = template?.member_group_classification_ids;
      if (!template?.member_group_opt_in ||
          (roles != null && (!Array.isArray(roles) || roles.some(role => !allowedRoles.has(role)))) ||
          (classifications != null && (!Array.isArray(classifications) ||
          (classifications.length > 0 && !classifications.includes(String(group.classification_id)))))) {
        return { allowed: false, blocked: true, code: 'MEMBER_CAMPAIGN_AUTHORITY_CHANGED',
          error: 'Group or template is no longer permitted for shared member campaign delivery.',
          campaign: currentCampaign };
      }
      const sender = await resolveMemberCampaignSender(tenantId, {
        groupId: group.id, groupName: group.name, classificationId: group.classification_id,
      }, currentCampaign.from_name);
      if (sender.error || !sender.fromEmail ||
          currentCampaign.from_email?.trim().toLowerCase() !== sender.fromEmail.trim().toLowerCase() ||
          campaign.from_email?.trim().toLowerCase() !== sender.fromEmail.trim().toLowerCase()) {
        return { allowed: false, blocked: true, code: 'MEMBER_CAMPAIGN_AUTHORITY_CHANGED',
          error: sender.error || 'Group campaign sender no longer matches the workspace sender.',
          campaign: currentCampaign };
      }
    }
  }

  // Check both the authoritative stored value and the payload that will be
  // passed to sendEmail. This fails closed if a caller supplied a stale or
  // malformed campaign object even when the row was corrected concurrently.
  for (const fromEmail of [currentCampaign.from_email, campaign?.from_email]) {
    const senderValidation = validateCampaignSenderEmail(fromEmail);
    if (!senderValidation.valid) {
      return {
        allowed: false,
        blocked: true,
        campaign: currentCampaign,
        code: 'INVALID_SENDER_EMAIL',
        error: senderValidation.error,
      };
    }
  }

  return { allowed: true, campaign: currentCampaign };
}

async function releaseClaimedRecipients(claimedRecipients, status = 'pending', reason = null) {
  if (!claimedRecipients.length) return;
  if (status === 'pending' && claimedRecipients.some(r => r._claim_token)) {
    await transitionCampaignClaims(supabase, claimedRecipients, 'release');
    return;
  }
  const { error } = await supabase
    .from('email_campaign_recipient')
    .update({ status, ...(reason ? { error_message: reason } : {}) })
    .in('id', claimedRecipients.map(r => r.id))
    .eq('status', 'processing');
  if (error) throw error;
}

export async function sendBatch(campaignId, tenantId, campaign, tenantSlug, requestHost, batchSize = BATCH_SIZE, options = {}) {
  const batchStartedAt = Date.now();
  try {
    await resolveCampaignEventSurvey(supabase, campaign, tenantId);
  } catch (error) {
    return { success: false, error: error.message, remaining: null };
  }
  // Gate before the claim mutation. In particular, malformed legacy campaigns
  // discovered by the worker must not move recipient rows to processing.
  const initialGate = await checkCampaignBatchGate(campaignId, tenantId, campaign);
  if (!initialGate.allowed) {
    return {
      success: false,
      status: initialGate.campaign?.status,
      remaining: null,
      ...initialGate,
    };
  }

  const designInfo = getCampaignEmailComposition(campaign);
  const batchRender = prepareCampaignBatchRender(campaign, designInfo);
  const bulkPinned = campaign.delivery_transport === BULK_TRANSPORT;
  const useBulk = bulkPinned && bulkCampaignCompatible(campaign);
  const prepared = [];
  const categoryEmailGate = createCategoryEmailSubmissionGate(supabase, campaign, tenantId);
  const setupMs = Math.max(0, Date.now() - batchStartedAt);
  const recipientClaimer = createCampaignRecipientClaimer(supabase, campaignId, {
    journal: useBulk,
    pageSize: options.claimPageSize ?? process.env.CAMPAIGN_CLAIM_PAGE_SIZE ?? 50,
    deadline: options.deadline,
    now: options.now || Date.now,
  });
  const stageTimings = { renderMs: 0, preProviderGateMs: 0, providerMs: 0, persistenceMs: 0 };
  let { sent: sentCount, failed: failedCount, stoppedGate, metrics } = await drainCampaignRecipients({
    batchSize: useBulk ? Math.min(batchSize, 100) : batchSize,
    concurrency: campaignSendConcurrency(options.concurrency ?? process.env.CAMPAIGN_SEND_CONCURRENCY),
    // Stop collecting early enough to revalidate and submit the prepared chunk.
    deadline: useBulk && options.deadline != null ? options.deadline - 12000 : options.deadline,
    now: options.now || Date.now,
    claim: recipientClaimer.claim,
    gate: () => checkCampaignBatchGate(campaignId, tenantId, campaign),
    release: (recipient, status) => releaseClaimedRecipients([recipient], status),
    onMetrics: metrics => {
      // Aggregate timings are summed across slots, not exclusive wall times.
      // IDs permit correlation without logging addresses, content or tokens.
      Object.assign(metrics, stageTimings, recipientClaimer.metrics, {
        campaignId, tenantId, testMode: campaign.is_test_mode === true, setupMs,
      });
      console.log('[Campaign Service] Batch aggregate', metrics);
    },
    send: async (recipient, control) => {
      const result = await (options.sendRecipient || sendToRecipient)(recipient, campaign, tenantId, tenantSlug, requestHost, designInfo, null, {
      deadline: options.deadline, recheckBeforeProvider: true, batchRender, categoryEmailGate, ...control,
      prepareOnly: useBulk,
      onTiming: timings => {
        for (const key of Object.keys(stageTimings)) stageTimings[key] += timings[key] || 0;
      },
      });
      if (useBulk && result?.prepared) { prepared.push(result); return 'prepared'; }
      return result;
    },
  });

  if (useBulk && prepared.length) {
    const release = (entries, status = 'pending', reason = null) => releaseClaimedRecipients(entries.map(e => e.recipient), status, reason);
    if (metrics.stopReason && !['batch_cap', 'empty_or_contended', 'deadline'].includes(metrics.stopReason)) {
      await release(prepared, stoppedGate?.cancelled ? 'cancelled' : 'pending');
    } else {
      const budget = options.deadline ? campaignReadBudget(supabase, options.deadline) : null;
      try {
        const bulkResult = await finishPreparedCampaignBatch({
          entries: prepared, deadline: options.deadline,
          selectBatchSize: entries => {
            const started = Date.now();
            const size = fittingCampaignBatchSize(campaignId, entries.map(e => e.prepared));
            metrics.bulkSizingMs = Date.now() - started;
            metrics.bulkSelectedRecipients = size;
            metrics.bulkDeferredRecipients = entries.length - size;
            return size;
          },
          gate: () => checkCampaignBatchGate(campaignId, tenantId, campaign),
          revalidateBatch: async entries => {
            const started = Date.now();
            try {
              return await bulkRecipientEligibility(budget?.db || supabase, entries, campaign, tenantId);
            } finally {
              metrics.bulkEligibilityMs = Date.now() - started;
              metrics.bulkEligibilityRecipients = entries.length;
            }
          },
          release,
          submit: entries => (options.submitBulk || sendPreparedCampaignBatch)(campaignId, entries.map(e => e.prepared), options.deadline, {
            tenantId,
            beforeSubmit: async messageData => {
              await persistCampaignDeliveryProvenance(supabase, campaignId, entries, messageData);
              await transitionCampaignClaims(supabase, entries.map(e => e.recipient), 'submit');
            },
          }),
          persist: async (entries, values) => {
            const { error } = await supabase.from('email_campaign_recipient').update(values)
              .eq('campaign_id', campaignId).eq('status', 'processing').in('id', entries.map(e => e.recipient.id));
            if (error) throw error;
          },
        });
        sentCount += bulkResult.sent;
        failedCount += bulkResult.failed;
        stoppedGate ||= bulkResult.stoppedGate;
        if (bulkResult.stopReason === 'provenance_error') {
          stoppedGate ||= { allowed: false, code: 'CAMPAIGN_DELIVERY_PROVENANCE_FAILED', error: bulkResult.error };
          console.error('[Campaign Service] Bulk delivery provenance failed:', bulkResult.error);
        }
        Object.assign(metrics, { transport: BULK_TRANSPORT, bulkRequests: bulkResult.bulkRequests || 0,
          sent: sentCount, failed: failedCount, stopReason: bulkResult.stopReason || metrics.stopReason });
        // Incompatible envelopes have never reached Mailgun. Use the normal,
        // freshly gated individual path; do not reroute uncertain submissions.
        for (const [index, entry] of (bulkResult.fallback || []).entries()) {
          const result = await sendToRecipient(entry.recipient, campaign, tenantId, tenantSlug, requestHost, designInfo, null,
            { deadline: options.deadline, recheckBeforeProvider: true, batchRender });
          if (result === 'sent') sentCount++;
          if (result === 'failed') failedCount++;
          if (result === 'rate_limited') {
            metrics.stopReason = 'rate_limit';
            await release(bulkResult.fallback.slice(index + 1));
            break;
          }
          if (result === 'stopped') {
            await release(bulkResult.fallback.slice(index + 1));
            break;
          }
        }
        Object.assign(metrics, { elapsedMs: Math.max(0, Date.now() - batchStartedAt),
          sent: sentCount, failed: failedCount, processing: bulkResult.processing || 0,
          bulkPrepared: prepared.length, bulkFallback: bulkResult.fallback?.length || 0 });
        console.log('[Campaign Service] Bulk aggregate', { campaignId, ...metrics });
      } finally { budget?.dispose(); }
    }
  }

  const outcome = await getCampaignSendOutcome(campaignId, stoppedGate?.campaign?.status || 'sending');

  await updateCampaign(campaignId, {
    sent_count: outcome.sent
  }, tenantId);

  // A provider batch is not a per-minute cap. Drain more bounded chunks while
  // this invocation still has a meaningful preparation + transport budget.
  if (useBulk && sentCount > 0 && outcome.queued > 0 && batchSize > 100 &&
      options.deadline != null && options.deadline - Date.now() > 16000 &&
      !stoppedGate && ['batch_cap', 'empty_or_contended', null].includes(metrics.stopReason)) {
    const next = await sendBatch(campaignId, tenantId, campaign, tenantSlug, requestHost, batchSize - 100, options);
    return { ...next, batchSent: sentCount + (next.batchSent || 0), batchFailed: failedCount + (next.batchFailed || 0) };
  }

  return {
    ...outcome,
    // Retain batch counters for worker diagnostics while the public counters
    // above describe the campaign as a whole.
    batchSent: sentCount,
    batchFailed: failedCount,
    batchMetrics: metrics,
    remaining: outcome.pending,
    ...(stoppedGate ? { success: false, ...stoppedGate } : {}),
  };
}

// IMPORTANT — race-condition fix history:
// Previously sendCampaign() flipped the campaign to status='sending' BEFORE
// resolving the audience and inserting recipient rows. For large audiences
// (e.g. 4k+ members) recipient resolution takes several seconds, leaving a
// window where the every-minute cron worker (processSendingCampaigns) would
// see status='sending' with zero pending/processing recipient rows and
// prematurely mark the campaign as 'sent'. Only the first batch of 100 was
// ever delivered. To prevent this we now:
//   1) Use an interim status='preparing' while resolving + inserting rows,
//      so the cron (which only looks at status='sending') cannot see the
//      campaign during the dangerous window.
//   2) Only flip 'preparing' → 'sending' AFTER recipient rows are inserted.
//   3) processSendingCampaigns() additionally refuses to mark a campaign
//      'sent' if no recipient rows exist at all for that campaign id.
// Do not undo either of these protections without replacing them with an
// equivalent guard.
export async function sendCampaign(campaignId, tenantId, requestHost = null, options = {}) {
  if (!supabase) {
    return { success: false, error: 'Database not configured' };
  }

  try {
    const { success, campaign: loadedCampaign, error } = await getCampaign(campaignId, tenantId);
    let campaign = loadedCampaign;
    if (!success || !campaign) {
      return { success: false, error: error || 'Campaign not found' };
    }
    if (campaign.archived_at) return archivedCampaignConflict(campaign);
    if (options.expectedStatus && campaign.status !== options.expectedStatus) return campaignConflict();
    if (Object.hasOwn(options, 'expectedUpdatedAt') && campaign.updated_at !== options.expectedUpdatedAt) {
      return campaignConflict();
    }

    // This must remain before the atomic status claim and audience preparation:
    // an invalid sender must not create/claim recipient rows or reach Mailgun.
    const senderValidation = validateCampaignSenderEmail(campaign.from_email);
    if (!senderValidation.valid) {
      return { success: false, error: senderValidation.error, code: 'INVALID_SENDER_EMAIL' };
    }

    if (campaign.status !== 'draft' && campaign.status !== 'scheduled') {
      return { success: false, error: `Cannot send campaign with status: ${campaign.status}` };
    }
    if (campaign.category_review_required) {
      return { success: false, error: 'Campaign requires audience and category review before it can be sent.' };
    }
    const listValidation = await validateCampaignAudienceLists(campaign, tenantId);
    if (!listValidation.valid) return { success: false, error: listValidation.reason };

    await resolveCampaignEventSurvey(supabase, campaign, tenantId);

    const targetingValidation = validateCampaignTargeting(campaign);
    if (!targetingValidation.valid) {
      return { success: false, error: targetingValidation.reason };
    }
    // Campaign claim and its generation record commit together. HTTP requests
    // never enumerate audiences or insert recipients.
    const { data, error: beginError } = await supabase.rpc('campaign_preparation_begin', {
      p_campaign: campaignId, p_tenant: tenantId,
      p_version: Object.hasOwn(options, 'expectedUpdatedAt') ? options.expectedUpdatedAt : campaign.updated_at,
      p_status: options.expectedStatus || campaign.status,
      p_scheduled: Object.hasOwn(options, 'expectedScheduledAt') ? options.expectedScheduledAt : campaign.scheduled_at,
      p_generation: crypto.randomUUID(),
      p_actor: options.initiatingMemberId || (campaign.status === 'scheduled' ? campaign.preparation_actor_member_id : null) || null,
      // Atomic first-send selection; old drafts qualify, active sends do not.
      p_transport: newCampaignTransport(campaign),
    });
    if (beginError) {
      if (/preparation conflict/i.test(beginError.message)) return campaignConflict();
      return { success: false, error: beginError.message };
    }
    if (!data) return campaignConflict();
    return { success: true, status: 'preparing', preparationPending: true,
      totalRecipients: null, sent: 0, failed: 0, pending: null, queued: null, processing: 0 };
  } catch (err) {
    console.error('[Campaign Service] Error sending campaign:', err);
    return { success: false, error: err.message };
  }
}

export async function getCampaignStats(campaignId, tenantId) {
  if (!supabase) {
    return { success: false, error: 'Database not configured' };
  }

  try {
    const { data: campaign, error: campaignError } = await supabase
      .from('email_campaign')
      .select('*')
      .eq('id', campaignId)
      .eq('tenant_id', tenantId)
      .single();

    if (campaignError) throw campaignError;

    const [
      totalCount,
      statusSentCount,
      statusDeliveredCount,
      statusOpenedCount,
      statusClickedCount,
      statusBouncedCount,
      statusFailedCount,
      statusUnsubscribedCount,
      statusComplainedCount,
      statusPendingCount,
      statusProcessingCount,
      statusCancelledCount,
      hasOpensCount,
      hasClicksCount,
      failureResult,
      totalTrackedClicks,
    ] = await Promise.all([
      supabase.from('email_campaign_recipient').select('*', { count: 'exact', head: true }).eq('campaign_id', campaignId).then(r => { if (r.error) throw r.error; return r.count || 0; }),
      supabase.from('email_campaign_recipient').select('*', { count: 'exact', head: true }).eq('campaign_id', campaignId).eq('status', 'sent').then(r => { if (r.error) throw r.error; return r.count || 0; }),
      supabase.from('email_campaign_recipient').select('*', { count: 'exact', head: true }).eq('campaign_id', campaignId).eq('status', 'delivered').then(r => { if (r.error) throw r.error; return r.count || 0; }),
      supabase.from('email_campaign_recipient').select('*', { count: 'exact', head: true }).eq('campaign_id', campaignId).eq('status', 'opened').then(r => { if (r.error) throw r.error; return r.count || 0; }),
      supabase.from('email_campaign_recipient').select('*', { count: 'exact', head: true }).eq('campaign_id', campaignId).eq('status', 'clicked').then(r => { if (r.error) throw r.error; return r.count || 0; }),
      supabase.from('email_campaign_recipient').select('*', { count: 'exact', head: true }).eq('campaign_id', campaignId).eq('status', 'bounced').then(r => { if (r.error) throw r.error; return r.count || 0; }),
      supabase.from('email_campaign_recipient').select('*', { count: 'exact', head: true }).eq('campaign_id', campaignId).eq('status', 'failed').then(r => { if (r.error) throw r.error; return r.count || 0; }),
      supabase.from('email_campaign_recipient').select('*', { count: 'exact', head: true }).eq('campaign_id', campaignId).eq('status', 'unsubscribed').then(r => { if (r.error) throw r.error; return r.count || 0; }),
      supabase.from('email_campaign_recipient').select('*', { count: 'exact', head: true }).eq('campaign_id', campaignId).eq('status', 'complained').then(r => { if (r.error) throw r.error; return r.count || 0; }),
      supabase.from('email_campaign_recipient').select('*', { count: 'exact', head: true }).eq('campaign_id', campaignId).eq('status', 'pending').then(r => { if (r.error) throw r.error; return r.count || 0; }),
      supabase.from('email_campaign_recipient').select('*', { count: 'exact', head: true }).eq('campaign_id', campaignId).eq('status', 'processing').then(r => { if (r.error) throw r.error; return r.count || 0; }),
      supabase.from('email_campaign_recipient').select('*', { count: 'exact', head: true }).eq('campaign_id', campaignId).eq('status', 'cancelled').then(r => { if (r.error) throw r.error; return r.count || 0; }),
      supabase.from('email_campaign_recipient').select('*', { count: 'exact', head: true }).eq('campaign_id', campaignId).gt('open_count', 0).then(r => { if (r.error) throw r.error; return r.count || 0; }),
      supabase.from('email_campaign_recipient').select('*', { count: 'exact', head: true }).eq('campaign_id', campaignId).gt('click_count', 0).then(r => { if (r.error) throw r.error; return r.count || 0; }),
      supabase.from('email_campaign_recipient').select('email, error_message').eq('campaign_id', campaignId).eq('status', 'failed').not('error_message', 'is', null).limit(20),
      supabase.from('email_counted_link_click').select('*', { count: 'exact', head: true }).eq('campaign_id', campaignId).then(r => { if (r.error) throw r.error; return r.count || 0; }),
    ]);
    if (failureResult.error) throw failureResult.error;

    const { events: engagementEvents, ...engagement } = await loadCampaignEngagement(supabase, campaignId, tenantId);
    const deliverySummary = await readCampaignDeliverySummary(supabase, campaign);
    const stats = {
      ...engagement,
      total: totalCount,
      sent: deliverySummary.sent,
      excluded: deliverySummary.excluded,
      awaitingReconciliation: deliverySummary.awaitingReconciliation,
      reconciliationAlert: deliverySummary.reconciliationAlert,
      sent_only: statusSentCount,
      delivered: statusDeliveredCount + statusOpenedCount + statusClickedCount,
      opened: hasOpensCount,
      clicked: hasClicksCount,
      uniqueClickedRecipients: hasClicksCount,
      totalTrackedClicks,
      clickCountingSource: 'iconnect_tracked_requests',
      bounced: statusBouncedCount,
      failed: statusFailedCount,
      pending: statusPendingCount + statusProcessingCount,
      queued: statusPendingCount,
      processing: statusProcessingCount,
      cancelled: statusCancelledCount,
      errors: (failureResult.data || []).map(row => ({
        email: row.email,
        error: row.error_message,
      })),
      unsubscribed: statusUnsubscribedCount,
      complained: statusComplainedCount
    };

    stats.openRate = stats.delivered > 0 ? ((stats.opened / stats.delivered) * 100).toFixed(1) : 0;
    stats.clickRate = stats.opened > 0 ? ((stats.clicked / stats.opened) * 100).toFixed(1) : 0;
    stats.bounceRate = stats.sent > 0 ? ((stats.bounced / stats.sent) * 100).toFixed(1) : 0;

    return { success: true, campaign, stats };
  } catch (err) {
    console.error('[Campaign Service] Error getting campaign stats:', err);
    return { success: false, error: err.message };
  }
}

export async function getClickHeatmapData(campaignId, tenantId) {
  if (!supabase) {
    return { success: false, error: 'Database not configured' };
  }

  try {
    const { events: clicks } = await loadCampaignEngagement(supabase, campaignId, tenantId);

    const heatmapData = {};
    for (const click of clicks || []) {
      const key = click.link_index?.toString() || click.link_position || click.original_url;
      if (!heatmapData[key]) {
        heatmapData[key] = {
          url: click.original_url,
          position: click.link_position,
          index: click.link_index,
          text: click.link_text,
          clicks: 0,
          estimatedClicks: 0,
          suspectedAutomatedClicks: 0
        };
      }
      heatmapData[key].clicks++;
      if (click.suspected_automated) heatmapData[key].suspectedAutomatedClicks++;
      else heatmapData[key].estimatedClicks++;
    }

    const sortedData = Object.values(heatmapData).sort((a, b) => b.clicks - a.clicks);

    return { success: true, heatmapData: sortedData };
  } catch (err) {
    console.error('[Campaign Service] Error getting heatmap data:', err);
    return { success: false, error: err.message };
  }
}

export async function getCampaignRecipients(campaignId, tenantId) {
  if (!supabase) {
    return { success: false, error: 'Database not configured' };
  }

  try {
    const { data: campaign, error: campaignError } = await supabase
      .from('email_campaign')
      .select('id, tenant_id')
      .eq('id', campaignId)
      .eq('tenant_id', tenantId)
      .single();

    if (campaignError) throw campaignError;

    const recipients = await fetchAllRows((offset, limit) =>
      supabase
        .from('email_campaign_recipient')
        .select('id, email, status, delivery_outcome, delivery_reason, delivery_outcome_at, open_count, click_count, error_message, sent_at, mailgun_message_id, inbox_published_at')
        .eq('campaign_id', campaignId)
        .order('email', { ascending: true })
        .order('id', { ascending: true })
        .range(offset, offset + limit - 1)
    );

    const { events: linkClicks } = await loadCampaignEngagement(supabase, campaignId, tenantId);

    const clicksByRecipient = {};
    for (const click of linkClicks || []) {
      if (!clicksByRecipient[click.recipient_id]) {
        clicksByRecipient[click.recipient_id] = [];
      }
      clicksByRecipient[click.recipient_id].push({
        url: click.original_url,
        link_text: click.link_text,
        link_index: click.link_index,
        clicked_at: click.clicked_at || click.created_at,
        suspected_automated: click.suspected_automated,
        classification_reasons: click.classification_reasons
      });
    }

    const enrichedRecipients = (recipients || []).map(r => ({
      ...r,
      estimated_click_count: (clicksByRecipient[r.id] || []).filter(c => !c.suspected_automated).length,
      link_clicks: clicksByRecipient[r.id] || []
    }));

    return { success: true, recipients: enrichedRecipients };
  } catch (err) {
    console.error('[Campaign Service] Error getting campaign recipients:', err);
    return { success: false, error: err.message };
  }
}
