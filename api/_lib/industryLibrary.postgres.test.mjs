// Runs migration 202801310001 against a throwaway local PostgreSQL cluster.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';
import { ONBOARDING_PERSONAS } from '../../shared/onboardingOptions.js';

test('industry content library migration', { timeout: 120000 }, async () => {
  const h = await createLocalPostgresHarness('industry-library-');
  const command = (name, args) => {
    const result = spawnSync(name, args, { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  };
  const migration = readFileSync(new URL('../../supabase/migrations/202801310001_industry_content_library.sql', import.meta.url), 'utf8');
  const generation = readFileSync(new URL('../../supabase/migrations/202802010001_industry_content_generation.sql', import.meta.url), 'utf8');
  let started = false;
  let db;
  try {
    command('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres']);
    command('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'postgres.log'), '-o',
      `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']);
    started = true;
    db = new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' });
    await db.connect();
    await db.query(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
      CREATE SCHEMA storage;
      CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean, file_size_limit bigint);
      CREATE TABLE storage.objects (bucket_id text, name text);
      ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;`);
    await db.query(migration);
    await db.query(migration); // a second run changes nothing
    await db.query('CREATE TABLE ai_usage_event (tenant_id uuid NOT NULL, operation text)');
    await db.query(generation);
    await db.query(generation);
    await db.query("INSERT INTO ai_usage_event (tenant_id, operation) VALUES (NULL, 'generation')");

    const seeded = (await db.query('SELECT code, name, description, active FROM industry ORDER BY display_order')).rows;
    assert.deepEqual(seeded.map((r) => [r.code, r.name, r.description]), ONBOARDING_PERSONAS.map((p) => [p.code, p.label, p.text]));
    assert.ok(seeded.every((r) => r.active));

    for (const role of ['anon', 'authenticated']) {
      await db.query(`SET ROLE ${role}`);
      for (const table of ['industry', 'industry_content_item', 'industry_content_asset', 'industry_content_audit']) {
        await assert.rejects(db.query(`SELECT * FROM ${table}`), /permission denied/);
      }
      await assert.rejects(db.query('SELECT industry_content_overview()'), /permission denied/);
      await db.query('RESET ROLE');
    }

    await db.query('SET ROLE service_role');
    const charity = (await db.query("SELECT id FROM industry WHERE code = 'charity'")).rows[0].id;
    const add = async (key) => (await db.query(`INSERT INTO industry_content_item (industry_id, library_key, type, title, updated_by_email)
      VALUES ($1, $2, 'news', $2, 'a@example.test') RETURNING id`, [charity, key])).rows[0].id;
    const [one, two] = [await add('news-one'), await add('news-two')];
    const set = async (ids, status) => (await db.query('SELECT industry_content_set_status($1, $2, $3, $4) AS n', [charity, ids, status, 'b@example.test'])).rows[0].n;
    assert.equal(await set([one, two], 'active'), 2);
    assert.equal(await set([one, two], 'active'), 0, 'repeating changes nothing');
    assert.equal(await set([two], 'inactive'), 1);

    const overview = async () => (await db.query('SELECT industry_content_overview() AS o')).rows[0].o;
    const row = (await overview()).find((i) => i.code === 'charity');
    assert.deepEqual([row.item_count, row.active_count], [2, 1]);

    const copy = (await db.query("SELECT industry_duplicate($1, 'charity_2', 'Charity copy', 'c@example.test') AS id", [charity])).rows[0].id;
    const copied = (await overview()).find((i) => i.id === copy);
    assert.deepEqual([copied.active, copied.item_count, copied.active_count], [false, 2, 1]);
    const keys = (await db.query('SELECT library_key FROM industry_content_item WHERE industry_id = $1 ORDER BY 1', [copy])).rows;
    assert.deepEqual(keys.map((k) => k.library_key), ['news-one', 'news-two']);

    const remove = (industry, ids) => db.query('SELECT industry_content_delete($1, $2, $3) AS n', [industry, ids, 'd@example.test']).then((r) => r.rows[0].n);
    assert.equal(await remove(copy, [one]), 0, 'an item is only deleted from its own industry');
    assert.equal(await remove(charity, [one]), 1);
    const deleted = (await db.query("SELECT actor_email, before_state->>'title' AS title, industry_id FROM industry_content_audit WHERE action = 'deleted'")).rows;
    assert.deepEqual(deleted, [{ actor_email: 'd@example.test', title: 'news-one', industry_id: charity }]);
    const actions = (await db.query('SELECT action, count(*)::int AS n FROM industry_content_audit WHERE record_id = $1 GROUP BY action ORDER BY action', [two])).rows;
    assert.deepEqual(actions.map((a) => a.action), ['activated', 'created', 'deactivated']);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM industry_content_audit WHERE entity = 'industry' AND action = 'updated' AND record_id = $1", [charity])).rows[0].n, 0, 'the last-updated stamp is not audited');
    await assert.rejects(db.query('DELETE FROM industry_content_audit'), /permission denied/);
    await assert.rejects(db.query('UPDATE industry_content_audit SET actor_email = NULL'), /permission denied/);

    await db.query(`UPDATE industry SET story_profile = '{"organisationName":"Invented"}' WHERE id = $1`, [charity]);
    const storied = (await db.query("SELECT industry_duplicate($1, 'charity_3', 'Charity story', 'c@example.test') AS id", [charity])).rows[0].id;
    assert.equal((await db.query('SELECT story_profile FROM industry WHERE id = $1', [storied])).rows[0].story_profile.organisationName, 'Invented');
    const run = () => db.query(`INSERT INTO industry_generation_job (industry_id, title, status, updated_by_email)
      VALUES ($1, 'Generate 2 items', 'running', 'g@example.test') RETURNING id`, [charity]);
    const jobId = (await run()).rows[0].id;
    await assert.rejects(run(), /industry_generation_one_running/);
    await db.query("UPDATE industry_generation_job SET steps = '[1]' WHERE id = $1", [jobId]);
    await db.query("UPDATE industry_generation_job SET status = 'completed_with_errors' WHERE id = $1", [jobId]);
    await db.query("UPDATE industry_generation_job SET status = 'running' WHERE id = $1", [jobId]);
    const logged = (await db.query('SELECT action FROM industry_content_audit WHERE record_id = $1 ORDER BY id', [jobId])).rows;
    assert.deepEqual(logged.map((r) => r.action), ['started', 'completed with errors', 'retried']);
    await db.query('RESET ROLE');
    await db.query('SET ROLE anon');
    await assert.rejects(db.query('SELECT * FROM industry_generation_job'), /permission denied/);
    await db.query('RESET ROLE');
    await db.query('SET ROLE service_role');
    await db.query("UPDATE industry SET active = FALSE WHERE code <> 'other'");
    await assert.rejects(db.query("UPDATE industry SET active = FALSE WHERE code = 'other'"), { code: 'PT409' });
  } finally {
    await db?.end().catch(() => {});
    if (started) command('pg_ctl', ['-D', h.data, '-m', 'immediate', '-w', 'stop']);
    await h.cleanup?.();
  }
});
