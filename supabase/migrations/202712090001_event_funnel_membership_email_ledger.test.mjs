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

test('event funnel membership email ledger: guests recorded by email, claimed once by the matching member', { timeout: 60000 }, async () => {
  const h = await createLocalPostgresHarness('funnel-membership-email-');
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
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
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
      CREATE TABLE event_funnel_order_booking(tenant_id uuid,order_id uuid,booking_id uuid,node_id text);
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
    await assert.rejects(db.query(ledger), /already installed/);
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

    // Forged email evidence is refused inside confirmation.
    await rejects([buyer('someone@example.test')], 'PT409');
    await rejects([buyer('Guest@example.test')], '22023');
    await rejects([buyer('guest@example.test')], 'PT409', { session: MEMBER_SESSION });
    await rejects([each([{ kind: 'email', email: 'friend@example.test', bookingIds: [B1] }])], 'PT409');
    await rejects([{ ...buyer('guest@example.test'), scope: 'organization' }], '22023');
    assert.equal((await db.query('SELECT count(*)::int n FROM event_funnel_membership_entitlement')).rows[0].n, 0);

    // A guest purchaser and an unmatched attendee are recorded by email.
    const first = await order([buyer('guest@example.test'), each([{ kind: 'email', email: 'friend@example.test', bookingIds: [B2] }])]);
    let rows = (await db.query('SELECT recipient_email,member_id,claimed_at FROM event_funnel_membership_entitlement ORDER BY recipient_email')).rows;
    assert.deepEqual(rows.map(r => [r.recipient_email, r.member_id, r.claimed_at]),
      [['friend@example.test', null, null], ['guest@example.test', null, null]]);
    const outcome = (await db.query('SELECT event_funnel_order_membership_outcome($1,$2) o', [T, first])).rows[0].o;
    assert.deepEqual(outcome.map(i => [i.recipientEmail, i.state]).sort(), [['friend@example.test', 'available'], ['guest@example.test', 'available']]);
    // Re-confirmation is idempotent.
    await db.query(`UPDATE event_funnel_order SET state='confirming' WHERE id=$1`, [first]);
    await db.query(`UPDATE event_funnel_order SET state='confirmed' WHERE id=$1`, [first]);
    assert.equal((await db.query('SELECT count(*)::int n FROM event_funnel_membership_entitlement')).rows[0].n, 2);

    // Unclaimed email evidence is immutable apart from claim and withdrawal.
    await assert.rejects(db.query(`UPDATE event_funnel_membership_entitlement SET recipient_email='x@example.test'`), { code: '23514' });
    await assert.rejects(db.query(`UPDATE event_funnel_membership_entitlement SET member_id=$1,claimed_at=now()`, [SIGNED_IN]), { code: '23514' });

    // Later a member record with that email appears: reads find the entry.
    await db.query(`INSERT INTO member VALUES($1,$2,' GUEST@example.test',NULL),($3,$2,'other@example.test',NULL)`, [LATER, T, OTHER]);
    const pending = (await db.query(`SELECT pending_event_funnel_membership($1,'member',$2,$3) e`, [T, LATER, MEMBER_TIER])).rows[0].e;
    assert.equal(pending.recipient_email, 'guest@example.test');
    assert.equal(pending.member_id, null, 'reads never claim');
    assert.equal((await db.query(`SELECT pending_event_funnel_membership($1,'member',$2,$3) e`, [T, OTHER, MEMBER_TIER])).rows[0].e, null);
    assert.equal((await db.query(`SELECT list_event_funnel_memberships($1,'member',$2) l`, [T, LATER])).rows[0].l[0].state, 'available');

    // A period created without the benefit is refused, and nothing is claimed.
    const history = (member, funnel, total = 0) => db.query(`INSERT INTO member_membership_history
      (tenant_id,member_id,config_id,membership_year,final_cost,total_with_vat,funnel_membership) VALUES($1,$2,$3,'2027',$4,$4,$5) RETURNING *`,
      [T, member, MEMBER_TIER, total, funnel]);
    await assert.rejects(history(LATER, null, 40), { code: 'PT409' });
    assert.equal((await db.query(`SELECT member_id FROM event_funnel_membership_entitlement WHERE id=$1`, [pending.id])).rows[0].member_id, null);
    // Another member cannot use the entry.
    const evidence = { entitlementId: pending.id, scheduleId: MEMBER_TIER, orderId: first, originalBaseNetMinor: 4000, originalBaseVatMinor: 800 };
    await assert.rejects(history(OTHER, evidence), { code: 'PT409' });
    // The matching member's next period claims and consumes it once.
    const consumed = (await history(LATER, evidence)).rows[0];
    assert.equal(consumed.payment_method, 'event_funnel_entitlement');
    const claimed = (await db.query(`SELECT member_id,claimed_at FROM event_funnel_membership_entitlement WHERE id=$1`, [pending.id])).rows[0];
    assert.equal(claimed.member_id, LATER);
    assert.ok(claimed.claimed_at);
    assert.equal((await db.query(`SELECT pending_event_funnel_membership($1,'member',$2,$3) e`, [T, LATER, MEMBER_TIER])).rows[0].e, null);
    await history(LATER, null, 40);
    await assert.rejects(db.query(`UPDATE event_funnel_membership_entitlement SET member_id=$1 WHERE id=$2`, [OTHER, pending.id]), { code: '23514' });

    // Reservation by a payment quote claims the attendee's entry first.
    await db.query(`INSERT INTO member VALUES($1,$2,'friend@example.test',NULL)`, [uuid(8), T]);
    const friend = (await db.query(`SELECT pending_event_funnel_membership($1,'member',$2,$3) e`, [T, uuid(8), MEMBER_TIER])).rows[0].e;
    await db.query(`INSERT INTO membership_payment_quote(tenant_id,member_id,quote) VALUES($1,$2,$3)`, [T, uuid(8),
      { simResult: { config: { id: MEMBER_TIER }, funnelMembership: { entitlementId: friend.id, scheduleId: MEMBER_TIER, scope: 'member' } } }]);
    assert.equal((await db.query(`SELECT member_id FROM event_funnel_membership_entitlement WHERE id=$1`, [friend.id])).rows[0].member_id, uuid(8));

    // Cancelling every qualifying booking withdraws an unclaimed email entry.
    const second = await order([buyer('guest@example.test', [B1])]);
    const reversal = uuid(60);
    await db.query(`INSERT INTO event_funnel_reversal(id,tenant_id,order_id,allocations) VALUES($1,$2,$3,$4)`,
      [reversal, T, second, JSON.stringify([{ source: 'booking', id: B1 }])]);
    await db.query(`UPDATE event_funnel_reversal SET cancelled_at=now() WHERE id=$1`, [reversal]);
    assert.deepEqual((await db.query('SELECT event_funnel_order_membership_outcome($1,$2) o', [T, second])).rows[0].o.map(i => i.state), ['withdrawn']);
    assert.equal((await db.query(`SELECT event_funnel_membership_claim_email($1,$2) n`, [T, LATER])).rows[0].n, 0, 'withdrawn entries are never claimed');

    // Signed-in purchasers keep member-bound entries.
    await order([{ ...buyer(null), recipients: [{ kind: 'member', id: SIGNED_IN, bookingIds: [B1] }] }], { session: MEMBER_SESSION });
    rows = (await db.query(`SELECT recipient_email FROM event_funnel_membership_entitlement WHERE member_id=$1`, [SIGNED_IN])).rows;
    assert.deepEqual(rows, [{ recipient_email: null }]);

    for (const role of ['anon', 'authenticated', 'service_role']) {
      await db.query(`SET ROLE ${role}`);
      await assert.rejects(db.query('SELECT event_funnel_membership_claim_email($1,$2)', [T, LATER]), { code: '42501' });
      await db.query('RESET ROLE');
    }
    await db.query('SET ROLE service_role');
    assert.equal((await db.query('SELECT event_funnel_membership_email_ready() r')).rows[0].r, true);
    await db.query('RESET ROLE');
  } finally {
    await db?.end().catch(() => {});
    if (started) run('pg_ctl', ['-D', h.data, '-m', 'immediate', 'stop']);
    await h.cleanup?.();
  }
});
