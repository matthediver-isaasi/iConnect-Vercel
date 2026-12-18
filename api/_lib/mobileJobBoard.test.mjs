import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import handler from '../mobile/job-board/index.js';
import { MOBILE_JOB_BOARD_ERROR_CODES } from './mobileJobBoardAccess.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

const TENANT_ID = 'tenant-1';
const OTHER_TENANT = 'tenant-2';
const NOW_ISO = '2026-12-18T12:00:00.000Z';

function createResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

function createFakeDb(tables) {
  return {
    from(table) {
      const filters = [];
      const orderings = [];
      let rangeBounds = null;
      const query = {
        select() { return query; },
        eq(col, val) { filters.push((row) => row[col] === val); return query; },
        in(col, vals) { filters.push((row) => vals.includes(row[col])); return query; },
        order(col, opts = {}) { orderings.push({ col, ascending: opts.ascending !== false }); return query; },
        range(from, to) { rangeBounds = [from, to]; return query; },
        async maybeSingle() {
          const list = (tables[table] || []).filter((row) => filters.every((fn) => fn(row)));
          return { data: list[0] || null, error: null };
        },
        then(resolve, reject) {
          try {
            let list = (tables[table] || []).filter((row) => filters.every((fn) => fn(row)));
            if (orderings.length > 0) {
              list = [...list].sort((a, b) => {
                for (const { col, ascending } of orderings) {
                  const av = a[col] ?? '';
                  const bv = b[col] ?? '';
                  const cmp = String(av).localeCompare(String(bv));
                  if (cmp !== 0) return ascending ? cmp : -cmp;
                }
                return 0;
              });
            }
            if (rangeBounds) {
              list = list.slice(rangeBounds[0], rangeBounds[1] + 1);
            }
            resolve({ data: list, error: null });
          } catch (err) {
            reject(err);
          }
        },
      };
      return query;
    },
  };
}

function createFixture(overrides = {}) {
  const tables = {
    role: overrides.roles || [
      { id: 'role-member', tenant_id: TENANT_ID, excluded_features: [], is_admin: false },
    ],
    tenant_mobile_navigation: overrides.navRows || [],
    system_settings: overrides.settings || [
      { tenant_id: TENANT_ID, setting_key: 'job_types', setting_value: JSON.stringify(['Permanent', 'Contract', 'Secondment']) },
      { tenant_id: TENANT_ID, setting_key: 'job_hours', setting_value: JSON.stringify(['Full-time', 'Part-time', 'Hybrid']) },
    ],
    job_posting: overrides.jobs || [
      {
        id: 'job-featured',
        tenant_id: TENANT_ID,
        title: 'Head of Nuclear Medicine',
        description: '<p>Lead our <strong>clinical physics</strong> department &amp; research team.</p>',
        company_name: 'St Thomas Hospital',
        company_logo_url: 'https://cdn.example.org/logo-sth.png',
        location: 'London',
        salary_range: '£75,000 - £85,000',
        job_type: 'Permanent',
        hours: 'Full-time',
        application_method: 'url',
        application_value: 'https://jobs.example.org/apply/head-nm',
        contact_email: 'hr@example.org',
        status: 'active',
        closing_date: '2026-12-22',
        featured: true,
        created_date: '2026-12-10T09:00:00.000Z',
        external_source: null,
        external_url: null,
        source_attribution: null,
        attachment_urls: ['https://cdn.example.org/jd.pdf', 'javascript:alert(1)'],
        attachment_names: ['Job Description.pdf', 'Bad Link'],
      },
      {
        id: 'job-newest',
        tenant_id: TENANT_ID,
        title: 'Clinical Scientist',
        description: '<p>Deliver diagnostic imaging support across sites.</p>',
        company_name: 'Manchester Trust',
        company_logo_url: null,
        location: 'Manchester',
        salary_range: '£50,000',
        job_type: 'Contract',
        hours: 'Part-time',
        application_method: 'email',
        application_value: 'careers@manchester.example.org',
        contact_email: 'careers@manchester.example.org',
        status: 'active',
        closing_date: '2027-01-15',
        featured: false,
        created_date: '2026-12-17T10:00:00.000Z',
        external_source: 'adzuna',
        external_url: 'https://www.adzuna.co.uk/jobs/details/123',
        source_attribution: 'Jobs by Adzuna',
        attachment_urls: [],
        attachment_names: [],
      },
      {
        id: 'job-no-closing',
        tenant_id: TENANT_ID,
        title: 'Radiopharmacist',
        description: '<p>Open-ended opportunity in Bristol.</p>',
        company_name: 'Bristol Imaging',
        company_logo_url: 'javascript:evil()',
        location: 'Bristol',
        salary_range: null,
        job_type: 'Permanent',
        hours: 'Hybrid',
        application_method: 'url',
        application_value: 'javascript:alert(2)',
        contact_email: null,
        status: 'active',
        closing_date: null,
        featured: false,
        created_date: '2026-12-15T10:00:00.000Z',
        external_source: null,
        external_url: null,
        source_attribution: null,
        attachment_urls: null,
        attachment_names: null,
      },
      {
        id: 'job-expired',
        tenant_id: TENANT_ID,
        title: 'Expired Role',
        description: '<p>Closed yesterday.</p>',
        company_name: 'Old Co',
        location: 'Leeds',
        job_type: 'Permanent',
        hours: 'Full-time',
        status: 'active',
        closing_date: '2026-12-17',
        featured: false,
        created_date: '2026-12-01T10:00:00.000Z',
      },
      {
        id: 'job-draft',
        tenant_id: TENANT_ID,
        title: 'Draft Role',
        description: '<p>Not active.</p>',
        company_name: 'Draft Co',
        location: 'London',
        job_type: 'Permanent',
        hours: 'Full-time',
        status: 'draft',
        closing_date: '2027-02-01',
        featured: false,
        created_date: '2026-12-18T08:00:00.000Z',
      },
      {
        id: 'job-other-tenant',
        tenant_id: OTHER_TENANT,
        title: 'Other Tenant Role',
        description: '<p>Secret.</p>',
        company_name: 'Other Org',
        location: 'London',
        job_type: 'Permanent',
        hours: 'Full-time',
        status: 'active',
        closing_date: '2027-02-01',
        featured: true,
        created_date: '2026-12-18T08:00:00.000Z',
      },
    ],
  };

  const session = overrides.session !== undefined
    ? overrides.session
    : { data: { tenantId: TENANT_ID, authMethod: 'bearer' } };
  const member = overrides.member !== undefined
    ? overrides.member
    : {
      id: 'member-1',
      tenant_id: TENANT_ID,
      role_id: 'role-member',
      email: 'member@example.org',
      member_excluded_features: [],
    };
  const user = overrides.user !== undefined ? overrides.user : null;

  return {
    tables,
    deps: {
      db: createFakeDb(tables),
      readSession: async () => session,
      readMember: async () => member,
      readUser: async () => user,
      now: () => NOW_ISO,
      resolveShareBaseUrl: async () => 'https://portal.example.org',
    },
  };
}

test('strictly GET-only: rejects POST/PUT/PATCH/DELETE with 405', async () => {
  const { deps } = createFixture();
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const res = createResponse();
    await handler({ method, query: {} }, res, deps);
    assert.equal(res.statusCode, 405);
    assert.equal(res.headers.Allow, 'GET');
    assert.match(res.headers['Cache-Control'], /private.*no-store.*must-revalidate/);
  }
});

test('access gates: unauthenticated (401), tenant mismatch (403), RBAC jobs.job-board exclusion (403), and Mobile Navigation disabled (403)', async () => {
  // 401 unauthenticated
  const unauth = createFixture({ session: null });
  let res = createResponse();
  await handler({ method: 'GET', query: { action: 'list' } }, res, unauth.deps);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.code, MOBILE_JOB_BOARD_ERROR_CODES.AUTHENTICATION_REQUIRED);

  // 403 tenant mismatch
  const mismatch = createFixture({
    member: { id: 'member-1', tenant_id: OTHER_TENANT, role_id: 'role-member' },
  });
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'list' } }, res, mismatch.deps);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, MOBILE_JOB_BOARD_ERROR_CODES.ACCESS_FORBIDDEN);

  // 403 RBAC excluded (jobs.job-board)
  const excluded = createFixture({
    roles: [{ id: 'role-member', tenant_id: TENANT_ID, excluded_features: ['jobs.job-board'], is_admin: false }],
  });
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'list' } }, res, excluded.deps);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, MOBILE_JOB_BOARD_ERROR_CODES.ACCESS_FORBIDDEN);

  // 403 Mobile App Navigation disabled
  const disabled = createFixture({
    navRows: [{
      tenant_id: TENANT_ID,
      default_key: 'conference',
      items: [{ key: 'job_board', enabled: false, order: 7, label: 'Job Board', section: 'member' }],
    }],
  });
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'list' } }, res, disabled.deps);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, MOBILE_JOB_BOARD_ERROR_CODES.DESTINATION_DISABLED);
  assert.equal(res.body.destination, 'job_board');
});

test('capabilities returns readOnly jobBoardV1 contract with scope', async () => {
  const { deps } = createFixture();
  const res = createResponse();
  await handler({ method: 'GET', query: { action: 'capabilities' } }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data.scope, { tenantId: TENANT_ID, userId: 'member-1' });
  assert.equal(res.body.data.jobBoardV1, true);
  assert.equal(res.body.data.readOnly, true);
  assert.deepEqual(res.body.data.features.sort, [
    'posted-newest',
    'posted-oldest',
    'closing-soonest',
    'closing-latest',
  ]);
});

test('list filters out expired, inactive, and cross-tenant jobs; orders featured first and applies search/location/type/hours/sort/pagination', async () => {
  const { deps } = createFixture();

  // Default list (posted-newest, featured first)
  let res = createResponse();
  await handler({ method: 'GET', query: { action: 'list' } }, res, deps);
  assert.equal(res.statusCode, 200);
  const d = res.body.data;
  assert.deepEqual(d.scope, { tenantId: TENANT_ID, userId: 'member-1' });
  assert.deepEqual(d.items.map((j) => j.id), ['job-featured', 'job-newest', 'job-no-closing']);
  assert.equal(d.items[0].closingSoon, true);
  assert.equal(d.items[0].daysUntilClosing, 4);
  assert.equal(d.items[0].excerpt, 'Lead our clinical physics department & research team.');
  assert.equal(d.items[1].closingSoon, false);
  assert.equal(d.items[1].externalSource, 'adzuna');
  assert.equal(d.items[2].companyLogoUrl, null); // unsafe javascript: logo stripped
  assert.deepEqual(d.availableJobTypes, ['Permanent', 'Contract', 'Secondment']);
  assert.deepEqual(d.availableHours, ['Full-time', 'Part-time', 'Hybrid']);

  // Search matches stripped HTML description
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'list', q: 'clinical physics' } }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data.items.map((j) => j.id), ['job-featured']);

  // Location + jobType + hours filters
  res = createResponse();
  await handler({
    method: 'GET',
    query: { action: 'list', location: 'manchester', jobType: 'Contract', hours: 'Part-time' },
  }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data.items.map((j) => j.id), ['job-newest']);

  // Closing soonest puts jobs without closing_date last (featured still first)
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'list', sort: 'closing-soonest' } }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data.items.map((j) => j.id), ['job-featured', 'job-newest', 'job-no-closing']);

  // Pagination
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'list', page: '1', pageSize: '2' } }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.items.length, 2);
  assert.deepEqual(res.body.data.pagination, {
    page: 1,
    pageSize: 2,
    total: 3,
    totalPages: 2,
    hasMore: true,
  });

  // Invalid sort -> 400
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'list', sort: 'salary-desc' } }, res, deps);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.code, MOBILE_JOB_BOARD_ERROR_CODES.INVALID_REQUEST);
});

test('detail returns full job payload with safe URLs, email apply, attachments, and shareUrl; rejects expired/draft/other-tenant with 404', async () => {
  const { deps } = createFixture();

  // Active URL-apply job with attachments (unsafe attachment filtered out)
  let res = createResponse();
  await handler({ method: 'GET', query: { action: 'detail', id: 'job-featured' } }, res, deps);
  assert.equal(res.statusCode, 200);
  const job1 = res.body.data.job;
  assert.equal(job1.id, 'job-featured');
  assert.equal(job1.applicationMethod, 'url');
  assert.equal(job1.applicationUrl, 'https://jobs.example.org/apply/head-nm');
  assert.equal(job1.applicationEmail, null);
  assert.deepEqual(job1.attachments, [
    { name: 'Job Description.pdf', url: 'https://cdn.example.org/jd.pdf' },
  ]);
  assert.equal(job1.shareUrl, 'https://portal.example.org/JobDetails?id=job-featured');

  // Active email-apply Adzuna job
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'detail', id: 'job-newest' } }, res, deps);
  assert.equal(res.statusCode, 200);
  const job2 = res.body.data.job;
  assert.equal(job2.applicationMethod, 'email');
  assert.equal(job2.applicationEmail, 'careers@manchester.example.org');
  assert.equal(job2.applicationUrl, null);
  assert.equal(job2.externalUrl, 'https://www.adzuna.co.uk/jobs/details/123');
  assert.equal(job2.sourceAttribution, 'Jobs by Adzuna');

  // Unsafe javascript: applicationUrl redacted to null
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'detail', id: 'job-no-closing' } }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.job.applicationUrl, null);

  // Expired, draft, other-tenant, missing -> 404
  for (const id of ['job-expired', 'job-draft', 'job-other-tenant', 'does-not-exist']) {
    res = createResponse();
    await handler({ method: 'GET', query: { action: 'detail', id } }, res, deps);
    assert.equal(res.statusCode, 404, `expected 404 for ${id}`);
    assert.equal(res.body.code, MOBILE_JOB_BOARD_ERROR_CODES.NOT_FOUND);
  }

  // Missing id -> 400
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'detail' } }, res, deps);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.code, MOBILE_JOB_BOARD_ERROR_CODES.INVALID_REQUEST);
});

test('api/mobile/job-board/index.js bundles cleanly for Vercel serverless deployment', async () => {
  const result = await esbuild.build({
    entryPoints: [path.join(REPO_ROOT, 'api/mobile/job-board/index.js')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    external: ['@supabase/supabase-js'],
  });
  assert.equal(result.errors.length, 0);
  assert.ok(result.outputFiles[0].text.length > 0);
});
