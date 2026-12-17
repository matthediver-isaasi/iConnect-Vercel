import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildLearnersCsv,
  escapeCsvCell,
  getLmsOverview,
  listLmsLearners,
  getLmsLearnerEnrolmentDetail,
  getMemberLearningSummary,
} from './lmsReportingService.js';
import { handleLmsOverview } from '../lms/overview.js';
import { handleLmsLearners } from '../lms/learners/index.js';
import { handleLmsLearnerDetail } from '../lms/learners/[enrolmentId].js';
import { handleMemberLearning } from '../_routes/members/[memberId]/learning.js';
import { loadEngagementLearning } from './organisationEngagement.js';
import { createEngagementReportHandler } from '../_routes/reports/engagement-report.js';
import { __setRoleAccessOverlayForTests } from './roleVisibility.js';

__setRoleAccessOverlayForTests([]);

const TENANT_A = '10000000-0000-4000-8000-000000000001';
const TENANT_B = '10000000-0000-4000-8000-000000000002';
const ORG_1 = '20000000-0000-4000-8000-000000000001';
const ORG_2 = '20000000-0000-4000-8000-000000000002';
const ROLE_PRO = '30000000-0000-4000-8000-000000000001';
const MEMBER_1 = '40000000-0000-4000-8000-000000000001';
const MEMBER_2 = '40000000-0000-4000-8000-000000000002';
const MEMBER_3 = '40000000-0000-4000-8000-000000000003';
const COURSE_1 = '50000000-0000-4000-8000-000000000001';
const COURSE_2 = '50000000-0000-4000-8000-000000000002';
const COURSE_3 = '50000000-0000-4000-8000-000000000003';
const ENROL_1 = '60000000-0000-4000-8000-000000000001';
const ENROL_2 = '60000000-0000-4000-8000-000000000002';
const ENROL_3 = '60000000-0000-4000-8000-000000000003';
const ENROL_CANCELLED = '60000000-0000-4000-8000-000000000004';
const COMP_1 = '70000000-0000-4000-8000-000000000001';
const MOD_1 = '80000000-0000-4000-8000-000000000001';
const LESSON_1 = '81000000-0000-4000-8000-000000000001';
const LESSON_2 = '81000000-0000-4000-8000-000000000002';
const ASSESS_1 = '82000000-0000-4000-8000-000000000001';
const ATTEMPT_1 = '83000000-0000-4000-8000-000000000001';
const ATTEMPT_2 = '83000000-0000-4000-8000-000000000002';

function makeFixtureDb(overrides = {}) {
  const tables = {
    organization: [
      { id: ORG_1, tenant_id: TENANT_A, name: 'Acme Hospital' },
      { id: ORG_2, tenant_id: TENANT_A, name: 'Beacon Clinic' },
    ],
    role: [
      { id: ROLE_PRO, tenant_id: TENANT_A, name: 'professional', display_name: 'Professional Member', excluded_features: [] },
    ],
    member: [
      { id: MEMBER_1, tenant_id: TENANT_A, first_name: 'Alice', last_name: 'Adams', email: 'alice@acme.test', organization_id: ORG_1, role_id: ROLE_PRO, login_enabled: true, last_activity: '2026-06-10T10:00:00Z' },
      { id: MEMBER_2, tenant_id: TENANT_A, first_name: 'Bob', last_name: 'Baker', email: 'bob@beacon.test', organization_id: ORG_2, role_id: null, login_enabled: true, last_activity: null },
      { id: MEMBER_3, tenant_id: TENANT_B, first_name: 'Foreign', last_name: 'Learner', email: 'foreign@other.test', organization_id: null, role_id: null, login_enabled: true, last_activity: null },
    ],
    lms_course: [
      { id: COURSE_1, tenant_id: TENANT_A, title: 'Clinical Safety 101', slug: 'clinical-safety-101', status: 'published', category: 'Safety', cpd_points: 4, published_at: '2026-01-01T00:00:00Z', updated_at: '2026-05-01T00:00:00Z', created_at: '2026-01-01T00:00:00Z' },
      { id: COURSE_2, tenant_id: TENANT_A, title: 'Leadership Essentials', slug: 'leadership', status: 'draft', category: 'Leadership', cpd_points: 2, published_at: null, updated_at: '2026-05-02T00:00:00Z', created_at: '2026-02-01T00:00:00Z' },
      { id: COURSE_3, tenant_id: TENANT_B, title: 'Foreign Course', slug: 'foreign', status: 'published', category: null, cpd_points: 1, published_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', created_at: '2026-01-01T00:00:00Z' },
    ],
    lms_course_module: [
      { id: MOD_1, tenant_id: TENANT_A, course_id: COURSE_1, title: 'Module 1', sort_order: 0 },
    ],
    lms_lesson: [
      { id: LESSON_1, tenant_id: TENANT_A, course_id: COURSE_1, module_id: MOD_1, title: 'Intro Lesson', sort_order: 0, is_required: true },
      { id: LESSON_2, tenant_id: TENANT_A, course_id: COURSE_1, module_id: MOD_1, title: 'Final Case Study', sort_order: 1, is_required: true },
    ],
    lms_enrolment: [
      { id: ENROL_1, tenant_id: TENANT_A, course_id: COURSE_1, member_id: MEMBER_1, status: 'completed', source: 'self', progress_percent: 100, enrolled_at: '2026-05-01T09:00:00Z', started_at: '2026-05-01T09:05:00Z', completed_at: '2026-05-10T14:00:00Z', expires_at: null, updated_at: '2026-05-10T14:00:00Z' },
      { id: ENROL_2, tenant_id: TENANT_A, course_id: COURSE_1, member_id: MEMBER_2, status: 'active', source: 'admin', progress_percent: 50, enrolled_at: '2026-06-05T10:00:00Z', started_at: '2026-06-05T10:30:00Z', completed_at: null, expires_at: null, updated_at: '2026-06-06T12:00:00Z' },
      { id: ENROL_CANCELLED, tenant_id: TENANT_A, course_id: COURSE_1, member_id: MEMBER_2, status: 'cancelled', source: 'self', progress_percent: 0, enrolled_at: '2026-04-01T10:00:00Z', started_at: null, completed_at: null, expires_at: null, updated_at: '2026-04-02T10:00:00Z' },
      { id: ENROL_3, tenant_id: TENANT_B, course_id: COURSE_3, member_id: MEMBER_3, status: 'active', source: 'self', progress_percent: 25, enrolled_at: '2026-06-01T10:00:00Z', started_at: null, completed_at: null, expires_at: null, updated_at: '2026-06-01T10:00:00Z' },
    ],
    lms_lesson_progress: [
      { id: '90000000-0000-4000-8000-000000000001', tenant_id: TENANT_A, enrolment_id: ENROL_2, course_id: COURSE_1, lesson_id: LESSON_1, member_id: MEMBER_2, status: 'completed', started_at: '2026-06-05T10:30:00Z', completed_at: '2026-06-05T11:00:00Z', last_accessed_at: '2026-06-05T11:00:00Z' },
    ],
    lms_course_completion: [
      { id: COMP_1, tenant_id: TENANT_A, enrolment_id: ENROL_1, course_id: COURSE_1, member_id: MEMBER_1, completed_at: '2026-05-10T14:00:00Z', completion_method: 'automatic', cpd_points_awarded: 4, cpd_award_status: 'awarded', cpd_record_id: '95000000-0000-4000-8000-000000000001', certificate_status: 'issued', certificate_number: 'CERT-001', certificate_issued_at: '2026-05-10T14:01:00Z' },
    ],
    lms_assessment: [
      { id: ASSESS_1, tenant_id: TENANT_A, course_id: COURSE_1, lesson_id: LESSON_2, title: 'Safety Case Study', assessment_type: 'assignment', passing_score_percent: 70, is_required: true, sort_order: 0 },
    ],
    lms_assessment_attempt: [
      { id: ATTEMPT_1, tenant_id: TENANT_A, enrolment_id: ENROL_1, assessment_id: ASSESS_1, member_id: MEMBER_1, attempt_number: 1, status: 'passed', total_score: 90, max_score: 100, score_percent: 90, passed: true, feedback: 'Great work', marked_by_name: 'Dr Reviewer', marked_at: '2026-05-10T13:55:00Z', submitted_at: '2026-05-09T12:00:00Z', updated_at: '2026-05-10T13:55:00Z', answers: {} },
      { id: ATTEMPT_2, tenant_id: TENANT_A, enrolment_id: ENROL_2, assessment_id: ASSESS_1, member_id: MEMBER_2, attempt_number: 1, status: 'pending_marking', total_score: null, max_score: 100, score_percent: null, passed: null, feedback: null, marked_by_name: null, marked_at: null, submitted_at: '2026-06-08T15:00:00Z', updated_at: '2026-06-08T15:00:00Z', answers: { attachments: [{ name: 'essay.pdf' }] } },
    ],
    member_cpd_points_ledger: [
      { id: '95000000-0000-4000-8000-000000000001', tenant_id: TENANT_A, member_id: MEMBER_1, lms_completion_id: COMP_1, points_value: 4, activity_date: '2026-05-10', activity_title: 'Clinical Safety 101' },
    ],
    crm_member_meeting: [],
    crm_member_meeting_attendee: [],
    system_settings: [],
    ...overrides.tables,
  };

  const fail = overrides.fail || {};

  return {
    tables,
    fail,
    from(table) {
      const filters = [];
      const orders = [];
      let rangeStart = 0;
      let rangeEnd = Infinity;

      const exec = () => {
        if (fail[table]) {
          return { data: null, error: { code: fail[table], message: `Failed ${table}` } };
        }
        let rows = [...(tables[table] || [])];
        for (const [op, col, val] of filters) {
          if (op === 'eq') rows = rows.filter((r) => r[col] === val);
          else if (op === 'in') rows = rows.filter((r) => val.includes(r[col]));
          else if (op === 'not_is_null') rows = rows.filter((r) => r[col] !== null && r[col] !== undefined);
          else if (op === 'not_ilike') {
            const re = new RegExp(`^${String(val).replace(/%/g, '.*')}$`, 'i');
            rows = rows.filter((r) => !re.test(String(r[col] || '')));
          }
        }
        for (const [col, ascending] of [...orders].reverse()) {
          rows.sort((a, b) => {
            const cmp = String(a[col] ?? '').localeCompare(String(b[col] ?? ''));
            return ascending ? cmp : -cmp;
          });
        }
        rows = rows.slice(rangeStart, rangeEnd + 1);
        return { data: rows, error: null };
      };

      const query = {
        select() { return query; },
        eq(col, val) { filters.push(['eq', col, val]); return query; },
        in(col, val) { filters.push(['in', col, val]); return query; },
        not(col, op, val) {
          if (op === 'is' && val === null) filters.push(['not_is_null', col, val]);
          if (op === 'ilike') filters.push(['not_ilike', col, val]);
          return query;
        },
        order(col, opts = {}) { orders.push([col, opts.ascending !== false]); return query; },
        range(a, b) { rangeStart = a; rangeEnd = b; return query; },
        limit(n) { rangeEnd = n - 1; return query; },
        async maybeSingle() {
          const res = exec();
          if (res.error) return res;
          return { data: res.data[0] || null, error: null };
        },
        then(resolve, reject) {
          return Promise.resolve(exec()).then(resolve, reject);
        },
      };
      return query;
    },
  };
}

function makeRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; },
    send(data) { this.body = data; return this; },
  };
}

const adminDeps = (db, extra = {}) => ({
  db,
  getTenantContext: async () => ({
    isAuthenticated: true,
    tenantId: TENANT_A,
    tenantUserId: 'admin-1',
    actorName: 'Admin User',
  }),
  hasAdminAccess: async () => true,
  hasFeatureAccess: async () => true,
  now: () => new Date('2026-06-15T12:00:00Z'),
  ...extra,
});

test('getLmsOverview computes tenant-scoped stats, pending marking queue, and recent activity', async () => {
  const db = makeFixtureDb();
  const overview = await getLmsOverview(db, TENANT_A, { now: new Date('2026-06-15T12:00:00Z') });

  assert.equal(overview.stats.published_courses, 1);
  assert.equal(overview.stats.draft_courses, 1);
  assert.equal(overview.stats.total_enrolments, 2); // excludes cancelled and foreign tenant
  assert.equal(overview.stats.in_progress_enrolments, 1);
  assert.equal(overview.stats.completed_enrolments, 1);
  assert.equal(overview.stats.completion_rate_percent, 50);
  assert.equal(overview.stats.pending_marking_count, 1);
  assert.equal(overview.stats.cpd_points_awarded_total, 4);

  assert.equal(overview.pending_marking.length, 1);
  assert.equal(overview.pending_marking[0].attempt_id, ATTEMPT_2);
  assert.equal(overview.pending_marking[0].learner_name, 'Bob Baker');
  assert.equal(overview.pending_marking[0].attachment_count, 1);

  assert.ok(overview.recent_activity.length >= 4);
  assert.equal(overview.recent_activity[0].type, 'assessment_submitted');
});

test('GET /api/lms/overview enforces learning.overview and hides marking queue without learning.assessments.mark', async () => {
  const db = makeFixtureDb();

  // Denied without learning.overview
  const resDenied = makeRes();
  await handleLmsOverview(
    { method: 'GET', query: {} },
    resDenied,
    adminDeps(db, {
      getTenantContext: async () => ({ isAuthenticated: true, tenantId: TENANT_A, memberId: MEMBER_1, roleId: ROLE_PRO }),
      hasAdminAccess: async () => false,
      hasFeatureAccess: async () => false,
    })
  );
  assert.equal(resDenied.statusCode, 403);

  // Allowed overview, denied marking
  const resNoMark = makeRes();
  await handleLmsOverview(
    { method: 'GET', query: {} },
    resNoMark,
    adminDeps(db, {
      getTenantContext: async () => ({ isAuthenticated: true, tenantId: TENANT_A, memberId: MEMBER_1, roleId: ROLE_PRO }),
      hasAdminAccess: async () => false,
      hasFeatureAccess: async (_roleId, feature) => feature === 'learning.overview',
    })
  );
  assert.equal(resNoMark.statusCode, 200);
  assert.equal(resNoMark.body.can_mark_assessments, false);
  assert.deepEqual(resNoMark.body.pending_marking, []);
  assert.equal(resNoMark.body.stats.published_courses, 1);
});

test('listLmsLearners filters by search, course, org, classification, status, and UTC enrolment date', async () => {
  const db = makeFixtureDb();

  const all = await listLmsLearners(db, TENANT_A, { includeOptions: true });
  assert.equal(all.pagination.total, 3); // Alice completed, Bob active, Bob cancelled
  assert.equal(all.options.courses.length, 2);
  assert.equal(all.options.organizations.length, 2);

  const byOrg = await listLmsLearners(db, TENANT_A, { organizationId: ORG_1 });
  assert.equal(byOrg.items.length, 1);
  assert.equal(byOrg.items[0].learner_name, 'Alice Adams');

  const nonMembers = await listLmsLearners(db, TENANT_A, { roleId: 'non_member', status: 'in_progress' });
  assert.equal(nonMembers.items.length, 1);
  assert.equal(nonMembers.items[0].learner_name, 'Bob Baker');
  assert.equal(nonMembers.items[0].assessments_pending_marking, 1);

  const byDate = await listLmsLearners(db, TENANT_A, { enrolledFrom: '2026-06-01', enrolledTo: '2026-06-30' });
  assert.equal(byDate.items.length, 1);
  assert.equal(byDate.items[0].enrolment_id, ENROL_2);

  const bySearch = await listLmsLearners(db, TENANT_A, { search: 'acme' });
  assert.equal(bySearch.items.length, 1);
  assert.equal(bySearch.items[0].member_id, MEMBER_1);
});

test('GET /api/lms/learners supports formula-safe CSV export and validates date boundaries', async () => {
  const db = makeFixtureDb();
  // Inject a formula-like name to verify CSV injection protection
  db.tables.member[0].first_name = '=SUM(A1:A2)';

  const resCsv = makeRes();
  await handleLmsLearners(
    { method: 'GET', query: { format: 'csv', status: 'completed' } },
    resCsv,
    adminDeps(db)
  );
  assert.equal(resCsv.statusCode, 200);
  assert.match(resCsv.headers['Content-Type'], /text\/csv/);
  assert.match(resCsv.body, /"'=SUM\(A1:A2\) Adams"/);
  assert.match(resCsv.body, /"CERT-001"/);

  const resBadDate = makeRes();
  await handleLmsLearners(
    { method: 'GET', query: { enrolledFrom: '2026-07-01', enrolledTo: '2026-06-01' } },
    resBadDate,
    adminDeps(db)
  );
  assert.equal(resBadDate.statusCode, 400);

  assert.equal(escapeCsvCell('+123'), `"'` + `+123"`);
  assert.ok(buildLearnersCsv([]).includes('"Learner Name"'));
});

test('GET /api/lms/learners/:enrolmentId returns lesson breakdown, assessments, and enforces tenant isolation', async () => {
  const db = makeFixtureDb();

  const res = makeRes();
  await handleLmsLearnerDetail({ method: 'GET', query: { enrolmentId: ENROL_2 } }, res, adminDeps(db));
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.learner.name, 'Bob Baker');
  assert.equal(res.body.lessons.length, 2);
  assert.equal(res.body.lessons[0].status, 'completed');
  assert.equal(res.body.lessons[1].status, 'not_started');
  assert.equal(res.body.assessments.length, 1);
  assert.equal(res.body.assessments[0].attempt_id, ATTEMPT_2);

  // Cross-tenant enrolment returns 404
  const resForeign = makeRes();
  await handleLmsLearnerDetail({ method: 'GET', query: { enrolmentId: ENROL_3 } }, resForeign, adminDeps(db));
  assert.equal(resForeign.statusCode, 404);
});

test('GET /api/members/:memberId/learning surfaces enrolments, assessments, CPD, certificates, and activity without duplicating records', async () => {
  const db = makeFixtureDb();

  const res = makeRes();
  await handleMemberLearning({ method: 'GET', query: { memberId: MEMBER_1 } }, res, adminDeps(db));
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.available, true);
  assert.equal(res.body.summary.total_enrolments, 1);
  assert.equal(res.body.summary.completed_count, 1);
  assert.equal(res.body.summary.total_cpd_points, 4);
  assert.equal(res.body.summary.certificates_count, 1);
  assert.equal(res.body.enrolments[0].certificate_number, 'CERT-001');
  assert.match(res.body.enrolments[0].certificate_download_url, new RegExp(COMP_1));
  assert.equal(res.body.enrolments[0].assessments.length, 1);
  assert.equal(res.body.enrolments[0].assessments[0].score_percent, 90);
  assert.equal(res.body.activity.length, 3); // enrolment + completion + assessment

  // Missing table tolerance
  const missingDb = makeFixtureDb({ fail: { lms_enrolment: '42P01' } });
  const missing = await getMemberLearningSummary(missingDb, TENANT_A, MEMBER_1);
  assert.equal(missing.available, false);
  assert.deepEqual(missing.enrolments, []);

  // Unauthorized user cannot read another member's learning history
  const resDenied = makeRes();
  await handleMemberLearning(
    { method: 'GET', query: { memberId: MEMBER_1 } },
    resDenied,
    adminDeps(db, {
      getTenantContext: async () => ({ isAuthenticated: true, tenantId: TENANT_A, memberId: MEMBER_2, roleId: ROLE_PRO }),
      hasAdminAccess: async () => false,
      hasFeatureAccess: async () => false,
    })
  );
  assert.equal(resDenied.statusCode, 403);
});

test('loadEngagementLearning and engagement-report incorporate LMS enrolments and completions while tolerating missing tables', async () => {
  const db = makeFixtureDb();
  const org1Members = db.tables.member.filter((m) => m.organization_id === ORG_1);

  const learningAll = await loadEngagementLearning(db, TENANT_A, org1Members, { start: null, end: null });
  assert.equal(learningAll.state, 'available');
  assert.equal(learningAll.rows.length, 2); // 1 completion + 1 enrolment
  assert.deepEqual(learningAll.metrics.map((m) => m.value), [1, 1, 1]);

  const learningOutside = await loadEngagementLearning(db, TENANT_A, org1Members, { start: '2026-06-01', end: '2026-06-30' });
  assert.equal(learningOutside.state, 'empty');
  assert.equal(learningOutside.rows.length, 0);

  const missingLearning = await loadEngagementLearning(
    makeFixtureDb({ fail: { lms_enrolment: '42P01' } }),
    TENANT_A,
    org1Members,
    { start: null, end: null }
  );
  assert.equal(missingLearning.state, 'not_recorded');

  // Standalone engagement report includes learning enrolments and completions for the selected period
  const reportHandler = createEngagementReportHandler({
    db,
    getTenantContext: async () => ({ isAuthenticated: true, tenantId: TENANT_A, tenantUserId: 'admin-1' }),
  });
  const resReport = makeRes();
  await reportHandler({ method: 'GET', query: { startDate: '2026-05-01', endDate: '2026-06-30' } }, resReport);
  assert.equal(resReport.statusCode, 200);
  assert.equal(resReport.body.summary.learningAvailable, true);
  assert.equal(resReport.body.summary.totalLearningEnrolments, 2);
  assert.equal(resReport.body.summary.totalLearningCompletions, 1);

  const acme = resReport.body.organizations.find((o) => o.organizationId === ORG_1);
  assert.equal(acme.learningEnrolments, 1);
  assert.equal(acme.learningCompletions, 1);

  const beacon = resReport.body.organizations.find((o) => o.organizationId === ORG_2);
  assert.equal(beacon.learningEnrolments, 1);
  assert.equal(beacon.learningCompletions, 0);
});
