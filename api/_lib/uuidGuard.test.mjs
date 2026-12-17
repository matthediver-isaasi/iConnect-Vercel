import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createCustomObjectRouteHandler } from './customObjectRoute.js';
import { resolveResource } from './entityMeta.js';

const INVALID_IDS = ['default.asp', '1838704', 'Page-1'];

function createRes() {
  const res = {
    statusCode: 200,
    headers: {},
    payload: null,
    setHeader(name, value) {
      this.headers[name] = value;
      return this;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.payload = body;
      return this;
    },
    send(body) {
      this.payload = body;
      return this;
    },
    end() {
      return this;
    },
  };
  return res;
}

test('customObjectRoute rejects non-UUID core recordIds before invoking service', async () => {
  let serviceCalled = false;
  const dependencies = {
    getTenantContext: async () => ({
      isAuthenticated: true,
      tenantId: '11111111-1111-4111-8111-111111111111',
      tenantUserId: '22222222-2222-4222-8222-222222222222',
    }),
    hasAdminAccess: async () => true,
    createCustomObjectService: () => ({
      listCoreRelationshipDefinitions: async () => { serviceCalled = true; return { data: [] }; },
      listCoreRelationships: async () => { serviceCalled = true; return { data: [] }; },
      coreEntityPicker: async () => { serviceCalled = true; return { data: [] }; },
      createCoreRelationship: async () => { serviceCalled = true; return { id: 'edge-1' }; },
      updateCoreRelationship: async () => { serviceCalled = true; return { id: 'edge-1' }; },
      archiveCoreRelationship: async () => { serviceCalled = true; return { id: 'edge-1' }; },
    }),
  };

  const resourceHandler = createCustomObjectRouteHandler('resource', dependencies);
  const itemHandler = createCustomObjectRouteHandler('item', dependencies);

  for (const badId of INVALID_IDS) {
    const requests = [
      { handler: resourceHandler, req: { method: 'GET', query: { objectId: 'core', resource: 'relationship-definitions', kind: 'member', recordId: badId } } },
      { handler: resourceHandler, req: { method: 'GET', query: { objectId: 'core', resource: 'relationships', kind: 'member', recordId: badId, definitionId: '33333333-3333-4333-8333-333333333333' } } },
      { handler: resourceHandler, req: { method: 'GET', query: { objectId: 'core', resource: 'entity-picker', kind: 'member', recordId: badId, definitionId: '33333333-3333-4333-8333-333333333333' } } },
      { handler: resourceHandler, req: { method: 'POST', query: { objectId: 'core', resource: 'relationships', kind: 'member', recordId: badId }, body: {} } },
      { handler: itemHandler, req: { method: 'PATCH', query: { objectId: 'core', resource: 'relationships', resourceId: '44444444-4444-4444-8444-444444444444', kind: 'member', recordId: badId }, body: {} } },
      { handler: itemHandler, req: { method: 'DELETE', query: { objectId: 'core', resource: 'relationships', resourceId: '44444444-4444-4444-8444-444444444444', kind: 'member', recordId: badId } } },
    ];

    for (const { handler, req } of requests) {
      const res = createRes();
      await handler(req, res);
      assert.equal(res.statusCode, 400, `expected 400 for ${req.method} ${req.query.resource} with ${badId}`);
      assert.equal(res.payload?.error, 'Invalid recordId');
    }
  }

  assert.equal(serviceCalled, false, 'service must not be invoked for non-UUID core recordIds');
});

test('entityMeta resolveResource short-circuits non-UUID identifiers before querying DB', async () => {
  let dbQueried = false;
  const fakeDb = {
    from() {
      dbQueried = true;
      throw new Error('DB should not be queried for non-UUID identifier');
    },
  };

  for (const badId of INVALID_IDS) {
    const result = await resolveResource(
      '11111111-1111-4111-8111-111111111111',
      badId,
      Date.now(),
      fakeDb,
    );
    assert.equal(result, null, `expected null for ${badId}`);
  }
  assert.equal(dbQueried, false);
});

test('generic entity by-ID handler rejects non-UUID IDs before any DB query', async () => {
  const { default: entityByIdHandler } = await import('../entities/[entity]/[id].js');
  let dbQueried = false;
  const fakeDb = {
    from() {
      dbQueried = true;
      throw new Error('DB should not be queried for non-UUID entity id');
    },
  };

  for (const badId of INVALID_IDS) {
    const getRes = createRes();
    await entityByIdHandler(
      { method: 'GET', query: { entity: 'Member', id: badId }, headers: {} },
      getRes,
      {
        supabase: fakeDb,
        getTenantContext: async () => {
          throw new Error('getTenantContext should not run before UUID check');
        },
      },
    );
    assert.equal(getRes.statusCode, 404, `expected 404 for GET Member/${badId}`);

    const patchRes = createRes();
    await entityByIdHandler(
      { method: 'PATCH', query: { entity: 'Member', id: badId }, body: { first_name: 'Test' }, headers: {} },
      patchRes,
      {
        supabase: fakeDb,
        getTenantContext: async () => {
          throw new Error('getTenantContext should not run before UUID check');
        },
      },
    );
    assert.equal(patchRes.statusCode, 400, `expected 400 for PATCH Member/${badId}`);
  }

  assert.equal(dbQueried, false);
});

test('server public, admin, entity-list, and SSR resolvers guard UUID parameters before DB queries', () => {
  const checks = [
    {
      path: 'api/entities/[entity]/index.js',
      patterns: [
        /import\s*\{\s*isValidUuid\s*\}\s*from\s*'\.\.\/\.\.\/\.\.\/shared\/uuid\.js'/,
        /if\s*\(!isValidUuid\(resolvedMemberId\)\)/,
        /if\s*\(!isValidUuid\(requestedOrgId\)\)/,
      ],
    },
    {
      path: 'api/_routes/admin/members/[memberId]/gocardless-mandate.js',
      patterns: [
        /import\s*\{\s*isValidUuid\s*\}\s*from\s*'\.\.\/\.\.\/\.\.\/\.\.\/shared\/uuid\.js'/,
        /if\s*\(!isValidUuid\(memberId\)\)\s*\{\s*return res\.status\(404\)/,
      ],
    },
    {
      path: 'api/_routes/public/event.js',
      patterns: [
        /import\s*\{\s*isValidUuid\s*\}\s*from\s*'\.\.\/\.\.\/shared\/uuid\.js'/,
        /if\s*\(!isValidUuid\(eventId\)\)\s*\{\s*return res\.status\(404\)/,
      ],
    },
    {
      path: 'api/_routes/public/complex-event.js',
      patterns: [
        /import\s*\{\s*isValidUuid\s*\}\s*from\s*'\.\.\/\.\.\/shared\/uuid\.js'/,
        /if\s*\(!isValidUuid\(id\)\)\s*\{\s*return res\.status\(404\)/,
      ],
    },
    {
      path: 'api/_routes/public/news-post.js',
      patterns: [
        /import\s*\{\s*isValidUuid\s*\}\s*from\s*'\.\.\/\.\.\/shared\/uuid\.js'/,
        /if\s*\(newsId\s*&&\s*!isValidUuid\(newsId\)\)\s*\{\s*return res\.status\(404\)/,
      ],
    },
    {
      path: 'api/_routes/public/organisation/[id].js',
      patterns: [
        /import\s*\{\s*isValidUuid\s*\}\s*from\s*'\.\.\/\.\.\/\.\.\/shared\/uuid\.js'/,
        /if\s*\(!isValidUuid\(id\)\)\s*\{\s*return res\.status\(404\)/,
      ],
    },
    {
      path: 'api/_routes/public/prerender.js',
      patterns: [
        /import\s*\{\s*isValidUuid\s*\}\s*from\s*'\.\.\/\.\.\/shared\/uuid\.js'/,
        /if\s*\(!slug\s*&&\s*\(!eventId\s*\|\|\s*!isValidUuid\(eventId\)\)\)/,
        /if\s*\(!jobId\s*\|\|\s*!isValidUuid\(jobId\)\)\s*return null;/,
      ],
    },
    {
      path: 'api/_lib/entityMeta.js',
      patterns: [
        /import\s*\{\s*isValidUuid\s*\}\s*from\s*'\.\.\/\.\.\/shared\/uuid\.js'/,
        /async function resolveEvent[\s\S]*?if\s*\(!slug\s*&&\s*!isValidUuid\(id\)\)\s*return null;/,
        /async function resolveComplexEvent[\s\S]*?if\s*\(!slug\s*&&\s*!isValidUuid\(id\)\)\s*return null;/,
        /async function resolveJob[\s\S]*?if\s*\(!supabase\s*\|\|\s*!isValidUuid\(id\)\)\s*return null;/,
        /async function resolveForumThread[\s\S]*?if\s*\(!slug\s*&&\s*!isValidUuid\(id\)\)\s*return null;/,
        /async function resolveGallery[\s\S]*?if\s*\(!supabase\s*\|\|\s*!isValidUuid\(id\)\)\s*return null;/,
        /async function resolveMember[\s\S]*?if\s*\(!supabase\s*\|\|\s*!isValidUuid\(id\)\)\s*return null;/,
      ],
    },
  ];

  for (const { path, patterns } of checks) {
    const source = readFileSync(path, 'utf8');
    for (const pattern of patterns) {
      assert.match(source, pattern, `${path} missing expected UUID guard ${pattern}`);
    }
  }
});

test('client MemberDetail and useZohoInboundUpdateNotifier guard non-UUID route/entity IDs', () => {
  const memberDetail = readFileSync('client/src/pages/MemberDetail.jsx', 'utf8');
  assert.match(memberDetail, /import\s*\{\s*isValidUuid\s*\}\s*from\s*"\.\.\/\.\.\/\.\.\/shared\/uuid\.js"/);
  assert.match(memberDetail, /const hasValidId = isValidUuid\(id\);/);
  assert.match(memberDetail, /data-testid="member-not-found"/);
  assert.doesNotMatch(memberDetail, /enabled:[^\n]*!!\s*id\b/, 'MemberDetail should gate queries on hasValidId, not !!id');

  const notifier = readFileSync('client/src/hooks/useZohoInboundUpdateNotifier.js', 'utf8');
  assert.match(notifier, /import\s*\{\s*isValidUuid\s*\}\s*from\s*'\.\.\/\.\.\/\.\.\/shared\/uuid\.js'/);
  assert.match(notifier, /const hasValidEntityId = isValidUuid\(entityId\);/);
  assert.match(notifier, /const subscriptionEnabled = !!enabled && !!entityType && hasValidEntityId;/);
  assert.match(notifier, /filter:\s*hasValidEntityId\s*\?\s*`entity_id=eq\.\$\{entityId\}`\s*:\s*null/);
});
