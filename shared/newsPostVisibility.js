/**
 * Shared visibility and expiry validation helpers for NewsPost records.
 *
 * Used across server endpoints (public news, mobile news, sitemap, metadata,
 * entity validation) and client surfaces (News, NewsView, NewsTickerBar,
 * NewsEditor, SiteMap) so archival semantics stay identical everywhere.
 */

function toTimestampMs(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : Number.NaN;
  }
  const ms = typeof value === 'number' ? value : Date.parse(String(value));
  return Number.isFinite(ms) ? ms : Number.NaN;
}

function resolveNowMs(now) {
  if (now instanceof Date) return now.getTime();
  const ms = toTimestampMs(now);
  return Number.isFinite(ms) ? ms : Date.now();
}

/**
 * Returns true if the post has a valid expiry_date that is on or before `now`.
 */
export function isNewsPostExpired(post, now = new Date()) {
  if (!post || !post.expiry_date) return false;
  const expiryMs = toTimestampMs(post.expiry_date);
  if (!Number.isFinite(expiryMs)) return false;
  return expiryMs <= resolveNowMs(now);
}

/**
 * Returns true if the post is treated as archived:
 * either manually marked status === 'archived', or published with expiry_date <= now.
 */
export function isNewsPostArchived(post, now = new Date()) {
  if (!post) return false;
  if (post.status === 'archived') return true;
  if (post.status === 'published' && isNewsPostExpired(post, now)) return true;
  return false;
}

/**
 * Returns true when a news post is live and visible to readers/visitors:
 * status === 'published', published_date (if set) <= now, and expiry_date (if set) > now.
 */
export function isNewsPostPubliclyVisible(post, now = new Date()) {
  if (!post || post.status !== 'published') return false;
  const nowMs = resolveNowMs(now);
  if (post.published_date) {
    const publishedMs = toTimestampMs(post.published_date);
    if (!Number.isFinite(publishedMs) || publishedMs > nowMs) return false;
  }
  if (post.expiry_date) {
    const expiryMs = toTimestampMs(post.expiry_date);
    if (!Number.isFinite(expiryMs) || expiryMs <= nowMs) return false;
  }
  return true;
}

/**
 * Returns true when a news post should appear on the /news listing:
 * live published posts always appear; archived posts appear only when includeArchived is true.
 */
export function isNewsPostVisibleInListing(post, { includeArchived = false, now = new Date() } = {}) {
  if (isNewsPostPubliclyVisible(post, now)) return true;
  if (includeArchived && isNewsPostArchived(post, now)) return true;
  return false;
}

/**
 * Returns true when a news post is eligible for the news ticker:
 * publicly visible (published, published_date <= now, not expired), has a published_date,
 * and its optional ticker_expiry_date (if set) is strictly in the future.
 */
export function isNewsPostEligibleForTicker(post, now = new Date()) {
  if (!post || !post.published_date) return false;
  if (!isNewsPostPubliclyVisible(post, now)) return false;
  if (post.ticker_expiry_date) {
    const tickerExpiryMs = toTimestampMs(post.ticker_expiry_date);
    if (!Number.isFinite(tickerExpiryMs) || tickerExpiryMs <= resolveNowMs(now)) return false;
  }
  return true;
}

/**
 * Validates that an optional expiry_date is a valid date/time strictly after published_date.
 *
 * @param {{ expiry_date?: string | Date | null, published_date?: string | Date | null }} input
 * @returns {{ valid: true, normalizedExpiryDate?: string | null } | { valid: false, error: string }}
 */
export function validateNewsPostExpiryDate({ expiry_date, published_date } = {}) {
  if (expiry_date === undefined) {
    return { valid: true, normalizedExpiryDate: undefined };
  }
  if (expiry_date === null || expiry_date === '') {
    return { valid: true, normalizedExpiryDate: null };
  }

  const expiryMs = toTimestampMs(expiry_date);
  if (!Number.isFinite(expiryMs)) {
    return { valid: false, error: 'Expiry date must be a valid date and time.' };
  }

  if (published_date === undefined || published_date === null || published_date === '') {
    return { valid: false, error: 'Published date and time must be set when specifying an expiry date.' };
  }

  const publishedMs = toTimestampMs(published_date);
  if (!Number.isFinite(publishedMs)) {
    return { valid: false, error: 'Published date must be a valid date and time when specifying an expiry date.' };
  }

  if (expiryMs <= publishedMs) {
    return { valid: false, error: 'Expiry date and time must be strictly after the published date and time.' };
  }

  return { valid: true, normalizedExpiryDate: new Date(expiryMs).toISOString() };
}
