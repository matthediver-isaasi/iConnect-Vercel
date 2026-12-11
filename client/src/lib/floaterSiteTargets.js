/**
 * Floater site-targeting is deliberately nullable:
 * - no saved value is a legacy floater and appears on every public site
 * - a saved value explicitly controls the main site, microsite IDs, and/or individual CMS page IDs
 */
export function normalizeFloaterSiteTargets(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;

  const micrositeIds = Array.isArray(value.microsite_ids)
    ? [...new Set(value.microsite_ids.filter((id) => typeof id === 'string' && id.trim()))]
    : [];

  const cmsPageIds = Array.isArray(value.cms_page_ids)
    ? [...new Set(value.cms_page_ids.filter((id) => typeof id === 'string' && id.trim()))]
    : [];

  return {
    main_site: value.main_site === true,
    microsite_ids: micrositeIds,
    cms_page_ids: cmsPageIds,
  };
}

export function buildFloaterSiteTargets(selectedTargetIds, selectedCmsPageIds = []) {
  const selected = new Set(Array.isArray(selectedTargetIds) ? selectedTargetIds : []);
  const cmsPageIds = Array.isArray(selectedCmsPageIds)
    ? [...new Set(selectedCmsPageIds.filter((id) => typeof id === 'string' && id.trim()))]
    : [];

  const result = {
    main_site: selected.has('main-site'),
    microsite_ids: [...selected].filter((id) => id !== 'main-site' && typeof id === 'string' && id.trim()),
  };

  if (cmsPageIds.length > 0) {
    result.cms_page_ids = cmsPageIds;
  }

  return result;
}

export function serializeFloaterSiteTargets(
  selectedTargetIds,
  preserveLegacyAllSites = false,
  selectedCmsPageIds = [],
) {
  return preserveLegacyAllSites
    ? null
    : buildFloaterSiteTargets(selectedTargetIds, selectedCmsPageIds);
}

export function selectedFloaterTargetIds(siteTargets, activeMicrosites = []) {
  const targets = normalizeFloaterSiteTargets(siteTargets);
  if (!targets) {
    return [
      'main-site',
      ...activeMicrosites
        .map((microsite) => microsite?.id)
        .filter((id) => typeof id === 'string' && id),
    ];
  }

  return [
    ...(targets.main_site ? ['main-site'] : []),
    ...targets.microsite_ids,
  ];
}

export function selectedFloaterCmsPageIds(siteTargets) {
  const targets = normalizeFloaterSiteTargets(siteTargets);
  return targets ? targets.cms_page_ids : [];
}

export function isFloaterVisibleOnPublicSite(
  floater,
  activeMicrositeId = null,
  activeCmsPageId = null,
) {
  const targets = normalizeFloaterSiteTargets(floater?.site_targets);

  // Existing floaters have no target configuration and intentionally retain
  // their historical "every public site" behavior.
  if (!targets) return true;

  if (activeCmsPageId && targets.cms_page_ids.includes(activeCmsPageId)) {
    return true;
  }

  if (activeMicrositeId) {
    return targets.microsite_ids.includes(activeMicrositeId);
  }

  return targets.main_site;
}

export function filterFloatersForPublicSite(
  floaters,
  activeMicrositeId = null,
  activeCmsPageId = null,
) {
  return (Array.isArray(floaters) ? floaters : [])
    .filter((floater) => isFloaterVisibleOnPublicSite(floater, activeMicrositeId, activeCmsPageId));
}

export function normalizeFloaterDeviceTarget(value) {
  return ['desktop', 'mobile', 'both'].includes(value) ? value : 'both';
}

export function normalizeFloaterAudienceTarget(value) {
  return ['authenticated', 'public', 'both'].includes(value) ? value : 'both';
}

export function isFloaterEligibleForViewer(floater, {
  isMobile = false,
  authResolved = false,
  sessionValidated = false,
} = {}) {
  // Do not classify a viewer as public while the validated session check is pending.
  if (!authResolved) return false;

  const deviceTarget = normalizeFloaterDeviceTarget(floater?.device_target);
  if (deviceTarget !== 'both' && deviceTarget !== (isMobile ? 'mobile' : 'desktop')) {
    return false;
  }

  const audienceTarget = normalizeFloaterAudienceTarget(floater?.audience_target);
  const viewerAudience = sessionValidated ? 'authenticated' : 'public';
  return audienceTarget === 'both' || audienceTarget === viewerAudience;
}

export function resolveDisplayedFloaters({
  floaters,
  location = 'portal',
  activeMicrositeId = null,
  activeCmsPageId = null,
  publicSiteContextReady = true,
  isMobile = false,
  authResolved = false,
  sessionValidated = false,
}) {
  const rows = Array.isArray(floaters) ? floaters : [];
  if (location === 'public' && !publicSiteContextReady) return [];
  const siteEligibleRows = location === 'public'
    ? filterFloatersForPublicSite(rows, activeMicrositeId, activeCmsPageId)
    : rows;
  return siteEligibleRows.filter((floater) => isFloaterEligibleForViewer(floater, {
    isMobile,
    authResolved,
    sessionValidated,
  }));
}