import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemberGroupForumsHandler } from './forums.js';

function createRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const GROUP_ID = '22222222-2222-4222-8222-222222222222';
const ADMIN_MEMBER_ID = '33333333-3333-4333-8333-333333333333';
const REGULAR_MEMBER_ID = '44444444-4444-4444-8444-444444444444';
const FORUM_1_ID = '55555555-5555-4555-8555-555555555555';

function makeDb({ isGroupAdmin = true } = {}) {
  const groups = [
    {
      id: GROUP_ID,
      tenant_id: TENANT_ID,
      name: 'Steering Group',
      roles: ['Chair', 'Committee', 'Member'],
      is_active: true,
      forum_enabled: true,
    },
  ];
  const assignments = [
    {
      id: 'a1',
      tenant_id: TENANT_ID,
      group_id: GROUP_ID,
      member_id: ADMIN_MEMBER_ID,
      is_group_admin: isGroupAdmin,
      expires_at: null,
    },
    {
      id: 'a2',
      tenant_id: TENANT_ID,
      group_id: GROUP_ID,
      member_id: REGULAR_MEMBER_ID,
      is_group_admin: false,
      expires_at: null,
    },
  ];
  const categories = [
    {
      id: FORUM_1_ID,
      tenant_id: TENANT_ID,
      group_id: GROUP_ID,
      name: 'General Discussion',
      description: 'Open to all',
      slug: 'steering-group-general',
      is_active: true,
      allowed_group_roles: [],
    },
  ];

  let nextId = 2;

  const db = {
    categories,
    from(table) {
      if (table === 'member_group') {
        const filters = [];
        let patch = null;
        const b = {
          select() { return b; },
          update(p) { patch = p; return b; },
          eq(col, val) { filters.push((r) => r[col] === val); return b; },
          async maybeSingle() {
            const match = groups.find((r) => filters.every((f) => f(r))) || null;
            return { data: match ? { ...match } : null, error: null };
          },
          then(resolve) {
            if (patch) {
              groups.filter((r) => filters.every((f) => f(r))).forEach((r) => Object.assign(r, patch));
            }
            return Promise.resolve({ data: null, error: null }).then(resolve);
          },
        };
        return b;
      }

      if (table === 'member_group_assignment') {
        const filters = [];
        const b = {
          select() { return b; },
          eq(col, val) { filters.push((r) => r[col] === val); return b; },
          then(resolve) {
            const rows = assignments.filter((r) => filters.every((f) => f(r)));
            return Promise.resolve({ data: rows, error: null }).then(resolve);
          },
        };
        return b;
      }

      if (table === 'forum_category') {
        const filters = [];
        let insertRow = null;
        let updatePatch = null;
        let headCount = false;
        const b = {
          select(_cols, opts) {
            if (opts?.head) headCount = true;
            return b;
          },
          insert(row) { insertRow = row; return b; },
          update(patch) { updatePatch = patch; return b; },
          eq(col, val) { filters.push((r) => r[col] === val); return b; },
          async maybeSingle() {
            const match = categories.find((r) => filters.every((f) => f(r))) || null;
            return { data: match ? { ...match } : null, error: null };
          },
          async single() {
            if (insertRow) {
              const created = { id: `66666666-6666-4666-8666-66666666666${nextId++}`, ...insertRow };
              categories.push(created);
              return { data: { ...created }, error: null };
            }
            const match = categories.find((r) => filters.every((f) => f(r)));
            if (updatePatch && match) Object.assign(match, updatePatch);
            return { data: match ? { ...match } : null, error: null };
          },
          then(resolve) {
            if (headCount) {
              const count = categories.filter((r) => filters.every((f) => f(r))).length;
              return Promise.resolve({ count, error: null }).then(resolve);
            }
            if (updatePatch) {
              categories.filter((r) => filters.every((f) => f(r))).forEach((r) => Object.assign(r, updatePatch));
            }
            return Promise.resolve({ data: null, error: null }).then(resolve);
          },
        };
        return b;
      }

      throw new Error(`Unexpected table ${table}`);
    },
  };

  return db;
}

test('Group admin can create multiple forums with sanitized role restrictions, edit, and hide them', async () => {
  const db = makeDb({ isGroupAdmin: true });
  const handler = createMemberGroupForumsHandler({
    db,
    getTenantContextFn: async () => ({
      isAuthenticated: true,
      tenantId: TENANT_ID,
      memberId: ADMIN_MEMBER_ID,
    }),
    hasAdminAccessFn: async () => false,
    hasFeatureAccessFn: async () => false,
    ensureUniqueSlugFn: async (_t, slug) => slug,
  });

  // POST: create a role-restricted second forum
  const resPost = createRes();
  await handler(
    {
      method: 'POST',
      body: {
        groupId: GROUP_ID,
        name: 'Committee Only',
        description: 'Private committee discussions',
        allowedGroupRoles: ['Chair', 'Committee', 'BogusRole', 'Chair'],
      },
    },
    resPost
  );
  assert.equal(resPost.statusCode, 201);
  assert.equal(resPost.body.forum.name, 'Committee Only');
  assert.deepEqual(resPost.body.forum.allowed_group_roles, ['Chair', 'Committee']);
  assert.equal(db.categories.length, 2);

  // PATCH: update forum name and roles
  const resPatch = createRes();
  await handler(
    {
      method: 'PATCH',
      body: {
        groupId: GROUP_ID,
        forumId: resPost.body.forum.id,
        name: 'Chair Only',
        allowedGroupRoles: ['Chair'],
      },
    },
    resPatch
  );
  assert.equal(resPatch.statusCode, 200);
  assert.equal(resPatch.body.forum.name, 'Chair Only');
  assert.deepEqual(resPatch.body.forum.allowed_group_roles, ['Chair']);

  // DELETE: soft-deactivate forum
  const resDel = createRes();
  await handler(
    {
      method: 'DELETE',
      body: {
        groupId: GROUP_ID,
        forumId: resPost.body.forum.id,
      },
    },
    resDel
  );
  assert.equal(resDel.statusCode, 200);
  assert.equal(resDel.body.deactivated, true);
  assert.equal(db.categories.find((c) => c.id === resPost.body.forum.id).is_active, false);
});

test('Regular non-admin group member is rejected (403) when trying to create a group forum', async () => {
  const db = makeDb({ isGroupAdmin: false });
  const handler = createMemberGroupForumsHandler({
    db,
    getTenantContextFn: async () => ({
      isAuthenticated: true,
      tenantId: TENANT_ID,
      memberId: REGULAR_MEMBER_ID,
    }),
    hasAdminAccessFn: async () => false,
    hasFeatureAccessFn: async () => false,
    ensureUniqueSlugFn: async (_t, slug) => slug,
  });

  const res = createRes();
  await handler(
    {
      method: 'POST',
      body: { groupId: GROUP_ID, name: 'Unauthorized Forum' },
    },
    res
  );
  assert.equal(res.statusCode, 403);
});
