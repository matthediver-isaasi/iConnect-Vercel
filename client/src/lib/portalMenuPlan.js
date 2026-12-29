/** Which portal pages an organisation's plan includes, and how the page picker groups them. */
import { featureForScreen } from '../../../shared/packageScreens.js';
import { featureName } from '../../../shared/packageAccess.js';

export const WEBSITE_PAGES_GROUP = 'Your website pages';
export const GENERAL_GROUP = 'General';

/** A saved destination (page name, path or full internal address) as a screen path. */
export function portalScreenPath(url) {
  if (typeof url !== 'string' || !url.trim()) return null;
  if (/^https?:\/\//i.test(url)) {
    try { return new URL(url).pathname; } catch { return null; }
  }
  return url.startsWith('/') ? url : `/${url}`;
}

/** `isLocked` is from usePackageAccess, so it hides exactly what the app itself would refuse. */
export function isOutsidePlan(url, isLocked) {
  const path = portalScreenPath(url);
  return Boolean(path && isLocked(path));
}

/**
 * The pages that can be offered, grouped by plan feature. Pages the organisation
 * built itself are its own content and are always offered.
 */
export function groupPortalPages(pages, isLocked, websitePages = []) {
  const own = new Set(websitePages);
  const groups = new Map();
  for (const page of pages) {
    const url = page.route || page.value;
    const isOwn = own.has(page);
    if (!isOwn && isOutsidePlan(url, isLocked)) continue;
    const feature = isOwn ? null : featureForScreen(portalScreenPath(url));
    const label = isOwn ? WEBSITE_PAGES_GROUP : feature ? featureName(feature) : GENERAL_GROUP;
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(page);
  }
  const rank = (label) => (label === GENERAL_GROUP ? 0 : label === WEBSITE_PAGES_GROUP ? 2 : 1);
  return [...groups]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([label, items]) => ({ label, pages: items }));
}
