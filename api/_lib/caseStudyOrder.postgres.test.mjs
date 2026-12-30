// Runs the case study migrations against a throwaway local PostgreSQL cluster.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

const sql = (name) => readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8');

test('case study video side and ordering migration', { timeout: 120000 }, async () => {
  const h = await createLocalPostgresHarness('case-study-order-');
  const command = (name, args) => {
    const result = spawnSync(name, args, { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  };
  let started = false;
  let db;
  try {
    command('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres']);
    command('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'postgres.log'), '-o',
      `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']);
    started = true;
    db = new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' });
    await db.connect();
    await db.query('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; GRANT USAGE ON SCHEMA public TO service_role;');
    await db.query(sql('202801240001_case_studies.sql'));
    await db.query("UPDATE case_study SET display_order = 5"); // the featured story leads despite this
    await db.query("INSERT INTO case_study (slug, organisation_name, display_order) VALUES ('b', 'B', 2), ('a', 'A', 1)");

    const migration = sql('202802060001_case_study_video_side_order.sql');
    await db.query(migration);
    const read = async () => (await db.query('SELECT id, slug, video_side, revision FROM case_study ORDER BY display_order, created_at, id')).rows;
    const slugs = async () => (await read()).map((r) => r.slug);
    assert.deepEqual(await slugs(), ['graduate-futures-institute', 'a', 'b']);
    assert.ok((await read()).every((r) => r.video_side === 'left' && r.revision === 1));

    const before = (await read()).map((r) => r.id);
    const after = [before[2], before[0], before[1]];
    const reorder = (ids, previous) => db.query('SELECT case_study_reorder($1::uuid[], $2::uuid[])', [ids, previous]);
    for (const role of ['anon', 'authenticated']) {
      await db.query(`SET ROLE ${role}`);
      await assert.rejects(reorder(after, before), /permission denied/);
      await db.query('RESET ROLE');
    }
    await db.query('SET ROLE service_role');
    await assert.rejects(reorder(after.slice(1), before), { code: 'PT409' });
    await assert.rejects(reorder([before[0], before[0], before[1]], before), { code: 'PT409' });
    assert.deepEqual((await read()).map((r) => r.id), before);
    await reorder(after, before);
    assert.deepEqual((await read()).map((r) => r.id), after);
    await assert.rejects(reorder(before, before), { code: 'PT409' });
    await db.query('RESET ROLE');

    await db.query(migration); // a second run keeps the order set by hand
    assert.deepEqual((await read()).map((r) => r.id), after);
  } finally {
    await db?.end().catch(() => {});
    if (started) command('pg_ctl', ['-D', h.data, '-m', 'immediate', '-w', 'stop']);
    await h.cleanup?.();
  }
});
