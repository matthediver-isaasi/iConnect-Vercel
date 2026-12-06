import test from 'node:test';
import assert from 'node:assert/strict';
import { buildConfirmationQrHtml } from './eventConfirmationEmail.js';

test('complex confirmation emits one booking code, not separate session QR cards', async () => {
  const token = 'b'.repeat(48), calls = [];
  const db = { rpc: async (name, args) => {
    calls.push({ name, args });
    return { data: name === 'complex_booking_qr_ready' ? true : token, error: null };
  } };
  const html = await buildConfirmationQrHtml(
    { id: 'event', tenant_id: 'tenant', is_complex: true },
    { id: 'booking' }, 'event', { db, strict: true });
  assert.equal((html.match(/<img\b/g) || []).length, 1);
  assert.ok(html.includes(`token=${token}`));
  assert.match(html, /conference arrival and session check-in/);
  assert.doesNotMatch(html, /relevant code at each session/);
  assert.deepEqual(calls.map(c => c.name), ['complex_booking_qr_ready', 'complex_booking_qr_prepare']);
  assert.deepEqual(calls[1].args, { p_tenant: 'tenant', p_booking: 'booking' });
});
test('confirmation QR failure is explicit, not fallback to an unrelated session code', async () => {
  const db = { rpc: async name => name === 'complex_booking_qr_ready'
    ? { data: true, error: null } : { data: null, error: { code: '57014' } } };
  await assert.rejects(buildConfirmationQrHtml({ tenant_id: 'tenant', is_complex: true },
    { id: 'booking' }, 'event', { db }), { status: 503 });
});
