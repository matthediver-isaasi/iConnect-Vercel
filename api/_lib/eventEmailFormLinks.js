import { sanitizeHostname } from './publicBaseUrl.js';

// Event emails (confirmations, reminders, follow-ups) often link to a
// booking-prefill form linked to the same event. The booking only reaches the
// form through the booking_id query parameter, so a link pasted without the
// {{booking_id}} placeholder used to arrive with no booking attached. This
// module appends the recipient's booking ID to such links automatically.
//
// Only links that resolve to one of the tenant's own hosts (or relative
// links) are touched: the booking ID unlocks booking prefill, so it must never
// be appended to a third-party URL that happens to share a path shape.

const ICONN_ROOT = '.iconn.app';
const RELATIVE_BASE = 'https://tenant.invalid';
const ICONN_ENV_LABELS = new Set(['dev', 'testing', 'preview', 'staging']);
const HREF_PATTERN = /(\bhref\s*=\s*)(["'])([^"']*)\2/gi;

const EMPTY_CONTEXT = Object.freeze({ formSlugs: new Set(), tenantSlug: null, customDomain: null });

function decodeHrefEntities(value) {
  return String(value)
    .replace(/&amp;/gi, '&')
    .replace(/&#0*38;/g, '&')
    .replace(/&#x0*26;/gi, '&');
}

function isTenantHost(host, { tenantSlug, customDomain }) {
  const h = String(host || '').toLowerCase().replace(/\.$/, '');
  if (!h) return false;
  if (customDomain && h.replace(/^www\./, '') === customDomain) return true;
  if (!tenantSlug || !h.endsWith(ICONN_ROOT)) return false;
  const labels = h.slice(0, -ICONN_ROOT.length).split('.').filter(Boolean);
  if (labels.length === 1) return labels[0] === tenantSlug;
  return labels.length === 2 && labels[0] === tenantSlug && ICONN_ENV_LABELS.has(labels[1]);
}

// Returns the form slug a link points at, or null when the link is not a
// tenant form URL. Supports /FormView?slug=… and the top-level /{slug} form
// route, either relative or on the tenant's own domains.
export function formSlugFromHref(rawHref, context) {
  const href = decodeHrefEntities(rawHref).trim();
  if (!href || /\{\{|\[\[/.test(href)) return null;
  let url;
  try {
    if (/^https?:\/\//i.test(href)) {
      url = new URL(href);
      if (!isTenantHost(url.hostname, context)) return null;
    } else if (href.startsWith('/') && !href.startsWith('//')) {
      url = new URL(href, RELATIVE_BASE);
      // "/\\host" or tab/newline-split "//host" forms parse as a different
      // origin even though they look relative: never treat them as tenant links.
      if (url.origin !== RELATIVE_BASE) return null;
    } else {
      return null;
    }
  } catch {
    return null;
  }
  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.length !== 1) return null;
  let segment;
  try { segment = decodeURIComponent(segments[0]); } catch { return null; }
  if (segment.toLowerCase() === 'formview') return url.searchParams.get('slug') || null;
  return segment;
}

function hasBookingId(href) {
  return /(?:[?&]|&amp;|&#0*38;|&#x0*26;)booking_id=/i.test(href);
}

function appendBookingId(rawHref, bookingId) {
  const hashIndex = rawHref.indexOf('#');
  const base = hashIndex >= 0 ? rawHref.slice(0, hashIndex) : rawHref;
  const fragment = hashIndex >= 0 ? rawHref.slice(hashIndex) : '';
  // Mirror the escaping the author already used so existing query strings
  // and HTML-escaped ampersands stay intact.
  const amp = /&amp;/i.test(base) ? '&amp;' : '&';
  const param = `booking_id=${encodeURIComponent(bookingId)}`;
  let joined;
  if (!base.includes('?')) joined = `${base}?${param}`;
  else if (/[?&]$/.test(base) || /&amp;$/i.test(base)) joined = `${base}${param}`;
  else joined = `${base}${amp}${param}`;
  return `${joined}${fragment}`;
}

/**
 * Appends booking_id to every href that points at a booking-prefill form in
 * `context.formSlugs`. Links that already carry booking_id are unchanged.
 */
export function addBookingIdToFormLinks(html, { bookingId, formSlugs, tenantSlug = null, customDomain = null } = {}) {
  if (!html || !bookingId || !formSlugs || formSlugs.size === 0) return html || '';
  const context = { tenantSlug, customDomain };
  return String(html).replace(HREF_PATTERN, (match, prefix, quote, rawHref) => {
    if (hasBookingId(rawHref)) return match;
    const slug = formSlugFromHref(rawHref, context);
    if (!slug || !formSlugs.has(slug)) return match;
    return `${prefix}${quote}${appendBookingId(rawHref, bookingId)}${quote}`;
  });
}

/**
 * Loads the active booking-prefill forms linked to an event plus the
 * tenant's own hosts. Lookup failures are logged and yield an empty context:
 * the email still sends exactly as authored rather than being blocked.
 */
export async function loadBookingFormLinkContext(client, { tenantId, eventId }) {
  if (!client || !tenantId || !eventId) return EMPTY_CONTEXT;
  try {
    const [formsResult, tenantResult] = await Promise.all([
      client.from('form').select('slug')
        .eq('tenant_id', tenantId)
        .eq('related_event_id', eventId)
        .eq('prefill_source', 'booking')
        .eq('is_event_related', true)
        .eq('is_active', true),
      client.from('tenant').select('slug, domain').eq('id', tenantId).maybeSingle(),
    ]);
    if (formsResult.error) throw formsResult.error;
    if (tenantResult.error) throw tenantResult.error;
    const formSlugs = new Set((formsResult.data || []).map(f => f.slug).filter(Boolean));
    return {
      formSlugs,
      tenantSlug: String(tenantResult.data?.slug || '').trim().toLowerCase() || null,
      customDomain: sanitizeHostname(tenantResult.data?.domain),
    };
  } catch (err) {
    console.warn('[eventEmailFormLinks] Booking form lookup failed; links sent as authored:', err?.message || err);
    return EMPTY_CONTEXT;
  }
}
