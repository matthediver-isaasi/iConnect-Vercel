import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveCourseCompletionRequirements,
} from '../../shared/lmsCompletionRequirements.js';
import {
  evaluateEnrolmentCompletion,
  fulfillCourseCompletion,
  normalizeCourseCompletionConfig,
} from './lmsCompletionService.js';
import { syncLmsAttendanceForEvent } from './lmsAttendanceSync.js';
import {
  computeDripUnlockTime,
  processLmsDripNotifications,
} from './lmsDripNotificationService.js';
import { saveCourseContentTree } from './lmsService.js';
import { handleLmsDripNotificationsCron } from '../cron/lms-drip-notifications.js';

const uuid = (n) => `60000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const TENANT_A = uuid(1);
const COURSE_1 = uuid(10);
const MOD_1 = uuid(20);
const LES_VIDEO = uuid(30);
const LES_QUIZ = uuid(31);
const LES_ASSIGN = uuid(32);
const LES_EVENT = uuid(33);
const LES_OPTIONAL = uuid(34);
const BLK_VIDEO = uuid(40);
const BLK_QUIZ = uuid(41);
const BLK_ASSIGN = uuid(42);
const BLK_EVENT = uuid(43);
const ASSESS_QUIZ = uuid(50);
const ASSESS_ASSIGN = uuid(51);
const EVENT_1 = uuid(60);
const MEMBER_1 = uuid(70);
const ENROL_1 = uuid(80);
const TPL_1 = uuid(90);

function createMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    send(payload) { this.body = payload; return this; },
  };
  return res;
}

/**
 * Lightweight in-memory Supabase query/rpc/storage stub tailored for LMS completion,
 * attendance sync, and drip notification tests.
 */
function createInMemoryDb(initial = {}) {
  const tables = {
    lms_tenant_settings: [],
    lms_course: [],
    lms_course_module: [],
    lms_lesson: [],
    lms_lesson_block: [],
    lms_assessment: [],
    lms_assessment_question: [],
    lms_course_prerequisite: [],
    lms_enrolment: [],
    lms_lesson_progress: [],
    lms_video_progress: [],
    lms_assessment_attempt: [],
    lms_assignment_submission: [],
    lms_course_completion: [],
    lms_drip_notification_log: [],
    lms_audit_log: [],
    member: [],
    booking: [],
    complex_event_booking: [],
    complex_event_session_checkin: [],
    attendance_current_outcome: [],
    cpd_certificate_template: [],
    cpd_certificate_placeholder: [],
    issued_cpd_certificate: [],
    member_cpd_points_ledger: [],
    video_asset: [],
    video_asset_reference: [],
    ...initial,
  };

  const storageObjects = new Map();
  let nextId = 1000;
  const genUuid = () => uuid(++nextId);

  const uniqueKeys = {
    lms_course_completion: ['tenant_id', 'enrolment_id'],
    lms_drip_notification_log: ['tenant_id', 'enrolment_id', 'target_type', 'target_id'],
    issued_cpd_certificate: ['tenant_id', 'certificate_key'],
    lms_lesson_progress: ['tenant_id', 'enrolment_id', 'lesson_id'],
    lms_video_progress: ['tenant_id', 'enrolment_id', 'lesson_block_id'],
  };

  function matchesFilters(row, filters) {
    return filters.every((f) => {
      const val = row[f.col];
      if (f.op === 'eq') return String(val ?? '') === String(f.val ?? '');
      if (f.op === 'neq') return String(val ?? '') !== String(f.val ?? '');
      if (f.op === 'in') return f.val.map(String).includes(String(val ?? ''));
      if (f.op === 'is') return f.val === null ? val === null || val === undefined : val === f.val;
      return true;
    });
  }

  function makeQuery(tableName) {
    const state = {
      op: 'select',
      filters: [],
      orders: [],
      limitVal: null,
      payload: null,
      onConflict: null,
      wantSingle: false,
      wantMaybeSingle: false,
    };

    const exec = () => {
      const list = (tables[tableName] ||= []);
      if (state.op === 'select') {
        let rows = list.filter((r) => matchesFilters(r, state.filters)).map((r) => ({ ...r }));
        for (const o of [...state.orders].reverse()) {
          rows.sort((a, b) => {
            const av = a[o.col] ?? '';
            const bv = b[o.col] ?? '';
            return o.ascending
              ? String(av).localeCompare(String(bv))
              : String(bv).localeCompare(String(av));
          });
        }
        if (state.limitVal != null) rows = rows.slice(0, state.limitVal);
        if (state.wantSingle) {
          return rows[0] ? { data: rows[0], error: null } : { data: null, error: { message: 'Row not found' } };
        }
        if (state.wantMaybeSingle) {
          return { data: rows[0] || null, error: null };
        }
        return { data: rows, error: null };
      }

      if (state.op === 'insert') {
        const items = Array.isArray(state.payload) ? state.payload : [state.payload];
        const inserted = [];
        const uk = uniqueKeys[tableName];
        for (const raw of items) {
          const row = { id: raw.id || genUuid(), ...raw };
          if (uk) {
            const dup = list.find((existing) => uk.every((k) => String(existing[k] ?? '') === String(row[k] ?? '')));
            if (dup) {
              return { data: null, error: { code: '23505', message: `duplicate key on ${tableName}` } };
            }
          }
          list.push(row);
          inserted.push({ ...row });
        }
        if (state.wantSingle || state.wantMaybeSingle) return { data: inserted[0] || null, error: null };
        return { data: inserted, error: null };
      }

      if (state.op === 'upsert') {
        const items = Array.isArray(state.payload) ? state.payload : [state.payload];
        const cols = (state.onConflict || 'id').split(',').map((s) => s.trim());
        const out = [];
        for (const raw of items) {
          const idx = list.findIndex((existing) =>
            cols.every((k) => String(existing[k] ?? '') === String(raw[k] ?? ''))
          );
          if (idx >= 0) {
            list[idx] = { ...list[idx], ...raw };
            out.push({ ...list[idx] });
          } else {
            const row = { id: raw.id || genUuid(), ...raw };
            list.push(row);
            out.push({ ...row });
          }
        }
        if (state.wantSingle || state.wantMaybeSingle) return { data: out[0] || null, error: null };
        return { data: out, error: null };
      }

      if (state.op === 'update') {
        const updated = [];
        for (let i = 0; i < list.length; i++) {
          if (matchesFilters(list[i], state.filters)) {
            list[i] = { ...list[i], ...state.payload };
            updated.push({ ...list[i] });
          }
        }
        if (state.wantSingle) {
          return updated[0] ? { data: updated[0], error: null } : { data: null, error: { message: 'No rows updated' } };
        }
        if (state.wantMaybeSingle) return { data: updated[0] || null, error: null };
        return { data: updated, error: null };
      }

      if (state.op === 'delete') {
        const kept = [];
        const deleted = [];
        for (const row of list) {
          if (matchesFilters(row, state.filters)) deleted.push(row);
          else kept.push(row);
        }
        tables[tableName] = kept;
        return { data: deleted, error: null };
      }

      return { data: null, error: null };
    };

    const q = {
      select() { return q; },
      insert(payload) { state.op = 'insert'; state.payload = payload; return q; },
      upsert(payload, opts = {}) { state.op = 'upsert'; state.payload = payload; state.onConflict = opts.onConflict || null; return q; },
      update(payload) { state.op = 'update'; state.payload = payload; return q; },
      delete() { state.op = 'delete'; return q; },
      eq(col, val) { state.filters.push({ op: 'eq', col, val }); return q; },
      neq(col, val) { state.filters.push({ op: 'neq', col, val }); return q; },
      in(col, val) { state.filters.push({ op: 'in', col, val }); return q; },
      is(col, val) { state.filters.push({ op: 'is', col, val }); return q; },
      order(col, opts = {}) { state.orders.push({ col, ascending: opts.ascending !== false }); return q; },
      limit(n) { state.limitVal = n; return q; },
      single() { state.wantSingle = true; return Promise.resolve(exec()); },
      maybeSingle() { state.wantMaybeSingle = true; return Promise.resolve(exec()); },
      then(resolve, reject) { return Promise.resolve(exec()).then(resolve, reject); },
    };
    return q;
  }

  return {
    tables,
    storageObjects,
    from(tableName) {
      return makeQuery(tableName);
    },
    async rpc(name, args) {
      if (name === 'record_lms_cpd_points_award') {
        const existing = tables.member_cpd_points_ledger.find(
          (r) => r.tenant_id === args.p_tenant_id && r.lms_completion_id === args.p_completion_id
        );
        if (existing) return { data: { ...existing }, error: null };
        const row = {
          id: genUuid(),
          tenant_id: args.p_tenant_id,
          member_id: args.p_member_id,
          entry_kind: 'lms_course_completion',
          points_value: Number(args.p_points),
          activity_date: args.p_date,
          activity_title: args.p_title,
          created_by: args.p_actor,
          lms_completion_id: args.p_completion_id,
          evidence_type: 'lms_course_completion',
        };
        tables.member_cpd_points_ledger.push(row);
        return { data: { ...row }, error: null };
      }
      throw new Error(`Unexpected RPC: ${name}`);
    },
    storage: {
      from(bucket) {
        return {
          async upload(path, bytes) {
            storageObjects.set(`${bucket}:${path}`, Buffer.from(bytes));
            return { data: { path }, error: null };
          },
          async download(path) {
            const buf = storageObjects.get(`${bucket}:${path}`);
            if (!buf) return { data: null, error: { message: 'Not found' } };
            return { data: { arrayBuffer: async () => buf }, error: null };
          },
          async remove(paths) {
            for (const p of paths) storageObjects.delete(`${bucket}:${p}`);
            return { data: [], error: null };
          },
        };
      },
    },
  };
}

function buildSeededDb() {
  return createInMemoryDb({
    member: [
      {
        id: MEMBER_1,
        tenant_id: TENANT_A,
        first_name: 'Ada',
        last_name: 'Lovelace',
        email: 'ada@example.test',
        membership_number: 'MEM-42',
      },
    ],
    cpd_certificate_template: [
      {
        id: TPL_1,
        tenant_id: TENANT_A,
        name: 'Standard LMS Certificate',
        status: 'active',
        source_bucket: 'private-uploads',
        source_path: `${TENANT_A}/cpd-certificate-templates/${TPL_1}/v1.pdf`,
        source_sha256: 'a'.repeat(64),
        version: 1,
      },
    ],
    cpd_certificate_placeholder: [
      {
        id: uuid(91),
        tenant_id: TENANT_A,
        template_id: TPL_1,
        placeholder_key: 'member.full_name',
        field_type: 'text',
        missing_policy: 'error',
        page_number: 1,
        display_order: 0,
      },
      {
        id: uuid(92),
        tenant_id: TENANT_A,
        template_id: TPL_1,
        placeholder_key: 'cpd.cpd_points',
        field_type: 'number',
        missing_policy: 'error',
        page_number: 1,
        display_order: 1,
      },
    ],
    lms_course: [
      {
        id: COURSE_1,
        tenant_id: TENANT_A,
        title: 'Nuclear Medicine Foundations',
        slug: 'nuclear-medicine-foundations',
        status: 'published',
        sequential_learning: false,
        cpd_points: 3.5,
        certificate_template_id: TPL_1,
        completion_rules: {
          cpd_enabled: true,
          cpd_activity_title: 'Nuclear Medicine Foundations Course',
          certificate_enabled: true,
          completion_email_enabled: true,
          attach_certificate_to_email: true,
          drip_notifications_enabled: true,
        },
      },
    ],
    lms_course_module: [
      {
        id: MOD_1,
        tenant_id: TENANT_A,
        course_id: COURSE_1,
        title: 'Module 1',
        sort_order: 0,
        availability_mode: 'immediate',
      },
    ],
    lms_lesson: [
      { id: LES_VIDEO, tenant_id: TENANT_A, course_id: COURSE_1, module_id: MOD_1, title: 'Video Lecture', sort_order: 0, is_required: true, availability_mode: 'immediate' },
      { id: LES_QUIZ, tenant_id: TENANT_A, course_id: COURSE_1, module_id: MOD_1, title: 'Knowledge Check', sort_order: 1, is_required: true, availability_mode: 'immediate' },
      { id: LES_ASSIGN, tenant_id: TENANT_A, course_id: COURSE_1, module_id: MOD_1, title: 'Case Study', sort_order: 2, is_required: true, availability_mode: 'immediate' },
      { id: LES_EVENT, tenant_id: TENANT_A, course_id: COURSE_1, module_id: MOD_1, title: 'Live Webinar', sort_order: 3, is_required: true, availability_mode: 'immediate' },
      { id: LES_OPTIONAL, tenant_id: TENANT_A, course_id: COURSE_1, module_id: MOD_1, title: 'Bonus Reading', sort_order: 4, is_required: false, availability_mode: 'immediate' },
    ],
    lms_assessment: [
      {
        id: ASSESS_QUIZ,
        tenant_id: TENANT_A,
        course_id: COURSE_1,
        lesson_id: LES_QUIZ,
        title: 'Foundations Quiz',
        assessment_type: 'quiz',
        passing_score_percent: 80,
        is_required: true,
        sort_order: 0,
      },
      {
        id: ASSESS_ASSIGN,
        tenant_id: TENANT_A,
        course_id: COURSE_1,
        lesson_id: LES_ASSIGN,
        title: 'Clinical Reflection',
        assessment_type: 'assignment',
        is_required: true,
        sort_order: 0,
      },
    ],
    lms_lesson_block: [
      {
        id: BLK_VIDEO,
        tenant_id: TENANT_A,
        course_id: COURSE_1,
        lesson_id: LES_VIDEO,
        block_type: 'video',
        title: 'Intro Video',
        sort_order: 0,
        content: { source: 'mux', watch_threshold_enabled: true, watch_threshold_percent: 85 },
      },
      {
        id: BLK_QUIZ,
        tenant_id: TENANT_A,
        course_id: COURSE_1,
        lesson_id: LES_QUIZ,
        block_type: 'quiz',
        title: 'Foundations Quiz',
        sort_order: 0,
        assessment_id: ASSESS_QUIZ,
        content: { assessment_type: 'quiz' },
      },
      {
        id: BLK_ASSIGN,
        tenant_id: TENANT_A,
        course_id: COURSE_1,
        lesson_id: LES_ASSIGN,
        block_type: 'assignment',
        title: 'Clinical Reflection',
        sort_order: 0,
        assessment_id: ASSESS_ASSIGN,
        content: { assessment_type: 'assignment' },
      },
      {
        id: BLK_EVENT,
        tenant_id: TENANT_A,
        course_id: COURSE_1,
        lesson_id: LES_EVENT,
        block_type: 'event_webinar',
        title: 'Live Q&A Webinar',
        sort_order: 0,
        content: { event_id: EVENT_1, event_kind: 'event', event_title: 'Live Q&A Webinar' },
      },
    ],
    lms_enrolment: [
      {
        id: ENROL_1,
        tenant_id: TENANT_A,
        course_id: COURSE_1,
        member_id: MEMBER_1,
        status: 'active',
        progress_percent: 0,
        enrolled_at: '2026-12-01T10:00:00Z',
      },
    ],
  });
}

test('deriveCourseCompletionRequirements derives mandatory lessons, thresholds, quizzes, assignments, events, and drip items from Content tab', () => {
  const req = deriveCourseCompletionRequirements({
    modules: [
      {
        id: MOD_1,
        title: 'Week 1',
        availability_mode: 'days_after_enrolment',
        availability_days_after_enrolment: 7,
        lessons: [
          {
            id: LES_VIDEO,
            title: 'Video Lesson',
            is_required: true,
            availability_mode: 'immediate',
            blocks: [
              { id: BLK_VIDEO, block_type: 'video', title: 'Lecture 1', content: { source: 'mux', watch_threshold_enabled: true, watch_threshold_percent: 85 } },
            ],
          },
          {
            id: LES_QUIZ,
            title: 'Quiz Lesson',
            is_required: true,
            availability_mode: 'immediate',
            blocks: [
              { id: BLK_QUIZ, block_type: 'quiz', assessment: { id: ASSESS_QUIZ, title: 'Quiz 1', assessment_type: 'quiz', passing_score_percent: 80, is_required: true, questions: [] } },
            ],
          },
          {
            id: LES_ASSIGN,
            title: 'Assignment Lesson',
            is_required: true,
            availability_mode: 'immediate',
            blocks: [
              { id: BLK_ASSIGN, block_type: 'assignment', assessment: { id: ASSESS_ASSIGN, title: 'Essay', assessment_type: 'assignment', is_required: true, questions: [] } },
            ],
          },
          {
            id: LES_EVENT,
            title: 'Webinar Lesson',
            is_required: true,
            availability_mode: 'specific_date',
            availability_date: '2026-12-15T12:00:00Z',
            blocks: [
              { id: BLK_EVENT, block_type: 'event_webinar', content: { event_id: EVENT_1, event_kind: 'event', event_title: 'Live Webinar' } },
            ],
          },
          {
            id: LES_OPTIONAL,
            title: 'Optional Reading',
            is_required: false,
            availability_mode: 'immediate',
            blocks: [],
          },
        ],
      },
    ],
    standalone_lessons: [],
  });

  assert.equal(req.required_lessons.length, 4);
  assert.equal(req.optional_lessons.length, 1);
  assert.equal(req.video_thresholds.length, 1);
  assert.equal(req.video_thresholds[0].threshold_percent, 85);
  assert.equal(req.required_quizzes.length, 1);
  assert.equal(req.required_assignments.length, 1);
  assert.equal(req.linked_events.length, 1);
  assert.equal(req.drip_items.length, 2);
});

test('normalizeCourseCompletionConfig validates CPD points and certificate template progressive-disclosure rules', () => {
  const badCpd = normalizeCourseCompletionConfig({ cpd_enabled: true, cpd_points: 0 });
  assert.ok(badCpd.errors.length > 0);

  const badCert = normalizeCourseCompletionConfig({ certificate_enabled: true, certificate_template_id: null });
  assert.ok(badCert.errors.length > 0);

  const ok = normalizeCourseCompletionConfig({
    cpd_enabled: true,
    cpd_points: 2.5,
    certificate_enabled: true,
    certificate_template_id: TPL_1,
    completion_email_enabled: true,
    drip_notifications_enabled: false,
  });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.cpd_points, 2.5);
  assert.equal(ok.certificate_template_id, TPL_1);
  assert.equal(ok.completion_rules.drip_notifications_enabled, false);
});

test('evaluateEnrolmentCompletion enforces all mandatory criteria, fulfills CPD/certificate/email idempotently, and preserves history on later course edits', async () => {
  const db = buildSeededDb();
  const emailsSent = [];
  const certRenders = [];
  const fakePdf = Buffer.from('%PDF-1.4 fake-lms-cert');

  const deps = {
    sendEmail: async (payload) => {
      emailsSent.push(payload);
      return { success: true, messageId: `msg-${emailsSent.length}` };
    },
    renderAttendeeCertificate: async (_db, payload) => {
      certRenders.push(payload);
      return fakePdf;
    },
  };

  // 1. Partial progress: video below threshold (60% < 85%), quiz passed, assignment pending_marking, event not attended
  db.tables.lms_video_progress.push({
    tenant_id: TENANT_A, enrolment_id: ENROL_1, course_id: COURSE_1, lesson_id: LES_VIDEO,
    lesson_block_id: BLK_VIDEO, member_id: MEMBER_1, watched_percent: 60, threshold_percent: 85, threshold_met: false,
  });
  db.tables.lms_assessment_attempt.push(
    { id: uuid(201), tenant_id: TENANT_A, enrolment_id: ENROL_1, assessment_id: ASSESS_QUIZ, member_id: MEMBER_1, status: 'passed', passed: true },
    { id: uuid(202), tenant_id: TENANT_A, enrolment_id: ENROL_1, assessment_id: ASSESS_ASSIGN, member_id: MEMBER_1, status: 'pending_marking', passed: null },
  );

  const partial = await evaluateEnrolmentCompletion(db, TENANT_A, ENROL_1, { dependencies: deps });
  assert.equal(partial.completed, false);
  assert.equal(partial.progress_percent, 25); // 1 of 4 mandatory lessons complete (quiz only)
  assert.equal(db.tables.lms_course_completion.length, 0);
  assert.equal(db.tables.member_cpd_points_ledger.length, 0);
  assert.equal(emailsSent.length, 0);

  // 2. Meet video threshold and approve manual assignment; still waiting on linked event attendance
  db.tables.lms_video_progress[0].watched_percent = 92;
  db.tables.lms_video_progress[0].threshold_met = true;
  db.tables.lms_assessment_attempt[1].status = 'passed';
  db.tables.lms_assessment_attempt[1].passed = true;

  const waitingEvent = await evaluateEnrolmentCompletion(db, TENANT_A, ENROL_1, { dependencies: deps });
  assert.equal(waitingEvent.completed, false);
  assert.equal(waitingEvent.progress_percent, 75); // 3 of 4 mandatory lessons complete

  // 3. Confirmed Zoom attendance on linked event arrives -> triggers completion & full fulfillment!
  const bookingId = uuid(300);
  db.tables.booking.push({
    id: bookingId, tenant_id: TENANT_A, event_id: EVENT_1, member_id: MEMBER_1,
    attendee_email: 'ada@example.test', status: 'confirmed', checked_in_at: null,
  });
  db.tables.attendance_current_outcome.push({
    tenant_id: TENANT_A, booking_type: 'booking', booking_id: bookingId, provider: 'zoom', status: 'attended',
  });

  const syncRes = await syncLmsAttendanceForEvent(db, {
    tenantId: TENANT_A,
    eventId: EVENT_1,
    eventKind: 'event',
    attendedBookings: [{ bookingId, bookingType: 'booking', memberId: MEMBER_1, source: 'zoom' }],
    dependencies: deps,
  });
  assert.equal(syncRes.linkedBlocks, 1);
  assert.equal(syncRes.matchedEnrolments, 1);
  assert.equal(syncRes.completionsTriggered, 1);

  // Verify completion + CPD + certificate + email with PDF attachment
  assert.equal(db.tables.lms_course_completion.length, 1);
  const comp = db.tables.lms_course_completion[0];
  assert.equal(comp.cpd_award_status, 'awarded');
  assert.equal(comp.cpd_points_awarded, 3.5);
  assert.equal(comp.certificate_status, 'issued');
  assert.equal(comp.completion_email_status, 'sent');
  assert.equal(db.tables.member_cpd_points_ledger.length, 1);
  assert.equal(db.tables.member_cpd_points_ledger[0].entry_kind, 'lms_course_completion');
  assert.equal(db.tables.member_cpd_points_ledger[0].points_value, 3.5);
  assert.equal(db.tables.issued_cpd_certificate.length, 1);
  assert.equal(certRenders.length, 1);
  assert.equal(emailsSent.length, 1);
  assert.equal(emailsSent[0].to, 'ada@example.test');
  assert.equal(emailsSent[0].attachments?.length, 1);
  assert.equal(db.tables.lms_enrolment[0].status, 'completed');

  // 4. Strict idempotency: re-evaluating & re-fulfilling produces zero duplicates
  const replay = await evaluateEnrolmentCompletion(db, TENANT_A, ENROL_1, { dependencies: deps });
  assert.equal(replay.already_completed, true);
  await fulfillCourseCompletion(db, TENANT_A, comp.id, deps);
  assert.equal(db.tables.lms_course_completion.length, 1);
  assert.equal(db.tables.member_cpd_points_ledger.length, 1);
  assert.equal(db.tables.issued_cpd_certificate.length, 1);
  assert.equal(certRenders.length, 1);
  assert.equal(emailsSent.length, 1);

  // 5. Historical preservation: admin later adds a new mandatory lesson and changes course CPD points to 10
  db.tables.lms_lesson.push({
    id: uuid(39), tenant_id: TENANT_A, course_id: COURSE_1, module_id: MOD_1,
    title: 'Newly Added Mandatory Lesson', sort_order: 5, is_required: true, availability_mode: 'immediate',
  });
  db.tables.lms_course[0].cpd_points = 10;

  const afterEdit = await evaluateEnrolmentCompletion(db, TENANT_A, ENROL_1, { dependencies: deps });
  assert.equal(afterEdit.completed, true);
  assert.equal(afterEdit.already_completed, true);
  assert.equal(db.tables.lms_enrolment[0].status, 'completed');
  assert.equal(db.tables.lms_course_completion[0].cpd_points_awarded, 3.5);
});

test('saveCourseContentTree warns with 409 CONFIRMATION_REQUIRED when editing a published course with active learners', async () => {
  const db = buildSeededDb();
  const payload = {
    sequential_learning: false,
    modules: [
      {
        id: MOD_1,
        title: 'Module 1 Updated',
        availability_mode: 'immediate',
        lessons: [{ id: LES_VIDEO, title: 'Updated Lesson', is_required: true, availability_mode: 'immediate', blocks: [] }],
      },
    ],
    standalone_lessons: [],
  };

  const blocked = await saveCourseContentTree(db, TENANT_A, COURSE_1, payload, { actor_kind: 'tenant_user', actor_id: '1', actor_name: 'Admin' });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.status, 409);
  assert.equal(blocked.code, 'CONFIRMATION_REQUIRED');
  assert.match(blocked.error, /previously earned completions, certificates, and CPD awards remain preserved/i);

  const allowed = await saveCourseContentTree(
    db,
    TENANT_A,
    COURSE_1,
    { ...payload, confirmed: true },
    { actor_kind: 'tenant_user', actor_id: '1', actor_name: 'Admin' }
  );
  assert.equal(allowed.ok, true);
});

test('drip notification cron enforces CRON_SECRET and sends idempotent unlock emails for days_after_enrolment and specific_date items', async () => {
  // Unauthorized check
  const unauthRes = createMockRes();
  await handleLmsDripNotificationsCron(
    { headers: {} },
    unauthRes,
    { cronSecret: 'top-secret' }
  );
  assert.equal(unauthRes.statusCode, 401);

  // Drip time calculation edge cases
  assert.equal(
    computeDripUnlockTime({ availability_mode: 'specific_date', availability_date: '2026-11-01T00:00:00Z' }, '2026-12-01T00:00:00Z'),
    null,
    'specific_date already open before enrolment should not trigger unlock email'
  );
  const daysUnlock = computeDripUnlockTime(
    { availability_mode: 'days_after_enrolment', availability_days_after_enrolment: 7 },
    '2026-12-01T00:00:00Z'
  );
  assert.equal(daysUnlock.toISOString(), '2026-12-08T00:00:00.000Z');

  // Seed a published opted-in course with 1 unlocked days_after_enrolment module, 1 unlocked specific_date lesson, and 1 future lesson
  const db = createInMemoryDb({
    member: [
      { id: MEMBER_1, tenant_id: TENANT_A, first_name: 'Grace', last_name: 'Hopper', email: 'grace@example.test' },
    ],
    lms_course: [
      {
        id: COURSE_1,
        tenant_id: TENANT_A,
        title: 'Drip Course',
        status: 'published',
        completion_rules: { drip_notifications_enabled: true },
      },
    ],
    lms_course_module: [
      {
        id: MOD_1,
        tenant_id: TENANT_A,
        course_id: COURSE_1,
        title: 'Week 2 Module',
        availability_mode: 'days_after_enrolment',
        availability_days_after_enrolment: 7,
      },
    ],
    lms_lesson: [
      {
        id: LES_VIDEO,
        tenant_id: TENANT_A,
        course_id: COURSE_1,
        module_id: MOD_1,
        title: 'December Special Lesson',
        availability_mode: 'specific_date',
        availability_date: '2026-12-09T09:00:00Z',
      },
      {
        id: LES_QUIZ,
        tenant_id: TENANT_A,
        course_id: COURSE_1,
        module_id: MOD_1,
        title: 'Future January Lesson',
        availability_mode: 'specific_date',
        availability_date: '2027-01-05T09:00:00Z',
      },
    ],
    lms_enrolment: [
      {
        id: ENROL_1,
        tenant_id: TENANT_A,
        course_id: COURSE_1,
        member_id: MEMBER_1,
        status: 'active',
        enrolled_at: '2026-12-01T00:00:00Z',
      },
    ],
  });

  const sent = [];
  const deps = {
    db,
    cronSecret: 'top-secret',
    now: new Date('2026-12-10T12:00:00Z'),
    sendEmail: async (msg) => {
      sent.push(msg);
      return { success: true, messageId: `drip-${sent.length}` };
    },
  };

  // First run: sends exactly 2 emails (Week 2 Module + December Special Lesson), skips future lesson
  const res1 = createMockRes();
  await handleLmsDripNotificationsCron(
    { headers: { authorization: 'Bearer top-secret' } },
    res1,
    deps
  );
  assert.equal(res1.statusCode, 200);
  assert.equal(res1.body.sent, 2);
  assert.equal(sent.length, 2);
  assert.equal(db.tables.lms_drip_notification_log.length, 2);
  assert.ok(db.tables.lms_drip_notification_log.every((r) => r.status === 'sent'));

  // Second run: strictly idempotent — 0 new emails sent
  const res2 = createMockRes();
  await handleLmsDripNotificationsCron(
    { headers: { authorization: 'Bearer top-secret' } },
    res2,
    deps
  );
  assert.equal(res2.statusCode, 200);
  assert.equal(res2.body.sent, 0);
  assert.equal(res2.body.skipped, 2);
  assert.equal(sent.length, 2);
});
