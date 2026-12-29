import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { readRequest, renderTerms, validateSettings } from '../../shared/launchWorkshop.js';
import { loadPublicWorkshop, loadWorkspaceWorkshop, manageWorkshop, submitWorkshopRequest } from './launchWorkshop.js';
import { createPlatformWorkshopHandler } from '../_routes/platform/launch-workshops.js';

const settings = {
  id: true, title: 'T', description: 'D', terms: 'Share {{venue_share}}% fee {{cancellation_fee}} within {{cancellation_days}} days',
  cancellation_notice_days: 7, cancellation_fee_minor: 150000, venue_share_percent: 50,
  notification_emails: ['team@example.test'], contact_email: 'hello@example.test', privacy_url: '', hold_days: 5, min_notice_days: 7, capacity: 1, revision: 1,
};
const terms = renderTerms(settings.terms, { venueShare: 50, noticeDays: 7, feeMinor: 150000 });
const id = '11111111-1111-4111-8111-111111111111';
const form = {
  fullName: 'Alex <b>', jobTitle: 'CEO', email: 'Alex@Example.test', organisationName: 'Org', location: 'online',
  preferredDate: '2027-01-19', acceptTerms: true, submissionKey: id, termsVersion: createHash('sha256').update(terms).digest('hex'),
};

/** Just enough of the client: reads give `row`, writes are recorded. */
function fakeDb(request, { rpcError, replayed = false, existing = [] } = {}) {
  const calls = [];
  const db = {
    calls,
    rpc: async (name, args) => { calls.push({ name, args }); return rpcError ? { error: rpcError } : { data: { id, reference: 'WS-1', replayed } }; },
    from: (table) => {
      let write = null;
      const q = {
        select: () => q, eq: () => q, in: () => q, neq: () => q, order: () => q, limit: () => q,
        update: (values) => { write = values; calls.push({ table, values }); return q; },
        maybeSingle: async () => ({ data: table === 'launch_workshop_settings' ? settings : request }),
        then: (resolve) => resolve({ data: write ? [{ id }] : existing }),
      };
      return q;
    },
  };
  return db;
}
const mailbox = () => { const sent = []; return { sent, email: async (m) => { sent.push(m); return { success: true }; } }; };
const context = (email) => ({ ip: '1.2.3.4', adminBaseUrl: 'https://iconn.app', email });

test('terms quote the configured figures', () => assert.equal(terms, 'Share 50% fee £1,500 within 7 days'));

test('required details and acceptance are enforced', () => {
  assert.deepEqual(Object.keys(readRequest({}).errors).sort(), ['acceptTerms', 'email', 'fullName', 'jobTitle', 'location', 'organisationName']);
  assert.equal(readRequest(form).values.email, 'alex@example.test');
  assert.match(validateSettings({}), /title/);
});

test('a request stores the accepted terms and emails customer and team', async () => {
  const db = fakeDb(); const box = mailbox();
  assert.deepEqual(await submitWorkshopRequest(db, form, context(box.email)), { reference: 'WS-1' });
  const call = db.calls.find((c) => c.name === 'launch_workshop_submit');
  assert.equal(call.args.p_request.terms_text, terms);
  assert.ok(call.args.p_ip_hash && !call.args.p_ip_hash.includes('1.2.3.4'));
  assert.deepEqual(box.sent.map((m) => m.to), ['alex@example.test', 'team@example.test']);
  assert.equal(box.sent[0].subject, "We've received your iConnect workshop request");
  assert.ok(box.sent.every((m) => m.systemEmail));
  assert.match(box.sent[1].html, /https:\/\/iconn\.app\/platform\/admin\?workshop=/);
});

test('retries, scripts, stale terms and taken dates send nothing', async () => {
  const box = mailbox();
  await submitWorkshopRequest(fakeDb(null, { replayed: true }), form, context(box.email));
  await assert.rejects(submitWorkshopRequest(fakeDb(), { ...form, company_url: 'x' }, context(box.email)));
  await assert.rejects(submitWorkshopRequest(fakeDb(), { ...form, termsVersion: 'old' }, context(box.email)), { code: 'TERMS_CHANGED' });
  await assert.rejects(submitWorkshopRequest(fakeDb(null, { rpcError: { code: 'PT409', message: 'date_unavailable' } }), form, context(box.email)),
    { status: 409, code: 'DATE_UNAVAILABLE' });
  assert.equal(box.sent.length, 0);
});

/** A published Growth package with its own terms, and a Pro one without. */
function planDb() {
  const calls = [];
  const row = (plan_code, workshop_terms) => ({
    plan_code, workshop_terms, enabled: true, published: true, name: 'P', fee_minor: 100, currency: 'gbp', price_presentation: 'from',
    duration_days: 30, duration_type: 'calendar', workshop_half_days: 1, annual_billing_eligible: true,
    stages: [{ name: 'S', milestone: 'M', percentage: 100 }], offering_name: 'O', short_description: 's', full_description: 'f',
    included_services: ['PM'], workshop_name: 'W', workshop_description: 'd', workshop_delivery_options: ['online'],
  });
  const tables = {
    launch_workshop_settings: [settings],
    launch_partnership: [{ id: true, enabled: true }],
    launch_partnership_package: [row('growth', 'Growth share {{venue_share}}%'), row('enterprise', '')],
    plan: [{ code: 'growth', name: 'Growth' }, { code: 'enterprise', name: 'Pro' }],
    launch_workshop_request: [],
  };
  return {
    calls, tables,
    rpc: async (name, args) => { calls.push({ name, args }); return { data: name === 'launch_workshop_submit' ? { id, reference: 'WS-1' } : [] }; },
    from: (table) => {
      const q = {
        select: () => q, eq: () => q, in: () => q, neq: () => q, limit: () => q,
        update: (values) => { calls.push({ table, values }); return q; },
        maybeSingle: async () => ({ data: tables[table][0] }),
        then: (resolve) => resolve({ data: tables[table] }),
      };
      return q;
    },
  };
}

test('a plan with its own terms is shown, accepted and recorded with them', async () => {
  const db = planDb(); const box = mailbox();
  const page = await loadPublicWorkshop(db);
  assert.deepEqual(page.plans.map((p) => [p.code, p.terms]), [['growth', 'Growth share 50%'], ['enterprise', terms]]);

  // The general terms no longer satisfy a request for that plan.
  await assert.rejects(submitWorkshopRequest(db, { ...form, planCode: 'growth' }, context(box.email)), { code: 'TERMS_CHANGED' });
  await submitWorkshopRequest(db, { ...form, planCode: 'growth', termsVersion: page.plans[0].termsVersion }, context(box.email));
  assert.equal(db.calls.find((c) => c.name === 'launch_workshop_submit').args.p_request.terms_text, 'Growth share 50%');
  assert.equal(db.calls.find((c) => c.name === 'launch_workshop_submit').args.p_request.plan_code, 'growth');
});

test('each published plan offers its own dates, and one is shown when none is chosen', async () => {
  const db = planDb();
  db.rpc = async (name, args) => ({ data: args?.p_plan === 'enterprise' ? [{ day: '2027-03-01', end_day: '2027-03-02' }] : [] });
  const page = await loadPublicWorkshop(db);
  assert.deepEqual(page.plans.map((p) => p.slots), [[], [{ start: '2027-03-01', end: '2027-03-02' }]]);
  assert.equal(page.defaultPlan, 'growth');
  db.tables.launch_workshop_settings = [{ ...settings, default_plan_code: 'enterprise' }];
  assert.equal((await loadPublicWorkshop(db)).defaultPlan, 'enterprise');
  db.tables.launch_workshop_settings = [{ ...settings, default_plan_code: 'starter' }];
  assert.equal((await loadPublicWorkshop(db)).defaultPlan, 'growth', 'an unpublished choice falls back');
});

test('an organisation cannot book a second workshop', async () => {
  const box = mailbox();
  const db = fakeDb(null, { existing: [{ id }] });
  await assert.rejects(submitWorkshopRequest(db, form, context(box.email)), { status: 409, code: 'DUPLICATE' });
  assert.equal(db.calls.filter((c) => c.name).length, 0);
  assert.equal(box.sent.length, 0);
});

const confirmed = {
  id, revision: 2, status: 'confirmed', starts_at: '2027-03-30T09:30:00', ends_at: '2027-03-30T16:30:00', cancellation_notice_days: 7,
};
const cancel = async (receivedAt, byCustomer = true) => {
  const box = mailbox();
  const result = await manageWorkshop(fakeDb(confirmed), { action: 'set_status', status: 'cancelled', id, revision: 2, receivedAt, byCustomer },
    { by: 'owner@example.test', email: box.email, now: () => new Date('2027-04-01T00:00:00Z') });
  assert.equal(box.sent.length, 0);
  return result.lateCancellation;
};

test('only a late customer cancellation is flagged, in UK time', async () => {
  // The clocks go forward on 28 March 2027, so 08:30Z is 09:30 UK.
  assert.equal(await cancel('2027-03-23T09:00:00Z'), false);
  assert.equal(await cancel('2027-03-23T09:00:00Z', false), false);
  assert.equal(await cancel('2027-03-23T09:31:00Z'), true);
  assert.equal(await cancel('2027-03-23T09:31:00Z', false), false);
});

test('a stale screen cannot change a request, and only platform owners can ask', async () => {
  await assert.rejects(manageWorkshop(fakeDb(confirmed), { action: 'mark_reviewed', id, revision: 1 }, { by: 'x' }), { status: 409 });
  let status;
  const res = { setHeader: () => {}, status: (code) => { status = code; return { json: () => {} }; } };
  await createPlatformWorkshopHandler({ db: {}, owner: async () => null })({ method: 'GET' }, res);
  assert.equal(status, 401);
});

test('a workspace is matched by any team email, under the signed-in address', async () => {
  const asked = [];
  const tables = {
    tenant: { name: 'Org', onboarding_data: { getting_started: true } },
    tenant_user: [{ id: 'u1', email: 'Me@Example.test', first_name: 'A', last_name: 'B' }, { id: 'u2', email: 'colleague@example.test' }],
    launch_workshop_request: [{ reference: 'WS-1', status: 'confirmed', preferred_date: '2027-01-19' }],
  };
  const db = {
    from: (table) => {
      const q = {
        select: () => q, eq: () => q, order: () => q, limit: () => q,
        in: (column, values) => { asked.push([column, values]); return q; },
        maybeSingle: () => q, then: (resolve, reject) => Promise.resolve({ data: tables[table] }).then(resolve, reject),
      };
      return q;
    },
  };
  const workshop = await loadWorkspaceWorkshop(db, { tenantId: 't', tenantUserId: 'u1' });
  assert.deepEqual(asked[0], ['email', ['me@example.test', 'colleague@example.test']]);
  assert.equal(workshop.account.email, 'me@example.test');
  assert.equal(workshop.booking.reference, 'WS-1');
  assert.equal(workshop.eligible, true);
});

test('the signed-in administrator is found from an identity sign-in', async () => {
  const load = async (users) => {
    const tables = {
      tenant: { name: 'Org', onboarding_data: { getting_started: true } }, tenant_user: users, launch_workshop_request: [],
      tenant_identity: { email: 'Identity@example.test' },
    };
    const db = { from: (table) => {
      const q = { select: () => q, eq: () => q, order: () => q, limit: () => q, in: () => q, maybeSingle: () => q,
        then: (resolve, reject) => Promise.resolve({ data: tables[table] }).then(resolve, reject) };
      return q;
    } };
    return (await loadWorkspaceWorkshop(db, { tenantId: 't', tenantUserId: 'identity-1' })).account.email;
  };
  assert.equal(await load([{ id: 'u1', identity_id: 'identity-1', email: 'me@example.test' }]), 'me@example.test');
  assert.equal(await load([]), 'identity@example.test');
});
