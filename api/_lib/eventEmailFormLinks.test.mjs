import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addBookingIdToFormLinks, formSlugFromHref, loadBookingFormLinkContext } from './eventEmailFormLinks.js';
import { replacePlaceholders, formatBodyAsHtml } from './eventConfirmationEmail.js';
import { deliverFunnelConfirmations } from './eventFunnelConfirmations.js';

const context = { formSlugs: new Set(['dietary-access']), tenantSlug: 'gfi', customDomain: 'graduatefutures.org' };
const augment = (html, bookingId = 'b-1') => addBookingIdToFormLinks(html, { ...context, bookingId });
const link = href => `<a href="${href}">Form</a>`;

test('absolute FormView links on the custom domain (with or without www) gain booking_id', () => {
  assert.equal(augment(link('https://www.graduatefutures.org/FormView?slug=dietary-access')),
    link('https://www.graduatefutures.org/FormView?slug=dietary-access&booking_id=b-1'));
  assert.equal(augment(link('https://graduatefutures.org/FormView?slug=dietary-access')),
    link('https://graduatefutures.org/FormView?slug=dietary-access&booking_id=b-1'));
});

test('tenant iconn subdomains and environment hosts are recognised', () => {
  assert.equal(augment(link('https://gfi.iconn.app/FormView?slug=dietary-access')),
    link('https://gfi.iconn.app/FormView?slug=dietary-access&booking_id=b-1'));
  assert.equal(augment(link('https://gfi.dev.iconn.app/dietary-access')),
    link('https://gfi.dev.iconn.app/dietary-access?booking_id=b-1'));
});

test('relative and pretty top-level form URLs gain booking_id', () => {
  assert.equal(augment(link('/FormView?slug=dietary-access')), link('/FormView?slug=dietary-access&booking_id=b-1'));
  assert.equal(augment(link('/dietary-access')), link('/dietary-access?booking_id=b-1'));
  assert.equal(augment(link('https://www.graduatefutures.org/dietary-access#top')),
    link('https://www.graduatefutures.org/dietary-access?booking_id=b-1#top'));
  assert.equal(augment(`<a href='/dietary-access'>x</a>`), `<a href='/dietary-access?booking_id=b-1'>x</a>`);
});

test('existing query strings and HTML-escaped ampersands stay intact', () => {
  assert.equal(augment(link('https://www.graduatefutures.org/FormView?slug=dietary-access&amp;utm=x')),
    link('https://www.graduatefutures.org/FormView?slug=dietary-access&amp;utm=x&amp;booking_id=b-1'));
  assert.equal(augment(link('/FormView?utm=x&slug=dietary-access')), link('/FormView?utm=x&slug=dietary-access&booking_id=b-1'));
});

test('links already carrying a booking ID are unchanged', () => {
  for (const href of [
    '/FormView?slug=dietary-access&booking_id=existing',
    '/FormView?slug=dietary-access&amp;booking_id=existing',
    '/dietary-access?booking_id=existing',
    '/FormView?slug=dietary-access&booking_id={{booking_id}}',
  ]) assert.equal(augment(link(href)), link(href));
});

test('unrelated forms, other pages and foreign hosts are unchanged', () => {
  for (const href of [
    '/FormView?slug=another-form',
    '/another-form',
    '/events/dietary-access',
    'https://evil.example/FormView?slug=dietary-access',
    'https://other.iconn.app/FormView?slug=dietary-access',
    'mailto:hello@graduatefutures.org',
    '//graduatefutures.org/dietary-access',
    '/\\evil.example/FormView?slug=dietary-access',
    '/\\evil.example/dietary-access',
    '/\t/evil.example/FormView?slug=dietary-access',
    '/\n/evil.example/dietary-access',
    '\\\\evil.example/dietary-access',
  ]) assert.equal(augment(link(href)), link(href));
});

test('no booking or no linked forms leaves HTML untouched', () => {
  const html = link('/dietary-access');
  assert.equal(addBookingIdToFormLinks(html, { ...context, bookingId: '' }), html);
  assert.equal(addBookingIdToFormLinks(html, { formSlugs: new Set(), bookingId: 'b-1' }), html);
});

test('templates using {{booking_id}} render exactly as before', () => {
  const body = '<p><a href="https://www.graduatefutures.org/FormView?slug=dietary-access&amp;booking_id={{booking_id}}">Form</a></p>';
  const rendered = formatBodyAsHtml(replacePlaceholders(body, { event: {}, booking: { id: 'b-9' } }));
  assert.equal(augment(rendered, 'b-9'), rendered);
  assert.match(rendered, /booking_id=b-9"/);
});

test('plain-text bodies are linked and then augmented', () => {
  const html = formatBodyAsHtml('Please complete https://www.graduatefutures.org/FormView?slug=dietary-access now');
  assert.match(augment(html), /href="https:\/\/www\.graduatefutures\.org\/FormView\?slug=dietary-access&booking_id=b-1"/);
});

test('formSlugFromHref ignores unresolved placeholders', () => {
  assert.equal(formSlugFromHref('{{form_link}}', context), null);
});

function fakeClient({ forms = [], tenant = { slug: 'GFI', domain: 'www.graduatefutures.org' }, formError = null } = {}) {
  const filters = [];
  return {
    filters,
    from(table) {
      const q = {
        select: () => q,
        eq: (column, value) => { filters.push([table, column, value]); return q; },
        maybeSingle: async () => ({ data: tenant, error: null }),
        then: resolve => resolve(formError ? { data: null, error: formError } : { data: forms, error: null }),
      };
      return q;
    },
  };
}

test('context loader scopes forms to tenant, event, booking prefill, event link and active', async () => {
  const client = fakeClient({ forms: [{ slug: 'dietary-access' }] });
  const result = await loadBookingFormLinkContext(client, { tenantId: 't', eventId: 'e' });
  assert.deepEqual([...result.formSlugs], ['dietary-access']);
  assert.equal(result.tenantSlug, 'gfi');
  assert.equal(result.customDomain, 'graduatefutures.org');
  const formFilters = client.filters.filter(([table]) => table === 'form').map(([, c, v]) => `${c}=${v}`);
  assert.deepEqual(formFilters.sort(), ['is_active=true', 'is_event_related=true', 'prefill_source=booking', 'related_event_id=e', 'tenant_id=t']);
});

test('context loader failure yields an empty context instead of blocking delivery', async () => {
  const result = await loadBookingFormLinkContext(fakeClient({ formError: { message: 'boom' } }), { tenantId: 't', eventId: 'e' });
  assert.equal(result.formSlugs.size, 0);
});

// Funnel confirmations render through the shared confirmation renderer and
// journal the composed envelope before sending: the stored snapshot (and so
// every resend of it) must carry the booking ID.
test('funnel confirmation snapshot carries the booking ID on booking-form links', async () => {
  const source = readFileSync(new URL('./eventConfirmationEmail.js', import.meta.url), 'utf8');
  const start = source.indexOf('export async function sendConfirmationEmailsFromTemplate(');
  const end = source.indexOf('\n}', start) + 2;
  const db = { from: () => { const q = { select: () => q, eq: () => q, in: () => q,
    single: async () => ({ data: { id: 'event', tenant_id: 'tenant', is_online: true, is_complex: false } }) }; return q; } };
  const dependencies = { supabase: db, isSampleSubject: async () => false, sendEmail: async () => ({ success: true }),
    fetchTrainingAgendaData: async () => null, personaliseEmailZoomTargets: async () => {},
    createEventEmailZoomResolver: () => ({}), buildSessionScheduleHtml: () => '', buildIcsAttachment: () => null,
    buildInboxDelivery: async () => ({}), resolveEventEmailSurvey: async (_db, c) => c,
    replacePlaceholders, applyAgendaPlaceholders: s => s, parseCcField: () => [], formatBodyAsHtml,
    buildConfirmationQrHtml: async () => '', sendTrackedEventEmail: async (_db, _c, payload, send) => send(payload),
    loadBookingFormLinkContext: async (_client, scope) => {
      assert.deepEqual(scope, { tenantId: 'tenant', eventId: 'event' });
      return context;
    },
    addBookingIdToFormLinks };
  const render = new Function(...Object.keys(dependencies),
    `${source.slice(start, end).replace('export ', '')};return sendConfirmationEmailsFromTemplate;`)(...Object.values(dependencies));

  const template = { id: 'template', email_type: 'booking_confirmation', subject: 'Confirmed',
    body: '<p><a href="https://www.graduatefutures.org/FormView?slug=dietary-access">Dietary form</a></p>' };
  const row = { id: '11111111-1111-1111-1111-111111111111', receipt_token: '22222222-2222-2222-2222-222222222222',
    event_id: 'event', booking_id: 'funnel-booking', booking: { id: 'funnel-booking', attendee_email: 'a@example.test' }, template };
  let state = 'pending', stored;
  const funnelDb = {
    from: () => { const q = { select: () => q, eq: () => q, order: () => q, then: r => r({ data: [] }) }; return q; },
    rpc: async (_name, args) => {
      if (args.p_action === 'read') return { data: { status: state === 'pending' ? 'retry' : 'delivered', jobs: state === 'pending' ? [row] : [] } };
      if (args.p_action === 'begin') { stored = args.p_payload; state = 'writing'; return { data: { status: 'send', payload: stored } }; }
      state = 'delivered'; return { data: { saved: true } };
    },
  };
  const sent = [];
  await deliverFunnelConfirmations({ db: funnelDb, job: { tenant_id: 'tenant', order_id: 'o', lease_token: 'l' }, render,
    send: async payload => { sent.push(payload); return { success: true, messageId: 'm' }; } });
  assert.match(stored.html, /FormView\?slug=dietary-access&booking_id=funnel-booking"/);
  assert.equal(sent.length, 1);
  assert.match(sent[0].html, /booking_id=funnel-booking/);
});
