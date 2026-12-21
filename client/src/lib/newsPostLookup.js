/**
 * News post lookup helpers shared by the NewsView hooks.
 *
 * Kept free of React / API-client imports so the lookup rules can be tested
 * directly with fake entity and public clients.
 */

import {
  isNewsPostArchived,
  isNewsPostEligibleForTicker,
  isNewsPostExpired,
  isNewsPostPubliclyVisible,
  isNewsPostVisibleInListing,
  validateNewsPostExpiryDate,
} from '../../../shared/newsPostVisibility.js';

export {
  isNewsPostArchived,
  isNewsPostEligibleForTicker,
  isNewsPostExpired,
  isNewsPostPubliclyVisible,
  isNewsPostVisibleInListing,
  validateNewsPostExpiryDate,
};

/**
 * From candidate rows sharing a slug, pick the visible one. Slugs are not
 * unique per tenant (e.g. a draft copy can share the slug of the published
 * post), so drafts/future rows are discarded and the most recently published
 * visible row wins.
 */
export function pickVisibleNewsPost(rows, slug, now = new Date()) {
  const visible = (Array.isArray(rows) ? rows : [])
    .filter((row) => row && (slug == null || row.slug === slug))
    .filter((row) => isNewsPostPubliclyVisible(row, now));
  if (visible.length === 0) return null;
  visible.sort((a, b) => {
    const at = a.published_date ? new Date(a.published_date).getTime() : 0;
    const bt = b.published_date ? new Date(b.published_date).getTime() : 0;
    return bt - at;
  });
  return visible[0];
}

/**
 * Load a news post by slug.
 *
 * Logged in: ask the entity API for published rows with this exact slug
 * (server-side filter, not a client-side search of a capped list). If that
 * yields no visible post - or the request fails - fall back to the public
 * by-slug endpoint before reporting "not found".
 *
 * @param {Object} args
 * @param {string} args.slug
 * @param {boolean} args.isAuthenticated
 * @param {{ list: Function }} args.newsEntity - base44.entities.NewsPost
 * @param {{ getNewsPostBySlug: Function }} args.publicApi - publicClient
 * @param {Date} [args.now]
 * @returns {Promise<Object|null>}
 */
export async function fetchNewsPostBySlug({ slug, isAuthenticated, newsEntity, publicApi, now = new Date() }) {
  if (!slug) return null;

  const loadPublic = async () => {
    let post;
    try {
      post = await publicApi.getNewsPostBySlug(slug);
    } catch (error) {
      // Public endpoint answers 404 for missing/draft/future posts.
      if (error?.status === 404) return null;
      throw error;
    }
    return isNewsPostPubliclyVisible(post, now) ? post : null;
  };

  if (!isAuthenticated) {
    return loadPublic();
  }

  let memberPost = null;
  try {
    const rows = await newsEntity.list({
      filter: { slug, status: 'published' },
      sort: { published_date: 'desc' },
      limit: 20,
    });
    memberPost = pickVisibleNewsPost(rows, slug, now);
  } catch (error) {
    console.error('[useNewsPostBySlug] Member lookup failed, trying public API:', error);
  }
  if (memberPost) return memberPost;

  return loadPublic();
}
