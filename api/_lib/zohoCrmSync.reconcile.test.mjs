import test from 'node:test';
import assert from 'node:assert/strict';
import { pollZohoCrmReconciliation, pollLocalOutboundDrift } from './zohoCrmSync.js';

test('pollZohoCrmReconciliation skips cleanly when Zoho CRM is not connected', async () => {
  let checkedTenant = null;
  const summary = await pollZohoCrmReconciliation('tenant-disconnected', {
    source: 'poller',
    isConnected: async (tenantId) => {
      checkedTenant = tenantId;
      return false;
    },
  });
  assert.equal(checkedTenant, 'tenant-disconnected');
  assert.deepEqual(summary, {
    tenant_id: 'tenant-disconnected',
    mappings: [],
    skipped: 'zoho_not_connected',
  });
});

test('pollLocalOutboundDrift skips cleanly when Zoho CRM is not connected', async () => {
  let checkedTenant = null;
  const summary = await pollLocalOutboundDrift('tenant-disconnected', {
    source: 'reconcile-outbound',
    isConnected: async (tenantId) => {
      checkedTenant = tenantId;
      return false;
    },
  });
  assert.equal(checkedTenant, 'tenant-disconnected');
  assert.deepEqual(summary, {
    tenant_id: 'tenant-disconnected',
    entities: [],
    tombstones: null,
    skipped: 'zoho_not_connected',
  });
});
