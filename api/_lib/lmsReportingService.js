/**
 * LMS Overview, Cross-Course Learners Reporting, and CRM Member Learning Service
 *
 * Reads directly from LMS and CPD tables without duplicating CRM records.
 * Uses deterministic ranged pagination for tenant-wide queries so datasets
 * exceeding PostgREST's 1,000-row cap remain accurate.
 */

import { isUuid } from './lmsService.js';

export const LEARNERS_CSV_MAX_ROWS = 5000;
const DEFAULT_BATCH_SIZE = 1000;
const DEFAULT_CHUNK_SIZE = 100;

const MISSING_TABLE_CODES = new Set(['42P01', 'PGRST205']);

export function isMissingTableError(err) {
  return Boolean(err && MISSING_TABLE_CODES.has(err.code));
}

export async function fetchAllRows(buildQuery, batchSize = DEFAULT_BATCH_SIZE) {
  const rows = [];
  let from = 0;
  while (true) {
    const { data, error } = await buildQuery()
      .order('id', { ascending: true })
      .range(from, from + batchSize - 1);
    if (error) throw error;
    const batch = data || [];
    rows.push(...batch);
    if (batch.length < batchSize) break;
    from += batchSize;
  }
  return rows;
}

export async function fetchByIds(ids, buildQuery, chunkSize = DEFAULT_CHUNK_SIZE) {
  const uniqueIds = [...new Set((ids || []).filter(Boolean))];
  if (uniqueIds.length === 0) return [];
  const rows = [];
  for (let i = 0; i < uniqueIds.length; i += chunkSize) {
    const chunk = uniqueIds.slice(i, i + chunkSize);
    const { data, error } = await buildQuery(chunk);
    if (error) throw error;
    if (Array.isArray(data)) rows.push(...data);
  }
  return rows;
}

export function isEligibleMember(member) {
  if (!member) return false;
  if (/^deleted_.*@deleted\.local$/i.test(member.email || '')) return false;
  if (member.deleted_at || member.anonymised_at || member.anonymized_at || member.is_deleted) return false;
  return true;
}

export function formatMemberDisplayName(member, fallback = 'Unknown learner') {
  if (!member) return fallback;
  const full = [member.first_name, member.last_name].filter(Boolean).join(' ').trim();
  return full || member.email || fallback;
}

export function computeEffectiveEnrolmentStatus(enrolment, now = new Date()) {
  if (!enrolment) return 'active';
  const status = enrolment.status || 'active';
  if (status === 'completed' || status === 'cancelled' || status === 'pending_payment' || status === 'expired') {
    return status;
  }
  if (enrolment.expires_at) {
    const exp = new Date(enrolment.expires_at);
    if (!Number.isNaN(exp.getTime()) && exp.getTime() <= now.getTime()) {
      return 'expired';
    }
  }
  return 'active';
}

export function computeCompletionStatus(enrolment, completion = null, now = new Date()) {
  if (completion || enrolment?.status === 'completed') return 'completed';
  const effective = computeEffectiveEnrolmentStatus(enrolment, now);
  if (effective === 'expired' || effective === 'cancelled' || effective === 'pending_payment') {
    return effective;
  }
  const progress = Number(enrolment?.progress_percent || 0);
  if (progress > 0 || enrolment?.started_at) {
    return 'in_progress';
  }
  return 'not_started';
}

function isCountedEnrolment(enrolment) {
  return enrolment && enrolment.status !== 'cancelled' && enrolment.status !== 'pending_payment';
}

function parseIsoDateBoundary(value, endOfDay = false) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.trim())) return null;
  const trimmed = value.trim();
  const dt = new Date(`${trimmed}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

/**
 * Formula-injection-safe CSV cell serializer.
 */
export function escapeCsvCell(value) {
  if (value === null || value === undefined) return '""';
  let str = String(value).replace(/\r?\n/g, ' ');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

export function buildLearnersCsv(rows) {
  const headers = [
    'Learner Name',
    'Learner Email',
    'Organisation',
    'Member Classification',
    'Course',
    'Enrolment Status',
    'Completion Status',
    'Progress %',
    'Enrolled Date (UTC)',
    'Completed Date (UTC)',
    'Source',
    'Assessments Passed',
    'Assessments Pending Marking',
    'CPD Points Awarded',
    'Certificate Status',
    'Certificate Number',
  ];

  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows || []) {
    lines.push([
      row.learner_name,
      row.learner_email || '',
      row.organization_name || '',
      row.classification_name || '',
      row.course_title,
      row.effective_status,
      row.completion_status,
      row.progress_percent,
      row.enrolled_at ? String(row.enrolled_at).slice(0, 10) : '',
      row.completed_at ? String(row.completed_at).slice(0, 10) : '',
      row.source || '',
      row.assessments_passed ?? 0,
      row.assessments_pending_marking ?? 0,
      row.cpd_points_awarded != null ? row.cpd_points_awarded : '',
      row.certificate_status || 'not_applicable',
      row.certificate_number || '',
    ].map(escapeCsvCell).join(','));
  }
  return lines.join('\n');
}

/**
 * Build tenant-scoped LMS Overview statistics, actionable marking queue,
 * and recent learning activity feed.
 */
export async function getLmsOverview(db, tenantId, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const includeMarkingQueue = options.includeMarkingQueue !== false;

  const [courses, enrolments, completions, attempts] = await Promise.all([
    fetchAllRows(() =>
      db
        .from('lms_course')
        .select('id, title, slug, status, category, cpd_points, published_at, updated_at, created_at')
        .eq('tenant_id', tenantId)
    ),
    fetchAllRows(() =>
      db
        .from('lms_enrolment')
        .select('id, course_id, member_id, status, source, progress_percent, enrolled_at, started_at, completed_at, expires_at, updated_at')
        .eq('tenant_id', tenantId)
    ),
    fetchAllRows(() =>
      db
        .from('lms_course_completion')
        .select('id, enrolment_id, course_id, member_id, completed_at, cpd_points_awarded, cpd_award_status, certificate_status, certificate_number')
        .eq('tenant_id', tenantId)
    ),
    fetchAllRows(() =>
      db
        .from('lms_assessment_attempt')
        .select('id, enrolment_id, assessment_id, member_id, attempt_number, status, total_score, max_score, score_percent, passed, submitted_at, marked_at, marked_by_name, answers, updated_at')
        .eq('tenant_id', tenantId)
    ),
  ]);

  const courseById = new Map(courses.map((c) => [c.id, c]));
  const completionByEnrolmentId = new Map(completions.map((c) => [c.enrolment_id, c]));

  // Stats
  const publishedCourses = courses.filter((c) => c.status === 'published').length;
  const draftCourses = courses.filter((c) => c.status === 'draft').length;
  const archivedCourses = courses.filter((c) => c.status === 'archived').length;

  const countedEnrolments = enrolments.filter(isCountedEnrolment);
  let completedEnrolments = 0;
  let inProgressEnrolments = 0;
  let notStartedEnrolments = 0;
  let expiredEnrolments = 0;

  for (const e of countedEnrolments) {
    const cStatus = computeCompletionStatus(e, completionByEnrolmentId.get(e.id), now);
    if (cStatus === 'completed') completedEnrolments += 1;
    else if (cStatus === 'in_progress') inProgressEnrolments += 1;
    else if (cStatus === 'not_started') notStartedEnrolments += 1;
    else if (cStatus === 'expired') expiredEnrolments += 1;
  }

  const activeInProgressTotal = inProgressEnrolments + notStartedEnrolments;
  const totalEnrolments = countedEnrolments.length;
  const completionRatePercent = totalEnrolments > 0
    ? Math.round((completedEnrolments / totalEnrolments) * 1000) / 10
    : 0;

  const cpdPointsAwardedTotal = Math.round(
    completions.reduce((sum, c) => sum + (Number(c.cpd_points_awarded) || 0), 0) * 100
  ) / 100;

  const pendingAttempts = attempts
    .filter((a) => a.status === 'pending_marking' || a.status === 'submitted')
    .sort((a, b) => new Date(b.submitted_at || b.updated_at || 0) - new Date(a.submitted_at || a.updated_at || 0));

  const resubmissionCount = attempts.filter((a) => a.status === 'resubmission_requested').length;

  // Gather referenced assessment & member IDs for pending queue and recent activity
  const topPending = includeMarkingQueue ? pendingAttempts.slice(0, 10) : [];

  const recentCandidates = [];
  for (const e of countedEnrolments) {
    recentCandidates.push({
      id: `enrolment:${e.id}`,
      type: 'enrolment',
      occurred_at: e.enrolled_at,
      member_id: e.member_id,
      course_id: e.course_id,
      enrolment_id: e.id,
      status: computeCompletionStatus(e, completionByEnrolmentId.get(e.id), now),
      progress_percent: Number(e.progress_percent || 0),
      source: e.source,
    });
  }
  for (const c of completions) {
    recentCandidates.push({
      id: `completion:${c.id}`,
      type: 'completion',
      occurred_at: c.completed_at,
      member_id: c.member_id,
      course_id: c.course_id,
      enrolment_id: c.enrolment_id,
      completion_id: c.id,
      cpd_points_awarded: c.cpd_points_awarded != null ? Number(c.cpd_points_awarded) : null,
      certificate_status: c.certificate_status || 'not_applicable',
    });
  }
  for (const a of attempts) {
    if (a.status === 'in_progress') continue;
    const isMarked = ['passed', 'failed', 'resubmission_requested'].includes(a.status) && a.marked_at;
    recentCandidates.push({
      id: `attempt:${a.id}`,
      type: isMarked ? 'assessment_marked' : 'assessment_submitted',
      occurred_at: isMarked ? a.marked_at : (a.submitted_at || a.updated_at),
      member_id: a.member_id,
      enrolment_id: a.enrolment_id,
      assessment_id: a.assessment_id,
      attempt_id: a.id,
      status: a.status,
      score_percent: a.score_percent != null ? Number(a.score_percent) : null,
      marked_by_name: a.marked_by_name || null,
    });
  }

  recentCandidates.sort((a, b) => new Date(b.occurred_at || 0) - new Date(a.occurred_at || 0));
  const recentTop = recentCandidates.slice(0, 15);

  const neededMemberIds = [
    ...topPending.map((a) => a.member_id),
    ...recentTop.map((r) => r.member_id),
  ];
  const neededAssessmentIds = [
    ...topPending.map((a) => a.assessment_id),
    ...recentTop.map((r) => r.assessment_id),
  ];

  const [members, assessments] = await Promise.all([
    fetchByIds(neededMemberIds, (chunk) =>
      db
        .from('member')
        .select('id, first_name, last_name, email')
        .eq('tenant_id', tenantId)
        .in('id', chunk)
    ),
    fetchByIds(neededAssessmentIds, (chunk) =>
      db
        .from('lms_assessment')
        .select('id, course_id, lesson_id, title, assessment_type')
        .eq('tenant_id', tenantId)
        .in('id', chunk)
    ),
  ]);

  const memberById = new Map(members.map((m) => [m.id, m]));
  const assessmentById = new Map(assessments.map((a) => [a.id, a]));

  const neededLessonIds = assessments.map((a) => a.lesson_id).filter(Boolean);
  const lessons = await fetchByIds(neededLessonIds, (chunk) =>
    db
      .from('lms_lesson')
      .select('id, title')
      .eq('tenant_id', tenantId)
      .in('id', chunk)
  );
  const lessonById = new Map(lessons.map((l) => [l.id, l]));

  const pendingMarking = topPending.map((a) => {
    const assessment = assessmentById.get(a.assessment_id);
    const course = assessment ? courseById.get(assessment.course_id) : null;
    const lesson = assessment?.lesson_id ? lessonById.get(assessment.lesson_id) : null;
    const member = memberById.get(a.member_id);
    const attachmentCount = Array.isArray(a.answers?.attachments)
      ? a.answers.attachments.length
      : 0;
    return {
      attempt_id: a.id,
      enrolment_id: a.enrolment_id,
      assessment_id: a.assessment_id,
      assessment_title: assessment?.title || 'Assessment',
      assessment_type: assessment?.assessment_type || 'quiz',
      course_id: assessment?.course_id || null,
      course_title: course?.title || 'Course',
      lesson_title: lesson?.title || null,
      member_id: a.member_id,
      learner_name: formatMemberDisplayName(member),
      learner_email: member?.email || null,
      attempt_number: a.attempt_number,
      status: a.status,
      submitted_at: a.submitted_at,
      attachment_count: attachmentCount,
    };
  });

  const recentActivity = recentTop.map((item) => {
    const member = memberById.get(item.member_id);
    const assessment = item.assessment_id ? assessmentById.get(item.assessment_id) : null;
    const courseId = item.course_id || assessment?.course_id || null;
    const course = courseId ? courseById.get(courseId) : null;
    return {
      ...item,
      course_id: courseId,
      course_title: course?.title || 'Course',
      assessment_title: assessment?.title || null,
      learner_name: formatMemberDisplayName(member),
      learner_email: member?.email || null,
    };
  });

  return {
    stats: {
      total_courses: courses.length,
      published_courses: publishedCourses,
      draft_courses: draftCourses,
      archived_courses: archivedCourses,
      total_enrolments: totalEnrolments,
      in_progress_enrolments: activeInProgressTotal,
      started_enrolments: inProgressEnrolments,
      not_started_enrolments: notStartedEnrolments,
      completed_enrolments: completedEnrolments,
      expired_enrolments: expiredEnrolments,
      completion_rate_percent: completionRatePercent,
      pending_marking_count: pendingAttempts.length,
      resubmission_requested_count: resubmissionCount,
      cpd_points_awarded_total: cpdPointsAwardedTotal,
    },
    can_mark_assessments: includeMarkingQueue,
    pending_marking: pendingMarking,
    recent_activity: recentActivity,
  };
}

/**
 * Cross-course Learners directory with search, filters, pagination, and CSV export support.
 */
export async function listLmsLearners(db, tenantId, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const search = typeof options.search === 'string' ? options.search.trim().toLowerCase() : '';
  const courseId = isUuid(options.courseId) ? options.courseId : null;
  const organizationId = isUuid(options.organizationId) ? options.organizationId : null;
  const roleId = options.roleId === 'non_member'
    ? 'non_member'
    : isUuid(options.roleId)
      ? options.roleId
      : null;
  const statusFilter = typeof options.status === 'string' ? options.status.trim().toLowerCase() : 'all';
  const enrolledFrom = parseIsoDateBoundary(options.enrolledFrom, false);
  const enrolledTo = parseIsoDateBoundary(options.enrolledTo, true);
  const page = Math.max(1, Number.parseInt(String(options.page || '1'), 10) || 1);
  const pageSize = Math.min(100, Math.max(1, Number.parseInt(String(options.pageSize || '25'), 10) || 25));
  const includeOptions = Boolean(options.includeOptions);
  const exportMode = Boolean(options.exportMode);

  const [courses, enrolments, completions, attempts] = await Promise.all([
    fetchAllRows(() =>
      db
        .from('lms_course')
        .select('id, title, status, slug, category')
        .eq('tenant_id', tenantId)
    ),
    fetchAllRows(() => {
      let q = db
        .from('lms_enrolment')
        .select('id, course_id, member_id, status, source, progress_percent, enrolled_at, started_at, completed_at, expires_at, updated_at')
        .eq('tenant_id', tenantId);
      if (courseId) q = q.eq('course_id', courseId);
      return q;
    }),
    fetchAllRows(() => {
      let q = db
        .from('lms_course_completion')
        .select('id, enrolment_id, course_id, member_id, completed_at, cpd_points_awarded, cpd_award_status, certificate_status, certificate_number, certificate_issued_at')
        .eq('tenant_id', tenantId);
      if (courseId) q = q.eq('course_id', courseId);
      return q;
    }),
    fetchAllRows(() =>
      db
        .from('lms_assessment_attempt')
        .select('id, enrolment_id, assessment_id, status, score_percent, passed, submitted_at, marked_at')
        .eq('tenant_id', tenantId)
    ),
  ]);

  const courseById = new Map(courses.map((c) => [c.id, c]));
  const completionByEnrolmentId = new Map(completions.map((c) => [c.enrolment_id, c]));

  const attemptsByEnrolmentId = new Map();
  for (const a of attempts) {
    if (!attemptsByEnrolmentId.has(a.enrolment_id)) {
      attemptsByEnrolmentId.set(a.enrolment_id, []);
    }
    attemptsByEnrolmentId.get(a.enrolment_id).push(a);
  }

  const memberIds = enrolments.map((e) => e.member_id);
  const members = await fetchByIds(memberIds, (chunk) =>
    db
      .from('member')
      .select('id, first_name, last_name, email, organization_id, role_id')
      .eq('tenant_id', tenantId)
      .in('id', chunk)
  );
  const memberById = new Map(members.map((m) => [m.id, m]));

  const orgIds = members.map((m) => m.organization_id).filter(Boolean);
  const roleIds = members.map((m) => m.role_id).filter(Boolean);

  const [orgs, roles] = await Promise.all([
    includeOptions
      ? fetchAllRows(() => db.from('organization').select('id, name').eq('tenant_id', tenantId))
      : fetchByIds(orgIds, (chunk) =>
          db.from('organization').select('id, name').eq('tenant_id', tenantId).in('id', chunk)
        ),
    includeOptions
      ? fetchAllRows(() => db.from('role').select('id, name, display_name').eq('tenant_id', tenantId))
      : fetchByIds(roleIds, (chunk) =>
          db.from('role').select('id, name, display_name').eq('tenant_id', tenantId).in('id', chunk)
        ),
  ]);

  const orgById = new Map(orgs.map((o) => [o.id, o]));
  const roleById = new Map(roles.map((r) => [r.id, r]));

  const enriched = [];
  for (const e of enrolments) {
    if (e.status === 'pending_payment') continue;
    const member = memberById.get(e.member_id);
    if (member && !isEligibleMember(member)) continue;

    const course = courseById.get(e.course_id);
    const completion = completionByEnrolmentId.get(e.id) || null;
    const org = member?.organization_id ? orgById.get(member.organization_id) : null;
    const role = member?.role_id ? roleById.get(member.role_id) : null;

    const effectiveStatus = computeEffectiveEnrolmentStatus(e, now);
    const completionStatus = computeCompletionStatus(e, completion, now);

    // Filters
    if (organizationId && member?.organization_id !== organizationId) continue;
    if (roleId === 'non_member' && member?.role_id) continue;
    if (roleId && roleId !== 'non_member' && member?.role_id !== roleId) continue;

    if (statusFilter && statusFilter !== 'all') {
      if (statusFilter === 'active') {
        if (!['in_progress', 'not_started'].includes(completionStatus)) continue;
      } else if (completionStatus !== statusFilter) {
        continue;
      }
    }

    if (enrolledFrom || enrolledTo) {
      const enrolledDt = e.enrolled_at ? new Date(e.enrolled_at) : null;
      if (!enrolledDt || Number.isNaN(enrolledDt.getTime())) continue;
      if (enrolledFrom && enrolledDt < enrolledFrom) continue;
      if (enrolledTo && enrolledDt > enrolledTo) continue;
    }

    const learnerName = formatMemberDisplayName(member);
    const learnerEmail = member?.email || null;
    const organizationName = org?.name || null;
    const classificationName = role ? (role.display_name || role.name) : (member ? 'Non-member' : null);
    const courseTitle = course?.title || 'Untitled Course';

    if (search) {
      const haystack = [learnerName, learnerEmail, organizationName, classificationName, courseTitle]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(search)) continue;
    }

    const enrolmentAttempts = (attemptsByEnrolmentId.get(e.id) || [])
      .filter((a) => a.status !== 'in_progress')
      .sort((a, b) => new Date(b.submitted_at || 0) - new Date(a.submitted_at || 0));

    const passedAssessments = new Set(
      enrolmentAttempts.filter((a) => a.status === 'passed').map((a) => a.assessment_id)
    ).size;
    const pendingMarkingAttempts = enrolmentAttempts.filter(
      (a) => a.status === 'pending_marking' || a.status === 'submitted'
    );
    const latestPending = pendingMarkingAttempts[0] || null;
    const latestAttempt = enrolmentAttempts[0] || null;

    enriched.push({
      enrolment_id: e.id,
      member_id: e.member_id,
      learner_name: learnerName,
      learner_email: learnerEmail,
      organization_id: member?.organization_id || null,
      organization_name: organizationName,
      role_id: member?.role_id || null,
      classification_name: classificationName,
      course_id: e.course_id,
      course_title: courseTitle,
      course_status: course?.status || 'draft',
      status: e.status,
      effective_status: effectiveStatus,
      completion_status: completionStatus,
      progress_percent: completionStatus === 'completed' ? 100 : Math.round(Number(e.progress_percent || 0)),
      enrolled_at: e.enrolled_at,
      started_at: e.started_at,
      completed_at: completion?.completed_at || e.completed_at || null,
      expires_at: e.expires_at,
      source: e.source,
      completion_id: completion?.id || null,
      cpd_points_awarded: completion?.cpd_points_awarded != null ? Number(completion.cpd_points_awarded) : null,
      cpd_award_status: completion?.cpd_award_status || 'not_applicable',
      certificate_status: completion?.certificate_status || 'not_applicable',
      certificate_number: completion?.certificate_number || null,
      certificate_issued_at: completion?.certificate_issued_at || null,
      assessments_attempted: enrolmentAttempts.length,
      assessments_passed: passedAssessments,
      assessments_pending_marking: pendingMarkingAttempts.length,
      pending_attempt_id: latestPending?.id || null,
      latest_attempt_status: latestAttempt?.status || null,
    });
  }

  enriched.sort((a, b) => {
    const dtDiff = new Date(b.enrolled_at || 0) - new Date(a.enrolled_at || 0);
    if (dtDiff !== 0) return dtDiff;
    return a.learner_name.localeCompare(b.learner_name);
  });

  const total = enriched.length;
  const completedCount = enriched.filter((r) => r.completion_status === 'completed').length;
  const inProgressCount = enriched.filter((r) =>
    r.completion_status === 'in_progress' || r.completion_status === 'not_started'
  ).length;
  const pendingMarkingCount = enriched.reduce((sum, r) => sum + (r.assessments_pending_marking || 0), 0);

  if (exportMode) {
    const bounded = enriched.slice(0, LEARNERS_CSV_MAX_ROWS);
    return {
      rows: bounded,
      total,
      truncated: total > LEARNERS_CSV_MAX_ROWS,
      maxRows: LEARNERS_CSV_MAX_ROWS,
    };
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * pageSize;
  const items = enriched.slice(start, start + pageSize);

  const response = {
    items,
    pagination: {
      page: safePage,
      pageSize,
      total,
      totalPages,
    },
    summary: {
      total,
      completed: completedCount,
      in_progress: inProgressCount,
      pending_marking: pendingMarkingCount,
    },
  };

  if (includeOptions) {
    response.options = {
      courses: courses
        .slice()
        .sort((a, b) => (a.title || '').localeCompare(b.title || ''))
        .map((c) => ({ id: c.id, title: c.title, status: c.status })),
      organizations: orgs
        .slice()
        .sort((a, b) => (a.name || '').localeCompare(b.name || ''))
        .map((o) => ({ id: o.id, name: o.name })),
      classifications: roles
        .slice()
        .sort((a, b) => (a.display_name || a.name || '').localeCompare(b.display_name || b.name || ''))
        .map((r) => ({ id: r.id, name: r.display_name || r.name })),
    };
  }

  return response;
}

/**
 * Detailed learner progress and assessment drill-down for a single enrolment.
 */
export async function getLmsLearnerEnrolmentDetail(db, tenantId, enrolmentId, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();

  const { data: enrolment, error: enrolmentErr } = await db
    .from('lms_enrolment')
    .select('id, tenant_id, course_id, member_id, status, source, progress_percent, enrolled_at, started_at, completed_at, expires_at, amount_paid, currency, accounting_invoice_number, prerequisite_override, prerequisite_override_reason')
    .eq('tenant_id', tenantId)
    .eq('id', enrolmentId)
    .maybeSingle();

  if (enrolmentErr) throw enrolmentErr;
  if (!enrolment) return null;

  const [courseRes, memberRes, completionRes, modulesRes, lessonsRes, progressRes, assessmentsRes, attemptsRes] = await Promise.all([
    db
      .from('lms_course')
      .select('id, title, slug, status, category, cpd_points')
      .eq('tenant_id', tenantId)
      .eq('id', enrolment.course_id)
      .maybeSingle(),
    db
      .from('member')
      .select('id, first_name, last_name, email, organization_id, role_id')
      .eq('tenant_id', tenantId)
      .eq('id', enrolment.member_id)
      .maybeSingle(),
    db
      .from('lms_course_completion')
      .select('id, completed_at, completion_method, cpd_points_awarded, cpd_award_status, cpd_record_id, certificate_status, certificate_number, certificate_issued_at')
      .eq('tenant_id', tenantId)
      .eq('enrolment_id', enrolment.id)
      .maybeSingle(),
    db
      .from('lms_course_module')
      .select('id, title, sort_order')
      .eq('tenant_id', tenantId)
      .eq('course_id', enrolment.course_id)
      .order('sort_order', { ascending: true }),
    db
      .from('lms_lesson')
      .select('id, module_id, title, sort_order, is_required')
      .eq('tenant_id', tenantId)
      .eq('course_id', enrolment.course_id)
      .order('sort_order', { ascending: true }),
    db
      .from('lms_lesson_progress')
      .select('lesson_id, status, started_at, completed_at, last_accessed_at, completion_source')
      .eq('tenant_id', tenantId)
      .eq('enrolment_id', enrolment.id),
    db
      .from('lms_assessment')
      .select('id, lesson_id, title, assessment_type, passing_score_percent, is_required, sort_order')
      .eq('tenant_id', tenantId)
      .eq('course_id', enrolment.course_id)
      .order('sort_order', { ascending: true }),
    db
      .from('lms_assessment_attempt')
      .select('id, assessment_id, attempt_number, status, auto_score, manual_score, total_score, max_score, score_percent, passed, feedback, marked_by_name, marked_at, started_at, submitted_at')
      .eq('tenant_id', tenantId)
      .eq('enrolment_id', enrolment.id)
      .order('submitted_at', { ascending: false }),
  ]);

  if (courseRes.error) throw courseRes.error;
  if (memberRes.error) throw memberRes.error;
  if (completionRes.error) throw completionRes.error;
  if (modulesRes.error) throw modulesRes.error;
  if (lessonsRes.error) throw lessonsRes.error;
  if (progressRes.error) throw progressRes.error;
  if (assessmentsRes.error) throw assessmentsRes.error;
  if (attemptsRes.error) throw attemptsRes.error;

  const member = memberRes.data || null;
  let organizationName = null;
  let classificationName = member ? 'Non-member' : null;

  if (member?.organization_id) {
    const { data: org } = await db
      .from('organization')
      .select('id, name')
      .eq('tenant_id', tenantId)
      .eq('id', member.organization_id)
      .maybeSingle();
    organizationName = org?.name || null;
  }
  if (member?.role_id) {
    const { data: role } = await db
      .from('role')
      .select('id, name, display_name')
      .eq('tenant_id', tenantId)
      .eq('id', member.role_id)
      .maybeSingle();
    if (role) classificationName = role.display_name || role.name;
  }

  const moduleById = new Map((modulesRes.data || []).map((m) => [m.id, m]));
  const progressByLessonId = new Map((progressRes.data || []).map((p) => [p.lesson_id, p]));
  const assessmentById = new Map((assessmentsRes.data || []).map((a) => [a.id, a]));

  const lessons = (lessonsRes.data || []).map((lesson) => {
    const prog = progressByLessonId.get(lesson.id);
    const mod = lesson.module_id ? moduleById.get(lesson.module_id) : null;
    return {
      lesson_id: lesson.id,
      title: lesson.title,
      module_title: mod?.title || null,
      is_required: lesson.is_required !== false,
      status: prog?.status || 'not_started',
      started_at: prog?.started_at || null,
      completed_at: prog?.completed_at || null,
      last_accessed_at: prog?.last_accessed_at || null,
    };
  });

  const attempts = (attemptsRes.data || []).map((attempt) => {
    const assessment = assessmentById.get(attempt.assessment_id);
    return {
      attempt_id: attempt.id,
      assessment_id: attempt.assessment_id,
      assessment_title: assessment?.title || 'Assessment',
      assessment_type: assessment?.assessment_type || 'quiz',
      passing_score_percent: assessment?.passing_score_percent != null ? Number(assessment.passing_score_percent) : null,
      attempt_number: attempt.attempt_number,
      status: attempt.status,
      total_score: attempt.total_score != null ? Number(attempt.total_score) : null,
      max_score: attempt.max_score != null ? Number(attempt.max_score) : null,
      score_percent: attempt.score_percent != null ? Number(attempt.score_percent) : null,
      passed: attempt.passed,
      feedback: attempt.feedback || null,
      marked_by_name: attempt.marked_by_name || null,
      marked_at: attempt.marked_at || null,
      submitted_at: attempt.submitted_at || null,
    };
  });

  const completion = completionRes.data || null;
  const completionStatus = computeCompletionStatus(enrolment, completion, now);

  return {
    enrolment: {
      enrolment_id: enrolment.id,
      status: enrolment.status,
      effective_status: computeEffectiveEnrolmentStatus(enrolment, now),
      completion_status: completionStatus,
      progress_percent: completionStatus === 'completed' ? 100 : Math.round(Number(enrolment.progress_percent || 0)),
      source: enrolment.source,
      enrolled_at: enrolment.enrolled_at,
      started_at: enrolment.started_at,
      completed_at: completion?.completed_at || enrolment.completed_at || null,
      expires_at: enrolment.expires_at,
      amount_paid: enrolment.amount_paid != null ? Number(enrolment.amount_paid) : null,
      currency: enrolment.currency || null,
      accounting_invoice_number: enrolment.accounting_invoice_number || null,
      prerequisite_override: Boolean(enrolment.prerequisite_override),
      prerequisite_override_reason: enrolment.prerequisite_override_reason || null,
    },
    learner: {
      member_id: enrolment.member_id,
      name: formatMemberDisplayName(member),
      email: member?.email || null,
      organization_id: member?.organization_id || null,
      organization_name: organizationName,
      classification_name: classificationName,
    },
    course: courseRes.data
      ? {
          id: courseRes.data.id,
          title: courseRes.data.title,
          slug: courseRes.data.slug,
          status: courseRes.data.status,
          category: courseRes.data.category || null,
          cpd_points: courseRes.data.cpd_points != null ? Number(courseRes.data.cpd_points) : null,
        }
      : null,
    completion: completion
      ? {
          id: completion.id,
          completed_at: completion.completed_at,
          completion_method: completion.completion_method,
          cpd_points_awarded: completion.cpd_points_awarded != null ? Number(completion.cpd_points_awarded) : null,
          cpd_award_status: completion.cpd_award_status || 'not_applicable',
          cpd_record_id: completion.cpd_record_id || null,
          certificate_status: completion.certificate_status || 'not_applicable',
          certificate_number: completion.certificate_number || null,
          certificate_issued_at: completion.certificate_issued_at || null,
          certificate_download_url: completion.certificate_status === 'issued'
            ? `/api/lms/completions/${encodeURIComponent(completion.id)}/certificate`
            : null,
        }
      : null,
    lessons,
    assessments: attempts,
  };
}

/**
 * Individual Member CRM Learning History — reads directly from LMS and CPD tables
 * without creating duplicate CRM records.
 */
export async function getMemberLearningSummary(db, tenantId, memberId, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();

  let enrolments = [];
  let completions = [];
  let attempts = [];

  try {
    const [enrolRes, compRes, attRes] = await Promise.all([
      db
        .from('lms_enrolment')
        .select('id, course_id, member_id, status, source, progress_percent, enrolled_at, started_at, completed_at, expires_at, amount_paid, currency')
        .eq('tenant_id', tenantId)
        .eq('member_id', memberId)
        .order('enrolled_at', { ascending: false }),
      db
        .from('lms_course_completion')
        .select('id, enrolment_id, course_id, member_id, completed_at, completion_method, cpd_points_awarded, cpd_award_status, cpd_record_id, certificate_status, certificate_number, certificate_issued_at')
        .eq('tenant_id', tenantId)
        .eq('member_id', memberId)
        .order('completed_at', { ascending: false }),
      db
        .from('lms_assessment_attempt')
        .select('id, enrolment_id, assessment_id, member_id, attempt_number, status, total_score, max_score, score_percent, passed, feedback, marked_by_name, marked_at, submitted_at, created_at')
        .eq('tenant_id', tenantId)
        .eq('member_id', memberId)
        .order('submitted_at', { ascending: false }),
    ]);

    if (enrolRes.error) throw enrolRes.error;
    if (compRes.error) throw compRes.error;
    if (attRes.error) throw attRes.error;

    enrolments = enrolRes.data || [];
    completions = compRes.data || [];
    attempts = attRes.data || [];
  } catch (err) {
    if (isMissingTableError(err)) {
      return {
        available: false,
        summary: {
          total_enrolments: 0,
          in_progress_count: 0,
          completed_count: 0,
          pending_marking_count: 0,
          total_cpd_points: 0,
          certificates_count: 0,
        },
        enrolments: [],
        activity: [],
      };
    }
    throw err;
  }

  const courseIds = [
    ...enrolments.map((e) => e.course_id),
    ...completions.map((c) => c.course_id),
  ];
  const assessmentIds = attempts.map((a) => a.assessment_id);
  const completionIds = completions.map((c) => c.id);

  const [courses, assessments, cpdEntries] = await Promise.all([
    fetchByIds(courseIds, (chunk) =>
      db
        .from('lms_course')
        .select('id, title, slug, status, category, cpd_points')
        .eq('tenant_id', tenantId)
        .in('id', chunk)
    ),
    fetchByIds(assessmentIds, (chunk) =>
      db
        .from('lms_assessment')
        .select('id, course_id, title, assessment_type, passing_score_percent')
        .eq('tenant_id', tenantId)
        .in('id', chunk)
    ),
    (async () => {
      if (completionIds.length === 0) return [];
      try {
        return await fetchByIds(completionIds, (chunk) =>
          db
            .from('member_cpd_points_ledger')
            .select('id, lms_completion_id, points_value, activity_date, activity_title')
            .eq('tenant_id', tenantId)
            .eq('member_id', memberId)
            .in('lms_completion_id', chunk)
        );
      } catch (err) {
        if (isMissingTableError(err) || err?.code === '42703') return [];
        throw err;
      }
    })(),
  ]);

  const courseById = new Map(courses.map((c) => [c.id, c]));
  const assessmentById = new Map(assessments.map((a) => [a.id, a]));
  const completionByEnrolmentId = new Map(completions.map((c) => [c.enrolment_id, c]));
  const cpdByCompletionId = new Map(cpdEntries.map((c) => [c.lms_completion_id, c]));

  const attemptsByEnrolmentId = new Map();
  for (const a of attempts) {
    if (a.status === 'in_progress') continue;
    if (!attemptsByEnrolmentId.has(a.enrolment_id)) {
      attemptsByEnrolmentId.set(a.enrolment_id, []);
    }
    const assessment = assessmentById.get(a.assessment_id);
    attemptsByEnrolmentId.get(a.enrolment_id).push({
      attempt_id: a.id,
      assessment_id: a.assessment_id,
      assessment_title: assessment?.title || 'Assessment',
      assessment_type: assessment?.assessment_type || 'quiz',
      attempt_number: a.attempt_number,
      status: a.status,
      total_score: a.total_score != null ? Number(a.total_score) : null,
      max_score: a.max_score != null ? Number(a.max_score) : null,
      score_percent: a.score_percent != null ? Number(a.score_percent) : null,
      passed: a.passed,
      feedback: a.feedback || null,
      marked_by_name: a.marked_by_name || null,
      marked_at: a.marked_at || null,
      submitted_at: a.submitted_at || a.created_at || null,
    });
  }

  const enrolmentItems = [];
  const activity = [];

  for (const e of enrolments) {
    if (e.status === 'pending_payment') continue;
    const course = courseById.get(e.course_id);
    const courseTitle = course?.title || 'Course';
    const completion = completionByEnrolmentId.get(e.id) || null;
    const cpdEntry = completion ? cpdByCompletionId.get(completion.id) || null : null;
    const effectiveStatus = computeEffectiveEnrolmentStatus(e, now);
    const completionStatus = computeCompletionStatus(e, completion, now);
    const enrolmentAssessments = attemptsByEnrolmentId.get(e.id) || [];

    const cpdPoints = cpdEntry?.points_value != null
      ? Number(cpdEntry.points_value)
      : completion?.cpd_points_awarded != null
        ? Number(completion.cpd_points_awarded)
        : null;

    const certificateDownloadUrl = completion && completion.certificate_status === 'issued'
      ? `/api/lms/completions/${encodeURIComponent(completion.id)}/certificate`
      : null;

    enrolmentItems.push({
      enrolment_id: e.id,
      course_id: e.course_id,
      course_title: courseTitle,
      course_status: course?.status || 'published',
      course_category: course?.category || null,
      status: e.status,
      effective_status: effectiveStatus,
      completion_status: completionStatus,
      progress_percent: completionStatus === 'completed' ? 100 : Math.round(Number(e.progress_percent || 0)),
      source: e.source,
      enrolled_at: e.enrolled_at,
      started_at: e.started_at,
      completed_at: completion?.completed_at || e.completed_at || null,
      expires_at: e.expires_at,
      completion_id: completion?.id || null,
      cpd_points_awarded: cpdPoints,
      cpd_award_status: completion?.cpd_award_status || (cpdEntry ? 'awarded' : 'not_applicable'),
      cpd_record_id: cpdEntry?.id || completion?.cpd_record_id || null,
      certificate_status: completion?.certificate_status || 'not_applicable',
      certificate_number: completion?.certificate_number || null,
      certificate_issued_at: completion?.certificate_issued_at || null,
      certificate_download_url: certificateDownloadUrl,
      assessments: enrolmentAssessments,
    });

    if (e.status !== 'cancelled') {
      activity.push({
        id: `lms-enrolment-${e.id}`,
        source: 'lms_enrolment',
        title: courseTitle,
        course_id: e.course_id,
        enrolment_id: e.id,
        date: e.enrolled_at,
        status: completionStatus,
        progress_percent: completionStatus === 'completed' ? 100 : Math.round(Number(e.progress_percent || 0)),
      });
    }

    if (completion) {
      activity.push({
        id: `lms-completion-${completion.id}`,
        source: 'lms_completion',
        title: courseTitle,
        course_id: e.course_id,
        enrolment_id: e.id,
        completion_id: completion.id,
        date: completion.completed_at,
        cpd_points_awarded: cpdPoints,
        certificate_status: completion.certificate_status || 'not_applicable',
        certificate_number: completion.certificate_number || null,
        certificate_download_url: certificateDownloadUrl,
      });
    }

    for (const att of enrolmentAssessments) {
      activity.push({
        id: `lms-assessment-${att.attempt_id}`,
        source: 'lms_assessment',
        title: att.assessment_title,
        course_title: courseTitle,
        course_id: e.course_id,
        attempt_id: att.attempt_id,
        assessment_type: att.assessment_type,
        attempt_number: att.attempt_number,
        status: att.status,
        score_percent: att.score_percent,
        date: att.marked_at || att.submitted_at,
      });
    }
  }

  activity.sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));

  const counted = enrolmentItems.filter((item) => item.status !== 'cancelled');
  const completedCount = counted.filter((item) => item.completion_status === 'completed').length;
  const inProgressCount = counted.filter(
    (item) => item.completion_status === 'in_progress' || item.completion_status === 'not_started'
  ).length;
  const pendingMarkingCount = counted.reduce(
    (sum, item) =>
      sum + item.assessments.filter((a) => a.status === 'pending_marking' || a.status === 'submitted').length,
    0
  );
  const totalCpdPoints = Math.round(
    counted.reduce((sum, item) => sum + (Number(item.cpd_points_awarded) || 0), 0) * 100
  ) / 100;
  const certificatesCount = counted.filter((item) => item.certificate_status === 'issued').length;

  return {
    available: true,
    summary: {
      total_enrolments: counted.length,
      in_progress_count: inProgressCount,
      completed_count: completedCount,
      pending_marking_count: pendingMarkingCount,
      total_cpd_points: totalCpdPoints,
      certificates_count: certificatesCount,
    },
    enrolments: enrolmentItems,
    activity,
  };
}
