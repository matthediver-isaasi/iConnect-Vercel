import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ZOOM_WEBINARS_PLUS_REQUIRED_SCOPES,
  isWebinarsPlusWebinar,
  safeZoomWebinarsPlusUrl,
  personalisedZoomWebinarsPlusUrl,
  probeZoomWebinarsPlusCapabilities,
  createZoomWebinarsPlusEvent,
  updateZoomWebinarsPlusEvent,
  cancelOrDeleteZoomWebinarsPlusEvent,
  listZoomWebinarsPlusTickets,
  registerZoomWebinarsPlusAttendee,
  cancelZoomWebinarsPlusAttendee,
  fetchZoomWebinarsPlusAttendance,
} from './zoomWebinarsPlus.js';
import { safeZoomAttendeeUrl } from './zoomRegistration.js';
import { personalisedZoomUrl, createEventEmailZoomResolver } from './eventEmailZoomLinks.js';
import { cancelZoomRegistrant } from './zoomClient.js';
import { registerBookingAgendaZoom, cancelBookingAgendaZoom } from './bookingAgendaZoom.js';
import webinarsIndexHandler from '../_routes/zoom/webinars/index.js';
import webinarByIdHandler from '../_routes/zoom/webinars/[id]/index.js';
import hubsHandler from '../_routes/zoom/hubs.js';

function jsonRes(body, status = 200) {
  const text = body === null ? '' : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() { return text; },
    async json() { return body; },
  };
}

function mockRes() {
  const state = { statusCode: 200, body: null, headers: {} };
  return {
    state,
    setHeader(k, v) { state.headers[k] = v; },
    status(code) { state.statusCode = code; return this; },
    json(payload) { state.body = payload; return this; },
    end() { return this; },
  };
}

test('URL safety accepts Zoom Webinars Plus attendee links and rejects host/non-Zoom links', () => {
  assert.equal(
    safeZoomWebinarsPlusUrl('https://events.zoom.us/ejl/abc123token'),
    'https://events.zoom.us/ejl/abc123token',
  );
  assert.equal(
    safeZoomAttendeeUrl('https://events.zoom.us/ev/AbCdEf123'),
    'https://events.zoom.us/ev/AbCdEf123',
  );
  assert.equal(
    personalisedZoomUrl('https://events.zoom.us/ejl/unique-ticket-join-link'),
    'https://events.zoom.us/ejl/unique-ticket-join-link',
  );
  // Reject general event URL for personalised email join link
  assert.equal(personalisedZoomWebinarsPlusUrl('https://events.zoom.us/ev/general-event'), null);
  assert.equal(personalisedZoomUrl('https://events.zoom.us/ev/general-event'), null);
  // Reject host zak tokens and non-Zoom domains
  assert.equal(safeZoomWebinarsPlusUrl('https://events.zoom.us/ejl/abc?zak=hostsecret'), null);
  assert.equal(safeZoomAttendeeUrl('https://evil.example.com/ejl/abc'), null);
  // Preserve classic personalised Zoom webinar links
  assert.equal(
    personalisedZoomUrl('https://us06web.zoom.us/w/81234567890?tk=abc123'),
    'https://us06web.zoom.us/w/81234567890?tk=abc123',
  );
});

test('probeZoomWebinarsPlusCapabilities reports active hubs and gracefully detects missing scopes', async () => {
  const ready = await probeZoomWebinarsPlusCapabilities('tok', {
    fetchZoom: async (url) => {
      assert.match(url, /\/v2\/zoom_events\/hubs$/);
      return jsonRes({
        hubs: [
          { hub_id: 'hub_1', name: 'BNMS Main Hub', hub_active: true },
          { hub_id: 'hub_inactive', name: 'Archived Hub', hub_active: false },
        ],
      });
    },
  });
  assert.equal(ready.supported, true);
  assert.equal(ready.hubs_count, 1);
  assert.equal(ready.hubs[0].hub_id, 'hub_1');
  assert.deepEqual(ready.missing_scopes, []);

  const missing = await probeZoomWebinarsPlusCapabilities('tok', {
    fetchZoom: async () => jsonRes({
      code: 4711,
      message: 'Invalid access token, does not contain scopes: [zoom_events_hubs:read, zoom_events_basic:write].',
    }, 400),
  });
  assert.equal(missing.supported, false);
  assert.equal(missing.hubs_count, 0);
  assert.deepEqual(missing.missing_scopes, ['zoom_events_hubs:read', 'zoom_events_basic:write']);
  assert.deepEqual(missing.required_scopes, ZOOM_WEBINARS_PLUS_REQUIRED_SCOPES);
});

test('createZoomWebinarsPlusEvent creates SIMPLE_EVENT webinar, free ticket type, publishes, and captures session webinar_id', async () => {
  const calls = [];
  const fetchZoom = async (url, opts = {}) => {
    calls.push({ method: opts.method || 'GET', url, body: opts.body ? JSON.parse(opts.body) : null });
    if (url.endsWith('/zoom_events/events') && opts.method === 'POST') {
      return jsonRes({ event_id: 'evt_wp_1', status: 'DRAFT', event_url: 'https://events.zoom.us/ev/evt_wp_1' }, 201);
    }
    if (url.endsWith('/zoom_events/events/evt_wp_1/ticket_types') && opts.method === 'GET') {
      return jsonRes({ ticket_types: [] });
    }
    if (url.endsWith('/zoom_events/events/evt_wp_1/ticket_types') && opts.method === 'POST') {
      return jsonRes({ ticket_type_id: 'tt_free_1' }, 201);
    }
    if (url.endsWith('/zoom_events/events/evt_wp_1/event_actions') && opts.method === 'POST') {
      return jsonRes({ event_id: 'evt_wp_1', status: 'PUBLISHED' });
    }
    if (url.endsWith('/zoom_events/events/evt_wp_1') && opts.method === 'GET') {
      return jsonRes({ event_id: 'evt_wp_1', status: 'PUBLISHED', event_url: 'https://events.zoom.us/ev/evt_wp_1' });
    }
    if (url.endsWith('/zoom_events/events/evt_wp_1/sessions') && opts.method === 'GET') {
      return jsonRes({ sessions: [{ session_id: 'sess_1', type: 2, webinar_id: 98765432100 }] });
    }
    throw new Error(`Unexpected call: ${opts.method} ${url}`);
  };

  const created = await createZoomWebinarsPlusEvent('tok', {
    hubId: 'hub_1',
    topic: 'BNMS Annual Symposium',
    description: '<p>Keynote <b>webinar</b></p>',
    startTimeUtc: '2027-06-15T10:00:00.000Z',
    durationMinutes: 90,
    timezone: 'Europe/London',
  }, { fetchZoom });

  assert.equal(created.eventId, 'evt_wp_1');
  assert.equal(created.hubId, 'hub_1');
  assert.equal(created.ticketTypeId, 'tt_free_1');
  assert.equal(created.status, 'PUBLISHED');
  assert.equal(created.numericWebinarId, '98765432100');
  assert.equal(created.eventUrl, 'https://events.zoom.us/ev/evt_wp_1');

  const createCall = calls[0];
  assert.equal(createCall.body.event_type, 'SIMPLE_EVENT');
  assert.equal(createCall.body.meeting_type, 'WEBINAR');
  assert.equal(createCall.body.attendance_type, 'virtual');
  assert.equal(createCall.body.hub_id, 'hub_1');
  assert.equal(createCall.body.description, 'Keynote webinar');
  assert.equal(createCall.body.end_time, '2027-06-15T11:30:00.000Z');
});

test('registerZoomWebinarsPlusAttendee is idempotent, handles retry re-read, and cancelZoomWebinarsPlusAttendee revokes ticket', async () => {
  const tickets = new Map();
  let postCount = 0;

  const fetchZoom = async (url, opts = {}) => {
    if (url.includes('/tickets') && opts.method === 'POST') {
      postCount++;
      return jsonRes({
        tickets: [{
          ticket_id: 'tkt_1',
          email: 'member@bnms.org.uk',
          event_join_link: 'https://events.zoom.us/ejl/member-unique-1',
        }],
        errors: [],
      }, 201);
    }
    if (url.includes('/tickets?') && opts.method === 'GET') {
      return jsonRes({
        tickets: [{
          ticket_id: 'tkt_1',
          email: 'member@bnms.org.uk',
          first_name: 'Alice',
          last_name: 'Smith',
          event_join_link: 'https://events.zoom.us/ejl/member-unique-1',
        }],
        next_page_token: '',
      });
    }
    if (url.endsWith('/tickets/tkt_1') && opts.method === 'DELETE') {
      return jsonRes(null, 204);
    }
    throw new Error(`Unexpected call: ${opts.method} ${url}`);
  };

  const first = await registerZoomWebinarsPlusAttendee('tok', 'evt_wp_1', 'tt_free_1', {
    email: 'Member@BNMS.org.uk',
    first_name: 'Alice',
    last_name: 'Smith',
  }, tickets, { fetchZoom });
  assert.equal(first.success, true);
  assert.equal(first.outcome, 'new');
  assert.equal(first.join_url, 'https://events.zoom.us/ejl/member-unique-1');
  assert.equal(postCount, 1);

  // Second registration for same email hits cache and does not re-POST
  const second = await registerZoomWebinarsPlusAttendee('tok', 'evt_wp_1', 'tt_free_1', {
    email: 'member@bnms.org.uk',
    first_name: 'Alice',
    last_name: 'Smith',
  }, tickets, { fetchZoom });
  assert.equal(second.success, true);
  assert.equal(second.already_registered, true);
  assert.equal(second.outcome, 'existing');
  assert.equal(postCount, 1);

  const cancelled = await cancelZoomWebinarsPlusAttendee('tok', 'evt_wp_1', 'member@bnms.org.uk', { fetchZoom });
  assert.equal(cancelled, true);
});

test('createEventEmailZoomResolver resolves Webinars Plus personalised join link and fails closed when unregistered', async () => {
  const mockDb = {
    from() {
      return {
        select() { return this; },
        eq() { return this; },
        async maybeSingle() {
          return {
            data: {
              id: 'w_1',
              webinar_mode: 'webinars_plus',
              zoom_events_event_id: 'evt_wp_1',
              zoom_webinar_id: '98765432100',
            },
            error: null,
          };
        },
      };
    },
  };

  const ticketMap = new Map([
    ['registered@bnms.org.uk', {
      ticket_id: 'tkt_1',
      email: 'registered@bnms.org.uk',
      join_url: 'https://events.zoom.us/ejl/personal-link-99',
    }],
  ]);

  const resolverOk = createEventEmailZoomResolver(mockDb, 'tenant_1', 'registered@bnms.org.uk', {
    getToken: async () => 'tok',
    listWebinarsPlusTickets: async () => ticketMap,
  });
  const link = await resolverOk({ zoom_webinar_id: 'w_1' });
  assert.equal(link, 'https://events.zoom.us/ejl/personal-link-99');

  const resolverMissing = createEventEmailZoomResolver(mockDb, 'tenant_1', 'unregistered@bnms.org.uk', {
    getToken: async () => 'tok',
    listWebinarsPlusTickets: async () => ticketMap,
  });
  await assert.rejects(
    () => resolverMissing({ zoom_webinar_id: 'w_1' }),
    /No unique approved personalised Zoom Webinars Plus link/,
  );
});

test('fetchZoomWebinarsPlusAttendance maps session attendance minutes to seconds and skips non-attendees', async () => {
  const fetchZoom = async (url) => {
    if (url.endsWith('/sessions')) {
      return jsonRes({ sessions: [{ session_id: 'sess_1', type: 2, webinar_id: 98765432100 }] });
    }
    if (url.includes('/reports/sessions/sess_1/attendance')) {
      return jsonRes({
        attendees: [
          {
            email: 'Alice@BNMS.org.uk',
            display_name: 'Dr Alice Smith',
            session_attendance: true,
            start_time: '2027-06-15T10:01:00Z',
            end_time: '2027-06-15T10:46:00Z',
            duration_spent_in_session: 45,
            tickets: [{ ticket_id: 'tkt_1' }],
          },
          {
            email: 'noshow@bnms.org.uk',
            display_name: 'No Show',
            session_attendance: false,
            duration_spent_in_session: 0,
          },
        ],
        next_page_token: '',
      });
    }
    throw new Error(`Unexpected url: ${url}`);
  };

  const { participants, error } = await fetchZoomWebinarsPlusAttendance('tok', 'evt_wp_1', { fetchZoom });
  assert.equal(error, null);
  assert.equal(participants.length, 1);
  assert.equal(participants[0].user_email, 'alice@bnms.org.uk');
  assert.equal(participants[0].duration, 2700);
  assert.equal(participants[0].registrant_id, 'tkt_1');
});

test('hubs endpoint enforces admin access and webinars handler preserves classic standard creation + supports webinars_plus', async () => {
  // Non-admin blocked on /api/zoom/hubs
  const resForbidden = mockRes();
  await hubsHandler(
    { method: 'GET', headers: {} },
    resForbidden,
    {
      getTenantContext: async () => ({ isAuthenticated: true, tenantId: 't_1' }),
      hasAdminAccess: async () => false,
    },
  );
  assert.equal(resForbidden.state.statusCode, 403);

  // Classic standard webinar POST still calls /v2/users/me/webinars without Webinars Plus fields
  let classicUrl = null;
  let insertedClassicRow = null;
  const mockDb = {
    from() {
      return {
        insert(row) {
          insertedClassicRow = row;
          return {
            select() {
              return {
                async single() { return { data: { id: 'w_std_1', ...row }, error: null }; },
              };
            },
          };
        },
      };
    },
  };
  const resClassic = mockRes();
  await webinarsIndexHandler(
    {
      method: 'POST',
      headers: {},
      body: {
        topic: 'Classic Webinar',
        start_time: '2027-07-01T14:00:00',
        duration_minutes: 60,
        timezone: 'Europe/London',
        registration_required: true,
      },
    },
    resClassic,
    {
      db: mockDb,
      tenantFor: async () => 't_1',
      tokenFor: async () => 'tok',
      fetchZoom: async (url) => {
        classicUrl = url;
        return jsonRes({ id: 123456789, host_id: 'h_1', join_url: 'https://zoom.us/w/123456789' });
      },
    },
  );
  assert.equal(resClassic.state.statusCode, 200);
  assert.equal(classicUrl, 'https://api.zoom.us/v2/users/me/webinars');
  assert.equal(insertedClassicRow.webinar_mode, undefined);

  // Webinars Plus PATCH routes to /v2/zoom_events/events/{eventId}
  let patchedUrl = null;
  const resPatch = mockRes();
  await webinarByIdHandler(
    {
      method: 'PATCH',
      headers: {},
      query: { id: 'w_wp_1' },
      body: { topic: 'Updated Webinars Plus Topic' },
    },
    resPatch,
    {
      db: {
        from() {
          return {
            select() { return this; },
            eq() { return this; },
            async single() {
              return {
                data: {
                  id: 'w_wp_1',
                  webinar_mode: 'webinars_plus',
                  zoom_events_event_id: 'evt_wp_1',
                  start_time: '2027-07-01T14:00:00.000Z',
                  duration_minutes: 60,
                  timezone: 'Europe/London',
                },
                error: null,
              };
            },
            update(vals) {
              return {
                eq() { return this; },
                select() {
                  return {
                    async single() { return { data: { id: 'w_wp_1', ...vals }, error: null }; },
                  };
                },
              };
            },
          };
        },
      },
      tenantFor: async () => 't_1',
      tokenFor: async () => 'tok',
      fetchZoom: async (url, opts) => {
        patchedUrl = `${opts.method} ${url}`;
        return jsonRes({ event_id: 'evt_wp_1' });
      },
    },
  );
  assert.equal(resPatch.state.statusCode, 200);
  assert.equal(patchedUrl, 'PATCH https://api.zoom.us/v2/zoom_events/events/evt_wp_1');
  assert.equal(isWebinarsPlusWebinar({ webinar_mode: 'webinars_plus' }), true);
  assert.equal(isWebinarsPlusWebinar({ webinar_mode: 'standard' }), false);
});

test('updateZoomWebinarsPlusEvent and cancelOrDeleteZoomWebinarsPlusEvent fallback from cancel to delete on drafts', async () => {
  const seen = [];
  const fetchZoom = async (url, opts) => {
    seen.push(`${opts.method} ${url}`);
    if (url.endsWith('/event_actions')) {
      return jsonRes({ message: 'Draft event cannot be cancelled' }, 400);
    }
    return jsonRes(null, 204);
  };
  await updateZoomWebinarsPlusEvent('tok', 'evt_draft', { topic: 'Draft New' }, { fetchZoom });
  const ok = await cancelOrDeleteZoomWebinarsPlusEvent('tok', 'evt_draft', {}, { fetchZoom });
  assert.equal(ok, true);
  assert.deepEqual(seen, [
    'PATCH https://api.zoom.us/v2/zoom_events/events/evt_draft',
    'POST https://api.zoom.us/v2/zoom_events/events/evt_draft/event_actions',
    'DELETE https://api.zoom.us/v2/zoom_events/events/evt_draft',
  ]);
});

test('cancelZoomRegistrant routes Webinars Plus webinars to ticket deletion and classic webinars to registrant status', async () => {
  const wpCalls = [];
  const wpOk = await cancelZoomRegistrant(
    'tenant_1',
    null,
    'member@bnms.org.uk',
    { webinar_mode: 'webinars_plus', zoom_events_event_id: 'evt_wp_99' },
    {
      getZoomAccessTokenForTenant: async () => 'tok',
      fetchZoom: async (url, opts = {}) => {
        wpCalls.push(`${opts.method || 'GET'} ${url}`);
        if (url.includes('/zoom_events/events/evt_wp_99/tickets?')) {
          return jsonRes({
            tickets: [{ ticket_id: 'tkt_99', email: 'member@bnms.org.uk' }],
            next_page_token: '',
          });
        }
        if (url.endsWith('/zoom_events/events/evt_wp_99/tickets/tkt_99') && opts.method === 'DELETE') {
          return jsonRes(null, 204);
        }
        throw new Error(`Unexpected WP call: ${opts.method} ${url}`);
      },
    },
  );
  assert.equal(wpOk, true);
  assert.equal(wpCalls.length, 2);
  assert.match(wpCalls[1], /^DELETE https:\/\/api\.zoom\.us\/v2\/zoom_events\/events\/evt_wp_99\/tickets\/tkt_99$/);

  const classicCalls = [];
  const classicOk = await cancelZoomRegistrant(
    'tenant_1',
    '888777666',
    'member@bnms.org.uk',
    { webinar_mode: 'standard', zoom_webinar_id: '888777666' },
    {
      getZoomAccessTokenForTenant: async () => 'tok',
      fetchZoom: async (url, opts = {}) => {
        classicCalls.push(`${opts.method || 'GET'} ${url}`);
        if (url.includes('/webinars/888777666/registrants?')) {
          return jsonRes({ registrants: [{ id: 'reg_1', email: 'member@bnms.org.uk' }], next_page_token: '' });
        }
        if (url.endsWith('/webinars/888777666/registrants/status') && opts.method === 'PUT') {
          return jsonRes(null, 204);
        }
        throw new Error(`Unexpected classic call: ${opts.method} ${url}`);
      },
    },
  );
  assert.equal(classicOk, true);
  assert.equal(classicCalls.length, 2);
  assert.equal(classicCalls[1], 'PUT https://api.zoom.us/v2/webinars/888777666/registrants/status');
});

test('bookingAgendaZoom registers and cancels Webinars Plus agenda targets via Zoom Events tickets', async () => {
  const stored = [];
  let cancelledEmail = null;
  const mockDb = {
    from(table) {
      return {
        select() { return this; },
        eq() { return this; },
        in() { return this; },
        is() { return this; },
        order() { return this; },
        range() {
          if (table === 'event_agenda_item') {
            return Promise.resolve({ data: [{ id: 'ag_1', zoom_webinar_id: 'w_wp_1', zoom_meeting_id: null }], error: null });
          }
          if (table === 'booking') {
            return Promise.resolve({ data: [], error: null });
          }
          return Promise.resolve({ data: [], error: null });
        },
        then(resolve) {
          if (table === 'zoom_webinar') {
            return Promise.resolve({
              data: [{
                id: 'w_wp_1',
                webinar_mode: 'webinars_plus',
                zoom_events_event_id: 'evt_wp_ag_1',
                zoom_events_ticket_type_id: 'tt_ag_1',
              }],
              error: null,
            }).then(resolve);
          }
          return Promise.resolve({ data: [], error: null }).then(resolve);
        },
        upsert(rows) {
          stored.push(...rows);
          return Promise.resolve({ error: null });
        },
        update() { return this; },
      };
    },
  };

  const ticketRecords = new Map();
  const provider = {
    readWebinarsPlus: async (_tok, id) => ({
      registration_required: true,
      type: 'webinars_plus',
      numericId: id,
    }),
    listWebinarsPlus: async () => ticketRecords,
    registerWebinarsPlus: async (_tok, eventId, ticketTypeId, attendee, records) => {
      assert.equal(eventId, 'evt_wp_ag_1');
      assert.equal(ticketTypeId, 'tt_ag_1');
      const entry = { ticket_id: 'tkt_ag_1', email: attendee.email, status: 'approved', join_url: 'https://events.zoom.us/ejl/ag-1' };
      records.set(attendee.email, entry);
      return { success: true, outcome: 'new', ticket_id: 'tkt_ag_1', join_url: entry.join_url };
    },
    cancelWebinarsPlus: async (_tok, eventId, email) => {
      assert.equal(eventId, 'evt_wp_ag_1');
      cancelledEmail = email;
      return true;
    },
  };

  const event = { id: 'ev_1', tenant_id: 't_1' };
  const booking = {
    id: 'bk_1',
    tenant_id: 't_1',
    event_id: 'ev_1',
    status: 'confirmed',
    attendee_email: 'delegate@bnms.org.uk',
    attendee_first_name: 'Jane',
    attendee_last_name: 'Doe',
  };

  const regRes = await registerBookingAgendaZoom(mockDb, event, [booking], async () => 'tok', provider);
  assert.equal(regRes.length, 1);
  assert.equal(regRes[0].success, true);
  assert.equal(regRes[0].registrantStored, true);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].registrant_id, 'tkt_ag_1');
  assert.equal(stored[0].zoom_provider_id, 'evt_wp_ag_1');

  const cancelRes = await cancelBookingAgendaZoom(mockDb, event, [booking], async () => 'tok', provider);
  assert.equal(cancelRes.length, 1);
  assert.equal(cancelRes[0].success, true);
  assert.equal(cancelRes[0].outcome, 'cancelled');
  assert.equal(cancelledEmail, 'delegate@bnms.org.uk');
});

test('DELETE /api/zoom/webinars/[id] enforces admin access, cancels in Zoom, unlinks connected records, and marks cancelled', async () => {
  const makeRes = () => ({
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    end() { return this; },
  });

  // 1. Non-admin is rejected with 403 before any Zoom or DB call
  const deniedRes = makeRes();
  await webinarByIdHandler(
    { method: 'DELETE', query: { id: 'wb_1' } },
    deniedRes,
    {
      db: { from: () => assert.fail('Non-admin must not query DB') },
      tenantFor: async () => 't_1',
      contextFor: async () => ({ tenantId: 't_1' }),
      hasAdmin: async () => false,
      tokenFor: async () => assert.fail('Non-admin must not fetch Zoom token'),
    },
  );
  assert.equal(deniedRes.statusCode, 403);

  // 2. Admin deprovisions a Webinars Plus webinar: cancels in Zoom, unlinks event/session/schedule, marks cancelled
  const updates = [];
  const zoomCalls = [];
  const mockDb = {
    from(table) {
      return {
        select() {
          return {
            eq() { return this; },
            single: async () => ({
              data: { id: 'wb_1', tenant_id: 't_1', webinar_mode: 'webinars_plus', zoom_events_event_id: 'evt_wp_1', zoom_webinar_id: '999888' },
              error: null,
            }),
          };
        },
        update(values) {
          const filters = {};
          const chain = {
            eq(k, v) { filters[k] = v; return chain; },
            then(resolve) {
              updates.push({ table, values, filters });
              return Promise.resolve({ error: null }).then(resolve);
            },
          };
          return chain;
        },
      };
    },
  };

  const okRes = makeRes();
  await webinarByIdHandler(
    { method: 'DELETE', query: { id: 'wb_1', deleteFromZoom: 'true' } },
    okRes,
    {
      db: mockDb,
      tenantFor: async () => 't_1',
      contextFor: async () => ({ tenantId: 't_1' }),
      hasAdmin: async () => true,
      tokenFor: async () => 'tok',
      fetchZoom: async (url, opts = {}) => {
        zoomCalls.push(`${opts.method} ${url}`);
        return jsonRes(null, 204);
      },
    },
  );

  assert.equal(okRes.statusCode, 200);
  assert.deepEqual(okRes.body, { success: true, deprovisioned: true });
  assert.equal(zoomCalls.length, 1);
  assert.match(zoomCalls[0], /\/zoom_events\/events\/evt_wp_1\/event_actions$/);
  assert.deepEqual(
    updates.map(u => `${u.table}:${Object.keys(u.values).sort().join(',')}`),
    [
      'event:zoom_webinar_id',
      'complex_event_session:zoom_webinar_id',
      'event_schedule_day:zoom_webinar_id',
      'zoom_webinar:status,updated_at',
    ],
  );
  assert.equal(updates[3].values.status, 'cancelled');
});
