/**
 * LMS Assessments & Manual Marking Domain Service
 *
 * Handles:
 * - Inline quiz/assessment and assignment block normalization & validation
 * - Question randomisation (Fisher-Yates via crypto.randomInt)
 * - Learner assessment retrieval (answer keys stripped, attempt limits & history)
 * - Objective auto-grading (single-choice, multiple-choice, true/false)
 * - Submission persistence (preserving full historical attempts & assignment records)
 * - Manual marking queue, submission detail, per-question & overall grading,
 *   pass/fail/resubmission decisions, and authorised private attachment downloads
 */

import crypto from 'node:crypto';
import { isUuid, writeLmsAuditLog } from './lmsService.js';

export const VALID_ASSESSMENT_TYPES = Object.freeze(['quiz', 'assignment']);
export const VALID_QUESTION_TYPES = Object.freeze([
  'multiple_choice',
  'multi_select',
  'true_false',
  'short_text',
  'long_text',
  'file_upload',
]);
export const OBJECTIVE_QUESTION_TYPES = Object.freeze([
  'multiple_choice',
  'multi_select',
  'true_false',
]);
export const MANUAL_QUESTION_TYPES = Object.freeze([
  'short_text',
  'long_text',
  'file_upload',
]);
export const VALID_MARKING_DECISIONS = Object.freeze([
  'passed',
  'failed',
  'resubmission_requested',
]);

function roundScore(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

function clampPercent(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.min(100, Math.max(0, Math.round(num * 100) / 100));
}

export function normalizeBooleanAnswer(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === 'true') return true;
    if (lower === 'false') return false;
  }
  return null;
}

/**
 * Normalize and validate an inline assessment payload attached to a quiz or assignment lesson block.
 */
export function normalizeInlineAssessmentInput(rawAssessment = {}, { blockType, blockTitle = '', sortOrder = 0 } = {}) {
  const assessmentType =
    blockType === 'assignment' || rawAssessment?.assessment_type === 'assignment'
      ? 'assignment'
      : 'quiz';

  const rawTitle = String(rawAssessment?.title || blockTitle || '').trim();
  const title = (rawTitle || (assessmentType === 'assignment' ? 'Untitled Assignment' : 'Untitled Quiz')).slice(0, 300);

  const description = typeof rawAssessment?.description === 'string' ? rawAssessment.description : '';

  let passingScorePercent = null;
  if (
    rawAssessment?.passing_score_percent !== null &&
    rawAssessment?.passing_score_percent !== undefined &&
    rawAssessment?.passing_score_percent !== ''
  ) {
    const pct = Number(rawAssessment.passing_score_percent);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      return { error: `Assessment "${title}": Pass percentage must be between 0 and 100` };
    }
    passingScorePercent = roundScore(pct);
  }

  let maxAttempts = null;
  if (
    rawAssessment?.max_attempts !== null &&
    rawAssessment?.max_attempts !== undefined &&
    rawAssessment?.max_attempts !== ''
  ) {
    const attempts = Number(rawAssessment.max_attempts);
    if (!Number.isInteger(attempts) || attempts < 1 || attempts > 1000) {
      return { error: `Assessment "${title}": Max attempts must be a whole number of at least 1 (or blank for unlimited)` };
    }
    maxAttempts = attempts;
  }

  const isRequired = rawAssessment?.is_required !== false;
  const randomizeQuestions = assessmentType === 'quiz' ? Boolean(rawAssessment?.randomize_questions) : false;
  const showCorrectAnswers =
    rawAssessment?.show_correct_answers !== undefined
      ? Boolean(rawAssessment.show_correct_answers)
      : true;

  const rawSettings =
    rawAssessment?.settings && typeof rawAssessment.settings === 'object'
      ? { ...rawAssessment.settings }
      : {};

  const settings = {
    ...rawSettings,
    instructions: typeof rawSettings.instructions === 'string' ? rawSettings.instructions : '',
    allow_text_response:
      assessmentType === 'assignment' ? rawSettings.allow_text_response !== false : Boolean(rawSettings.allow_text_response),
    allow_file_upload:
      assessmentType === 'assignment' ? rawSettings.allow_file_upload !== false : Boolean(rawSettings.allow_file_upload),
    max_files: Math.min(20, Math.max(1, parseInt(rawSettings.max_files, 10) || 5)),
    accepted_file_types: Array.isArray(rawSettings.accepted_file_types)
      ? rawSettings.accepted_file_types.map((t) => String(t || '').trim()).filter(Boolean).slice(0, 20)
      : [],
  };

  if (assessmentType === 'assignment') {
    const rawMaxScore =
      rawSettings.max_score !== undefined && rawSettings.max_score !== '' && rawSettings.max_score !== null
        ? Number(rawSettings.max_score)
        : 100;
    if (!Number.isFinite(rawMaxScore) || rawMaxScore < 0 || rawMaxScore > 10000) {
      return { error: `Assignment "${title}": Maximum score must be a non-negative number` };
    }
    settings.max_score = roundScore(rawMaxScore);
  }

  const rawQuestions = Array.isArray(rawAssessment?.questions) ? rawAssessment.questions : [];
  const normalizedQuestions = [];

  for (let idx = 0; idx < rawQuestions.length; idx++) {
    const q = rawQuestions[idx] || {};
    const qType = String(q.question_type || '').trim();
    if (!VALID_QUESTION_TYPES.includes(qType)) {
      return { error: `Assessment "${title}": Question #${idx + 1} has unsupported type "${qType}"` };
    }
    const prompt = String(q.prompt || '').trim();
    if (!prompt) {
      return { error: `Assessment "${title}": Question #${idx + 1} requires a question prompt` };
    }

    const points = q.points === undefined || q.points === null || q.points === '' ? 1 : Number(q.points);
    if (!Number.isFinite(points) || points < 0 || points > 10000) {
      return { error: `Assessment "${title}": Question #${idx + 1} points must be a non-negative number` };
    }

    let options = [];
    let correctAnswer = null;

    if (qType === 'multiple_choice' || qType === 'multi_select') {
      const rawOpts = Array.isArray(q.options) ? q.options : [];
      const cleanedOpts = [];
      const optIds = new Set();
      for (let oIdx = 0; oIdx < rawOpts.length; oIdx++) {
        const rawOpt = rawOpts[oIdx];
        const label =
          typeof rawOpt === 'string'
            ? rawOpt.trim()
            : String(rawOpt?.label ?? rawOpt?.text ?? '').trim();
        if (!label) continue;
        let optId =
          typeof rawOpt === 'object' && rawOpt?.id
            ? String(rawOpt.id).trim()
            : `opt_${oIdx + 1}`;
        while (optIds.has(optId)) {
          optId = `${optId}_${oIdx + 1}`;
        }
        optIds.add(optId);
        cleanedOpts.push({ id: optId, label: label.slice(0, 500) });
      }
      if (cleanedOpts.length < 2) {
        return {
          error: `Assessment "${title}": Question #${idx + 1} requires at least 2 answer options`,
        };
      }
      options = cleanedOpts;

      if (qType === 'multiple_choice') {
        const candidate = typeof q.correct_answer === 'string' ? q.correct_answer.trim() : null;
        if (!candidate || !optIds.has(candidate)) {
          return {
            error: `Assessment "${title}": Question #${idx + 1} must have a valid correct answer selected`,
          };
        }
        correctAnswer = candidate;
      } else {
        const candidates = Array.isArray(q.correct_answer)
          ? [...new Set(q.correct_answer.map((c) => String(c || '').trim()).filter((c) => optIds.has(c)))]
          : [];
        if (candidates.length === 0) {
          return {
            error: `Assessment "${title}": Question #${idx + 1} must have at least one correct option selected`,
          };
        }
        correctAnswer = candidates;
      }
    } else if (qType === 'true_false') {
      const parsedBool = normalizeBooleanAnswer(q.correct_answer);
      if (parsedBool === null) {
        return {
          error: `Assessment "${title}": Question #${idx + 1} (True/False) must specify True or False as the correct answer`,
        };
      }
      options = [
        { id: 'true', label: 'True' },
        { id: 'false', label: 'False' },
      ];
      correctAnswer = parsedBool;
    } else if (qType === 'file_upload') {
      const fileConfig = q.options && typeof q.options === 'object' && !Array.isArray(q.options) ? q.options : {};
      options = {
        accepted_file_types: Array.isArray(fileConfig.accepted_file_types)
          ? fileConfig.accepted_file_types.map((t) => String(t || '').trim()).filter(Boolean).slice(0, 20)
          : [],
        max_files: Math.min(20, Math.max(1, parseInt(fileConfig.max_files, 10) || 3)),
        instructions: String(fileConfig.instructions || '').trim().slice(0, 500),
      };
      correctAnswer = null;
    } else {
      // short_text or long_text
      options = [];
      correctAnswer = null;
    }

    normalizedQuestions.push({
      id: isUuid(q.id) ? q.id : null,
      question_type: qType,
      prompt,
      options,
      correct_answer: correctAnswer,
      points: roundScore(points),
      explanation: typeof q.explanation === 'string' ? q.explanation.trim().slice(0, 2000) : '',
      sort_order: idx,
      is_required: q.is_required !== false,
    });
  }

  return {
    id: isUuid(rawAssessment?.id) ? rawAssessment.id : null,
    title,
    description,
    assessment_type: assessmentType,
    passing_score_percent: passingScorePercent,
    max_attempts: maxAttempts,
    is_required: isRequired,
    randomize_questions: randomizeQuestions,
    show_correct_answers: showCorrectAnswers,
    sort_order: sortOrder,
    settings,
    questions: normalizedQuestions,
  };
}

/**
 * Fisher-Yates shuffle using cryptographically strong randomInt by default.
 */
export function shuffleQuestions(questions = [], randomIntFn = crypto.randomInt) {
  const copy = [...questions];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randomIntFn(0, i + 1);
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

/**
 * Sanitize and validate learner-uploaded attachment references so callers can
 * only attach files inside their own tenant's private lms-submissions folder.
 */
export function validateSubmissionAttachments(tenantId, rawAttachments = []) {
  if (!Array.isArray(rawAttachments)) {
    return { ok: false, error: 'Attachments must be an array' };
  }
  const requiredPrefix = `${tenantId}/lms-submissions/`;
  const cleaned = [];

  for (const item of rawAttachments) {
    if (!item || typeof item !== 'object') {
      return { ok: false, error: 'Invalid attachment entry' };
    }
    const storagePath = String(item.storage_path || '').trim();
    const bucket = String(item.bucket || 'private-uploads').trim();
    const fileName = String(item.file_name || '').trim().slice(0, 240);

    if (!storagePath || !storagePath.startsWith(requiredPrefix) || storagePath.includes('..')) {
      return {
        ok: false,
        error: 'Attachment storage path must reference a protected workspace LMS submission upload',
      };
    }
    if (bucket !== 'private-uploads') {
      return {
        ok: false,
        error: 'Assessment file submissions must be stored in private storage',
      };
    }
    cleaned.push({
      storage_path: storagePath,
      bucket: 'private-uploads',
      file_name: fileName || storagePath.split('/').pop() || 'submission-file',
      file_size: Number.isFinite(Number(item.file_size)) ? Number(item.file_size) : null,
      mime_type: String(item.mime_type || '').trim().slice(0, 120) || null,
      uploaded_at: item.uploaded_at || new Date().toISOString(),
    });
  }

  return { ok: true, attachments: cleaned };
}

/**
 * Extract all protected attachment objects referenced anywhere in an attempt
 * (both file_upload question answers and linked assignment submissions).
 */
export function extractAllAttemptAttachments(attempt, assignmentSubmission = null) {
  const seen = new Set();
  const list = [];

  const pushAttachment = (att, questionId = null) => {
    if (!att || typeof att !== 'object' || !att.storage_path) return;
    if (seen.has(att.storage_path)) return;
    seen.add(att.storage_path);
    list.push({
      storage_path: att.storage_path,
      bucket: att.bucket || 'private-uploads',
      file_name: att.file_name || att.storage_path.split('/').pop() || 'file',
      file_size: att.file_size ?? null,
      mime_type: att.mime_type || null,
      uploaded_at: att.uploaded_at || null,
      question_id: questionId,
    });
  };

  if (assignmentSubmission && Array.isArray(assignmentSubmission.attachments)) {
    for (const att of assignmentSubmission.attachments) {
      pushAttachment(att, null);
    }
  }

  const answers = attempt?.answers && typeof attempt.answers === 'object' ? attempt.answers : {};
  for (const [qId, val] of Object.entries(answers)) {
    if (!val) continue;
    const files = Array.isArray(val)
      ? val
      : typeof val === 'object' && Array.isArray(val.files)
        ? val.files
        : typeof val === 'object' && val.storage_path
          ? [val]
          : [];
    for (const f of files) {
      if (f && typeof f === 'object' && f.storage_path) {
        pushAttachment(f, qId);
      }
    }
  }

  return list;
}

/**
 * Pure auto-grading engine for objective questions and manual-marking detection.
 */
export function gradeAssessmentSubmission({
  assessment,
  questions = [],
  answers = {},
  submissionText = '',
  attachments = [],
}) {
  const questionMarks = {};
  let autoScore = 0;
  let maxScore = 0;
  let hasManualItems = assessment?.assessment_type === 'assignment';

  for (const q of questions) {
    const pts = roundScore(q.points ?? 1);
    maxScore = roundScore(maxScore + pts);
    const learnerAnswer = answers[q.id];

    if (q.question_type === 'multiple_choice') {
      const selected = typeof learnerAnswer === 'string' ? learnerAnswer.trim() : null;
      const expected = typeof q.correct_answer === 'string' ? q.correct_answer.trim() : null;
      const isCorrect = Boolean(selected && expected && selected === expected);
      const earned = isCorrect ? pts : 0;
      autoScore = roundScore(autoScore + earned);
      questionMarks[q.id] = {
        auto: true,
        question_type: q.question_type,
        is_correct: isCorrect,
        score: earned,
        max_points: pts,
        needs_manual_marking: false,
      };
    } else if (q.question_type === 'multi_select') {
      const selectedSet = new Set(
        Array.isArray(learnerAnswer)
          ? learnerAnswer.map((v) => String(v || '').trim()).filter(Boolean)
          : []
      );
      const expectedSet = new Set(
        Array.isArray(q.correct_answer)
          ? q.correct_answer.map((v) => String(v || '').trim()).filter(Boolean)
          : []
      );
      const isCorrect =
        expectedSet.size > 0 &&
        selectedSet.size === expectedSet.size &&
        [...expectedSet].every((v) => selectedSet.has(v));
      const earned = isCorrect ? pts : 0;
      autoScore = roundScore(autoScore + earned);
      questionMarks[q.id] = {
        auto: true,
        question_type: q.question_type,
        is_correct: isCorrect,
        score: earned,
        max_points: pts,
        needs_manual_marking: false,
      };
    } else if (q.question_type === 'true_false') {
      const selected = normalizeBooleanAnswer(learnerAnswer);
      const expected = normalizeBooleanAnswer(q.correct_answer);
      const isCorrect = selected !== null && expected !== null && selected === expected;
      const earned = isCorrect ? pts : 0;
      autoScore = roundScore(autoScore + earned);
      questionMarks[q.id] = {
        auto: true,
        question_type: q.question_type,
        is_correct: isCorrect,
        score: earned,
        max_points: pts,
        needs_manual_marking: false,
      };
    } else {
      // short_text, long_text, file_upload -> requires manual marking
      hasManualItems = true;
      questionMarks[q.id] = {
        auto: false,
        question_type: q.question_type,
        is_correct: null,
        score: null,
        max_points: pts,
        needs_manual_marking: true,
        feedback: '',
      };
    }
  }

  // Assignment without individual questions uses settings.max_score (default 100)
  if (assessment?.assessment_type === 'assignment' && questions.length === 0) {
    const configuredMax = Number(assessment?.settings?.max_score ?? 100);
    maxScore = Number.isFinite(configuredMax) && configuredMax >= 0 ? roundScore(configuredMax) : 100;
  }

  if (hasManualItems) {
    return {
      status: 'pending_marking',
      auto_score: autoScore,
      manual_score: null,
      total_score: null,
      max_score: maxScore,
      score_percent: null,
      passed: null,
      question_marks: questionMarks,
      needs_manual_marking: true,
      has_submission_content: Boolean(String(submissionText || '').trim()) || (attachments || []).length > 0,
    };
  }

  const totalScore = autoScore;
  const scorePercent = maxScore > 0 ? clampPercent((totalScore / maxScore) * 100) : 100;
  const passingThreshold =
    assessment?.passing_score_percent !== null && assessment?.passing_score_percent !== undefined
      ? Number(assessment.passing_score_percent)
      : null;
  const passed = passingThreshold === null ? true : scorePercent >= passingThreshold;

  return {
    status: passed ? 'passed' : 'failed',
    auto_score: autoScore,
    manual_score: 0,
    total_score: totalScore,
    max_score: maxScore,
    score_percent: scorePercent,
    passed,
    question_marks: questionMarks,
    needs_manual_marking: false,
  };
}

/**
 * Strip answer keys from questions before sending to a learner taking an assessment.
 */
export function sanitizeQuestionsForLearner(questions = []) {
  return questions.map((q) => ({
    id: q.id,
    question_type: q.question_type,
    prompt: q.prompt,
    options: q.options,
    points: Number(q.points ?? 1),
    sort_order: q.sort_order ?? 0,
    is_required: q.is_required !== false,
  }));
}

/**
 * Fetch an active assessment for a learner (or staff preview), applying
 * question randomisation when enabled and returning attempt history.
 */
export async function getLearnerAssessment(
  db,
  tenantId,
  assessmentId,
  { memberId = null, isStaffPreview = false } = {}
) {
  const { data: assessment, error: assessErr } = await db
    .from('lms_assessment')
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('id', assessmentId)
    .maybeSingle();
  if (assessErr) throw assessErr;
  if (!assessment) {
    return { ok: false, status: 404, error: 'Assessment not found' };
  }

  let enrolment = null;
  if (!isStaffPreview) {
    if (!memberId) {
      return { ok: false, status: 403, error: 'An active course enrolment is required to access this assessment' };
    }
    const { data: enr, error: enrErr } = await db
      .from('lms_enrolment')
      .select('id, status, course_id, member_id')
      .eq('tenant_id', tenantId)
      .eq('course_id', assessment.course_id)
      .eq('member_id', memberId)
      .in('status', ['active', 'completed'])
      .maybeSingle();
    if (enrErr) throw enrErr;
    if (!enr) {
      return { ok: false, status: 403, error: 'You must be enrolled in this course to access this assessment' };
    }
    enrolment = enr;
  }

  const { data: questions, error: qErr } = await db
    .from('lms_assessment_question')
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('assessment_id', assessmentId)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });
  if (qErr) throw qErr;

  const rawQuestions = questions || [];
  const orderedQuestions = assessment.randomize_questions
    ? shuffleQuestions(rawQuestions)
    : rawQuestions;

  let attempts = [];
  let submissions = [];
  if (enrolment) {
    const [{ data: attRows, error: attErr }, { data: subRows, error: subErr }] = await Promise.all([
      db
        .from('lms_assessment_attempt')
        .select('*')
        .eq('tenant_id', tenantId)
        .eq('enrolment_id', enrolment.id)
        .eq('assessment_id', assessmentId)
        .order('attempt_number', { ascending: false }),
      db
        .from('lms_assignment_submission')
        .select('*')
        .eq('tenant_id', tenantId)
        .eq('enrolment_id', enrolment.id)
        .eq('assessment_id', assessmentId)
        .order('created_at', { ascending: false }),
    ]);
    if (attErr) throw attErr;
    if (subErr) throw subErr;
    attempts = attRows || [];
    submissions = subRows || [];
  }

  const attemptsUsed = attempts.length;
  const maxAttempts = assessment.max_attempts != null ? Number(assessment.max_attempts) : null;
  const attemptsRemaining = maxAttempts === null ? null : Math.max(0, maxAttempts - attemptsUsed);
  const latestAttempt = attempts[0] || null;
  const canAttempt =
    isStaffPreview ||
    maxAttempts === null ||
    attemptsRemaining > 0;

  // Build feedback-safe attempt history (reveal correct answers/explanations only if configured and finalized)
  const questionById = new Map(rawQuestions.map((q) => [q.id, q]));
  const submissionByAttemptId = new Map(
    submissions.filter((s) => s.attempt_id).map((s) => [s.attempt_id, s])
  );

  const formattedAttempts = attempts.map((att) => {
    const isFinalized = ['passed', 'failed', 'resubmission_requested'].includes(att.status);
    const linkedSub = submissionByAttemptId.get(att.id) || null;
    const questionFeedback = {};
    if (assessment.show_correct_answers && isFinalized) {
      for (const [qId, q] of questionById.entries()) {
        if (OBJECTIVE_QUESTION_TYPES.includes(q.question_type)) {
          questionFeedback[qId] = {
            correct_answer: q.correct_answer,
            explanation: q.explanation || '',
          };
        } else if (q.explanation) {
          questionFeedback[qId] = {
            explanation: q.explanation,
          };
        }
      }
    }
    return {
      id: att.id,
      attempt_number: att.attempt_number,
      status: att.status,
      auto_score: att.auto_score != null ? Number(att.auto_score) : null,
      manual_score: att.manual_score != null ? Number(att.manual_score) : null,
      total_score: att.total_score != null ? Number(att.total_score) : null,
      max_score: att.max_score != null ? Number(att.max_score) : null,
      score_percent: att.score_percent != null ? Number(att.score_percent) : null,
      passed: att.passed,
      feedback: att.feedback || null,
      question_marks: att.question_marks || {},
      question_feedback: questionFeedback,
      submission_text: linkedSub?.submission_text || '',
      attachments: extractAllAttemptAttachments(att, linkedSub),
      submitted_at: att.submitted_at,
      marked_at: att.marked_at,
      marked_by_name: att.marked_by_name || null,
    };
  });

  return {
    ok: true,
    status: 200,
    assessment: {
      id: assessment.id,
      course_id: assessment.course_id,
      lesson_id: assessment.lesson_id,
      title: assessment.title,
      description: assessment.description,
      assessment_type: assessment.assessment_type,
      passing_score_percent:
        assessment.passing_score_percent != null ? Number(assessment.passing_score_percent) : null,
      max_attempts: maxAttempts,
      is_required: assessment.is_required !== false,
      randomize_questions: Boolean(assessment.randomize_questions),
      show_correct_answers: Boolean(assessment.show_correct_answers),
      settings: assessment.settings || {},
    },
    questions: sanitizeQuestionsForLearner(orderedQuestions),
    question_order: orderedQuestions.map((q) => q.id),
    attempts_used: attemptsUsed,
    attempts_remaining: attemptsRemaining,
    can_attempt: canAttempt,
    latest_attempt: formattedAttempts[0] || null,
    attempts: formattedAttempts,
  };
}

/**
 * Submit a learner's assessment/assignment attempt.
 * Enforces enrolment & attempt limits, validates protected file paths,
 * auto-grades objective questions, and preserves full historical attempt records.
 */
export async function submitLearnerAssessment(
  db,
  tenantId,
  assessmentId,
  { memberId, actor = null },
  payload = {}
) {
  if (!memberId) {
    return { ok: false, status: 403, error: 'A member account is required to submit an assessment' };
  }

  const { data: assessment, error: assessErr } = await db
    .from('lms_assessment')
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('id', assessmentId)
    .maybeSingle();
  if (assessErr) throw assessErr;
  if (!assessment) {
    return { ok: false, status: 404, error: 'Assessment not found' };
  }

  const { data: enrolment, error: enrErr } = await db
    .from('lms_enrolment')
    .select('id, status, course_id, member_id')
    .eq('tenant_id', tenantId)
    .eq('course_id', assessment.course_id)
    .eq('member_id', memberId)
    .in('status', ['active', 'completed'])
    .maybeSingle();
  if (enrErr) throw enrErr;
  if (!enrolment) {
    return { ok: false, status: 403, error: 'You must be enrolled in this course to submit this assessment' };
  }

  const [{ data: existingAttempts, error: attErr }, { data: questions, error: qErr }] = await Promise.all([
    db
      .from('lms_assessment_attempt')
      .select('id, attempt_number, status')
      .eq('tenant_id', tenantId)
      .eq('enrolment_id', enrolment.id)
      .eq('assessment_id', assessmentId)
      .order('attempt_number', { ascending: false }),
    db
      .from('lms_assessment_question')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('assessment_id', assessmentId)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
  ]);
  if (attErr) throw attErr;
  if (qErr) throw qErr;

  const priorAttempts = existingAttempts || [];
  const maxAttempts = assessment.max_attempts != null ? Number(assessment.max_attempts) : null;
  if (maxAttempts !== null && priorAttempts.length >= maxAttempts) {
    return {
      ok: false,
      status: 409,
      code: 'MAX_ATTEMPTS_REACHED',
      error: `Maximum number of attempts (${maxAttempts}) has been reached for this assessment`,
    };
  }

  const rawAnswers = payload.answers && typeof payload.answers === 'object' ? { ...payload.answers } : {};
  const submissionText = typeof payload.submission_text === 'string' ? payload.submission_text.trim() : '';
  const rawAttachments = Array.isArray(payload.attachments) ? payload.attachments : [];

  // Validate top-level assignment attachments
  const topAttCheck = validateSubmissionAttachments(tenantId, rawAttachments);
  if (!topAttCheck.ok) {
    return { ok: false, status: 400, error: topAttCheck.error };
  }
  const validatedAttachments = topAttCheck.attachments;

  // Validate per-question answers (including required checks & protected file upload paths)
  const sanitizedAnswers = {};
  const questionList = questions || [];

  for (const q of questionList) {
    const val = rawAnswers[q.id];
    if (q.question_type === 'file_upload') {
      const files = Array.isArray(val)
        ? val
        : val && typeof val === 'object' && Array.isArray(val.files)
          ? val.files
          : val && typeof val === 'object' && val.storage_path
            ? [val]
            : [];
      const check = validateSubmissionAttachments(tenantId, files);
      if (!check.ok) {
        return { ok: false, status: 400, error: `Question "${q.prompt.slice(0, 60)}": ${check.error}` };
      }
      if (q.is_required !== false && check.attachments.length === 0) {
        return { ok: false, status: 400, error: `A file upload is required for "${q.prompt.slice(0, 80)}"` };
      }
      sanitizedAnswers[q.id] = check.attachments;
    } else if (q.question_type === 'multi_select') {
      const arr = Array.isArray(val) ? val.map((v) => String(v || '').trim()).filter(Boolean) : [];
      if (q.is_required !== false && arr.length === 0) {
        return { ok: false, status: 400, error: `An answer is required for "${q.prompt.slice(0, 80)}"` };
      }
      sanitizedAnswers[q.id] = [...new Set(arr)];
    } else if (q.question_type === 'true_false') {
      const parsed = normalizeBooleanAnswer(val);
      if (q.is_required !== false && parsed === null) {
        return { ok: false, status: 400, error: `Please select True or False for "${q.prompt.slice(0, 80)}"` };
      }
      sanitizedAnswers[q.id] = parsed;
    } else {
      const str = val === null || val === undefined ? '' : String(val).trim();
      if (q.is_required !== false && !str) {
        return { ok: false, status: 400, error: `An answer is required for "${q.prompt.slice(0, 80)}"` };
      }
      sanitizedAnswers[q.id] = str;
    }
  }

  // For assignment-only blocks (no separate questions), require either text or at least one file
  if (assessment.assessment_type === 'assignment' && questionList.length === 0) {
    if (!submissionText && validatedAttachments.length === 0) {
      return {
        ok: false,
        status: 400,
        error: 'Please enter a written response or upload at least one file to submit this assignment',
      };
    }
  }

  const graded = gradeAssessmentSubmission({
    assessment,
    questions: questionList,
    answers: sanitizedAnswers,
    submissionText,
    attachments: validatedAttachments,
  });

  const nextAttemptNumber =
    priorAttempts.reduce((max, row) => Math.max(max, Number(row.attempt_number) || 0), 0) + 1;
  const nowIso = new Date().toISOString();

  // Preserve presented question order if supplied and valid
  const validQuestionIds = new Set(questionList.map((q) => q.id));
  const questionOrder = Array.isArray(payload.question_order)
    ? payload.question_order.filter((id) => validQuestionIds.has(id))
    : questionList.map((q) => q.id);

  const attemptRow = {
    id: crypto.randomUUID(),
    tenant_id: tenantId,
    enrolment_id: enrolment.id,
    assessment_id: assessmentId,
    member_id: memberId,
    attempt_number: nextAttemptNumber,
    status: graded.status,
    answers: sanitizedAnswers,
    question_marks: graded.question_marks,
    question_order: questionOrder,
    auto_score: graded.auto_score,
    manual_score: graded.manual_score,
    total_score: graded.total_score,
    max_score: graded.max_score,
    score_percent: graded.score_percent,
    passed: graded.passed,
    started_at: payload.started_at || nowIso,
    submitted_at: nowIso,
    created_at: nowIso,
    updated_at: nowIso,
  };

  const { data: createdAttempt, error: insertAttemptErr } = await db
    .from('lms_assessment_attempt')
    .insert(attemptRow)
    .select('*')
    .single();
  if (insertAttemptErr) throw insertAttemptErr;

  let createdSubmission = null;
  if (
    assessment.assessment_type === 'assignment' ||
    submissionText ||
    validatedAttachments.length > 0
  ) {
    const subRow = {
      id: crypto.randomUUID(),
      tenant_id: tenantId,
      enrolment_id: enrolment.id,
      assessment_id: assessmentId,
      attempt_id: createdAttempt.id,
      member_id: memberId,
      submission_text: submissionText,
      attachments: validatedAttachments,
      status: 'submitted',
      max_score: graded.max_score,
      submitted_at: nowIso,
      created_at: nowIso,
      updated_at: nowIso,
    };
    const { data: subData, error: subErr } = await db
      .from('lms_assignment_submission')
      .insert(subRow)
      .select('*')
      .single();
    if (subErr) throw subErr;
    createdSubmission = subData;
  }

  await writeLmsAuditLog(db, {
    tenantId,
    entityType: 'assessment_attempt',
    entityId: createdAttempt.id,
    action: 'attempt_submitted',
    summary: `Submitted attempt #${nextAttemptNumber} for "${assessment.title}" (${graded.status})`,
    actor: actor || { actor_kind: 'member', actor_id: String(memberId), actor_name: 'Learner' },
    details: {
      assessmentId,
      courseId: assessment.course_id,
      attemptNumber: nextAttemptNumber,
      status: graded.status,
      autoScore: graded.auto_score,
      maxScore: graded.max_score,
      scorePercent: graded.score_percent,
      needsManualMarking: graded.needs_manual_marking,
    },
  });

  // Include answer feedback only if auto-finalized and show_correct_answers is enabled
  const questionFeedback = {};
  if (assessment.show_correct_answers && !graded.needs_manual_marking) {
    for (const q of questionList) {
      if (OBJECTIVE_QUESTION_TYPES.includes(q.question_type)) {
        questionFeedback[q.id] = {
          correct_answer: q.correct_answer,
          explanation: q.explanation || '',
        };
      }
    }
  }

  // Trigger automatic completion evaluation when an auto-graded assessment passes
  let completionEvaluation = null;
  if (createdAttempt.status === 'passed') {
    try {
      const { evaluateEnrolmentCompletion } = await import('./lmsCompletionService.js');
      completionEvaluation = await evaluateEnrolmentCompletion(db, tenantId, enrolment.id, {
        actor: actor || { actor_kind: 'member', actor_id: String(memberId), actor_name: 'Learner' },
      });
    } catch (compErr) {
      console.error('[lmsAssessmentService] Non-fatal completion evaluation error:', compErr?.message || compErr);
    }
  }

  return {
    ok: true,
    status: 201,
    attempt: {
      ...createdAttempt,
      auto_score: createdAttempt.auto_score != null ? Number(createdAttempt.auto_score) : null,
      manual_score: createdAttempt.manual_score != null ? Number(createdAttempt.manual_score) : null,
      total_score: createdAttempt.total_score != null ? Number(createdAttempt.total_score) : null,
      max_score: createdAttempt.max_score != null ? Number(createdAttempt.max_score) : null,
      score_percent: createdAttempt.score_percent != null ? Number(createdAttempt.score_percent) : null,
      question_feedback: questionFeedback,
      submission_text: createdSubmission?.submission_text || '',
      attachments: extractAllAttemptAttachments(createdAttempt, createdSubmission),
    },
    needs_manual_marking: graded.needs_manual_marking,
    attempts_remaining: maxAttempts === null ? null : Math.max(0, maxAttempts - nextAttemptNumber),
    completion_evaluation: completionEvaluation,
  };
}

/**
 * List assessment attempts & assignment submissions for the manual marking queue.
 * Can be scoped to a single course (Course Editor Learners tab) or across the
 * entire tenant (Learning Overview queue).
 */
export async function listMarkingQueue(
  db,
  tenantId,
  { courseId = null, status = 'pending_marking', search = '', limit = 100 } = {}
) {
  let assessQuery = db
    .from('lms_assessment')
    .select('id, course_id, lesson_id, title, assessment_type, passing_score_percent, is_required, settings')
    .eq('tenant_id', tenantId);
  if (courseId) {
    assessQuery = assessQuery.eq('course_id', courseId);
  }
  const { data: assessments, error: assessErr } = await assessQuery;
  if (assessErr) throw assessErr;

  const assessmentList = assessments || [];
  if (assessmentList.length === 0) {
    return {
      ok: true,
      status: 200,
      items: [],
      counts: {
        pending_marking: 0,
        resubmission_requested: 0,
        passed: 0,
        failed: 0,
        total: 0,
      },
    };
  }

  const assessmentById = new Map(assessmentList.map((a) => [a.id, a]));
  const assessmentIds = assessmentList.map((a) => a.id);

  const { data: allAttempts, error: attErr } = await db
    .from('lms_assessment_attempt')
    .select('*')
    .eq('tenant_id', tenantId)
    .in('assessment_id', assessmentIds)
    .order('submitted_at', { ascending: false });
  if (attErr) throw attErr;

  const attempts = (allAttempts || []).filter((a) => a.status !== 'in_progress');

  // Compute summary counts across all attempts for the selected scope
  const counts = {
    pending_marking: 0,
    resubmission_requested: 0,
    passed: 0,
    failed: 0,
    total: attempts.length,
  };
  for (const att of attempts) {
    if (att.status === 'pending_marking' || att.status === 'submitted') {
      counts.pending_marking += 1;
    } else if (att.status === 'resubmission_requested') {
      counts.resubmission_requested += 1;
    } else if (att.status === 'passed') {
      counts.passed += 1;
    } else if (att.status === 'failed') {
      counts.failed += 1;
    }
  }

  const filteredByStatus = attempts.filter((att) => {
    if (!status || status === 'all') return true;
    if (status === 'pending_marking') {
      return att.status === 'pending_marking' || att.status === 'submitted';
    }
    return att.status === status;
  });

  if (filteredByStatus.length === 0) {
    return { ok: true, status: 200, items: [], counts };
  }

  const courseIds = [...new Set(assessmentList.map((a) => a.course_id).filter(Boolean))];
  const lessonIds = [...new Set(assessmentList.map((a) => a.lesson_id).filter(Boolean))];
  const memberIds = [...new Set(filteredByStatus.map((a) => a.member_id).filter(Boolean))];
  const attemptIds = filteredByStatus.map((a) => a.id);

  const [
    { data: courses },
    { data: lessons },
    { data: members },
    { data: submissions },
  ] = await Promise.all([
    courseIds.length > 0
      ? db.from('lms_course').select('id, title').eq('tenant_id', tenantId).in('id', courseIds)
      : Promise.resolve({ data: [] }),
    lessonIds.length > 0
      ? db.from('lms_lesson').select('id, title').eq('tenant_id', tenantId).in('id', lessonIds)
      : Promise.resolve({ data: [] }),
    memberIds.length > 0
      ? db.from('member').select('id, first_name, last_name, email').eq('tenant_id', tenantId).in('id', memberIds)
      : Promise.resolve({ data: [] }),
    attemptIds.length > 0
      ? db
          .from('lms_assignment_submission')
          .select('*')
          .eq('tenant_id', tenantId)
          .in('attempt_id', attemptIds)
      : Promise.resolve({ data: [] }),
  ]);

  const courseById = new Map((courses || []).map((c) => [c.id, c]));
  const lessonById = new Map((lessons || []).map((l) => [l.id, l]));
  const memberById = new Map((members || []).map((m) => [m.id, m]));
  const subByAttemptId = new Map((submissions || []).map((s) => [s.attempt_id, s]));

  const searchLower = String(search || '').trim().toLowerCase();
  const maxItems = Math.min(200, Math.max(1, Number(limit) || 100));

  const items = [];
  for (const att of filteredByStatus) {
    const assess = assessmentById.get(att.assessment_id);
    const course = assess ? courseById.get(assess.course_id) : null;
    const lesson = assess?.lesson_id ? lessonById.get(assess.lesson_id) : null;
    const member = memberById.get(att.member_id) || null;
    const sub = subByAttemptId.get(att.id) || null;
    const attachments = extractAllAttemptAttachments(att, sub);

    const learnerName = member
      ? [member.first_name, member.last_name].filter(Boolean).join(' ').trim() || member.email || 'Learner'
      : 'Learner';

    if (searchLower) {
      const hay = [
        learnerName,
        member?.email || '',
        assess?.title || '',
        course?.title || '',
        lesson?.title || '',
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(searchLower)) continue;
    }

    items.push({
      attempt_id: att.id,
      assessment_id: att.assessment_id,
      course_id: assess?.course_id || null,
      course_title: course?.title || 'Untitled Course',
      lesson_id: assess?.lesson_id || null,
      lesson_title: lesson?.title || null,
      assessment_title: assess?.title || 'Untitled Assessment',
      assessment_type: assess?.assessment_type || 'quiz',
      passing_score_percent:
        assess?.passing_score_percent != null ? Number(assess.passing_score_percent) : null,
      member_id: att.member_id,
      learner_name: learnerName,
      learner_email: member?.email || null,
      attempt_number: att.attempt_number,
      status: att.status,
      auto_score: att.auto_score != null ? Number(att.auto_score) : null,
      manual_score: att.manual_score != null ? Number(att.manual_score) : null,
      total_score: att.total_score != null ? Number(att.total_score) : null,
      max_score: att.max_score != null ? Number(att.max_score) : null,
      score_percent: att.score_percent != null ? Number(att.score_percent) : null,
      passed: att.passed,
      feedback: att.feedback || null,
      attachment_count: attachments.length,
      submitted_at: att.submitted_at || att.created_at,
      marked_at: att.marked_at || null,
      marked_by_name: att.marked_by_name || null,
    });

    if (items.length >= maxItems) break;
  }

  return { ok: true, status: 200, items, counts };
}

/**
 * Load complete detail for a single attempt for the manual marking drawer.
 */
export async function getMarkingSubmissionDetail(db, tenantId, attemptId) {
  const { data: attempt, error: attErr } = await db
    .from('lms_assessment_attempt')
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('id', attemptId)
    .maybeSingle();
  if (attErr) throw attErr;
  if (!attempt) {
    return { ok: false, status: 404, error: 'Submission not found' };
  }

  const [
    { data: assessment, error: assessErr },
    { data: questions, error: qErr },
    { data: submission },
    { data: member },
    { data: priorAttempts },
  ] = await Promise.all([
    db
      .from('lms_assessment')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('id', attempt.assessment_id)
      .maybeSingle(),
    db
      .from('lms_assessment_question')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('assessment_id', attempt.assessment_id)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
    db
      .from('lms_assignment_submission')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('attempt_id', attempt.id)
      .maybeSingle(),
    db
      .from('member')
      .select('id, first_name, last_name, email')
      .eq('tenant_id', tenantId)
      .eq('id', attempt.member_id)
      .maybeSingle(),
    db
      .from('lms_assessment_attempt')
      .select('id, attempt_number, status, total_score, max_score, score_percent, passed, feedback, submitted_at, marked_at, marked_by_name')
      .eq('tenant_id', tenantId)
      .eq('enrolment_id', attempt.enrolment_id)
      .eq('assessment_id', attempt.assessment_id)
      .order('attempt_number', { ascending: false }),
  ]);

  if (assessErr) throw assessErr;
  if (qErr) throw qErr;
  if (!assessment) {
    return { ok: false, status: 404, error: 'Assessment not found' };
  }

  const [{ data: course }, { data: lesson }] = await Promise.all([
    db
      .from('lms_course')
      .select('id, title')
      .eq('tenant_id', tenantId)
      .eq('id', assessment.course_id)
      .maybeSingle(),
    assessment.lesson_id
      ? db
          .from('lms_lesson')
          .select('id, title')
          .eq('tenant_id', tenantId)
          .eq('id', assessment.lesson_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  // Respect saved question_order if present
  const qMap = new Map((questions || []).map((q) => [q.id, q]));
  const orderedQuestions = [];
  const addedIds = new Set();
  if (Array.isArray(attempt.question_order)) {
    for (const qId of attempt.question_order) {
      if (qMap.has(qId) && !addedIds.has(qId)) {
        orderedQuestions.push(qMap.get(qId));
        addedIds.add(qId);
      }
    }
  }
  for (const q of questions || []) {
    if (!addedIds.has(q.id)) orderedQuestions.push(q);
  }

  const learnerName = member
    ? [member.first_name, member.last_name].filter(Boolean).join(' ').trim() || member.email || 'Learner'
    : 'Learner';

  return {
    ok: true,
    status: 200,
    submission: {
      attempt_id: attempt.id,
      assessment_id: assessment.id,
      course_id: assessment.course_id,
      course_title: course?.title || 'Untitled Course',
      lesson_id: assessment.lesson_id,
      lesson_title: lesson?.title || null,
      assessment_title: assessment.title,
      assessment_description: assessment.description || '',
      assessment_type: assessment.assessment_type,
      passing_score_percent:
        assessment.passing_score_percent != null ? Number(assessment.passing_score_percent) : null,
      max_attempts: assessment.max_attempts != null ? Number(assessment.max_attempts) : null,
      is_required: assessment.is_required !== false,
      settings: assessment.settings || {},
      member_id: attempt.member_id,
      learner_name: learnerName,
      learner_email: member?.email || null,
      attempt_number: attempt.attempt_number,
      status: attempt.status,
      answers: attempt.answers || {},
      question_marks: attempt.question_marks || {},
      auto_score: attempt.auto_score != null ? Number(attempt.auto_score) : 0,
      manual_score: attempt.manual_score != null ? Number(attempt.manual_score) : null,
      total_score: attempt.total_score != null ? Number(attempt.total_score) : null,
      max_score: attempt.max_score != null ? Number(attempt.max_score) : 0,
      score_percent: attempt.score_percent != null ? Number(attempt.score_percent) : null,
      passed: attempt.passed,
      feedback: attempt.feedback || '',
      submission_text: submission?.submission_text || '',
      attachments: extractAllAttemptAttachments(attempt, submission),
      submitted_at: attempt.submitted_at || attempt.created_at,
      marked_at: attempt.marked_at || null,
      marked_by_name: attempt.marked_by_name || null,
      questions: orderedQuestions.map((q) => ({
        ...q,
        points: Number(q.points ?? 1),
      })),
      attempt_history: priorAttempts || [],
    },
  };
}

/**
 * Record manual scores, per-question feedback, overall feedback, and pass/fail/resubmission decision.
 */
export async function gradeManualAttempt(db, tenantId, attemptId, payload = {}, actor = null) {
  const decision = String(payload.decision || '').trim();
  if (!VALID_MARKING_DECISIONS.includes(decision)) {
    return {
      ok: false,
      status: 400,
      error: 'Decision must be passed, failed, or resubmission_requested',
    };
  }

  const { data: attempt, error: attErr } = await db
    .from('lms_assessment_attempt')
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('id', attemptId)
    .maybeSingle();
  if (attErr) throw attErr;
  if (!attempt) {
    return { ok: false, status: 404, error: 'Submission not found' };
  }

  const [{ data: assessment, error: assessErr }, { data: questions, error: qErr }] = await Promise.all([
    db
      .from('lms_assessment')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('id', attempt.assessment_id)
      .maybeSingle(),
    db
      .from('lms_assessment_question')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('assessment_id', attempt.assessment_id)
      .order('sort_order', { ascending: true }),
  ]);
  if (assessErr) throw assessErr;
  if (qErr) throw qErr;
  if (!assessment) {
    return { ok: false, status: 404, error: 'Assessment not found' };
  }

  const questionList = questions || [];
  const existingMarks =
    attempt.question_marks && typeof attempt.question_marks === 'object'
      ? { ...attempt.question_marks }
      : {};
  const incomingMarks =
    payload.question_marks && typeof payload.question_marks === 'object'
      ? payload.question_marks
      : {};

  const nowIso = new Date().toISOString();
  let autoScore = 0;
  let manualScore = 0;
  let maxScore = 0;

  for (const q of questionList) {
    const pts = roundScore(q.points ?? 1);
    maxScore = roundScore(maxScore + pts);

    if (OBJECTIVE_QUESTION_TYPES.includes(q.question_type)) {
      const existing = existingMarks[q.id] || {};
      const earned = roundScore(existing.score ?? 0);
      autoScore = roundScore(autoScore + earned);
      existingMarks[q.id] = {
        ...existing,
        auto: true,
        score: earned,
        max_points: pts,
        needs_manual_marking: false,
      };
    } else {
      const incoming = incomingMarks[q.id];
      const existing = existingMarks[q.id] || {};
      const rawScore =
        incoming && incoming.score !== undefined && incoming.score !== '' && incoming.score !== null
          ? Number(incoming.score)
          : existing.score !== undefined && existing.score !== null
            ? Number(existing.score)
            : 0;

      if (!Number.isFinite(rawScore) || rawScore < 0 || rawScore > pts) {
        return {
          ok: false,
          status: 400,
          error: `Score for "${q.prompt.slice(0, 60)}" must be between 0 and ${pts}`,
        };
      }
      const earned = roundScore(rawScore);
      manualScore = roundScore(manualScore + earned);
      existingMarks[q.id] = {
        ...existing,
        auto: false,
        question_type: q.question_type,
        score: earned,
        max_points: pts,
        needs_manual_marking: false,
        feedback:
          incoming && typeof incoming.feedback === 'string'
            ? incoming.feedback.trim().slice(0, 2000)
            : existing.feedback || '',
        marked_at: nowIso,
        marked_by_name: actor?.actor_name || null,
      };
    }
  }

  // Assignment-only (no separate questions): accept direct manual_score
  if (assessment.assessment_type === 'assignment' && questionList.length === 0) {
    const configuredMax = Number(assessment?.settings?.max_score ?? attempt.max_score ?? 100);
    maxScore = Number.isFinite(configuredMax) && configuredMax >= 0 ? roundScore(configuredMax) : 100;
    const rawDirect =
      payload.manual_score !== undefined && payload.manual_score !== '' && payload.manual_score !== null
        ? Number(payload.manual_score)
        : attempt.manual_score != null
          ? Number(attempt.manual_score)
          : decision === 'passed'
            ? maxScore
            : 0;
    if (!Number.isFinite(rawDirect) || rawDirect < 0 || rawDirect > maxScore) {
      return {
        ok: false,
        status: 400,
        error: `Score must be between 0 and ${maxScore}`,
      };
    }
    manualScore = roundScore(rawDirect);
  }

  const totalScore = roundScore(autoScore + manualScore);
  const scorePercent = maxScore > 0 ? clampPercent((totalScore / maxScore) * 100) : decision === 'passed' ? 100 : 0;
  const passed = decision === 'passed';
  const feedback = typeof payload.feedback === 'string' ? payload.feedback.trim().slice(0, 5000) : '';

  const attemptPatch = {
    status: decision,
    question_marks: existingMarks,
    auto_score: autoScore,
    manual_score: manualScore,
    total_score: totalScore,
    max_score: maxScore,
    score_percent: scorePercent,
    passed,
    feedback,
    marked_by_kind: actor?.actor_kind || 'system',
    marked_by_id: actor?.actor_id || null,
    marked_by_name: actor?.actor_name || null,
    marked_at: nowIso,
    updated_at: nowIso,
  };

  const { error: updAttemptErr } = await db
    .from('lms_assessment_attempt')
    .update(attemptPatch)
    .eq('tenant_id', tenantId)
    .eq('id', attemptId);
  if (updAttemptErr) throw updAttemptErr;

  // Keep linked assignment submission in sync if one exists
  const { data: linkedSub } = await db
    .from('lms_assignment_submission')
    .select('id')
    .eq('tenant_id', tenantId)
    .eq('attempt_id', attemptId)
    .maybeSingle();

  if (linkedSub) {
    const { error: updSubErr } = await db
      .from('lms_assignment_submission')
      .update({
        status: decision,
        score: totalScore,
        max_score: maxScore,
        feedback,
        marked_by_kind: actor?.actor_kind || 'system',
        marked_by_id: actor?.actor_id || null,
        marked_by_name: actor?.actor_name || null,
        marked_at: nowIso,
        updated_at: nowIso,
      })
      .eq('tenant_id', tenantId)
      .eq('id', linkedSub.id);
    if (updSubErr) throw updSubErr;
  }

  await writeLmsAuditLog(db, {
    tenantId,
    entityType: 'assessment_attempt',
    entityId: attemptId,
    action: 'attempt_marked',
    summary: `Marked attempt #${attempt.attempt_number} for "${assessment.title}" as ${decision} (${scorePercent}%)`,
    actor,
    details: {
      assessmentId: assessment.id,
      courseId: assessment.course_id,
      memberId: attempt.member_id,
      decision,
      autoScore,
      manualScore,
      totalScore,
      maxScore,
      scorePercent,
    },
  });

  // Trigger automatic completion evaluation when manual marking approves a submission
  let completionEvaluation = null;
  if (decision === 'passed') {
    try {
      const { evaluateEnrolmentCompletion } = await import('./lmsCompletionService.js');
      completionEvaluation = await evaluateEnrolmentCompletion(db, tenantId, attempt.enrolment_id, {
        actor,
      });
    } catch (compErr) {
      console.error('[lmsAssessmentService] Non-fatal completion evaluation error after marking:', compErr?.message || compErr);
    }
  }

  const detail = await getMarkingSubmissionDetail(db, tenantId, attemptId);
  if (detail.ok && completionEvaluation) {
    return { ...detail, completion_evaluation: completionEvaluation };
  }
  return detail;
}

/**
 * Generate a short-lived signed download URL for an attachment belonging to a
 * specific tenant attempt. Verifies both tenant prefix and actual ownership
 * on the attempt before signing.
 */
export async function createMarkingAttachmentDownloadUrl(
  db,
  storageClient,
  tenantId,
  attemptId,
  storagePath
) {
  const cleanPath = String(storagePath || '').trim();
  if (!cleanPath || !cleanPath.startsWith(`${tenantId}/lms-submissions/`) || cleanPath.includes('..')) {
    return { ok: false, status: 400, error: 'Invalid submission attachment path' };
  }

  const { data: attempt, error: attErr } = await db
    .from('lms_assessment_attempt')
    .select('id, tenant_id, answers')
    .eq('tenant_id', tenantId)
    .eq('id', attemptId)
    .maybeSingle();
  if (attErr) throw attErr;
  if (!attempt) {
    return { ok: false, status: 404, error: 'Submission not found' };
  }

  const { data: submission } = await db
    .from('lms_assignment_submission')
    .select('id, attachments')
    .eq('tenant_id', tenantId)
    .eq('attempt_id', attemptId)
    .maybeSingle();

  const attachments = extractAllAttemptAttachments(attempt, submission);
  const matched = attachments.find((a) => a.storage_path === cleanPath);
  if (!matched) {
    return { ok: false, status: 404, error: 'Attachment not found on this submission' };
  }

  const expiresIn = 300; // 5 minutes
  const { data, error } = await storageClient
    .from('private-uploads')
    .createSignedUrl(cleanPath, expiresIn, { download: matched.file_name || true });

  if (error || !data?.signedUrl) {
    return {
      ok: false,
      status: 500,
      error: error?.message || 'Failed to generate download link',
    };
  }

  return {
    ok: true,
    status: 200,
    signedUrl: data.signedUrl,
    expiresIn,
    fileName: matched.file_name,
  };
}
