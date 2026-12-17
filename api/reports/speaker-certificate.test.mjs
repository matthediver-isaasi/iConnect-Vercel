import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { handleSpeakerCertificate } from '../_routes/reports/speaker-certificate.js';
import { createSpeakerAwardsReprocessHandler } from '../_routes/reports/speaker-awards-reprocess.js';
import { createEventSpeakersReportHandler } from '../_routes/reports/event-speakers.js';

const TENANT = '11111111-1111-4111-8111-111111111111';
const EVENT_ID = '22222222-2222-4222-8222-222222222222';
const SPEAKER_ID = '33333333-3333-4333-8333-333333333333';
const REC_ID = '44444444-4444-4444-8444-444444444444';
const GRANT_ID = '55555555-5555-4555-8555-555555555555';
const REQ_ID = '66666666-6666-4666-8666-666666666666';
const SAMPLE_PDF = Buffer.from('%PDF-1.4\n% speaker test pdf\n%%EOF');
const SAMPLE_SHA = createHash('sha256').update(SAMPLE_PDF).digest('hex');

function mockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; },
    send(data) { this.body = data; return this; },
  };
  return res;
}

function makeQuery(rows, { error = null, single = false, onUpdate, onSelect } = {}) {
  const state = { filters: {}, updatePatch: null };
  const builder = {
    select(cols) { onSelect?.(cols); return builder; },
    eq(k, v) { state.filters[k] = v; return builder; },
    in(k, v) { state.filters[k] = v; return builder; },
    order() { return builder; },
    limit() { return builder; },
    range(from, to) {
      if (error) return Promise.resolve({ data: null, error, status: 500 });
      const slice = rows.slice(from, to + 1);
      return Promise.resolve({ data: slice, error: null, status: 200 });
    },
    update(patch) {
      state.updatePatch = patch;
      return builder;
    },
    maybeSingle() {
      if (error) return Promise.resolve({ data: null, error });
      if (state.updatePatch && onUpdate) {
        return Promise.resolve({ data: onUpdate(state.updatePatch, state.filters), error: null });
      }
      return Promise.resolve({ data: rows[0] || null, error: null });
    },
    single() {
      if (error) return Promise.resolve({ data: null, error });
      if (state.updatePatch && onUpdate) {
        return Promise.resolve({ data: onUpdate(state.updatePatch, state.filters), error: null });
      }
      return Promise.resolve({ data: rows[0] || null, error: null });
    },
    then(resolve, reject) {
      if (error) return Promise.resolve({ data: null, error }).then(resolve, reject);
      if (state.updatePatch && onUpdate) {
        return Promise.resolve({ data: onUpdate(state.updatePatch, state.filters), error: null }).then(resolve, reject);
      }
      return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
    },
  };
  return builder;
}

function makeCertificateFixture({ memberId = null, speakerEmail = 'external.speaker@example.org', latestDelivery = null, claimResult = null } = {}) {
  const updates = [];
  const sentEmails = [];
  const rpcCalls = [];
  const recRow = {
    id: REC_ID,
    tenant_id: TENANT,
    event_type: 'event',
    event_id: EVENT_ID,
    agenda_item_id: null,
    speaker_id: SPEAKER_ID,
    member_id: memberId,
    status: 'active',
    certificate_status: 'issued',
    certificate_template_id: '77777777-7777-4777-8777-777777777777',
    snapshot: {
      speaker_name: 'Dr External Speaker',
      speaker_email: speakerEmail,
      event_title: 'Annual Conference',
      template: { name: 'Speaker Certificate 2026' },
    },
    pdf_path: `${TENANT}/${REC_ID}.pdf`,
    pdf_sha256: SAMPLE_SHA,
    issued_at: '2026-12-01T10:00:00Z',
    error: null,
  };

  const db = {
    from(table) {
      if (table === 'speaker_recognition') return makeQuery([recRow]);
      if (table === 'speaker') return makeQuery([{ id: SPEAKER_ID, full_name: 'Dr External Speaker', email: speakerEmail, member_id: memberId }]);
      if (table === 'member') return makeQuery(memberId ? [{ id: memberId, first_name: 'Member', last_name: 'Speaker', email: 'member@example.org' }] : []);
      if (table === 'speaker_certificate_delivery') {
        return makeQuery(latestDelivery ? [latestDelivery] : [], {
          onUpdate(patch, filters) {
            updates.push({ patch, filters });
            return {
              id: '88888888-8888-4888-8888-888888888888',
              status: patch.status,
              recipient: speakerEmail,
              created_at: '2026-12-11T08:00:00Z',
              updated_at: patch.updated_at,
              error: patch.error || null,
              provider_message_id: patch.provider_message_id || null,
            };
          },
        });
      }
      return makeQuery([]);
    },
    rpc(name, args) {
      rpcCalls.push({ name, args });
      if (claimResult) return Promise.resolve({ data: claimResult, error: null });
      return Promise.resolve({
        data: {
          claimed: true,
          delivery: { id: '88888888-8888-4888-8888-888888888888', status: 'pending', recipient: args.p_recipient },
        },
        error: null,
      });
    },
    storage: {
      from() {
        return {
          download: async () => ({
            data: { arrayBuffer: async () => SAMPLE_PDF },
            error: null,
          }),
        };
      },
    },
  };

  const deps = {
    db,
    contextFor: async () => ({ tenantId: TENANT, isAuthenticated: true, memberId: 'admin-1', roleId: 'role-1' }),
    adminAccess: async () => true,
    featureAccess: async () => true,
    send: async (payload) => {
      sentEmails.push(payload);
      return { success: true, id: 'msg-123', renderedSubject: payload.subject, renderedHtml: payload.html };
    },
  };

  return { deps, updates, sentEmails, rpcCalls, recRow };
}

test('speaker certificate GET returns metadata for external speaker with email', async () => {
  const { deps } = makeCertificateFixture({ memberId: null, speakerEmail: 'external.speaker@example.org' });
  const res = mockRes();
  await handleSpeakerCertificate({ method: 'GET', query: { recognition_id: REC_ID } }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.available, true);
  assert.equal(res.body.can_send, true);
  assert.equal(res.body.recipient, 'external.speaker@example.org');
  assert.equal(res.body.template_name, 'Speaker Certificate 2026');
  assert.match(res.body.fingerprint, /^[a-f0-9]{64}$/);
});

test('speaker certificate POST preview returns verified PDF and rejects stale fingerprint', async () => {
  const { deps } = makeCertificateFixture();
  const metaRes = mockRes();
  await handleSpeakerCertificate({ method: 'GET', query: { recognition_id: REC_ID } }, metaRes, deps);

  const staleRes = mockRes();
  await handleSpeakerCertificate({
    method: 'POST',
    body: { recognition_id: REC_ID, action: 'preview', expected_fingerprint: '0'.repeat(64) },
  }, staleRes, deps);
  assert.equal(staleRes.statusCode, 409);

  const pdfRes = mockRes();
  await handleSpeakerCertificate({
    method: 'POST',
    body: { recognition_id: REC_ID, action: 'preview', expected_fingerprint: metaRes.body.fingerprint },
  }, pdfRes, deps);
  assert.equal(pdfRes.statusCode, 200);
  assert.equal(pdfRes.headers['Content-Type'], 'application/pdf');
  assert.deepEqual(pdfRes.body, SAMPLE_PDF);
});

test('speaker certificate POST send claims atomically, emails PDF, and only updates granted columns', async () => {
  const { deps, updates, sentEmails, rpcCalls } = makeCertificateFixture();
  const metaRes = mockRes();
  await handleSpeakerCertificate({ method: 'GET', query: { recognition_id: REC_ID } }, metaRes, deps);

  const sendRes = mockRes();
  await handleSpeakerCertificate({
    method: 'POST',
    body: {
      recognition_id: REC_ID,
      action: 'send',
      expected_fingerprint: metaRes.body.fingerprint,
      confirmed: true,
      request_id: REQ_ID,
      deliberate_resend: false,
    },
  }, sendRes, deps);

  assert.equal(sendRes.statusCode, 200);
  assert.equal(sendRes.body.success, true);
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].name, 'claim_speaker_certificate_delivery');
  assert.equal(rpcCalls[0].args.p_purpose, 'speaker');
  assert.equal(sentEmails.length, 1);
  assert.equal(sentEmails[0].to, 'external.speaker@example.org');
  assert.equal(sentEmails[0].attachments[0].filename, 'speaker-certificate.pdf');
  // Narrow column-grant invariant: finalization update only writes granted columns.
  assert.equal(updates.length, 1);
  assert.deepEqual(
    Object.keys(updates[0].patch).sort(),
    ['error', 'provider_message_id', 'rendered_email', 'status', 'updated_at'],
  );
});

test('speaker certificate POST test-send uses isolated test purpose and prefixes subject', async () => {
  const { deps, sentEmails, rpcCalls } = makeCertificateFixture();
  const metaRes = mockRes();
  await handleSpeakerCertificate({ method: 'GET', query: { recognition_id: REC_ID } }, metaRes, deps);

  const testRes = mockRes();
  await handleSpeakerCertificate({
    method: 'POST',
    body: {
      recognition_id: REC_ID,
      action: 'test-send',
      expected_fingerprint: metaRes.body.fingerprint,
      confirmed: true,
      request_id: REQ_ID,
      test_recipient: 'admin@bnms.org.uk',
    },
  }, testRes, deps);

  assert.equal(testRes.statusCode, 200);
  assert.equal(rpcCalls[0].args.p_purpose, 'test');
  assert.equal(sentEmails[0].to, 'admin@bnms.org.uk');
  assert.match(sentEmails[0].subject, /^\[TEST\] /);
});

test('speaker awards reprocess endpoint reconciles awards, resets stale recognition marker, issues pending certificates, and resends award emails', async () => {
  let processed = false;
  let synced = false;
  let issuedCount = 0;
  let swept = false;
  let resentGrant = null;
  const eventUpdates = [];

  const db = {
    from(table) {
      if (table === 'event') {
        return makeQuery(
          [{
            id: EVENT_ID,
            tenant_id: TENANT,
            is_training: false,
            speaker_ids: [SPEAKER_ID],
            speaker_recognition_processed_at: '2026-12-11T11:25:01Z',
          }],
          {
            onUpdate(patch, filters) {
              eventUpdates.push({ patch, filters });
              return null;
            },
          },
        );
      }
      if (table === 'speaker') return makeQuery([{ id: SPEAKER_ID, full_name: 'Dr Speaker', email: 's@example.org', member_id: null }]);
      if (table === 'speaker_recognition') return makeQuery([{ id: REC_ID, status: 'active', certificate_status: 'pending' }]);
      return makeQuery([]);
    },
  };

  const handler = createSpeakerAwardsReprocessHandler({
    db,
    contextFor: async () => ({ tenantId: TENANT, isAuthenticated: true, memberId: 'admin-1', roleId: 'role-1' }),
    adminAccess: async () => true,
    featureAccess: async () => true,
    collectIds: async () => [SPEAKER_ID],
    processEventAwards: async () => { processed = true; },
    syncRecognition: async () => {
      assert.equal(eventUpdates.length, 1, 'speaker_recognition_processed_at should be cleared before syncRecognition');
      assert.deepEqual(eventUpdates[0].patch, { speaker_recognition_processed_at: null });
      synced = true;
    },
    issueCertificate: async () => { issuedCount += 1; return true; },
    sweepNotifications: async () => { swept = true; },
    resendAwardEmail: async ({ grantId }) => { resentGrant = grantId; return { ok: true, status: 200, sent_to: ['member@example.org'] }; },
  });

  const reprocessRes = mockRes();
  await handler({
    method: 'POST',
    body: { action: 'reprocess', event_type: 'event', event_id: EVENT_ID, speaker_id: SPEAKER_ID },
  }, reprocessRes);
  assert.equal(reprocessRes.statusCode, 200);
  assert.equal(processed, true);
  assert.equal(synced, true);
  assert.equal(issuedCount, 1);
  assert.equal(swept, true);
  assert.equal(reprocessRes.body.certificates_issued, 1);

  const resendRes = mockRes();
  await handler({
    method: 'POST',
    body: { action: 'resend-award-email', grant_id: GRANT_ID, confirmed: true },
  }, resendRes);
  assert.equal(resendRes.statusCode, 200);
  assert.equal(resentGrant, GRANT_ID);
});

test('event-speakers report lists speakers and degrades gracefully if delivery audit table is not yet installed', async () => {
  const db = {
    from(table) {
      if (table === 'event') {
        return makeQuery([{
          id: EVENT_ID, title: 'Autumn Meeting', start_date: '2026-11-10', end_date: '2026-11-10',
          is_training: false, speaker_ids: [SPEAKER_ID], speaker_award_config: { enabled: true },
        }]);
      }
      if (table === 'complex_event') {
        return makeQuery([], {
          onSelect(cols) {
            assert.doesNotMatch(String(cols), /\bspeaker_ids\b/, 'complex_event has no speaker_ids column');
          },
        });
      }
      if (table === 'event_agenda_item') return makeQuery([]);
      if (table === 'speaker_award_grant') return makeQuery([]);
      if (table === 'speaker_recognition') {
        return makeQuery([{
          id: REC_ID, event_type: 'event', event_id: EVENT_ID, agenda_item_id: null,
          speaker_id: SPEAKER_ID, member_id: null, status: 'active', certificate_status: 'issued',
          certificate_template_id: '77777777-7777-4777-8777-777777777777',
          issued_at: '2026-11-11T09:00:00Z', snapshot: { template: { name: 'Speaker Cert' } },
        }]);
      }
      if (table === 'speaker') {
        return makeQuery([{ id: SPEAKER_ID, full_name: 'Prof Jane Doe', email: 'jane@example.org', organization: 'UCL', member_id: null }]);
      }
      if (table === 'speaker_certificate_delivery') {
        return makeQuery([], { error: { code: '42P01', message: 'relation does not exist' } });
      }
      return makeQuery([]);
    },
  };

  const handler = createEventSpeakersReportHandler({
    db,
    contextFor: async () => ({ tenantId: TENANT, isAuthenticated: true, memberId: 'admin-1', roleId: 'role-1' }),
    adminAccess: async () => true,
    featureAccess: async () => true,
  });

  const res = mockRes();
  await handler({ method: 'GET', query: { eventId: EVENT_ID } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.delivery_audit_available, false);
  assert.equal(res.body.speakers.length, 1);
  assert.equal(res.body.speakers[0].speaker_name, 'Prof Jane Doe');
  assert.equal(res.body.speakers[0].recipient_email, 'jane@example.org');
  assert.equal(res.body.speakers[0].recognition.certificate_status, 'issued');
});
