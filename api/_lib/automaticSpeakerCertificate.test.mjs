import test from 'node:test';
import assert from 'node:assert/strict';
import { sendAutomaticSpeakerCertificate } from './automaticSpeakerCertificate.js';

const baseRow = {
  id: '11111111-1111-4111-8111-111111111111',
  tenant_id: '22222222-2222-4222-8222-222222222222',
  status: 'active',
  certificate_status: 'issued',
  pdf_path: '22222222-2222-4222-8222-222222222222/11111111-1111-4111-8111-111111111111.pdf',
};

function fixture({ existing = null, tableError = null, info = {}, failSend = false } = {}) {
  const calls = [];
  const db = {
    from(table) {
      assert.equal(table, 'speaker_certificate_delivery');
      const q = {
        select() { return q; },
        eq() { return q; },
        in() { return q; },
        limit() {
          if (tableError) return Promise.resolve({ data: null, error: tableError });
          return Promise.resolve({ data: existing ? [existing] : [], error: null });
        },
      };
      return q;
    },
  };
  const handler = async (req, res) => {
    calls.push({ method: req.method, query: req.query, body: req.body });
    if (req.method === 'GET') {
      return res.status(200).json({
        recognition_id: baseRow.id,
        available: true,
        can_send: true,
        fingerprint: 'fp-speaker-1',
        latest_delivery: null,
        ...info,
      });
    }
    return res.status(failSend ? 502 : 200).json(
      failSend ? { success: false, error: 'provider failure' } : { success: true },
    );
  };
  return { db, handler, calls };
}

test('issued active speaker certificate sends automatically once without deliberate_resend', async () => {
  const f = fixture();
  const res = await sendAutomaticSpeakerCertificate(f.db, baseRow, f.handler);
  assert.equal(res.status, 'accepted');
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[0].method, 'GET');
  assert.equal(f.calls[1].method, 'POST');
  assert.equal(f.calls[1].body.action, 'send');
  assert.equal(f.calls[1].body.confirmed, true);
  assert.equal(f.calls[1].body.deliberate_resend, false);
  assert.equal(f.calls[1].body.expected_fingerprint, 'fp-speaker-1');
  assert.match(f.calls[1].body.request_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('non-issued or revoked recognition rows are never emailed', async () => {
  for (const row of [
    { ...baseRow, status: 'revoked' },
    { ...baseRow, certificate_status: 'pending' },
    { ...baseRow, pdf_path: null },
  ]) {
    const f = fixture();
    assert.equal((await sendAutomaticSpeakerCertificate(f.db, row, f.handler)).status, 'not_issued');
    assert.equal(f.calls.length, 0);
  }
});

test('prior accepted delivery skips automatic send without calling handler', async () => {
  const f = fixture({ existing: { id: 'd1', status: 'accepted' } });
  assert.equal((await sendAutomaticSpeakerCertificate(f.db, baseRow, f.handler)).status, 'already_sent');
  assert.equal(f.calls.length, 0);
});

test('pending or unknown deliveries require reconciliation and never resend blindly', async () => {
  for (const status of ['pending', 'unknown']) {
    const f = fixture({ existing: { id: 'd1', status } });
    assert.equal((await sendAutomaticSpeakerCertificate(f.db, baseRow, f.handler)).status, 'reconciliation_required');
    assert.equal(f.calls.length, 0);
  }
});

test('speakers without a valid email are skipped cleanly without throwing', async () => {
  const f = fixture({ info: { can_send: false, send_reason: 'Speaker has no valid email address.' } });
  const res = await sendAutomaticSpeakerCertificate(f.db, baseRow, f.handler);
  assert.equal(res.status, 'ineligible');
  assert.match(res.reason, /no valid email/i);
  assert.equal(f.calls.length, 1);
});

test('missing delivery ledger fails gracefully without blocking issuance', async () => {
  const f = fixture({ tableError: { code: '42P01', message: 'relation does not exist' } });
  const res = await sendAutomaticSpeakerCertificate(f.db, baseRow, f.handler);
  assert.equal(res.status, 'ineligible');
  assert.equal(f.calls.length, 0);
});

test('provider failures remain retryable and concurrent attempts share deterministic request_id', async () => {
  const a = fixture({ failSend: true });
  const b = fixture();
  await assert.rejects(() => sendAutomaticSpeakerCertificate(a.db, baseRow, a.handler), /provider failure/);
  const ok = await sendAutomaticSpeakerCertificate(b.db, baseRow, b.handler);
  assert.equal(ok.status, 'accepted');
  assert.equal(a.calls[1].body.request_id, b.calls[1].body.request_id);
});
