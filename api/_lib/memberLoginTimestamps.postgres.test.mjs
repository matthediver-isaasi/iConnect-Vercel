import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const uuid = n => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const migrationSql = readFileSync(
  'supabase/migrations/202801150009_member_login_mobile_activity_timestamps.sql',
  'utf8',
);

function withTempPostgres(port, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'member-login-ts-'));
  const data = join(dir, 'db');
  const socket = join(dir, 'socket');
  mkdirSync(socket);
  const run = (cmd, args, input) => {
    const result = spawnSync(cmd, args, { input, encoding: 'utf8' });
    if (result.status !== 0) throw new Error(result.stderr || result.stdout || 'Command failed');
    return result.stdout.trim();
  };
  const psqlArgs = ['-h', socket, '-p', String(port), '-U', 'postgres', '-d', 'postgres', '-XAtq', '-v', 'ON_ERROR_STOP=1'];
  const sql = q => run('psql', psqlArgs, q);
  let started = false;
  try {
    run('initdb', ['-D', data, '-A', 'trust', '-U', 'postgres', '--no-locale', '--encoding=UTF8']);
    run('pg_ctl', ['-D', data, '-l', join(dir, 'log'), '-o', `-F -k ${socket} -p ${port} -c listen_addresses=''`, '-w', 'start']);
    started = true;
    return fn(sql);
  } finally {
    if (started) {
      spawnSync('pg_ctl', ['-D', data, '-m', 'immediate', 'stop'], { encoding: 'utf8' });
    }
    rmSync(dir, { recursive: true, force: true });
  }
}

test('migration adds nullable timestamp columns, conditionally backfills from login evidence, and preserves last_activity', () => {
  withTempPostgres(55481, sql => {
    sql(`
      CREATE TABLE public.member (
        id uuid PRIMARY KEY,
        tenant_id uuid NOT NULL,
        last_activity timestamptz
      );
      CREATE TABLE public.member_lifecycle_login_evidence (
        id uuid PRIMARY KEY,
        tenant_id uuid NOT NULL,
        member_id uuid NOT NULL,
        occurred_at timestamptz NOT NULL,
        source text NOT NULL
      );
      INSERT INTO public.member (id, tenant_id, last_activity) VALUES
        ('${uuid(1)}', '${uuid(100)}', '2026-10-01T08:00:00Z'),
        ('${uuid(2)}', '${uuid(100)}', '2026-10-02T09:00:00Z'),
        ('${uuid(3)}', '${uuid(100)}', NULL);
      INSERT INTO public.member_lifecycle_login_evidence (id, tenant_id, member_id, occurred_at, source) VALUES
        ('${uuid(11)}', '${uuid(100)}', '${uuid(1)}', '2026-11-20T10:00:00Z', 'password'),
        ('${uuid(12)}', '${uuid(100)}', '${uuid(1)}', '2026-11-25T14:30:00Z', 'google'),
        ('${uuid(13)}', '${uuid(100)}', '${uuid(1)}', '2026-11-26T16:45:00Z', 'mobile_password'),
        ('${uuid(14)}', '${uuid(100)}', '${uuid(2)}', '2026-11-22T09:15:00Z', 'password_setup');
    `);

    sql(migrationSql);

    // Verify all 3 columns exist as nullable timestamptz
    const cols = JSON.parse(sql(`
      SELECT json_agg(json_build_object('name', column_name, 'type', data_type, 'nullable', is_nullable) ORDER BY column_name)
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'member'
        AND column_name IN ('last_login', 'last_mobile_login', 'last_mobile_activity');
    `));
    assert.deepEqual(cols, [
      { name: 'last_login', type: 'timestamp with time zone', nullable: 'YES' },
      { name: 'last_mobile_activity', type: 'timestamp with time zone', nullable: 'YES' },
      { name: 'last_mobile_login', type: 'timestamp with time zone', nullable: 'YES' },
    ]);

    const rows = JSON.parse(sql(`
      SELECT json_agg(json_build_object(
        'id', id,
        'last_activity', to_char(last_activity AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'last_login', to_char(last_login AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'last_mobile_login', to_char(last_mobile_login AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'last_mobile_activity', to_char(last_mobile_activity AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
      ) ORDER BY id)
      FROM public.member;
    `));

    assert.deepEqual(rows, [
      {
        id: uuid(1),
        last_activity: '2026-10-01T08:00:00Z',
        last_login: '2026-11-25T14:30:00Z',
        last_mobile_login: '2026-11-26T16:45:00Z',
        last_mobile_activity: null,
      },
      {
        id: uuid(2),
        last_activity: '2026-10-02T09:00:00Z',
        last_login: '2026-11-22T09:15:00Z',
        last_mobile_login: null,
        last_mobile_activity: null,
      },
      {
        id: uuid(3),
        last_activity: null,
        last_login: null,
        last_mobile_login: null,
        last_mobile_activity: null,
      },
    ]);

    // Newer live timestamps are never downgraded if migration is re-run
    sql(`UPDATE public.member SET last_login = '2026-12-18T12:00:00Z' WHERE id = '${uuid(1)}';`);
    sql(migrationSql);
    const afterReplay = sql(`SELECT to_char(last_login AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') FROM public.member WHERE id = '${uuid(1)}';`);
    assert.equal(afterReplay, '2026-12-18T12:00:00Z');
  });
});

test('migration succeeds cleanly when member_lifecycle_login_evidence table does not exist', () => {
  withTempPostgres(55482, sql => {
    sql(`
      CREATE TABLE public.member (
        id uuid PRIMARY KEY,
        last_activity timestamptz
      );
      INSERT INTO public.member (id, last_activity) VALUES ('${uuid(1)}', '2026-09-10T07:00:00Z');
    `);
    sql(migrationSql);
    const row = JSON.parse(sql(`
      SELECT json_build_object(
        'last_activity', to_char(last_activity AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'last_login', last_login,
        'last_mobile_login', last_mobile_login,
        'last_mobile_activity', last_mobile_activity
      ) FROM public.member WHERE id = '${uuid(1)}';
    `));
    assert.deepEqual(row, {
      last_activity: '2026-09-10T07:00:00Z',
      last_login: null,
      last_mobile_login: null,
      last_mobile_activity: null,
    });
  });
});
