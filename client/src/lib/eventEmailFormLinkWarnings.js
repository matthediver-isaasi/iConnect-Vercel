// Finds links in an event email body that point at one of the event's
// booking-prefill forms but carry no booking_id. Used for a non-blocking
// editor warning; the server adds the booking ID automatically on the
// tenant's own domains (api/_lib/eventEmailFormLinks.js).

const HREF_PATTERN = /\bhref\s*=\s*(["'])([^"']*)\1/gi;
const BARE_URL_PATTERN = /https?:\/\/[^\s"'<>]+/gi;

function decodeEntities(value) {
  return String(value).replace(/&amp;/gi, '&').replace(/&#0*38;/g, '&').replace(/&#x0*26;/gi, '&');
}

function slugFromUrl(raw) {
  const href = decodeEntities(raw).trim();
  let url;
  try {
    if (/^https?:\/\//i.test(href)) url = new URL(href);
    else if (href.startsWith('/') && !href.startsWith('//')) url = new URL(href, 'https://example.invalid');
    else return null;
  } catch {
    return null;
  }
  if (/[?&]booking_id=/i.test(href)) return null;
  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.length !== 1) return null;
  let segment;
  try { segment = decodeURIComponent(segments[0]); } catch { return null; }
  if (segment.toLowerCase() === 'formview') return url.searchParams.get('slug') || null;
  return segment;
}

/**
 * @param {string} body email body (HTML or plain text)
 * @param {Array<{slug: string, title?: string, name?: string}>} forms booking-prefill forms linked to the event
 * @returns {Array<{slug: string, title: string}>} forms linked without a booking ID (deduplicated)
 */
export function findFormLinksMissingBookingId(body, forms) {
  if (!body || !Array.isArray(forms) || forms.length === 0) return [];
  const bySlug = new Map(forms.filter(f => f?.slug).map(f => [f.slug, f]));
  const candidates = [];
  for (const match of String(body).matchAll(HREF_PATTERN)) candidates.push(match[2]);
  // Plain-text bodies become links at send time; in HTML only hrefs count
  // (visible link text often omits the query string the href carries).
  if (!/<[a-z][\s\S]*>/i.test(String(body))) {
    for (const match of String(body).matchAll(BARE_URL_PATTERN)) candidates.push(match[0]);
  }
  const missing = new Map();
  for (const candidate of candidates) {
    const slug = slugFromUrl(candidate);
    if (slug && bySlug.has(slug) && !missing.has(slug)) {
      const form = bySlug.get(slug);
      missing.set(slug, { slug, title: form.title || form.name || slug });
    }
  }
  return [...missing.values()];
}
