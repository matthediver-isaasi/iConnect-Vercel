import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const uuid = (n) => `70000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const id = (n) => `'${uuid(n)}'`;

test('LMS completion, CPD ledger extension, immutable snapshot trigger, and drip claim constraints in PostgreSQL', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lms-completion-pg-'));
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

  const port = String(55500 + (process.pid % 400));
  const args = ['-h', socket, '-p', port, '-U', 'postgres', '-d', 'postgres', '-XAtq', '-v', 'ON_ERROR_STOP=1'];
  const sql = (q) => run('psql', args, q);
  const service = (q) => sql(`SET ROLE service_role; ${q}`);

  let started = false;
  try {
    run('initdb', ['-D', data, '-A', 'trust', '-U', 'postgres', '--no-locale', '--encoding=UTF8']);
    run('pg_ctl', ['-D', data, '-l', join(dir, 'log'), '-o', `-F -k ${socket} -p ${port} -c listen_addresses=''`, '-w', 'start']);
    started = true;

    // Minimal prerequisite tables matching production schema for member_cpd_points_ledger + LMS
    sql(`
      CREATE SCHEMA IF NOT EXISTS auth;
      CREATE OR REPLACE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$
        SELECT COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), 'service_role')
      $$;
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role BYPASSRLS;
      CREATE TABLE public.tenant (id uuid PRIMARY KEY, name text);
      CREATE TABLE public.member (id uuid PRIMARY KEY, tenant_id uuid REFERENCES public.tenant(id), email text);
      CREATE TABLE public.member_cpd_points_ledger (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id uuid NOT NULL REFERENCES public.tenant(id),
        member_id uuid NOT NULL REFERENCES public.member(id),
        entry_kind text NOT NULL,
        points_value numeric(20,6) NOT NULL,
        activity_date date,
        activity_title text,
        created_by text,
        evidence_type text,
        event_id uuid, event_type text, booking_id uuid, booking_type text,
        award_trigger text, occurrence_key text, rule_id uuid, rule_snapshot jsonb,
        import_batch_id uuid, source_system text, source_entry_id text, source_metadata jsonb,
        row_hash text, reversal_of uuid, correction_of uuid,
        CONSTRAINT cpd_entry_kind CHECK (entry_kind = 'event_award'),
        CONSTRAINT cpd_entry_sign CHECK (entry_kind = 'event_award' AND points_value >= 0),
        CONSTRAINT cpd_entry_context CHECK (entry_kind = 'event_award')
      );
      INSERT INTO public.tenant VALUES (${id(1)}, 'Tenant A'), (${id(2)}, 'Tenant B');
      INSERT INTO public.member VALUES (${id(10)}, ${id(1)}, 'ada@example.test');
      GRANT SELECT ON public.member_cpd_points_ledger TO service_role;

      -- Minimal storage schema + issued_cpd_certificate matching 202612090012_issued_cpd_certificates.sql
      CREATE SCHEMA IF NOT EXISTS storage;
      CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean);
      CREATE TABLE storage.objects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text);
      ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    `);

    // Apply prerequisite migrations + new LMS completion migration
    sql(readFileSync('supabase/migrations/20261208_manual_cpd_awards.sql', 'utf8'));
    sql(readFileSync('supabase/migrations/202612090012_issued_cpd_certificates.sql', 'utf8'));
    sql(readFileSync('supabase/migrations/202712310002_platform_mux_video_service.sql', 'utf8'));
    sql(readFileSync('supabase/migrations/202801020001_lms_core_schema.sql', 'utf8'));
    sql(readFileSync('supabase/migrations/202801030001_lms_assessments_blocks.sql', 'utf8'));
    sql(readFileSync('supabase/migrations/202801040001_lms_completion_cpd_drip.sql', 'utf8'));

    await t.test('record_lms_cpd_points_award is idempotent and enforces service_role + tenant member scope', () => {
      // Non-service role rejected
      assert.throws(
        () => sql(`SET ROLE authenticated; SELECT public.record_lms_cpd_points_award(${id(1)}, ${id(10)}, ${id(50)}, 2.5, 'Course A', '2026-12-10', 'system:lms');`),
        /permission denied/
      );

      // Cross-tenant member rejected
      assert.throws(
        () => service(`SELECT public.record_lms_cpd_points_award(${id(2)}, ${id(10)}, ${id(50)}, 2.5, 'Course A', '2026-12-10', 'system:lms');`),
        /Member not found/
      );

      // First call inserts, second call returns exact same row without duplicating
      const firstId = service(`SELECT (public.record_lms_cpd_points_award(${id(1)}, ${id(10)}, ${id(50)}, 2.5, 'Course A', '2026-12-10', 'system:lms')).id;`);
      const secondId = service(`SELECT (public.record_lms_cpd_points_award(${id(1)}, ${id(10)}, ${id(50)}, 2.5, 'Course A', '2026-12-10', 'system:lms')).id;`);
      assert.equal(firstId, secondId);
      assert.equal(service(`SELECT count(*) FROM public.member_cpd_points_ledger WHERE lms_completion_id = ${id(50)};`), '1');
    });

    await t.test('lms_course_completion protects immutable snapshot while allowing fulfillment status updates', () => {
      service(`
        INSERT INTO public.lms_course (id, tenant_id, title, slug, status)
        VALUES (${id(20)}, ${id(1)}, 'Test Course', 'test-course', 'published');
        INSERT INTO public.lms_enrolment (id, tenant_id, course_id, member_id, status)
        VALUES (${id(30)}, ${id(1)}, ${id(20)}, ${id(10)}, 'completed');
        INSERT INTO public.lms_course_completion (
          id, tenant_id, enrolment_id, course_id, member_id,
          completion_snapshot, cpd_award_status, certificate_status, completion_email_status
        ) VALUES (
          ${id(50)}, ${id(1)}, ${id(30)}, ${id(20)}, ${id(10)},
          '{"course_title":"Test Course"}'::jsonb, 'pending', 'pending', 'pending'
        );
      `);

      // Fulfillment status updates succeed
      service(`
        UPDATE public.lms_course_completion
        SET cpd_award_status = 'awarded', certificate_status = 'issued', completion_email_status = 'sent'
        WHERE id = ${id(50)};
      `);

      // Mutating immutable completion_snapshot is blocked
      assert.throws(
        () => service(`UPDATE public.lms_course_completion SET completion_snapshot = '{"course_title":"Tampered"}'::jsonb WHERE id = ${id(50)};`),
        /immutable/
      );

      // Mutating completed_at is blocked
      assert.throws(
        () => service(`UPDATE public.lms_course_completion SET completed_at = now() - interval '5 days' WHERE id = ${id(50)};`),
        /immutable/
      );
    });

    await t.test('lms_drip_notification_log supports claimed status and unique deduplication', () => {
      service(`
        INSERT INTO public.lms_drip_notification_log (
          tenant_id, enrolment_id, course_id, member_id, target_type, target_id, scheduled_for, status
        ) VALUES (
          ${id(1)}, ${id(30)}, ${id(20)}, ${id(10)}, 'module', ${id(60)}, now(), 'claimed'
        );
      `);

      assert.throws(
        () => service(`
          INSERT INTO public.lms_drip_notification_log (
            tenant_id, enrolment_id, course_id, member_id, target_type, target_id, scheduled_for, status
          ) VALUES (
            ${id(1)}, ${id(30)}, ${id(20)}, ${id(10)}, 'module', ${id(60)}, now(), 'claimed'
          );
        `),
        /duplicate key/
      );
    });

    await t.test('issued_cpd_certificate accepts lms:<uuid> and lms_course_completion while preserving existing constraints', () => {
      const sha = 'a'.repeat(64);
      // LMS course completion certificate succeeds
      service(`
        INSERT INTO public.issued_cpd_certificate (
          tenant_id, certificate_key, source_path, pdf_sha256, snapshot, capture_reason
        ) VALUES (
          ${id(1)}, 'lms:${uuid(50)}', '${uuid(1)}/issued-cpd/cert-1.pdf', '${sha}',
          '{"template_name":"Standard"}'::jsonb, 'lms_course_completion'
        );
      `);
      assert.equal(
        service(`SELECT count(*) FROM public.issued_cpd_certificate WHERE certificate_key = 'lms:${uuid(50)}';`),
        '1'
      );

      // Existing standard event certificate still succeeds
      service(`
        INSERT INTO public.issued_cpd_certificate (
          tenant_id, certificate_key, source_path, pdf_sha256, snapshot, capture_reason
        ) VALUES (
          ${id(1)}, 'standard:${uuid(51)}', '${uuid(1)}/issued-cpd/cert-2.pdf', '${sha}',
          '{"template_name":"Event"}'::jsonb, 'member_download'
        );
      `);

      // Invalid certificate_key prefix still rejected
      assert.throws(
        () => service(`
          INSERT INTO public.issued_cpd_certificate (
            tenant_id, certificate_key, source_path, pdf_sha256, snapshot, capture_reason
          ) VALUES (
            ${id(1)}, 'invalid:${uuid(52)}', '${uuid(1)}/issued-cpd/cert-3.pdf', '${sha}',
            '{}'::jsonb, 'lms_course_completion'
          );
        `),
        /check constraint/i
      );

      // Invalid capture_reason still rejected
      assert.throws(
        () => service(`
          INSERT INTO public.issued_cpd_certificate (
            tenant_id, certificate_key, source_path, pdf_sha256, snapshot, capture_reason
          ) VALUES (
            ${id(1)}, 'lms:${uuid(53)}', '${uuid(1)}/issued-cpd/cert-4.pdf', '${sha}',
            '{}'::jsonb, 'unexpected_reason'
          );
        `),
        /check constraint/i
      );
    });
  } finally {
    if (started) {
      spawnSync('pg_ctl', ['-D', data, '-m', 'immediate', 'stop']);
    }
    rmSync(dir, { recursive: true, force: true });
  }
});
