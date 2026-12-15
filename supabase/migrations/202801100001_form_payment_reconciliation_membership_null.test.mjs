import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import pg from 'pg';

const MIGRATION_PATH = path.resolve(
  process.cwd(),
  'supabase/migrations/202801100001_form_payment_reconciliation_membership_null.sql',
);
const migrationSql = await readFile(MIGRATION_PATH, 'utf8');

function executable(name) {
  const result = spawnSync('sh', ['-c', `command -v ${name}`], { encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : null;
}

function quoteIdentifier(value) {
  return `"${value.replaceAll('"', '""')}"`;
}

function rewriteForSchema(sql, schema) {
  return sql
    .replaceAll(/\bpublic\./g, `${schema}.`)
    .replaceAll('SET search_path = public, pg_temp', `SET search_path = ${schema}, pg_temp`);
}

async function makeLocalClient() {
  const initdb = executable('initdb');
  const pgCtl = executable('pg_ctl');
  if (!initdb || !pgCtl) return null;

  const root = await mkdtemp(path.join(tmpdir(), 'form-recon-null-pg-'));
  const data = path.join(root, 'data');
  const socket = path.join(root, 'socket');
  const log = path.join(root, 'postgres.log');
  const port = String(24500 + (process.pid % 10000));
  await mkdir(socket, { recursive: true });
  const init = spawnSync(initdb, ['-D', data, '-A', 'trust', '-U', 'postgres', '--no-instructions'], {
    encoding: 'utf8',
    maxBuffer: 2 * 1024 * 1024,
  });
  if (init.status !== 0) {
    await rm(root, { recursive: true, force: true });
    throw new Error(`initdb failed: ${init.stderr}`);
  }
  const started = spawnSync(pgCtl, [
    '-D', data, '-l', log, '-o', `-F -k ${socket} -c listen_addresses= -p ${port}`,
    '-w', 'start',
  ], { encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 });
  if (started.status !== 0) {
    await rm(root, { recursive: true, force: true });
    throw new Error(`pg_ctl start failed: ${started.stderr}`);
  }
  const client = new pg.Client({
    host: socket,
    port,
    user: 'postgres',
    database: 'postgres',
  });
  await client.connect();
  return {
    client,
    stop: async () => {
      await client.end();
      spawnSync(pgCtl, ['-D', data, '-m', 'immediate', '-w', 'stop'], { encoding: 'utf8' });
      await rm(root, { recursive: true, force: true });
    },
  };
}

let backend = null;
let schema = null;
let setupError = null;

try {
  backend = await makeLocalClient();
  if (backend) {
    schema = `form_recon_null_${process.pid}_${randomUUID().replaceAll('-', '')}`;
    const qSchema = quoteIdentifier(schema);
    await backend.client.query(`CREATE SCHEMA ${qSchema}`);
    for (const role of ['anon', 'authenticated', 'service_role']) {
      const exists = await backend.client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
      if (exists.rowCount === 0) {
        await backend.client.query(`CREATE ROLE ${quoteIdentifier(role)}`);
      }
    }
    await backend.client.query(`
      CREATE TABLE ${qSchema}.form_submission (
        id UUID PRIMARY KEY,
        tenant_id UUID NOT NULL,
        payment_provider TEXT,
        payment_status TEXT,
        payment_paid_at TIMESTAMPTZ,
        payment_meta JSONB NOT NULL DEFAULT '{}'::JSONB
      );
      CREATE TABLE ${qSchema}.form_payment_completion_retry (
        form_submission_id UUID PRIMARY KEY REFERENCES ${qSchema}.form_submission(id) ON DELETE CASCADE,
        tenant_id UUID NOT NULL,
        next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
        last_error TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE ${qSchema}.form_stripe_address_mapping_retry (
        form_submission_id UUID PRIMARY KEY REFERENCES ${qSchema}.form_submission(id) ON DELETE CASCADE,
        tenant_id UUID NOT NULL,
        attempt_count INTEGER NOT NULL DEFAULT 0,
        next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        claimed_at TIMESTAMPTZ,
        owner_token UUID,
        last_error TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE ${qSchema}.form_stripe_address_mapping_ledger (
        form_submission_id UUID PRIMARY KEY REFERENCES ${qSchema}.form_submission(id) ON DELETE CASCADE,
        tenant_id UUID NOT NULL,
        member_id UUID,
        organization_id UUID,
        mappings JSONB NOT NULL DEFAULT '[]'::JSONB,
        stripe_billing_address JSONB NOT NULL DEFAULT '{}'::JSONB,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
  }
} catch (error) {
  setupError = error;
}

test('migration contract: uses jsonb_typeof object check and service-only grants', () => {
  const sqlWithoutComments = migrationSql.replace(/--.*$/gm, '');
  assert.doesNotMatch(sqlWithoutComments, /payment_meta\s*\?\s*'membership'/);
  assert.match(sqlWithoutComments, /jsonb_typeof\(s\.payment_meta->'membership'\)\s*=\s*'object'/);
  assert.doesNotMatch(migrationSql, /DROP FUNCTION/i);
  assert.match(
    migrationSql,
    /REVOKE ALL ON FUNCTION public\.claim_form_payment_reconciliation_work\(\)\s+FROM PUBLIC, anon, authenticated/s,
  );
  assert.match(
    migrationSql,
    /GRANT EXECUTE ON FUNCTION public\.claim_form_payment_reconciliation_work\(\)\s+TO service_role/s,
  );
  assert.match(
    migrationSql,
    /REVOKE ALL ON FUNCTION public\.claim_form_stripe_address_mapping_retries\(INTEGER\)\s+FROM PUBLIC, anon, authenticated/s,
  );
  assert.match(
    migrationSql,
    /GRANT EXECUTE ON FUNCTION public\.claim_form_stripe_address_mapping_retries\(INTEGER\)\s+TO service_role/s,
  );
});

test('migration deletes false-positive retry rows and unblocks membership: null submissions', async t => {
  if (!backend) {
    t.skip(setupError ? `PostgreSQL unavailable: ${setupError.message}` : 'local PostgreSQL unavailable');
    return;
  }
  const db = backend.client;
  const S = quoteIdentifier(schema);
  const tenantId = '00000000-0000-4000-8000-000000000001';
  const ids = {
    nonMemberNull: '20000000-0000-4000-8000-000000000001',
    nonMemberAbsent: '20000000-0000-4000-8000-000000000002',
    realMember: '20000000-0000-4000-8000-000000000003',
    mappedNonMember: '20000000-0000-4000-8000-000000000004',
  };

  // Seed submissions before running the migration, including stale false-positive
  // address retry rows for non-membership submissions.
  const insertSub = async (id, meta) => {
    await db.query(
      `INSERT INTO ${S}.form_submission
         (id, tenant_id, payment_provider, payment_status, payment_paid_at, payment_meta)
       VALUES ($1, $2, 'stripe', 'paid', NOW(), $3::jsonb)`,
      [id, tenantId, JSON.stringify(meta)],
    );
  };
  await insertSub(ids.nonMemberNull, {
    membership: null,
    completion: { version: 1, status: 'queued' },
  });
  await insertSub(ids.nonMemberAbsent, {
    completion: { version: 1, status: 'queued' },
  });
  await insertSub(ids.realMember, {
    membership: { quote: { target: 'member' } },
    completion: { version: 1, status: 'queued' },
  });
  await insertSub(ids.mappedNonMember, {
    membership: null,
    stripe_address_mapping_config: { mappings: [{ source: 'line1', target_entity: 'member' }] },
    completion: { version: 1, status: 'queued' },
  });

  for (const id of Object.values(ids)) {
    await db.query(
      `INSERT INTO ${S}.form_stripe_address_mapping_retry
         (form_submission_id, tenant_id, next_attempt_at)
       VALUES ($1, $2, NOW() - INTERVAL '10 minutes')`,
      [id, tenantId],
    );
  }

  // Apply the migration (replaces functions + cleans false-positive retry rows).
  await db.query(rewriteForSchema(migrationSql, schema));

  // Verify cleanup deleted ONLY the two non-membership rows without mappings.
  const remainingRetries = await db.query(
    `SELECT form_submission_id FROM ${S}.form_stripe_address_mapping_retry ORDER BY form_submission_id`,
  );
  assert.deepEqual(
    remainingRetries.rows.map(r => r.form_submission_id),
    [ids.realMember, ids.mappedNonMember],
  );

  // Claim work via claim_form_payment_reconciliation_work():
  // - realMember and mappedNonMember must be claimed as 'address' (not completion)
  // - nonMemberNull and nonMemberAbsent must be claimed as 'completion' and
  //   must NEVER be re-inserted into form_stripe_address_mapping_retry.
  const claimed = [];
  for (let i = 0; i < 6; i += 1) {
    const res = await db.query(
      `SELECT work_kind, submission->>'id' AS id FROM ${S}.claim_form_payment_reconciliation_work()`,
    );
    if (res.rows.length === 0) break;
    claimed.push(res.rows[0]);
  }
  assert.equal(claimed.length, 4);
  const byId = new Map(claimed.map(c => [c.id, c.work_kind]));
  assert.equal(byId.get(ids.nonMemberNull), 'completion');
  assert.equal(byId.get(ids.nonMemberAbsent), 'completion');
  assert.equal(byId.get(ids.realMember), 'address');
  assert.equal(byId.get(ids.mappedNonMember), 'address');

  // Verify neither non-membership row was re-enrolled in address retry.
  const afterRetries = await db.query(
    `SELECT form_submission_id FROM ${S}.form_stripe_address_mapping_retry ORDER BY form_submission_id`,
  );
  assert.deepEqual(
    afterRetries.rows.map(r => r.form_submission_id),
    [ids.realMember, ids.mappedNonMember],
  );

  // Verify address_due eligibility guard: even if a false-positive retry row
  // were somehow inserted manually, neither claim_form_payment_reconciliation_work()
  // nor claim_form_stripe_address_mapping_retries() will claim it as address work.
  await db.query(
    `UPDATE ${S}.form_payment_completion_retry SET next_attempt_at = NOW() + INTERVAL '1 hour'`,
  );
  await db.query(
    `INSERT INTO ${S}.form_stripe_address_mapping_retry
       (form_submission_id, tenant_id, next_attempt_at)
     VALUES ($1, $2, NOW() - INTERVAL '5 minutes')`,
    [ids.nonMemberNull, tenantId],
  );
  const strayUnified = await db.query(
    `SELECT work_kind, submission->>'id' AS id FROM ${S}.claim_form_payment_reconciliation_work()`,
  );
  assert.equal(strayUnified.rows.length, 0);

  const strayLegacy = await db.query(
    `SELECT submission->>'id' AS id FROM ${S}.claim_form_stripe_address_mapping_retries(20)`,
  );
  assert.equal(strayLegacy.rows.length, 0);
});

after(async () => {
  if (backend) {
    if (schema) {
      await backend.client.query(`DROP SCHEMA IF EXISTS ${quoteIdentifier(schema)} CASCADE`).catch(() => {});
    }
    await backend.stop().catch(() => {});
  }
});
