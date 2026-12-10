import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.ROLE_ACCESS_OVERLAY_SKIP_PRIME = '1';

const {
  normalizeInlineAssessmentInput,
  shuffleQuestions,
  gradeAssessmentSubmission,
  getLearnerAssessment,
  submitLearnerAssessment,
  listMarkingQueue,
  getMarkingSubmissionDetail,
  gradeManualAttempt,
  createMarkingAttachmentDownloadUrl,
  validateSubmissionAttachments,
} = await import('./lmsAssessmentService.js');

const {
  saveCourseContentTree,
  getCourseWithStructure,
  duplicateCourse,
} = await import('./lmsService.js');

const { handleListMarkingQueue } = await import('../lms/marking/index.js');
const { handleMarkingAttempt } = await import('../lms/marking/[attemptId].js');
const { handleMarkingAttachmentDownload } = await import('../lms/marking/[attemptId]/download.js');
const { shouldUsePrivateUpload } = await import('../storage/signed-upload-url.js');

function createMockRes() {
  return {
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
}

function createInMemoryDb(initial = {}) {
  const tables = {
    lms_tenant_settings: [],
    lms_course: [],
    lms_course_module: [],
    lms_lesson: [],
    lms_lesson_block: [],
    lms_assessment: [],
    lms_assessment_question: [],
    lms_assessment_attempt: [],
    lms_assignment_submission: [],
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
    const orderCols = [];
    let limitN = null;

    const applyFilters = (rows) => rows.filter((row) => filters.every((fn) => fn(row)));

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
      select() { return q; },
      insert(data) { op = 'insert'; payload = data; return q; },
      upsert(data) { op = 'upsert'; payload = data; return q; },
      update(data) { op = 'update'; payload = data; return q; },
      delete() { op = 'delete'; return q; },
      eq(col, val) { filters.push((r) => r[col] === val); return q; },
      neq(col, val) { filters.push((r) => r[col] !== val); return q; },
      in(col, vals) { filters.push((r) => vals.includes(r[col])); return q; },
      is(col, val) { filters.push((r) => (val === null ? r[col] == null : r[col] === val)); return q; },
      order(col, { ascending = true } = {}) { orderCols.push({ col, asc: ascending }); return q; },
      limit(n) { limitN = n; return q; },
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

test('shouldUsePrivateUpload forces private-uploads for lms-submission even when isPrivate is false', () => {
  assert.equal(shouldUsePrivateUpload('lms-submission', false), true);
  assert.equal(shouldUsePrivateUpload('lms-submission', undefined), true);
});

test('normalizeInlineAssessmentInput validates all question types and settings', () => {
  const valid = normalizeInlineAssessmentInput(
    {
      title: 'Safety Check',
      passing_score_percent: 80,
      max_attempts: 3,
      randomize_questions: true,
      show_correct_answers: true,
      is_required: true,
      questions: [
        {
          question_type: 'multiple_choice',
          prompt: 'Which badge is required?',
          options: [
            { id: 'a', label: 'Dosimeter' },
            { id: 'b', label: 'Visitor pass' },
          ],
          correct_answer: 'a',
          points: 2,
          explanation: 'Dosimeters monitor cumulative exposure.',
        },
        {
          question_type: 'multi_select',
          prompt: 'Select all PPE items',
          options: [
            { id: 'x', label: 'Gloves' },
            { id: 'y', label: 'Goggles' },
            { id: 'z', label: 'Sandals' },
          ],
          correct_answer: ['x', 'y'],
          points: 3,
        },
        {
          question_type: 'true_false',
          prompt: 'Lead aprons reduce scatter.',
          correct_answer: 'true',
          points: 1,
        },
        {
          question_type: 'long_text',
          prompt: 'Explain the ALARA principle.',
          points: 5,
        },
        {
          question_type: 'file_upload',
          prompt: 'Upload your signed risk assessment.',
          options: { accepted_file_types: ['.pdf'], max_files: 2 },
          points: 10,
        },
      ],
    },
    { blockType: 'quiz' }
  );

  assert.equal(valid.error, undefined);
  assert.equal(valid.questions.length, 5);
  assert.equal(valid.questions[2].correct_answer, true);
  assert.equal(valid.passing_score_percent, 80);
  assert.equal(valid.max_attempts, 3);
  assert.equal(valid.randomize_questions, true);

  // Invalid pass percent
  const badPass = normalizeInlineAssessmentInput({ title: 'Bad', passing_score_percent: 120 }, { blockType: 'quiz' });
  assert.ok(badPass.error);

  // MCQ missing valid correct_answer
  const badMcq = normalizeInlineAssessmentInput(
    {
      title: 'Bad MCQ',
      questions: [
        {
          question_type: 'multiple_choice',
          prompt: 'Pick one',
          options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }],
          correct_answer: 'missing',
        },
      ],
    },
    { blockType: 'quiz' }
  );
  assert.ok(badMcq.error);
});

test('gradeAssessmentSubmission auto-grades objective questions and routes mixed/assignment items to pending_marking', () => {
  const objectiveQuestions = [
    { id: 'q1', question_type: 'multiple_choice', correct_answer: 'a', points: 2 },
    { id: 'q2', question_type: 'multi_select', correct_answer: ['x', 'y'], points: 3 },
    { id: 'q3', question_type: 'true_false', correct_answer: false, points: 5 },
  ];

  // Passing objective-only quiz (order-independent multi_select)
  const passResult = gradeAssessmentSubmission({
    assessment: { assessment_type: 'quiz', passing_score_percent: 80 },
    questions: objectiveQuestions,
    answers: { q1: 'a', q2: ['y', 'x'], q3: 'false' },
  });
  assert.equal(passResult.status, 'passed');
  assert.equal(passResult.passed, true);
  assert.equal(passResult.auto_score, 10);
  assert.equal(passResult.total_score, 10);
  assert.equal(passResult.score_percent, 100);
  assert.equal(passResult.needs_manual_marking, false);

  // Failing objective-only quiz
  const failResult = gradeAssessmentSubmission({
    assessment: { assessment_type: 'quiz', passing_score_percent: 80 },
    questions: objectiveQuestions,
    answers: { q1: 'a', q2: ['x'], q3: true },
  });
  assert.equal(failResult.status, 'failed');
  assert.equal(failResult.passed, false);
  assert.equal(failResult.auto_score, 2);
  assert.equal(failResult.score_percent, 20);

  // Mixed quiz with written answer -> pending_marking, auto_score preserved
  const mixedResult = gradeAssessmentSubmission({
    assessment: { assessment_type: 'quiz', passing_score_percent: 70 },
    questions: [
      ...objectiveQuestions,
      { id: 'q4', question_type: 'long_text', correct_answer: null, points: 10 },
    ],
    answers: { q1: 'a', q2: ['x', 'y'], q3: false, q4: 'Detailed reflection' },
  });
  assert.equal(mixedResult.status, 'pending_marking');
  assert.equal(mixedResult.passed, null);
  assert.equal(mixedResult.auto_score, 10);
  assert.equal(mixedResult.max_score, 20);
  assert.equal(mixedResult.question_marks.q4.needs_manual_marking, true);
  assert.equal(mixedResult.needs_manual_marking, true);
});

test('saveCourseContentTree persists inline quiz/assignment blocks, hydrates them, and duplicateCourse copies them without attempts', async () => {
  const tenantId = '11111111-1111-4111-8111-111111111111';
  const courseId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const actor = { actor_kind: 'tenant_user', actor_id: 'admin-1', actor_name: 'Admin' };

  const db = createInMemoryDb({
    lms_course: [{ id: courseId, tenant_id: tenantId, title: 'Clinical Course', slug: 'clinical', status: 'draft', sequential_learning: false }],
  });

  const saved = await saveCourseContentTree(
    db,
    tenantId,
    courseId,
    {
      modules: [],
      standalone_lessons: [
        {
          title: 'Lesson 1',
          blocks: [
            {
              block_type: 'quiz',
              title: 'Quick Quiz',
              assessment: {
                title: 'Quick Quiz',
                passing_score_percent: 75,
                max_attempts: 2,
                randomize_questions: true,
                show_correct_answers: true,
                questions: [
                  {
                    question_type: 'true_false',
                    prompt: 'Is hand hygiene mandatory?',
                    correct_answer: true,
                    points: 5,
                  },
                ],
              },
            },
            {
              block_type: 'assignment',
              title: 'Reflection Upload',
              assessment: {
                title: 'Reflection Upload',
                passing_score_percent: 60,
                settings: { instructions: '<p>Upload your PDF</p>', allow_file_upload: true, max_score: 50 },
                questions: [],
              },
            },
          ],
        },
      ],
    },
    actor
  );

  assert.equal(saved.ok, true);
  const blocks = saved.course.standalone_lessons[0].blocks;
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].block_type, 'quiz');
  assert.ok(blocks[0].assessment_id);
  assert.equal(blocks[0].assessment.questions.length, 1);
  assert.equal(blocks[1].block_type, 'assignment');
  assert.equal(blocks[1].assessment.settings.max_score, 50);

  // Add a learner attempt on the original course quiz, then duplicate
  db.tables.lms_assessment_attempt.push({
    id: crypto.randomUUID(),
    tenant_id: tenantId,
    enrolment_id: crypto.randomUUID(),
    assessment_id: blocks[0].assessment_id,
    member_id: crypto.randomUUID(),
    attempt_number: 1,
    status: 'passed',
  });

  const dup = await duplicateCourse(db, tenantId, courseId, actor);
  assert.equal(dup.ok, true);
  const dupBlocks = dup.course.standalone_lessons[0].blocks;
  assert.equal(dupBlocks.length, 2);
  assert.notEqual(dupBlocks[0].assessment_id, blocks[0].assessment_id);
  assert.equal(dupBlocks[0].assessment.questions.length, 1);
  assert.notEqual(dupBlocks[0].assessment.questions[0].id, blocks[0].assessment.questions[0].id);
  // Original attempt was NOT copied
  assert.equal(db.tables.lms_assessment_attempt.length, 1);
});

test('learner fetch strips answer keys, randomises questions, enforces attempt limits, and preserves full attempt history', async () => {
  const tenantId = '11111111-1111-4111-8111-111111111111';
  const courseId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const assessmentId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const enrolmentId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const memberId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const q1 = '10000000-0000-4000-8000-000000000001';
  const q2 = '10000000-0000-4000-8000-000000000002';

  const db = createInMemoryDb({
    lms_course: [{ id: courseId, tenant_id: tenantId, title: 'Course 1' }],
    lms_enrolment: [{ id: enrolmentId, tenant_id: tenantId, course_id: courseId, member_id: memberId, status: 'active' }],
    lms_assessment: [
      {
        id: assessmentId,
        tenant_id: tenantId,
        course_id: courseId,
        title: 'Final Quiz',
        assessment_type: 'quiz',
        passing_score_percent: 100,
        max_attempts: 2,
        randomize_questions: true,
        show_correct_answers: true,
        is_required: true,
      },
    ],
    lms_assessment_question: [
      { id: q1, tenant_id: tenantId, assessment_id: assessmentId, question_type: 'true_false', prompt: 'Q1', options: [{ id: 'true', label: 'True' }, { id: 'false', label: 'False' }], correct_answer: true, points: 1, sort_order: 0, explanation: 'Because Q1 is true.' },
      { id: q2, tenant_id: tenantId, assessment_id: assessmentId, question_type: 'true_false', prompt: 'Q2', options: [{ id: 'true', label: 'True' }, { id: 'false', label: 'False' }], correct_answer: false, points: 1, sort_order: 1, explanation: 'Because Q2 is false.' },
    ],
  });

  // Unenrolled learner is rejected
  const denied = await getLearnerAssessment(db, tenantId, assessmentId, {
    memberId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  });
  assert.equal(denied.ok, false);
  assert.equal(denied.status, 403);

  // Enrolled learner receives questions with answer keys stripped
  const fetched = await getLearnerAssessment(db, tenantId, assessmentId, { memberId });
  assert.equal(fetched.ok, true);
  assert.equal(fetched.questions.length, 2);
  assert.equal(fetched.questions[0].correct_answer, undefined);
  assert.equal(fetched.questions[0].explanation, undefined);
  assert.equal(fetched.attempts_remaining, 2);

  // Shuffle helper produces deterministic permutation when given deterministic randomInt
  const shuffled = shuffleQuestions([{ id: 'a' }, { id: 'b' }, { id: 'c' }], () => 0);
  assert.deepEqual(shuffled.map((x) => x.id), ['b', 'c', 'a']);

  // Attempt 1: fail (50%)
  const att1 = await submitLearnerAssessment(
    db,
    tenantId,
    assessmentId,
    { memberId },
    { answers: { [q1]: true, [q2]: true } }
  );
  assert.equal(att1.ok, true);
  assert.equal(att1.attempt.attempt_number, 1);
  assert.equal(att1.attempt.status, 'failed');
  assert.equal(att1.attempt.score_percent, 50);
  assert.equal(att1.attempts_remaining, 1);

  // Attempt 2: pass (100%)
  const att2 = await submitLearnerAssessment(
    db,
    tenantId,
    assessmentId,
    { memberId },
    { answers: { [q1]: true, [q2]: false } }
  );
  assert.equal(att2.ok, true);
  assert.equal(att2.attempt.attempt_number, 2);
  assert.equal(att2.attempt.status, 'passed');
  assert.equal(att2.attempt.score_percent, 100);
  assert.equal(att2.attempts_remaining, 0);

  // Attempt 3: blocked by max_attempts
  const att3 = await submitLearnerAssessment(
    db,
    tenantId,
    assessmentId,
    { memberId },
    { answers: { [q1]: true, [q2]: false } }
  );
  assert.equal(att3.ok, false);
  assert.equal(att3.status, 409);
  assert.equal(att3.code, 'MAX_ATTEMPTS_REACHED');

  // Both historical attempts are preserved
  assert.equal(db.tables.lms_assessment_attempt.length, 2);
});

test('manual marking endpoints enforce learning.assessments.mark, grade written/file submissions, and issue authorised download links', async () => {
  const tenantId = '11111111-1111-4111-8111-111111111111';
  const courseId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const lessonId = 'abababab-abab-4aba-8aba-abababababab';
  const assessmentId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const enrolmentId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const memberId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const qObj = '20000000-0000-4000-8000-000000000001';
  const qWritten = '20000000-0000-4000-8000-000000000002';
  const qFile = '20000000-0000-4000-8000-000000000003';
  const validPath = `${tenantId}/lms-submissions/${assessmentId}/12345-report.pdf`;

  const db = createInMemoryDb({
    lms_course: [{ id: courseId, tenant_id: tenantId, title: 'Leadership 101' }],
    lms_lesson: [{ id: lessonId, tenant_id: tenantId, course_id: courseId, title: 'Case Study' }],
    lms_enrolment: [{ id: enrolmentId, tenant_id: tenantId, course_id: courseId, member_id: memberId, status: 'active' }],
    member: [{ id: memberId, tenant_id: tenantId, first_name: 'Sam', last_name: 'Patel', email: 'sam@example.org' }],
    lms_assessment: [
      {
        id: assessmentId,
        tenant_id: tenantId,
        course_id: courseId,
        lesson_id: lessonId,
        title: 'Leadership Case Study',
        assessment_type: 'quiz',
        passing_score_percent: 70,
        max_attempts: null,
        show_correct_answers: true,
        is_required: true,
      },
    ],
    lms_assessment_question: [
      { id: qObj, tenant_id: tenantId, assessment_id: assessmentId, question_type: 'true_false', prompt: 'Obj Q', correct_answer: true, points: 2, sort_order: 0 },
      { id: qWritten, tenant_id: tenantId, assessment_id: assessmentId, question_type: 'long_text', prompt: 'Written Q', correct_answer: null, points: 8, sort_order: 1 },
      { id: qFile, tenant_id: tenantId, assessment_id: assessmentId, question_type: 'file_upload', prompt: 'Upload PDF', options: { max_files: 2 }, correct_answer: null, points: 10, sort_order: 2 },
    ],
  });

  // Cross-tenant file path is rejected on submission
  const crossTenantPathCheck = validateSubmissionAttachments(tenantId, [
    { storage_path: '99999999-9999-4999-8999-999999999999/lms-submissions/evil.pdf', bucket: 'private-uploads' },
  ]);
  assert.equal(crossTenantPathCheck.ok, false);

  // Learner submits mixed quiz + protected file upload
  const submitted = await submitLearnerAssessment(
    db,
    tenantId,
    assessmentId,
    { memberId },
    {
      answers: {
        [qObj]: true,
        [qWritten]: 'Here is my leadership reflection.',
        [qFile]: [{ storage_path: validPath, bucket: 'private-uploads', file_name: 'report.pdf', file_size: 4096 }],
      },
    }
  );
  assert.equal(submitted.ok, true);
  assert.equal(submitted.attempt.status, 'pending_marking');
  assert.equal(submitted.attempt.auto_score, 2);
  const attemptId = submitted.attempt.id;

  // Non-marker caller is rejected (403) on marking queue, detail/grade, and download endpoints
  const nonMarkerDeps = {
    db,
    getTenantContext: async () => ({ isAuthenticated: true, tenantId, memberId, roleId: 'role-learner' }),
    hasAdminAccess: async () => false,
    hasFeatureAccess: async () => false,
  };
  const resQueue403 = createMockRes();
  await handleListMarkingQueue({ method: 'GET', query: {} }, resQueue403, nonMarkerDeps);
  assert.equal(resQueue403.statusCode, 403);

  const resGrade403 = createMockRes();
  await handleMarkingAttempt({ method: 'PATCH', query: { attemptId }, body: { decision: 'passed' } }, resGrade403, nonMarkerDeps);
  assert.equal(resGrade403.statusCode, 403);

  const resDl403 = createMockRes();
  await handleMarkingAttachmentDownload(
    { method: 'POST', query: { attemptId }, body: { storage_path: validPath } },
    resDl403,
    { ...nonMarkerDeps, storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: 'https://signed' } }) }) } }
  );
  assert.equal(resDl403.statusCode, 403);

  // Authorised marker lists queue (both tenant-wide and course-scoped)
  const queue = await listMarkingQueue(db, tenantId, { courseId, status: 'pending_marking' });
  assert.equal(queue.ok, true);
  assert.equal(queue.items.length, 1);
  assert.equal(queue.items[0].learner_name, 'Sam Patel');
  assert.equal(queue.items[0].attachment_count, 1);
  assert.equal(queue.counts.pending_marking, 1);

  // Authorised download URL works for owned attachment and blocks unrelated path
  const mockStorage = {
    from(bucket) {
      assert.equal(bucket, 'private-uploads');
      return {
        async createSignedUrl(path, expiry) {
          assert.equal(path, validPath);
          assert.equal(expiry, 300);
          return { data: { signedUrl: 'https://storage.example/signed-report.pdf' }, error: null };
        },
      };
    },
  };
  const dlOk = await createMarkingAttachmentDownloadUrl(db, mockStorage, tenantId, attemptId, validPath);
  assert.equal(dlOk.ok, true);
  assert.equal(dlOk.signedUrl, 'https://storage.example/signed-report.pdf');

  const dlUnrelated = await createMarkingAttachmentDownloadUrl(
    db,
    mockStorage,
    tenantId,
    attemptId,
    `${tenantId}/lms-submissions/${assessmentId}/other-learners-file.pdf`
  );
  assert.equal(dlUnrelated.ok, false);
  assert.equal(dlUnrelated.status, 404);

  // Marker first requests resubmission
  const markerActor = { actor_kind: 'member', actor_id: 'marker-1', actor_name: 'Dr. Marker' };
  const resub = await gradeManualAttempt(
    db,
    tenantId,
    attemptId,
    {
      decision: 'resubmission_requested',
      feedback: 'Please expand your analysis and re-upload.',
      question_marks: {
        [qWritten]: { score: 4, feedback: 'Needs more depth' },
        [qFile]: { score: 5, feedback: 'Missing appendix' },
      },
    },
    markerActor
  );
  assert.equal(resub.ok, true);
  assert.equal(resub.submission.status, 'resubmission_requested');
  assert.equal(resub.submission.passed, false);
  assert.equal(resub.submission.manual_score, 9);
  assert.equal(resub.submission.total_score, 11);
  assert.equal(resub.submission.score_percent, 55);

  // Marker updates to passed
  const approved = await gradeManualAttempt(
    db,
    tenantId,
    attemptId,
    {
      decision: 'passed',
      feedback: 'Excellent work!',
      question_marks: {
        [qWritten]: { score: 7, feedback: 'Clear and thorough' },
        [qFile]: { score: 9, feedback: 'Complete' },
      },
    },
    markerActor
  );
  assert.equal(approved.ok, true);
  assert.equal(approved.submission.status, 'passed');
  assert.equal(approved.submission.passed, true);
  assert.equal(approved.submission.total_score, 18);
  assert.equal(approved.submission.score_percent, 90);
  assert.equal(approved.submission.marked_by_name, 'Dr. Marker');
});
