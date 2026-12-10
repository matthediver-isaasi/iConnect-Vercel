import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeCourseLockStates,
  evaluateAvailabilityRule,
  evaluateLessonCompletionRequirements,
  mergeWatchedSegments,
} from './lmsLearnerService.js';
import { handleListCatalogue } from '../lms/catalogue/index.js';
import { handleCatalogueDetail } from '../lms/catalogue/[slugOrId].js';
import { handleMyLearning } from '../lms/my-learning.js';
import { handleCoursePlayerOutline } from '../lms/player/[courseId]/index.js';
import { handlePlayerLesson } from '../lms/player/[courseId]/lessons/[lessonId].js';
import { handlePlayerVideoProgress } from '../lms/player/[courseId]/video-progress.js';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const MEMBER_ID = '22222222-2222-4222-8222-222222222222';
const COURSE_ID = '33333333-3333-4333-8333-333333333333';
const PREREQ_ID = '44444444-4444-4444-8444-444444444444';
const MOD1_ID = '55555555-5555-4555-8555-555555555551';
const MOD2_ID = '55555555-5555-4555-8555-555555555552';
const LES1_ID = '66666666-6666-4666-8666-666666666661';
const LES2_ID = '66666666-6666-4666-8666-666666666662';
const LES3_ID = '66666666-6666-4666-8666-666666666663';
const BLOCK1_ID = '77777777-7777-4777-8777-777777777771';
const VIDEO_ID = '88888888-8888-4888-8888-888888888881';
const ENROL_ID = '99999999-9999-4999-8999-999999999991';
const ASSESS_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';

function createMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) {
      this.headers[k] = v;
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

function createFakeDb(initialTables = {}) {
  const tables = {};
  for (const [k, v] of Object.entries(initialTables)) {
    tables[k] = (v || []).map((r) => ({ ...r }));
  }
  const writes = [];

  const getRows = (table) => {
    if (!tables[table]) tables[table] = [];
    return tables[table];
  };

  return {
    tables,
    writes,
    from(table) {
      const filters = [];
      let op = 'select';
      let payload = null;
      let conflictCols = null;
      let orderSpecs = [];

      const applyFilters = (rows) =>
        rows.filter((row) =>
          filters.every(([type, col, val]) => {
            if (type === 'eq') return (row[col] ?? null) === val;
            if (type === 'neq') return (row[col] ?? null) !== val;
            if (type === 'in') return Array.isArray(val) && val.includes(row[col]);
            if (type === 'is') return (row[col] ?? null) === val;
            return true;
          })
        );

      const exec = () => {
        const list = getRows(table);

        if (op === 'insert') {
          const items = Array.isArray(payload) ? payload : [payload];
          const inserted = items.map((item, idx) => ({
            id: item.id || `gen-${table}-${list.length + idx + 1}`,
            ...item,
          }));
          list.push(...inserted);
          writes.push({ op: 'insert', table, rows: inserted });
          return { data: inserted, error: null };
        }

        if (op === 'upsert') {
          const items = Array.isArray(payload) ? payload : [payload];
          const cols = conflictCols ? conflictCols.split(',').map((s) => s.trim()) : ['id'];
          const saved = items.map((item, idx) => {
            const existingIdx = list.findIndex((r) => cols.every((c) => r[c] === item[c]));
            if (existingIdx >= 0) {
              list[existingIdx] = { ...list[existingIdx], ...item };
              return list[existingIdx];
            }
            const created = { id: item.id || `gen-${table}-${list.length + idx + 1}`, ...item };
            list.push(created);
            return created;
          });
          writes.push({ op: 'upsert', table, rows: saved });
          return { data: saved, error: null };
        }

        if (op === 'update') {
          const matched = applyFilters(list);
          for (const row of matched) {
            Object.assign(row, payload);
          }
          writes.push({ op: 'update', table, payload, count: matched.length });
          return { data: matched, error: null };
        }

        let matched = applyFilters(list);
        if (orderSpecs.length > 0) {
          matched = [...matched].sort((a, b) => {
            for (const { col, ascending } of orderSpecs) {
              const av = a[col];
              const bv = b[col];
              if (av === bv) continue;
              if (av == null) return 1;
              if (bv == null) return -1;
              return ascending ? (av < bv ? -1 : 1) : av > bv ? -1 : 1;
            }
            return 0;
          });
        }
        return { data: matched, error: null };
      };

      const query = {
        select() {
          return query;
        },
        insert(p) {
          op = 'insert';
          payload = p;
          return query;
        },
        upsert(p, opts = {}) {
          op = 'upsert';
          payload = p;
          conflictCols = opts.onConflict || null;
          return query;
        },
        update(p) {
          op = 'update';
          payload = p;
          return query;
        },
        eq(col, val) {
          filters.push(['eq', col, val]);
          return query;
        },
        neq(col, val) {
          filters.push(['neq', col, val]);
          return query;
        },
        in(col, val) {
          filters.push(['in', col, val]);
          return query;
        },
        is(col, val) {
          filters.push(['is', col, val]);
          return query;
        },
        order(col, opts = {}) {
          orderSpecs.push({ col, ascending: opts.ascending !== false });
          return query;
        },
        maybeSingle() {
          const res = exec();
          return Promise.resolve({ data: res.data[0] || null, error: res.error });
        },
        single() {
          const res = exec();
          return Promise.resolve({ data: res.data[0] || null, error: res.error });
        },
        then(resolve, reject) {
          return Promise.resolve(exec()).then(resolve, reject);
        },
      };
      return query;
    },
  };
}

// --- 1. Pure unit tests: watched segment merging & anti-skip ---

test('mergeWatchedSegments merges overlapping intervals and prevents skipping to end from satisfying threshold', () => {
  // Learner skips straight to 95s-100s on a 100s video (threshold 90%)
  const skipResult = mergeWatchedSegments([], [{ startSeconds: 95, endSeconds: 100 }], {
    durationSeconds: 100,
    thresholdPercent: 90,
  });
  assert.equal(skipResult.watchedSeconds, 5);
  assert.equal(skipResult.watchedPercent, 5);
  assert.equal(skipResult.thresholdMet, false);

  // Learner watches 0-50, then 45-92 (overlapping + adjacent)
  const watched1 = mergeWatchedSegments(skipResult.segments, [
    { startSeconds: 0, endSeconds: 50 },
    { startSeconds: 45, endSeconds: 92 },
  ], {
    durationSeconds: 100,
    thresholdPercent: 90,
  });
  assert.deepEqual(watched1.segments, [
    [0, 92],
    [95, 100],
  ]);
  assert.equal(watched1.watchedSeconds, 97);
  assert.equal(watched1.watchedPercent, 97);
  assert.equal(watched1.thresholdMet, true);

  // Implausibly huge single segment jump is rejected
  const hugeJump = mergeWatchedSegments([], [{ startSeconds: 0, endSeconds: 900 }], {
    durationSeconds: 1000,
    thresholdPercent: 90,
    maxSingleSegmentSeconds: 600,
  });
  assert.equal(hugeJump.watchedSeconds, 0);
  assert.equal(hugeJump.thresholdMet, false);
});

// --- 2. Pure unit tests: drip rules, sequential learning, expiry, preview ---

test('computeCourseLockStates combines module drip, lesson drip, sequential learning, expiry, and preview', () => {
  const enrolledAt = '2026-12-01T00:00:00.000Z';
  const now = new Date('2026-12-03T00:00:00.000Z'); // Day 2

  const course = { id: COURSE_ID, sequential_learning: true };
  const modules = [
    {
      id: MOD1_ID,
      title: 'Module 1',
      sort_order: 0,
      availability_mode: 'immediate',
      lessons: [
        { id: LES1_ID, module_id: MOD1_ID, title: 'Lesson 1', sort_order: 0, availability_mode: 'immediate', is_required: true },
        { id: LES2_ID, module_id: MOD1_ID, title: 'Lesson 2', sort_order: 1, availability_mode: 'immediate', is_required: true },
      ],
    },
    {
      id: MOD2_ID,
      title: 'Module 2 (Day 5 Drip)',
      sort_order: 1,
      availability_mode: 'days_after_enrolment',
      availability_days_after_enrolment: 5,
      lessons: [
        { id: LES3_ID, module_id: MOD2_ID, title: 'Lesson 3', sort_order: 0, availability_mode: 'immediate', is_required: true },
      ],
    },
  ];

  // Before completing Lesson 1: Lesson 1 unlocked, Lesson 2 sequential-locked, Module 2 & Lesson 3 drip-locked
  const state1 = computeCourseLockStates({
    course,
    modules,
    standaloneLessons: [],
    enrolment: { enrolled_at: enrolledAt, status: 'active', expires_at: null },
    lessonProgressById: new Map(),
    now,
    isPreview: false,
  });
  assert.equal(state1.lesson_state_by_id.get(LES1_ID).unlocked, true);
  assert.equal(state1.lesson_state_by_id.get(LES2_ID).unlocked, false);
  assert.equal(state1.lesson_state_by_id.get(LES2_ID).lock_reason_code, 'SEQUENTIAL_LOCKED');
  assert.equal(state1.lesson_state_by_id.get(LES3_ID).unlocked, false);
  assert.equal(state1.lesson_state_by_id.get(LES3_ID).lock_reason_code, 'DRIP_DAYS_AFTER_ENROLMENT');
  assert.equal(state1.resume_lesson_id, LES1_ID);
  assert.ok(state1.next_drip_release);

  // After completing Lesson 1: Lesson 2 unlocks, Lesson 3 still drip-locked
  const state2 = computeCourseLockStates({
    course,
    modules,
    standaloneLessons: [],
    enrolment: { enrolled_at: enrolledAt, status: 'active', expires_at: null },
    lessonProgressById: new Map([[LES1_ID, { status: 'completed', completed_at: now.toISOString() }]]),
    now,
    isPreview: false,
  });
  assert.equal(state2.lesson_state_by_id.get(LES2_ID).unlocked, true);
  assert.equal(state2.lesson_state_by_id.get(LES3_ID).unlocked, false);
  assert.equal(state2.resume_lesson_id, LES2_ID);

  // Expired enrolment locks everything
  const expiredState = computeCourseLockStates({
    course,
    modules,
    standaloneLessons: [],
    enrolment: { enrolled_at: enrolledAt, status: 'active', expires_at: '2026-12-02T00:00:00.000Z' },
    lessonProgressById: new Map(),
    now,
    isPreview: false,
  });
  assert.equal(expiredState.access_expired, true);
  assert.equal(expiredState.lesson_state_by_id.get(LES1_ID).unlocked, false);
  assert.equal(expiredState.lesson_state_by_id.get(LES1_ID).lock_reason_code, 'ACCESS_EXPIRED');

  // Admin preview unlocks everything while noting would_be_locked_for_learner
  const previewState = computeCourseLockStates({
    course,
    modules,
    standaloneLessons: [],
    enrolment: null,
    lessonProgressById: new Map(),
    now,
    isPreview: true,
  });
  assert.equal(previewState.lesson_state_by_id.get(LES2_ID).unlocked, true);
  assert.equal(previewState.lesson_state_by_id.get(LES2_ID).would_be_locked_for_learner, true);
  assert.equal(previewState.lesson_state_by_id.get(LES3_ID).unlocked, true);
});

test('evaluateAvailabilityRule handles specific_date and after_previous', () => {
  const now = new Date('2026-12-10T12:00:00.000Z');
  const futureRes = evaluateAvailabilityRule(
    { availability_mode: 'specific_date', availability_date: '2026-12-20T00:00:00.000Z' },
    { now }
  );
  assert.equal(futureRes.unlocked, false);
  assert.equal(futureRes.reasonCode, 'DRIP_SPECIFIC_DATE');

  const pastRes = evaluateAvailabilityRule(
    { availability_mode: 'specific_date', availability_date: '2026-12-01T00:00:00.000Z' },
    { now }
  );
  assert.equal(pastRes.unlocked, true);

  const afterPrevBlocked = evaluateAvailabilityRule(
    { availability_mode: 'after_previous' },
    { now, previousCompleted: false, previousTitle: 'Intro' }
  );
  assert.equal(afterPrevBlocked.unlocked, false);
  assert.match(afterPrevBlocked.message, /Intro/);
});

test('evaluateLessonCompletionRequirements enforces video watch threshold and required assessment pass', () => {
  const blocks = [
    {
      id: BLOCK1_ID,
      block_type: 'video',
      title: 'Core Lecture',
      content: { source: 'mux', watch_threshold_enabled: true, watch_threshold_percent: 80 },
    },
    {
      id: 'b2',
      block_type: 'quiz',
      title: 'Knowledge Check',
      assessment_id: ASSESS_ID,
      assessment: { title: 'Knowledge Check', is_required: true },
    },
  ];

  const unmet = evaluateLessonCompletionRequirements({
    blocks,
    videoProgressByBlockId: new Map([[BLOCK1_ID, { watched_percent: 40, threshold_met: false }]]),
    assessmentPassedById: new Map(),
  });
  assert.equal(unmet.canComplete, false);
  assert.equal(unmet.unmetRequirements.length, 2);

  const met = evaluateLessonCompletionRequirements({
    blocks,
    videoProgressByBlockId: new Map([[BLOCK1_ID, { watched_percent: 85, threshold_met: true }]]),
    assessmentPassedById: new Map([[ASSESS_ID, true]]),
  });
  assert.equal(met.canComplete, true);
  assert.equal(met.unmetRequirements.length, 0);
});

// --- 3. Endpoint handler tests ---

test('GET /api/lms/catalogue filters by visibility, search, category and returns prerequisite status', async () => {
  const db = createFakeDb({
    lms_tenant_settings: [{ tenant_id: TENANT_ID, learner_catalogue_title: 'Academy' }],
    lms_course: [
      {
        id: COURSE_ID,
        tenant_id: TENANT_ID,
        title: 'Advanced Clinical Skills',
        slug: 'advanced-clinical-skills',
        description: 'Deep dive into clinical practice',
        category: 'Clinical',
        status: 'published',
        visibility: 'public',
        enrolment_mode: 'free',
        cpd_points: 5,
        access_rules: {},
      },
      {
        id: PREREQ_ID,
        tenant_id: TENANT_ID,
        title: 'Foundations',
        slug: 'foundations',
        description: 'Basics',
        category: 'Foundation',
        status: 'published',
        visibility: 'members_only',
        enrolment_mode: 'free',
        access_rules: {},
      },
    ],
    lms_course_prerequisite: [
      { tenant_id: TENANT_ID, course_id: COURSE_ID, prerequisite_course_id: PREREQ_ID },
    ],
    lms_lesson: [{ id: LES1_ID, tenant_id: TENANT_ID, course_id: COURSE_ID }],
    lms_course_module: [],
    lms_enrolment: [],
    lms_course_completion: [],
  });

  // Guest visitor sees only the public course
  const resGuest = createMockRes();
  await handleListCatalogue(
    { method: 'GET', query: { search: 'Clinical', category: 'Clinical' } },
    resGuest,
    {
      db,
      getTenantContext: async () => ({ tenantId: TENANT_ID, isAuthenticated: false, memberId: null }),
      hasAdminAccess: async () => false,
    }
  );
  assert.equal(resGuest.statusCode, 200);
  assert.equal(resGuest.body.catalogue_title, 'Academy');
  assert.equal(resGuest.body.courses.length, 1);
  assert.equal(resGuest.body.courses[0].id, COURSE_ID);
  assert.equal(resGuest.body.courses[0].prerequisites.required, true);
  assert.equal(resGuest.body.courses[0].prerequisites.satisfied, false);
  assert.equal(resGuest.body.courses[0].prerequisites.items[0].slug, 'foundations');

  // Guest cannot view members_only course detail
  const resPrivateDetail = createMockRes();
  await handleCatalogueDetail(
    { method: 'GET', query: { slugOrId: 'foundations' } },
    resPrivateDetail,
    {
      db,
      getTenantContext: async () => ({ tenantId: TENANT_ID, isAuthenticated: false, memberId: null }),
      hasAdminAccess: async () => false,
    }
  );
  assert.equal(resPrivateDetail.statusCode, 404);
});

test('GET /api/lms/my-learning returns continue_learning, assessment feedback, and certificates', async () => {
  const db = createFakeDb({
    lms_tenant_settings: [{ tenant_id: TENANT_ID, learner_my_learning_title: 'My Courses' }],
    lms_course: [
      { id: COURSE_ID, tenant_id: TENANT_ID, title: 'Leadership 101', slug: 'leadership-101', status: 'published', cpd_points: 3 },
    ],
    lms_enrolment: [
      { id: ENROL_ID, tenant_id: TENANT_ID, course_id: COURSE_ID, member_id: MEMBER_ID, status: 'active', enrolled_at: '2026-12-01T00:00:00.000Z', started_at: '2026-12-02T00:00:00.000Z', progress_percent: 50 },
    ],
    lms_course_module: [],
    lms_lesson: [
      { id: LES1_ID, tenant_id: TENANT_ID, course_id: COURSE_ID, title: 'Welcome', sort_order: 0, is_required: true, availability_mode: 'immediate' },
      { id: LES2_ID, tenant_id: TENANT_ID, course_id: COURSE_ID, title: 'Core', sort_order: 1, is_required: true, availability_mode: 'immediate' },
    ],
    lms_lesson_progress: [
      { tenant_id: TENANT_ID, enrolment_id: ENROL_ID, course_id: COURSE_ID, lesson_id: LES1_ID, member_id: MEMBER_ID, status: 'completed', completed_at: '2026-12-02T10:00:00.000Z', last_accessed_at: '2026-12-02T10:00:00.000Z' },
    ],
    lms_video_progress: [],
    lms_assessment: [
      { id: ASSESS_ID, tenant_id: TENANT_ID, course_id: COURSE_ID, lesson_id: LES1_ID, title: 'Module Quiz', assessment_type: 'quiz' },
    ],
    lms_assessment_attempt: [
      { id: 'att-1', tenant_id: TENANT_ID, enrolment_id: ENROL_ID, assessment_id: ASSESS_ID, member_id: MEMBER_ID, attempt_number: 1, status: 'passed', score_percent: 90, passed: true, feedback: 'Great job!' },
    ],
    lms_course_completion: [],
  });

  const res = createMockRes();
  await handleMyLearning({ method: 'GET', query: {} }, res, {
    db,
    getTenantContext: async () => ({ tenantId: TENANT_ID, isAuthenticated: true, memberId: MEMBER_ID }),
  });

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.my_learning_title, 'My Courses');
  assert.equal(res.body.continue_learning.course_id, COURSE_ID);
  assert.equal(res.body.continue_learning.resume_target.lesson_id, LES2_ID);
  assert.equal(res.body.courses[0].progress_percent, 50);
  assert.equal(res.body.courses[0].assessment_results[0].feedback, 'Great job!');
});

test('Course Player enforces sequential locks server-side, blocks video-threshold skip, and supports Admin Learner Preview on drafts without writing progress', async () => {
  const db = createFakeDb({
    lms_tenant_settings: [{ tenant_id: TENANT_ID, default_video_watch_threshold_percent: 90 }],
    lms_course: [
      {
        id: COURSE_ID,
        tenant_id: TENANT_ID,
        title: 'Sequential Draft Course',
        slug: 'sequential-draft',
        status: 'draft',
        sequential_learning: true,
        cpd_points: 2,
      },
    ],
    lms_enrolment: [
      {
        id: ENROL_ID,
        tenant_id: TENANT_ID,
        course_id: COURSE_ID,
        member_id: MEMBER_ID,
        status: 'active',
        enrolled_at: '2026-12-01T00:00:00.000Z',
      },
    ],
    lms_course_module: [],
    lms_lesson: [
      { id: LES1_ID, tenant_id: TENANT_ID, course_id: COURSE_ID, title: 'Lesson 1', sort_order: 0, is_required: true, availability_mode: 'immediate' },
      { id: LES2_ID, tenant_id: TENANT_ID, course_id: COURSE_ID, title: 'Lesson 2', sort_order: 1, is_required: true, availability_mode: 'immediate' },
    ],
    lms_lesson_block: [
      {
        id: BLOCK1_ID,
        tenant_id: TENANT_ID,
        course_id: COURSE_ID,
        lesson_id: LES1_ID,
        block_type: 'video',
        title: 'Intro Video',
        sort_order: 0,
        video_asset_id: VIDEO_ID,
        content: { source: 'mux', watch_threshold_enabled: true, watch_threshold_percent: 80 },
      },
      {
        id: '77777777-7777-4777-8777-777777777772',
        tenant_id: TENANT_ID,
        course_id: COURSE_ID,
        lesson_id: LES2_ID,
        block_type: 'rich_text',
        title: 'Secret Lesson 2 Content',
        sort_order: 0,
        content: { html: '<p>Confidential</p>' },
      },
    ],
    video_asset: [
      {
        id: VIDEO_ID,
        tenant_id: TENANT_ID,
        title: 'Intro Video',
        status: 'ready',
        mux_playback_id: 'pb_123',
        duration_seconds: 100,
      },
    ],
    lms_lesson_progress: [],
    lms_video_progress: [],
    lms_assessment: [],
    lms_assessment_attempt: [],
    lms_course_completion: [],
  });

  let signedTokenCalls = 0;
  let usageDeltaCalls = 0;
  const learnerDeps = {
    db,
    getTenantContext: async () => ({ tenantId: TENANT_ID, isAuthenticated: true, memberId: MEMBER_ID }),
    hasAdminAccess: async () => false,
    hasFeatureAccess: async () => false,
    getMuxConfig: () => ({ signingConfigured: true }),
    createSignedPlaybackTokens: (pbId) => {
      signedTokenCalls += 1;
      return {
        playbackId: pbId,
        tokens: { playback: 'signed-jwt' },
        expiresAt: '2026-12-10T15:00:00.000Z',
        ttlSeconds: 3600,
        thumbnailUrl: 'https://image.mux.com/pb_123/thumbnail.jpg',
      };
    },
    recordTenantVideoUsageDelta: async () => {
      usageDeltaCalls += 1;
    },
  };

  // 1. Learner cannot request preview=true
  const resDeniedPreview = createMockRes();
  await handleCoursePlayerOutline(
    { method: 'GET', query: { courseId: COURSE_ID, preview: 'true' } },
    resDeniedPreview,
    learnerDeps
  );
  assert.equal(resDeniedPreview.statusCode, 403);

  // 2. Admin CAN launch Learner Preview on a draft course without writing any progress rows
  const writesBeforePreview = db.writes.length;
  const resAdminPreview = createMockRes();
  await handleCoursePlayerOutline(
    { method: 'GET', query: { courseId: COURSE_ID, lessonId: LES2_ID, preview: 'true' } },
    resAdminPreview,
    {
      ...learnerDeps,
      getTenantContext: async () => ({ tenantId: TENANT_ID, isAuthenticated: true, tenantUserId: 'admin-1', memberId: null }),
      hasAdminAccess: async () => true,
    }
  );
  assert.equal(resAdminPreview.statusCode, 200);
  assert.equal(resAdminPreview.body.preview_mode, true);
  assert.equal(resAdminPreview.body.active_lesson.id, LES2_ID);
  assert.equal(db.writes.length, writesBeforePreview, 'Preview mode must not write learner progress');

  // 3. Real learner requesting locked Lesson 2 receives 403 LESSON_LOCKED without leaking blocks
  const resLocked = createMockRes();
  await handlePlayerLesson(
    { method: 'GET', query: { courseId: COURSE_ID, lessonId: LES2_ID } },
    resLocked,
    learnerDeps
  );
  assert.equal(resLocked.statusCode, 403);
  assert.equal(resLocked.body.code, 'SEQUENTIAL_LOCKED');
  assert.equal(resLocked.body.lesson, undefined);

  // 4. Learner skips to end of video (95-100s) -> threshold NOT met -> lesson completion blocked (409)
  const resSkip = createMockRes();
  await handlePlayerVideoProgress(
    {
      method: 'POST',
      query: { courseId: COURSE_ID },
      body: {
        lesson_id: LES1_ID,
        lesson_block_id: BLOCK1_ID,
        segments: [{ startSeconds: 95, endSeconds: 100 }],
        resume_position_seconds: 100,
      },
    },
    resSkip,
    learnerDeps
  );
  assert.equal(resSkip.statusCode, 200);
  assert.equal(resSkip.body.video_progress.watched_percent, 5);
  assert.equal(resSkip.body.video_progress.threshold_met, false);

  const resBlockedComplete = createMockRes();
  await handlePlayerLesson(
    { method: 'POST', query: { courseId: COURSE_ID, lessonId: LES1_ID }, body: { completed: true } },
    resBlockedComplete,
    learnerDeps
  );
  assert.equal(resBlockedComplete.statusCode, 409);
  assert.equal(resBlockedComplete.body.code, 'COMPLETION_REQUIREMENTS_UNMET');

  // 5. Learner watches 0-82s -> merged 87% >= 80% threshold -> completes Lesson 1 -> Lesson 2 unlocks!
  const resWatch = createMockRes();
  await handlePlayerVideoProgress(
    {
      method: 'POST',
      query: { courseId: COURSE_ID },
      body: {
        lesson_id: LES1_ID,
        lesson_block_id: BLOCK1_ID,
        segments: [{ startSeconds: 0, endSeconds: 82 }],
        resume_position_seconds: 82,
      },
    },
    resWatch,
    learnerDeps
  );
  assert.equal(resWatch.statusCode, 200);
  assert.equal(resWatch.body.video_progress.watched_percent, 87);
  assert.equal(resWatch.body.video_progress.threshold_met, true);

  const tokenCallsBeforeComplete = signedTokenCalls;
  const usageCallsBeforeComplete = usageDeltaCalls;
  const resComplete1 = createMockRes();
  await handlePlayerLesson(
    { method: 'POST', query: { courseId: COURSE_ID, lessonId: LES1_ID }, body: { completed: true } },
    resComplete1,
    learnerDeps
  );
  assert.equal(resComplete1.statusCode, 200);
  assert.equal(resComplete1.body.enrolment.progress_percent, 50);
  assert.equal(signedTokenCalls, tokenCallsBeforeComplete, 'Completing a lesson must not mint Mux tokens');
  assert.equal(usageDeltaCalls, usageCallsBeforeComplete, 'Completing a lesson must not increment playback token usage');

  // Now Lesson 2 is unlocked and serves content!
  const resLesson2 = createMockRes();
  await handlePlayerLesson(
    { method: 'GET', query: { courseId: COURSE_ID, lessonId: LES2_ID } },
    resLesson2,
    learnerDeps
  );
  assert.equal(resLesson2.statusCode, 200);
  assert.equal(resLesson2.body.lesson.blocks[0].title, 'Secret Lesson 2 Content');
});
