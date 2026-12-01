import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const A = 'a'.repeat(40), B = 'b'.repeat(40), C = 'c'.repeat(40);

test('PostgreSQL funnel workers adopt a new production release only under the active contract', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'funnel-adoption-'));
  const port = String(24000 + (process.pid + 7) % 12000), data = path.join(root, 'db');
  const run = (command, args, input) => {
    const result = spawnSync(command, args, { input, encoding: 'utf8', maxBuffer: 3e6 });
    return result;
  };
  const must = (command, args, input) => {
    const result = run(command, args, input);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return result.stdout;
  };
  let running = false;
  try {
    must('initdb', ['-D', data, '-A', 'trust', '-U', 'postgres']);
    must('pg_ctl', ['-D', data, '-l', path.join(root, 'log'), '-o', `-k ${root} -p ${port} -h ''`, '-w', 'start']);
    running = true;
    const psql = ['-h', root, '-p', port, '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'];
    const sql = text => must('psql', psql, text).trim();
    const fails = text => { const r = run('psql', psql, text); assert.notEqual(r.status, 0); return r.stderr; };
    const admit = (worker, release) => JSON.parse(sql(`select event_funnel_worker_admission('${worker}',1,'${release}')`));
    const rollout = () => JSON.parse(sql(`select to_jsonb(r) from event_funnel_rollout r`));
    const readiness = () => JSON.parse(sql(`select event_funnel_readiness()`));

    // Readiness prerequisites are stubbed; this test covers admission only.
    sql(`create role anon; create role authenticated; create role service_role bypassrls;
      create function event_funnel_membership_ready() returns boolean language sql as 'select true';
      create function event_funnel_publish(uuid,uuid,integer,text,jsonb) returns jsonb language sql as 'select null::jsonb';
      create function event_funnel_maintenance() returns void language sql as '';
      create function event_funnel_recovery_claim() returns void language sql as '';
      create function event_funnel_reversal_claim() returns void language sql as '';`);
    sql(await readFile(new URL('./202702040001_event_funnel_controlled_activation.sql', import.meta.url), 'utf8'));
    const migration = await readFile(new URL('./202712060001_event_funnel_release_adoption.sql', import.meta.url), 'utf8');
    sql(migration); sql(migration);

    // Not activated: no verified release, nothing adopted, no heartbeat.
    assert.equal(admit('recovery', A).enabled, false);
    assert.equal(rollout().verified_release, null);
    assert.equal(sql('select count(*) from event_funnel_worker_health'), '0');

    // Verified but workers disabled: a different release is not adopted.
    sql(`update event_funnel_rollout set reader_version=1,worker_version=1,verified_release='${A}'`);
    assert.equal(admit('recovery', B).enabled, false);
    assert.equal(rollout().verified_release, A);

    // Active contract: the matching release reports health as before.
    sql(`update event_funnel_rollout set workers_enabled=true,purchasing_enabled=true,
      verification_evidence='{"authenticatedCheckout":"fixture","releaseUpdates":[{"at":"2026-11-30T19:56:03+00:00","from":"${C}","to":"${A}"}]}'`);
    assert.equal(admit('recovery', A).enabled, true);
    assert.equal(admit('reversals', A).enabled, true);
    assert.equal(readiness().purchasing, true);

    // A new production release is adopted and recorded; health follows once both report.
    assert.equal(admit('recovery', B).enabled, true);
    let r = rollout();
    assert.equal(r.verified_release, B);
    const last = r.verification_evidence.releaseUpdates.at(-1);
    assert.equal(last.from, A); assert.equal(last.to, B);
    assert.match(last.approvedBy, /automatic/);
    assert.equal(r.verification_evidence.authenticatedCheckout, 'fixture');
    assert.equal(r.verification_evidence.releaseUpdates.length, 2);
    assert.equal(readiness().workersHealthy, false);
    assert.equal(admit('reversals', B).enabled, true);
    assert.equal(readiness().purchasing, true);
    assert.equal(rollout().verification_evidence.releaseUpdates.length, 2, 'second worker does not re-record');

    // The outgoing deployment cannot flip production back within ten minutes.
    assert.equal(admit('recovery', A).enabled, false);
    assert.equal(rollout().verified_release, B);
    assert.equal(sql(`select release from event_funnel_worker_health where worker='recovery'`), B);
    // After ten minutes an intentional rollback is adopted.
    sql(`update event_funnel_rollout set verification_evidence=jsonb_set(verification_evidence,'{releaseUpdates,1,at}',
      to_jsonb(now()-interval '11 minutes'))`);
    assert.equal(admit('recovery', A).enabled, true);
    assert.equal(rollout().verified_release, A);

    // Invalid releases and unsupported workers/versions are refused.
    assert.equal(admit('recovery', 'not-a-sha').enabled, false);
    assert.equal(rollout().verified_release, A);
    assert.match(fails(`select event_funnel_worker_admission('recovery',2,'${C}')`), /Unsupported funnel worker/);
    assert.match(fails(`select event_funnel_worker_admission('unknown',1,'${C}')`), /Unsupported funnel worker/);
    assert.equal(rollout().verified_release, A);

    // Incomplete schema stops adoption but keeps the verified release working.
    sql('alter function event_funnel_maintenance() rename to maintenance_offline');
    assert.equal(admit('recovery', C).enabled, false);
    assert.equal(rollout().verified_release, A);
    sql('alter function maintenance_offline() rename to event_funnel_maintenance');

    // A paused purchasing switch does not stop adoption (recovery stays available),
    // but the purchasing switch itself is never changed.
    sql('update event_funnel_rollout set purchasing_enabled=false');
    assert.equal(admit('recovery', C).enabled, true);
    r = rollout();
    assert.equal(r.verified_release, C); assert.equal(r.purchasing_enabled, false); assert.equal(r.workers_enabled, true);

    // Evidence history is bounded.
    sql(`update event_funnel_rollout set verification_evidence=jsonb_set(verification_evidence,'{releaseUpdates}',
      (select jsonb_agg(jsonb_build_object('at','2026-01-01T00:00:00Z','from','x','to','y')) from generate_series(1,60)))`);
    assert.equal(admit('recovery', B).enabled, true);
    r = rollout();
    assert.equal(r.verification_evidence.releaseUpdates.length, 50);
    assert.equal(r.verification_evidence.releaseUpdates.at(-1).to, B);

    // Browser roles still cannot call admission.
    for (const role of ['anon', 'authenticated']) {
      assert.match(fails(`set role ${role}; select event_funnel_worker_admission('recovery',1,'${A}')`), /permission denied/);
    }
    const asService = sql(`set role service_role; select event_funnel_worker_admission('recovery',1,'${B}')`);
    assert.equal(JSON.parse(asService.split('\n').at(-1)).enabled, true);
  } finally {
    if (running) run('pg_ctl', ['-D', data, '-m', 'immediate', 'stop']);
    await rm(root, { recursive: true, force: true });
  }
});
