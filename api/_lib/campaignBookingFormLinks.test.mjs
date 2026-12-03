import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addCampaignBookingFormLinks, rewriteLinksForTracking } from './campaignService.js';

const context = { formSlugs: new Set(['dietary-access']), tenantSlug: 'acme', customDomain: 'acme.org' };
const eventCampaign = { id: 'campaign-1', target_type: 'event_attendees', target_ids: ['event-1'] };
const booking = { id: 'booking-123', event_id: 'event-1' };
const noDb = { from: () => { throw new Error('event_attendees scope must not query'); } };

function augment(html, overrides = {}) {
  const loads = [];
  const promise = addCampaignBookingFormLinks(html, {
    campaign: eventCampaign,
    tenantId: 'tenant-1',
    db: noDb,
    getBooking: async () => booking,
    loadContext: async (_db, scope) => { loads.push(scope); return context; },
    ...overrides,
  });
  return promise.then(result => ({ result, loads }));
}

// Extract the destination carried inside the click-tracking redirect, the same
// way the click handler does (one URL decode of the `url` query parameter).
function trackedDestinations(html) {
  return [...html.matchAll(/href="([^"]+)"/g)].map(([, href]) => {
    const tracked = new URL(href);
    assert.equal(tracked.pathname, '/api/track/click');
    return new URL(tracked.searchParams.get('url'));
  });
}

test('event campaign appends the attendee booking to booking-form links before tracking', async () => {
  const html = '<p><a href="https://acme.iconn.app/FormView?slug=dietary-access">Dietary form</a></p>';
  const { result, loads } = await augment(html);
  assert.deepEqual(loads, [{ tenantId: 'tenant-1', eventId: 'event-1' }]);
  assert.match(result, /FormView\?slug=dietary-access&booking_id=booking-123"/);

  const [destination] = trackedDestinations(rewriteLinksForTracking(result, 'campaign-1', 'recipient-1', 'acme'));
  assert.equal(destination.searchParams.get('slug'), 'dietary-access');
  assert.equal(destination.searchParams.get('booking_id'), 'booking-123');
});

test('entity-encoded ampersands survive tracking with the appended booking parameter', async () => {
  const html = '<a href="https://acme.org/FormView?slug=dietary-access&amp;utm_source=email#top">Form</a>';
  const { result } = await augment(html);
  assert.match(result, /slug=dietary-access&amp;utm_source=email&amp;booking_id=booking-123#top"/);

  const tracked = rewriteLinksForTracking(result, 'campaign-1', 'recipient-1', 'acme');
  const [destination] = trackedDestinations(tracked);
  assert.equal(destination.searchParams.get('slug'), 'dietary-access');
  assert.equal(destination.searchParams.get('utm_source'), 'email');
  assert.equal(destination.searchParams.get('booking_id'), 'booking-123');
  assert.equal(destination.searchParams.has('amp;booking_id'), false);
  assert.equal(destination.hash, '#top');
});

test('relative top-level form links gain the booking and stay intact through tracking', async () => {
  const { result } = await augment('<a href="/dietary-access?ref=x">Form</a>');
  assert.match(result, /href="\/dietary-access\?ref=x&booking_id=booking-123"/);
});

test('links with booking_id, other forms and other sites are unchanged', async () => {
  const html = [
    '<a href="https://acme.iconn.app/FormView?slug=dietary-access&amp;booking_id=existing">Already</a>',
    '<a href="https://acme.iconn.app/FormView?slug=feedback">Other form</a>',
    '<a href="https://elsewhere.example/FormView?slug=dietary-access">Third party</a>',
    '<a href="https://other.iconn.app/dietary-access">Other tenant</a>',
  ].join('');
  const { result } = await augment(html);
  assert.equal(result, html);
});

test('campaigns without an event scope are untouched and never look up bookings', async () => {
  const html = '<a href="https://acme.iconn.app/FormView?slug=dietary-access">Form</a>';
  let bookingLookups = 0;
  const { result, loads } = await augment(html, {
    campaign: { id: 'c', target_type: 'all_members', target_ids: [] },
    getBooking: async () => { bookingLookups++; return booking; },
  });
  assert.equal(result, html);
  assert.equal(bookingLookups, 0);
  assert.deepEqual(loads, []);
});

test('no booking, a booking for another event, or a lookup failure leaves links as authored', async () => {
  const html = '<a href="https://acme.iconn.app/FormView?slug=dietary-access">Form</a>';
  assert.equal((await augment(html, { getBooking: async () => null })).result, html);
  assert.equal((await augment(html, { getBooking: async () => ({ id: 'b', event_id: 'event-2' }) })).result, html);
  assert.equal((await augment(html, { getBooking: async () => ({ id: 'b' }) })).result, html);
  assert.equal((await augment(html, { loadContext: async () => { throw new Error('boom'); } })).result, html);
});

test('sendToRecipient adds booking form links before link tracking and shares one booking lookup', () => {
  const source = readFileSync(new URL('./campaignService.js', import.meta.url), 'utf8');
  const start = source.indexOf('export async function sendToRecipient(');
  const body = source.slice(start, source.indexOf('\n}\n', start));
  const formLinks = body.indexOf('addCampaignBookingFormLinks(html');
  const tracking = body.indexOf('rewriteLinksForTracking(html');
  assert.ok(formLinks > 0 && tracking > formLinks, 'booking form links must be added before tracking rewrites hrefs');
  assert.equal(body.match(/resolveRecipientBooking\(/g)?.length, 1);
  assert.match(body, /getBooking: getRecipientBooking/);
});
