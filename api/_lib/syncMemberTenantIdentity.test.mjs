import test from 'node:test';
import assert from 'node:assert/strict';
import {
  backfillMissingIdentityNames,
  syncMemberToTenantIdentity,
} from './syncMemberTenantIdentity.js';

function createMockSupabase({ identities = [], members = [], tenantUsers = [] } = {}) {
  const tables = {
    tenant_identity: identities.map(r => ({ ...r })),
    member: members.map(r => ({ ...r })),
    tenant_user: tenantUsers.map(r => ({ ...r })),
  };
  const updates = [];

  function makeQuery(table) {
    const filters = [];
    let pendingUpdate = null;
    let limitN = null;

    const q = {
      select() { return q; },
      eq(col, val) { filters.push(r => r[col] === val); return q; },
      neq(col, val) { filters.push(r => r[col] !== val); return q; },
      limit(n) { limitN = n; return q; },
      update(patch) { pendingUpdate = patch; return q; },
      async maybeSingle() {
        const rows = (tables[table] || []).filter(r => filters.every(f => f(r)));
        return { data: rows[0] || null, error: null };
      },
      then(resolve) {
        let rows = (tables[table] || []).filter(r => filters.every(f => f(r)));
        if (pendingUpdate) {
          for (const r of rows) {
            Object.assign(r, pendingUpdate);
            updates.push({ table, id: r.id, patch: { ...pendingUpdate } });
          }
          return Promise.resolve({ data: rows, error: null }).then(resolve);
        }
        if (limitN !== null) rows = rows.slice(0, limitN);
        return Promise.resolve({ data: rows, error: null }).then(resolve);
      },
    };
    return q;
  }

  return {
    from: (table) => makeQuery(table),
    tables,
    updates,
  };
}

test('syncMemberToTenantIdentity syncs name and email when identity is exclusively linked to one member', async () => {
  const db = createMockSupabase({
    identities: [{ id: 'id-1', email: 'old@agcas.org.uk', first_name: null, last_name: null }],
    members: [{ id: 'm-1', identity_id: 'id-1' }],
  });

  const res = await syncMemberToTenantIdentity(db, {
    memberId: 'm-1',
    identityId: 'id-1',
    firstName: 'Lucy',
    lastName: 'Begley',
    email: 'Lucy@GraduateFutures.org',
    changedFields: ['email'],
  });

  assert.equal(res.updated, true);
  assert.equal(db.tables.tenant_identity[0].email, 'lucy@graduatefutures.org');
  assert.equal(db.tables.tenant_identity[0].first_name, 'Lucy');
  assert.equal(db.tables.tenant_identity[0].last_name, 'Begley');
});

test('syncMemberToTenantIdentity does NOT change email or existing names when identity is shared across tenants', async () => {
  const db = createMockSupabase({
    identities: [{ id: 'id-shared', email: 'shared@example.org', first_name: 'Existing', last_name: null }],
    members: [
      { id: 'm-1', identity_id: 'id-shared' },
      { id: 'm-2', identity_id: 'id-shared' },
    ],
  });

  const res = await syncMemberToTenantIdentity(db, {
    memberId: 'm-1',
    identityId: 'id-shared',
    firstName: 'Changed',
    lastName: 'Person',
    email: 'new@example.org',
    changedFields: ['first_name', 'last_name', 'email'],
  });

  assert.equal(res.updated, true);
  // Email and existing first_name stay protected; only blank last_name is backfilled
  assert.equal(db.tables.tenant_identity[0].email, 'shared@example.org');
  assert.equal(db.tables.tenant_identity[0].first_name, 'Existing');
  assert.equal(db.tables.tenant_identity[0].last_name, 'Person');
});

test('syncMemberToTenantIdentity skips email sync if another tenant_identity already owns the new email', async () => {
  const db = createMockSupabase({
    identities: [
      { id: 'id-1', email: 'old@example.org', first_name: 'Old', last_name: 'Name' },
      { id: 'id-other', email: 'taken@example.org', first_name: 'Other', last_name: 'User' },
    ],
    members: [{ id: 'm-1', identity_id: 'id-1' }],
  });

  const res = await syncMemberToTenantIdentity(db, {
    memberId: 'm-1',
    identityId: 'id-1',
    firstName: 'New',
    lastName: 'Name',
    email: 'taken@example.org',
    changedFields: ['first_name', 'email'],
  });

  assert.equal(res.updated, true);
  assert.equal(db.tables.tenant_identity[0].first_name, 'New');
  assert.equal(db.tables.tenant_identity[0].email, 'old@example.org');
});

test('backfillMissingIdentityNames fills only null/blank fields and never overwrites existing names', async () => {
  const db = createMockSupabase({
    identities: [{ id: 'id-1', email: 'a@example.org', first_name: 'Alice', last_name: null }],
  });

  const res = await backfillMissingIdentityNames(db, db.tables.tenant_identity[0], {
    firstName: 'Alicia',
    lastName: 'Smith',
  });

  assert.equal(res.updated, true);
  assert.equal(db.tables.tenant_identity[0].first_name, 'Alice');
  assert.equal(db.tables.tenant_identity[0].last_name, 'Smith');
});
