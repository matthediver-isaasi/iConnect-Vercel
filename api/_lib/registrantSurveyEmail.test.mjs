import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveRegistrantSurveyEmail, loadRegistrantSurveyEvent, surveyAcceptsResponses, plainRespondentKey } from './registrantSurveyEmail.js';
process.env.SESSION_SECRET ||= 'test-secret';
import { handleRegistrantSurveyEmail } from '../reports/registrant-survey-email.js';
import { resolveCertificateSurveyGrantState } from './certificateSurveyGrants.js';

const tenant = '11111111-1111-4111-8111-111111111111';
const event = '22222222-2222-4222-8222-222222222222';
const booking = '33333333-3333-4333-8333-333333333333';
const assignment = '44444444-4444-4444-8444-444444444444';
const request = '55555555-5555-4555-8555-555555555555';
const input = { booking_id: booking, booking_source: 'standard', assignment_id: assignment };
function fixture() {
  const rows = {
    event: [{ id: event, tenant_id: tenant, title: 'Test <Webinar>', is_online: true }],
    complex_event: [], event_agenda_item: [], complex_event_session: [],
    booking: [{ id: booking, event_id: event, tenant_id: tenant, status: 'confirmed', attendee_email: 'guest@example.org', attendee_first_name: '<Guest>' }],
    complex_event_booking: [], complex_event_session_checkin: [],
    attendance_target: [], attendance_current_outcome: [],
    event_survey_assignment: [{ id: assignment, tenant_id: tenant, event_type: 'event', event_id: event, form_id: 'form', status: 'active', token: 'test-token' }],
    form: [{ id: 'form', tenant_id: tenant, name: 'Feedback', form_type: 'survey', is_active: true, survey_settings: { status: 'published', current_version: 1 } }],
    survey_version: [{ id: 'version', tenant_id: tenant, form_id: 'form', version_number: 1 }],
    tenant: [{ id: tenant, name: 'Test organisation', slug: 'test', domain: null }],
    registrant_survey_delivery: [], certificate_survey_entitlement: [], certificate_survey_credential: [],
    survey_completion: [], form_submission: [], member: [],
  };
  const failures = new Set();
  let sequence = 0;
  const unique = {
    registrant_survey_delivery: (r, w) => r.id === w.id || (r.tenant_id === w.tenant_id && r.booking_id === w.booking_id
      && r.assignment_id === w.assignment_id && ['pending','unknown'].includes(r.status)),
    certificate_survey_entitlement: (r, w) => r.tenant_id === w.tenant_id && r.booking_source === w.booking_source
      && r.booking_id === w.booking_id && r.assignment_id === w.assignment_id,
  };
  const db = { from(table) {
    rows[table] ||= [];
    const filters = []; let one = false, single = false, write = null, update = null, limit = null, range = null;
    const q = {
      select() { return q; }, eq(k, v) { filters.push(r => r[k] === v); return q; },
      in(k, v) { filters.push(r => v.includes(r[k])); return q; },
      order() { return q; }, limit(n) { limit = n; return q; }, range(a, b) { range = [a, b]; return q; },
      maybeSingle() { one = true; return q; }, single() { one = single = true; return q; },
      insert(v) { write = v; return q; }, update(v) { update = v; return q; },
      then(resolve, reject) {
        return Promise.resolve().then(() => {
          if (failures.has(table)) return { error: { message: 'Test storage error' } };
          if (write) {
            if (rows[table].some(r => unique[table]?.(r, write))) return { data: null, error: { code: '23505' } };
            const row = { id: `${table}-${++sequence}`, status: 'pending', ...write };
            rows[table].push(row); return { data: one ? row : null, error: null };
          }
          let found = rows[table].filter(r => filters.every(f => f(r)));
          if (update) found.forEach(r => Object.assign(r, update));
          if (range) found = found.slice(range[0], range[1] + 1);
          if (limit != null) found = found.slice(0, limit);
          if (single && !found.length) return { data: null, error: { message: 'No rows' } };
          return { data: one ? found[0] || null : found, error: null };
        }).then(resolve, reject);
      },
    }; return q;
  } };
  return { rows, db, failures };
}

test('untracked confirmed guest preview uses attendee, canonical link, escaped content and no writes', async () => {
  const f = fixture(); const before = JSON.stringify(f.rows);
  const p = await resolveRegistrantSurveyEmail(f.db, tenant, input);
  assert.equal(p.recipient, 'guest@example.org');
  assert.equal(p.attendance_warning, true);
  assert.match(p.html, /&lt;Guest&gt;/);
  // Preview never shows a usable link: personal links exist only once sent.
  assert.doesNotMatch(p.html, /test-token|certificate_grant/);
  assert.match(p.text, /Personal survey link/);
  assert.equal(JSON.stringify(f.rows), before);
  assert.equal(p.fingerprint, (await resolveRegistrantSurveyEmail(f.db, tenant, input)).fingerprint);
});
test('attendance configured before first sync is enforced and errors fail closed', async () => {
  for (const location of ['event','child','target','qr']) {
    const f = fixture();
    if (location === 'event') f.rows.event[0].attendance_tracking_enabled = true;
    if (location === 'child') f.rows.event_agenda_item.push({ event_id: event, tenant_id: tenant, attendance_policy_override: true, attendance_tracking_enabled: true });
    if (location === 'target') f.rows.attendance_target.push({ id: 'target', event_id: event, tenant_id: tenant, tracking_enabled: false });
    if (location === 'qr') f.rows.event[0].is_online = false;
    await assert.rejects(resolveRegistrantSurveyEmail(f.db, tenant, input), /Attendance has not been verified/);
  }
  const f = fixture(); f.failures.add('attendance_target');
  await assert.rejects(resolveRegistrantSurveyEmail(f.db, tenant, input), /could not be verified/);
});
test('only current qualifying provider attendance permits send; QR check-in works too', async () => {
  const f = fixture();
  f.rows.event[0].attendance_tracking_enabled = true;
  f.rows.attendance_target.push({ id: 'target', event_id: event, tenant_id: tenant, tracking_enabled: true });
  const outcome = { tenant_id: tenant, booking_id: booking, booking_type: 'booking', attendance_target_id: 'target', status: 'attended', provider: 'zoom', outcome_revision_id: 'revision' };
  f.rows.attendance_current_outcome.push(outcome);
  assert.equal((await resolveRegistrantSurveyEmail(f.db, tenant, input)).attendance_verified, true);
  for (const status of ['absent', 'pending', 'unmatched', 'below_threshold', 'sync_failed']) {
    outcome.status = status;
    await assert.rejects(resolveRegistrantSurveyEmail(f.db, tenant, input), /Attendance/);
  }
  outcome.status = 'attended'; f.rows.attendance_target[0].tracking_enabled = false;
  await assert.rejects(resolveRegistrantSurveyEmail(f.db, tenant, input), /Attendance/);
  f.rows.booking[0].checked_in_at = '2026-01-01';
  assert.equal((await resolveRegistrantSurveyEmail(f.db, tenant, input)).attendance_verified, true);
});
test('closed, removed, draft, missing publication and foreign-tenant surveys are excluded', async () => {
  const f = fixture();
  assert.equal(surveyAcceptsResponses(f.rows.form[0], f.rows.event_survey_assignment[0], true), true);
  for (const mutate of [
    f => { f.rows.event_survey_assignment[0].closes_at = '2020-01-01'; },
    f => { f.rows.event_survey_assignment[0].opens_at = '2099-01-01'; },
    f => { f.rows.event_survey_assignment[0].status = 'archived'; },
    f => { f.rows.form[0].survey_settings.status = 'draft'; },
    f => { f.rows.survey_version = []; },
    f => { f.rows.form[0].tenant_id = 'other'; },
  ]) {
    const f = fixture(); mutate(f);
    assert.deepEqual((await loadRegistrantSurveyEvent(f.db, tenant, event, 'standard')).surveys, []);
  }
  await assert.rejects(resolveRegistrantSurveyEmail(f.db, 'other', input), /confirmed registrations/);
});
test('complex events enforce session attendance and preserve guest recipient', async () => {
  const f = fixture();
  f.rows.complex_event = f.rows.event;
  f.rows.complex_event_booking = f.rows.booking;
  f.rows.complex_event_session = [{ id: 'session', tenant_id: tenant, complex_event_id: event, is_online: false }];
  f.rows.event_survey_assignment[0].complex_event_id = event;
  const params = { ...input, booking_source: 'complex' };
  await assert.rejects(resolveRegistrantSurveyEmail(f.db, tenant, params), /Attendance/);
  f.rows.complex_event_session_checkin.push({ booking_id: booking, tenant_id: tenant, session_id: 'session', checked_in_at: '2026-01-01' });
  assert.equal((await resolveRegistrantSurveyEmail(f.db, tenant, params)).recipient, 'guest@example.org');
});

async function invoke(f, body, options = {}) {
  const res = { setHeader() {}, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  let sends = 0;
  await handleRegistrantSurveyEmail({ method: 'POST', body }, res, {
    db: f.db, contextFor: async () => ({ tenantId: tenant, isAuthenticated: true, memberId: 'admin', roleId: 'role' }),
    adminAccess: async () => true, featureAccess: async () => true,
    send: async () => { sends++; return { success: true, messageId: 'provider-message' }; }, ...options,
  });
  return { ...res, sends };
}
test('API requires preview fingerprint and explicit attendance acknowledgement, and deduplicates sends', async () => {
  const f = fixture();
  const preview = await invoke(f, { ...input, action: 'preview' });
  assert.equal(preview.code, 200); assert.equal(preview.sends, 0);
  const body = { ...input, action: 'send', request_id: request, expected_fingerprint: preview.body.fingerprint, confirmed: true };
  assert.equal((await invoke(f, body)).code, 409);
  body.acknowledge_unverified = true;
  assert.equal((await invoke(f, { ...body, expected_fingerprint: 'stale' })).code, 409);
  const sent = await invoke(f, body);
  assert.equal(sent.code, 200); assert.equal(sent.sends, 1);
  const repeated = await invoke(f, body);
  assert.equal(repeated.code, 200); assert.equal(repeated.sends, 0);
  assert.equal(f.rows.registrant_survey_delivery[0].status, 'accepted');
});
test('permissions, changed recipients and unresolved sends cannot bypass protection', async () => {
  const f = fixture();
  const p = await resolveRegistrantSurveyEmail(f.db, tenant, input);
  const body = { ...input, action: 'send', request_id: request, expected_fingerprint: p.fingerprint, confirmed: true, acknowledge_unverified: true };
  assert.equal((await invoke(f, body, { adminAccess: async () => false })).code, 403);
  assert.equal((await invoke(f, body, { featureAccess: async () => false })).code, 403);
  f.rows.booking[0].attendee_email = 'new@example.org';
  assert.equal((await invoke(f, body)).code, 409);
  f.rows.booking[0].attendee_email = 'guest@example.org';
  const unknown = await invoke(f, body, { send: async () => { throw Error('timeout'); } });
  assert.equal(unknown.code, 503);
  assert.equal(f.rows.registrant_survey_delivery[0].status, 'unknown');
  const retry = await invoke(f, { ...body, request_id: '66666666-6666-4666-8666-666666666666' });
  assert.equal(retry.code, 409); assert.equal(retry.sends, 0);
});

const grantToken = html => html.match(/#certificate_grant=([A-Za-z0-9_-]{43})/)?.[1];
async function previewAndSend(f, options = {}, extra = {}) {
  const preview = await invoke(f, { ...input, action: 'preview' });
  const body = { ...input, action: 'send', request_id: extra.request_id || request, expected_fingerprint: preview.body.fingerprint,
    confirmed: true, acknowledge_unverified: true, ...extra };
  return { preview, result: await invoke(f, body, options) };
}
test('send issues a personal invitation that only works once the provider accepts the email', async () => {
  const f = fixture();
  let sent, stateDuringSend;
  const { preview, result } = await previewAndSend(f, { send: async message => {
    sent = message;
    stateDuringSend = await resolveCertificateSurveyGrantState(f.db, tenant, f.rows.event_survey_assignment[0], grantToken(message.html));
    return { success: true, messageId: 'provider-message' };
  } });
  assert.equal(preview.body.render, undefined); assert.equal(preview.body.invitation, undefined);
  assert.equal(result.code, 200);
  assert.equal(sent.disableTracking, true); assert.equal(sent.enableTracking, false);
  assert.match(sent.html, /\/survey\/test-token#certificate_grant=/);
  assert.match(sent.text, /\/survey\/test-token#certificate_grant=/);
  assert.equal(stateDuringSend, null, 'a pending delivery must not authorise the link');
  const [credential] = f.rows.certificate_survey_credential;
  assert.equal(credential.registrant_delivery_id, request);
  assert.equal(credential.delivery_id, undefined); assert.equal(credential.campaign_delivery_id, undefined);
  assert.notEqual(credential.token_hash, grantToken(sent.html), 'only the hash is stored');
  assert.equal(f.rows.registrant_survey_delivery[0].status, 'accepted');
  const state = await resolveCertificateSurveyGrantState(f.db, tenant, f.rows.event_survey_assignment[0], grantToken(sent.html));
  assert.equal(state?.status, 'active');
});
test('a definitely failed send withdraws its link; a later send reuses the entitlement', async () => {
  const f = fixture();
  let html;
  const failed = await previewAndSend(f, { send: async message => { html = message.html; return { success: false, notSubmitted: true }; } });
  assert.equal(failed.result.code, 503); assert.match(failed.result.body.error, /withdrawn/);
  assert.equal(f.rows.registrant_survey_delivery[0].status, 'failed');
  assert.ok(f.rows.certificate_survey_credential[0].revoked_at);
  assert.equal(await resolveCertificateSurveyGrantState(f.db, tenant, f.rows.event_survey_assignment[0], grantToken(html)), null);
  const retry = await previewAndSend(f, {}, { request_id: '77777777-7777-4777-8777-777777777777' });
  assert.equal(retry.result.code, 200);
  assert.equal(f.rows.certificate_survey_entitlement.length, 1);
  assert.equal(f.rows.certificate_survey_credential.length, 2);
});
test('preparation failure records a failed delivery without emailing', async () => {
  const f = fixture();
  const revoked = [];
  const { result } = await previewAndSend(f, {
    prepareSurveyLinks: async () => { throw new Error('This survey is no longer open for responses.'); },
    setSurveyGrantDelivery: async args => { revoked.push(args); },
  });
  assert.equal(result.code, 409); assert.equal(result.sends, 0);
  assert.equal(f.rows.registrant_survey_delivery[0].status, 'failed');
  assert.deepEqual(revoked.map(r => [r.deliveryId, r.deliveryKind, r.status]), [[request, 'registrant', 'failed']]);
});
test('resend needs explicit confirmation and never reopens a completed response', async () => {
  const f = fixture();
  let firstHtml;
  await previewAndSend(f, { send: async m => { firstHtml = m.html; return { success: true, messageId: 'one' }; } });
  const second = '88888888-8888-4888-8888-888888888888';
  const blocked = await previewAndSend(f, {}, { request_id: second });
  assert.equal(blocked.preview.body.previous_delivery.status, 'accepted');
  assert.equal(blocked.result.code, 409); assert.equal(blocked.result.sends, 0);
  f.rows.certificate_survey_entitlement[0].completed_at = '2026-12-01T00:00:00Z';
  let sent;
  const resent = await previewAndSend(f, { send: async m => { sent = m; return { success: true, messageId: 'two' }; } },
    { request_id: second, resend: true });
  assert.equal(resent.preview.body.already_responded, true);
  assert.equal(resent.result.code, 200); assert.equal(resent.result.body.already_responded, true);
  assert.doesNotMatch(sent.html, /certificate_grant|\/survey\//);
  assert.match(sent.text, /already received your response/);
  assert.equal(f.rows.certificate_survey_credential.length, 1, 'no new link for a completed entitlement');
  assert.equal(f.rows.certificate_survey_entitlement[0].completed_at, '2026-12-01T00:00:00Z');
  const old = await resolveCertificateSurveyGrantState(f.db, tenant, f.rows.event_survey_assignment[0], grantToken(firstHtml));
  assert.equal(old?.status, 'completed');
});
test('a response completed after preview stops the send for review', async () => {
  const f = fixture();
  const preview = await invoke(f, { ...input, action: 'preview' });
  f.rows.certificate_survey_entitlement.push({ id: 'e', tenant_id: tenant, booking_source: 'standard', booking_id: booking,
    assignment_id: assignment, recipient_email: 'guest@example.org', completed_at: '2026-12-01', expires_at: '2099-01-01' });
  const result = await invoke(f, { ...input, action: 'send', request_id: request, expected_fingerprint: preview.body.fingerprint,
    confirmed: true, acknowledge_unverified: true });
  assert.equal(result.code, 409); assert.equal(result.sends, 0);
});

for (const [label, seed] of [
  ['an ordinary member-link response', f => {
    f.rows.form_submission.push({ id: 's1', tenant_id: tenant, form_id: 'form', survey_assignment_id: assignment, submitted_by_email: 'guest@example.org' });
  }],
  ['a once-only keyed response', f => f.rows.form_submission.push({ id: 's2', tenant_id: tenant, form_id: 'form',
    survey_respondent_key: plainRespondentKey(tenant, 'form', assignment, 'guest@example.org') })],
  ['an enhanced anonymous completion', f => f.rows.survey_completion.push({ id: 'c1', tenant_id: tenant, form_id: 'form',
    assignment_id: assignment, recipient_email: 'guest@example.org' })],
]) {
  test(`${label} counts as already responded and no new link is minted`, async () => {
    const f = fixture();
    seed(f);
    let sent;
    const { preview, result } = await previewAndSend(f, { send: async m => { sent = m; return { success: true, messageId: 'x' }; } });
    assert.equal(preview.body.already_responded, true);
    assert.equal(result.code, 200); assert.equal(result.body.already_responded, true);
    assert.doesNotMatch(sent.html, /certificate_grant|\/survey\//);
    assert.equal(f.rows.certificate_survey_entitlement.length, 0);
    assert.equal(f.rows.certificate_survey_credential.length, 0);
    assert.equal(f.rows.registrant_survey_delivery[0].status, 'accepted');
  });
}
test('another attendee\'s responses do not block an invitation', async () => {
  const f = fixture();
  f.rows.survey_completion.push({ id: 'c', tenant_id: tenant, form_id: 'form', assignment_id: assignment, recipient_email: 'other@example.org' });
  f.rows.form_submission.push({ id: 's', tenant_id: tenant, form_id: 'form', survey_assignment_id: assignment, submitted_by_email: 'other@example.org' });
  const { preview, result } = await previewAndSend(f);
  assert.equal(preview.body.already_responded, false);
  assert.equal(result.code, 200);
  assert.equal(f.rows.certificate_survey_credential.length, 1);
});

test('a registered member with no response gets a personal link', async () => {
  const f = fixture();
  f.rows.member.push({ id: 'm1', tenant_id: tenant, email: 'guest@example.org' });
  const { preview, result } = await previewAndSend(f);
  assert.equal(preview.body.already_responded, false);
  assert.equal(result.code, 200);
  assert.equal(f.rows.certificate_survey_credential.length, 1);
});
test('an accepted send stays a labelled resend even after a later failed resend', async () => {
  const f = fixture();
  await previewAndSend(f);
  const second = '88888888-8888-4888-8888-888888888888';
  await previewAndSend(f, { send: async () => ({ success: false, notSubmitted: true }) }, { request_id: second, resend: true });
  assert.deepEqual(f.rows.registrant_survey_delivery.map(r => r.status), ['accepted', 'failed']);
  const third = await previewAndSend(f, {}, { request_id: '99999999-9999-4999-8999-999999999999' });
  assert.equal(third.preview.body.previous_delivery.status, 'accepted');
  assert.equal(third.result.code, 409);
});

// Reconciliation of stuck (pending/unknown) sends.
const stuckId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
function stuck(f, extra = {}) {
  f.rows.registrant_survey_delivery.push({ id: stuckId, tenant_id: tenant, booking_source: 'standard', booking_id: booking,
    assignment_id: assignment, recipient: 'guest@example.org', status: 'unknown', provider_message_id: null,
    created_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(), ...extra });
  f.rows.certificate_survey_credential.push({ id: 'cred', registrant_delivery_id: stuckId });
}
const accepted = (variables, messageId = '<msg-1@mail>', offset = 0) => ({ event: 'accepted', recipient: 'guest@example.org',
  timestamp: Date.now() / 1000 - 3000 + offset, 'user-variables': variables, message: { headers: { 'message-id': messageId } } });
const reconcileBody = extra => ({ ...input, action: 'reconcile', decision: 'check', delivery_id: stuckId, ...extra });
function events(items) { const calls = []; return { calls, fetchEvents: async (domain, params) => { calls.push([domain, params]); return { items }; } }; }
const recon = (f, body, ev, extra = {}) => invoke(f, body, { fetchEvents: ev.fetchEvents, senderDomains: async () => ['tenant.example', 'mail.iconn.app'], ...extra });

test('preview exposes the unresolved delivery id and sends are tagged for reconciliation', async () => {
  const f = fixture(); stuck(f);
  const preview = await invoke(f, { ...input, action: 'preview' });
  assert.deepEqual([preview.body.previous_delivery.id, preview.body.previous_delivery.status], [stuckId, 'unknown']);
  const g = fixture(); let sent;
  await previewAndSend(g, { send: async m => { sent = m; return { success: true, messageId: 'x' }; } });
  assert.equal(sent.registrantSurveyDelivery, request);
});
test('tagged Mailgun acceptance resolves an unknown send to accepted and unblocks a resend', async () => {
  const f = fixture(); stuck(f);
  const ev = events([accepted({ iconn_registrant_survey_delivery: 'other' }, '<other@mail>'), accepted({ iconn_registrant_survey_delivery: stuckId })]);
  const result = await recon(f, reconcileBody(), ev);
  assert.equal(result.code, 200); assert.equal(result.body.status, 'accepted');
  assert.equal(f.rows.registrant_survey_delivery[0].status, 'accepted');
  assert.equal(f.rows.registrant_survey_delivery[0].provider_message_id, 'msg-1@mail');
  assert.equal(f.rows.certificate_survey_credential[0].revoked_at, undefined);
  assert.equal(ev.calls[0][1].recipient, 'guest@example.org');
  const preview = await invoke(f, { ...input, action: 'preview' });
  assert.equal(preview.body.previous_delivery.status, 'accepted');
});
test('a recorded provider message id is also positive evidence', async () => {
  const f = fixture(); stuck(f, { status: 'pending', provider_message_id: 'msg-1@mail' });
  const result = await recon(f, reconcileBody(), events([accepted({})]));
  assert.equal(result.body.status, 'accepted');
});
test('no, ambiguous or untagged evidence never accepts; explicit confirmation records not sent and withdraws the link', async () => {
  for (const items of [[], [accepted({})], [accepted({ iconn_registrant_survey_delivery: stuckId }), accepted({ iconn_registrant_survey_delivery: stuckId }, '<msg-2@mail>')],
    [{ ...accepted({ iconn_registrant_survey_delivery: stuckId }), recipient: 'other@example.org' }]]) {
    const f = fixture(); stuck(f);
    const check = await recon(f, reconcileBody(), events(items));
    assert.equal(check.code, 200); assert.equal(check.body.resolved, false);
    assert.equal(f.rows.registrant_survey_delivery[0].status, 'unknown');
    assert.equal((await recon(f, reconcileBody({ decision: 'mark_failed' }), events(items))).code, 409, 'confirmation required');
    assert.equal(f.rows.registrant_survey_delivery[0].status, 'unknown');
    const failed = await recon(f, reconcileBody({ decision: 'mark_failed', confirmed: true }), events(items));
    assert.equal(failed.code, 200); assert.equal(failed.body.status, 'failed');
    assert.equal(f.rows.registrant_survey_delivery[0].status, 'failed');
    assert.ok(f.rows.certificate_survey_credential[0].revoked_at);
    assert.equal((await invoke(f, { ...input, action: 'preview' })).body.previous_delivery, null);
  }
});
test('mark failed re-checks the provider and records acceptance when evidence appeared', async () => {
  const f = fixture(); stuck(f);
  const result = await recon(f, reconcileBody({ decision: 'mark_failed', confirmed: true }), events([accepted({ iconn_registrant_survey_delivery: stuckId })]));
  assert.equal(result.body.status, 'accepted');
  assert.equal(f.rows.certificate_survey_credential[0].revoked_at, undefined);
});
test('recent pending sends, provider errors, stale ids and permissions change nothing', async () => {
  const f = fixture(); stuck(f, { status: 'pending', created_at: new Date().toISOString() });
  assert.equal((await recon(f, reconcileBody({ decision: 'mark_failed', confirmed: true }), events([]))).code, 409);
  assert.equal(f.rows.registrant_survey_delivery[0].status, 'pending');
  const g = fixture(); stuck(g);
  const down = await recon(g, reconcileBody({ decision: 'mark_failed', confirmed: true }), { fetchEvents: async () => { throw Error('down'); } });
  assert.equal(down.code, 503);
  assert.equal((await recon(g, reconcileBody({ delivery_id: request }), events([]))).code, 409);
  assert.equal((await recon(g, reconcileBody({ decision: 'mark_failed', confirmed: true }), events([]), { adminAccess: async () => false })).code, 403);
  assert.equal(g.rows.registrant_survey_delivery[0].status, 'unknown');
  const truncated = await recon(g, reconcileBody(), events(Array.from({ length: 300 }, () => accepted({}))));
  assert.equal(truncated.body.provider_history_incomplete, true);
  const none = await recon(fixture(), reconcileBody(), events([]));
  assert.equal(none.body.status, null);
});
test('an unavailable tenant domain does not hide fallback-domain evidence; other errors stay conservative', async () => {
  const byDomain = (tenantError, fallbackItems) => ({ fetchEvents: async domain => {
    if (domain === 'tenant.example') throw tenantError;
    return { items: fallbackItems };
  } });
  for (const message of ['Mailgun Events API error: 404 - {}', 'Mailgun Events API error: 403 - {}']) {
    const f = fixture(); stuck(f);
    const found = await recon(f, reconcileBody(), byDomain(new Error(message), [accepted({ iconn_registrant_survey_delivery: stuckId })]));
    assert.equal(found.body.status, 'accepted');
    const g = fixture(); stuck(g);
    const failed = await recon(g, reconcileBody({ decision: 'mark_failed', confirmed: true }), byDomain(new Error(message), []));
    assert.equal(failed.body.status, 'failed');
  }
  const f = fixture(); stuck(f);
  const found = await recon(f, reconcileBody(), byDomain(new Error('timeout'), [accepted({ iconn_registrant_survey_delivery: stuckId })]));
  assert.equal(found.body.status, 'accepted', 'exact evidence resolves even if another domain failed');
  const g = fixture(); stuck(g);
  assert.equal((await recon(g, reconcileBody({ decision: 'mark_failed', confirmed: true }), byDomain(new Error('timeout'), []))).code, 503);
  assert.equal(g.rows.registrant_survey_delivery[0].status, 'unknown');
});
