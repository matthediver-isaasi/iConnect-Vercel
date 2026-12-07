import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

const read = file => readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');

// The installed baseline: the original guard plus the cancellation-commit patch.
function baselineGuardSql() {
  const base = read('202701230016_event_funnel_invoice_delivery.sql');
  const guard = base.match(/CREATE FUNCTION public\.event_funnel_booking_financial_guard\(\)[\s\S]*?END \$\$;/);
  assert.ok(guard, 'baseline guard definition found');
  const commit = read('202701230029_event_funnel_cancellation_commit.sql');
  const patch = commit.match(/DO \$\$\nDECLARE def text;[\s\S]*?\nEND \$\$;/);
  assert.ok(patch, 'cancellation commit patch found');
  return `${guard[0]}\n${patch[0]}`;
}

test('real PostgreSQL: event deletion may detach only cancelled shared-checkout registrations', async () => {
  const h = await createLocalPostgresHarness('funnel-event-delete-detach-');
  const run = (cmd, args, input) => { const r = spawnSync(cmd, args, { input, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  const sql = text => run('psql', ['-h', h.socket, '-p', String(h.port), '-U', 'postgres', '-d', 'postgres', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'], text);
  let started = false, c;
  const t = '00000000-0000-4000-8000-000000000001';
  const ev = '00000000-0000-4000-8000-0000000000e1', other = '00000000-0000-4000-8000-0000000000e2';
  const cev = '00000000-0000-4000-8000-0000000000c1';
  const cancelled = '00000000-0000-4000-8000-0000000000b1', active = '00000000-0000-4000-8000-0000000000b2';
  const legacy = '00000000-0000-4000-8000-0000000000b3', complexCancelled = '00000000-0000-4000-8000-0000000000b4';
  const order = '00000000-0000-4000-8000-0000000000f1';
  try {
    run('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres']);
    run('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'postgres.log'), '-o', `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']); started = true;
    sql(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;
      CREATE TABLE event(id uuid PRIMARY KEY,tenant_id uuid,status text);
      CREATE TABLE complex_event(id uuid PRIMARY KEY,tenant_id uuid,status text);
      CREATE TABLE booking(id uuid PRIMARY KEY,tenant_id uuid,event_id uuid REFERENCES event(id) ON DELETE SET NULL,
        status text,total_cost numeric,event_name text);
      CREATE TABLE complex_event_booking(id uuid PRIMARY KEY,tenant_id uuid,event_id uuid REFERENCES complex_event(id) ON DELETE SET NULL,
        status text,total_cost numeric,event_name text);
      CREATE TABLE event_funnel_order_booking(tenant_id uuid,order_id uuid,booking_source text,booking_id uuid,event_id uuid);
      CREATE TABLE event_funnel_reversal(tenant_id uuid,cancellation_xid bigint,cancelled_at timestamptz,allocations jsonb);
      GRANT SELECT,UPDATE,DELETE ON event,complex_event,booking,complex_event_booking TO service_role;
      INSERT INTO event VALUES('${ev}','${t}','published'),('${other}','${t}','published');
      INSERT INTO complex_event VALUES('${cev}','${t}','published');
      INSERT INTO booking VALUES('${cancelled}','${t}','${ev}','cancelled',50,NULL),('${active}','${t}','${ev}','confirmed',50,NULL),
        ('${legacy}','${t}','${ev}','confirmed',20,NULL);
      INSERT INTO complex_event_booking VALUES('${complexCancelled}','${t}','${cev}','cancelled',80,NULL);
      INSERT INTO event_funnel_order_booking VALUES('${t}','${order}','booking','${cancelled}','${ev}'),
        ('${t}','${order}','booking','${active}','${ev}'),('${t}','${order}','complex_event_booking','${complexCancelled}','${cev}');`);
    sql(baselineGuardSql());
    sql(`CREATE TRIGGER event_funnel_financial_guard BEFORE UPDATE OR DELETE ON booking
        FOR EACH ROW EXECUTE FUNCTION event_funnel_booking_financial_guard();
      CREATE TRIGGER event_funnel_financial_guard BEFORE UPDATE OR DELETE ON complex_event_booking
        FOR EACH ROW EXECUTE FUNCTION event_funnel_booking_financial_guard();`);
    c = new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' }); await c.connect();
    await c.query('SET ROLE service_role');
    // Baseline: the cancelled shared-checkout booking blocks detach and delete.
    await c.query(`UPDATE event SET status='cancelling' WHERE id=$1`, [ev]);
    await assert.rejects(c.query('UPDATE booking SET event_id=NULL WHERE id=$1', [cancelled]), { code: 'PT409' });
    await assert.rejects(c.query('DELETE FROM event WHERE id=$1', [ev]), { code: 'PT409' });
    await c.query('RESET ROLE');

    const migration = read('202712280001_event_funnel_event_deletion_detach.sql');
    sql(migration);
    assert.throws(() => sql(migration), /already installed|status 3|ERROR/);
    await c.query('SET ROLE service_role');

    // Still blocked: active registration, re-parenting, financial edits, row deletion.
    await assert.rejects(c.query('UPDATE booking SET event_id=NULL WHERE id=$1', [active]), { code: 'PT409' });
    await assert.rejects(c.query('UPDATE booking SET event_id=$2 WHERE id=$1', [cancelled, other]), { code: 'PT409' });
    await assert.rejects(c.query('UPDATE booking SET event_id=NULL,total_cost=0 WHERE id=$1', [cancelled]), { code: 'PT409' });
    await assert.rejects(c.query('DELETE FROM booking WHERE id=$1', [cancelled]), { code: 'PT409' });
    // Event not being deleted: cancelled registration still cannot be detached.
    await assert.rejects(c.query('UPDATE complex_event_booking SET event_id=NULL WHERE id=$1', [complexCancelled]), { code: 'PT409' });

    // Allowed: snapshot + detach of the cancelled registration while the event is cancelling.
    await c.query(`UPDATE booking SET event_name='Deleted', event_id=NULL WHERE id=ANY($1::uuid[])`, [[cancelled, legacy]]);
    assert.deepEqual((await c.query('SELECT id,event_id,event_name FROM booking WHERE id=ANY($1::uuid[]) ORDER BY id', [[cancelled, legacy]])).rows,
      [{ id: cancelled, event_id: null, event_name: 'Deleted' }, { id: legacy, event_id: null, event_name: 'Deleted' }]);
    // The immutable shared-checkout link keeps its original event.
    await c.query('RESET ROLE');
    assert.equal((await c.query('SELECT event_id FROM event_funnel_order_booking WHERE booking_id=$1', [cancelled])).rows[0].event_id, ev);
    await c.query('SET ROLE service_role');

    // FK ON DELETE SET NULL works once the event row is gone (complex event).
    await c.query(`UPDATE complex_event SET status='cancelling' WHERE id=$1`, [cev]);
    await c.query('DELETE FROM complex_event WHERE id=$1', [cev]);
    assert.equal((await c.query('SELECT event_id FROM complex_event_booking WHERE id=$1', [complexCancelled])).rows[0].event_id, null);

    // An event still holding an active shared-checkout registration cannot be deleted.
    await assert.rejects(c.query('DELETE FROM event WHERE id=$1', [ev]), { code: 'PT409' });
  } finally {
    if (c) await c.end().catch(() => {});
    if (started) spawnSync('pg_ctl', ['-D', h.data, '-m', 'immediate', 'stop'], { encoding: 'utf8' });
    await h.cleanup();
  }
});
