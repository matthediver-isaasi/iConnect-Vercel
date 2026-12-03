import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyCandidates, readOnlySimulationClient, main } from './plan-bnms-post-grace-guest-overrides.mjs';

const BNMS = 'ff2df806-b321-4254-b651-3af11fccf1db';
const snapshot = changeRole => ({ config: { renewal_open_days: 90, renewal_grace_days: 90, renewal_disable_login: true,
  renewal_change_role: changeRole, renewal_fallback_role_id: null, start_mode: 'immediate' } });
const rolling = (id, end, extra = {}) => ({ id, tenant_id: BNMS, member_id: `m-${id}`, status: 'active',
  billing_period: 'annual', term_key: id, term_end_date: end,
  membership_renewal_date: new Date(Date.parse(`${end}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10),
  commitment_snapshot: snapshot(false), expiry_enforced_at: null, ...extra });

test('only past-grace change_role=false reconstructed terms are candidates; enforced, guest-policy and in-grace terms are not', () => {
  const found = classifyCandidates({ today: '2026-12-03', assignments: [], histories: [
    rolling('past', '2026-08-01'), rolling('in-grace', '2026-10-01'),
    rolling('enforced', '2026-01-01', { expiry_enforced_at: '2026-04-01' }),
    rolling('already-guest-policy', '2026-01-01', { commitment_snapshot: snapshot(true) }),
    rolling('other-tenant', '2026-01-01', { tenant_id: 'other' }),
    rolling('cancelled', '2026-01-01', { status: 'cancelled' }),
  ] });
  assert.deepEqual(found.map(c => [c.history.id, c.basis, c.graceEnd]), [['past', 'reconstructed_snapshot', '2026-10-31']]);
});

test('dry-run simulation client refuses writes and RPCs', () => {
  const real = { from: () => ({ select() { return this; }, insert() { throw new Error('real write'); } }) };
  const client = readOnlySimulationClient(real, { overrides: [], journal: [] });
  assert.throws(() => client.from('member').insert({}), /Dry run attempted insert/);
  assert.throws(() => client.from('member').select('*').update({}), /Dry run attempted update/);
  assert.throws(() => client.rpc('apply_annual_expiry_role'), /Dry run attempted an RPC/);
});

test('apply and verify require the approved plan hash', async () => {
  await assert.rejects(main(['--force']), /Supported/);
  await assert.rejects(main(['--emit-apply-sql', `--plan-sha256=${'0'.repeat(64)}`]), /hash does not match|ENOENT/);
});
