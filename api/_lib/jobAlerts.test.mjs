import test from 'node:test';
import assert from 'node:assert/strict';
process.env.ROLE_ACCESS_OVERLAY_SKIP_PRIME = '1';
const { __setRoleAccessOverlayForTests } = await import('./roleVisibility.js');
__setRoleAccessOverlayForTests([]);
const { jobAlertContent, jobStillOpen, jobAlertState, jobBoardEligible } = await import('./jobAlerts.js');
const { processJobAlert } = await import('./jobAlertDelivery.js');
const { handleJobAlerts } = await import('../member/job-alerts.js');

function fixture(overrides = {}) {
  const tables = {
    job_alert_settings: { enabled: true, category_id: 'category' },
    role: { excluded_features: [] },
    member_communication_preference: { is_subscribed: false },
    job_alert_prompt: null, ...overrides,
  };
  return { from(table) {
    const q = { select() { return q; }, eq() { return q; }, maybeSingle() { return Promise.resolve({ data: tables[table] }); } };
    return q;
  } };
}
const member = { id: 'member', tenant_id: 'tenant', role_id: 'role' };
test('prompt is opt-in, snoozed seven days, and never-ask survives visits', async () => {
  assert.equal((await jobAlertState(fixture(), member)).promptDue, true);
  for (const prompt of [{ never_ask: true }, { ask_after: '2099-01-01' }])
    assert.equal((await jobAlertState(fixture({ job_alert_prompt: prompt }), member)).promptDue, false);
  assert.equal((await jobAlertState(fixture({ job_alert_prompt: { ask_after: '2020-01-01' } }), member)).promptDue, true);
  assert.equal((await jobAlertState(fixture(), { ...member, communications_opted_out_all: true })).promptDue, false);
  assert.equal((await jobAlertState(fixture({ member_communication_preference: { is_subscribed: true } }), member)).promptDue, false);
});
test('disabled tenant and RBAC exclusions suppress invitation', async () => {
  assert.equal((await jobAlertState(fixture({ job_alert_settings: null }), member)).enabled, false);
  for (const excluded of ['jobs', 'jobs.job-board', 'page_JobBoard']) {
    assert.equal(await jobBoardEligible(fixture({ role: { excluded_features: [excluded] } }), member), false);
  }
  assert.equal(await jobBoardEligible(fixture(), { ...member, membership_paused: true }), false);
  assert.equal(await jobBoardEligible(fixture(), { ...member, role_id: null }), false);
  assert.equal(await jobBoardEligible(fixture(), { ...member, excluded_features: ['jobs'] }), false);
});
test('only open vacancies can send; markup and subject injection are escaped', () => {
  const now = new Date('2026-10-25T12:00:00Z');
  assert.equal(jobStillOpen({ status: 'active', closing_date: '2026-10-25' }, now), true);
  for (const job of [{ status: 'draft' }, { status: 'active', expiry_date: '2026-10-24' },
    { status: 'active', closing_date: 'invalid' }]) assert.equal(jobStillOpen(job, now), false);
  const content = jobAlertContent({ title: '<script>\r\nbad', company_name: 'A&B' }, 'https://example.test/JobDetails?id=x&jobAlert=1');
  assert.ok(!content.subject.includes('\n'));
  assert.ok(content.html.includes('&lt;script&gt;'));
  assert.ok(content.html.includes('A&amp;B'));
  assert.ok(content.html.includes('&amp;jobAlert=1'));
});
function deliveryDb({ finalizationError = false, lostLease = false } = {}) {
  const updates = [], rpcs = [];
  return { updates, rpcs, from() {
    const q = { update(value) { updates.push(value); return q; }, eq() { return q; },
      select() { return Promise.resolve({ data: lostLease ? [] : [{ id: 'd' }] }); } };
    return q;
  }, async rpc(name, args) { rpcs.push({ name, args }); return { error: finalizationError ? new Error('DB offline') : null }; } };
}
const delivery = { id: 'd', lease_id: 'l', tenant_id: 't', attempts: 0 };
const content = { email: 'member@example.invalid', subject: 'job', html: '<p>job</p>' };
test('successful send records provider receipt and inbox atomically; no duplicate inbox side effect', async () => {
  const db = deliveryDb(); let calls = 0;
  assert.equal(await processJobAlert(db, delivery, {
    resolve: async () => content, send: async args => {
      calls++; assert.equal(args.inboxDelivery, undefined);
      return { success: true, messageId: 'provider', renderedHtml: 'rendered' };
    },
  }), 'sent');
  assert.equal(calls, 1);
  assert.equal(db.rpcs[0].args.p_html, 'rendered');
  assert.equal(db.rpcs[0].args.p_message_id, 'provider');
});
test('opt-out/closed job and lost lease never call provider', async () => {
  for (const [db, resolve] of [[deliveryDb(), async () => null], [deliveryDb({ lostLease: true }), async () => content]]) {
    await processJobAlert(db, delivery, { resolve, send: async () => assert.fail('must not send') });
  }
});
test('ambiguous provider outcome and failed finalization do not resend', async () => {
  for (const finalizationError of [false, true]) {
    const db = deliveryDb({ finalizationError }); let calls = 0;
    const result = await processJobAlert(db, delivery, { resolve: async () => content, send: async () => {
      calls++; return finalizationError ? { success: true, messageId: 'provider' } : { success: false, ambiguousEffect: true };
    } });
    assert.equal(result, 'uncertain'); assert.equal(calls, 1);
    assert.equal(db.updates.at(-1).status, 'uncertain');
  }
});
test('rate limits and transient errors do not consume genuine retry budget', async () => {
  for (const failure of [{ rateLimited: true }, { status: 503 }, { notSubmitted: true }]) {
    const db = deliveryDb();
    assert.equal(await processJobAlert(db, { ...delivery, attempts: 4 }, {
      resolve: async () => content, send: async () => ({ success: false, ...failure }),
    }), 'pending');
    assert.equal(db.updates.at(-1).attempts, 4);
  }
});
test('genuine failures eventually stop rather than retry forever', async () => {
  const db = deliveryDb();
  assert.equal(await processJobAlert(db, { ...delivery, attempts: 4 }, {
    resolve: async () => content, send: async () => ({ success: false, status: 400 }),
  }), 'failed');
});
test('member endpoint refuses guests, malformed writes, inaccessible opt-in and global override', async () => {
  for (const [actor, body, state, expected] of [
    [null, {}, {}, 401],
    [member, { action: 'subscribe', subscribed: 'true' }, { enabled: true }, 400],
    [member, { action: 'subscribe', subscribed: true }, { enabled: true, eligible: false }, 403],
    [member, { action: 'subscribe', subscribed: true }, { enabled: true, eligible: true, optedOutAll: true }, 409],
  ]) {
    const res = { statusCode: 200, setHeader() {}, status(code) { this.statusCode = code; return this; }, json() {} };
    await handleJobAlerts({ method: 'PATCH', body }, res, { db: {}, getMember: async () => actor, loadState: async () => state });
    assert.equal(res.statusCode, expected);
  }
});

// --- Production links, signed unsubscribe and inbox redaction ---
const { sendEmail } = await import('./emailService.js');
const { resolveTransactionalPreferenceTokens } = await import('./transactionalPreferences.js');
const { resolveJobAlert, redactInboxPreferenceLinks } = await import('./jobAlertDelivery.js');
const { generateMemberPreferencesToken } = await import('../email-preferences/index.js');

function resolveDb(tables) {
  return { from(table) {
    const q = { select() { return q; }, eq() { return q; }, filter() { return q; }, is() { return q; },
      ilike() { return q; }, limit() { return Promise.resolve({ data: tables[table] ?? [], error: null }); },
      maybeSingle() { return Promise.resolve({ data: tables[table] ?? null, error: null }); },
      single() { return Promise.resolve({ data: tables[table] ?? null, error: null }); } };
    return q;
  } };
}
const TENANT_ID = 'fd82da65-aab7-4a5c-85b8-b2febeb2003d';
const MEMBER_ID = '3f1c3ac0-0000-4000-8000-000000000001';
const recipient = { id: MEMBER_ID, tenant_id: TENANT_ID, email: 'Alex@Example.org', role_id: 'role', login_enabled: true };
const openJob = { id: 'job-1', title: 'Analyst', company_name: 'Acme', status: 'active' };
function alertTables(overrides = {}) {
  return { job_alert_settings: { enabled: true, category_id: 'category' }, member: recipient, job_posting: openJob,
    member_communication_preference: { is_subscribed: true }, role: { excluded_features: [] },
    tenant: { id: TENANT_ID, slug: 'gfi', domain: 'graduatefutures.org' }, email_unsubscribe: [], email_address_bounce: [],
    ...overrides };
}
const devRequest = { headers: { host: 'gfi.dev.iconn.app', origin: 'https://gfi.dev.iconn.app', 'x-forwarded-proto': 'https' } };

test('job link uses the production tenant site even when a dev/preview request runs the worker', async () => {
  const content = await resolveJobAlert(resolveDb(alertTables()), { tenant_id: TENANT_ID, member_id: MEMBER_ID, job_id: 'job-1', category_id: 'category' }, devRequest);
  assert.ok(content.html.includes('href="https://www.graduatefutures.org/JobDetails?id=job-1&amp;jobAlert=1"'));
  assert.doesNotMatch(content.html, /dev\.iconn\.app|vercel\.app|replit/);
  const slugOnly = await resolveJobAlert(resolveDb(alertTables({ tenant: { id: TENANT_ID, slug: 'gfi', domain: null } })),
    { tenant_id: TENANT_ID, member_id: MEMBER_ID, job_id: 'job-1', category_id: 'category' }, devRequest);
  assert.ok(slugOnly.html.includes('href="https://gfi.iconn.app/JobDetails?id=job-1'));
  assert.ok(content.html.includes('href="{{unsubscribe_link}}"'));
});

test('opted-out members (category or everything) have queued alerts skipped without sending', async () => {
  const delivery = { id: 'd', lease_id: 'l', tenant_id: TENANT_ID, member_id: MEMBER_ID, job_id: 'job-1', category_id: 'category', attempts: 0 };
  for (const overrides of [
    { member_communication_preference: { is_subscribed: false } },
    { member: { ...recipient, communications_opted_out_all: true } },
    { email_unsubscribe: [{ unsubscribe_type: 'category', communication_category_id: 'category' }] },
  ]) {
    const db = resolveDb(alertTables(overrides));
    const updates = [];
    db.rpc = async () => assert.fail('must not finalize');
    const from = db.from;
    db.from = table => table === 'job_alert_delivery'
      ? { update(v) { updates.push(v); const q = { eq() { return q; }, select() { return Promise.resolve({ data: [{ id: 'd' }] }); } }; return q; } }
      : from(table);
    assert.equal(await processJobAlert(db, delivery, { req: devRequest, send: async () => assert.fail('must not send') }), 'skipped');
    assert.equal(updates[0].status, 'skipped');
  }
});

test('transport carries a recipient-specific preferences URL in HTML and text; inbox copy holds no token', async () => {
  const prefsDb = resolveDb({ member: [{ id: MEMBER_ID, tenant_id: TENANT_ID, email: 'alex@example.org' }], tenant: { id: TENANT_ID, slug: 'gfi' } });
  const content = await resolveJobAlert(resolveDb(alertTables()), { tenant_id: TENANT_ID, member_id: MEMBER_ID, job_id: 'job-1', category_id: 'category' }, devRequest);
  const sent = [];
  const send = args => sendEmail(args, {
    client: { messages: { create: async (domain, messageData) => { sent.push(messageData); return { id: '<provider-id>' }; } } },
    getTenantEmailConfig: async () => null, defaultDomain: 'mail.example.test', defaultFrom: 'Alerts <alerts@example.test>',
    resolveTransactionalPreferenceTokens: params => resolveTransactionalPreferenceTokens({ ...params, database: prefsDb }),
  });
  const finalDb = deliveryDb();
  const delivery = { id: 'd', lease_id: 'l', tenant_id: TENANT_ID, member_id: MEMBER_ID, attempts: 0 };
  assert.equal(await processJobAlert(finalDb, delivery, { resolve: async () => content, send: args => send({ ...args, skipFooter: true }) }), 'sent');
  const expected = `https://gfi.iconn.app/email-preferences?t=${generateMemberPreferencesToken(TENANT_ID, MEMBER_ID)}`;
  const [message] = sent;
  assert.deepEqual(message.to, ['alex@example.org']);
  assert.equal(message.cc, undefined); assert.equal(message.bcc, undefined);
  assert.equal(message['o:tracking-clicks'], 'no');
  assert.ok(message.html.includes(`href="${expected}"`));
  assert.ok(message.html.includes('Unsubscribe from job alerts / manage email preferences'));
  assert.ok(message.text.includes(expected));
  assert.ok(message.html.includes('https://www.graduatefutures.org/JobDetails?id=job-1'));
  const inboxHtml = finalDb.rpcs[0].args.p_html;
  assert.ok(!inboxHtml.includes('email-preferences?t='));
  assert.ok(!inboxHtml.includes(generateMemberPreferencesToken(TENANT_ID, MEMBER_ID)));
  assert.ok(inboxHtml.includes('href="https://www.graduatefutures.org/Preferences"'));
});

test('inbox redaction removes signed preference URLs in any position', () => {
  const html = '<a href="https://gfi.iconn.app/email-preferences?t=abc_DEF-1">x</a> https://x.iconn.app/email-preferences?foo=1&amp;t=zzz';
  const redacted = redactInboxPreferenceLinks(html, 'https://www.example.org');
  assert.ok(!/t=abc|t=zzz/.test(redacted));
  assert.equal((redacted.match(/https:\/\/www\.example\.org\/Preferences/g) || []).length, 2);
});

const { withRetainedSubscriptions } = await import('../email-preferences/index.js');
test('signed preferences page keeps a subscribed Job postings category visible for a blocked member', () => {
  const jobs = { id: 'jobs', system_key: 'job_postings' }, news = { id: 'news', system_key: null }, other = { id: 'other' };
  const listed = withRetainedSubscriptions([news], [news, jobs, other],
    [{ category_id: 'jobs', is_subscribed: true }, { category_id: 'other', is_subscribed: true }]);
  assert.deepEqual(listed.map(c => c.id), ['news', 'jobs']);
  assert.deepEqual(withRetainedSubscriptions([news], [news, jobs], [{ category_id: 'jobs', is_subscribed: false }]).map(c => c.id), ['news']);
});
