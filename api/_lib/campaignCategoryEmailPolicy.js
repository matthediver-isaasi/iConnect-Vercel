// Delivery policy only: never use this for subscriptions, visibility or totals.
export const CATEGORY_EMAIL_POLICY_EXCLUSION = 'Category email delivery policy excludes this organisation or individually disabled member';
export const categoryEmailSource = categoryIds => ({
  category_ids: [...new Set(categoryIds.filter(Boolean))], unrestricted: false,
});
export const unrestrictedEmailSource = () => ({ category_ids: [], unrestricted: true });

export function mergeCategoryEmailSources(left, right) {
  return {
    category_ids: [...new Set([...(left?.category_ids || []), ...(right?.category_ids || [])])],
    unrestricted: left?.unrestricted === true || right?.unrestricted === true,
  };
}

export function hasCategoryEmailScope(campaign) {
  const categorySource = segments => (segments || []).some(s =>
    ['communication_category', 'form', 'audience_list'].includes(s.type));
  return Boolean(campaign.communication_category_id ||
    categorySource(campaign.target_audiences?.length ? campaign.target_audiences : [{ type: campaign.target_type }]));
}

// Fresh, bounded database evaluation. No permission cache across submissions.
// The RPC uses address-level membership, so an external duplicate cannot evade it.
export async function categoryEmailDecisions(db, recipients, campaign, tenantId) {
  if (!hasCategoryEmailScope(campaign)) return recipients.map(() => true);
  const decisions = [];
  for (let offset = 0; offset < recipients.length; offset += 200) {
    const batch = recipients.slice(offset, offset + 200);
    const { data, error } = await db.rpc('campaign_category_email_eligibility', {
      p_tenant: tenantId,
      p_category: campaign.communication_category_id || null,
      p_recipients: batch.map(r => ({
        email: r.email,
        source: r.category_email_provenance || null,
      })),
      p_campaign: campaign.id || null,
    });
    if (error || !Array.isArray(data) || data.length !== batch.length ||
        data.some((r, i) => r.ordinal !== i + 1 || typeof r.allowed !== 'boolean')) {
      throw new Error('Category organisation email eligibility could not be verified');
    }
    decisions.push(...data.map(r => r.allowed));
  }
  return decisions;
}

// Legacy single-message transports render concurrently. Coalesce their final
// checks into bounded set reads without retaining any decisions after a flush.
export function createCategoryEmailSubmissionGate(db, campaign, tenantId) {
  let waiting = [], scheduled = false;
  const flush = async () => {
    scheduled = false;
    const current = waiting.splice(0, 200);
    try {
      const decisions = await categoryEmailDecisions(db, current.map(r => r.recipient), campaign, tenantId);
      current.forEach((r, i) => r.resolve(decisions[i]));
    } catch (error) {
      current.forEach(r => r.reject(error));
    }
    if (waiting.length && !scheduled) { scheduled = true; setImmediate(flush); }
  };
  return recipient => new Promise((resolve, reject) => {
    waiting.push({ recipient, resolve, reject });
    if (!scheduled) { scheduled = true; setImmediate(flush); }
  });
}

export async function currentCategoryEmailAllowed(db, recipient, campaign, tenantId, gate = null) {
  if (!hasCategoryEmailScope(campaign)) return true;
  return gate ? gate(recipient) : (await categoryEmailDecisions(db, [recipient], campaign, tenantId))[0];
}
