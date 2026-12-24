/** What the setup wizard may offer, by the package feature each choice needs. */
export const ONBOARDING_MODULES = [
  { code: 'events', label: 'Events', feature: 'standard-events' },
  { code: 'memberships', label: 'Memberships', feature: 'membership' },
  { code: 'resources', label: 'Resources', feature: 'news-resources-blogs' },
  { code: 'articles', label: 'Articles / blog', feature: 'news-resources-blogs' },
  { code: 'fundraising', label: 'Fundraising', feature: 'fundraising' },
  { code: 'forum', label: 'Discussion forum', feature: 'member-groups' },
];

export const ONBOARDING_INTEGRATIONS = [
  { code: 'stripe', label: 'Stripe (payments)', feature: 'foundation' },
  { code: 'xero', label: 'Xero (accounting)', feature: 'integrations' },
  { code: 'quickbooks', label: 'QuickBooks (accounting)', feature: 'integrations' },
  { code: 'zoom', label: 'Zoom (online events)', feature: 'integrations' },
];

/** `access` null (could not be read) offers everything. */
export const isOffered = (access, feature) => !access || feature === 'foundation' || access.features.includes(feature);

/** Drop saved choices the package does not include. */
export function filterOnboarding(payload, access) {
  if (!access) return payload;
  const next = { ...payload };
  const allowed = (list, code) => {
    const item = list.find((entry) => entry.code === code);
    return !item || isOffered(access, item.feature);
  };
  if (Array.isArray(next.modules)) next.modules = next.modules.filter((code) => allowed(ONBOARDING_MODULES, code));
  if (next.integration_intent) {
    next.integration_intent = Object.fromEntries(Object.entries(next.integration_intent)
      .filter(([code]) => allowed(ONBOARDING_INTEGRATIONS, code)));
  }
  if (!access.customDomain) delete next.custom_domain;
  return next;
}
