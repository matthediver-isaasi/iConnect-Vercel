import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const uuid = (n) => `50000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const id = (n) => `'${uuid(n)}'`;

test('LMS access, enrolment & payment order migration enforces RLS, tenant FKs, pricing constraints, and unique PI index', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lms-access-pg-'));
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

  const port = '55491';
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
    sql(readFileSync('supabase/migrations/202801020001_lms_core_schema.sql', 'utf8'));
    sql(readFileSync('supabase/migrations/202801030001_lms_access_enrolment_payments.sql', 'utf8'));

    await t.test('anon and authenticated roles have zero access to lms_enrolment_payment_order', () => {
      for (const role of ['anon', 'authenticated']) {
        assert.throws(
          () => sql(`SET ROLE ${role}; SELECT * FROM public.lms_enrolment_payment_order`),
          /permission denied/
        );
      }
    });

    await t.test('lms_course accepts free/paid/admin_only enrolment modes and member/non-member pricing', () => {
      service(`
        INSERT INTO public.lms_course (
          id, tenant_id, title, slug, visibility, enrolment_mode,
          member_price_amount, non_member_price_amount, prerequisite_mode,
          access_duration_type, access_duration_days
        ) VALUES (
          ${id(10)}, ${id(1)}, 'Paid Course', 'paid-course', 'public', 'paid',
          25.00, 75.00, 'any', 'days_from_enrolment', 90
        );
        INSERT INTO public.lms_course (id, tenant_id, title, slug, enrolment_mode)
        VALUES (${id(11)}, ${id(1)}, 'Admin Course', 'admin-course', 'admin_only');
      `);

      // Negative member price rejected
      assert.throws(
        () =>
          service(`
            UPDATE public.lms_course SET member_price_amount = -5 WHERE id = ${id(10)};
          `),
        /violates check constraint/
      );

      // Self-referencing prerequisite rejected at DB level
      assert.throws(
        () =>
          service(`
            INSERT INTO public.lms_course_prerequisite (tenant_id, course_id, prerequisite_course_id)
            VALUES (${id(1)}, ${id(10)}, ${id(10)});
          `),
        /violates check constraint/
      );
    });

    await t.test('lms_enrolment_payment_order enforces composite tenant FKs and unique payment_intent_id per tenant', () => {
      // Cross-tenant course reference blocked
      assert.throws(
        () =>
          service(`
            INSERT INTO public.lms_enrolment_payment_order (
              id, tenant_id, course_id, member_id, amount_minor, currency
            ) VALUES (${id(20)}, ${id(2)}, ${id(10)}, ${id(30)}, 2500, 'GBP');
          `),
        /violates foreign key constraint/
      );

      // Valid order succeeds
      service(`
        INSERT INTO public.lms_enrolment_payment_order (
          id, tenant_id, course_id, member_id, amount_minor, currency, payment_intent_id
        ) VALUES (${id(21)}, ${id(1)}, ${id(10)}, ${id(30)}, 2500, 'GBP', 'pi_unique_1');
      `);

      // Duplicate payment_intent_id in same tenant blocked
      assert.throws(
        () =>
          service(`
            INSERT INTO public.lms_enrolment_payment_order (
              id, tenant_id, course_id, member_id, amount_minor, currency, payment_intent_id
            ) VALUES (${id(22)}, ${id(1)}, ${id(10)}, ${id(31)}, 2500, 'GBP', 'pi_unique_1');
          `),
        /duplicate key value violates unique constraint/
      );
    });
  } finally {
    if (started) {
      spawnSync('pg_ctl', ['-D', data, '-m', 'fast', 'stop'], { encoding: 'utf8' });
    }
    rmSync(dir, { recursive: true, force: true });
  }
});
