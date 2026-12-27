import test from 'node:test';
import assert from 'node:assert/strict';
import { saveManualContractOverride } from './contractManualOverrideSave.js';

// Columns of the shared live tables (checked Dec 2026). Like the live database,
// the double rejects a write naming any other column.
const COLUMNS = {
  contract_instance: ['id', 'tenant_id', 'form_id', 'organization_id', 'form_submission_id',
    'signers', 'status', 'timeout_days', 'sent_at', 'created_at', 'updated_at',
    'source_contact_field_id'],
  form_submission: ['id', 'tenant_id', 'form_id', 'organization_id', 'contract_instance_id',
    'submission_data', 'created_date', 'status'],
};

function fakeDb(rows = {}, fail = () => null) {
  const tables = { contract_instance: [], form_submission: [], ...structuredClone(rows) };
  const writes = [];
  const from = (table) => {
    const filters = [];
    let op;
    let values;
    const run = () => {
      const unknown = Object.keys(values || {}).find((c) => !COLUMNS[table].includes(c));
      if (unknown) return { error: { code: 'PGRST204', message: unknown } };
      if (op !== 'delete') writes.push({ table, op, columns: Object.keys(values).sort() });
      const failure = fail(table, op);
      if (failure && !failure.landed) return { error: failure };
      const matches = (row) => filters.every(([c, v]) => row[c] === v);
      const hit = tables[table].filter(matches);
      if (op === 'insert') tables[table].push(structuredClone(values));
      if (op === 'update') hit.forEach((row) => Object.assign(row, structuredClone(values)));
      if (op === 'delete') tables[table] = tables[table].filter((row) => !matches(row));
      return failure ? { error: failure } : { data: hit, error: null };
    };
    const query = {
      insert(v) { op = 'insert'; values = v; return query; },
      update(v) { op = 'update'; values = v; return query; },
      delete() { op = 'delete'; return query; },
      select() { return query; },
      eq(c, v) { filters.push([c, v]); return query; },
      then(resolve, reject) { return Promise.resolve().then(run).then(resolve, reject); },
    };
    return query;
  };
  return { from, tables, writes };
}

const input = (existingContract) => ({
  tenantId: 'tenant-1',
  existingContract,
  contractChanges: existingContract && {
    signers: [{ email: 'a@example.test', signed: true }],
    status: 'received',
    updated_at: '2026-12-02T00:00:00.000Z',
    sent_at: '2026-12-02T00:00:00.000Z',
  },
  newContract: {
    tenant_id: 'tenant-1', form_id: 'form-1', form_submission_id: 'parent-1',
    organization_id: 'org-1', source_contact_field_id: 'field-1', signers: [],
    status: 'received', timeout_days: 30, sent_at: 'd', created_at: 'd', updated_at: 'd',
  },
  submission: {
    tenant_id: 'tenant-1', form_id: 'form-1', organization_id: 'org-1',
    submission_data: { manual_override: true }, created_date: 'd', status: 'submitted',
  },
});

const existing = {
  id: 'contract-1', tenant_id: 'tenant-1', signers: [], status: 'pending',
  sent_at: null, updated_at: '2026-12-01T00:00:00.000Z',
};
const rejected = { message: 'rejected' };

test('writes only live columns and links the submission to the contract', async () => {
  const db = fakeDb();
  const result = await saveManualContractOverride(db, input());
  assert.equal(result.failed, undefined);
  assert.deepEqual(db.writes, [
    { table: 'contract_instance', op: 'insert', columns: [...COLUMNS.contract_instance].sort() },
    { table: 'form_submission', op: 'insert', columns: [...COLUMNS.form_submission].sort() },
  ]);
  assert.equal(db.tables.form_submission[0].contract_instance_id, db.tables.contract_instance[0].id);
});

test('updates an existing contract and saves its submission', async () => {
  const db = fakeDb({ contract_instance: [existing] });
  const result = await saveManualContractOverride(db, input(existing));
  assert.equal(result.failed, undefined);
  assert.equal(db.tables.contract_instance[0].status, 'received');
  assert.equal(db.tables.form_submission[0].contract_instance_id, 'contract-1');
});

for (const landed of [false, true]) {
  for (const failingTable of ['contract_instance', 'form_submission']) {
    const fail = (table, op) => (table === failingTable && op !== 'delete'
      && !(failingTable === 'contract_instance' && op === 'update' && ++fail.updates > 1)
      ? { ...rejected, landed } : null);
    const label = `${failingTable} write fails${landed ? ' after landing' : ''}`;

    test(`new contract: neither row remains when the ${label}`, async () => {
      fail.updates = 0;
      const db = fakeDb({}, fail);
      const result = await saveManualContractOverride(db, input());
      assert.ok(result.failed);
      assert.ok(!result.undoError);
      assert.deepEqual(db.tables, { contract_instance: [], form_submission: [] });
    });

    test(`existing contract: restored when the ${label}`, async () => {
      fail.updates = 0;
      const db = fakeDb({ contract_instance: [existing] }, fail);
      const result = await saveManualContractOverride(db, input(existing));
      assert.ok(result.failed);
      assert.ok(!result.undoError);
      assert.deepEqual(db.tables, { contract_instance: [existing], form_submission: [] });
    });
  }
}

test('reports when the contract cannot be restored', async () => {
  let updates = 0;
  const db = fakeDb({ contract_instance: [existing] }, (table, op) => (
    table === 'form_submission' && op === 'insert'
      || table === 'contract_instance' && op === 'update' && ++updates > 1
      ? rejected : null));
  const result = await saveManualContractOverride(db, input(existing));
  assert.equal(result.failed, 'submission');
  assert.ok(result.undoError);
});
