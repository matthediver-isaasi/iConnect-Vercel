// The public website menu every new tenant starts with. It is owned by the
// platform and deliberately not snapshotted from any tenant: each link must be a
// built-in page that works for a brand-new workspace. (/blogs is not one: it
// only resolves once a tenant renames Articles or creates that page.)
const LINKS = [
  ['Events', 'PublicEvents'],
  ['News', 'PublicNews'],
  ['Resources', 'PublicResources'],
  ['Jobs', 'JobBoard'],
];

export function buildDefaultPublicNavigation(tenantId) {
  return LINKS.map(([title, url], index) => ({
    tenant_id: tenantId,
    title,
    url,
    link_type: 'internal',
    location: 'main_nav',
    display_order: index,
    is_active: true,
    open_in_new_tab: false,
    display_type: 'link',
    parent_id: null,
  }));
}
