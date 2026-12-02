// Leaving an event checkout releases the reserved places. These helpers decide
// which clicks count as leaving and give the places back on the server.

const paymentStarted = new Set();

// Once a booking is submitted (an order exists, or a card payment is being
// taken) leaving must never release anything or interrupt a bank redirect.
export function markFunnelPaymentStarted(sessionId, started = true) {
  if (!sessionId) return;
  const key = String(sessionId).toLowerCase();
  if (started) paymentStarted.add(key); else paymentStarted.delete(key);
}
export function funnelPaymentStarted(sessionId) {
  return Boolean(sessionId) && paymentStarted.has(String(sessionId).toLowerCase());
}

// A card order still waiting for card details has not taken payment: leaving
// cancels that unpaid attempt first (the checkout registers how), then the
// places are released as usual. Listeners let the guard re-arm on change.
const leaveHooks = new Map();
const listeners = new Set();
let hookVersion = 0;
export function setFunnelLeaveHook(sessionId, hook) {
  if (!sessionId) return;
  const key = String(sessionId).toLowerCase();
  if (hook) leaveHooks.set(key, hook); else if (!leaveHooks.has(key)) return; else leaveHooks.delete(key);
  hookVersion += 1;
  listeners.forEach(listener => listener());
}
export function funnelLeaveHook(sessionId) {
  return sessionId ? leaveHooks.get(String(sessionId).toLowerCase()) || null : null;
}
export function subscribeFunnelLeaveHooks(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export const funnelLeaveHookVersion = () => hookVersion;

/**
 * Returns the destination URL when a click would take the visitor to another
 * page in this tab, otherwise null. New-tab, download, modified and in-page
 * (same path) clicks are not leaving.
 */
export function leavingDestination(event, location) {
  if (!event || event.defaultPrevented || event.button !== 0
    || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const anchor = event.target?.closest?.('a[href]');
  if (!anchor || anchor.hasAttribute('download')) return null;
  const target = (anchor.getAttribute('target') || '').toLowerCase();
  if (target && target !== '_self') return null;
  const raw = anchor.getAttribute('href') || '';
  if (!raw || raw.startsWith('#') || /^(mailto|tel|sms|javascript):/i.test(raw)) return null;
  let url;
  try { url = new URL(raw, location.href); } catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol)) return null;
  const current = new URL(location.href);
  if (url.origin === current.origin && url.pathname === current.pathname) return null;
  return { href: url.href, internal: url.origin === current.origin,
    path: `${url.pathname}${url.search}${url.hash}` };
}

// Best effort: keepalive lets the request finish even if the page unloads.
// The timed hold still expires on its own if this does not get through.
export async function releaseFunnelReservation(sessionId, fetchImpl = globalThis.fetch) {
  try {
    const response = await fetchImpl('/api/event-funnels/journey', {
      method: 'POST', credentials: 'include', cache: 'no-store', keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'release', sessionId }),
    });
    const data = await response.json().catch(() => null);
    return Boolean(response.ok && data?.released === true);
  } catch {
    return false;
  }
}
