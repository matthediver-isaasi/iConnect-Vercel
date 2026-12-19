import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  listMobileEvents,
  getMobileEventDetail,
} from './mobileEventsService.js';

const T = randomUUID();
const M1 = randomUUID();
const R1 = randomUUID();
const G1 = randomUUID();
const G2 = randomUUID();
const E_SIMPLE = randomUUID();
const E_TRAINING = randomUUID();
const E_GROUP_PRIVATE = randomUUID();
const E_GROUP_OTHER = randomUUID();
const E_COMPLEX = randomUUID();
const TC1 = randomUUID();
const TRACK1 = randomUUID();
const SESS1 = randomUUID();

function createMockDb(tables = {}, rpcImpl = null) {
  const store = {
    event: [],
    complex_event: [],
    complex_event_ticket_class: [],
    complex_event_track: [],
    complex_event_session: [],
    event_agenda_item: [],
    booking: [],
    complex_event_booking: [],
    member_group: [],
    organization: [],
    voucher: [],
    event_waiting_registration: [],
    system_settings: [],
    ...tables,
  };

  function makeQuery(table) {
    const filters = [];
    let orderCol = null;
    let asc = true;
    const q = {
      select() { return q; },
      eq(col, val) { filters.push((r) => r[col] === val); return q; },
      in(col, vals) { filters.push((r) => vals.includes(r[col])); return q; },
      ilike(col, val) {
        const target = String(val || '').toLowerCase();
        filters.push((r) => String(r[col] || '').toLowerCase() === target);
        return q;
      },
      or() { return q; },
      order(col, opts = {}) { orderCol = col; asc = opts.ascending !== false; return q; },
      limit(n) { q._limit = n; return q; },
      async maybeSingle() {
        const rows = exec();
        return { data: rows[0] ?? null, error: null };
      },
      then(resolve, reject) {
        return Promise.resolve({ data: exec(), error: null }).then(resolve, reject);
      },
    };
    function exec() {
      let rows = (store[table] || []).filter((r) => filters.every((f) => f(r)));
      if (orderCol) {
        rows = [...rows].sort((a, b) => {
          const av = a[orderCol] ?? '';
          const bv = b[orderCol] ?? '';
          return asc ? String(av).localeCompare(String(bv)) : String(bv).localeCompare(String(av));
        });
      }
      if (q._limit != null) rows = rows.slice(0, q._limit);
      return rows;
    }
    return q;
  }

  return {
    from(table) { return makeQuery(table); },
    async rpc(name, args) {
      if (rpcImpl) return rpcImpl(name, args);
      if (name === 'event_funnel_resolve_entry') {
        return { data: { active: false, outcome: 'normal', reason: 'no_match' }, error: null };
      }
      if (name === 'event_funnel_readiness') {
        return { data: { version: 1, purchasing: true }, error: null };
      }
      return { data: null, error: null };
    },
  };
}

function makeViewer(overrides = {}) {
  return {
    tenantId: T,
    userId: M1,
    memberId: M1,
    memberRecord: {
      id: M1,
      first_name: 'Jane',
      last_name: 'Doe',
      email: 'jane@example.org',
      job_title: 'Director',
      mobile: '+44 7700 900000',
      organization_id: null,
      supplied_organization_name: 'Acme Health',
    },
    email: 'jane@example.org',
    roleId: R1,
    isPrivileged: false,
    isTenantUser: false,
    memberGroupIds: [G1],
    organizationTypes: [],
    ...overrides,
  };
}

test('listMobileEvents bundles simple, training, complex, and member-own group events while hiding other groups private events', async () => {
  const now = new Date('2026-12-19T12:00:00.000Z');
  const db = createMockDb({
    member_group: [
      { id: G1, tenant_id: T, name: 'Clinical Leaders' },
      { id: G2, tenant_id: T, name: 'Secret Committee' },
    ],
    event: [
      {
        id: E_SIMPLE, tenant_id: T, title: 'Autumn Webinar', slug: 'autumn-webinar', summary: 'Live Q&A',
        start_date: '2027-01-15T10:00:00.000Z', end_date: '2027-01-15T11:30:00.000Z',
        status: 'published', event_state: 'active', is_complex: false, is_training: false, is_online: true,
        pricing_config: { ticket_classes: [{ id: 't1', name: 'Member', price: 0, is_free: true, currency: 'GBP' }] },
      },
      {
        id: E_TRAINING, tenant_id: T, title: 'Radiation Safety Course', slug: 'radiation-safety', summary: '2-day course',
        start_date: '2027-02-10T09:00:00.000Z', end_date: '2027-02-11T17:00:00.000Z',
        status: 'published', event_state: 'active', is_complex: false, is_training: true,
        pricing_config: { ticket_classes: [{ id: 't2', name: 'Standard', price: 150, currency: 'GBP' }] },
      },
      {
        id: E_GROUP_PRIVATE, tenant_id: T, title: 'Clinical Leaders Meetup', slug: 'cl-meetup', summary: 'Group only',
        start_date: '2027-01-20T14:00:00.000Z', end_date: '2027-01-20T16:00:00.000Z',
        status: 'published', event_state: 'active', is_complex: false, is_training: false,
        member_group_id: G1, group_event_public: false,
        pricing_config: { ticket_classes: [{ id: 't3', name: 'Group', price: 0, is_free: true, currency: 'GBP' }] },
      },
      {
        id: E_GROUP_OTHER, tenant_id: T, title: 'Secret Committee Only', slug: 'secret', summary: 'Hidden',
        start_date: '2027-01-25T14:00:00.000Z', end_date: '2027-01-25T16:00:00.000Z',
        status: 'published', event_state: 'active', is_complex: false, is_training: false,
        member_group_id: G2, group_event_public: false,
        pricing_config: { ticket_classes: [] },
      },
    ],
    event_agenda_item: [
      { event_id: E_TRAINING, tenant_id: T, start_date: '2027-02-10', end_date: '2027-02-10', start_time: '09:00', item_type: 'workshop', sort_order: 1 },
    ],
    complex_event: [
      {
        id: E_COMPLEX, tenant_id: T, title: 'Annual Congress 2027', slug: 'congress-2027', summary: '3-day conference',
        start_date: '2027-03-01T08:00:00.000Z', end_date: '2027-03-03T18:00:00.000Z',
        status: 'published', event_state: 'active',
      },
    ],
    complex_event_ticket_class: [
      { id: TC1, complex_event_id: E_COMPLEX, tenant_id: T, price: 299, currency: 'GBP', is_free: false, is_public: true },
    ],
    complex_event_track: [{ id: TRACK1, complex_event_id: E_COMPLEX, tenant_id: T }],
    complex_event_session: [{ id: SESS1, complex_event_id: E_COMPLEX, tenant_id: T, start_time: '2027-03-01T09:00:00.000Z' }],
    booking: [
      { id: randomUUID(), tenant_id: T, event_id: E_SIMPLE, attendee_email: 'jane@example.org', status: 'confirmed' },
    ],
  });

  const res = await listMobileEvents(db, makeViewer(), { timeframe: 'upcoming' }, { now });
  assert.equal(res.pagination.total, 4);
  const ids = res.items.map((i) => i.id);
  assert.ok(ids.includes(E_SIMPLE));
  assert.ok(ids.includes(E_TRAINING));
  assert.ok(ids.includes(E_GROUP_PRIVATE));
  assert.ok(ids.includes(E_COMPLEX));
  assert.ok(!ids.includes(E_GROUP_OTHER), 'non-member private group event must be excluded');

  const simple = res.items.find((i) => i.id === E_SIMPLE);
  assert.equal(simple.eventKind, 'simple');
  assert.equal(simple.alreadyRegistered, true);
  assert.equal(simple.isFree, true);

  const training = res.items.find((i) => i.id === E_TRAINING);
  assert.equal(training.eventKind, 'training');
  assert.equal(training.trainingAgendaSummary.length, 1);

  const complex = res.items.find((i) => i.id === E_COMPLEX);
  assert.equal(complex.eventKind, 'complex');
  assert.equal(complex.cheapestPrice, 299);
  assert.equal(complex.trackCount, 1);
  assert.equal(complex.sessionCount, 1);
});

test('getMobileEventDetail returns full tickets, funnel routing, prefill, vouchers, and consent for complex events', async () => {
  const FUNNEL_VERSION = randomUUID();
  const db = createMockDb({
    complex_event: [
      {
        id: E_COMPLEX, tenant_id: T, title: 'Annual Congress 2027', slug: 'congress-2027',
        summary: '3-day conference', description: '<p>Full details</p>',
        start_date: '2027-03-01T08:00:00.000Z', end_date: '2027-03-03T18:00:00.000Z',
        status: 'published', event_state: 'active', allow_public_invoice_po: true, members_can_register_others: true,
      },
    ],
    complex_event_ticket_class: [
      {
        id: TC1, complex_event_id: E_COMPLEX, tenant_id: T, name: 'Full Pass', price: 299, currency: 'GBP',
        is_free: false, is_public: true, all_tracks: true, all_days: true, display_order: 1,
      },
    ],
    complex_event_track: [{ id: TRACK1, complex_event_id: E_COMPLEX, tenant_id: T, name: 'Main Hall', colour: '#123456', display_order: 1 }],
    complex_event_session: [{ id: SESS1, complex_event_id: E_COMPLEX, tenant_id: T, title: 'Keynote', complex_event_track_id: TRACK1, location: 'Hall A', start_time: '2027-03-01T09:00:00.000Z' }],
    voucher: [
      { id: randomUUID(), tenant_id: T, member_id: M1, code: 'VOUCH50', description: 'Member Credit', value: 50, currency: 'GBP', funding_source: 'standard', status: 'active' },
    ],
    system_settings: [
      { tenant_id: T, setting_key: 'event_code_of_conduct_enabled', setting_value: 'true' },
      { tenant_id: T, setting_key: 'event_code_of_conduct_version', setting_value: 'v2' },
      { tenant_id: T, setting_key: 'event_code_of_conduct_text', setting_value: 'Be respectful.' },
    ],
  }, async (name) => {
    if (name === 'event_funnel_resolve_entry') {
      return { data: { active: true, routing: 'event', versionId: FUNNEL_VERSION, sourceNodeId: 'node-1' }, error: null };
    }
    return { data: null, error: null };
  });

  const detail = await getMobileEventDetail(db, makeViewer(), { eventKind: 'complex', id: E_COMPLEX });
  assert.equal(detail.event.eventKind, 'complex');
  assert.equal(detail.event.registrationMode, 'funnel');
  assert.equal(detail.funnel.routed, true);
  assert.equal(detail.funnel.versionId, FUNNEL_VERSION);
  assert.equal(detail.tickets.length, 1);
  assert.equal(detail.tickets[0].routesToFunnel, true);
  assert.equal(detail.tracks.length, 1);
  assert.equal(detail.sessions.length, 1);
  assert.equal(detail.prefill.firstName, 'Jane');
  assert.equal(detail.prefill.organizationName, 'Acme Health');
  assert.equal(detail.credits.voucherCount, 1);
  assert.equal(detail.credits.vouchers[0].remainingAmount, 50);
  assert.equal(detail.credits.trainingFund, null);
  assert.equal(detail.consent.required, true);
  assert.equal(detail.consent.version, 'v2');
});

test('getMobileEventDetail returns organization trainingFund balance when eligible and hides balance when role or policy forbids it', async () => {
  const ORG1 = randomUUID();
  const R_OTHER = randomUUID();
  const baseEvent = {
    id: E_SIMPLE, tenant_id: T, title: 'Autumn Webinar', slug: 'autumn-webinar',
    summary: 'Live Q&A', description: '<p>Details</p>',
    start_date: '2027-01-15T10:00:00.000Z', end_date: '2027-01-15T11:30:00.000Z',
    status: 'published', event_state: 'active', is_complex: false, is_training: false,
    pricing_config: { ticket_classes: [{ id: 't1', name: 'Member', price: 100, currency: 'GBP' }] },
  };
  const viewerWithOrg = makeViewer({
    memberRecord: {
      id: M1, first_name: 'Jane', last_name: 'Doe', email: 'jane@example.org',
      organization_id: ORG1,
    },
  });

  // 1. Eligible organisation with positive balance
  const dbOk = createMockDb({
    event: [baseEvent],
    organization: [{ id: ORG1, tenant_id: T, name: 'Acme Health Ltd', directory_name: 'Acme Health', training_fund_balance: 500, training_fund_allowed_role_ids: [R1] }],
  });
  const okDetail = await getMobileEventDetail(dbOk, viewerWithOrg, { eventKind: 'simple', id: E_SIMPLE });
  assert.deepEqual(okDetail.credits.trainingFund, {
    available: true,
    remainingBalance: 500,
    currency: 'GBP',
    organizationId: ORG1,
    organizationName: 'Acme Health',
  });

  // 2. Role not permitted -> available: false, remainingBalance: 0
  const dbForbiddenRole = createMockDb({
    event: [baseEvent],
    organization: [{ id: ORG1, tenant_id: T, name: 'Acme Health Ltd', directory_name: null, training_fund_balance: 500, training_fund_allowed_role_ids: [R_OTHER] }],
  });
  const forbiddenDetail = await getMobileEventDetail(dbForbiddenRole, viewerWithOrg, { eventKind: 'simple', id: E_SIMPLE });
  assert.deepEqual(forbiddenDetail.credits.trainingFund, {
    available: false,
    remainingBalance: 0,
    currency: 'GBP',
    organizationId: ORG1,
    organizationName: 'Acme Health Ltd',
  });

  // 3. Tenant policy disables training fund payments -> available: false, remainingBalance: 0
  const dbPolicyOff = createMockDb({
    event: [baseEvent],
    organization: [{ id: ORG1, tenant_id: T, name: 'Acme Health', directory_name: null, training_fund_balance: 500, training_fund_allowed_role_ids: [] }],
    system_settings: [{ tenant_id: T, setting_key: 'event_allow_training_fund_payment', setting_value: 'false' }],
  });
  const policyOffDetail = await getMobileEventDetail(dbPolicyOff, viewerWithOrg, { eventKind: 'simple', id: E_SIMPLE });
  assert.equal(policyOffDetail.credits.trainingFund.available, false);
  assert.equal(policyOffDetail.credits.trainingFund.remainingBalance, 0);
});
