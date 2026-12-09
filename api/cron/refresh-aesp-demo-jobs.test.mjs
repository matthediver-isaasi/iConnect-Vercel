import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JOB_POSTINGS } from '../../demo-seeds/aesp/engagement.mjs';
import {
  DEFAULT_ROLLOVER_THRESHOLD_DAYS,
  planAespJobPostingRollover,
  refreshAespDemoJobPostings,
} from '../_lib/aespDemoJobRollover.js';
import handler from './refresh-aesp-demo-jobs.js';

const NOW = new Date('2026-12-09T03:23:00Z');

/**
 * Minimal in-memory Supabase-compatible client for isolated testing of
 * tenant, system_settings, job_posting, and scheduled_task_log operations.
 */
function createMockDb({
  tenants = [],
  systemSettings = [],
  jobPostings = [],
  failUpdateIds = new Set(),
} = {}) {
  const state = {
    tenants: tenants.map((t) => ({ ...t })),
    systemSettings: systemSettings.map((s) => ({ ...s })),
    jobPostings: jobPostings.map((j) => ({ ...j })),
    scheduledTaskLogs: [],
    updateCalls: [],
  };

  function tableRows(table) {
    if (table === 'tenant') return state.tenants;
    if (table === 'system_settings') return state.systemSettings;
    if (table === 'job_posting') return state.jobPostings;
    if (table === 'scheduled_task_log') return state.scheduledTaskLogs;
    throw new Error(`Unexpected table: ${table}`);
  }

  function applyFilters(rows, filters) {
    return rows.filter((row) =>
      filters.every((f) => {
        if (f.op === 'eq') return row[f.col] === f.val;
        if (f.op === 'in') return f.val.includes(row[f.col]);
        if (f.op === 'is') return (row[f.col] ?? null) === f.val;
        return true;
      })
    );
  }

  const db = {
    state,
    from(table) {
      const filters = [];
      let mode = 'select';
      let payload = null;

      const exec = async () => {
        const rows = tableRows(table);
        if (mode === 'insert') {
          rows.push({ ...payload });
          return { data: [payload], error: null };
        }
        if (mode === 'update') {
          const matched = applyFilters(rows, filters);
          state.updateCalls.push({ table, filters: [...filters], payload: { ...payload } });
          for (const row of matched) {
            if (table === 'job_posting' && failUpdateIds.has(row.id)) {
              return { data: null, error: { message: `simulated update failure for ${row.id}` } };
            }
            Object.assign(row, payload);
          }
          return { data: matched, error: null };
        }
        return { data: applyFilters(rows, filters).map((r) => ({ ...r })), error: null };
      };

      const builder = {
        select() {
          mode = 'select';
          return builder;
        },
        update(patch) {
          mode = 'update';
          payload = patch;
          return builder;
        },
        insert(row) {
          mode = 'insert';
          payload = row;
          return exec();
        },
        eq(col, val) {
          filters.push({ op: 'eq', col, val });
          return builder;
        },
        in(col, val) {
          filters.push({ op: 'in', col, val });
          return builder;
        },
        is(col, val) {
          filters.push({ op: 'is', col, val });
          return builder;
        },
        async maybeSingle() {
          const res = await exec();
          if (res.error) return res;
          return { data: res.data[0] || null, error: null };
        },
        then(resolve, reject) {
          return exec().then(resolve, reject);
        },
      };

      return builder;
    },
  };

  return db;
}

function createMockRes() {
  const headers = {};
  const res = {
    statusCode: 200,
    body: null,
    headers,
    setHeader(name, value) {
      headers[name.toLowerCase()] = value;
    },
    status(code) {
      res.statusCode = code;
      return res;
    },
    json(data) {
      res.body = data;
      return res;
    },
  };
  return res;
}

test('planAespJobPostingRollover rolls forward expiring active and pending_approval postings using seeded cadence', () => {
  const activePatch = planAespJobPostingRollover(
    {
      title: 'Senior Environmental Consultant',
      status: 'active',
      closing_date: '2026-12-16', // exactly 7 days ahead -> at threshold
      expiry_date: '2026-12-16',
      created_date: '2026-11-10T12:00:00.000Z',
      external_source: null,
    },
    { now: NOW }
  );
  assert.ok(activePatch, 'expected rollover at 7-day threshold');
  // Seeded closesIn = 24, postedDaysAgo = 6
  assert.equal(activePatch.closing_date, '2027-01-02');
  assert.equal(activePatch.expiry_date, '2027-01-02');
  assert.equal(activePatch.created_date, '2026-12-03T03:23:00.000Z');

  const pendingPatch = planAespJobPostingRollover(
    {
      title: 'Assistant Ecologist (Seasonal)',
      status: 'pending_approval',
      closing_date: '2026-12-01', // already past
      expiry_date: '2026-12-01',
      created_date: '2026-10-01T00:00:00.000Z',
      external_source: null,
    },
    { now: NOW }
  );
  assert.ok(pendingPatch, 'expected pending_approval rollover');
  // Seeded closesIn = 40, postedDaysAgo = 1
  assert.equal(pendingPatch.closing_date, '2027-01-18');
  assert.equal(pendingPatch.expiry_date, '2027-01-18');
  assert.equal(pendingPatch.created_date, '2026-12-08T03:23:00.000Z');
});

test('planAespJobPostingRollover rolls forward postings with negative seed closesIn to future dates', () => {
  for (const title of ['Waste & Resources Manager', 'Research Fellow — Climate Adaptation']) {
    const patch = planAespJobPostingRollover(
      {
        title,
        status: 'active',
        closing_date: '2026-12-12',
        expiry_date: '2026-12-12',
        created_date: '2026-10-15T00:00:00.000Z',
        external_source: null,
      },
      { now: NOW }
    );
    assert.ok(patch, `expected rollover for ${title}`);
    assert.equal(patch.closing_date, patch.expiry_date);
    assert.ok(patch.closing_date > '2026-12-23', `closing_date ${patch.closing_date} must be well in the future`);
    assert.ok(new Date(patch.created_date) < NOW, 'created_date must be in the past');
  }
});

test('planAespJobPostingRollover leaves non-expiring, rejected, archived, paused, and external postings untouched', () => {
  // Comfortably beyond 7-day threshold (8 days ahead = 2026-12-17)
  assert.equal(
    planAespJobPostingRollover(
      {
        title: 'Senior Environmental Consultant',
        status: 'active',
        closing_date: '2026-12-17',
        expiry_date: '2026-12-17',
        created_date: '2026-12-01T00:00:00.000Z',
        external_source: null,
      },
      { now: NOW }
    ),
    null
  );

  // Disallowed statuses
  for (const status of ['rejected', 'archived', 'paused', 'expired', 'pending_payment', 'draft']) {
    assert.equal(
      planAespJobPostingRollover(
        {
          title: 'Door-to-door Energy Sales Executive',
          status,
          closing_date: '2026-11-01',
          expiry_date: '2026-11-01',
          external_source: null,
        },
        { now: NOW }
      ),
      null,
      `status ${status} must never be rolled forward`
    );
  }

  // External feed posting
  assert.equal(
    planAespJobPostingRollover(
      {
        title: 'External Feed Role',
        status: 'active',
        closing_date: '2026-11-01',
        expiry_date: '2026-11-01',
        external_source: 'adzuna',
      },
      { now: NOW }
    ),
    null
  );

  // Missing expiry_date triggers rollover even when closing_date is far ahead
  const missingExpiry = planAespJobPostingRollover(
    {
      title: 'Carbon & Net Zero Analyst',
      status: 'active',
      closing_date: '2027-01-15',
      expiry_date: null,
      external_source: null,
    },
    { now: NOW }
  );
  assert.ok(missingExpiry, 'missing expiry_date should trigger rollover');
  assert.equal(missingExpiry.closing_date, missingExpiry.expiry_date);
});

test('refreshAespDemoJobPostings rolls all 14 active and 2 pending_approval AESP postings, spares rejected and other tenants, and is idempotent', async () => {
  const aespId = 'tenant-aesp-uuid';
  const otherId = 'tenant-bnms-uuid';

  // Seed all 17 AESP postings with expiring dates (14 active, 2 pending_approval, 1 rejected)
  const aespPostings = JOB_POSTINGS.map((p, idx) => ({
    id: `aesp-job-${idx + 1}`,
    tenant_id: aespId,
    title: p.title,
    status: p.status,
    closing_date: '2026-12-10',
    expiry_date: '2026-12-10',
    created_date: '2026-11-01T12:00:00.000Z',
    external_source: null,
  }));

  const otherTenantPosting = {
    id: 'other-job-1',
    tenant_id: otherId,
    title: 'Senior Environmental Consultant',
    status: 'active',
    closing_date: '2026-11-01',
    expiry_date: '2026-11-01',
    created_date: '2026-10-01T12:00:00.000Z',
    external_source: null,
  };

  const db = createMockDb({
    tenants: [
      { id: aespId, slug: 'aesp', settings: { demo_seed: { key: 'aesp', version: 'aesp-v2' } } },
      { id: otherId, slug: 'bnms', settings: {} },
    ],
    jobPostings: [...aespPostings, otherTenantPosting],
  });

  // First run: rolls forward all 14 active + 2 pending_approval = 16 postings
  const first = await refreshAespDemoJobPostings(db, { now: NOW });
  assert.equal(first.ok, true);
  assert.equal(first.skipped, false);
  assert.equal(first.tenantId, aespId);
  assert.equal(first.scanned, 16);
  assert.equal(first.updated, 16);
  assert.equal(first.unchanged, 0);
  assert.equal(first.failed, 0);

  // Verify rejected AESP posting remained completely untouched
  const rejected = db.state.jobPostings.find((j) => j.status === 'rejected');
  assert.equal(rejected.closing_date, '2026-12-10');
  assert.equal(rejected.expiry_date, '2026-12-10');
  assert.equal(rejected.created_date, '2026-11-01T12:00:00.000Z');

  // Verify other tenant's active expired posting remained completely untouched
  const other = db.state.jobPostings.find((j) => j.id === 'other-job-1');
  assert.equal(other.closing_date, '2026-11-01');
  assert.equal(other.expiry_date, '2026-11-01');
  assert.equal(other.created_date, '2026-10-01T12:00:00.000Z');

  // Verify all 16 eligible AESP postings now have closing_date === expiry_date > today + threshold
  const thresholdIso = new Date(
    Date.UTC(2026, 11, 9) + DEFAULT_ROLLOVER_THRESHOLD_DAYS * 86400000
  ).toISOString().slice(0, 10);
  const rolledAesp = db.state.jobPostings.filter(
    (j) => j.tenant_id === aespId && (j.status === 'active' || j.status === 'pending_approval')
  );
  assert.equal(rolledAesp.length, 16);
  for (const job of rolledAesp) {
    assert.equal(job.closing_date, job.expiry_date);
    assert.ok(job.closing_date > thresholdIso, `${job.title} closing_date ${job.closing_date} should exceed ${thresholdIso}`);
    assert.ok(new Date(job.created_date) > new Date('2026-11-01T12:00:00.000Z'));
    assert.ok(new Date(job.created_date) < NOW);
  }

  // Second run immediately: completely idempotent (0 updates, 0 DB write calls added)
  const writesBeforeSecond = db.state.updateCalls.length;
  const second = await refreshAespDemoJobPostings(db, { now: NOW });
  assert.equal(second.ok, true);
  assert.equal(second.scanned, 16);
  assert.equal(second.updated, 0);
  assert.equal(second.unchanged, 16);
  assert.equal(db.state.updateCalls.length, writesBeforeSecond);
});

test('refreshAespDemoJobPostings refuses to mutate an unverified tenant sharing the aesp slug', async () => {
  const db = createMockDb({
    tenants: [{ id: 'fake-aesp', slug: 'aesp', settings: {} }],
    jobPostings: [
      {
        id: 'real-job-1',
        tenant_id: 'fake-aesp',
        title: 'Senior Environmental Consultant',
        status: 'active',
        closing_date: '2026-11-01',
        expiry_date: '2026-11-01',
        created_date: '2026-10-01T00:00:00.000Z',
        external_source: null,
      },
    ],
  });

  const result = await refreshAespDemoJobPostings(db, { now: NOW });
  assert.equal(result.ok, true);
  assert.equal(result.skipped, true);
  assert.equal(result.reason, 'not_verified_demo_tenant');
  assert.equal(result.updated, 0);
  assert.equal(db.state.updateCalls.length, 0);
  assert.equal(db.state.jobPostings[0].closing_date, '2026-11-01');
});

test('refreshAespDemoJobPostings accepts manifest-verified AESP demo tenant and no-ops when tenant is absent', async () => {
  const dbWithManifest = createMockDb({
    tenants: [{ id: 'aesp-manifest', slug: 'aesp', settings: {} }],
    systemSettings: [
      { tenant_id: 'aesp-manifest', setting_key: 'demo_seed_manifest', setting_value: { seedKey: 'aesp', version: 'aesp-v2' } },
    ],
    jobPostings: [
      {
        id: 'job-1',
        tenant_id: 'aesp-manifest',
        title: 'Principal Ecologist',
        status: 'active',
        closing_date: '2026-12-10',
        expiry_date: '2026-12-10',
        created_date: '2026-11-01T00:00:00.000Z',
        external_source: null,
      },
    ],
  });

  const res1 = await refreshAespDemoJobPostings(dbWithManifest, { now: NOW });
  assert.equal(res1.skipped, false);
  assert.equal(res1.updated, 1);

  const emptyDb = createMockDb();
  const res2 = await refreshAespDemoJobPostings(emptyDb, { now: NOW });
  assert.equal(res2.ok, true);
  assert.equal(res2.skipped, true);
  assert.equal(res2.reason, 'tenant_not_found');
});

test('cron handler enforces CRON_SECRET fail-closed auth, HTTP method, logging, and error handling', async () => {
  const db = createMockDb({
    tenants: [{ id: 'aesp-1', slug: 'aesp', settings: { demo_seed: { key: 'aesp' } } }],
    jobPostings: [
      {
        id: 'job-ok',
        tenant_id: 'aesp-1',
        title: 'Carbon & Net Zero Analyst',
        status: 'active',
        closing_date: '2026-12-10',
        expiry_date: '2026-12-10',
        created_date: '2026-11-01T00:00:00.000Z',
        external_source: null,
      },
    ],
  });

  // Missing CRON_SECRET fails closed
  const resNoSecret = createMockRes();
  await handler({ method: 'GET', headers: { authorization: 'Bearer test-secret' } }, resNoSecret, { db, cronSecret: '', now: NOW });
  assert.equal(resNoSecret.statusCode, 401);

  // Wrong Bearer token rejected
  const resBadAuth = createMockRes();
  await handler({ method: 'GET', headers: { authorization: 'Bearer wrong' } }, resBadAuth, { db, cronSecret: 'test-secret', now: NOW });
  assert.equal(resBadAuth.statusCode, 401);

  // Disallowed HTTP method rejected
  const resBadMethod = createMockRes();
  await handler({ method: 'DELETE', headers: { authorization: 'Bearer test-secret' } }, resBadMethod, { db, cronSecret: 'test-secret', now: NOW });
  assert.equal(resBadMethod.statusCode, 405);

  // Authorized GET succeeds and writes scheduled_task_log
  const resOk = createMockRes();
  await handler({ method: 'GET', headers: { authorization: 'Bearer test-secret' } }, resOk, { db, cronSecret: 'test-secret', now: NOW });
  assert.equal(resOk.statusCode, 200);
  assert.equal(resOk.headers['cache-control'], 'private, no-store');
  assert.equal(resOk.body.updated, 1);
  assert.equal(db.state.scheduledTaskLogs.length, 1);
  assert.equal(db.state.scheduledTaskLogs[0].task_name, 'refresh_aesp_demo_jobs');
  assert.equal(db.state.scheduledTaskLogs[0].status, 'success');

  // Simulated DB update error returns 500 rather than silently succeeding
  const failingDb = createMockDb({
    tenants: [{ id: 'aesp-1', slug: 'aesp', settings: { demo_seed: { key: 'aesp' } } }],
    jobPostings: [
      {
        id: 'job-fail',
        tenant_id: 'aesp-1',
        title: 'Carbon & Net Zero Analyst',
        status: 'active',
        closing_date: '2026-12-10',
        expiry_date: '2026-12-10',
        created_date: '2026-11-01T00:00:00.000Z',
        external_source: null,
      },
    ],
    failUpdateIds: new Set(['job-fail']),
  });
  const resFail = createMockRes();
  await handler({ method: 'POST', headers: { authorization: 'Bearer test-secret' } }, resFail, { db: failingDb, cronSecret: 'test-secret', now: NOW });
  assert.equal(resFail.statusCode, 500);
  assert.equal(resFail.body.failed, 1);
});

test('vercel.json schedules /api/cron/refresh-aesp-demo-jobs', () => {
  const config = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'));
  const entry = (config.crons || []).find((c) => c.path === '/api/cron/refresh-aesp-demo-jobs');
  assert.ok(entry, 'expected /api/cron/refresh-aesp-demo-jobs in vercel.json crons');
  assert.equal(typeof entry.schedule, 'string');
  assert.ok(entry.schedule.trim().split(/\s+/).length === 5, `expected 5-field cron schedule, got ${entry.schedule}`);
});
