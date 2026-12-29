// Runs migrations 202801290001/2 against a throwaway local PostgreSQL cluster.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

const read = file => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
const migrations = [
  read('supabase/migrations/202801290001_public_assets_no_anonymous_writes.sql'),
  read('supabase/migrations/202801290002_image_buckets_no_anonymous_uploads.sql'),
];

test('public buckets stay readable but refuse browser-role writes', { timeout: 120000 }, async () => {
  const h = await createLocalPostgresHarness('public-buckets-');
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
    // The policies as found on the shared database.
    await db.query(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      CREATE SCHEMA storage;
      CREATE TABLE storage.objects (bucket_id text, name text);
      ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
      GRANT USAGE ON SCHEMA storage TO anon, authenticated, service_role;
      GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO anon, authenticated, service_role;
      CREATE POLICY "public-assets-policy 1qcqrtz_0" ON storage.objects FOR SELECT USING (bucket_id = 'public-assets');
      CREATE POLICY "public-assets-policy 1qcqrtz_1" ON storage.objects FOR INSERT WITH CHECK (bucket_id = 'public-assets');
      CREATE POLICY "public-assets-policy 1qcqrtz_2" ON storage.objects FOR UPDATE USING (bucket_id = 'public-assets');
      CREATE POLICY "public-assets-policy 1qcqrtz_3" ON storage.objects FOR DELETE USING (bucket_id = 'public-assets');
      CREATE POLICY "Allow public read" ON storage.objects FOR SELECT USING (bucket_id = 'images');
      CREATE POLICY "Allow public uploads" ON storage.objects FOR INSERT WITH CHECK (bucket_id = 'images');
      CREATE POLICY "Allow authenticated uploads 1ffg0oo_0" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'images');
      CREATE POLICY "Allow authenticated uploads n2mp78_0" ON storage.objects FOR INSERT WITH CHECK (bucket_id = 'member-photos');
      INSERT INTO storage.objects VALUES ('public-assets', 'logo'), ('images', 'badge'), ('member-photos', 'face');
    `);
    const asRole = async (role, fn) => {
      await db.query(`SET ROLE ${role}`);
      try { await fn(); } finally { await db.query('RESET ROLE'); }
    };
    const refused = sql => assert.rejects(db.query(sql), /row-level security/);
    const changesNothing = async sql => assert.equal((await db.query(sql)).rowCount, 0, sql);
    const add = bucket => `INSERT INTO storage.objects VALUES ('${bucket}', 'synthetic')`;

    // The first migration alone leaves today's photo and badge uploads working.
    await db.query(migrations[0]);
    await asRole('anon', async () => {
      await refused(add('public-assets'));
      await db.query(add('images'));
      await db.query(add('member-photos'));
    });
    await db.query("DELETE FROM storage.objects WHERE name = 'synthetic'");

    await db.query(migrations[1]);
    for (const sql of migrations) await db.query(sql); // a second run changes nothing
    // A broad policy added later must not reopen the buckets.
    await db.query('CREATE POLICY broad ON storage.objects FOR ALL USING (true) WITH CHECK (true)');

    for (const role of ['anon', 'authenticated']) {
      await asRole(role, async () => {
        for (const bucket of ['public-assets', 'images', 'member-photos']) {
          assert.equal((await db.query(`SELECT name FROM storage.objects WHERE bucket_id = '${bucket}'`)).rowCount, 1);
          await refused(add(bucket));
          await changesNothing(`UPDATE storage.objects SET name = 'x' WHERE bucket_id = '${bucket}'`);
          await changesNothing(`DELETE FROM storage.objects WHERE bucket_id = '${bucket}'`);
        }
      });
    }
    await asRole('service_role', async () => {
      await db.query(add('public-assets'));
      assert.equal((await db.query("DELETE FROM storage.objects WHERE name = 'synthetic'")).rowCount, 1);
    });
  } finally {
    await db?.end();
    if (started) command('pg_ctl', ['-D', h.data, '-m', 'immediate', '-w', 'stop']);
    await h.cleanup?.();
  }
});
