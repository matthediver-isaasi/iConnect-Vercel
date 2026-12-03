import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

// Exercises the swap RPC against real locking/capacity SQL in a disposable
// database. Never runs against a live project.
test('cancellation ticket swap RPC enforces price, capacity and scope without financial changes', { timeout: 60000 }, async () => {
  const h = await createLocalPostgresHarness('ticket-swap-');
  const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'pipe' });
  let started = false;
  let db;
  const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const tenant = uuid(1), event = uuid(2), cx = uuid(3), cxStd = uuid(4), cxDay = uuid(5), cxVip = uuid(6);
  try {
    run('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres']);
    run('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'postgres.log'), '-o',
      `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']);
    started = true;
    db = new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' });
    await db.connect();
    await db.query(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
      CREATE TABLE event(id uuid PRIMARY KEY,tenant_id uuid,available_seats integer,pricing_config jsonb);
      CREATE TABLE complex_event(id uuid PRIMARY KEY,tenant_id uuid);
      CREATE TABLE complex_event_ticket_class(id uuid PRIMARY KEY,tenant_id uuid,complex_event_id uuid,name text,
        price numeric,is_free boolean,is_group_ticket boolean,available_count integer,is_unlimited_tickets boolean);
      CREATE TABLE booking(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid,event_id uuid,member_id uuid,
        ticket_class_id text,ticket_class_name text,ticket_price numeric,status text,total_cost numeric,
        stripe_payment_intent_id text,voucher_amount numeric,training_fund_amount numeric);
      CREATE TABLE complex_event_booking(LIKE booking INCLUDING ALL);
      CREATE TABLE booking_cancellation_request(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid,
        booking_id uuid,booking_source text,status text DEFAULT 'pending',reviewed_by text,reviewed_at timestamptz,
        review_notes text);
      CREATE TABLE sales_commercial_allocation(id uuid PRIMARY KEY,tenant_id uuid,sale_id uuid,
        event_reference_kind text,event_id uuid,ticket_type_id text);
      CREATE TABLE sales_commercial_allocation_movement(id uuid DEFAULT gen_random_uuid(),tenant_id uuid,
        allocation_id uuid,movement_kind text,places integer);
      CREATE TABLE sales_commercial_allocation_booking(tenant_id uuid,booking_kind text,booking_id uuid);
      CREATE TABLE event_funnel_order_booking(tenant_id uuid,booking_source text,booking_id uuid);
      CREATE TABLE sales_commercial_allocation_invitation(tenant_id uuid,booking_id uuid);
    `);
    const commercial = await readFile(new URL('../../supabase/migrations/20260910_sales_commercial_allocation.sql', import.meta.url), 'utf8');
    await db.query(commercial.slice(commercial.indexOf('CREATE VIEW public.sales_commercial_allocation_totals AS'),
      commercial.indexOf('CREATE OR REPLACE FUNCTION public.sales_capacity_state(')));
    const start = commercial.indexOf('CREATE OR REPLACE FUNCTION public.sales_capacity_state(');
    await db.query(commercial.slice(start, commercial.indexOf('END $$;', start) + 7));
    await db.query(await readFile(new URL('../../supabase/migrations/202712130001_cancellation_ticket_swap.sql', import.meta.url), 'utf8'));
    await db.query(await readFile(new URL('../../supabase/migrations/202712130002_cancellation_ticket_swap_purchase_context.sql', import.meta.url), 'utf8'));
    for (const role of ['anon', 'authenticated', 'service_role']) {
      const grants = (await db.query(`SELECT
        has_function_privilege($1, 'public.swap_cancellation_request_ticket(uuid,uuid,text,text,text,text,boolean,text)', 'EXECUTE') AS swap,
        has_function_privilege($1, 'public.cancellation_swap_price_minor(boolean,numeric)', 'EXECUTE') AS helper`, [role])).rows[0];
      assert.deepEqual(grants, { swap: role === 'service_role', helper: role === 'service_role' });
    }

    const tickets = [
      { id: 'std', name: 'Standard', price: 100, is_free: false, available_count: 5, is_unlimited_tickets: false },
      { id: 'day', name: 'Day Pass', price: 100, is_free: false, available_count: 2, is_unlimited_tickets: false },
      { id: 'vip', name: 'VIP', price: 250, is_free: false, is_unlimited_tickets: true },
      { id: 'grp', name: 'Group', price: 100, is_free: false, is_unlimited_tickets: true, is_group_ticket: true },
    ];
    await db.query('INSERT INTO event VALUES($1,$2,40,$3)', [event, tenant, { ticket_classes: tickets }]);
    const book = async (ticket, extra = {}) => (await db.query(`INSERT INTO booking(tenant_id,event_id,ticket_class_id,ticket_class_name,
      ticket_price,status,total_cost,stripe_payment_intent_id,voucher_amount,training_fund_amount)
      VALUES($1,$2,$3,$4,100,$5,100,'pi_1',10,20) RETURNING id`,
      [tenant, event, ticket, extra.name || ticket, extra.status || 'confirmed'])).rows[0].id;
    const request = async (bookingId, source = 'booking') => (await db.query(
      'INSERT INTO booking_cancellation_request(tenant_id,booking_id,booking_source) VALUES($1,$2,$3) RETURNING id',
      [tenant, bookingId, source])).rows[0].id;
    const swap = (req, from, to, override = false) => db.query(
      'SELECT swap_cancellation_request_ticket($1,$2,$3,$4,$5,$6,$7,$8) s',
      [tenant, req, from, to, 'admin@example.invalid', 'note', override, override ? 'Restricted' : null]);
    const remaining = async ticket => (await db.query("SELECT sales_capacity_state('simple',$1,$2) s", [event, ticket])).rows[0].s.remaining;

    const target = await book('std', { name: 'Standard' });
    const req = await request(target);
    const purchase = async (requestId, tenantId = tenant, role = 'service_role') => {
      // No direct table privileges are granted to service_role in this fixture.
      await db.query('BEGIN');
      try {
        assert.ok(['service_role', 'anon', 'authenticated'].includes(role));
        await db.query(`SET LOCAL ROLE ${role}`);
        return (await db.query('SELECT public.cancellation_ticket_swap_purchase_context($1,$2) AS context',
          [tenantId, requestId])).rows[0].context;
      } finally {
        await db.query('ROLLBACK');
      }
    };
    assert.equal((await db.query("SELECT has_table_privilege('service_role','public.event_funnel_order_booking','SELECT') AS allowed")).rows[0].allowed, false);
    assert.deepEqual(await purchase(req), { shared_checkout: false, sales_allocation: false });
    await assert.rejects(purchase(req, uuid(99)), { code: 'P0002' });
    await assert.rejects(purchase(uuid(98)), { code: 'P0002' });
    await assert.rejects(purchase(req, null), { code: '22023' });
    for (const role of ['anon', 'authenticated']) {
      await assert.rejects(purchase(req, tenant, role), { code: '42501' });
    }
    // A link on a different tenant/source cannot restrict this booking.
    await db.query('INSERT INTO event_funnel_order_booking VALUES($1,$2,$3),($4,$5,$3)',
      [uuid(99), 'booking', target, tenant, 'complex_event_booking']);
    assert.deepEqual(await purchase(req), { shared_checkout: false, sales_allocation: false });
    await book('day'); // Day Pass: 1 of 2 left.
    assert.equal(await remaining('std'), 4);
    assert.equal(await remaining('day'), 1);

    await assert.rejects(swap(req, 'std', 'vip'), { code: '22023', message: /cost the same/ });
    await assert.rejects(swap(req, 'std', 'grp'), { code: '22023', message: /Group tickets/ });
    await assert.rejects(swap(req, 'day', 'vip'), { code: 'PT409', message: /ticket changed/ });

    const before = (await db.query('SELECT total_cost,stripe_payment_intent_id,voucher_amount,training_fund_amount,status FROM booking WHERE id=$1', [target])).rows[0];
    const result = (await swap(req, 'std', 'day', true)).rows[0].s;
    assert.equal(result.to_ticket_class_name, 'Day Pass');
    assert.equal(result.from_ticket_class_name, 'Standard');
    const after = (await db.query('SELECT * FROM booking WHERE id=$1', [target])).rows[0];
    assert.equal(after.ticket_class_id, 'day');
    assert.equal(after.ticket_class_name, 'Day Pass');
    // No financial reversal: payment evidence and status are untouched.
    assert.deepEqual({ total_cost: after.total_cost, stripe_payment_intent_id: after.stripe_payment_intent_id,
      voucher_amount: after.voucher_amount, training_fund_amount: after.training_fund_amount, status: after.status }, before);
    assert.equal((await db.query('SELECT available_seats FROM event WHERE id=$1', [event])).rows[0].available_seats, 40);
    // Original place freed, target place consumed.
    assert.equal(await remaining('std'), 5);
    assert.equal(await remaining('day'), 0);
    const closed = (await db.query('SELECT * FROM booking_cancellation_request WHERE id=$1', [req])).rows[0];
    assert.equal(closed.status, 'swapped');
    assert.equal(closed.swap_eligibility_overridden, true);
    assert.equal(closed.swap_eligibility_reason, 'Restricted');
    assert.equal(closed.swap_to_ticket_class_name, 'Day Pass');
    assert.equal(closed.reviewed_by, 'admin@example.invalid');
    await assert.rejects(swap(req, 'day', 'std'), { code: 'PT409', message: /already been swapped/ });

    // Sold-out target is blocked.
    const other = await book('std');
    const otherReq = await request(other);
    await assert.rejects(swap(otherReq, 'std', 'day'), { code: '23514', message: /sold out/ });
    assert.equal((await db.query('SELECT ticket_class_id FROM booking WHERE id=$1', [other])).rows[0].ticket_class_id, 'std');
    assert.equal((await db.query('SELECT status FROM booking_cancellation_request WHERE id=$1', [otherReq])).rows[0].status, 'pending');

    // Out-of-scope bookings.
    await db.query('INSERT INTO event_funnel_order_booking VALUES($1,$2,$3)', [tenant, 'booking', other]);
    assert.deepEqual(await purchase(otherReq), { shared_checkout: true, sales_allocation: false });
    await assert.rejects(swap(otherReq, 'std', 'day'), { code: 'PT409', message: /Shared checkout/ });
    const allocated = await book('std');
    const allocatedReq = await request(allocated);
    await db.query("INSERT INTO sales_commercial_allocation_booking VALUES($1,'simple',$2)", [tenant, allocated]);
    assert.deepEqual(await purchase(allocatedReq), { shared_checkout: false, sales_allocation: true });
    await assert.rejects(swap(allocatedReq, 'std', 'day'), { code: 'PT409', message: /Allocation-backed/ });

    // Complex events use the ticket class table.
    await db.query('INSERT INTO complex_event VALUES($1,$2)', [cx, tenant]);
    await db.query(`INSERT INTO complex_event_ticket_class VALUES
      ($1,$4,$5,'Full',50,false,false,null,true),($2,$4,$5,'Day',50,false,false,1,false),($3,$4,$5,'VIP',80,false,false,null,true)`,
      [cxStd, cxDay, cxVip, tenant, cx]);
    const cxBooking = (await db.query(`INSERT INTO complex_event_booking(tenant_id,event_id,ticket_class_id,ticket_class_name,ticket_price,status)
      VALUES($1,$2,$3,'Full',50,'confirmed') RETURNING id`, [tenant, cx, cxStd])).rows[0].id;
    const cxReq = await request(cxBooking, 'complex_event_booking');
    assert.deepEqual(await purchase(cxReq), { shared_checkout: false, sales_allocation: false });
    await assert.rejects(swap(cxReq, cxStd, cxVip), { code: '22023' });
    assert.equal((await swap(cxReq, cxStd, cxDay)).rows[0].s.to_ticket_class_name, 'Day');
    assert.equal((await db.query('SELECT ticket_class_id FROM complex_event_booking WHERE id=$1', [cxBooking])).rows[0].ticket_class_id, cxDay);
    await db.query('INSERT INTO sales_commercial_allocation_invitation VALUES($1,$2)', [tenant, cxBooking]);
    assert.deepEqual(await purchase(cxReq), { shared_checkout: false, sales_allocation: true });

    // Legacy installations may omit these three optional purchase tables.
    await db.query('DROP TABLE event_funnel_order_booking, sales_commercial_allocation_booking, sales_commercial_allocation_invitation');
    assert.deepEqual(await purchase(req), { shared_checkout: false, sales_allocation: false });

    for (const role of ['anon', 'authenticated']) {
      assert.equal((await db.query(`SELECT has_function_privilege($1,
        'swap_cancellation_request_ticket(uuid,uuid,text,text,text,text,boolean,text)','EXECUTE') ok`, [role])).rows[0].ok, false);
    }
  } finally {
    await db?.end().catch(() => {});
    if (started) run('pg_ctl', ['-D', h.data, '-m', 'immediate', '-w', 'stop']);
    await h.cleanup();
  }
});
