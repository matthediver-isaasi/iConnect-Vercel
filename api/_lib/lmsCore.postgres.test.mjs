import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const uuid = (n) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const id = (n) => `'${uuid(n)}'`;

test('LMS core schema enforces RLS, strict tenant composite FKs, optional modules, and Mux video reference protection', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lms-core-pg-'));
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

  const port = '55489';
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

    // Apply Mux video migration first (lms_lesson_block references video_asset(tenant_id, id))
    sql(readFileSync('supabase/migrations/202712310002_platform_mux_video_service.sql', 'utf8'));
    // Apply LMS core schema migration
    sql(readFileSync('supabase/migrations/202801020001_lms_core_schema.sql', 'utf8'));
    // Apply LMS assessments & manual marking extension migration
    sql(readFileSync('supabase/migrations/202801030001_lms_assessments_blocks.sql', 'utf8'));

    await t.test('anon and authenticated roles have zero direct access to LMS tables', () => {
      const tables = [
        'lms_tenant_settings',
        'lms_course',
        'lms_course_module',
        'lms_lesson',
        'lms_lesson_block',
        'lms_course_prerequisite',
        'lms_enrolment',
        'lms_lesson_progress',
        'lms_video_progress',
        'lms_assessment',
        'lms_assessment_question',
        'lms_assessment_attempt',
        'lms_assignment_submission',
        'lms_course_completion',
        'lms_drip_notification_log',
        'lms_audit_log',
      ];
      for (const role of ['anon', 'authenticated']) {
        for (const tbl of tables) {
          assert.throws(
            () => sql(`SET ROLE ${role}; SELECT * FROM public.${tbl}`),
            /permission denied/,
            `${role} must not read ${tbl}`
          );
        }
      }
    });

    await t.test('composite tenant FKs block cross-tenant modules, lessons, blocks, enrolments, and videos', () => {
      service(`
        INSERT INTO public.lms_course (id, tenant_id, title, slug)
        VALUES (${id(10)}, ${id(1)}, 'Tenant A Course', 'tenant-a-course');
        INSERT INTO public.video_asset (id, tenant_id, title, status, mux_asset_id, mux_playback_id)
        VALUES (${id(20)}, ${id(2)}, 'Tenant B Video', 'ready', 'mux_b20', 'pb_b20');
      `);

      // Tenant B module cannot attach to Tenant A course
      assert.throws(
        () =>
          service(`
            INSERT INTO public.lms_course_module (id, tenant_id, course_id, title)
            VALUES (${id(11)}, ${id(2)}, ${id(10)}, 'Cross Tenant Module');
          `),
        /violates foreign key constraint/
      );

      // Standalone lesson (module_id NULL) succeeds for Tenant A
      service(`
        INSERT INTO public.lms_lesson (id, tenant_id, course_id, module_id, title, availability_mode, availability_days_after_enrolment)
        VALUES (${id(12)}, ${id(1)}, ${id(10)}, NULL, 'Welcome Lesson', 'days_after_enrolment', 3);
      `);

      // Tenant A lesson block cannot reference Tenant B's Mux video asset
      assert.throws(
        () =>
          service(`
            INSERT INTO public.lms_lesson_block (id, tenant_id, course_id, lesson_id, block_type, video_asset_id)
            VALUES (${id(13)}, ${id(1)}, ${id(10)}, ${id(12)}, 'video', ${id(20)});
          `),
        /violates foreign key constraint/
      );

      // Same-tenant video asset reference succeeds and blocks video deletion
      service(`
        INSERT INTO public.video_asset (id, tenant_id, title, status, mux_asset_id, mux_playback_id)
        VALUES (${id(21)}, ${id(1)}, 'Tenant A Video', 'ready', 'mux_a21', 'pb_a21');
        INSERT INTO public.lms_lesson_block (id, tenant_id, course_id, lesson_id, block_type, video_asset_id)
        VALUES (${id(14)}, ${id(1)}, ${id(10)}, ${id(12)}, 'video', ${id(21)});
        INSERT INTO public.video_asset_reference (tenant_id, video_asset_id, consumer_type, consumer_id, consumer_label)
        VALUES (${id(1)}, ${id(21)}, 'lms_lesson_block', '${uuid(14)}', 'Tenant A Course / Welcome Lesson');
      `);

      assert.throws(
        () => service(`UPDATE public.video_asset SET status = 'deleted', deleted_at = now() WHERE id = ${id(21)}`),
        /active content reference/
      );
    });

    await t.test('prerequisites reject self-reference and tenant settings enforce 1-100 threshold', () => {
      assert.throws(
        () =>
          service(`
            INSERT INTO public.lms_course_prerequisite (tenant_id, course_id, prerequisite_course_id)
            VALUES (${id(1)}, ${id(10)}, ${id(10)});
          `),
        /violates check constraint/
      );

      assert.throws(
        () =>
          service(`
            INSERT INTO public.lms_tenant_settings (tenant_id, default_video_watch_threshold_percent)
            VALUES (${id(1)}, 101);
          `),
        /violates check constraint/
      );

      const defaultPct = service(`
        INSERT INTO public.lms_tenant_settings (tenant_id) VALUES (${id(1)})
        RETURNING default_video_watch_threshold_percent;
      `);
      assert.equal(defaultPct, '90');
    });

    await t.test('inline quiz/assignment blocks enforce tenant-scoped assessment FK and resubmission status', () => {
      service(`
        INSERT INTO public.lms_course (id, tenant_id, title, slug)
        VALUES (${id(30)}, ${id(2)}, 'Tenant B Course', 'tenant-b-course');
        INSERT INTO public.lms_assessment (id, tenant_id, course_id, title, assessment_type)
        VALUES (${id(31)}, ${id(2)}, ${id(30)}, 'Tenant B Quiz', 'quiz');
        INSERT INTO public.lms_assessment (id, tenant_id, course_id, lesson_id, title, assessment_type)
        VALUES (${id(32)}, ${id(1)}, ${id(10)}, ${id(12)}, 'Tenant A Quiz', 'quiz');
      `);

      // Tenant A block cannot link to Tenant B's assessment
      assert.throws(
        () =>
          service(`
            INSERT INTO public.lms_lesson_block (id, tenant_id, course_id, lesson_id, block_type, assessment_id)
            VALUES (${id(33)}, ${id(1)}, ${id(10)}, ${id(12)}, 'quiz', ${id(31)});
          `),
        /violates foreign key constraint/
      );

      // Same-tenant quiz block succeeds
      service(`
        INSERT INTO public.lms_lesson_block (id, tenant_id, course_id, lesson_id, block_type, assessment_id)
        VALUES (${id(34)}, ${id(1)}, ${id(10)}, ${id(12)}, 'quiz', ${id(32)});
      `);

      // Attempt supports resubmission_requested status + question_marks + question_order
      service(`
        INSERT INTO public.lms_enrolment (id, tenant_id, course_id, member_id, status)
        VALUES (${id(35)}, ${id(1)}, ${id(10)}, ${id(36)}, 'active');
        INSERT INTO public.lms_assessment_attempt (
          id, tenant_id, enrolment_id, assessment_id, member_id, attempt_number, status, question_marks, question_order
        )
        VALUES (
          ${id(37)}, ${id(1)}, ${id(35)}, ${id(32)}, ${id(36)}, 1, 'resubmission_requested',
          '{"q1":{"score":5}}'::jsonb, '["q1"]'::jsonb
        );
      `);
    });
  } finally {
    if (started) {
      spawnSync('pg_ctl', ['-D', data, '-m', 'immediate', 'stop']);
    }
    rmSync(dir, { recursive: true, force: true });
  }
});
