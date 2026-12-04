import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';
import { exerciseEventEmailAudiences } from './eventEmailAudience.postgres.scenarios.mjs';

test('real PostgreSQL ticket admission, publication, leases and immutable confirmation retry evidence', { timeout: 30000 }, async () => {
  const h = await createLocalPostgresHarness('email-audience-');
  const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'pipe' });
  const sql = name => readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8');
  const tenant = randomUUID(), event = randomUUID(), order = randomUUID(), bookingIds = [randomUUID(), randomUUID()];
  let started = false, db;
  try {
    run('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres']);
    run('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'postgres.log'), '-o',
      `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']);
    started = true;
    db = new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' });
    await db.connect();
    await db.query(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      CREATE TABLE event(id uuid PRIMARY KEY,tenant_id uuid,pricing_config jsonb);
      CREATE TABLE complex_event(id uuid PRIMARY KEY,tenant_id uuid);
      CREATE TABLE complex_event_ticket_class(id uuid PRIMARY KEY,complex_event_id uuid,name text);
      CREATE TABLE booking(id uuid PRIMARY KEY,tenant_id uuid,event_id uuid,status text,ticket_class_id text,attendee_email text);
      CREATE TABLE complex_event_booking(LIKE booking INCLUDING ALL);
      CREATE TABLE complex_event_session(id uuid,complex_event_id uuid);
      CREATE TABLE event_agenda_item(id uuid,event_id uuid);
      CREATE TABLE event_funnel_order(tenant_id uuid,id uuid,state text,PRIMARY KEY(tenant_id,id));
      CREATE TABLE event_funnel_order_booking(tenant_id uuid,order_id uuid,booking_source text,booking_id uuid,event_id uuid,
        UNIQUE(tenant_id,booking_source,booking_id));
      CREATE TABLE event_funnel_delivery(tenant_id uuid,order_id uuid,kind text,state text,lease_token uuid,
        lease_until timestamptz,next_attempt_at timestamptz);
      CREATE TABLE event_email(id uuid PRIMARY KEY,tenant_id uuid,event_id uuid,email_type text,
        is_enabled boolean,is_complex_event boolean DEFAULT false,subject text,body text,cc text);
      CREATE TABLE scheduled_email(id uuid DEFAULT gen_random_uuid(),event_email_id uuid,booking_id uuid,attendee_email text,
        scheduled_send_time timestamptz,status text,session_id uuid,training_target_snapshot text,
        follow_up_target_key text,follow_up_target_snapshot text,follow_up_booking_table text);
    `);
    await db.query(await sql('202701230020_event_funnel_confirmations.sql'));
    await db.query('ALTER TABLE event_funnel_confirmation ADD COLUMN redacted_at timestamptz');
    await db.query(await sql('202701230022_event_funnel_integration_steps.sql'));
    await db.query(await sql('202701230024_event_funnel_confirmation_receipts.sql'));
    // Install the real cancellation helper and current no-tenant-column scope
    // patch without unrelated Zoom/accounting migrations.
    const cancellation = await sql('202701230040_event_funnel_cancelled_delivery.sql');
    const from = cancellation.indexOf('CREATE FUNCTION public.event_funnel_suppress_cancelled_delivery');
    const to = cancellation.indexOf('REVOKE ALL ON FUNCTION', from);
    assert.ok(from > 0 && to > from);
    await db.query(cancellation.slice(from, to));
    await db.query(`ALTER TABLE event_funnel_confirmation DROP CONSTRAINT event_funnel_confirmation_state_check,
      ADD CHECK(state IN ('pending','writing','delivered','needs_review','cancelled'))`);
    await db.query(await sql('202711280001_event_funnel_event_email_scope.sql'));
    await db.query('ALTER TABLE event_email DROP COLUMN tenant_id');
    await db.query('INSERT INTO event VALUES($1,$2,$3)', [event, tenant, { ticket_classes: [{ id: 'A' }, { id: 'B' }] }]);
    await db.query("INSERT INTO event_funnel_order VALUES($1,$2,'confirmed')", [tenant, order]);
    for (const kind of ['integrations', 'confirmations']) await db.query(
      "INSERT INTO event_funnel_delivery(tenant_id,order_id,kind,state) VALUES($1,$2,$3,'pending')", [tenant, order, kind]);
    for (const id of bookingIds) {
      await db.query("INSERT INTO booking VALUES($1,$2,$3,'confirmed','A','same-address@example.test')", [id, tenant, event]);
      await db.query("INSERT INTO event_funnel_order_booking VALUES($1,$2,'booking',$3,$4)", [tenant, order, id, event]);
    }
    await exerciseEventEmailAudiences({ db, sql, tenant, fixtureOrder: { order, event, bookingIds } });
  } finally {
    if (db) await db.end();
    if (started) run('pg_ctl', ['-D', h.data, '-m', 'immediate', '-w', 'stop']);
    await h.cleanup();
  }
});
