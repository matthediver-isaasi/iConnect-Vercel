/**
 * Pure shared helpers for deriving mandatory completion requirements and
 * scheduled drip-release items directly from a course's Content tab structure.
 *
 * Used by both the Course Editor Completion tab (read-only summary) and the
 * server-side idempotent completion engine so UI and backend never drift.
 */

export const MANUAL_ASSESSMENT_QUESTION_TYPES = Object.freeze([
  'short_text',
  'long_text',
  'file_upload',
]);

export function flattenCourseLessons(course = {}) {
  const ordered = [];
  const seen = new Set();

  const modules = Array.isArray(course.modules) ? course.modules : [];
  for (const mod of modules) {
    const modLessons = Array.isArray(mod.lessons) ? mod.lessons : [];
    for (const lesson of modLessons) {
      if (!lesson?.id || seen.has(lesson.id)) continue;
      seen.add(lesson.id);
      ordered.push({
        ...lesson,
        module_id: mod.id,
        module_title: mod.title || 'Untitled Module',
      });
    }
  }

  const standalone = Array.isArray(course.standalone_lessons) ? course.standalone_lessons : [];
  for (const lesson of standalone) {
    if (!lesson?.id || seen.has(lesson.id)) continue;
    seen.add(lesson.id);
    ordered.push({
      ...lesson,
      module_id: null,
      module_title: null,
    });
  }

  // Fallback if caller supplied a flat `lessons` array without modules/standalone_lessons
  if (ordered.length === 0 && Array.isArray(course.lessons)) {
    const moduleTitleById = new Map(modules.map((m) => [m.id, m.title || 'Untitled Module']));
    for (const lesson of course.lessons) {
      if (!lesson?.id || seen.has(lesson.id)) continue;
      seen.add(lesson.id);
      ordered.push({
        ...lesson,
        module_title: lesson.module_id ? moduleTitleById.get(lesson.module_id) || null : null,
      });
    }
  }

  return ordered;
}

export function assessmentRequiresManualMarking(assessment) {
  if (!assessment) return false;
  if (assessment.assessment_type === 'assignment') return true;
  const questions = Array.isArray(assessment.questions) ? assessment.questions : [];
  return questions.some((q) => MANUAL_ASSESSMENT_QUESTION_TYPES.includes(q.question_type));
}

/**
 * Derive all mandatory completion criteria and scheduled drip-release items
 * from the course's Content tab structure (zero duplicate configuration).
 */
export function deriveCourseCompletionRequirements(course = {}) {
  const modules = Array.isArray(course.modules) ? course.modules : [];
  const allLessons = flattenCourseLessons(course);

  const requiredLessons = [];
  const optionalLessons = [];
  const videoThresholds = [];
  const requiredQuizzes = [];
  const requiredAssignments = [];
  const linkedEvents = [];
  const seenAssessmentIds = new Set();

  for (const lesson of allLessons) {
    const isLessonRequired = lesson.is_required !== false;
    const blocks = Array.isArray(lesson.blocks) ? lesson.blocks : [];

    const lessonVideoThresholds = [];
    const lessonAssessments = [];
    const lessonEvents = [];

    for (const block of blocks) {
      const content = block?.content && typeof block.content === 'object' ? block.content : {};

      if (block.block_type === 'video' && isLessonRequired && content.source !== 'external' && content.watch_threshold_enabled) {
        const thresholdPercent = Math.min(
          100,
          Math.max(1, Math.round(Number(content.watch_threshold_percent) || 90))
        );
        const item = {
          block_id: block.id,
          lesson_id: lesson.id,
          lesson_title: lesson.title || 'Untitled Lesson',
          module_title: lesson.module_title || null,
          title: block.title || block.video_asset?.title || 'Hosted Video',
          video_asset_id: block.video_asset_id || content.video_asset_id || null,
          threshold_percent: thresholdPercent,
        };
        videoThresholds.push(item);
        lessonVideoThresholds.push(item);
      }

      if ((block.block_type === 'quiz' || block.block_type === 'assignment') && block.assessment) {
        const assessment = block.assessment;
        const isAssessmentRequired = assessment.is_required !== false && isLessonRequired;
        if (isAssessmentRequired && !seenAssessmentIds.has(assessment.id)) {
          seenAssessmentIds.add(assessment.id);
          const requiresManual = assessmentRequiresManualMarking(assessment);
          const item = {
            assessment_id: assessment.id,
            block_id: block.id,
            lesson_id: lesson.id,
            lesson_title: lesson.title || 'Untitled Lesson',
            module_title: lesson.module_title || null,
            title: assessment.title || block.title || (assessment.assessment_type === 'assignment' ? 'Assignment' : 'Quiz'),
            assessment_type: assessment.assessment_type || block.block_type,
            passing_score_percent:
              assessment.passing_score_percent != null ? Number(assessment.passing_score_percent) : null,
            requires_manual_marking: requiresManual,
          };
          if (item.assessment_type === 'assignment' || requiresManual) {
            requiredAssignments.push(item);
          } else {
            requiredQuizzes.push(item);
          }
          lessonAssessments.push(item);
        }
      }

      if (block.block_type === 'event_webinar' && isLessonRequired && content.event_id) {
        const item = {
          block_id: block.id,
          lesson_id: lesson.id,
          lesson_title: lesson.title || 'Untitled Lesson',
          module_title: lesson.module_title || null,
          event_id: content.event_id,
          event_kind: content.event_kind === 'complex_event' ? 'complex_event' : 'event',
          event_title: content.event_title || block.title || 'Linked Event / Webinar',
          event_start_date: content.event_start_date || null,
        };
        linkedEvents.push(item);
        lessonEvents.push(item);
      }
    }

    const lessonSummary = {
      lesson_id: lesson.id,
      title: lesson.title || 'Untitled Lesson',
      module_id: lesson.module_id || null,
      module_title: lesson.module_title || null,
      is_required: isLessonRequired,
      video_thresholds: lessonVideoThresholds,
      assessments: lessonAssessments,
      linked_events: lessonEvents,
    };

    if (isLessonRequired) {
      requiredLessons.push(lessonSummary);
    } else {
      optionalLessons.push(lessonSummary);
    }
  }

  // Drip-release items (date-based or days-after-enrolment)
  const dripItems = [];
  for (const mod of modules) {
    if (mod.availability_mode === 'specific_date' || mod.availability_mode === 'days_after_enrolment') {
      dripItems.push({
        target_type: 'module',
        target_id: mod.id,
        title: mod.title || 'Untitled Module',
        availability_mode: mod.availability_mode,
        availability_days_after_enrolment: mod.availability_days_after_enrolment ?? null,
        availability_date: mod.availability_date || null,
      });
    }
  }
  for (const lesson of allLessons) {
    if (lesson.availability_mode === 'specific_date' || lesson.availability_mode === 'days_after_enrolment') {
      dripItems.push({
        target_type: 'lesson',
        target_id: lesson.id,
        title: lesson.title || 'Untitled Lesson',
        module_title: lesson.module_title || null,
        availability_mode: lesson.availability_mode,
        availability_days_after_enrolment: lesson.availability_days_after_enrolment ?? null,
        availability_date: lesson.availability_date || null,
      });
    }
  }

  const totalMandatoryCount = requiredLessons.length;

  return {
    total_lessons: allLessons.length,
    required_lessons: requiredLessons,
    optional_lessons: optionalLessons,
    video_thresholds: videoThresholds,
    required_quizzes: requiredQuizzes,
    required_assignments: requiredAssignments,
    linked_events: linkedEvents,
    drip_items: dripItems,
    has_mandatory_requirements: totalMandatoryCount > 0,
  };
}

export function normalizeCompletionRules(rawRules = {}, course = {}, tenantDefaults = {}) {
  const rules = rawRules && typeof rawRules === 'object' ? rawRules : {};
  const hasCpdPoints = course.cpd_points != null && Number(course.cpd_points) > 0;
  const hasCertTemplate = Boolean(course.certificate_template_id);

  return {
    cpd_enabled: rules.cpd_enabled !== undefined ? Boolean(rules.cpd_enabled) : hasCpdPoints,
    cpd_activity_title: typeof rules.cpd_activity_title === 'string' ? rules.cpd_activity_title.trim() : '',
    certificate_enabled:
      rules.certificate_enabled !== undefined ? Boolean(rules.certificate_enabled) : hasCertTemplate,
    completion_email_enabled: Boolean(rules.completion_email_enabled),
    completion_email_subject:
      typeof rules.completion_email_subject === 'string' ? rules.completion_email_subject.trim() : '',
    completion_email_body:
      typeof rules.completion_email_body === 'string' ? rules.completion_email_body.trim() : '',
    attach_certificate_to_email: rules.attach_certificate_to_email !== false,
    drip_notifications_enabled:
      rules.drip_notifications_enabled !== undefined
        ? Boolean(rules.drip_notifications_enabled)
        : Boolean(tenantDefaults?.default_drip_notifications_enabled ?? true),
  };
}
