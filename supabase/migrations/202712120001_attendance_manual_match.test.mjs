import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';
import { persistAttendanceReport, buildAttendanceSnapshotIdempotencyKey } from '../../api/_lib/attendanceEngine.js';
import { applyManualAttendanceLinks, manualLinkIdempotencySuffix } from '../../api/_lib/attendanceManualLinks.js';

const MIGRATION = new URL('./202712120001_attendance_manual_match.sql', import.meta.url);

test('manual attendance links: one active link, auditable undo, immutable evidence, snapshot publication', async () => {
  const h = await createLocalPostgresHarness('attendance-manual-match-');
  const run = (cmd, args) => {
    const result = spawnSync(cmd, args, { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  };
  let started = false;
  let db;
  const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
  try {
    run('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres']);
    run('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'log'), '-o',
      `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']);
    started = true;
    db = new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' });
    await db.connect();
    await db.query("SELECT set_config('request.jwt.claim.role','service_role',false)");
    await db.query(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE SCHEMA auth;
      CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS
      $$ SELECT current_setting('request.jwt.claim.role',true) $$;`);
    const base = readFileSync('supabase/migrations/20260829_provider_neutral_attendance.sql', 'utf8');
    await db.query(base.slice(base.indexOf('CREATE TABLE IF NOT EXISTS attendance_policy'),
      base.indexOf('-- Existing Zoom links')));
    await db.query(base.slice(base.indexOf('CREATE OR REPLACE FUNCTION attendance_upsert_policy_snapshot'),
      base.indexOf('CREATE OR REPLACE FUNCTION replace_attendance_report_snapshot')));
    await db.query(readFileSync('supabase/migrations/20260830_attendance_transition_outbox.sql', 'utf8'));
    for (const file of ['202612110001_attendance_snapshot_target_conflict.sql', '202612110002_attendance_snapshot_service_claims.sql']) {
      await db.query(readFileSync(`supabase/migrations/${file}`, 'utf8'));
    }
    const migration = readFileSync(MIGRATION, 'utf8');
    await db.query(migration);
    await assert.rejects(db.query(migration), /do not replay/);

    const adapter = { rpc: async (name, args) => {
      try {
        const result = await db.query(`SELECT * FROM ${name}($1,$2,$3,$4::jsonb)`,
          [args.p_tenant_id, args.p_provider, args.p_idempotency_key, JSON.stringify(args.p_snapshot)]);
        return { data: result.rows };
      } catch (error) { return { error }; }
    } };
    const TENANT = id(1), BOOKING = id(3);
    const target = { type: 'event', id: id(2), providerTargetId: '84888960845', providerTargetType: 'meeting', thresholdMinutes: 30 };
    const bookings = [{ id: BOOKING, bookingType: 'booking' }];
    const automatic = {
      intervals: [
        { participantKey: 'provider:participant:a', providerParticipantId: 'participant:a', intervalKey: 'a', name: 'Alice', durationSeconds: 1200 },
        { participantKey: 'provider:participant:b', providerParticipantId: 'participant:b', intervalKey: 'b', name: 'Alice', durationSeconds: 1200 },
      ],
      matches: [
        { participantKey: 'provider:participant:a', matchStatus: 'unmatched' },
        { participantKey: 'provider:participant:b', matchStatus: 'unmatched' },
      ],
    };
    const save = async (links) => {
      const linked = applyManualAttendanceLinks({ ...automatic, links, bookings });
      const data = { tenantId: TENANT, provider: 'zoom', target, intervals: linked.intervals, matches: linked.matches, bookings };
      return persistAttendanceReport(adapter, {
        ...data, idempotencyKey: buildAttendanceSnapshotIdempotencyKey(data) + manualLinkIdempotencySuffix(linked.applied),
      });
    };
    const first = await save([]);
    assert.equal(first.outcomes[0].status, 'absent');
    const transitions = async () => (await db.query('SELECT count(*)::int n FROM attendance_transition_outbox')).rows[0].n;
    const transitionsBefore = await transitions();

    const insert = (ref, booking = BOOKING, targetId = first.targetId) => db.query(`INSERT INTO attendance_manual_match
      (tenant_id, provider, attendance_target_id, provider_participant_id, participant_name, booking_type, booking_id, linked_by)
      VALUES ($1,'zoom',$2,$3,'Alice','booking',$4,'tenant_user:x') RETURNING id`, [TENANT, targetId, ref, booking]);
    const a = (await insert('participant:a')).rows[0].id;
    const b = (await insert('participant:b')).rows[0].id;
    // One active link per participant, even to a different booking.
    await assert.rejects(insert('participant:a', id(4)), /duplicate key/);

    const links = async () => (await db.query(`SELECT id, provider_participant_id, booking_type, booking_id
      FROM attendance_manual_match WHERE unlinked_at IS NULL ORDER BY id`)).rows
      .map(r => ({ id: r.id, providerParticipantId: r.provider_participant_id, bookingType: r.booking_type, bookingId: r.booking_id }));
    const linkedRun = await save(await links());
    assert.equal(linkedRun.outcomes[0].status, 'attended');
    assert.equal(linkedRun.outcomes[0].durationSeconds, 2400);
    const matchRow = (await db.query(`SELECT matched_by, booking_id FROM attendance_participant_match WHERE booking_id=$1`, [BOOKING])).rows;
    assert.deepEqual(matchRow, [{ matched_by: 'admin', booking_id: BOOKING }]);
    assert.equal(await transitions(), transitionsBefore + 1, 'absent → attended is published once through the normal outbox');

    // A later provider sync (same automatic facts) re-applies the stored links.
    const resynced = await save(await links());
    assert.equal(resynced.outcomes[0].status, 'attended');
    assert.equal(await transitions(), transitionsBefore + 1);

    // Evidence is immutable; direct deletes are refused.
    await assert.rejects(db.query('UPDATE attendance_manual_match SET booking_id=$1 WHERE id=$2', [id(4), a]), /cannot be changed/);
    await assert.rejects(db.query('DELETE FROM attendance_manual_match WHERE id=$1', [a]), /retained/);
    await assert.rejects(db.query(`UPDATE attendance_manual_match SET unlinked_at=now() WHERE id=$1`, [a]), /check constraint/);

    // Undo is recorded, once.
    await db.query(`UPDATE attendance_manual_match SET unlinked_at=now(), unlinked_by='tenant_user:y', unlink_reason='admin_undo'
      WHERE id = ANY($1::uuid[])`, [[a, b]]);
    await assert.rejects(db.query(`UPDATE attendance_manual_match SET unlinked_by='tenant_user:z' WHERE id=$1`, [a]), /already undone/);
    await assert.rejects(db.query(`UPDATE attendance_manual_match SET unlink_reason='other' WHERE id=$1`, [a]), /already undone|check constraint/);
    const undone = await save(await links());
    assert.equal(undone.outcomes[0].status, 'absent');

    // Relinking after undo is allowed, and produces a new snapshot run.
    await insert('participant:a');
    const relinked = await save(await links());
    assert.notEqual(relinked.syncRunId, linkedRun.syncRunId);
    assert.equal(relinked.outcomes[0].durationSeconds, 1200);

    // Grants: service-only.
    const grants = (await db.query(`SELECT grantee, privilege_type FROM information_schema.role_table_grants
      WHERE table_name='attendance_manual_match' AND grantee IN ('anon','authenticated','service_role') ORDER BY 1,2`)).rows;
    assert.deepEqual(grants.map(g => `${g.grantee}:${g.privilege_type}`), ['service_role:INSERT', 'service_role:SELECT', 'service_role:UPDATE']);
    assert.equal((await db.query(`SELECT relrowsecurity FROM pg_class WHERE relname='attendance_manual_match'`)).rows[0].relrowsecurity, true);

    // Cascade from a deleted target is allowed.
    await db.query('DELETE FROM attendance_target WHERE id=$1', [first.targetId]);
    assert.equal((await db.query('SELECT count(*)::int n FROM attendance_manual_match')).rows[0].n, 0);
  } finally {
    if (db) await db.end();
    if (started) run('pg_ctl', ['-D', h.data, '-m', 'immediate', '-w', 'stop']);
    await h.cleanup();
  }
});
