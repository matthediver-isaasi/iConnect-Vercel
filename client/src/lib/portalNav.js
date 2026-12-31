import { NAV_SUBHEADINGS, NAV_V2 } from '../../../shared/defaultPortalMenu.js';
import { isPortalMenuDestinationActive } from './portalMenuLinks.js';

export const isNavV2 = (rows) => (rows || []).some((row) => !row.parent_id && String(row.feature_id || '').startsWith(NAV_V2));

export const subheadingFor = (groupFeatureId, url) => (
  NAV_SUBHEADINGS[groupFeatureId]?.[String(url || '').replace(/^\/+|\/+$/g, '').toLowerCase()] || null
);

const flatten = (items) => items.flatMap((item) => (item.subItems
  ? item.subItems.map((sub) => ({ ...sub, group: item.title }))
  : [item]));

/**
 * The side a page belongs to, or null to leave the switch as it is: on neither,
 * on both, or on the dashboard, which both sides share.
 */
export function navModeForPath(memberItems, adminItems, location) {
  if (/^\/(dashboard)?\/?$/i.test(location?.pathname || '')) return null;
  const has = (items) => flatten(items).some((item) => isPortalMenuDestinationActive(item, location));
  const member = has(memberItems);
  return member === has(adminItems) ? null : (member ? 'member' : 'admin');
}

/** Every page the person can see, grouped for the finder. */
export function finderGroups(memberItems, adminItems) {
  return [['Member', memberItems], ['Admin', adminItems]]
    .map(([heading, items]) => ({ heading, pages: flatten(items).filter((item) => item.url) }))
    .filter((group) => group.pages.length);
}
