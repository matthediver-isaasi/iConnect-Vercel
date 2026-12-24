/**
 * Which package feature a web screen belongs to, for locking screens and menu
 * items. The server is what actually blocks (shared/packageApiRules.js).
 */
import { SCREENS } from './featureCatalogue.js';

// These also serve ordinary site pages and tenant-specific aliases, so the
// screen is never locked on them; their data requests are still checked.
const NEVER_LOCKED = new Set(['/', '/home', '/:slug', '/:micrositeprefix/:slug']);

const patterns = Object.entries(SCREENS).flatMap(([feature, routes]) => routes
  .filter((route) => !route.includes('?') && !NEVER_LOCKED.has(route.toLowerCase()))
  .map((route) => {
    const parts = route.toLowerCase().split('/').filter(Boolean);
    return { feature, parts, fixed: parts.filter((p) => !p.startsWith(':') && p !== '*').length };
  }))
  // The most literal route wins, as in the router.
  .sort((a, b) => b.fixed - a.fixed || b.parts.length - a.parts.length);

export function featureForScreen(url) {
  if (typeof url !== 'string' || !url.startsWith('/') || url.startsWith('//')) return null;
  const parts = url.split(/[?#]/)[0].toLowerCase().split('/').filter(Boolean);
  const match = patterns.find(({ parts: wanted }) => {
    const open = wanted[wanted.length - 1] === '*';
    if (open ? parts.length < wanted.length - 1 : parts.length !== wanted.length) return false;
    return wanted.every((part, i) => part === '*' || part.startsWith(':') || part === parts[i]);
  });
  return match && match.feature !== 'foundation' ? match.feature : null;
}
