import test from 'node:test';
import assert from 'node:assert/strict';

process.env.ROLE_ACCESS_OVERLAY_SKIP_PRIME = '1';

const {
  DEFAULT_TENANT_LEARNING_SETTINGS,
  normalizeAvailability,
  normalizeCourseDetailsPayload,
  normalizeLessonBlockInput,
  normalizeTenantLearningSettingsPatch,
  requireLmsPermission,
  saveCourseContentTree,
  slugifyCourseTitle,
  transitionCourseStatus,
  duplicateCourse,
  deleteCourse,
} = await import('./lmsService.js');
const { isResourceExcluded, __setRoleAccessOverlayForTests } = await import('./roleVisibility.js');
__setRoleAccessOverlayForTests([]);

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
  };
  return res;
}

/**
 * Lightweight in-memory table store matching the Supabase query builder surface
 * used by lmsService.js.
 */
function createInMemoryDb(initial = {}) {
  const tables = {
    lms_tenant_settings: [],
    lms_course: [],
    lms_course_module: [],
    lms_lesson: [],
    lms_lesson_block: [],
    lms_enrolment: [],
    lms_audit_log: [],
    video_asset: [],
    video_asset_reference: [],
    member: [],
    ...initial,
  };

  function makeQuery(tableName) {
    let op = 'select';
    let payload = null;
    const filters = [];
    let orderCols = [];
    let limitN = null;

    const applyFilters = (rows) =>
      rows.filter((row) =>
        filters.every((fn) => fn(row))
      );

    const execute = async () => {
      const list = tables[tableName] || (tables[tableName] = []);
      if (op === 'select') {
        let rows = applyFilters(list).map((r) => ({ ...r }));
        for (const { col, asc } of [...orderCols].reverse()) {
          rows.sort((a, b) => {
            const av = a[col] ?? '';
            const bv = b[col] ?? '';
            if (av < bv) return asc ? -1 : 1;
            if (av > bv) return asc ? 1 : -1;
            return 0;
          });
        }
        if (limitN != null) rows = rows.slice(0, limitN);
        return { data: rows, error: null };
      }
      if (op === 'insert') {
        const items = Array.isArray(payload) ? payload : [payload];
        const inserted = items.map((item) => ({
          id: item.id || crypto.randomUUID(),
          created_at: item.created_at || new Date().toISOString(),
          ...item,
        }));
        list.push(...inserted);
        return { data: inserted, error: null };
      }
      if (op === 'upsert') {
        const items = Array.isArray(payload) ? payload : [payload];
        const out = [];
        for (const item of items) {
          const idx = list.findIndex((r) => r.id && item.id && r.id === item.id);
          if (idx >= 0) {
            list[idx] = { ...list[idx], ...item };
            out.push({ ...list[idx] });
          } else {
            const row = { id: item.id || crypto.randomUUID(), ...item };
            list.push(row);
            out.push({ ...row });
          }
        }
        return { data: out, error: null };
      }
      if (op === 'update') {
        const updated = [];
        for (let i = 0; i < list.length; i++) {
          if (filters.every((fn) => fn(list[i]))) {
            list[i] = { ...list[i], ...payload };
            updated.push({ ...list[i] });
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
      return { data: null, error: null };
    };

    const q = {
      select() {
        return q;
      },
      insert(data) {
        op = 'insert';
        payload = data;
        return q;
      },
      upsert(data) {
        op = 'upsert';
        payload = data;
        return q;
      },
      update(data) {
        op = 'update';
        payload = data;
        return q;
      },
      delete() {
        op = 'delete';
        return q;
      },
      eq(col, val) {
        filters.push((r) => r[col] === val);
        return q;
      },
      neq(col, val) {
        filters.push((r) => r[col] !== val);
        return q;
      },
      in(col, vals) {
        filters.push((r) => vals.includes(r[col]));
        return q;
      },
      is(col, val) {
        filters.push((r) => (val === null ? r[col] == null : r[col] === val));
        return q;
      },
      order(col, { ascending = true } = {}) {
        orderCols.push({ col, asc: ascending });
        return q;
      },
      limit(n) {
        limitN = n;
        return q;
      },
      async maybeSingle() {
        const res = await execute();
        return { data: res.data?.[0] || null, error: res.error };
      },
      async single() {
        const res = await execute();
        return { data: res.data?.[0] || null, error: res.error };
      },
      then(resolve, reject) {
        return execute().then(resolve, reject);
      },
    };
    return q;
  }

  return {
    tables,
    from(tableName) {
      return makeQuery(tableName);
    },
  };
}

test('RBAC separates course management, assessment marking, and member learning access', () => {
  // Marker-only role: course management and settings excluded, assessment marking allowed
  const markerExcluded = ['learning.courses', 'learning.settings', 'learning.overview', 'learning.learners'];
  assert.equal(isResourceExcluded(markerExcluded, 'learning.courses.manage'), true);
  assert.equal(isResourceExcluded(markerExcluded, 'learning.courses.archive'), true);
  assert.equal(isResourceExcluded(markerExcluded, 'learning.assessments.mark'), false);
  assert.equal(isResourceExcluded(markerExcluded, 'learning.catalogue'), false);

  // Member-only role: admin learning pages excluded, member catalogue & my-learning allowed
  const memberExcluded = ['learning.overview', 'learning.courses', 'learning.learners', 'learning.assessments', 'learning.settings'];
  assert.equal(isResourceExcluded(memberExcluded, 'learning.courses.manage'), true);
  assert.equal(isResourceExcluded(memberExcluded, 'learning.assessments.mark'), true);
  assert.equal(isResourceExcluded(memberExcluded, 'learning.catalogue'), false);
  assert.equal(isResourceExcluded(memberExcluded, 'learning.my-learning'), false);

  // Whole learning module excluded cascades to all pages and features
  assert.equal(isResourceExcluded(['learning'], 'learning.courses.manage'), true);
  assert.equal(isResourceExcluded(['learning'], 'learning.assessments.mark'), true);
  assert.equal(isResourceExcluded(['learning'], 'learning.my-learning'), true);
});

test('requireLmsPermission rejects unauthenticated (401) and unauthorized (403) callers', async () => {
  const res401 = createMockRes();
  const unauth = await requireLmsPermission({}, res401, 'learning.courses.manage', {
    getTenantContext: async () => ({ isAuthenticated: false, tenantId: null }),
  });
  assert.equal(unauth, null);
  assert.equal(res401.statusCode, 401);

  const res403 = createMockRes();
  const denied = await requireLmsPermission({}, res403, 'learning.courses.manage', {
    getTenantContext: async () => ({
      isAuthenticated: true,
      tenantId: '11111111-1111-4111-8111-111111111111',
      memberId: '22222222-2222-4222-8222-222222222222',
      roleId: 'role-marker',
    }),
    hasAdminAccess: async () => false,
    hasFeatureAccess: async (_roleId, perm) => perm === 'learning.assessments.mark',
  });
  assert.equal(denied, null);
  assert.equal(res403.statusCode, 403);
});

test('course details normalization enforces minimal mandatory fields (title only)', () => {
  const missing = normalizeCourseDetailsPayload({}, { isCreate: true });
  assert.ok(missing.errors.length > 0);

  const minimal = normalizeCourseDetailsPayload(
    { title: '  Intro to Radiation Safety  ' },
    { isCreate: true, defaults: DEFAULT_TENANT_LEARNING_SETTINGS }
  );
  assert.deepEqual(minimal.errors, []);
  assert.equal(minimal.data.title, 'Intro to Radiation Safety');
  assert.equal(minimal.data.sequential_learning, false);
  assert.equal(slugifyCourseTitle(minimal.data.title), 'intro-to-radiation-safety');
});

test('drip availability normalization validates all four modes', () => {
  assert.equal(normalizeAvailability({ availability_mode: 'immediate' }).availability_mode, 'immediate');
  assert.equal(normalizeAvailability({ availability_mode: 'after_previous' }).availability_mode, 'after_previous');

  const daysOk = normalizeAvailability({
    availability_mode: 'days_after_enrolment',
    availability_days_after_enrolment: 7,
  });
  assert.equal(daysOk.availability_days_after_enrolment, 7);

  const daysBad = normalizeAvailability({
    availability_mode: 'days_after_enrolment',
    availability_days_after_enrolment: -2,
  });
  assert.ok(daysBad.error);

  const dateBad = normalizeAvailability({
    availability_mode: 'specific_date',
    availability_date: '',
  });
  assert.ok(dateBad.error);

  const dateOk = normalizeAvailability({
    availability_mode: 'specific_date',
    availability_date: '2027-01-15T09:00:00Z',
  });
  assert.equal(dateOk.availability_date, '2027-01-15T09:00:00.000Z');
});

test('video block normalization defaults watched threshold to 90% for Mux and disables tracking for external embeds', () => {
  const videoId = '44444444-4444-4444-8444-444444444444';
  const muxBlock = normalizeLessonBlockInput(
    {
      block_type: 'video',
      title: 'Welcome Video',
      video_asset_id: videoId,
      content: { source: 'mux', watch_threshold_enabled: true },
    },
    0,
    90
  );
  assert.equal(muxBlock.video_asset_id, videoId);
  assert.equal(muxBlock.content.watch_threshold_enabled, true);
  assert.equal(muxBlock.content.watch_threshold_percent, 90);

  const extBlock = normalizeLessonBlockInput(
    {
      block_type: 'video',
      content: {
        source: 'external',
        external_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        watch_threshold_enabled: true,
      },
    },
    1,
    90
  );
  assert.equal(extBlock.video_asset_id, null);
  assert.equal(extBlock.content.watch_threshold_enabled, false);
});

test('duplicateCourse copies structure and reuses Mux video assets without copying learner history', async () => {
  const tenantId = '11111111-1111-4111-8111-111111111111';
  const courseId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const moduleId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const lessonId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const blockId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const videoId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

  const db = createInMemoryDb({
    video_asset: [{ id: videoId, tenant_id: tenantId, title: 'Shared Mux Video', status: 'ready', deleted_at: null }],
    lms_course: [
      {
        id: courseId,
        tenant_id: tenantId,
        title: 'Annual Compliance',
        slug: 'annual-compliance',
        status: 'published',
        sequential_learning: true,
        learning_objectives: ['Understand policy'],
      },
    ],
    lms_course_module: [
      { id: moduleId, tenant_id: tenantId, course_id: courseId, title: 'Module 1', sort_order: 0, availability_mode: 'immediate' },
    ],
    lms_lesson: [
      { id: lessonId, tenant_id: tenantId, course_id: courseId, module_id: moduleId, title: 'Lesson 1', sort_order: 0, availability_mode: 'days_after_enrolment', availability_days_after_enrolment: 5 },
    ],
    lms_lesson_block: [
      {
        id: blockId,
        tenant_id: tenantId,
        course_id: courseId,
        lesson_id: lessonId,
        block_type: 'video',
        title: 'Intro Clip',
        sort_order: 0,
        video_asset_id: videoId,
        content: { source: 'mux', video_asset_id: videoId, watch_threshold_enabled: true, watch_threshold_percent: 90 },
      },
    ],
    lms_enrolment: [
      { id: '99999999-9999-4999-8999-999999999999', tenant_id: tenantId, course_id: courseId, member_id: '88888888-8888-4888-8888-888888888888', status: 'active' },
    ],
  });

  const actor = { actor_kind: 'tenant_user', actor_id: 'admin-1', actor_name: 'Admin' };
  const result = await duplicateCourse(db, tenantId, courseId, actor);

  assert.equal(result.ok, true);
  assert.equal(result.course.status, 'draft');
  assert.equal(result.course.title, 'Copy of Annual Compliance');
  assert.equal(result.course.modules.length, 1);
  assert.equal(result.course.lessons.length, 1);
  assert.equal(result.course.lessons[0].blocks.length, 1);
  // Mux video asset reused by ID
  assert.equal(result.course.lessons[0].blocks[0].video_asset_id, videoId);
  // New video_asset_reference created for the duplicated block
  assert.equal(db.tables.video_asset_reference.length, 1);
  assert.equal(db.tables.video_asset_reference[0].video_asset_id, videoId);
  assert.equal(db.tables.video_asset_reference[0].consumer_id, result.course.lessons[0].blocks[0].id);
  // Learner history NOT copied
  assert.equal(result.course.enrolment_counts.total, 0);
  assert.equal(db.tables.lms_enrolment.length, 1);
  // Audit logged
  assert.equal(db.tables.lms_audit_log.length, 1);
  assert.equal(db.tables.lms_audit_log[0].action, 'course_duplicated');
});

test('transitionCourseStatus warns on learner impact unless confirmed, and deleteCourse blocks when learners exist', async () => {
  const tenantId = '11111111-1111-4111-8111-111111111111';
  const courseId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const actor = { actor_kind: 'tenant_user', actor_id: 'admin-1', actor_name: 'Admin' };

  const db = createInMemoryDb({
    lms_course: [{ id: courseId, tenant_id: tenantId, title: 'Live Course', slug: 'live-course', status: 'published' }],
    lms_enrolment: [{ id: 'enr-1', tenant_id: tenantId, course_id: courseId, member_id: 'm-1', status: 'active' }],
  });

  // Archiving without confirmation returns 409 with learnerImpact
  const warn = await transitionCourseStatus(db, tenantId, courseId, 'archived', { confirmed: false, actor });
  assert.equal(warn.ok, false);
  assert.equal(warn.status, 409);
  assert.equal(warn.code, 'CONFIRMATION_REQUIRED');
  assert.equal(warn.learnerImpact.active, 1);

  // Archiving WITH confirmation succeeds and writes audit log
  const ok = await transitionCourseStatus(db, tenantId, courseId, 'archived', { confirmed: true, actor });
  assert.equal(ok.ok, true);
  assert.equal(ok.course.status, 'archived');
  assert.equal(db.tables.lms_audit_log.length, 1);
  assert.equal(db.tables.lms_audit_log[0].action, 'status_archived');

  // Hard deleting a course with learners is blocked (409)
  const delBlocked = await deleteCourse(db, tenantId, courseId, { actor });
  assert.equal(delBlocked.ok, false);
  assert.equal(delBlocked.status, 409);
  assert.equal(delBlocked.code, 'COURSE_HAS_LEARNERS');

  // When no learners exist, deleteCourse succeeds and writes audit log
  db.tables.lms_enrolment = [];
  const delOk = await deleteCourse(db, tenantId, courseId, { actor });
  assert.equal(delOk.ok, true);
  assert.equal(db.tables.lms_course.length, 0);
  assert.equal(db.tables.lms_audit_log.some((l) => l.action === 'course_deleted'), true);
});

test('tenant learning settings validation enforces bounds and deduplicates categories', () => {
  const bad = normalizeTenantLearningSettingsPatch({ default_video_watch_threshold_percent: 0 });
  assert.ok(bad.errors.length > 0);

  const ok = normalizeTenantLearningSettingsPatch({
    default_video_watch_threshold_percent: 85,
    default_sequential_learning: true,
    default_course_categories: ['Clinical', 'clinical', 'Leadership', '  '],
    default_currency: 'gbp',
    default_catalogue_visibility: 'members_only',
  });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.patch.default_video_watch_threshold_percent, 85);
  assert.equal(ok.patch.default_currency, 'GBP');
  assert.deepEqual(ok.patch.default_course_categories, ['Clinical', 'Leadership']);
});

test('saveCourseContentTree prevents cross-tenant and cross-course UUID hijacking on upsert', async () => {
  const tenantA = '11111111-1111-4111-8111-111111111111';
  const tenantB = '22222222-2222-4222-8222-222222222222';
  const courseA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const courseB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const foreignModuleId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const foreignLessonId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const foreignBlockId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

  const db = createInMemoryDb({
    lms_course: [
      { id: courseA, tenant_id: tenantA, title: 'Tenant A Course', slug: 'a', status: 'draft', sequential_learning: false },
      { id: courseB, tenant_id: tenantB, title: 'Tenant B Course', slug: 'b', status: 'published', sequential_learning: false },
    ],
    lms_course_module: [
      { id: foreignModuleId, tenant_id: tenantB, course_id: courseB, title: 'Tenant B Secret Module', sort_order: 0 },
    ],
    lms_lesson: [
      { id: foreignLessonId, tenant_id: tenantB, course_id: courseB, module_id: foreignModuleId, title: 'Tenant B Secret Lesson', sort_order: 0 },
    ],
    lms_lesson_block: [
      { id: foreignBlockId, tenant_id: tenantB, course_id: courseB, lesson_id: foreignLessonId, block_type: 'rich_text', title: 'Secret', content: { html: '<p>Secret</p>' }, sort_order: 0 },
    ],
  });

  const actor = { actor_kind: 'tenant_user', actor_id: 'admin-a', actor_name: 'Admin A' };
  const result = await saveCourseContentTree(
    db,
    tenantA,
    courseA,
    {
      sequential_learning: false,
      modules: [
        {
          id: foreignModuleId,
          title: 'Hijack Attempt Module',
          lessons: [
            {
              id: foreignLessonId,
              title: 'Hijack Attempt Lesson',
              blocks: [
                {
                  id: foreignBlockId,
                  block_type: 'rich_text',
                  title: 'Hijacked',
                  content: { html: '<p>Overwritten</p>' },
                },
              ],
            },
          ],
        },
      ],
      standalone_lessons: [],
    },
    actor
  );

  assert.equal(result.ok, true);
  // Tenant B's rows must remain completely untouched
  const bMod = db.tables.lms_course_module.find((m) => m.id === foreignModuleId);
  const bLes = db.tables.lms_lesson.find((l) => l.id === foreignLessonId);
  const bBlk = db.tables.lms_lesson_block.find((b) => b.id === foreignBlockId);
  assert.equal(bMod.tenant_id, tenantB);
  assert.equal(bMod.title, 'Tenant B Secret Module');
  assert.equal(bLes.tenant_id, tenantB);
  assert.equal(bLes.title, 'Tenant B Secret Lesson');
  assert.equal(bBlk.tenant_id, tenantB);
  assert.equal(bBlk.title, 'Secret');

  // Tenant A's saved rows received fresh UUIDs distinct from Tenant B's IDs
  assert.notEqual(result.course.modules[0].id, foreignModuleId);
  assert.notEqual(result.course.modules[0].lessons[0].id, foreignLessonId);
  assert.notEqual(result.course.modules[0].lessons[0].blocks[0].id, foreignBlockId);
});

test('saveCourseContentTree rejects deleted or cross-tenant video assets BEFORE mutating blocks or references', async () => {
  const tenantA = '11111111-1111-4111-8111-111111111111';
  const courseA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const lessonA = '12121212-1212-4121-8121-121212121212';
  const existingBlockId = '13131313-1313-4131-8131-131313131313';
  const activeVideoId = '14141414-1414-4141-8141-141414141414';
  const deletedVideoId = '15151515-1515-4151-8151-151515151515';

  const db = createInMemoryDb({
    lms_course: [
      { id: courseA, tenant_id: tenantA, title: 'Course A', slug: 'course-a', status: 'draft', sequential_learning: false },
    ],
    lms_lesson: [
      { id: lessonA, tenant_id: tenantA, course_id: courseA, module_id: null, title: 'Original Lesson', sort_order: 0 },
    ],
    lms_lesson_block: [
      { id: existingBlockId, tenant_id: tenantA, course_id: courseA, lesson_id: lessonA, block_type: 'video', title: 'Good Video', video_asset_id: activeVideoId, content: { source: 'mux', video_asset_id: activeVideoId }, sort_order: 0 },
    ],
    video_asset: [
      { id: activeVideoId, tenant_id: tenantA, title: 'Active Video', status: 'ready', deleted_at: null },
      { id: deletedVideoId, tenant_id: tenantA, title: 'Deleted Video', status: 'deleted', deleted_at: '2026-12-01T00:00:00Z' },
    ],
    video_asset_reference: [
      { id: 'ref-1', tenant_id: tenantA, video_asset_id: activeVideoId, consumer_type: 'lms_lesson_block', consumer_id: existingBlockId },
    ],
  });

  const actor = { actor_kind: 'tenant_user', actor_id: 'admin-a', actor_name: 'Admin A' };
  const result = await saveCourseContentTree(
    db,
    tenantA,
    courseA,
    {
      modules: [],
      standalone_lessons: [
        {
          id: lessonA,
          title: 'Updated Lesson With Deleted Video',
          blocks: [
            {
              id: existingBlockId,
              block_type: 'video',
              title: 'Bad Video',
              video_asset_id: deletedVideoId,
              content: { source: 'mux', video_asset_id: deletedVideoId },
            },
          ],
        },
      ],
    },
    actor
  );

  assert.equal(result.ok, false);
  assert.equal(result.status, 400);
  // Prior lesson title, block, and video_asset_reference must remain intact
  assert.equal(db.tables.lms_lesson[0].title, 'Original Lesson');
  assert.equal(db.tables.lms_lesson_block[0].video_asset_id, activeVideoId);
  assert.equal(db.tables.video_asset_reference.length, 1);
  assert.equal(db.tables.video_asset_reference[0].video_asset_id, activeVideoId);
});

test('external_link blocks reject non-http(s) URL schemes', () => {
  const jsLink = normalizeLessonBlockInput(
    { block_type: 'external_link', content: { url: 'javascript:alert(1)', label: 'Click' } },
    0
  );
  assert.ok(jsLink.error);

  const dataLink = normalizeLessonBlockInput(
    { block_type: 'external_link', content: { url: 'data:text/html,<h1>Hi</h1>', label: 'Data' } },
    0
  );
  assert.ok(dataLink.error);

  const validLink = normalizeLessonBlockInput(
    { block_type: 'external_link', content: { url: 'https://example.org/guide', label: 'Guide' } },
    0
  );
  assert.equal(validLink.error, undefined);
  assert.equal(validLink.content.url, 'https://example.org/guide');
});
