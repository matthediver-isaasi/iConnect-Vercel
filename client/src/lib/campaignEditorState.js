export const EDITABLE_CAMPAIGN_STATUSES = ['draft', 'scheduled'];

export function isCampaignEditable(campaign, { categoryReviewRequired = false } = {}) {
  if (!campaign) return true;
  if (campaign.archived_at) return false;
  const status = campaign.status || 'draft';
  if (EDITABLE_CAMPAIGN_STATUSES.includes(status)) return true;
  if (status === 'paused' && (categoryReviewRequired || campaign.category_review_required === true)) {
    return true;
  }
  return false;
}

export function isCampaignSendableStatus(campaign) {
  if (!campaign) return true;
  if (campaign.archived_at) return false;
  const status = campaign.status || 'draft';
  return EDITABLE_CAMPAIGN_STATUSES.includes(status);
}
