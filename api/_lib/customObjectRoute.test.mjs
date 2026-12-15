import assert from 'node:assert/strict';
import test from 'node:test';
import { CustomObjectHttpError } from './customObjectService.js';

process.env.ROLE_ACCESS_OVERLAY_SKIP_PRIME = '1';
const { __setRoleAccessOverlayForTests } = await import('./roleVisibility.js');
__setRoleAccessOverlayForTests([]);
const { createCustomObjectRouteHandler } = await import('./customObjectRoute.js');

test('report sharing requires a real administrator even when schema management permission is present', async () => {
  let queried = false;
  const handler = createCustomObjectRouteHandler('resource', {
    getTenantContext: async () => ({ isAuthenticated: true, tenantId: 'tenant', memberId: 'member', roleId: 'role' }),
    hasAdminAccess: async () => false, hasFeatureAccess: async () => true,
    db: { from() { queried = true; throw new Error('Must not load sharing metadata'); } },
    createCustomObjectService: () => ({}),
  });
  const res = response();
  await handler({ method: 'GET', query: { objectId: 'object', resource: 'report-sharing', report_id: 'r_report' } }, res);
  assert.equal(res.statusCode, 403);
  assert.equal(queried, false);
});

function response() {
  return {
    statusCode: 200,
    headers: {},
    payload: null,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.payload = payload;
      return this;
    },
  };
}

test('dedicated route rejects unauthenticated requests before service dispatch', async () => {
  let serviceCreated = false;
  const handler = createCustomObjectRouteHandler('collection', {
    getTenantContext: async () => ({ isAuthenticated: false }),
    hasAdminAccess: async () => false,
    createCustomObjectService: () => {
      serviceCreated = true;
      return {};
    },
  });
  const res = response();
  await handler({ method: 'GET', query: {}, body: null }, res);
  assert.equal(res.statusCode, 401);
  assert.equal(res.payload.error, 'Authentication required');
  assert.equal(serviceCreated, false);
});

test('dedicated collection route dispatches server-authenticated object creation', async () => {
  const calls = [];
  const handler = createCustomObjectRouteHandler('collection', {
    getTenantContext: async () => ({
      isAuthenticated: true,
      tenantId: 'tenant-1',
      tenantUserId: 'admin-1',
    }),
    hasAdminAccess: async () => true,
    createCustomObjectService: ({ context, isAdmin }) => {
      assert.equal(context.tenantId, 'tenant-1');
      assert.equal(isAdmin, true);
      return {
        createObject: async (body) => {
          calls.push(body);
          return { id: 'object-1', object_key: body.object_key };
        },
      };
    },
  });
  const res = response();
  await handler({
    method: 'POST',
    query: {},
    body: { object_key: 'asset', tenant_id: 'forged' },
  }, res);
  assert.equal(res.statusCode, 201);
  assert.deepEqual(calls, [{ object_key: 'asset', tenant_id: 'forged' }]);
  assert.deepEqual(res.payload, { id: 'object-1', object_key: 'asset' });
});

test('dedicated nested route dispatches object-scoped record reads', async () => {
  const handler = createCustomObjectRouteHandler('item', {
    getTenantContext: async () => ({
      isAuthenticated: true,
      tenantId: 'tenant-1',
      memberId: 'member-1',
      roleId: 'role-1',
    }),
    hasAdminAccess: async () => false,
    hasFeatureAccess: async () => false,
    createCustomObjectService: () => ({
      getRecord: async (objectId, recordId) => ({ objectId, recordId }),
    }),
  });
  const res = response();
  await handler({
    method: 'GET',
    query: { objectId: 'object-1', resource: 'records', resourceId: 'record-1' },
  }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.payload, { objectId: 'object-1', recordId: 'record-1' });
});

test('record route selects atomic create when initial relationships are supplied', async () => {
  const handler = createCustomObjectRouteHandler('resource', {
    getTenantContext: async () => ({ isAuthenticated: true, tenantId: 'tenant-1', roleId: 'role-1' }),
    hasAdminAccess: async () => false,
    hasFeatureAccess: async () => false,
    createCustomObjectService: () => ({
      createRecordWithRelationships: async (objectId, body) => ({ objectId, atomic: true, body }),
    }),
  });
  const res = response();
  await handler({
    method: 'POST',
    query: { objectId: 'object-1', resource: 'records' },
    body: { data: {}, initial_relationships: [] },
  }, res);
  assert.equal(res.statusCode, 201);
  assert.equal(res.payload.atomic, true);
});

test('initial relationship candidate route dispatches the new-record side contract', async () => {
  const handler = createCustomObjectRouteHandler('resource', {
    getTenantContext: async () => ({ isAuthenticated: true, tenantId: 'tenant-1', roleId: 'role-1' }),
    hasAdminAccess: async () => false,
    hasFeatureAccess: async () => false,
    createCustomObjectService: () => ({
      initialRelationshipCandidates: async (objectId, query) => ({ objectId, side: query.newRecordSide }),
    }),
  });
  const res = response();
  await handler({
    method: 'GET',
    query: { objectId: 'object-1', resource: 'initial-relationship-candidates', definitionId: 'definition-1', newRecordSide: 'target' },
  }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.payload, { objectId: 'object-1', side: 'target' });
});

test('relationship filter option route stays on the record-grant authorization path', async () => {
  const handler = createCustomObjectRouteHandler('resource', {
    getTenantContext: async () => ({
      isAuthenticated: true,
      tenantId: 'tenant-1',
      roleId: 'role-1',
    }),
    hasAdminAccess: async () => false,
    hasFeatureAccess: async () => false,
    createCustomObjectService: () => ({
      relationshipFilterOptions: async (objectId, query) => ({
        objectId,
        fieldId: query.fieldId,
      }),
    }),
  });
  const res = response();
  await handler({
    method: 'GET',
    query: {
      objectId: 'object-1',
      resource: 'relationship-filter-options',
      fieldId: 'relationship:definition-1:source',
    },
  }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.payload, {
    objectId: 'object-1',
    fieldId: 'relationship:definition-1:source',
  });
});

test('list and export preserve opaque chained selections on the record authorization path', async () => {
  const calls = [];
  const handler = createCustomObjectRouteHandler('resource', {
    getTenantContext: async () => ({
      isAuthenticated: true, tenantId: 'tenant-1', roleId: 'role-1',
    }),
    hasAdminAccess: async () => false,
    hasFeatureAccess: async () => false,
    createCustomObjectService: () => ({
      listRecords: async (objectId, query) => {
        calls.push({ objectId, query });
        return { data: [] };
      },
      exportRecords: async (objectId, query) => {
        calls.push({ objectId, query });
        return { data: [] };
      },
    }),
  });
  for (const resource of ['records', 'export']) {
    const query = {
      objectId: 'object-1', resource,
      chainedColumns: JSON.stringify(['chained:v1:stable-path-identity']),
      relationshipColumns: JSON.stringify(['relationship:definition-1:source']),
      filters: JSON.stringify({}),
      page: '2',
    };
    const res = response();
    await handler({ method: 'GET', query }, res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(calls.at(-1), { objectId: 'object-1', query });
  }
});

test('unavailable chained paths fail explicitly on both list and export routes', async () => {
  const reject = async () => {
    throw new CustomObjectHttpError(409, 'Chained column is unavailable');
  };
  const handler = createCustomObjectRouteHandler('resource', {
    getTenantContext: async () => ({ isAuthenticated: true, tenantId: 'tenant-1' }),
    hasAdminAccess: async () => true,
    createCustomObjectService: () => ({ listRecords: reject, exportRecords: reject }),
  });
  for (const resource of ['records', 'export']) {
    const res = response();
    await handler({
      method: 'GET',
      query: { objectId: 'object-1', resource, chainedColumns: '["stale"]' },
    }, res);
    assert.equal(res.statusCode, 409);
    assert.equal(res.payload.error, 'Chained column is unavailable');
  }
});

test('export is a record-data route and field permission resources remain schema-managed', async () => {
  const calls = [];
  const dependencies = {
    getTenantContext: async () => ({ isAuthenticated: true, tenantId: 'tenant-1', roleId: 'role-1' }),
    hasAdminAccess: async () => false,
    hasFeatureAccess: async (_roleId, feature) => feature === 'admin.data-studio',
    createCustomObjectService: () => ({
      exportRecords: async (objectId, query) => { calls.push(['export', objectId, query]); return { columns: [] }; },
      listFieldPermissions: async (objectId) => { calls.push(['list-fields', objectId]); return { data: [] }; },
    }),
  };
  const exportRes = response();
  await createCustomObjectRouteHandler('resource', dependencies)({
    method: 'GET', query: { objectId: 'object-1', resource: 'export', search: 'safe' },
  }, exportRes);
  assert.equal(exportRes.statusCode, 200);
  assert.deepEqual(calls[0], ['export', 'object-1', { objectId: 'object-1', resource: 'export', search: 'safe' }]);

  const fieldRes = response();
  await createCustomObjectRouteHandler('resource', dependencies)({
    method: 'GET', query: { objectId: 'object-1', resource: 'field-permissions' },
  }, fieldRes);
  assert.equal(fieldRes.statusCode, 200);
  assert.deepEqual(calls[1], ['list-fields', 'object-1']);
});

test('report preview and complete export remain on the record-data authorization path', async () => {
  const calls = [];
  const handler = createCustomObjectRouteHandler('resource', {
    getTenantContext: async () => ({ isAuthenticated: true, tenantId: 'tenant-1', roleId: 'role-1' }),
    hasAdminAccess: async () => false,
    hasFeatureAccess: async () => false,
    createCustomObjectService: () => ({
      previewReport: async (objectId, body) => { calls.push(['preview', objectId, body]); return { total: 1 }; },
      exportReport: async (objectId, body) => { calls.push(['export', objectId, body]); return { csv: 'csv' }; },
    }),
  });
  const preview = response();
  await handler({
    method: 'POST', query: { objectId: 'object-1', resource: 'report-preview' },
    body: { version: 1, grain_path: [], columns: [{ field_id: 'field-1' }] },
  }, preview);
  assert.equal(preview.statusCode, 201);
  const exported = response();
  await handler({
    method: 'GET',
    query: { objectId: 'object-1', resource: 'report-export', definition: '{"version":1}' },
  }, exported);
  assert.equal(exported.statusCode, 200);
  assert.deepEqual(calls, [
    ['preview', 'object-1', { version: 1, grain_path: [], columns: [{ field_id: 'field-1' }] }],
    ['export', 'object-1', {
      objectId: 'object-1', resource: 'report-export', definition: '{"version":1}',
    }],
  ]);
});

test('report organization metadata GET uses record authorization and preserves the minimal metadata contract', async () => {
  const calls = [];
  const metadata = { data: [{ id: 'org-field', label: 'Organisation type', field_type: 'dropdown' }] };
  const handler = createCustomObjectRouteHandler('resource', {
    getTenantContext: async () => ({ isAuthenticated: true, tenantId: 'tenant-1', roleId: 'role-1' }),
    hasAdminAccess: async () => false,
    hasFeatureAccess: async () => { throw new Error('Metadata must use service record/core authorization'); },
    createCustomObjectService: () => ({
      reportOrganizationFields: async (objectId) => { calls.push(objectId); return metadata; },
    }),
  });
  const res = response();
  await handler({
    method: 'GET', query: { objectId: 'object-1', resource: 'report-organization-fields' },
  }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.payload, metadata);
  assert.deepEqual(calls, ['object-1']);
  const invalidMethod = response();
  await handler({
    method: 'POST', query: { objectId: 'object-1', resource: 'report-organization-fields' },
  }, invalidMethod);
  assert.equal(invalidMethod.statusCode, 405);
  assert.deepEqual(calls, ['object-1']);
});

test('report organization metadata preserves tenant/auth and service authorization failures', async () => {
  for (const [context, status] of [
    [{ isAuthenticated: false }, 401],
    [{ isAuthenticated: true }, 400],
    [{ isAuthenticated: true, tenantId: 'tenant-1', tenantMismatch: true }, 409],
    [{ isAuthenticated: true, tenantId: 'tenant-1' }, 403],
  ]) {
    const handler = createCustomObjectRouteHandler('resource', {
      getTenantContext: async () => context,
      hasAdminAccess: async () => false,
      hasFeatureAccess: async () => false,
      createCustomObjectService: () => ({
        reportOrganizationFields: async () => { throw new CustomObjectHttpError(403, 'Report organization field is unavailable'); },
      }),
    });
    const res = response();
    await handler({
      method: 'GET', query: { objectId: 'object-1', resource: 'report-organization-fields' },
    }, res);
    assert.equal(res.statusCode, status);
  }
});

test('report preview and export forward typed organization preferences without rewriting them to core fields', async () => {
  const calls = [];
  const handler = createCustomObjectRouteHandler('resource', {
    getTenantContext: async () => ({ isAuthenticated: true, tenantId: 'tenant-1' }),
    hasAdminAccess: async () => true,
    createCustomObjectService: () => ({
      previewReport: async (_objectId, body) => { calls.push(body); return { data: [] }; },
      exportReport: async (_objectId, body) => { calls.push(body); return { status: 'queued' }; },
    }),
  });
  const definition = { version: 2, columns: [{ kind: 'field', preference_field_id: 'org-field', path: [] }] };
  for (const resource of ['report-preview', 'report-export']) {
    const res = response();
    await handler({ method: 'POST', query: { objectId: 'object-1', resource }, body: { definition } }, res);
    assert.equal(res.statusCode, 201);
  }
  assert.deepEqual(calls, [{ definition }, { definition }]);
});

test('report routes preserve the version 2 owner and endpoint contract at service boundary', async () => {
  const calls = [];
  const handler = createCustomObjectRouteHandler('resource', {
    getTenantContext: async () => ({
      isAuthenticated: true, tenantId: 'tenant-1', roleId: 'role-1',
    }),
    hasAdminAccess: async () => false,
    hasFeatureAccess: async () => false,
    createCustomObjectService: () => ({
      previewReport: async (objectId, body) => {
        calls.push(['preview', objectId, body]);
        return { total: 0, data: [] };
      },
      exportReport: async (objectId, body) => {
        calls.push(['export', objectId, body]);
        return { id: 'job-1', status: 'queued' };
      },
    }),
  });
  const definition = {
    version: 2,
    start_object_id: 'object-1',
    start_endpoint: { kind: 'member' },
    grain_path: [],
    include_empty: true,
    columns: [{ kind: 'field', field: 'full_name', path: [], empty_label: 'Unknown' }],
    filters: [{
      id: 'saved-filter', mode: 'none',
      path: [{ relationship_definition_id: 'relationship-1', from_side: 'target' }],
      conditions: [{ kind: 'relationship_field', relationship_field_id: 'responder', op: 'equals', value: true }],
    }],
  };
  const preview = response();
  await handler({
    method: 'POST',
    query: { objectId: 'object-1', resource: 'report-preview' },
    body: { definition, page: 1, pageSize: 25 },
  }, preview);
  assert.equal(preview.statusCode, 201);
  const exported = response();
  await handler({
    method: 'POST',
    query: { objectId: 'object-1', resource: 'report-export' },
    body: { action: 'start', definition },
  }, exported);
  assert.equal(exported.statusCode, 201);
  assert.deepEqual(calls, [
    ['preview', 'object-1', { definition, page: 1, pageSize: 25 }],
    ['export', 'object-1', { action: 'start', definition }],
  ]);
});

test('filtered preview and export routes preserve fail-closed repair and permission errors', async () => {
  for (const resource of ['report-preview', 'report-export']) {
    for (const status of [400, 403, 409, 503]) {
      const handler = createCustomObjectRouteHandler('resource', {
        getTenantContext: async () => ({ isAuthenticated: true, tenantId: 'tenant-1', roleId: 'role-1' }),
        hasAdminAccess: async () => false,
        hasFeatureAccess: async () => false,
        createCustomObjectService: () => ({
          [resource === 'report-preview' ? 'previewReport' : 'exportReport']: async () => {
            throw new CustomObjectHttpError(status, 'Report filter requires repair');
          },
        }),
      });
      const res = response();
      await handler({
        method: 'POST', query: { objectId: 'object-1', resource },
        body: { definition: { version: 2, filters: [{ mode: 'none' }] } },
      }, res);
      assert.equal(res.statusCode, status);
      assert.equal(res.payload.error, 'Report filter requires repair');
      assert.equal(res.payload.total, undefined);
    }
  }
});

test('collection reads reach service record-grant fallback when schema view is unavailable', async () => {
  const checked = [];
  const handler = createCustomObjectRouteHandler('collection', {
    getTenantContext: async () => ({
      isAuthenticated: true, tenantId: 'tenant-1', roleId: 'role-1',
    }),
    hasAdminAccess: async () => false,
    hasFeatureAccess: async (_roleId, feature) => {
      checked.push(feature);
      return false;
    },
    createCustomObjectService: ({ canViewSchema, canManageSchema }) => ({
      listObjects: async () => ({ canViewSchema, canManageSchema, fallbackReached: true }),
    }),
  });
  const res = response();
  await handler({ method: 'GET', query: {} }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.payload, {
    canViewSchema: false,
    canManageSchema: false,
    fallbackReached: true,
  });
  assert.ok(checked.includes('admin.data-studio'));
});

test('object and field reads reach service object-grant fallback without schema features', async () => {
  const dependencies = {
    getTenantContext: async () => ({
      isAuthenticated: true, tenantId: 'tenant-1', roleId: 'role-1',
    }),
    hasAdminAccess: async () => false,
    hasFeatureAccess: async () => false,
    createCustomObjectService: ({ canViewSchema, canManageSchema }) => ({
      getObject: async (objectId) => ({
        objectId, canViewSchema, canManageSchema, fallbackReached: true,
      }),
      listFields: async (objectId) => ({
        objectId, canViewSchema, canManageSchema, fallbackReached: true,
      }),
    }),
  };
  const objectRes = response();
  await createCustomObjectRouteHandler('object', dependencies)({
    method: 'GET',
    query: { objectId: 'object-1' },
  }, objectRes);
  assert.equal(objectRes.statusCode, 200);
  assert.deepEqual(objectRes.payload, {
    objectId: 'object-1',
    canViewSchema: false,
    canManageSchema: false,
    fallbackReached: true,
  });

  const fieldRes = response();
  await createCustomObjectRouteHandler('resource', dependencies)({
    method: 'GET',
    query: { objectId: 'object-1', resource: 'fields' },
  }, fieldRes);
  assert.equal(fieldRes.statusCode, 200);
  assert.deepEqual(fieldRes.payload, {
    objectId: 'object-1',
    canViewSchema: false,
    canManageSchema: false,
    fallbackReached: true,
  });
});

test('schema feature access does not promote a portal role to object-grant administrator', async () => {
  const handler = createCustomObjectRouteHandler('object', {
    getTenantContext: async () => ({
      isAuthenticated: true, tenantId: 'tenant-1', memberId: 'member-1', roleId: 'role-1',
    }),
    hasAdminAccess: async () => false,
    hasFeatureAccess: async () => true,
    createCustomObjectService: ({ isAdmin, canViewSchema, canManageSchema }) => {
      assert.equal(isAdmin, false);
      assert.equal(canViewSchema, true);
      assert.equal(canManageSchema, true);
      return {
        getObject: async () => {
          throw new CustomObjectHttpError(403, 'Access denied');
        },
      };
    },
  });
  const res = response();
  await handler({ method: 'GET', query: { objectId: 'object-1' } }, res);
  assert.equal(res.statusCode, 403);
  assert.equal(res.payload.error, 'Access denied');
});

test('view access permits catalogue GET but not schema mutation without manage access', async () => {
  const dependencies = {
    getTenantContext: async () => ({
      isAuthenticated: true, tenantId: 'tenant-1', roleId: 'role-1',
    }),
    hasAdminAccess: async () => false,
    hasFeatureAccess: async (_roleId, feature) => feature === 'admin.data-studio',
    createCustomObjectService: ({ canViewSchema, canManageSchema }) => ({
      listObjects: async () => ({ canViewSchema, canManageSchema }),
      createObject: async () => ({ unexpected: true }),
    }),
  };
  const getRes = response();
  await createCustomObjectRouteHandler('collection', dependencies)(
    { method: 'GET', query: {} },
    getRes,
  );
  assert.equal(getRes.statusCode, 200);
  assert.deepEqual(getRes.payload, { canViewSchema: true, canManageSchema: false });

  const postRes = response();
  await createCustomObjectRouteHandler('collection', dependencies)(
    { method: 'POST', query: {}, body: {} },
    postRes,
  );
  assert.equal(postRes.statusCode, 403);
});

test('portal admin cannot bypass an explicitly excluded manage-data-model feature', async () => {
  let serviceCreated = false;
  const handler = createCustomObjectRouteHandler('collection', {
    getTenantContext: async () => ({
      isAuthenticated: true, tenantId: 'tenant-1', memberId: 'member-1', roleId: 'admin-role',
    }),
    hasAdminAccess: async () => true,
    hasFeatureAccess: async (_roleId, feature) =>
      feature !== 'data.custom-objects.manage-data-model',
    createCustomObjectService: () => {
      serviceCreated = true;
      return {};
    },
  });
  const res = response();
  await handler({ method: 'POST', query: {}, body: {} }, res);
  assert.equal(res.statusCode, 403);
  assert.equal(serviceCreated, false);
});

test('member-level hierarchical exclusions deny schema access even when the role allows it', async () => {
  let serviceCreated = false;
  const handler = createCustomObjectRouteHandler('collection', {
    getTenantContext: async () => ({
      isAuthenticated: true,
      tenantId: 'tenant-1',
      memberId: 'member-1',
      roleId: 'role-1',
      memberExcludedFeatures: ['data.custom-objects'],
    }),
    hasAdminAccess: async () => false,
    hasFeatureAccess: async () => true,
    createCustomObjectService: () => {
      serviceCreated = true;
      return {};
    },
  });
  const res = response();
  await handler({ method: 'POST', query: {}, body: {} }, res);
  assert.equal(res.statusCode, 403);
  assert.equal(serviceCreated, false);
});

test('resource routes expose entity picker and pass explicit archive verification body', async () => {
  const calls = [];
  const dependencies = {
    getTenantContext: async () => ({
      isAuthenticated: true, tenantId: 'tenant-1', roleId: 'role-1',
    }),
    hasAdminAccess: async () => false,
    hasFeatureAccess: async () => false,
    createCustomObjectService: () => ({
      entityPicker: async (objectId, query) => {
        calls.push(['picker', objectId, query.definitionId, query.recordId, query.side]);
        return { data: [], page: 1, pageSize: 25, total: 0 };
      },
      archiveRelationship: async (objectId, edgeId, body) => {
        calls.push(['archive', objectId, edgeId, body]);
        return { id: edgeId, archived_at: 'now' };
      },
    }),
  };
  const pickerRes = response();
  await createCustomObjectRouteHandler('resource', dependencies)({
    method: 'GET',
    query: {
      objectId: 'object-1',
      resource: 'entity-picker',
      definitionId: 'definition-1',
      recordId: 'record-1',
      side: 'source',
    },
  }, pickerRes);
  assert.equal(pickerRes.statusCode, 200);

  const archiveRes = response();
  await createCustomObjectRouteHandler('item', dependencies)({
    method: 'DELETE',
    query: {
      objectId: 'object-1', resource: 'relationships', resourceId: 'edge-1',
    },
    body: { routed_side: 'target', routed_record_id: 'record-1' },
  }, archiveRes);
  assert.deepEqual(calls, [
    ['picker', 'object-1', 'definition-1', 'record-1', 'source'],
    ['archive', 'object-1', 'edge-1', {
      routed_side: 'target', routed_record_id: 'record-1',
    }],
  ]);
});

test('entity picker route returns service validation errors for arbitrary endpoint parameters', async () => {
  const handler = createCustomObjectRouteHandler('resource', {
    getTenantContext: async () => ({
      isAuthenticated: true, tenantId: 'tenant-1', roleId: 'role-1',
    }),
    hasAdminAccess: async () => false,
    hasFeatureAccess: async () => false,
    createCustomObjectService: () => ({
      entityPicker: async (_objectId, query) => {
        if (query.kind || query.customObjectId) {
          throw new CustomObjectHttpError(
            400,
            'Picker endpoint type is derived from definitionId and side',
          );
        }
        return {};
      },
    }),
  });
  const res = response();
  await handler({
    method: 'GET',
    query: {
      objectId: 'object-1',
      resource: 'entity-picker',
      kind: 'member',
      customObjectId: 'forged',
    },
  }, res);
  assert.equal(res.statusCode, 400);
  assert.match(res.payload.error, /derived from definitionId/);
});

test('existing generic routes dispatch core relationship discovery, rows, picker, and mutations', async () => {
  const calls = [];
  const dependencies = {
    getTenantContext: async () => ({
      isAuthenticated: true, tenantId: 'tenant-1', tenantUserId: 'admin-1',
    }),
    hasAdminAccess: async () => true,
    createCustomObjectService: () => ({
      listCoreRelationshipDefinitions: async (kind, recordId) => {
        calls.push(['definitions', kind, recordId]);
        return { data: [] };
      },
      listCoreRelationships: async (kind, recordId, query) => {
        calls.push(['rows', kind, recordId, query.definitionId]);
        return { data: [] };
      },
      coreEntityPicker: async (kind, recordId, query) => {
        calls.push(['picker', kind, recordId, query.definitionId]);
        return { data: [] };
      },
      createCoreRelationship: async (kind, recordId, body) => {
        calls.push(['create', kind, recordId, body.related_record_id]);
        return { id: 'edge-1' };
      },
      updateCoreRelationship: async (kind, recordId, edgeId, body) => {
        calls.push(['update', kind, recordId, edgeId, body.field_values]);
        return { id: edgeId, field_values: body.field_values };
      },
      archiveCoreRelationship: async (kind, recordId, edgeId) => {
        calls.push(['archive', kind, recordId, edgeId]);
        return { id: edgeId };
      },
    }),
  };
  const resourceHandler = createCustomObjectRouteHandler('resource', dependencies);
  const itemHandler = createCustomObjectRouteHandler('item', dependencies);
  const memberRecordId = '11111111-1111-4111-8111-111111111111';
  const requests = [
    { handler: resourceHandler, request: { method: 'GET', query: { objectId: 'core', resource: 'relationship-definitions', kind: 'member', recordId: memberRecordId } } },
    { handler: resourceHandler, request: { method: 'GET', query: { objectId: 'core', resource: 'relationships', kind: 'member', recordId: memberRecordId, definitionId: 'definition-1' } } },
    { handler: resourceHandler, request: { method: 'GET', query: { objectId: 'core', resource: 'entity-picker', kind: 'member', recordId: memberRecordId, definitionId: 'definition-1' } } },
    { handler: resourceHandler, request: { method: 'POST', query: { objectId: 'core', resource: 'relationships', kind: 'member', recordId: memberRecordId }, body: { related_record_id: 'record-1' } } },
    { handler: itemHandler, request: { method: 'PATCH', query: { objectId: 'core', resource: 'relationships', resourceId: 'edge-1', kind: 'member', recordId: memberRecordId }, body: { field_values: { active: true } } } },
    { handler: itemHandler, request: { method: 'DELETE', query: { objectId: 'core', resource: 'relationships', resourceId: 'edge-1', kind: 'member', recordId: memberRecordId } } },
  ];
  for (const { handler, request } of requests) {
    const res = response();
    await handler(request, res);
    assert.ok([200, 201].includes(res.statusCode));
  }
  assert.deepEqual(calls, [
    ['definitions', 'member', memberRecordId],
    ['rows', 'member', memberRecordId, 'definition-1'],
    ['picker', 'member', memberRecordId, 'definition-1'],
    ['create', 'member', memberRecordId, 'record-1'],
    ['update', 'member', memberRecordId, 'edge-1', { active: true }],
    ['archive', 'member', memberRecordId, 'edge-1'],
  ]);
});

test('relationship panel preference route dispatches owner-derived reads and writes', async () => {
  const calls = [];
  const handler = createCustomObjectRouteHandler('resource', {
    getTenantContext: async () => ({
      isAuthenticated: true,
      tenantId: 'tenant-1',
      tenantUserId: 'admin-1',
    }),
    hasAdminAccess: async () => true,
    hasFeatureAccess: async () => false,
    createCustomObjectService: () => ({
      getRelationshipPanelPreference: async (query) => {
        calls.push(['get', query.definitionId, query.side]);
        return { preference: { order: ['record'] } };
      },
      saveRelationshipPanelPreference: async (query, body) => {
        calls.push(['save', query.definitionId, query.side, body.preference.sortDir]);
        return { preference: body.preference };
      },
    }),
  });
  const query = {
    objectId: 'core',
    resource: 'relationship-panel-preference',
    definitionId: 'definition-1',
    side: 'source',
  };
  const getResponse = response();
  await handler({ method: 'GET', query }, getResponse);
  assert.equal(getResponse.statusCode, 200);
  const patchResponse = response();
  await handler({
    method: 'PATCH',
    query,
    body: { preference: { sortDir: 'desc' } },
  }, patchResponse);
  assert.equal(patchResponse.statusCode, 200);
  assert.deepEqual(calls, [
    ['get', 'definition-1', 'source'],
    ['save', 'definition-1', 'source', 'desc'],
  ]);
});

test('custom relationship item PATCH dispatches routed edge field values', async () => {
  const handler = createCustomObjectRouteHandler('item', {
    getTenantContext: async () => ({
      isAuthenticated: true, tenantId: 'tenant-1', roleId: 'role-1',
    }),
    hasAdminAccess: async () => false,
    hasFeatureAccess: async () => false,
    createCustomObjectService: () => ({
      updateRelationship: async (objectId, edgeId, body) => ({
        objectId, edgeId, field_values: body.field_values,
      }),
    }),
  });
  const res = response();
  await handler({
    method: 'PATCH',
    query: {
      objectId: 'object-1', resource: 'relationships', resourceId: 'edge-1',
    },
    body: {
      routed_side: 'source',
      routed_record_id: 'record-1',
      field_values: { is_primary: true },
    },
  }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.payload, {
    objectId: 'object-1',
    edgeId: 'edge-1',
    field_values: { is_primary: true },
  });
});

test('relationship definition graph route dispatches the schema-managed tenant graph', async () => {
  const calls = [];
  const handler = createCustomObjectRouteHandler('resource', {
    getTenantContext: async () => ({
      isAuthenticated: true,
      tenantId: 'tenant-1',
      tenantUserId: 'admin-1',
    }),
    hasAdminAccess: async () => true,
    createCustomObjectService: () => ({
      relationshipDefinitionGraph: async (objectId) => {
        calls.push(objectId);
        return { data: [{ id: 'definition-1' }] };
      },
    }),
  });
  const res = response();
  await handler({
    method: 'GET',
    query: {
      objectId: 'object-1',
      resource: 'relationship-definition-graph',
    },
  }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls, ['object-1']);
  assert.deepEqual(res.payload.data, [{ id: 'definition-1' }]);
});