import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

const MIGRATION = readFileSync(new URL('./202712140001_bnms_beta_invoice_operations.sql', import.meta.url), 'utf8');
const tenant = 'ff2df806-b321-4254-b651-3af11fccf1db';
const xero = '3d57dce6-2205-462f-abf6-9c7cbf00be23';
const pilotMember = '33e5d54d-162e-436d-9bff-ec6676d198f9';
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const BETA_PLAN = id(1), PILOT_PLAN = id(2), BETA_AG = id(3), PILOT_AG = id(4);
const Q = { beta: id(10), pilot: id(11), late: id(12), alphaClaimed: id(13), touched: id(14) };
const contact = id(20), invoice = id(21);
const PAUSE = '[Xero bnms-pilot-account-validation] HTTP 429: {"ErrorNumber":429,"Message":"Shared Xero rate-limit pause"}';
const identity = (queue, payment, revenue, extra = {}) => ({ queueRequestId: queue, contactId: contact, xeroTenantId: xero,
  amountMinor: 1300, currency: 'GBP', revenueCode: revenue, paymentReference: `GoCardless DD: ${payment}`,
  idempotencyKey: `inv-${payment}`, paymentIdempotencyKey: `pay-${payment}`, ...extra });

test('beta/pilot invoice ownership: approved post-queue clearance, single owner, no reclaim', { timeout: 90000 }, async () => {
  const h = await createLocalPostgresHarness('bnms-beta-invoice-ops-');
  const run = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };
  let started = false;
  const clients = [];
  try {
    run('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres']);
    run('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'postgres.log'), '-o',
      `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']);
    started = true;
    const connect = async () => {
      const c = new pg.Client({ host: h.socket, port: h.port, database: 'postgres', user: 'postgres' });
      await c.connect(); clients.push(c); return c;
    };
    const owner = await connect();
    await owner.query(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      CREATE TABLE membership_billing_agreements(id uuid PRIMARY KEY, tenant_id uuid, member_id uuid, metadata jsonb);
      CREATE TABLE membership_payment_plans(id uuid PRIMARY KEY, billing_agreement_id uuid);
      CREATE TABLE gocardless_payments(plan_id uuid, tenant_id uuid, gocardless_payment_id text, environment text,
        status text, currency text, amount_minor integer, charge_date date);
      CREATE TABLE gocardless_collection_reservations(plan_id uuid, tenant_id uuid, gocardless_payment_id text,
        billing_agreement_id uuid, amount_minor integer, currency text, due_date date, requested_charge_date date);
      CREATE TABLE bnms_dd_beta_adoption(id uuid, tenant_id uuid, plan_id uuid);
      CREATE TABLE bnms_dd_beta_release(adoption_id uuid, plan_id uuid, tenant_id uuid, evidence jsonb);
      CREATE TABLE bnms_alpha_invoice_operations(payment_id text);
      CREATE TABLE bnms_manual_invoice_operations(payment_id text);
      CREATE TABLE accounting_request_queue(id uuid PRIMARY KEY, tenant_id uuid, provider text, company_id text,
        source_type text, operation text, snapshot jsonb, resolved_snapshot jsonb, invoice_status text,
        invoice_result jsonb, created_at timestamptz);
      INSERT INTO membership_billing_agreements VALUES
        ('${BETA_AG}','${tenant}','${id(30)}','{}'),
        ('${PILOT_AG}','${tenant}','${pilotMember}','{"dd":{"accounting_migration":{"source":"bnms_pilot_existing_payment_evidence","revenue_account_code":"200"}}}');
      INSERT INTO membership_payment_plans VALUES ('${BETA_PLAN}','${BETA_AG}'),('${PILOT_PLAN}','${PILOT_AG}');
      INSERT INTO bnms_dd_beta_adoption VALUES ('${id(40)}','${tenant}','${BETA_PLAN}');
      INSERT INTO bnms_dd_beta_release VALUES ('${id(40)}','${BETA_PLAN}','${tenant}','{"accounting":{"revenueCode":"201"}}');
      INSERT INTO bnms_alpha_invoice_operations VALUES ('PMALPHA');
    `);
    const pay = async (plan, ag, pm) => {
      await owner.query(`INSERT INTO gocardless_payments VALUES ($1,$2,$3,'live','confirmed','GBP',1300,'2026-12-01')`, [plan, tenant, pm]);
      await owner.query(`INSERT INTO gocardless_collection_reservations VALUES ($1,$2,$3,$4,1300,'GBP','2026-12-01','2026-12-01')`, [plan, tenant, pm, ag]);
    };
    const queue = async (qid, source, plan, pm, { status = 'pending', error = PAUSE, created = '2026-12-02T11:54:00Z' } = {}) => owner.query(
      `INSERT INTO accounting_request_queue VALUES ($1,$2,'xero',$3,'gocardless_payment','invoice',$4,$5,$6,NULL,$7)`,
      [qid, tenant, xero, { evidence: { legacyWriteUncertain: true, ddAccountingMigration: { snapshot: { source } },
        payment: { gocardless_payment_id: pm, plan_id: plan, accounting_sync_error: error } } },
      { importedOctoberRecovery: true, invoice: { envelope: { expected: { contactId: contact } } } }, status, created]);
    const beta = 'bnms_beta_approved_existing_bank', pilot = 'bnms_pilot_existing_payment_evidence';
    await pay(BETA_PLAN, BETA_AG, 'PMBETA'); await queue(Q.beta, beta, BETA_PLAN, 'PMBETA');
    await pay(PILOT_PLAN, PILOT_AG, 'PMPILOT'); await queue(Q.pilot, pilot, PILOT_PLAN, 'PMPILOT');
    await pay(BETA_PLAN, BETA_AG, 'PMLATE'); await queue(Q.late, beta, BETA_PLAN, 'PMLATE', { created: '2026-12-03T13:00:00Z' });
    await pay(BETA_PLAN, BETA_AG, 'PMALPHA'); await queue(Q.alphaClaimed, beta, BETA_PLAN, 'PMALPHA');
    await pay(BETA_PLAN, BETA_AG, 'PMTOUCH'); await queue(Q.touched, beta, BETA_PLAN, 'PMTOUCH', { status: 'writing' });

    await owner.query(MIGRATION);
    await assert.rejects(owner.query(MIGRATION), /already installed; do not replay/);
    await owner.query('ROLLBACK');

    const clear = (qid, cohort, pm, plan, { error = PAUSE, scanned = '2026-12-03T12:00:00Z' } = {}) => owner.query(
      `INSERT INTO bnms_beta_recovery_clearance(tenant_id,cohort,queue_request_id,payment_id,plan_id,legacy_error,scan_sha256,scanned_at,approval_note)
       VALUES ($1,$2,$3,$4,$5,$6,repeat('a',64),$7,'owner approved preview')`, [tenant, cohort, qid, pm, plan, error, scanned]);
    // Clearance guards: only untouched held requests, exact legacy error, scan after queuing, no other claim.
    await assert.rejects(clear(Q.late, beta, 'PMLATE', BETA_PLAN), /scan must follow queuing/);
    await assert.rejects(clear(Q.alphaClaimed, beta, 'PMALPHA', BETA_PLAN), /already has an imported invoice claim/);
    await assert.rejects(clear(Q.touched, beta, 'PMTOUCH', BETA_PLAN), /untouched held queue request/);
    await assert.rejects(clear(Q.beta, pilot, 'PMBETA', BETA_PLAN), /untouched held queue request/);
    await assert.rejects(clear(Q.beta, beta, 'PMBETA', BETA_PLAN,
      { error: '[Xero bnms-pilot-account-validation] HTTP 429 (non-JSON response): ' }), /untouched held queue request/);
    await assert.rejects(clear(Q.beta, beta, 'PMBETA', BETA_PLAN, { error: '[Xero invoice-create] HTTP 429' }), /check constraint|untouched held queue request/);
    await clear(Q.beta, beta, 'PMBETA', BETA_PLAN);
    await clear(Q.pilot, pilot, 'PMPILOT', PILOT_PLAN);
    await assert.rejects(owner.query(`UPDATE bnms_beta_recovery_clearance SET approval_note='x'`), /immutable/);
    await assert.rejects(owner.query(`DELETE FROM bnms_beta_recovery_clearance`), /immutable/);
    await assert.rejects(owner.query(`TRUNCATE bnms_beta_recovery_clearance CASCADE`), /immutable/);

    const svc = await connect(); await svc.query('SET ROLE service_role');
    const claim = (plan, pm, ident) => svc.query('SELECT bnms_beta_claim_invoice($1,$2,$3,$4) r', [tenant, plan, pm, ident]);
    await assert.rejects(svc.query(`INSERT INTO bnms_beta_recovery_clearance(tenant_id) VALUES ('${tenant}')`), /permission denied/);
    await assert.rejects(svc.query(`INSERT INTO bnms_beta_invoice_operations(tenant_id) VALUES ('${tenant}')`), /permission denied/);
    // Preparation-stage (not fenced writing) requests cannot claim.
    await assert.rejects(claim(BETA_PLAN, 'PMBETA', identity(Q.beta, 'PMBETA', '201')), /fenced queue request/);
    await owner.query(`UPDATE accounting_request_queue SET invoice_status='writing' WHERE id IN ($1,$2)`, [Q.beta, Q.pilot]);
    await assert.rejects(claim(BETA_PLAN, 'PMBETA', identity(Q.pilot, 'PMBETA', '201')), /recovery clearance/);
    await assert.rejects(claim(BETA_PLAN, 'PMBETA', identity(Q.beta, 'PMBETA', '201', { contactId: id(99) })), /fenced queue request/);
    await assert.rejects(claim(BETA_PLAN, 'PMBETA', identity(Q.beta, 'PMBETA', '200')), /ownership mismatch/);
    await assert.rejects(claim(BETA_PLAN, 'PMBETA', identity(Q.beta, 'PMBETA', '201', { amountMinor: 1066 })), /ownership mismatch/);
    await assert.rejects(claim(BETA_PLAN, 'PMNONE', identity(Q.beta, 'PMNONE', '201')), /recovery clearance/);

    // Concurrent claims: exactly one owner receives a token.
    const other = await connect(); await other.query('SET ROLE service_role');
    const ident = identity(Q.beta, 'PMBETA', '201');
    const results = await Promise.allSettled([claim(BETA_PLAN, 'PMBETA', ident),
      other.query('SELECT bnms_beta_claim_invoice($1,$2,$3,$4) r', [tenant, BETA_PLAN, 'PMBETA', ident])]);
    const won = results.filter(r => r.status === 'fulfilled' && r.value.rows[0].r.token);
    assert.equal(won.length, 1);
    assert.match(String(results.find(r => r.status === 'rejected')?.reason), /outcome uncertain; review required; never re-POST/);
    // An unlinked claim is permanently uncertain: no reclaim, even for the same identity.
    await assert.rejects(claim(BETA_PLAN, 'PMBETA', ident), /never re-POST/);
    const op = won[0].value.rows[0].r;
    await assert.rejects(svc.query('SELECT bnms_beta_link_invoice($1,$2,$3)', [op.id, id(77), invoice]), /ownership mismatch/);
    await svc.query('SELECT bnms_beta_link_invoice($1,$2,$3)', [op.id, op.token, invoice]);
    await assert.rejects(svc.query('SELECT bnms_beta_link_invoice($1,$2,$3)', [op.id, op.token, id(22)]), /ownership mismatch/);
    const again = (await claim(BETA_PLAN, 'PMBETA', ident)).rows[0].r;
    assert.equal(again.invoice_id, invoice); assert.equal(again.token, null);
    await assert.rejects(claim(BETA_PLAN, 'PMBETA', { ...ident, idempotencyKey: 'changed' }), /identity changed/);

    // Pilot cohort binds to the pinned pilot agreement and revenue 200.
    await assert.rejects(claim(PILOT_PLAN, 'PMPILOT', identity(Q.pilot, 'PMPILOT', '201')), /ownership mismatch/);
    assert.ok((await claim(PILOT_PLAN, 'PMPILOT', identity(Q.pilot, 'PMPILOT', '200'))).rows[0].r.token);

    // No delete/update/reset path for application roles.
    await assert.rejects(svc.query('DELETE FROM bnms_beta_invoice_operations'), /permission denied/);
    await assert.rejects(svc.query('UPDATE bnms_beta_invoice_operations SET invoice_id=NULL'), /permission denied/);
    for (const role of ['anon', 'authenticated']) {
      const c = await connect(); await c.query(`SET ROLE ${role}`);
      await assert.rejects(c.query('SELECT bnms_beta_claim_invoice($1,$2,$3,$4)', [tenant, PILOT_PLAN, 'PMPILOT', {}]), /permission denied/);
      await assert.rejects(c.query('SELECT * FROM bnms_beta_recovery_clearance'), /permission denied/);
    }
  } finally {
    await Promise.all(clients.map(c => c.end().catch(() => {})));
    if (started) spawnSync('pg_ctl', ['-D', h.data, '-m', 'immediate', '-w', 'stop']);
    await h.cleanup();
  }
});
