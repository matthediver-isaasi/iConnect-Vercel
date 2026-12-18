import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  evaluateEffectiveOrganisationLoginAccess,
  evaluateMemberOrganisationLoginAccess,
  evaluateOrganisationLoginGate,
} from './organisationLoginGate.js';
import { isMemberSessionFenceRevoked } from './session.js';

const TENANT = 'tenant-a';

test('cancelled membership blocks portal sessions without changing separate team access',async()=>{
 const member={id:'cancelled-member',tenant_id:TENANT,organization_id:null,membership_cancelled:true};
 const client=db({members:[member]});
 const portal=await evaluateMemberOrganisationLoginAccess({
  supabase:client,memberId:member.id,tenantId:TENANT,checkMembershipCancellation:true,
 });
 assert.equal(portal.blocked,true);
 assert.deepEqual(portal.causes,['membership_cancelled']);
 const staff=await evaluateMemberOrganisationLoginAccess({
  supabase:client,memberId:member.id,tenantId:TENANT,checkMembershipCancellation:false,
 });
 assert.equal(staff.blocked,false);
});

test('pre-rollout cancellation-column compatibility does not swallow database failures',async()=>{
 let code='42703',reads=0;
 const client={from(){
  let columns;const q={select(value){columns=value;return q},eq(){return q},
   async maybeSingle(){reads++;
    if(columns === '*' || columns.includes('membership_cancelled'))return {error:{code,message:'fixture'}};
    return {data:{id:'member',tenant_id:null,organization_id:null}};
   }};
  return q;
 }};
 const legacy=await evaluateMemberOrganisationLoginAccess({
  supabase:client,memberId:'member',checkMembershipCancellation:true,
 });
 assert.equal(legacy.blocked,false);assert.equal(reads,2);
 code='08006';reads=0;
 await assert.rejects(evaluateMemberOrganisationLoginAccess({
  supabase:client,memberId:'member',checkMembershipCancellation:true,
 }),error=>error.code==='SESSION_UNAVAILABLE');
 assert.equal(reads,1);
});

function db({ organizations = [], settings = [], members = [], preferences = [] } = {}) {
  const tables = {
    organization: organizations,
    system_settings: settings,
    member: members,
    organization_preference_value: preferences,
  };
  return {
    from(table) {
      const filters = [];
      const query = {
        select() { return query; },
        eq(column, value) {
          filters.push((row) => row?.[column] === value);
          return query;
        },
        maybeSingle: async () => ({
          data: (tables[table] || []).find((row) => filters.every((filter) => filter(row))) || null,
          error: null,
        }),
      };
      return query;
    },
  };
}

function gate(value) {
  return {
    tenant_id: TENANT,
    setting_key: 'organization_login_gate',
    setting_value: JSON.stringify({
      enabled: true,
      fieldSource: 'core',
      fieldKey: 'status',
      requiredValue: value,
    }),
  };
}

test('effective organisation access preserves independent manual and gate causes', async () => {
  const client = db({
    organizations: [{
      id: 'org-1',
      tenant_id: TENANT,
      status: 'denied',
      member_login_blocked: true,
      member_login_blocked_at: '2026-01-01T00:00:00Z',
      member_login_blocked_by: 'admin-1',
    }],
    settings: [gate('allowed')],
  });
  const result = await evaluateEffectiveOrganisationLoginAccess({
    supabase: client, tenantId: TENANT, organizationId: 'org-1',
  });
  assert.equal(result.blocked, true);
  assert.equal(result.manualBlocked, true);
  assert.equal(result.gateBlocked, true);
  assert.deepEqual(result.causes, ['manual', 'gate']);
  assert.equal(result.updatedBy, 'admin-1');
});

test('gate recovery does not clear a manual block', async () => {
  const client = db({
    organizations: [{
      id: 'org-1', tenant_id: TENANT, status: 'allowed', member_login_blocked: true,
    }],
    settings: [gate('allowed')],
  });
  const result = await evaluateEffectiveOrganisationLoginAccess({
    supabase: client, tenantId: TENANT, organizationId: 'org-1',
  });
  assert.equal(result.blocked, true);
  assert.equal(result.manualBlocked, true);
  assert.equal(result.gateBlocked, false);
  assert.deepEqual(result.causes, ['manual']);
});

test('an enabled but unresolved organisation gate fails closed, including no-organisation members', async () => {
  const client = db({ settings: [{
    tenant_id: TENANT,
    setting_key: 'organization_login_gate',
    setting_value: JSON.stringify({ enabled: true, fieldSource: 'core', fieldKey: 'unknown', requiredValue: 'x' }),
  }] });
  const result = await evaluateMemberOrganisationLoginAccess({
    supabase: client,
    tenantId: TENANT,
    member: { id: 'member-1', tenant_id: TENANT, organization_id: null },
  });
  assert.equal(result.blocked, true);
  assert.equal(result.gateBlocked, true);
  assert.deepEqual(result.causes, ['gate']);
});

test('gate and revocation-state read failures do not silently allow member access', async () => {
  const unavailable = {
    from() {
      const query = {
        select() { return query; },
        eq() { return query; },
        maybeSingle: async () => ({ data: null, error: { message: 'read unavailable' } }),
      };
      return query;
    },
  };
  await assert.rejects(evaluateOrganisationLoginGate({
    supabase: unavailable, tenantId: TENANT, organizationId: 'org-1',
  }), error => error.code === 'SESSION_UNAVAILABLE');
  const sessionSource = fs.readFileSync(new URL('./session.js', import.meta.url), 'utf8');
  assert.match(sessionSource, /throw sessionUnavailable\(memberError\)/);
});

test('durable member generations fence pre-block sessions after restore and targeted gate transitions', () => {
  const preBlockSession = {
    memberLoginGeneration: 4,
    organisationLoginGateGeneration: 8,
  };
  assert.equal(isMemberSessionFenceRevoked(preBlockSession, {
    memberGeneration: 5,
    gateGeneration: 8,
  }), true, 'manual block tombstone revokes an old session');
  assert.equal(isMemberSessionFenceRevoked(preBlockSession, {
    memberGeneration: 5,
    gateGeneration: 8,
  }), true, 'unblocking cannot clear a tombstone');
  assert.equal(isMemberSessionFenceRevoked({
    memberLoginGeneration: 5,
    organisationLoginGateGeneration: 8,
  }, {
    memberGeneration: 6,
    gateGeneration: 0,
  }), true, 'a targeted gate-denial transition fences the stale issue');
  assert.equal(isMemberSessionFenceRevoked({
    memberLoginGeneration: 6,
    organisationLoginGateGeneration: 8,
  }, {
    memberGeneration: 6,
    gateGeneration: 0,
  }), false, 'a fresh session at the current generations is valid');
  assert.equal(isMemberSessionFenceRevoked({
    memberLoginGeneration: 6,
    organizationLoginGeneration: 3,
  }, {
    memberGeneration: 6,
    organizationGeneration: 4,
  }), true, 'organisation generation fences members created after an initial block scan');
});

test('organisation access source wiring protects issuance, validation, promotion, and generic writes', () => {
  const sessionSource = fs.readFileSync(new URL('./session.js', import.meta.url), 'utf8');
  const entitySource = fs.readFileSync(new URL('../entities/[entity]/[id].js', import.meta.url), 'utf8');
  const entityIndexSource = fs.readFileSync(new URL('../entities/[entity]/index.js', import.meta.url), 'utf8');
  const endpointSource = fs.readFileSync(new URL('../_routes/admin/organizations/[id]/login-access.js', import.meta.url), 'utf8');
  assert.match(sessionSource, /evaluateMemberOrganisationLoginAccess/);
  assert.match(sessionSource, /tryPromoteMemberToTenantUser/);
  assert.match(sessionSource, /invalidateOrganizationMemberSessions/);
  assert.match(sessionSource, /memberLoginGeneration/);
  assert.match(sessionSource, /organizationLoginGeneration/);
  assert.match(sessionSource, /organisationLoginGateGeneration/);
  assert.match(entitySource, /Member login access can only be changed through the organisation login-access endpoint/);
  assert.match(entitySource, /targetSetting\?\.setting_key === 'organization_login_gate'/);
  const deleteBranch = entitySource.slice(entitySource.indexOf("req.method === 'DELETE'"));
  assert.match(deleteBranch, /targetSetting\?\.setting_key === 'organization_login_gate'/);
  assert.match(entityIndexSource, /sanitizedBody\.setting_key === 'organization_login_gate'/);
  assert.match(endpointSource, /hasAdminAccess/);
  assert.match(endpointSource, /eq\('tenant_id', tenantId\)/);
});

test('hot-path member fence parallelizes member+gate reads, avoids speculative org columns, and queries organization once for core gates', async () => {
  const selects = [];
  let inFlight = 0;
  let maxConcurrent = 0;
  let orgReads = 0;
  const tables = {
    member: [{ id: 'm-1', tenant_id: TENANT, organization_id: 'org-1', lifecycle_state: 'active', membership_cancelled: false, lifecycle_generation: 0 }],
    system_settings: [gate('allowed')],
    organization: [{ id: 'org-1', tenant_id: TENANT, status: 'allowed', member_login_blocked: false, member_login_revocation_generation: 0 }],
  };
  const client = {
    from(table) {
      const filters = [];
      let cols = '';
      const q = {
        select(c) { cols = c; return q; },
        eq(column, value) { filters.push(row => row?.[column] === value); return q; },
        async maybeSingle() {
          selects.push({ table, cols });
          if (table === 'organization') orgReads++;
          inFlight++;
          if (inFlight > maxConcurrent) maxConcurrent = inFlight;
          await new Promise(resolve => setTimeout(resolve, 10));
          inFlight--;
          return { data: (tables[table] || []).find(row => filters.every(f => f(row))) || null, error: null };
        },
      };
      return q;
    },
  };
  const res = await evaluateMemberOrganisationLoginAccess({
    supabase: client,
    memberId: 'm-1',
    tenantId: TENANT,
    checkMembershipCancellation: true,
  });
  assert.equal(res.blocked, false);
  const orgSelect = selects.find(s => s.table === 'organization');
  assert.ok(orgSelect && !orgSelect.cols.includes('is_active') && !orgSelect.cols.includes('country'),
    'organization query must not speculatively select unconfigured columns');
  assert.ok(orgSelect.cols.includes('status'), 'organization query should include the active core gate column');
  assert.ok(maxConcurrent >= 2, `expected member + system_settings to run in parallel (maxConcurrent=${maxConcurrent})`);
  assert.equal(orgReads, 1, 'core-field gate should reuse the single organization read');
});