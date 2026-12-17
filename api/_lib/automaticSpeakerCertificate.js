import { createHash } from 'node:crypto';
import { handleSpeakerCertificate } from '../_routes/reports/speaker-certificate.js';

// Server-only adapter. Never expose the injected context through an HTTP route.
// Sends an issued speaker certificate automatically once per recognition row,
// reusing the immutable speaker_certificate_delivery ledger so manual resends
// and concurrent workers never double-send.
export async function sendAutomaticSpeakerCertificate(db, row, handler = handleSpeakerCertificate) {
  if (!row || row.status !== 'active' || row.certificate_status !== 'issued' || !row.pdf_path) {
    return { status: 'not_issued' };
  }
  const previous = await db.from('speaker_certificate_delivery')
    .select('id, status')
    .eq('tenant_id', row.tenant_id)
    .eq('recognition_id', row.id)
    .eq('purpose', 'speaker')
    .in('status', ['accepted', 'pending', 'unknown'])
    .limit(1);
  if (previous.error) {
    // If the delivery ledger migration is not installed yet, fail gracefully
    // without blocking certificate PDF issuance.
    if (previous.error.code === '42P01' || previous.error.code === 'PGRST205') {
      return { status: 'ineligible', reason: 'Speaker certificate delivery ledger unavailable' };
    }
    throw previous.error;
  }
  const existing = previous.data?.[0];
  if (existing?.status === 'accepted') return { status: 'already_sent' };
  if (existing && ['pending', 'unknown'].includes(existing.status)) {
    return { status: 'reconciliation_required', reason: 'Previous speaker certificate delivery needs reconciliation' };
  }

  const identity = { recognition_id: row.id };
  const deps = {
    db,
    contextFor: async () => ({ tenantId: row.tenant_id, isAuthenticated: true }),
    adminAccess: async () => true,
    featureAccess: async () => true,
    actor: 'system:speaker-certificate',
  };

  async function call(method, body) {
    let status = 200;
    let result;
    const res = {
      setHeader() {},
      status(code) { status = code; return this; },
      json(value) { result = value; return this; },
    };
    await handler({ method, query: identity, body }, res, deps);
    if (status >= 500) throw new Error(result?.error || 'Speaker certificate service unavailable');
    return { status, result };
  }

  const preview = await call('GET');
  if (preview.status !== 200) {
    throw new Error(preview.result?.error || 'Speaker certificate eligibility check failed');
  }
  const info = preview.result;
  if (info.latest_delivery?.status === 'accepted') return { status: 'already_sent' };
  if (['pending', 'unknown'].includes(info.latest_delivery?.status)) {
    return { status: 'reconciliation_required', reason: 'Previous speaker certificate delivery needs reconciliation' };
  }
  if (!info.can_send) {
    return { status: 'ineligible', reason: info.send_reason || info.reason || 'Speaker has no valid email address' };
  }

  // Deterministic request_id: concurrent workers seeing the same last delivery
  // claim the exact same request; a retry after a definite failure gets a fresh one.
  const digest = createHash('sha256').update(
    `${row.tenant_id}:${row.id}:auto:${info.latest_delivery?.id || 'first'}`,
  ).digest('hex');
  const requestId = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;

  const sent = await call('POST', {
    ...identity,
    action: 'send',
    confirmed: true,
    expected_fingerprint: info.fingerprint,
    request_id: requestId,
    deliberate_resend: false,
  });
  if (!sent.result?.success) {
    throw new Error(sent.result?.error || 'Automatic speaker certificate send did not succeed');
  }
  return { status: 'accepted' };
}
