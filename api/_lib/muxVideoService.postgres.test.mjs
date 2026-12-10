import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const uuid = (n) => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const id = (n) => `'${uuid(n)}'`;

test('Platform Mux video schema enforces RLS, safe deletion PT409 guards, and atomic usage rollups', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'mux-video-pg-'));
  const data = join(dir, 'db');
  const socket = join(dir, 'socket');
  mkdirSync(socket);

  const run = (cmd, args, input) => {
    const result = spawnSync(cmd, args, { input, encoding: 'utf8' });
    if (result.status !== 0) {
      throw new Error(result.stderr || result.stdout || 'Command failed');
    }
    return result.stdout.trim();
  };

  const port = '55482';
  const args = ['-h', socket, '-p', port, '-U', 'postgres', '-d', 'postgres', '-XAtq', '-v', 'ON_ERROR_STOP=1'];
  const sql = (q) => run('psql', args, q);
  const service = (q) => sql(`SET ROLE service_role; ${q}`);

  let started = false;
  try {
    run('initdb', ['-D', data, '-A', 'trust', '-U', 'postgres', '--no-locale', '--encoding=UTF8']);
    run('pg_ctl', ['-D', data, '-l', join(dir, 'log'), '-o', `-F -k ${socket} -p ${port} -c listen_addresses=''`, '-w', 'start']);
    started = true;

    sql(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role BYPASSRLS;
      CREATE TABLE public.tenant (id uuid PRIMARY KEY, name text);
      INSERT INTO public.tenant VALUES (${id(1)}, 'Tenant A'), (${id(2)}, 'Tenant B');
    `);

    sql(readFileSync('supabase/migrations/202712310002_platform_mux_video_service.sql', 'utf8'));

    await t.test('anon and authenticated cannot access video tables or RPCs', () => {
      for (const role of ['anon', 'authenticated']) {
        assert.throws(() => sql(`SET ROLE ${role}; SELECT * FROM public.video_asset`), /permission denied/);
        assert.throws(() => sql(`SET ROLE ${role}; SELECT * FROM public.video_usage_daily`), /permission denied/);
        assert.throws(() => sql(`SET ROLE ${role}; SELECT * FROM public.tenant_video_settings`), /permission denied/);
        assert.throws(
          () => sql(`SET ROLE ${role}; SELECT public.record_video_usage_delta(${id(1)}, '2026-12-10', 60, 0, 1)`),
          /permission denied/
        );
      }
    });

    await t.test('deletion trigger blocks soft-delete and hard-delete while referenced or under retention hold', () => {
      service(`
        INSERT INTO public.video_asset (id, tenant_id, title, status, duration_seconds, mux_asset_id, mux_playback_id)
        VALUES (${id(10)}, ${id(1)}, 'Safety Intro', 'ready', 120.5, 'mux_a10', 'pb_10');
        INSERT INTO public.video_asset_reference (tenant_id, video_asset_id, consumer_type, consumer_id, consumer_label)
        VALUES (${id(1)}, ${id(10)}, 'lms_lesson', 'lesson-1', 'Course 1 / Lesson 1');
      `);

      // Soft delete blocked by reference
      assert.throws(
        () => service(`UPDATE public.video_asset SET status = 'deleted', deleted_at = now() WHERE id = ${id(10)}`),
        /active content reference/
      );
      // Hard delete blocked by reference
      assert.throws(
        () => service(`DELETE FROM public.video_asset WHERE id = ${id(10)}`),
        /active content reference/
      );

      // Remove reference, enable retention hold -> still blocked
      service(`
        DELETE FROM public.video_asset_reference WHERE video_asset_id = ${id(10)};
        UPDATE public.video_asset SET retention_hold = true, retention_hold_reason = 'Compliance' WHERE id = ${id(10)};
      `);
      assert.throws(
        () => service(`UPDATE public.video_asset SET status = 'deleted', deleted_at = now() WHERE id = ${id(10)}`),
        /retention hold is active/
      );

      // Clear retention hold -> soft delete succeeds
      service(`
        UPDATE public.video_asset SET retention_hold = false WHERE id = ${id(10)};
        UPDATE public.video_asset SET status = 'deleted', deleted_at = now() WHERE id = ${id(10)};
      `);
      assert.equal(service(`SELECT status FROM public.video_asset WHERE id = ${id(10)}`), 'deleted');
    });

    await t.test('usage delta and storage snapshot RPCs accumulate atomically per tenant', () => {
      service(`
        INSERT INTO public.video_asset (id, tenant_id, title, status, duration_seconds)
        VALUES
          (${id(20)}, ${id(1)}, 'Module 1', 'ready', 300),
          (${id(21)}, ${id(1)}, 'Module 2', 'ready', 150.5),
          (${id(22)}, ${id(1)}, 'Failed Upload', 'failed', 999),
          (${id(23)}, ${id(2)}, 'Other Tenant Video', 'ready', 600);
      `);

      service(`SELECT public.sync_tenant_video_storage_snapshot(${id(1)}, '2026-12-10');`);
      service(`SELECT public.record_video_usage_delta(${id(1)}, '2026-12-10', 45.5, 300, 2);`);
      service(`SELECT public.record_video_usage_delta(${id(1)}, '2026-12-10', 14.5, 150.5, 3);`);

      const row = service(`
        SELECT stored_video_count || '|' || stored_duration_seconds || '|' || streaming_seconds || '|' || encoding_seconds || '|' || playback_token_count
        FROM public.video_usage_daily
        WHERE tenant_id = ${id(1)} AND usage_date = '2026-12-10';
      `);
      assert.equal(row, '2|450.500|60.000|450.500|5');
    });
  } finally {
    if (started) {
      spawnSync('pg_ctl', ['-D', data, '-m', 'immediate', 'stop'], { encoding: 'utf8' });
    }
    rmSync(dir, { recursive: true, force: true });
  }
});
