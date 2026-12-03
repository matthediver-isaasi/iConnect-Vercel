import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

// Disposable local PostgreSQL only: cascade archive is destructive and must
// never be exercised against a shared database connection.
const runtimeMigration = fileURLToPath(new URL(
  '../../supabase/migrations/20260826_custom_object_relationship_runtime.sql',
  import.meta.url,
));
const currentSetMigration = fileURLToPath(new URL(
  '../../supabase/migrations/20261101_department_current_set.sql',
  import.meta.url,
));
const cascadeMigration = fileURLToPath(new URL(
  '../../supabase/migrations/202612030002_custom_object_record_cascade_archive.sql',
  import.meta.url,
));
const timeout = 60_000;
const executable = name => spawnSync('sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).stdout.trim();

function run(command, args, input = '') {
  const result = spawnSync(command, args, { input, encoding: 'utf8', timeout });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout.trim();
}

function runAsync(command, args, input = '') {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.once('error', reject);
    child.once('close', status => resolve({ status, stdout, stderr }));
    child.stdin.end(input);
  });
}

// The real Department current-set lock and record/edge serialisation triggers,
// taken verbatim from their migration so lock ordering is tested against them.
async function currentSetSerialisationSql() {
  const source = await readFile(currentSetMigration, 'utf8');
  const start = source.indexOf('CREATE OR REPLACE FUNCTION public.department_current_set_lock(p_tenant_id uuid)');
  const end = source.indexOf('DROP TRIGGER IF EXISTS department_current_set_config_serialise', start);
  assert.ok(start >= 0 && end > start, 'current-set serialisation SQL not found');
  return source.slice(start, end);
}

function fails(command, args, input) {
  const result = spawnSync(command, args, { input, encoding: 'utf8', timeout });
  assert.notEqual(result.status, 0, 'expected SQL to fail');
  return `${result.stdout}\n${result.stderr}`;
}

const tenant = 'a0000000-0000-4000-8000-000000000001';
const otherTenant = 'a0000000-0000-4000-8000-000000000002';
const id = n => `b0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ID = Object.freeze({
  departmentObject: id(1), workforceObject: id(2), equipmentObject: id(3), logObject: id(4),
  cycleObject: id(5),
  workforceDepartment: id(10), equipmentDepartment: id(11), logEquipment: id(12),
  memberDepartment: id(13), cycleA: id(14), cycleB: id(15), optionalLink: id(16),
  department: id(20), secondDepartment: id(21), blockedDepartment: id(22), staleDepartment: id(23),
  workforce: id(30), workforceTwo: id(31), sharedWorkforce: id(32), equipment: id(33),
  log: id(34), blockedWorkforce: id(35), staleWorkforce: id(36), lateWorkforce: id(37),
  optionalChild: id(38), cycleX: id(39), cycleY: id(40), foreignWorkforce: id(41),
  lockDepartment: id(24), lockSpare: id(25), lockWorkforce: id(42), lockShared: id(43),
  member: id(50),
});
const q = value => `'${String(value).replaceAll("'", "''")}'`;

function fixtureSql(serialisationSql) {
  const object = (objectId, key, label, tenantId = tenant) => `INSERT INTO custom_object_definition
    (id,tenant_id,object_key,singular_label,plural_label,status)
    VALUES (${q(objectId)},${q(tenantId)},${q(key)},${q(label)},${q(`${label}s`)},'active');`;
  const definition = (defId, key, sourceKind, sourceObject, targetObject, required = true, tenantId = tenant) => `
    INSERT INTO custom_object_relationship_definition
      (id,tenant_id,relationship_key,source_kind,source_custom_object_id,target_kind,target_custom_object_id,
       cardinality,source_label,target_label,is_required,status)
    VALUES (${q(defId)},${q(tenantId)},${q(key)},${q(sourceKind)},${sourceObject ? q(sourceObject) : 'NULL'},
      'custom_object',${q(targetObject)},'many_to_one','source','target',${required},'active');`;
  const record = (recordId, objectId, name, tenantId = tenant) =>
    `(${q(recordId)},${q(tenantId)},${q(objectId)},${q(JSON.stringify({ name }))})`;
  const edge = (defId, source, target, tenantId = tenant) =>
    `(${q(tenantId)},${q(defId)},${q(source)},${q(target)})`;
  return `
    CREATE EXTENSION IF NOT EXISTS pgcrypto;
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE tenant (id uuid PRIMARY KEY);
    CREATE TABLE custom_object_definition (
      id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenant(id), object_key text NOT NULL,
      singular_label text NOT NULL, plural_label text NOT NULL, status text NOT NULL,
      archived_at timestamptz, archived_by text, updated_by text, updated_at timestamptz
    );
    CREATE TABLE custom_object_record (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenant(id),
      custom_object_id uuid NOT NULL, data jsonb NOT NULL DEFAULT '{}'::jsonb, created_by text, updated_by text,
      archived_at timestamptz, archived_by text, archive_reason text,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE custom_object_relationship_definition (
      id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenant(id), relationship_key text NOT NULL,
      source_kind text NOT NULL, source_custom_object_id uuid, target_kind text NOT NULL, target_custom_object_id uuid,
      cardinality text NOT NULL, source_label text NOT NULL, target_label text NOT NULL,
      is_required boolean NOT NULL DEFAULT false, status text NOT NULL,
      archived_at timestamptz, archived_by text, updated_by text, updated_at timestamptz
    );
    CREATE TABLE custom_object_relationship (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenant(id),
      relationship_definition_id uuid NOT NULL, source_record_id uuid NOT NULL, target_record_id uuid NOT NULL,
      archived_at timestamptz, archived_by text
    );
    INSERT INTO tenant VALUES (${q(tenant)}), (${q(otherTenant)});
    CREATE TABLE department_current_set_config (tenant_id uuid NOT NULL, form_id uuid NOT NULL, config jsonb NOT NULL);
    INSERT INTO department_current_set_config VALUES (${q(tenant)}, gen_random_uuid(), '{}'::jsonb);
    ${serialisationSql}
    ${object(ID.departmentObject, 'org_department', 'Department')}
    ${object(ID.workforceObject, 'workforce_row', 'Workforce')}
    ${object(ID.equipmentObject, 'equipment', 'Equipment')}
    ${object(ID.logObject, 'service_log', 'Service log')}
    ${object(ID.cycleObject, 'cycle', 'Cycle')}
    ${definition(ID.workforceDepartment, 'workforce_department', 'custom_object', ID.workforceObject, ID.departmentObject)}
    ${definition(ID.equipmentDepartment, 'equipment_department', 'custom_object', ID.equipmentObject, ID.departmentObject)}
    ${definition(ID.logEquipment, 'log_equipment', 'custom_object', ID.logObject, ID.equipmentObject)}
    ${definition(ID.memberDepartment, 'member_department', 'member', null, ID.departmentObject)}
    ${definition(ID.cycleA, 'cycle_a', 'custom_object', ID.cycleObject, ID.cycleObject)}
    ${definition(ID.optionalLink, 'optional_link', 'custom_object', ID.workforceObject, ID.departmentObject, false)}
    INSERT INTO custom_object_record (id,tenant_id,custom_object_id,data) VALUES
      ${[
        record(ID.department, ID.departmentObject, 'Radiology based Nuclear Medicine'),
        record(ID.secondDepartment, ID.departmentObject, 'Second'),
        record(ID.blockedDepartment, ID.departmentObject, 'Blocked'),
        record(ID.staleDepartment, ID.departmentObject, 'Stale'),
        record(ID.workforce, ID.workforceObject, 'Radiographer'),
        record(ID.workforceTwo, ID.workforceObject, 'Nurse'),
        record(ID.sharedWorkforce, ID.workforceObject, 'Shared'),
        record(ID.equipment, ID.equipmentObject, 'Gamma camera'),
        record(ID.log, ID.logObject, 'Service 2025'),
        record(ID.blockedWorkforce, ID.workforceObject, 'Blocked row'),
        record(ID.staleWorkforce, ID.workforceObject, 'Stale row'),
        record(ID.lateWorkforce, ID.workforceObject, 'Late row'),
        record(ID.optionalChild, ID.workforceObject, 'Optional only'),
        record(ID.cycleX, ID.cycleObject, 'X'),
        record(ID.cycleY, ID.cycleObject, 'Y'),
        record(ID.lockDepartment, ID.departmentObject, 'Lock order'),
        record(ID.lockSpare, ID.departmentObject, 'Lock spare'),
        record(ID.lockWorkforce, ID.workforceObject, 'Lock row'),
        record(ID.lockShared, ID.workforceObject, 'Lock shared'),
      ].join(',\n')};
    \\i ${runtimeMigration}
    INSERT INTO custom_object_relationship (tenant_id,relationship_definition_id,source_record_id,target_record_id) VALUES
      ${[
        edge(ID.workforceDepartment, ID.workforce, ID.department),
        edge(ID.workforceDepartment, ID.workforceTwo, ID.department),
        edge(ID.workforceDepartment, ID.sharedWorkforce, ID.department),
        edge(ID.workforceDepartment, ID.sharedWorkforce, ID.secondDepartment),
        edge(ID.equipmentDepartment, ID.equipment, ID.department),
        edge(ID.logEquipment, ID.log, ID.equipment),
        edge(ID.optionalLink, ID.optionalChild, ID.department),
        edge(ID.workforceDepartment, ID.blockedWorkforce, ID.blockedDepartment),
        edge(ID.memberDepartment, ID.member, ID.blockedDepartment),
        edge(ID.workforceDepartment, ID.staleWorkforce, ID.staleDepartment),
        edge(ID.cycleA, ID.cycleX, ID.cycleY),
        edge(ID.cycleA, ID.cycleY, ID.cycleX),
        edge(ID.workforceDepartment, ID.lockWorkforce, ID.lockDepartment),
        edge(ID.workforceDepartment, ID.lockShared, ID.secondDepartment),
        edge(ID.workforceDepartment, ID.lockShared, ID.lockSpare),
      ].join(',\n')};
    \\i ${cascadeMigration}
  `;
}

test('cascade archive RPC archives confirmed required dependents together and keeps every other guard', { timeout: 120_000 }, async t => {
  const initdb = executable('initdb');
  const pgCtl = executable('pg_ctl');
  const psql = executable('psql');
  if (!initdb || !pgCtl || !psql) return t.skip('local PostgreSQL tools unavailable; no database was contacted');

  const root = await mkdtemp(path.join(tmpdir(), 'cascade-archive-'));
  const data = path.join(root, 'data');
  const socket = path.join(root, 'socket');
  run('mkdir', ['-p', socket]);
  run(initdb, ['-D', data, '--no-locale', '--encoding=UTF8', '--auth=trust', '-U', 'postgres']);
  run(pgCtl, ['-D', data, '-l', path.join(root, 'postgres.log'), '-o', `-k ${socket}`, '-w', 'start']);
  const args = ['-h', socket, '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q'];
  const scalar = statement => run(psql, [...args, '-t', '-A'], statement);
  const preview = recordId => JSON.parse(scalar(
    `SELECT custom_object_record_archive_dependents(${q(tenant)}::uuid, ${q(recordId)}::uuid)::text;`,
  ));
  const cascade = (objectId, recordId, fingerprint, reason = 'Closed') => `
    SELECT archive_custom_object_record_cascade(${q(tenant)}::uuid, ${q(objectId)}::uuid,
      ${q(recordId)}::uuid, ${fingerprint === null ? 'NULL' : q(fingerprint)}, 'member:admin',
      now(), ${q(reason)})::text;`;
  const archivedAt = recordId => scalar(
    `SELECT archived_at IS NOT NULL FROM custom_object_record WHERE id=${q(recordId)}::uuid;`,
  );
  try {
    run(psql, args, fixtureSql(await currentSetSerialisationSql()));
    // The migration is safe to apply again.
    run(psql, args, `\\i ${cascadeMigration}`);

    // Plain archive and edge-only removal of a final required link stay blocked.
    assert.match(fails(psql, args, `UPDATE custom_object_record SET archived_at=now()
      WHERE id=${q(ID.department)}::uuid;`), /required relationship cannot lose its final active edge/);
    const workforceEdge = scalar(`SELECT id FROM custom_object_relationship
      WHERE source_record_id=${q(ID.workforce)}::uuid;`);
    assert.match(fails(psql, args, `SELECT archive_custom_object_relationship(${q(tenant)}::uuid,
      ${q(workforceEdge)}::uuid,'member:admin');`), /required relationship cannot lose its final active edge/);

    // Preview: direct children, recursion, and no shared/optional children.
    const plan = preview(ID.department);
    const planned = plan.dependents.map(item => item.record_id).sort();
    assert.deepEqual(planned, [ID.workforce, ID.workforceTwo, ID.equipment, ID.log].sort());
    assert.equal(plan.dependents.find(item => item.record_id === ID.log).depth, 2);
    assert.equal(plan.dependents.find(item => item.record_id === ID.log).parent_record_id, ID.equipment);
    assert.deepEqual(plan.blockers, []);
    assert.equal(plan.archived, false);

    // Tenant scoping: another tenant cannot resolve this record.
    assert.match(fails(psql, args, `SELECT custom_object_record_archive_dependents(
      ${q(otherTenant)}::uuid, ${q(ID.department)}::uuid);`), /not found/);

    // A missing or wrong fingerprint never cascades.
    assert.match(fails(psql, args, cascade(ID.departmentObject, ID.department, null)), /CASCADE_STALE/);
    assert.match(fails(psql, args, cascade(ID.departmentObject, ID.department, 'wrong')), /CASCADE_STALE/);
    assert.equal(archivedAt(ID.workforce), 'f');

    const result = JSON.parse(scalar(cascade(ID.departmentObject, ID.department, plan.fingerprint)));
    assert.deepEqual([...result.archived_record_ids].sort(), planned);
    for (const recordId of [ID.department, ...planned]) assert.equal(archivedAt(recordId), 't');
    // A child with another Department keeps its record and its other link.
    assert.equal(archivedAt(ID.sharedWorkforce), 'f');
    assert.equal(archivedAt(ID.optionalChild), 'f');
    assert.equal(scalar(`SELECT string_agg(target_record_id::text || ':' || (archived_at IS NULL)::text, ',' ORDER BY archived_at NULLS FIRST)
      FROM custom_object_relationship WHERE source_record_id=${q(ID.sharedWorkforce)}::uuid;`),
    `${ID.secondDepartment}:true,${ID.department}:false`);
    assert.equal(scalar(`SELECT archived_at IS NOT NULL FROM custom_object_relationship
      WHERE source_record_id=${q(ID.optionalChild)}::uuid;`), 't');
    // Provenance: reason and cascade rows reference the parent.
    assert.equal(scalar(`SELECT archive_reason FROM custom_object_record WHERE id=${q(ID.department)}::uuid;`), 'Closed');
    assert.match(scalar(`SELECT archive_reason FROM custom_object_record WHERE id=${q(ID.log)}::uuid;`),
      new RegExp(`parent Equipment record ${ID.equipment} was archived \\(cascade from Department ${ID.department}\\)`));
    assert.equal(scalar(`SELECT count(*) FROM custom_object_record_archive_cascade
      WHERE root_record_id=${q(ID.department)}::uuid AND archived_by='member:admin';`), '4');
    assert.equal(scalar(`SELECT depth FROM custom_object_record_archive_cascade WHERE record_id=${q(ID.log)}::uuid;`), '2');

    // Core-record dependents block the whole cascade.
    const blocked = preview(ID.blockedDepartment);
    assert.deepEqual(blocked.blockers.map(item => [item.kind, item.record_id]), [['member', ID.member]]);
    assert.match(fails(psql, args, cascade(ID.departmentObject, ID.blockedDepartment, blocked.fingerprint)), /CASCADE_BLOCKED/);
    assert.equal(archivedAt(ID.blockedDepartment), 'f');
    assert.equal(archivedAt(ID.blockedWorkforce), 'f');

    // A dependent added after review makes the preview stale.
    const stale = preview(ID.staleDepartment);
    run(psql, args, `INSERT INTO custom_object_relationship (tenant_id,relationship_definition_id,source_record_id,target_record_id)
      VALUES (${q(tenant)},${q(ID.workforceDepartment)},${q(ID.lateWorkforce)},${q(ID.staleDepartment)});`);
    assert.match(fails(psql, args, cascade(ID.departmentObject, ID.staleDepartment, stale.fingerprint)), /CASCADE_STALE/);
    assert.equal(archivedAt(ID.staleWorkforce), 'f');
    const fresh = preview(ID.staleDepartment);
    assert.notEqual(fresh.fingerprint, stale.fingerprint);
    run(psql, args, cascade(ID.departmentObject, ID.staleDepartment, fresh.fingerprint));
    assert.equal(archivedAt(ID.lateWorkforce), 't');

    // Mutually required records are archived together in one statement.
    const cycle = preview(ID.cycleX);
    assert.deepEqual(cycle.dependents.map(item => item.record_id), [ID.cycleY]);
    run(psql, args, cascade(ID.cycleObject, ID.cycleX, cycle.fingerprint));
    assert.equal(archivedAt(ID.cycleY), 't');

    // Lock order matches Department current-set writes: a reconciliation holds
    // the tenant current-set lock and then retires a required edge while a
    // cascade starts. The cascade must wait for the current-set lock instead of
    // holding relationship locks first, which would deadlock.
    const lockPlan = preview(ID.lockDepartment);
    const reconciliation = runAsync(psql, args, `BEGIN;
      SELECT department_current_set_lock(${q(tenant)}::uuid);
      SELECT pg_sleep(1.5);
      UPDATE custom_object_relationship SET archived_at=now()
        WHERE source_record_id=${q(ID.lockShared)}::uuid AND target_record_id=${q(ID.lockSpare)}::uuid;
      COMMIT;`);
    await new Promise(resolve => setTimeout(resolve, 400));
    const concurrentCascade = runAsync(psql, args,
      `SET deadlock_timeout = '200ms';${cascade(ID.departmentObject, ID.lockDepartment, lockPlan.fingerprint)}`);
    const [reconciled, cascaded] = await Promise.all([reconciliation, concurrentCascade]);
    assert.equal(reconciled.status, 0, reconciled.stderr);
    assert.equal(cascaded.status, 0, cascaded.stderr);
    assert.equal(archivedAt(ID.lockDepartment), 't');
    assert.equal(archivedAt(ID.lockWorkforce), 't');
    assert.equal(archivedAt(ID.lockShared), 'f');

    // Only the service role may call either function.
    assert.match(fails(psql, args, `SET ROLE authenticated; SELECT custom_object_record_archive_dependents(
      ${q(tenant)}::uuid, ${q(ID.secondDepartment)}::uuid);`), /permission denied/);
  } finally {
    spawnSync(pgCtl, ['-D', data, '-m', 'immediate', 'stop'], { encoding: 'utf8', timeout });
    await rm(root, { recursive: true, force: true });
  }
});
