import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

// Same minimal stand-ins as the base entitlement migration test, then the
// email ledger on top of the real base migration.
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T = uuid(1), MEMBER_TIER = uuid(11), VERSION = uuid(12), DEFINITION = uuid(13), GUEST_SESSION = uuid(14), MEMBER_SESSION = uuid(15);
const SIGNED_IN = uuid(4), LATER = uuid(5), OTHER = uuid(6);
const B1 = uuid(20), B2 = uuid(21);

test('complimentary membership revocation: unused benefits only, recorded once, service-only', { timeout: 60000 }, async () => {
  const h = await createLocalPostgresHarness('funnel-membership-revoke-');
  const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'pipe' });
  const migration = name => readFile(new URL(`./${name}`, import.meta.url), 'utf8');
  let started = false, db;
  try {
    run('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres']);
    run('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'postgres.log'), '-o', `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']);
    started = true;
    db = new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' });
    await db.connect();
    await db.query(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      CREATE TABLE organization(id uuid PRIMARY KEY,tenant_id uuid NOT NULL);
      CREATE TABLE member(id uuid PRIMARY KEY,tenant_id uuid NOT NULL,email text,organization_id uuid);
      CREATE TABLE membership_tier_config(id uuid PRIMARY KEY,tenant_id uuid,name text,structure_scope_type text,is_active boolean DEFAULT true);
      CREATE TABLE organisation_membership_history(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid,organization_id uuid,
        config_id uuid,membership_year text,annual_cost numeric,final_cost numeric,vat_amount numeric,total_with_vat numeric,currency text,
        payment_status text,payment_method text,paid_at timestamptz,stripe_payment_intent_id text,billing_agreement_id uuid,
        proposal_membership jsonb,membership_payment_quote_id uuid);
      CREATE TABLE member_membership_history(LIKE organisation_membership_history INCLUDING DEFAULTS);
      ALTER TABLE member_membership_history DROP COLUMN organization_id, ADD COLUMN member_id uuid;
      CREATE TABLE event_funnel_definition(id uuid PRIMARY KEY,tenant_id uuid,name text);
      CREATE TABLE event_funnel_version(id uuid PRIMARY KEY,tenant_id uuid,definition_id uuid,graph jsonb,UNIQUE(tenant_id,id));
      CREATE TABLE event_funnel_session(id uuid PRIMARY KEY,tenant_id uuid,member_id uuid,journey jsonb,UNIQUE(tenant_id,id));
      CREATE TABLE event_funnel_order(id uuid PRIMARY KEY,tenant_id uuid,session_id uuid,version_id uuid,state text,
        snapshot jsonb,created_at timestamptz DEFAULT now(),UNIQUE(tenant_id,id));
      CREATE TABLE event_funnel_order_booking(tenant_id uuid,order_id uuid,booking_id uuid,node_id text,
        booking_source text DEFAULT 'booking',event_id uuid DEFAULT '00000000-0000-4000-8000-000000000070');
      CREATE TABLE event(id uuid PRIMARY KEY,tenant_id uuid,title text,start_date date);
      CREATE TABLE complex_event(id uuid PRIMARY KEY,tenant_id uuid,title text,start_date date);
      INSERT INTO event VALUES('00000000-0000-4000-8000-000000000070','00000000-0000-4000-8000-000000000001','Spring Conference','2027-04-01');
      CREATE TABLE event_funnel_reversal(id uuid PRIMARY KEY,tenant_id uuid,order_id uuid,state text DEFAULT 'reserved',
        allocations jsonb,cancelled_at timestamptz);
      CREATE TABLE membership_payment_quote(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid,member_id uuid,organization_id uuid,quote jsonb);
      CREATE TABLE form_submission(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid,member_id uuid,payment_meta jsonb);
      CREATE TABLE membership_fee_token(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid,member_id uuid,organization_id uuid,cost_breakdown jsonb);
      CREATE TABLE member_membership_start(id uuid PRIMARY KEY);
    `);
    const startSql = await migration('202612310022_member_membership_start.sql');
    const startAt = startSql.indexOf('CREATE FUNCTION public.create_member_start(');
    await db.query('SET check_function_bodies=off');
    await db.query(startSql.slice(startAt, startSql.indexOf('END $$;', startAt) + 7));
    await db.query('RESET check_function_bodies');
    const journeySql = await migration('202701230004_event_funnel_journey.sql');
    const start = journeySql.indexOf('CREATE FUNCTION public.event_funnel_apply_journey(');
    await db.query(journeySql.slice(start, journeySql.indexOf('END $$;', start) + 7));
    await db.query(await migration('202701270001_event_funnel_membership_entitlements.sql'));
    const ledger = await migration('202712090001_event_funnel_membership_email_ledger.sql');
    await db.query(ledger);
    const revocation = await migration('202712100001_event_funnel_membership_revocation.sql');
    await db.query(revocation);
    await assert.rejects(db.query(revocation), /already installed/);
    await db.query('ROLLBACK').catch(() => {});

    await db.query(`INSERT INTO member VALUES($1,$2,'member@example.test',NULL)`, [SIGNED_IN, T]);
    await db.query(`INSERT INTO membership_tier_config VALUES($1,$2,'Individual','member',true)`, [MEMBER_TIER, T]);
    const graph = { entry: 'source', nodes: [
      { id: 'source', type: 'source', requires: [] },
      { id: 'buyer', type: 'membership', requires: [], membership: { scheduleId: MEMBER_TIER, scope: 'member', recipientMode: 'purchaser' } },
      { id: 'each', type: 'membership', requires: [], membership: { scheduleId: MEMBER_TIER, scope: 'member', recipientMode: 'attendees' } },
    ] };
    await db.query(`INSERT INTO event_funnel_definition VALUES($1,$2,'Spring conference')`, [DEFINITION, T]);
    await db.query(`INSERT INTO event_funnel_version VALUES($1,$2,$3,$4)`, [VERSION, T, DEFINITION, graph]);
    const decisions = { decisions: { buyer: 'accept', each: 'accept' } };
    await db.query(`INSERT INTO event_funnel_session VALUES($1,$2,NULL,$3),($4,$2,$5,$3)`, [GUEST_SESSION, T, decisions, MEMBER_SESSION, SIGNED_IN]);

    const buyer = (email, bookingIds = [B1, B2]) => ({ nodeId: 'buyer', scheduleId: MEMBER_TIER, scope: 'member', recipientMode: 'purchaser',
      qualifyingNodeIds: ['source'], recipients: [{ kind: 'email', email, bookingIds }] });
    const each = recipients => ({ nodeId: 'each', scheduleId: MEMBER_TIER, scope: 'member', recipientMode: 'attendees',
      qualifyingNodeIds: ['source'], recipients });
    let orderN = 30;
    const order = async (list, { session = GUEST_SESSION, confirm = true } = {}) => {
      const id = uuid(orderN++);
      await db.query(`INSERT INTO event_funnel_order VALUES($1,$2,$3,$4,'confirming',$5)`, [id, T, session, VERSION, {
        purchaser: { email: 'Guest@Example.test ' }, memberships: list,
        lines: [{ nodeId: 'source', registrations: [{ id: B1, row: { attendee_email: 'guest@example.test' } },
          { id: B2, row: { attendee_email: 'friend@example.test' } }] }] }]);
      await db.query(`INSERT INTO event_funnel_order_booking VALUES($1,$2,$3,'source'),($1,$2,$4,'source')`, [T, id, B1, B2]);
      if (confirm) await db.query(`UPDATE event_funnel_order SET state='confirmed' WHERE id=$1`, [id]);
      return id;
    };
    const rejects = async (list, code, options = {}) => {
      const id = await order(list, { ...options, confirm: false });
      await assert.rejects(db.query(`UPDATE event_funnel_order SET state='confirmed' WHERE id=$1`, [id]), { code });
    };

    const ADMIN = uuid(9);
    const revoke = (id, reason = 'Booked in error', member = ADMIN) => db.query(
      'SELECT event_funnel_membership_revoke($1,$2,$3,NULL,$4,$5) r', [T, id, member, 'Admin Person', reason]);
    const ent = async email => (await db.query('SELECT * FROM event_funnel_membership_entitlement WHERE recipient_email=$1 ORDER BY granted_at DESC LIMIT 1', [email])).rows[0];

    // Unused benefit: revoked once, recorded, and no longer offered or claimable.
    await order([buyer('guest@example.test')]);
    const unused = await ent('guest@example.test');
    await assert.rejects(revoke(unused.id, '   '), { code: '22023' });
    await assert.rejects(revoke(unused.id, 'x', null), { code: '22023' });
    await assert.rejects(revoke(uuid(99)), { code: 'P0002' });
    const done = (await revoke(unused.id)).rows[0].r;
    assert.equal(done.state, 'revoked');
    assert.equal(done.alreadyRevoked, false);
    const after = await ent('guest@example.test');
    assert.equal(after.withdrawal_reason, 'admin_revoked');
    assert.ok(after.withdrawn_at);
    assert.equal((await revoke(unused.id, 'again')).rows[0].r.alreadyRevoked, true);
    const record = (await db.query('SELECT * FROM event_funnel_membership_revocation')).rows;
    assert.equal(record.length, 1);
    assert.equal(record[0].reason, 'Booked in error');
    assert.equal(record[0].revoked_by_name, 'Admin Person');
    await assert.rejects(db.query(`UPDATE event_funnel_membership_revocation SET reason='x'`), { code: '23514' });
    await assert.rejects(db.query('DELETE FROM event_funnel_membership_revocation'), { code: '23514' });
    await db.query(`INSERT INTO member VALUES($1,$2,'guest@example.test',NULL)`, [LATER, T]);
    assert.equal((await db.query(`SELECT pending_event_funnel_membership($1,'member',$2,$3) e`, [T, LATER, MEMBER_TIER])).rows[0].e, null);
    assert.equal((await db.query('SELECT event_funnel_membership_claim_email($1,$2) n', [T, LATER])).rows[0].n, 0);

    // Report context: booker, funnel and the qualifying booking's event, tenant-scoped.
    const report = (await db.query('SELECT event_funnel_membership_report($1) r', [T])).rows[0].r;
    const entry = report.find(r => r.entitlementId === unused.id);
    assert.equal(entry.purchaserEmail, 'guest@example.test');
    assert.equal(entry.funnelName, 'Spring conference');
    assert.deepEqual(entry.events, [{ id: uuid(70), kind: 'simple', title: 'Spring Conference', startDate: '2027-04-01' }]);
    assert.deepEqual((await db.query('SELECT event_funnel_membership_report($1) r', [uuid(2)])).rows[0].r, []);

    // Redeemed benefit cannot be revoked.
    await order([buyer('guest@example.test')]);
    const toUse = await ent('guest@example.test');
    await db.query(`INSERT INTO member_membership_history(tenant_id,member_id,config_id,membership_year,final_cost,total_with_vat,funnel_membership)
      VALUES($1,$2,$3,'2027',0,0,$4)`, [T, LATER, MEMBER_TIER,
      { entitlementId: toUse.id, scheduleId: MEMBER_TIER, orderId: toUse.order_id, originalBaseNetMinor: 4000, originalBaseVatMinor: 800 }]);
    await assert.rejects(revoke(toUse.id), { code: 'PT409', message: /already been redeemed/ });

    // A benefit held by a membership payment in progress cannot be revoked.
    await db.query(`INSERT INTO member VALUES($1,$2,'friend@example.test',NULL)`, [OTHER, T]);
    await order([each([{ kind: 'email', email: 'friend@example.test', bookingIds: [B2] }])]);
    const held = await ent('friend@example.test');
    await db.query(`INSERT INTO membership_payment_quote(tenant_id,member_id,quote) VALUES($1,$2,$3)`, [T, OTHER,
      { simResult: { config: { id: MEMBER_TIER }, funnelMembership: { entitlementId: held.id, scheduleId: MEMBER_TIER, scope: 'member' } } }]);
    await assert.rejects(revoke(held.id), { code: 'PT409', message: /payment in progress/ });

    // A benefit already withdrawn by a booking cancellation is not revoked again.
    await db.query(`DELETE FROM member WHERE id=$1`, [LATER]);
    const cancelled = await order([buyer('guest@example.test', [B1])]);
    const reversal = uuid(60);
    await db.query(`INSERT INTO event_funnel_reversal(id,tenant_id,order_id,allocations) VALUES($1,$2,$3,$4)`,
      [reversal, T, cancelled, JSON.stringify([{ source: 'booking', id: B1 }])]);
    await db.query(`UPDATE event_funnel_reversal SET cancelled_at=now() WHERE id=$1`, [reversal]);
    const withdrawn = (await db.query('SELECT * FROM event_funnel_membership_entitlement WHERE order_id=$1', [cancelled])).rows[0];
    assert.equal(withdrawn.withdrawal_reason, 'originating_booking_cancelled');
    await assert.rejects(revoke(withdrawn.id), { code: 'PT409', message: /already withdrawn/ });
    assert.equal((await db.query('SELECT count(*)::int n FROM event_funnel_membership_revocation')).rows[0].n, 1);

    for (const role of ['anon', 'authenticated']) {
      await db.query(`SET ROLE ${role}`);
      await assert.rejects(db.query('SELECT event_funnel_membership_revoke_ready()'), { code: '42501' });
      await assert.rejects(db.query('SELECT event_funnel_membership_report($1)', [T]), { code: '42501' });
      await assert.rejects(revoke(unused.id), { code: '42501' });
      await assert.rejects(db.query('SELECT * FROM event_funnel_membership_revocation'), { code: '42501' });
      await db.query('RESET ROLE');
    }
    await db.query('SET ROLE service_role');
    assert.equal((await db.query('SELECT event_funnel_membership_revoke_ready() r')).rows[0].r, true);
    assert.equal((await db.query('SELECT count(*)::int n FROM event_funnel_membership_revocation')).rows[0].n, 1);
    assert.ok((await db.query('SELECT event_funnel_membership_report($1) r', [T])).rows[0].r.length >= 4);
    await assert.rejects(db.query(`UPDATE event_funnel_membership_entitlement SET withdrawn_at=now(),withdrawal_reason='admin_revoked'`), { code: '42501' });
    await db.query('RESET ROLE');
  } finally {
    await db?.end().catch(() => {});
    if (started) run('pg_ctl', ['-D', h.data, '-m', 'immediate', 'stop']);
    await h.cleanup?.();
  }
});
