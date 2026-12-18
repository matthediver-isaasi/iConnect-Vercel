import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateMemberHandleFormat,
  checkHandleProfanityRegex,
  checkHandleProfanityAI,
} from './memberHandle.js';
import { handleMemberSelfHandle } from '../_routes/members/me/handle.js';
import { handleMemberActivity } from '../_routes/members/[memberId]/activity.js';

function createRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
  return res;
}

test('validateMemberHandleFormat enforces length, characters, reserved slugs, and profanity', () => {
  assert.equal(validateMemberHandleFormat('@Jane-Doe-2').ok, true);
  assert.equal(validateMemberHandleFormat('@Jane-Doe-2').handle, 'jane-doe-2');

  // Length bounds (3-30)
  assert.equal(validateMemberHandleFormat('ab').ok, false);
  assert.equal(validateMemberHandleFormat('a'.repeat(31)).ok, false);
  assert.equal(validateMemberHandleFormat('abc').ok, true);
  assert.equal(validateMemberHandleFormat('a'.repeat(30)).ok, true);

  // Format rules
  assert.equal(validateMemberHandleFormat('-abc').ok, false);
  assert.equal(validateMemberHandleFormat('abc-').ok, false);
  assert.equal(validateMemberHandleFormat('ab--cd').ok, false);
  assert.equal(validateMemberHandleFormat('jane_doe').ok, false);
  assert.equal(validateMemberHandleFormat('jane doe').ok, false);

  // Reserved handles
  assert.equal(validateMemberHandleFormat('admin').ok, false);
  assert.equal(validateMemberHandleFormat('guest').ok, false);
  assert.equal(validateMemberHandleFormat('about-me').ok, false);

  // Profanity + leetspeak blocked
  assert.equal(validateMemberHandleFormat('bad-fuck-name').ok, false);
  assert.equal(validateMemberHandleFormat('sh1thead').ok, false);
  assert.equal(validateMemberHandleFormat('john-cock').ok, false);
  assert.equal(validateMemberHandleFormat('f4gg0t').ok, false);

  // Legitimate names (Scunthorpe-safe) allowed
  assert.equal(checkHandleProfanityRegex('hancock').safe, true);
  assert.equal(checkHandleProfanityRegex('sarah-cockburn').safe, true);
  assert.equal(checkHandleProfanityRegex('charles-dickens').safe, true);
  assert.equal(checkHandleProfanityRegex('alex-cummings').safe, true);
  assert.equal(checkHandleProfanityRegex('essex-career-team').safe, true);
  assert.equal(checkHandleProfanityRegex('scunthorpe-uni').safe, true);
});

test('checkHandleProfanityAI rejects unsafe verdict and fails open when unconfigured', async () => {
  const noClient = await checkHandleProfanityAI('jane-doe', { openaiClient: null });
  assert.equal(noClient.safe, true);
  assert.equal(noClient.checkedByAI, false);

  const unsafeClient = {
    chat: {
      completions: {
        async create() {
          return {
            choices: [{ message: { content: JSON.stringify({ is_safe: false, reason: 'offensive' }) } }],
          };
        },
      },
    },
  };
  const rejected = await checkHandleProfanityAI('disguised-slur', { openaiClient: unsafeClient });
  assert.equal(rejected.safe, false);
  assert.equal(rejected.checkedByAI, true);
});

test('PATCH /api/members/me/handle enforces uniqueness, updates handle, and logs activity', async () => {
  const memberId = '11111111-1111-4111-8111-111111111111';
  const otherId = '22222222-2222-4222-8222-222222222222';
  const tenantId = '33333333-3333-4333-8333-333333333333';

  const members = [
    { id: memberId, tenant_id: tenantId, handle: 'old-handle', email: 'jane@example.com' },
    { id: otherId, tenant_id: tenantId, handle: 'taken-handle', email: 'bob@example.com' },
  ];
  const activities = [];

  const db = {
    from(table) {
      if (table === 'member') {
        const filters = [];
        let updatePatch = null;
        const builder = {
          select() { return builder; },
          update(patch) { updatePatch = patch; return builder; },
          eq(col, val) { filters.push((r) => r[col] === val); return builder; },
          neq(col, val) { filters.push((r) => r[col] !== val); return builder; },
          limit() { return builder; },
          async maybeSingle() {
            const match = members.find((r) => filters.every((f) => f(r))) || null;
            return { data: match ? { ...match } : null, error: null };
          },
          async single() {
            const match = members.find((r) => filters.every((f) => f(r)));
            if (updatePatch && match) {
              Object.assign(match, updatePatch);
            }
            return { data: match ? { ...match } : null, error: null };
          },
          then(resolve) {
            const matches = members.filter((r) => filters.every((f) => f(r)));
            return Promise.resolve({ data: matches, error: null }).then(resolve);
          },
        };
        return builder;
      }
      if (table === 'member_profile_activity') {
        return {
          async insert(row) {
            activities.push({ id: 'act-1', created_at: '2026-12-18T12:00:00Z', ...row });
            return { error: null };
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };

  const deps = {
    db,
    getTenantContext: async () => ({
      isAuthenticated: true,
      tenantId,
      memberId,
      email: 'jane@example.com',
    }),
    checkHandleProfanityAI: async () => ({ safe: true, checkedByAI: false }),
  };

  // Taken handle -> 409
  const resTaken = createRes();
  await handleMemberSelfHandle({ method: 'PATCH', body: { handle: 'taken-handle' } }, resTaken, deps);
  assert.equal(resTaken.statusCode, 409);

  // Valid unique handle -> 200 + updated + activity recorded
  const resOk = createRes();
  await handleMemberSelfHandle({ method: 'PATCH', body: { handle: '@New-Handle' } }, resOk, deps);
  assert.equal(resOk.statusCode, 200);
  assert.equal(resOk.body.handle, 'new-handle');
  assert.equal(resOk.body.previousHandle, 'old-handle');
  assert.equal(resOk.body.activityRecorded, true);
  assert.equal(members[0].handle, 'new-handle');
  assert.equal(activities.length, 1);
  assert.equal(activities[0].action, 'handle_changed');
  assert.equal(activities[0].previous_value, 'old-handle');
  assert.equal(activities[0].new_value, 'new-handle');
});

test('GET /api/members/:memberId/activity returns handle change activity for authorized CRM viewer', async () => {
  const memberId = '11111111-1111-4111-8111-111111111111';
  const tenantId = '33333333-3333-4333-8333-333333333333';

  const db = {
    from(table) {
      if (table === 'member') {
        return {
          select() { return this; },
          eq() { return this; },
          async maybeSingle() { return { data: { id: memberId }, error: null }; },
        };
      }
      if (table === 'member_profile_activity') {
        return {
          select() { return this; },
          eq() { return this; },
          order() { return this; },
          async limit() {
            return {
              data: [
                {
                  id: 'act-1',
                  action: 'handle_changed',
                  previous_value: 'old-handle',
                  new_value: 'new-handle',
                  actor_email: 'jane@example.com',
                  created_at: '2026-12-18T12:00:00Z',
                },
              ],
              error: null,
            };
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };

  const res = createRes();
  await handleMemberActivity(
    { method: 'GET', query: { memberId } },
    res,
    {
      db,
      getTenantContext: async () => ({
        isAuthenticated: true,
        tenantId,
        memberId: '99999999-9999-4999-8999-999999999999',
        roleId: 'role-admin',
      }),
      hasAdminAccess: async () => true,
      hasFeatureAccess: async () => false,
    }
  );
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.activities.length, 1);
  assert.equal(res.body.activities[0].new_value, 'new-handle');
});
