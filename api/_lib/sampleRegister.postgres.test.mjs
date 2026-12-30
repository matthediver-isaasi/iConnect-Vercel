import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const migration = fileURLToPath(new URL('../../supabase/migrations/20261230_sample_register.sql', import.meta.url));
const tenant = '11111111-1111-1111-1111-111111111111';

test('disposable PostgreSQL: sample register backfill, grants and the RPC-only reference check', { timeout: 60000 }, async t => {
  if (!['initdb', 'pg_ctl', 'psql'].every(name => (process.env.PATH || '').split(path.delimiter).some(dir => existsSync(path.join(dir, name))))) {
    t.skip('PostgreSQL binaries unavailable'); return;
  }
  const root = await mkdtemp(path.join(tmpdir(), 'sample-register-pg-'));
  const data = path.join(root, 'data'), socket = path.join(root, 'socket');
  await mkdir(socket);
  const run = (command, args, input) => execFileSync(command, args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  const args = ['-h', socket, '-p', '5432', '-U', 'postgres', '-d', 'postgres', '--no-psqlrc', '-v', 'ON_ERROR_STOP=1', '-q', '-t', '-A'];
  const sql = input => run('psql', args, input);
  let started = false;
  try {
    run('initdb', ['-D', data, '-A', 'trust', '-U', 'postgres', '--no-instructions']);
    run('pg_ctl', ['-D', data, '-l', path.join(root, 'postgres.log'), '-o', `-F -k ${socket} -c listen_addresses= -p 5432`, '-w', 'start']);
    started = true;
    sql(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
      CREATE TABLE public.tenant(id uuid PRIMARY KEY);
      CREATE TABLE public.member(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, is_sample boolean NOT NULL DEFAULT false);
      CREATE TABLE public.organization(LIKE public.member INCLUDING ALL);
      CREATE TABLE public.event(LIKE public.member INCLUDING ALL);
      CREATE TABLE public.blog_post(LIKE public.member INCLUDING ALL);
      CREATE TABLE public.resource(LIKE public.member INCLUDING ALL);
      CREATE TABLE public.event_announcement(event_id uuid);
      INSERT INTO public.tenant VALUES ('${tenant}');
      INSERT INTO public.member(tenant_id, is_sample) VALUES ('${tenant}', true), ('${tenant}', false);
      INSERT INTO public.event_announcement VALUES ('${tenant}');
    `);
    run('psql', [...args, '-f', migration]);
    run('psql', [...args, '-f', migration]); // idempotent
    assert.equal(sql('SELECT count(*) FROM public.sample_register'), '1');
    assert.equal(sql(`SET ROLE service_role; SELECT public.sample_referenced_ids('event_announcement', 'event_id', ARRAY['${tenant}'])`), tenant);
    assert.equal(sql(`SET ROLE service_role; SELECT count(*) FROM public.sample_referenced_ids('event_funnel_hold', 'event_id', ARRAY['${tenant}'])`), '0');
    assert.throws(() => sql(`SET ROLE service_role; SELECT public.sample_referenced_ids('member', 'member_id', ARRAY['x'])`), /Unsupported/);
    for (const role of ['anon', 'authenticated']) {
      assert.throws(() => sql(`SET ROLE ${role}; SELECT * FROM public.sample_register`), /permission denied/);
      assert.throws(() => sql(`SET ROLE ${role}; SELECT public.sample_referenced_ids('event_announcement', 'event_id', ARRAY['x'])`), /permission denied/);
    }
    sql('DELETE FROM public.tenant');
    assert.equal(sql('SELECT count(*) FROM public.sample_register'), '0');
  } finally {
    if (started) run('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']);
    await rm(root, { recursive: true, force: true });
  }
});
