import '../../scripts/test-support/isolation-boundary.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { resolveEffectiveOrgGuestAccess } from './orgGuestAccess.js';
import { createTeamInviteHandler, loadInviteOrganization } from '../_routes/public/team-invites/[token].js';
import processApplicationHandler from '../_routes/forms/process-application.js';
import { buildFormProcessingHeaders } from './formProcessingAuth.js';

function createMemorySupabase(initialTables = {}, options = {}) {
  const tables = {};
  for (const [name, rows] of Object.entries(initialTables)) {
    tables[name] = rows.map((row) => ({ ...row }));
  }
  const missingColumns = new Set(options.missingColumns || []);
  let idCounter = 1;

  function makeQuery(tableName) {
    let op = 'select';
    let selectCols = '*';
    let insertPayload = null;
    let updatePayload = null;
    const filters = [];

    const api = {
      select(cols = '*') {
        if (op === 'select') selectCols = cols;
        return api;
      },
      insert(payload) {
        op = 'insert';
        insertPayload = Array.isArray(payload) ? payload : [payload];
        return api;
      },
      upsert(payload) {
        op = 'insert';
        insertPayload = Array.isArray(payload) ? payload : [payload];
        return api;
      },
      update(payload) {
        op = 'update';
        updatePayload = payload;
        return api;
      },
      delete() {
        op = 'delete';
        return api;
      },
      eq(col, val) {
        filters.push((row) => row[col] === val);
        return api;
      },
      neq(col, val) {
        filters.push((row) => row[col] !== val);
        return api;
      },
      in(col, vals) {
        const set = new Set(vals || []);
        filters.push((row) => set.has(row[col]));
        return api;
      },
      is(col, val) {
        filters.push((row) => (val === null ? row[col] == null : row[col] === val));
        return api;
      },
      ilike(col, val) {
        const needle = String(val ?? '').toLowerCase();
        filters.push((row) => String(row[col] ?? '').toLowerCase() === needle);
        return api;
      },
      order() {
        return api;
      },
      limit() {
        return api;
      },
      async maybeSingle() {
        const res = await exec();
        if (res.error) return { data: null, error: res.error };
        return { data: res.data[0] || null, error: null };
      },
      async single() {
        const res = await exec();
        if (res.error) return { data: null, error: res.error };
        if (!res.data.length) return { data: null, error: { code: 'PGRST116', message: 'Not found' } };
        return { data: res.data[0], error: null };
      },
      then(resolve, reject) {
        return exec().then(resolve, reject);
      },
    };

    async function exec() {
      const list = (tables[tableName] ||= []);
      if (op === 'select') {
        const requested = String(selectCols || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        for (const col of requested) {
          if (missingColumns.has(`${tableName}.${col}`)) {
            return { data: null, error: { code: '42703', message: `column ${tableName}.${col} does not exist` } };
          }
        }
        const matched = list.filter((row) => filters.every((fn) => fn(row))).map((row) => ({ ...row }));
        return { data: matched, error: null };
      }

      if (op === 'insert') {
        const inserted = insertPayload.map((item) => {
          const row = { id: item.id || `${tableName}-${idCounter++}`, ...item };
          list.push(row);
          return { ...row };
        });
        return { data: inserted, error: null };
      }

      if (op === 'update') {
        const updated = [];
        for (const row of list) {
          if (filters.every((fn) => fn(row))) {
            Object.assign(row, updatePayload);
            updated.push({ ...row });
          }
        }
        return { data: updated, error: null };
      }

      if (op === 'delete') {
        const kept = [];
        const removed = [];
        for (const row of list) {
          if (filters.every((fn) => fn(row))) removed.push(row);
          else kept.push(row);
        }
        tables[tableName] = kept;
        return { data: removed, error: null };
      }

      return { data: [], error: null };
    }

    return api;
  }

  return {
    tables,
    from: makeQuery,
    async rpc() {
      return { data: null, error: null };
    },
  };
}

function createMockRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    setHeader() {},
  };
  return res;
}

// ---------------------------------------------------------------------------
// 1. resolveEffectiveOrgGuestAccess gating & inheritance
// ---------------------------------------------------------------------------

test('resolveEffectiveOrgGuestAccess gates enforced on tenant master switch AND org guest_access_enabled', async () => {
  const makeDb = (tenantSetting) =>
    createMemorySupabase({
      system_settings: tenantSetting
        ? [{ tenant_id: 't1', setting_key: 'guest_access', setting_value: JSON.stringify(tenantSetting) }]
        : [],
    });

  // Tenant master switch OFF -> enabled=false, enforced=false even if org flags are true
  assert.deepEqual(
    await resolveEffectiveOrgGuestAccess(makeDb({ enabled: false, default_period_days: 30 }), {
      tenant_id: 't1',
      guest_access_enabled: true,
      guest_access_enforced: true,
    }),
    { enabled: false, period_days: null, unlimited: false, enforced: false },
  );

  // Tenant master switch ON, org guest_access_enabled OFF -> enabled=false, enforced=false
  assert.deepEqual(
    await resolveEffectiveOrgGuestAccess(makeDb({ enabled: true, default_period_days: 30 }), {
      tenant_id: 't1',
      guest_access_enabled: false,
      guest_access_enforced: true,
    }),
    { enabled: false, period_days: null, unlimited: false, enforced: false },
  );

  // All three ON, inheriting tenant default period
  assert.deepEqual(
    await resolveEffectiveOrgGuestAccess(makeDb({ enabled: true, default_period_days: 45 }), {
      tenant_id: 't1',
      guest_access_enabled: true,
      guest_access_enforced: true,
    }),
    { enabled: true, period_days: 45, unlimited: false, enforced: true },
  );

  // All three ON with org unlimited override
  assert.deepEqual(
    await resolveEffectiveOrgGuestAccess(makeDb({ enabled: true, default_period_days: 30 }), {
      tenant_id: 't1',
      guest_access_enabled: true,
      guest_access_enforced: true,
      guest_access_unlimited: true,
    }),
    { enabled: true, period_days: null, unlimited: true, enforced: true },
  );

  // All three ON with org days override
  assert.deepEqual(
    await resolveEffectiveOrgGuestAccess(makeDb({ enabled: true, default_period_days: 30 }), {
      tenant_id: 't1',
      guest_access_enabled: true,
      guest_access_enforced: true,
      guest_access_period_days: 14,
    }),
    { enabled: true, period_days: 14, unlimited: false, enforced: true },
  );

  // Tenant ON + org guest_access_enabled ON + org guest_access_enforced OFF
  assert.deepEqual(
    await resolveEffectiveOrgGuestAccess(makeDb({ enabled: true, default_period_days: 30 }), {
      tenant_id: 't1',
      guest_access_enabled: true,
      guest_access_enforced: false,
    }),
    { enabled: true, period_days: 30, unlimited: false, enforced: false },
  );
});

test('42703 undefined-column fallback preserves existing guest access when guest_access_enforced is missing', async () => {
  const db = createMemorySupabase(
    {
      organization: [
        {
          id: 'org-1',
          name: 'Legacy Org',
          tenant_id: 't1',
          guest_access_enabled: true,
          guest_access_period_days: 20,
          guest_access_unlimited: false,
        },
      ],
      system_settings: [
        { tenant_id: 't1', setting_key: 'guest_access', setting_value: JSON.stringify({ enabled: true, default_period_days: 30 }) },
      ],
    },
    { missingColumns: ['organization.guest_access_enforced'] },
  );

  const org = await loadInviteOrganization(db, 'org-1');
  assert.equal(org.id, 'org-1');
  assert.equal(org.guest_access_enabled, true);

  const effective = await resolveEffectiveOrgGuestAccess(db, org);
  assert.deepEqual(effective, { enabled: true, period_days: 20, unlimited: false, enforced: false });
});

// ---------------------------------------------------------------------------
// 2. Public domains endpoint & FormRenderer notice under enforcement
// ---------------------------------------------------------------------------

test('public domains endpoint returns enforced=true and FormRenderer shows guest notice for verified domains and when domain validation is off', async () => {
  const db = createMemorySupabase({
    organization: [
      {
        id: 'org-enforced',
        name: 'Enforced Org',
        tenant_id: 't1',
        guest_access_enabled: true,
        guest_access_enforced: true,
        guest_access_period_days: 21,
        guest_access_unlimited: false,
      },
    ],
    preference_field: [
      { id: 'pf-vd', tenant_id: 't1', name: 'verified_domains', entity_scope: 'organization', is_active: true },
    ],
    organization_preference_value: [
      { organization_id: 'org-enforced', field_id: 'pf-vd', value: '["verified.example"]' },
    ],
    system_settings: [
      { tenant_id: 't1', setting_key: 'guest_access', setting_value: JSON.stringify({ enabled: true, default_period_days: 30 }) },
    ],
  });

  const domainsSource = readFileSync('api/_routes/public/organisation/[id]/domains.js', 'utf8')
    .replace(/^import .*;\n/gm, '')
    .replace('export default async function handler', 'async function handler');
  const domainsHandler = vm.runInNewContext(`${domainsSource}; handler`, {
    createClient: () => db,
    resolveEffectiveOrgGuestAccess,
    console,
    process: { env: { SUPABASE_URL: 'fixture', SUPABASE_SERVICE_KEY: 'fixture' } },
  });

  const res = createMockRes();
  await domainsHandler({ method: 'GET', query: { id: 'org-enforced' } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.guest_access, {
    enabled: true,
    period_days: 21,
    unlimited: false,
    enforced: true,
  });

  // Exercise FormRenderer.jsx validateEmailDomain directly
  const renderer = readFileSync('client/src/components/forms/FormRenderer.jsx', 'utf8');
  const runValidate = ({ email, validateOrgDomain, guestAccess }) => {
    let valid = null;
    let error = null;
    let info = null;
    const context = {
      field: { id: 'email', validate_org_domain: validateOrgDomain },
      organizationInfo: { name: 'Enforced Org', verified_domains: ['verified.example'] },
      selectedOrgGuestAccess: guestAccess,
      domainErrorRef: { current: '' },
      emailFormatErrorRef: { current: '' },
      setDomainError: (e) => { error = e; },
      setDomainInfoMessage: (m) => { info = m; },
      onValidityChange: (_, v) => { valid = v; },
    };
    vm.runInNewContext(
      `${renderer.slice(renderer.indexOf('  const validateEmailDomain ='), renderer.indexOf('  const organizationSourceAnswers ='))}; validateEmailDomain(${JSON.stringify(email)});`,
      context,
    );
    return { valid, error, info };
  };

  // Verified domain email with validate_org_domain ON -> no error, shows enforced notice with 21 days
  const verifiedRes = runValidate({
    email: 'alice@verified.example',
    validateOrgDomain: true,
    guestAccess: { accepts_guests: true, enforced: true, unlimited: false, default_period_days: 21 },
  });
  assert.equal(verifiedRes.valid, true);
  assert.equal(verifiedRes.error, '');
  assert.match(verifiedRes.info, /enforces guest access/i);
  assert.match(verifiedRes.info, /21 days/);

  // Domain validation OFF -> still shows enforced notice (permanent when unlimited)
  const noValidationRes = runValidate({
    email: 'alice@verified.example',
    validateOrgDomain: false,
    guestAccess: { accepts_guests: true, enforced: true, unlimited: true, default_period_days: null },
  });
  assert.equal(noValidationRes.error, '');
  assert.match(noValidationRes.info, /permanent access/i);
});

// ---------------------------------------------------------------------------
// 3. Form signup processor: stamps guest + triggers alert even for verified domain
// ---------------------------------------------------------------------------

test('form signup stamps is_guest + guest_expires_at and triggers notifyGuestSignup for verified-domain email when enforced', async () => {
  const formFields = [
    { id: 'email', type: 'email', label: 'Email', validate_org_domain: false },
    { id: 'first_name', type: 'text', label: 'First name' },
    { id: 'last_name', type: 'text', label: 'Last name' },
    { id: 'org', type: 'organization_select', label: 'Organisation' },
  ];
  const formPipelines = {
    members: [
      {
        id: 'member-primary',
        label: 'Primary Member',
        isPrimary: true,
        mappings: [
          { source_type: 'field', source_field_id: 'email', target_type: 'core', target_entity: 'member', target_field: 'email' },
          { source_type: 'field', source_field_id: 'first_name', target_type: 'core', target_entity: 'member', target_field: 'first_name' },
          { source_type: 'field', source_field_id: 'last_name', target_type: 'core', target_entity: 'member', target_field: 'last_name' },
          { source_type: 'field', source_field_id: 'org', target_type: 'core', target_entity: 'member', target_field: 'organization_id' },
        ],
      },
    ],
    organisations: [],
  };

  const db = createMemorySupabase({
    form: [
      {
        id: 'form-1',
        tenant_id: 't1',
        slug: 'signup',
        name: 'Member Signup',
        application_level: 'member',
        create_entity_type: 'member',
        entity_action: 'create',
        member_entity_action: 'create',
        organization_entity_action: 'none',
        fields: formFields,
        field_mappings: [],
        entity_pipelines: formPipelines,
      },
    ],
    form_submission: [
      {
        id: 'sub-1',
        form_id: 'form-1',
        tenant_id: 't1',
        status: 'pending',
        submission_data: {
          email: 'verified.user@trusted.example',
          first_name: 'Vera',
          last_name: 'Domain',
          org: 'org-enforced',
        },
      },
    ],
    organization: [
      {
        id: 'org-enforced',
        name: 'Trusted Org',
        tenant_id: 't1',
        guest_access_enabled: true,
        guest_access_enforced: true,
        guest_access_period_days: 15,
        guest_access_unlimited: false,
      },
    ],
    preference_field: [
      { id: 'pf-vd', tenant_id: 't1', name: 'verified_domains', entity_scope: 'organization', is_active: true },
    ],
    organization_preference_value: [
      { organization_id: 'org-enforced', field_id: 'pf-vd', value: '["trusted.example"]' },
    ],
    system_settings: [
      { tenant_id: 't1', setting_key: 'guest_access', setting_value: JSON.stringify({ enabled: true, default_period_days: 30 }) },
    ],
    member: [],
    role: [{ id: 'role-default', tenant_id: 't1', name: 'Member', is_default: true }],
  });

  const previousSecret = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = 'org-guest-enforced-test-secret';
  const notifyCalls = [];
  const req = {
    method: 'POST',
    headers: buildFormProcessingHeaders({
      formId: 'form-1',
      tenantId: 't1',
      submissionId: 'sub-1',
      verifiedSubmitterMemberId: null,
      verifiedAdminAccess: false,
    }),
    body: {
      submission_id: 'sub-1',
      form_id: 'form-1',
      tenant_id: 't1',
      fields: formFields,
      field_mappings: [],
      entity_pipelines: formPipelines,
      application_level: 'member',
      create_entity_type: 'member',
      entity_action: 'create',
      member_entity_action: 'create',
      organization_entity_action: 'none',
      verified_submitter_member_id: null,
      verified_admin_access: false,
      form_values: {
        email: 'verified.user@trusted.example',
        first_name: 'Vera',
        last_name: 'Domain',
        org: 'org-enforced',
      },
    },
  };
  const res = createMockRes();
  try {
    await processApplicationHandler(req, res, {
      supabase: db,
      triggerWorkflows: async () => {},
      notifyGuestSignup: async (args) => {
        notifyCalls.push(args);
        return { sent: 1 };
      },
      autoApproveMemberFees: async () => {},
      autoApproveOrgFees: async () => {},
    });
  } finally {
    if (previousSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = previousSecret;
  }

  assert.equal(res.statusCode, 200, `Unexpected error: ${JSON.stringify(res.body)}`);
  assert.equal(db.tables.member.length, 1);
  const created = db.tables.member[0];
  assert.equal(created.email, 'verified.user@trusted.example');
  assert.equal(created.is_guest, true);
  assert.ok(created.guest_expires_at, 'Expected guest_expires_at to be stamped for 15-day period');

  assert.equal(notifyCalls.length, 1);
  assert.equal(notifyCalls[0].organizationId, 'org-enforced');
  assert.equal(notifyCalls[0].member.id, created.id);
  assert.equal(notifyCalls[0].guestExpiresAt, created.guest_expires_at);
});

// ---------------------------------------------------------------------------
// 4. Team invite GET + POST enforcement & non-fatal notification
// ---------------------------------------------------------------------------

test('team invite GET returns guest_access.enforced and POST stamps guest + notifies (non-fatal on notify error)', async () => {
  const future = new Date(Date.now() + 86400_000).toISOString();
  const db = createMemorySupabase({
    tenant: [{ id: 't1', name: 'Demo Tenant', logo_url: null, primary_color: '#111111' }],
    organization: [
      {
        id: 'org-enforced',
        name: 'Strict Org',
        tenant_id: 't1',
        guest_access_enabled: true,
        guest_access_enforced: true,
        guest_access_period_days: null,
        guest_access_unlimited: true,
      },
    ],
    system_settings: [
      { tenant_id: 't1', setting_key: 'guest_access', setting_value: JSON.stringify({ enabled: true, default_period_days: 30 }) },
    ],
    team_member_invitation: [
      {
        id: 'inv-1',
        token: 'tok-enforced',
        tenant_id: 't1',
        email: 'invitee@strict.example',
        organization_id: 'org-enforced',
        invited_by_member_id: 'm-admin',
        inviter_name: 'Admin User',
        status: 'pending',
        expires_at: future,
        accepted_at: null,
        member_id: null,
      },
    ],
    member: [],
    tenant_identity: [],
    tenant_membership_credentials: [],
    tenant_membership: [],
    member_credentials: [],
  });

  const notifyCalls = [];
  const handler = createTeamInviteHandler({
    supabase: db,
    createSession: async () => {},
    notifyGuestSignup: async (args) => {
      notifyCalls.push(args);
      throw new Error('simulated mailgun failure');
    },
  });

  // GET returns enforced guest_access context
  const getRes = createMockRes();
  await handler({ method: 'GET', query: { token: 'tok-enforced' } }, getRes);
  assert.equal(getRes.statusCode, 200);
  assert.deepEqual(getRes.body.guest_access, {
    enabled: true,
    period_days: null,
    unlimited: true,
    enforced: true,
  });

  // POST creates guest member with permanent access (guest_expires_at: null) and succeeds despite notify throwing
  const postRes = createMockRes();
  await handler(
    {
      method: 'POST',
      query: { token: 'tok-enforced' },
      body: { first_name: 'Jane', last_name: 'Guest', password: 'password123' },
    },
    postRes,
  );
  assert.equal(postRes.statusCode, 200);
  assert.equal(postRes.body.success, true);
  assert.equal(db.tables.member.length, 1);
  assert.equal(db.tables.member[0].is_guest, true);
  assert.equal(db.tables.member[0].guest_expires_at, null);
  assert.equal(notifyCalls.length, 1);
  assert.equal(notifyCalls[0].organizationId, 'org-enforced');
  assert.equal(notifyCalls[0].organizationName, 'Strict Org');
  assert.equal(notifyCalls[0].guestExpiresAt, null);
});

test('team invite POST does not stamp guest when enforcement is off', async () => {
  const future = new Date(Date.now() + 86400_000).toISOString();
  const db = createMemorySupabase({
    tenant: [{ id: 't1', name: 'Demo Tenant', logo_url: null, primary_color: '#111111' }],
    organization: [
      {
        id: 'org-open',
        name: 'Open Org',
        tenant_id: 't1',
        guest_access_enabled: true,
        guest_access_enforced: false,
        guest_access_period_days: 30,
        guest_access_unlimited: false,
      },
    ],
    system_settings: [
      { tenant_id: 't1', setting_key: 'guest_access', setting_value: JSON.stringify({ enabled: true, default_period_days: 30 }) },
    ],
    team_member_invitation: [
      {
        id: 'inv-2',
        token: 'tok-open',
        tenant_id: 't1',
        email: 'regular@open.example',
        organization_id: 'org-open',
        invited_by_member_id: 'm-admin',
        inviter_name: 'Admin User',
        status: 'pending',
        expires_at: future,
        accepted_at: null,
        member_id: null,
      },
    ],
    member: [],
    tenant_identity: [],
    tenant_membership_credentials: [],
    tenant_membership: [],
    member_credentials: [],
  });

  const notifyCalls = [];
  const handler = createTeamInviteHandler({
    supabase: db,
    createSession: async () => {},
    notifyGuestSignup: async (args) => {
      notifyCalls.push(args);
    },
  });

  const postRes = createMockRes();
  await handler(
    {
      method: 'POST',
      query: { token: 'tok-open' },
      body: { first_name: 'Sam', last_name: 'Regular', password: 'password123' },
    },
    postRes,
  );
  assert.equal(postRes.statusCode, 200);
  assert.equal(postRes.body.success, true);
  assert.equal(db.tables.member.length, 1);
  assert.equal(db.tables.member[0].is_guest, undefined);
  assert.equal(db.tables.member[0].guest_expires_at, undefined);
  assert.equal(notifyCalls.length, 0);
});

// ---------------------------------------------------------------------------
// 5. Direct admin member creation in CRM bypasses automatic guest enforcement
// ---------------------------------------------------------------------------

test('direct admin member creation entity handler does not enforce guest access automatically', () => {
  const entityIndexSource = readFileSync('api/entities/[entity]/index.js', 'utf8');
  assert.equal(
    entityIndexSource.includes('guest_access_enforced'),
    false,
    'Direct entity creation should not auto-enforce guest access on admin-created members',
  );
  assert.equal(
    entityIndexSource.includes('resolveEffectiveOrgGuestAccess'),
    false,
    'Direct entity creation should not invoke resolveEffectiveOrgGuestAccess',
  );
});
