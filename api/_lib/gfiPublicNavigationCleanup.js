import { BUILTIN_MEMBER_ALIASES } from '../../shared/memberAliases.js';

// Which GFI public menu links, copied to other tenants by the old navigation
// template, should be taken out of those tenants' menus.

// [title, url, link_type] of every public item in the old template. Kept here so
// the cleanup stays repeatable after the stored template is refreshed.
export const OLD_TEMPLATE_PUBLIC_LINKS = [
  ['Connect', 'connect-with-our-community', 'internal'],
  ['Academic Employability Awards', 'academic-employability-awards-2026', 'internal'],
  ['targetjobs Award', 'targetjobs-award-2026', 'internal'],
  ['Learn & connect', 'PublicEvents', 'internal'],
  ['News', 'PublicNews', 'internal'],
  ['Sector jobs', 'JobBoard', 'internal'],
  ['Research', 'research', 'internal'],
  ['About us', 'about-us', 'internal'],
  ['Latest news', 'News', 'internal'],
  ['Press information', 'media-centre', 'internal'],
  ['Blog', '/blogs', 'external'],
  ['Governance', 'governance', 'internal'],
  ['Resources', 'PublicResources', 'internal'],
  ['Join us', 'Membership', 'internal'],
  ['Quality', 'quality', 'internal'],
  ['Contact', 'contact-us', 'internal'],
  ['Events & training', 'Events', 'internal'],
  ['People', 'people', 'internal'],
  ['Resources', 'Resources', 'internal'],
  ['Membership', 'Membership', 'internal'],
];

const oldLinks = new Set(OLD_TEMPLATE_PUBLIC_LINKS.map((link) => JSON.stringify(link)));

// Exactly as copied: any change of wording, link or link type is the tenant's own.
export function isUnmodifiedTemplateLink(item) {
  return item.is_active === true && !item.microsite_id
    && oldLinks.has(JSON.stringify([item.title, item.url, item.link_type]));
}

export function templateLinkPath(url) {
  const normalized = url.replace(/ /g, '-');
  return normalized.startsWith('/') ? normalized : `/${normalized}`;
}

// Only header menus nest; the header also supports a parent with no link there.
const HEADER_LOCATIONS = ['top_nav', 'main_nav'];

/**
 * Plan the changes for one non-GFI tenant.
 * `items` are all of that tenant's navigation_item rows; `isMissing(path)` says
 * whether a public path leads nowhere for that tenant.
 *
 * A dead link is hidden. A dead link that still has working links under it
 * becomes a menu heading with no link, so those links stay reachable.
 */
export async function planTenantNavigationCleanup(items, isMissing) {
  const dead = new Set();
  for (const item of items) {
    if (!isUnmodifiedTemplateLink(item)) continue;
    // "People" was a GFI content page. Elsewhere that address is the signed-in
    // member list, which no website page can replace.
    if (BUILTIN_MEMBER_ALIASES.includes(item.url.toLowerCase())
      || await isMissing(templateLinkPath(item.url))) {
      dead.add(item.id);
    }
  }

  const changes = [];
  const visited = new Map();
  // Returns whether the item stays in the menu; children are decided first.
  const visit = (item) => {
    if (visited.has(item.id)) return visited.get(item.id);
    visited.set(item.id, true);
    const keptChildren = items
      .filter((child) => child.parent_id === item.id && child.is_active === true
        && child.location === item.location)
      .map(visit)
      .filter(Boolean);
    let stays = true;
    if (dead.has(item.id)) {
      const heading = HEADER_LOCATIONS.includes(item.location) && keptChildren.length > 0;
      stays = heading;
      const after = heading ? { url: '', link_type: 'internal' } : { is_active: false };
      changes.push({
        id: item.id,
        title: item.title,
        path: templateLinkPath(item.url),
        action: heading ? 'unlink' : 'hide',
        before: Object.fromEntries(Object.keys(after).map((key) => [key, item[key]])),
        after,
      });
    }
    visited.set(item.id, stays);
    return stays;
  };
  items.filter((item) => item.is_active === true).forEach(visit);
  return changes;
}
