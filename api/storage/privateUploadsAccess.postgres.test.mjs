// Runs migration 202801280001 against a throwaway local PostgreSQL cluster.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

test('private uploads are closed to browser roles', { timeout: 120000 }, async () => {
  const h = await createLocalPostgresHarness('private-uploads-');
  const command = (name, args) => {
    const result = spawnSync(name, args, { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  };
  const migration = readFileSync(new URL('../../supabase/migrations/202801280001_private_uploads_service_only.sql', import.meta.url), 'utf8');
  let started = false;
  let db;
  try {
    command('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres']);
    command('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'postgres.log'), '-o',
      `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']);
    started = true;
    db = new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' });
    await db.connect();
    await db.query(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      CREATE SCHEMA storage;
      CREATE TABLE storage.objects (bucket_id text, name text);
      ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
      GRANT USAGE ON SCHEMA storage TO anon, authenticated, service_role;
      GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO anon, authenticated, service_role;
      CREATE POLICY "private-uploads-policy 5nnoso_0" ON storage.objects FOR SELECT USING (bucket_id = 'private-uploads');
      CREATE POLICY "private-uploads-policy 5nnoso_1" ON storage.objects FOR INSERT WITH CHECK (bucket_id = 'private-uploads');
      CREATE POLICY "private-uploads-policy 5nnoso_2" ON storage.objects FOR UPDATE USING (bucket_id = 'private-uploads');
      CREATE POLICY "private-uploads-policy 5nnoso_3" ON storage.objects FOR DELETE USING (bucket_id = 'private-uploads');
      CREATE POLICY other_bucket ON storage.objects FOR ALL USING (bucket_id = 'images') WITH CHECK (bucket_id = 'images');
      INSERT INTO storage.objects VALUES ('private-uploads', 'kept'), ('images', 'public');
    `);
    await db.query(migration);
    await db.query(migration); // a second run changes nothing
    // A broad policy added later must not reopen the bucket.
    await db.query('CREATE POLICY broad ON storage.objects FOR ALL USING (true) WITH CHECK (true)');

    for (const role of ['anon', 'authenticated']) {
      await db.query(`SET ROLE ${role}`);
      assert.deepEqual((await db.query('SELECT name FROM storage.objects')).rows, [{ name: 'public' }]);
      await assert.rejects(db.query("INSERT INTO storage.objects VALUES ('private-uploads', 'x')"), /row-level security/);
      await assert.rejects(db.query("UPDATE storage.objects SET bucket_id = 'private-uploads' WHERE bucket_id = 'images'"), /row-level security/);
      assert.equal((await db.query("UPDATE storage.objects SET name = 'x' WHERE bucket_id = 'private-uploads'")).rowCount, 0);
      assert.equal((await db.query("DELETE FROM storage.objects WHERE bucket_id = 'private-uploads'")).rowCount, 0);
      await db.query('RESET ROLE');
    }
    await db.query('SET ROLE service_role');
    assert.equal((await db.query("UPDATE storage.objects SET name = 'kept' WHERE bucket_id = 'private-uploads'")).rowCount, 1);
    assert.equal((await db.query("DELETE FROM storage.objects WHERE bucket_id = 'private-uploads'")).rowCount, 1);
  } finally {
    await db?.end();
    if (started) command('pg_ctl', ['-D', h.data, '-m', 'immediate', '-w', 'stop']);
    await h.cleanup?.();
  }
});
