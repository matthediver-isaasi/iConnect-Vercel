/**
 * LMS Learner Experience & Course Player Domain Service
 *
 * Implements:
 * - Course Catalogue listing & detail with server-side visibility, eligibility,
 *   pricing, CPD metadata, and prerequisite completion status
 * - My Learning dashboard (progress, resume target, upcoming drip releases,
 *   access expiry, assessment results & feedback, and certificates)
 * - Server-enforced Course Player outline & lesson content delivery combining
 *   module drip rules, lesson drip rules, sequential learning, and access expiry
 * - Signed Mux playback token issuance for authorised lessons
 * - Anti-skip watched-segment merging & resume position persistence
 * - Lesson completion enforcement (video watch threshold + required assessments)
 * - Admin Learner Preview mode (works on draft/archived courses without writing learner progress)
 */

import {
  getTenantLearningSettings,
  isUuid,
  writeLmsAuditLog,
} from './lmsService.js';
import {
  evaluateCoursePrerequisites,
  evaluateLearnerCourseAccess,
  extractCourseAccessConfig,
  learnerMatchesRestrictions,
  resolveLearnerProfile,
} from './lmsAccessService.js';
import { createSignedPlaybackTokens as defaultCreateSignedPlaybackTokens } from './muxService.js';
import { getMuxConfig as defaultGetMuxConfig } from './muxConfig.js';
import {
  getUtcDateString,
  recordTenantVideoUsageDelta as defaultRecordTenantVideoUsageDelta,
} from './videoUsage.js';

const MERGE_GAP_TOLERANCE_SECONDS = 1.5;
const MAX_SINGLE_SEGMENT_SECONDS = 600; // 10 min cap per single continuous report

function round2(num) {
  const n = Number(num);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function toTimestampMs(value) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  const ms = d.getTime();
  return Number.isFinite(ms) ? ms : null;
}

function formatHumanDate(isoOrDate) {
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function formatDaysRemaining(targetMs, nowMs) {
  const diffMs = Math.max(0, targetMs - nowMs);
  const days = Math.ceil(diffMs / (24 * 60 * 60 * 1000));
  return days === 1 ? '1 day' : `${days} days`;
}

/**
 * Normalize and merge watched video segments into non-overlapping sorted [start, end] pairs.
 * Prevents skipping to the end from satisfying a viewing threshold because only genuinely
 * watched continuous intervals contribute to total unique watched seconds.
 *
 * @param {Array} existingSegments - Previously persisted [[start, end], ...]
 * @param {Array} newSegments - Incoming [{ startSeconds, endSeconds } | [start, end], ...]
 * @param {object} options
 * @returns {{ segments: Array<[number, number]>, watchedSeconds: number, watchedPercent: number, thresholdMet: boolean }}
 */
export function mergeWatchedSegments(
  existingSegments = [],
  newSegments = [],
  {
    durationSeconds = null,
    thresholdPercent = 90,
    previousThresholdMet = false,
    maxSingleSegmentSeconds = MAX_SINGLE_SEGMENT_SECONDS,
  } = {}
) {
  const dur =
    durationSeconds !== null && durationSeconds !== undefined && Number.isFinite(Number(durationSeconds))
      ? Math.max(0, Number(durationSeconds))
      : null;

  const parseSegment = (raw, enforceSingleCap = false) => {
    let start;
    let end;
    if (Array.isArray(raw) && raw.length >= 2) {
      start = Number(raw[0]);
      end = Number(raw[1]);
    } else if (raw && typeof raw === 'object') {
      start = Number(raw.startSeconds ?? raw.start ?? raw[0]);
      end = Number(raw.endSeconds ?? raw.end ?? raw[1]);
    } else {
      return null;
    }

    if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
    start = Math.max(0, start);
    end = Math.max(0, end);
    if (dur !== null && dur > 0) {
      start = Math.min(dur, start);
      end = Math.min(dur, end);
    }
    if (end <= start) return null;

    const span = end - start;
    if (span < 0.25) return null;
    if (enforceSingleCap && span > maxSingleSegmentSeconds) {
      return null;
    }
    return [round2(start), round2(end)];
  };

  const all = [];
  for (const seg of Array.isArray(existingSegments) ? existingSegments : []) {
    const parsed = parseSegment(seg, false);
    if (parsed) all.push(parsed);
  }
  for (const seg of Array.isArray(newSegments) ? newSegments : []) {
    const parsed = parseSegment(seg, true);
    if (parsed) all.push(parsed);
  }

  if (all.length === 0) {
    return {
      segments: [],
      watchedSeconds: 0,
      watchedPercent: 0,
      thresholdMet: Boolean(previousThresholdMet),
    };
  }

  all.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const merged = [all[0]];
  for (let i = 1; i < all.length; i++) {
    const [start, end] = all[i];
    const last = merged[merged.length - 1];
    if (start <= last[1] + MERGE_GAP_TOLERANCE_SECONDS) {
      last[1] = round2(Math.max(last[1], end));
    } else {
      merged.push([start, end]);
    }
  }

  let watchedSeconds = 0;
  for (const [s, e] of merged) {
    watchedSeconds += Math.max(0, e - s);
  }
  watchedSeconds = round2(watchedSeconds);

  let watchedPercent = 0;
  if (dur !== null && dur > 0) {
    // Allow 1.5s tolerance at the very end of a video so 99.x% naturally reaches 100%
    const effectiveWatched = watchedSeconds + 1.5 >= dur ? dur : watchedSeconds;
    watchedPercent = Math.min(100, round2((effectiveWatched / dur) * 100));
  }

  const reqThreshold =
    thresholdPercent !== null && thresholdPercent !== undefined && Number.isFinite(Number(thresholdPercent))
      ? Math.min(100, Math.max(1, Number(thresholdPercent)))
      : 90;

  const thresholdMet = Boolean(previousThresholdMet) || watchedPercent >= reqThreshold;

  return {
    segments: merged,
    watchedSeconds,
    watchedPercent,
    thresholdMet,
  };
}

/**
 * Evaluate a single module or lesson's availability rule.
 */
export function evaluateAvailabilityRule(
  item,
  {
    enrolledAt = null,
    now = new Date(),
    previousCompleted = true,
    previousTitle = null,
    itemKind = 'lesson',
  } = {}
) {
  const mode = item?.availability_mode || 'immediate';
  const nowMs = toTimestampMs(now) ?? Date.now();

  if (mode === 'days_after_enrolment') {
    const days = Number(item?.availability_days_after_enrolment ?? 0);
    const enrolledMs = toTimestampMs(enrolledAt) ?? nowMs;
    if (days > 0) {
      const unlockMs = enrolledMs + days * 24 * 60 * 60 * 1000;
      if (unlockMs > nowMs) {
        const unlockAt = new Date(unlockMs).toISOString();
        return {
          unlocked: false,
          reasonCode: 'DRIP_DAYS_AFTER_ENROLMENT',
          unlockAt,
          message: `Unlocks in ${formatDaysRemaining(unlockMs, nowMs)} (${formatHumanDate(unlockAt)})`,
        };
      }
    }
    return { unlocked: true, reasonCode: null, unlockAt: null, message: null };
  }

  if (mode === 'specific_date') {
    const unlockMs = toTimestampMs(item?.availability_date);
    if (unlockMs !== null && unlockMs > nowMs) {
      const unlockAt = new Date(unlockMs).toISOString();
      return {
        unlocked: false,
        reasonCode: 'DRIP_SPECIFIC_DATE',
        unlockAt,
        message: `Available from ${formatHumanDate(unlockAt)}`,
      };
    }
    return { unlocked: true, reasonCode: null, unlockAt: null, message: null };
  }

  if (mode === 'after_previous') {
    if (!previousCompleted) {
      return {
        unlocked: false,
        reasonCode: 'AFTER_PREVIOUS_INCOMPLETE',
        unlockAt: null,
        message: previousTitle
          ? `Complete "${previousTitle}" to unlock this ${itemKind}`
          : `Complete the previous ${itemKind} to unlock`,
      };
    }
    return { unlocked: true, reasonCode: null, unlockAt: null, message: null };
  }

  return { unlocked: true, reasonCode: null, unlockAt: null, message: null };
}

/**
 * Compute authoritative server-side lock states, completion status, progress percentage,
 * upcoming drip releases, and resume target for an entire course outline.
 */
export function computeCourseLockStates({
  course = {},
  modules = [],
  standaloneLessons = [],
  enrolment = null,
  lessonProgressById = new Map(),
  now = new Date(),
  isPreview = false,
} = {}) {
  const nowMs = toTimestampMs(now) ?? Date.now();
  const enrolledAt = enrolment?.enrolled_at || now;
  const sequentialLearning = Boolean(course?.sequential_learning);

  const isExpired =
    !isPreview &&
    Boolean(
      enrolment &&
        (enrolment.status === 'expired' ||
          (enrolment.expires_at && toTimestampMs(enrolment.expires_at) <= nowMs))
    );

  const sortedStandalone = [...(standaloneLessons || [])].sort(
    (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)
  );
  const sortedModules = [...(modules || [])].sort(
    (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)
  );

  const isLessonCompleted = (lessonId) => {
    const lp = lessonProgressById instanceof Map ? lessonProgressById.get(lessonId) : lessonProgressById?.[lessonId];
    return lp?.status === 'completed';
  };
  const getLessonProgress = (lessonId) => {
    return lessonProgressById instanceof Map ? lessonProgressById.get(lessonId) : lessonProgressById?.[lessonId] || null;
  };

  let prevLessonCompleted = true;
  let prevLessonTitle = null;

  const upcomingReleases = [];
  const flatLessons = [];
  const lessonStateById = new Map();

  const evaluateLessonItem = (lesson, parentModuleState = null) => {
    const lp = getLessonProgress(lesson.id);
    const completed = lp?.status === 'completed';
    const inProgress = lp?.status === 'in_progress';

    let unlocked = true;
    let reasonCode = null;
    let unlockAt = null;
    let lockMessage = null;

    if (isExpired) {
      unlocked = false;
      reasonCode = 'ACCESS_EXPIRED';
      lockMessage = enrolment?.expires_at
        ? `Your course access expired on ${formatHumanDate(enrolment.expires_at)}.`
        : 'Your course access has expired.';
    } else if (parentModuleState && !parentModuleState.unlocked) {
      unlocked = false;
      reasonCode = parentModuleState.reason_code || 'MODULE_LOCKED';
      unlockAt = parentModuleState.unlock_at || null;
      lockMessage = parentModuleState.lock_message || 'This module is currently locked.';
    } else {
      const ruleEval = evaluateAvailabilityRule(lesson, {
        enrolledAt,
        now,
        previousCompleted: prevLessonCompleted,
        previousTitle: prevLessonTitle,
        itemKind: 'lesson',
      });
      if (!ruleEval.unlocked) {
        unlocked = false;
        reasonCode = ruleEval.reasonCode;
        unlockAt = ruleEval.unlockAt;
        lockMessage = ruleEval.message;
      } else if (sequentialLearning && !prevLessonCompleted) {
        unlocked = false;
        reasonCode = 'SEQUENTIAL_LOCKED';
        lockMessage = prevLessonTitle
          ? `Complete "${prevLessonTitle}" first to continue in order`
          : 'Complete the previous lesson first';
      }
    }

    if (unlockAt && toTimestampMs(unlockAt) > nowMs) {
      upcomingReleases.push({
        target_type: 'lesson',
        target_id: lesson.id,
        title: lesson.title,
        module_title: parentModuleState?.title || null,
        unlock_at: unlockAt,
      });
    }

    const effectiveUnlocked = isPreview ? true : unlocked;
    const state = {
      id: lesson.id,
      module_id: lesson.module_id || null,
      module_title: parentModuleState?.title || null,
      title: lesson.title,
      summary: lesson.summary || '',
      sort_order: lesson.sort_order ?? 0,
      estimated_duration_minutes: lesson.estimated_duration_minutes ?? null,
      is_required: lesson.is_required !== false,
      availability_mode: lesson.availability_mode || 'immediate',
      availability_days_after_enrolment: lesson.availability_days_after_enrolment ?? null,
      availability_date: lesson.availability_date || null,
      status: completed ? 'completed' : inProgress ? 'in_progress' : 'not_started',
      completed,
      completed_at: lp?.completed_at || null,
      last_accessed_at: lp?.last_accessed_at || null,
      unlocked: effectiveUnlocked,
      would_be_locked_for_learner: !unlocked,
      lock_reason_code: unlocked ? null : reasonCode,
      unlock_at: unlockAt,
      lock_message: unlocked ? null : lockMessage,
    };

    lessonStateById.set(lesson.id, state);
    flatLessons.push(state);

    // Advance sequential tracker (required lessons gate sequential progression; optional lessons don't block if skipped?
    // Standard sequential learning requires completing the previous lesson, or if optional, still tracks previous required/lesson)
    if (lesson.is_required !== false) {
      prevLessonCompleted = completed;
      prevLessonTitle = lesson.title;
    }

    return state;
  };

  // 1. Standalone lessons first
  const evaluatedStandalone = sortedStandalone.map((lesson) => evaluateLessonItem(lesson, null));

  // 2. Modules and their lessons
  let prevModuleCompleted = true;
  let prevModuleTitle = null;

  const evaluatedModules = sortedModules.map((mod) => {
    const modLessons = [...(mod.lessons || [])].sort(
      (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)
    );

    let modUnlocked = true;
    let modReasonCode = null;
    let modUnlockAt = null;
    let modLockMessage = null;

    if (isExpired) {
      modUnlocked = false;
      modReasonCode = 'ACCESS_EXPIRED';
      modLockMessage = enrolment?.expires_at
        ? `Your course access expired on ${formatHumanDate(enrolment.expires_at)}.`
        : 'Your course access has expired.';
    } else {
      const modRule = evaluateAvailabilityRule(mod, {
        enrolledAt,
        now,
        previousCompleted: prevModuleCompleted,
        previousTitle: prevModuleTitle,
        itemKind: 'module',
      });
      if (!modRule.unlocked) {
        modUnlocked = false;
        modReasonCode = modRule.reasonCode;
        modUnlockAt = modRule.unlockAt;
        modLockMessage = modRule.message;
      } else if (sequentialLearning && !prevModuleCompleted) {
        modUnlocked = false;
        modReasonCode = 'SEQUENTIAL_LOCKED';
        modLockMessage = prevModuleTitle
          ? `Complete all required lessons in "${prevModuleTitle}" to unlock this module`
          : 'Complete the previous module first';
      }
    }

    if (modUnlockAt && toTimestampMs(modUnlockAt) > nowMs) {
      upcomingReleases.push({
        target_type: 'module',
        target_id: mod.id,
        title: mod.title,
        module_title: mod.title,
        unlock_at: modUnlockAt,
      });
    }

    const parentStateForLessons = {
      title: mod.title,
      unlocked: modUnlocked,
      reason_code: modReasonCode,
      unlock_at: modUnlockAt,
      lock_message: modLockMessage,
    };

    const evaluatedLessons = modLessons.map((les) => evaluateLessonItem(les, parentStateForLessons));

    const requiredModLessons = evaluatedLessons.filter((l) => l.is_required);
    const modCompleted =
      requiredModLessons.length > 0
        ? requiredModLessons.every((l) => l.completed)
        : evaluatedLessons.every((l) => l.completed);

    prevModuleCompleted = modCompleted;
    prevModuleTitle = mod.title;

    return {
      id: mod.id,
      title: mod.title,
      description: mod.description || '',
      sort_order: mod.sort_order ?? 0,
      availability_mode: mod.availability_mode || 'immediate',
      availability_days_after_enrolment: mod.availability_days_after_enrolment ?? null,
      availability_date: mod.availability_date || null,
      unlocked: isPreview ? true : modUnlocked,
      would_be_locked_for_learner: !modUnlocked,
      lock_reason_code: modUnlocked ? null : modReasonCode,
      unlock_at: modUnlockAt,
      lock_message: modUnlocked ? null : modLockMessage,
      completed: modCompleted,
      completed_lessons_count: evaluatedLessons.filter((l) => l.completed).length,
      total_lessons_count: evaluatedLessons.length,
      lessons: evaluatedLessons,
    };
  });

  // Compute progress percentages
  const totalLessons = flatLessons.length;
  const completedLessons = flatLessons.filter((l) => l.completed).length;
  const requiredLessons = flatLessons.filter((l) => l.is_required);
  const completedRequiredLessons = requiredLessons.filter((l) => l.completed).length;

  const denom = requiredLessons.length > 0 ? requiredLessons.length : totalLessons;
  const numer = requiredLessons.length > 0 ? completedRequiredLessons : completedLessons;
  const progressPercent = denom > 0 ? round2((numer / denom) * 100) : 0;

  // Determine resume target:
  // 1. Most recently accessed unlocked incomplete lesson
  // 2. First unlocked incomplete lesson
  // 3. Most recently accessed unlocked lesson (e.g. for completed course review)
  // 4. First unlocked lesson
  const unlockedLessons = flatLessons.filter((l) => l.unlocked);
  const unlockedIncomplete = unlockedLessons.filter((l) => !l.completed);

  let resumeLesson = null;
  const accessedIncomplete = unlockedIncomplete
    .filter((l) => l.last_accessed_at)
    .sort((a, b) => (toTimestampMs(b.last_accessed_at) || 0) - (toTimestampMs(a.last_accessed_at) || 0));

  if (accessedIncomplete.length > 0) {
    resumeLesson = accessedIncomplete[0];
  } else if (unlockedIncomplete.length > 0) {
    resumeLesson = unlockedIncomplete[0];
  } else {
    const accessedAny = unlockedLessons
      .filter((l) => l.last_accessed_at)
      .sort((a, b) => (toTimestampMs(b.last_accessed_at) || 0) - (toTimestampMs(a.last_accessed_at) || 0));
    resumeLesson = accessedAny[0] || unlockedLessons[0] || flatLessons[0] || null;
  }

  upcomingReleases.sort((a, b) => (toTimestampMs(a.unlock_at) || 0) - (toTimestampMs(b.unlock_at) || 0));

  return {
    access_expired: isExpired,
    standalone_lessons: evaluatedStandalone,
    modules: evaluatedModules,
    flat_lessons: flatLessons,
    lesson_state_by_id: lessonStateById,
    total_lessons_count: totalLessons,
    completed_lessons_count: completedLessons,
    required_lessons_count: requiredLessons.length,
    completed_required_lessons_count: completedRequiredLessons,
    progress_percent: progressPercent,
    all_required_completed: requiredLessons.length > 0 ? completedRequiredLessons === requiredLessons.length : totalLessons > 0 && completedLessons === totalLessons,
    resume_lesson_id: resumeLesson?.id || null,
    resume_lesson_title: resumeLesson?.title || null,
    resume_module_title: resumeLesson?.module_title || null,
    upcoming_releases: upcomingReleases,
    next_drip_release: upcomingReleases[0] || null,
  };
}

/**
 * Evaluate whether a learner has satisfied all lesson-level completion requirements
 * (Mux video watch thresholds + required quizzes/assignments).
 */
export function evaluateLessonCompletionRequirements({
  blocks = [],
  videoProgressByBlockId = new Map(),
  assessmentPassedById = new Map(),
  defaultVideoThreshold = 90,
} = {}) {
  const unmet = [];

  for (const block of blocks || []) {
    const content = block?.content && typeof block.content === 'object' ? block.content : {};

    if (block.block_type === 'video' && content.source !== 'external' && content.watch_threshold_enabled) {
      const vp =
        videoProgressByBlockId instanceof Map
          ? videoProgressByBlockId.get(block.id)
          : videoProgressByBlockId?.[block.id];
      const threshold = Number(content.watch_threshold_percent || defaultVideoThreshold || 90);
      const watchedPct = vp ? Number(vp.watched_percent || 0) : 0;
      const met = Boolean(vp?.threshold_met) || watchedPct >= threshold;

      if (!met) {
        unmet.push({
          type: 'video_threshold',
          block_id: block.id,
          title: block.title || 'Lesson video',
          required_percent: threshold,
          watched_percent: watchedPct,
          message: `Watch at least ${threshold}% of "${block.title || 'the video'}" (currently ${Math.round(watchedPct)}%)`,
        });
      }
    }

    if ((block.block_type === 'quiz' || block.block_type === 'assignment') && block.assessment_id) {
      const isRequired = block.assessment?.is_required !== false && content.is_required !== false;
      if (isRequired) {
        const passed =
          assessmentPassedById instanceof Map
            ? Boolean(assessmentPassedById.get(block.assessment_id))
            : Boolean(assessmentPassedById?.[block.assessment_id]);
        if (!passed) {
          unmet.push({
            type: 'assessment_required',
            block_id: block.id,
            assessment_id: block.assessment_id,
            title: block.assessment?.title || block.title || (block.block_type === 'assignment' ? 'Assignment' : 'Quiz'),
            message: `Pass "${block.assessment?.title || block.title || (block.block_type === 'assignment' ? 'the assignment' : 'the quiz')}" before completing this lesson`,
          });
        }
      }
    }
  }

  return {
    canComplete: unmet.length === 0,
    unmetRequirements: unmet,
  };
}

/**
 * List visible Course Catalogue items for a public visitor or signed-in member.
 */
export async function listCatalogueCourses(
  db,
  tenantId,
  { memberId = null, isAdmin = false, search = '', category = '', now = new Date() } = {}
) {
  const [settings, learner, coursesRes, prereqsRes, enrolmentsRes, completionsRes, lessonsRes, modulesRes] =
    await Promise.all([
      getTenantLearningSettings(db, tenantId),
      resolveLearnerProfile(db, tenantId, memberId, { now }),
      db
        .from('lms_course')
        .select('*')
        .eq('tenant_id', tenantId)
        .eq('status', 'published')
        .order('published_at', { ascending: false, nullsFirst: false })
        .order('updated_at', { ascending: false }),
      db
        .from('lms_course_prerequisite')
        .select('course_id, prerequisite_course_id')
        .eq('tenant_id', tenantId),
      memberId
        ? db
            .from('lms_enrolment')
            .select('id, course_id, status, progress_percent, enrolled_at, completed_at, expires_at')
            .eq('tenant_id', tenantId)
            .eq('member_id', memberId)
        : { data: [], error: null },
      memberId
        ? db
            .from('lms_course_completion')
            .select('course_id, completed_at')
            .eq('tenant_id', tenantId)
            .eq('member_id', memberId)
        : { data: [], error: null },
      db.from('lms_lesson').select('id, course_id').eq('tenant_id', tenantId),
      db.from('lms_course_module').select('id, course_id').eq('tenant_id', tenantId),
    ]);

  if (coursesRes.error) throw coursesRes.error;
  if (prereqsRes.error) throw prereqsRes.error;
  if (enrolmentsRes.error) throw enrolmentsRes.error;
  if (completionsRes.error) throw completionsRes.error;
  if (lessonsRes.error) throw lessonsRes.error;
  if (modulesRes.error) throw modulesRes.error;

  const nowMs = toTimestampMs(now) ?? Date.now();
  const allPublished = coursesRes.data || [];

  // Map helper lookups
  const enrolmentByCourseId = new Map((enrolmentsRes.data || []).map((e) => [e.course_id, e]));
  const completedCourseIds = new Set();
  for (const row of completionsRes.data || []) completedCourseIds.add(row.course_id);
  for (const row of enrolmentsRes.data || []) {
    if (row.status === 'completed') completedCourseIds.add(row.course_id);
  }

  // Also load titles/slugs of any prerequisite courses (even if not in published list)
  const prereqIdsByCourseId = new Map();
  const allPrereqTargetIds = new Set();
  for (const edge of prereqsRes.data || []) {
    if (!prereqIdsByCourseId.has(edge.course_id)) prereqIdsByCourseId.set(edge.course_id, []);
    prereqIdsByCourseId.get(edge.course_id).push(edge.prerequisite_course_id);
    allPrereqTargetIds.add(edge.prerequisite_course_id);
  }

  const courseMetaById = new Map(allPublished.map((c) => [c.id, c]));
  const missingPrereqIds = [...allPrereqTargetIds].filter((id) => !courseMetaById.has(id));
  if (missingPrereqIds.length > 0) {
    const { data: extraCourses } = await db
      .from('lms_course')
      .select('id, title, slug, status')
      .eq('tenant_id', tenantId)
      .in('id', missingPrereqIds);
    for (const c of extraCourses || []) {
      courseMetaById.set(c.id, c);
    }
  }

  const lessonCountByCourseId = new Map();
  for (const l of lessonsRes.data || []) {
    lessonCountByCourseId.set(l.course_id, (lessonCountByCourseId.get(l.course_id) || 0) + 1);
  }
  const moduleCountByCourseId = new Map();
  for (const m of modulesRes.data || []) {
    moduleCountByCourseId.set(m.course_id, (moduleCountByCourseId.get(m.course_id) || 0) + 1);
  }

  const searchLower = String(search || '').trim().toLowerCase();
  const categoryFilter = String(category || '').trim().toLowerCase();

  const visibleCourses = [];
  const availableCategoriesSet = new Set();

  for (const course of allPublished) {
    const prereqIds = prereqIdsByCourseId.get(course.id) || [];
    const config = extractCourseAccessConfig(course, prereqIds);
    const enrolment = enrolmentByCourseId.get(course.id) || null;
    const isExpired = Boolean(
      enrolment &&
        (enrolment.status === 'expired' ||
          (enrolment.expires_at && toTimestampMs(enrolment.expires_at) <= nowMs))
    );
    const hasActiveEnrolment = Boolean(
      enrolment &&
        (enrolment.status === 'active' || enrolment.status === 'completed') &&
        !isExpired
    );

    let canView = false;
    if (isAdmin || hasActiveEnrolment) {
      canView = true;
    } else if (config.visibility === 'public') {
      canView = true;
    } else if (config.visibility === 'members_only') {
      canView = learner.isAuthenticated && learner.isMember;
    } else if (config.visibility === 'restricted') {
      canView = learnerMatchesRestrictions(learner, config.visibility_restrictions);
    }

    if (!canView) continue;

    if (course.category) {
      availableCategoriesSet.add(course.category);
    }

    if (categoryFilter && categoryFilter !== 'all') {
      if (String(course.category || '').trim().toLowerCase() !== categoryFilter) {
        continue;
      }
    }

    if (searchLower) {
      const haystack = [
        course.title,
        course.description,
        course.category,
        course.tutor_name,
        ...(Array.isArray(course.learning_objectives) ? course.learning_objectives : []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(searchLower)) continue;
    }

    // Prerequisites
    const prereqItems = prereqIds
      .map((pid) => {
        const target = courseMetaById.get(pid);
        if (!target) return null;
        return {
          course_id: target.id,
          title: target.title,
          slug: target.slug,
          completed: completedCourseIds.has(target.id),
        };
      })
      .filter(Boolean);
    const missingPrereqs = prereqItems.filter((p) => !p.completed);
    const prereqsSatisfied =
      prereqItems.length === 0
        ? true
        : config.prerequisite_mode === 'any'
          ? prereqItems.some((p) => p.completed)
          : missingPrereqs.length === 0;

    // Eligibility
    const eligMode = config.enrolment_eligibility.mode;
    const effectiveEligMode =
      eligMode === 'match_visibility'
        ? config.visibility === 'public'
          ? 'all_authenticated'
          : config.visibility === 'members_only'
            ? 'members_only'
            : config.visibility === 'restricted'
              ? 'restricted'
              : 'admin_only'
        : eligMode;

    let eligibleToEnrol = false;
    let requiresAccountRegistration = false;
    let reasonCode = null;
    let reasonMessage = null;

    if (config.enrolment_mode === 'admin_only' || effectiveEligMode === 'admin_only') {
      reasonCode = 'ADMIN_ONLY_ENROLMENT';
      reasonMessage = 'Enrolment is managed by an administrator.';
    } else if (!learner.isAuthenticated) {
      if (effectiveEligMode === 'all_authenticated') {
        requiresAccountRegistration = true;
        reasonCode = 'ACCOUNT_REGISTRATION_REQUIRED';
        reasonMessage = 'Sign in or create an account to enrol.';
      } else {
        reasonCode = 'MEMBERSHIP_REQUIRED';
        reasonMessage = 'Sign in with an eligible membership account to enrol.';
      }
    } else if (effectiveEligMode === 'all_authenticated') {
      eligibleToEnrol = true;
    } else if (effectiveEligMode === 'members_only') {
      if (learner.isMember) {
        eligibleToEnrol = true;
      } else {
        reasonCode = 'MEMBERSHIP_REQUIRED';
        reasonMessage = 'Open to members only.';
      }
    } else if (effectiveEligMode === 'restricted') {
      const restrictionSource =
        eligMode === 'match_visibility'
          ? config.visibility_restrictions
          : config.enrolment_eligibility;
      if (learnerMatchesRestrictions(learner, restrictionSource)) {
        eligibleToEnrol = true;
      } else {
        reasonCode = 'ELIGIBILITY_RESTRICTED';
        reasonMessage = 'Not available for your membership group or classification.';
      }
    }

    // Pricing
    const pricingTier = learner.isAuthenticated && learner.isMember ? 'member' : 'non_member';
    let applicablePrice = 0;
    let priceAvailable = true;
    if (config.enrolment_mode === 'paid') {
      if (pricingTier === 'member') {
        if (config.member_price_amount !== null) applicablePrice = config.member_price_amount;
        else if (config.non_member_price_amount !== null) applicablePrice = config.non_member_price_amount;
        else priceAvailable = false;
      } else {
        if (config.non_member_price_amount !== null) applicablePrice = config.non_member_price_amount;
        else if (config.member_price_amount !== null) applicablePrice = config.member_price_amount;
        else priceAvailable = false;
      }
    }
    const requiresPayment = config.enrolment_mode === 'paid' && applicablePrice > 0;

    let canEnrol = eligibleToEnrol && prereqsSatisfied && priceAvailable && !hasActiveEnrolment;
    if (hasActiveEnrolment) {
      canEnrol = false;
      reasonCode = 'ALREADY_ENROLLED';
      reasonMessage = 'You are enrolled in this course.';
    } else if (isExpired) {
      reasonCode = 'ACCESS_EXPIRED';
      reasonMessage = 'Your access to this course has expired.';
    } else if (eligibleToEnrol && !prereqsSatisfied) {
      canEnrol = false;
      reasonCode = 'PREREQUISITES_NOT_MET';
      reasonMessage =
        config.prerequisite_mode === 'any'
          ? 'Complete at least one prerequisite course to enrol.'
          : 'Complete all prerequisite courses to enrol.';
    }

    visibleCourses.push({
      id: course.id,
      title: course.title,
      slug: course.slug,
      description: course.description || '',
      learning_objectives: Array.isArray(course.learning_objectives) ? course.learning_objectives : [],
      banner_image_url: course.banner_image_url || null,
      category: course.category || null,
      estimated_duration_minutes: course.estimated_duration_minutes ?? null,
      tutor_name: course.tutor_name || null,
      tutor_title: course.tutor_title || null,
      tutor_avatar_url: course.tutor_avatar_url || null,
      cpd_points: course.cpd_points != null ? Number(course.cpd_points) : null,
      has_certificate: Boolean(course.certificate_template_id || settings.default_certificate_template_id),
      module_count: moduleCountByCourseId.get(course.id) || 0,
      lesson_count: lessonCountByCourseId.get(course.id) || 0,
      enrolment_mode: config.enrolment_mode,
      pricing: {
        currency: config.currency,
        pricing_tier: pricingTier,
        member_price_amount: config.member_price_amount,
        non_member_price_amount: config.non_member_price_amount,
        applicable_amount: applicablePrice,
        requires_payment: requiresPayment,
      },
      prerequisites: {
        required: prereqItems.length > 0,
        mode: config.prerequisite_mode,
        satisfied: prereqsSatisfied,
        items: prereqItems,
        missing: missingPrereqs,
      },
      access: {
        can_enrol: canEnrol,
        has_active_access: hasActiveEnrolment,
        access_expired: isExpired,
        requires_account_registration: requiresAccountRegistration,
        reason_code: reasonCode,
        reason_message: reasonMessage,
      },
      enrolment: enrolment
        ? {
            id: enrolment.id,
            status: isExpired && enrolment.status === 'active' ? 'expired' : enrolment.status,
            progress_percent: Number(enrolment.progress_percent || 0),
            enrolled_at: enrolment.enrolled_at,
            completed_at: enrolment.completed_at,
            expires_at: enrolment.expires_at,
          }
        : null,
    });
  }

  return {
    catalogue_title: settings.learner_catalogue_title || 'Course Catalogue',
    categories: [...availableCategoriesSet].sort((a, b) => a.localeCompare(b)),
    courses: visibleCourses,
    viewer: {
      is_authenticated: learner.isAuthenticated,
      is_member: learner.isMember,
    },
  };
}

/**
 * Get public/member catalogue detail for a single course (by slug or UUID).
 * Does NOT expose private lesson block content — only outline titles, counts,
 * objectives, pricing, CPD, and prerequisite status.
 */
export async function getCatalogueCourseDetail(
  db,
  tenantId,
  slugOrId,
  { memberId = null, isAdmin = false, now = new Date() } = {}
) {
  let query = db.from('lms_course').select('*').eq('tenant_id', tenantId);
  if (isUuid(slugOrId)) {
    query = query.eq('id', slugOrId);
  } else {
    query = query.eq('slug', String(slugOrId || '').trim());
  }
  const { data: course, error: courseErr } = await query.maybeSingle();
  if (courseErr) throw courseErr;
  if (!course) {
    return { ok: false, status: 404, error: 'Course not found' };
  }

  const accessEval = await evaluateLearnerCourseAccess(db, tenantId, course.id, {
    memberId,
    isAdmin,
    now,
  });
  if (!accessEval.ok) return accessEval;
  if (!accessEval.can_view) {
    return { ok: false, status: 404, error: 'Course not found' };
  }

  const [settings, modulesRes, lessonsRes] = await Promise.all([
    getTenantLearningSettings(db, tenantId),
    db
      .from('lms_course_module')
      .select('id, title, description, sort_order, availability_mode, availability_days_after_enrolment, availability_date')
      .eq('tenant_id', tenantId)
      .eq('course_id', course.id)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
    db
      .from('lms_lesson')
      .select('id, module_id, title, summary, sort_order, estimated_duration_minutes, is_required, availability_mode, availability_days_after_enrolment, availability_date')
      .eq('tenant_id', tenantId)
      .eq('course_id', course.id)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
  ]);

  if (modulesRes.error) throw modulesRes.error;
  if (lessonsRes.error) throw lessonsRes.error;

  const lessonsByModuleId = new Map();
  const standaloneLessons = [];
  for (const les of lessonsRes.data || []) {
    if (les.module_id) {
      if (!lessonsByModuleId.has(les.module_id)) lessonsByModuleId.set(les.module_id, []);
      lessonsByModuleId.get(les.module_id).push(les);
    } else {
      standaloneLessons.push(les);
    }
  }

  const outlineModules = (modulesRes.data || []).map((mod) => ({
    ...mod,
    lessons: lessonsByModuleId.get(mod.id) || [],
  }));

  return {
    ok: true,
    status: 200,
    course: {
      id: course.id,
      title: course.title,
      slug: course.slug,
      description: course.description || '',
      learning_objectives: Array.isArray(course.learning_objectives) ? course.learning_objectives : [],
      banner_image_url: course.banner_image_url || null,
      category: course.category || null,
      estimated_duration_minutes: course.estimated_duration_minutes ?? null,
      tutor_name: course.tutor_name || null,
      tutor_title: course.tutor_title || null,
      tutor_bio: course.tutor_bio || null,
      tutor_avatar_url: course.tutor_avatar_url || null,
      status: course.status,
      sequential_learning: Boolean(course.sequential_learning),
      cpd_points: course.cpd_points != null ? Number(course.cpd_points) : null,
      has_certificate: Boolean(course.certificate_template_id || settings.default_certificate_template_id),
      module_count: outlineModules.length,
      lesson_count: (lessonsRes.data || []).length,
      modules: outlineModules,
      standalone_lessons: standaloneLessons,
    },
    access: accessEval,
  };
}

/**
 * Load the signed-in learner's My Learning dashboard.
 */
export async function getMyLearningDashboard(
  db,
  tenantId,
  { memberId, statusFilter = 'all', search = '', now = new Date() } = {}
) {
  if (!memberId) {
    return { ok: false, status: 401, error: 'Authentication required' };
  }

  const [settings, enrolmentsRes] = await Promise.all([
    getTenantLearningSettings(db, tenantId),
    db
      .from('lms_enrolment')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('member_id', memberId)
      .neq('status', 'cancelled')
      .order('updated_at', { ascending: false }),
  ]);

  if (enrolmentsRes.error) throw enrolmentsRes.error;
  const enrolments = enrolmentsRes.data || [];

  if (enrolments.length === 0) {
    return {
      ok: true,
      status: 200,
      my_learning_title: settings.learner_my_learning_title || 'My Learning',
      continue_learning: null,
      summary: {
        total: 0,
        in_progress: 0,
        not_started: 0,
        completed: 0,
        expired: 0,
      },
      courses: [],
    };
  }

  const courseIds = [...new Set(enrolments.map((e) => e.course_id))];
  const enrolmentIds = enrolments.map((e) => e.id);

  const [
    coursesRes,
    modulesRes,
    lessonsRes,
    lessonProgRes,
    videoProgRes,
    assessmentsRes,
    attemptsRes,
    completionsRes,
  ] = await Promise.all([
    db.from('lms_course').select('*').eq('tenant_id', tenantId).in('id', courseIds),
    db
      .from('lms_course_module')
      .select('id, course_id, title, description, sort_order, availability_mode, availability_days_after_enrolment, availability_date')
      .eq('tenant_id', tenantId)
      .in('course_id', courseIds)
      .order('sort_order', { ascending: true }),
    db
      .from('lms_lesson')
      .select('id, course_id, module_id, title, summary, sort_order, estimated_duration_minutes, is_required, availability_mode, availability_days_after_enrolment, availability_date')
      .eq('tenant_id', tenantId)
      .in('course_id', courseIds)
      .order('sort_order', { ascending: true }),
    db
      .from('lms_lesson_progress')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('member_id', memberId)
      .in('enrolment_id', enrolmentIds),
    db
      .from('lms_video_progress')
      .select('enrolment_id, lesson_id, lesson_block_id, resume_position_seconds, watched_percent, threshold_met, last_watched_at')
      .eq('tenant_id', tenantId)
      .eq('member_id', memberId)
      .in('enrolment_id', enrolmentIds),
    db
      .from('lms_assessment')
      .select('id, course_id, lesson_id, title, assessment_type, passing_score_percent, is_required')
      .eq('tenant_id', tenantId)
      .in('course_id', courseIds),
    db
      .from('lms_assessment_attempt')
      .select('id, enrolment_id, assessment_id, attempt_number, status, score_percent, total_score, max_score, passed, feedback, submitted_at, marked_at, marked_by_name')
      .eq('tenant_id', tenantId)
      .eq('member_id', memberId)
      .in('enrolment_id', enrolmentIds)
      .order('attempt_number', { ascending: false }),
    db
      .from('lms_course_completion')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('member_id', memberId)
      .in('enrolment_id', enrolmentIds),
  ]);

  if (coursesRes.error) throw coursesRes.error;
  if (modulesRes.error) throw modulesRes.error;
  if (lessonsRes.error) throw lessonsRes.error;
  if (lessonProgRes.error) throw lessonProgRes.error;
  if (videoProgRes.error) throw videoProgRes.error;
  if (assessmentsRes.error) throw assessmentsRes.error;
  if (attemptsRes.error) throw attemptsRes.error;
  if (completionsRes.error) throw completionsRes.error;

  const courseById = new Map((coursesRes.data || []).map((c) => [c.id, c]));
  const completionByEnrolmentId = new Map((completionsRes.data || []).map((c) => [c.enrolment_id, c]));

  const modulesByCourseId = new Map();
  for (const m of modulesRes.data || []) {
    if (!modulesByCourseId.has(m.course_id)) modulesByCourseId.set(m.course_id, []);
    modulesByCourseId.get(m.course_id).push({ ...m, lessons: [] });
  }

  const moduleMap = new Map();
  for (const list of modulesByCourseId.values()) {
    for (const m of list) moduleMap.set(m.id, m);
  }

  const standaloneByCourseId = new Map();
  for (const l of lessonsRes.data || []) {
    if (l.module_id && moduleMap.has(l.module_id)) {
      moduleMap.get(l.module_id).lessons.push(l);
    } else {
      if (!standaloneByCourseId.has(l.course_id)) standaloneByCourseId.set(l.course_id, []);
      standaloneByCourseId.get(l.course_id).push(l);
    }
  }

  const lpByEnrolmentId = new Map();
  for (const lp of lessonProgRes.data || []) {
    if (!lpByEnrolmentId.has(lp.enrolment_id)) lpByEnrolmentId.set(lp.enrolment_id, new Map());
    lpByEnrolmentId.get(lp.enrolment_id).set(lp.lesson_id, lp);
  }

  const latestVideoByEnrolmentLesson = new Map();
  for (const vp of videoProgRes.data || []) {
    const key = `${vp.enrolment_id}:${vp.lesson_id}`;
    const prev = latestVideoByEnrolmentLesson.get(key);
    if (!prev || (toTimestampMs(vp.last_watched_at) || 0) > (toTimestampMs(prev.last_watched_at) || 0)) {
      latestVideoByEnrolmentLesson.set(key, vp);
    }
  }

  const assessmentsByCourseId = new Map();
  for (const a of assessmentsRes.data || []) {
    if (!assessmentsByCourseId.has(a.course_id)) assessmentsByCourseId.set(a.course_id, []);
    assessmentsByCourseId.get(a.course_id).push(a);
  }

  const latestAttemptByEnrolmentAssessment = new Map();
  for (const att of attemptsRes.data || []) {
    const key = `${att.enrolment_id}:${att.assessment_id}`;
    if (!latestAttemptByEnrolmentAssessment.has(key)) {
      latestAttemptByEnrolmentAssessment.set(key, att);
    }
  }

  const searchLower = String(search || '').trim().toLowerCase();
  const normalizedStatusFilter = String(statusFilter || 'all').trim().toLowerCase();

  const summary = {
    total: 0,
    in_progress: 0,
    not_started: 0,
    completed: 0,
    expired: 0,
  };

  const allItems = [];

  for (const enrolment of enrolments) {
    const course = courseById.get(enrolment.course_id);
    if (!course) continue;

    const lpMap = lpByEnrolmentId.get(enrolment.id) || new Map();
    const lockState = computeCourseLockStates({
      course,
      modules: modulesByCourseId.get(course.id) || [],
      standaloneLessons: standaloneByCourseId.get(course.id) || [],
      enrolment,
      lessonProgressById: lpMap,
      now,
      isPreview: false,
    });

    const completion = completionByEnrolmentId.get(enrolment.id) || null;
    const isCompleted = enrolment.status === 'completed' || Boolean(completion);
    const isExpired = lockState.access_expired && !isCompleted;

    let derivedStatus = 'not_started';
    if (isCompleted) {
      derivedStatus = 'completed';
    } else if (isExpired) {
      derivedStatus = 'expired';
    } else if (lockState.completed_lessons_count > 0 || lpMap.size > 0 || enrolment.started_at) {
      derivedStatus = 'in_progress';
    }

    summary.total += 1;
    if (derivedStatus === 'completed') summary.completed += 1;
    else if (derivedStatus === 'expired') summary.expired += 1;
    else if (derivedStatus === 'in_progress') summary.in_progress += 1;
    else summary.not_started += 1;

    // Assessment results for this course
    const courseAssessments = assessmentsByCourseId.get(course.id) || [];
    const assessmentResults = courseAssessments
      .map((a) => {
        const latest = latestAttemptByEnrolmentAssessment.get(`${enrolment.id}:${a.id}`);
        if (!latest) return null;
        return {
          assessment_id: a.id,
          title: a.title,
          assessment_type: a.assessment_type,
          attempt_number: latest.attempt_number,
          status: latest.status,
          score_percent: latest.score_percent != null ? Number(latest.score_percent) : null,
          total_score: latest.total_score != null ? Number(latest.total_score) : null,
          max_score: latest.max_score != null ? Number(latest.max_score) : null,
          passed: latest.passed,
          feedback: latest.feedback || null,
          submitted_at: latest.submitted_at,
          marked_at: latest.marked_at,
          marked_by_name: latest.marked_by_name || null,
        };
      })
      .filter(Boolean);

    // Last accessed timestamp across lesson progress
    let lastAccessedAt = enrolment.started_at || enrolment.enrolled_at;
    for (const lp of lpMap.values()) {
      const ts = toTimestampMs(lp.last_accessed_at);
      if (ts && ts > (toTimestampMs(lastAccessedAt) || 0)) {
        lastAccessedAt = lp.last_accessed_at;
      }
    }

    const resumeVideo = lockState.resume_lesson_id
      ? latestVideoByEnrolmentLesson.get(`${enrolment.id}:${lockState.resume_lesson_id}`)
      : null;

    const item = {
      enrolment_id: enrolment.id,
      course_id: course.id,
      title: course.title,
      slug: course.slug,
      category: course.category || null,
      banner_image_url: course.banner_image_url || null,
      estimated_duration_minutes: course.estimated_duration_minutes ?? null,
      cpd_points: course.cpd_points != null ? Number(course.cpd_points) : null,
      status: derivedStatus,
      enrolment_status: isExpired ? 'expired' : enrolment.status,
      enrolled_at: enrolment.enrolled_at,
      started_at: enrolment.started_at,
      completed_at: completion?.completed_at || enrolment.completed_at || null,
      expires_at: enrolment.expires_at || null,
      access_expired: isExpired,
      last_accessed_at: lastAccessedAt,
      progress_percent: isCompleted ? 100 : lockState.progress_percent,
      completed_lessons_count: lockState.completed_lessons_count,
      total_lessons_count: lockState.total_lessons_count,
      resume_target: lockState.resume_lesson_id
        ? {
            course_id: course.id,
            lesson_id: lockState.resume_lesson_id,
            lesson_title: lockState.resume_lesson_title,
            module_title: lockState.resume_module_title,
            video_resume_seconds: resumeVideo ? Number(resumeVideo.resume_position_seconds || 0) : 0,
            player_url: `/my-learning/courses/${course.id}/lessons/${lockState.resume_lesson_id}`,
          }
        : {
            course_id: course.id,
            lesson_id: null,
            lesson_title: null,
            module_title: null,
            video_resume_seconds: 0,
            player_url: `/my-learning/courses/${course.id}`,
          },
      next_drip_release: lockState.next_drip_release,
      upcoming_releases: lockState.upcoming_releases.slice(0, 3),
      assessment_results: assessmentResults,
      certificate: completion
        ? {
            certificate_number: completion.certificate_number || null,
            certificate_url: completion.certificate_url || null,
            certificate_issued_at: completion.certificate_issued_at || null,
            cpd_points_awarded:
              completion.cpd_points_awarded != null ? Number(completion.cpd_points_awarded) : null,
          }
        : null,
    };

    allItems.push(item);
  }

  // Pick prominent Continue Learning target: most recently accessed in-progress or not-started non-expired course
  const resumable = allItems
    .filter((i) => !i.access_expired && (i.status === 'in_progress' || i.status === 'not_started'))
    .sort((a, b) => {
      if (a.status === 'in_progress' && b.status !== 'in_progress') return -1;
      if (b.status === 'in_progress' && a.status !== 'in_progress') return 1;
      return (toTimestampMs(b.last_accessed_at) || 0) - (toTimestampMs(a.last_accessed_at) || 0);
    });
  const continueLearning = resumable[0] || null;

  const filtered = allItems.filter((item) => {
    if (normalizedStatusFilter && normalizedStatusFilter !== 'all') {
      if (item.status !== normalizedStatusFilter) return false;
    }
    if (searchLower) {
      const hay = `${item.title} ${item.category || ''}`.toLowerCase();
      if (!hay.includes(searchLower)) return false;
    }
    return true;
  });

  return {
    ok: true,
    status: 200,
    my_learning_title: settings.learner_my_learning_title || 'My Learning',
    continue_learning: continueLearning,
    summary,
    courses: filtered,
  };
}

/**
 * Internal helper to load a course's structure and enrolment context for the Course Player.
 */
async function loadPlayerContext(db, tenantId, courseId, { memberId = null, isPreview = false } = {}) {
  const { data: course, error: courseErr } = await db
    .from('lms_course')
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('id', courseId)
    .maybeSingle();
  if (courseErr) throw courseErr;
  if (!course) {
    return { ok: false, status: 404, error: 'Course not found' };
  }

  let enrolment = null;
  if (!isPreview) {
    if (!memberId) {
      return { ok: false, status: 401, error: 'Authentication required' };
    }
    const { data: enr, error: enrErr } = await db
      .from('lms_enrolment')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('course_id', courseId)
      .eq('member_id', memberId)
      .in('status', ['active', 'completed', 'expired'])
      .maybeSingle();
    if (enrErr) throw enrErr;
    if (!enr) {
      return {
        ok: false,
        status: 403,
        code: 'ENROLMENT_REQUIRED',
        error: 'You must be enrolled in this course to access its lessons.',
      };
    }
    enrolment = enr;
  }

  const [settings, modulesRes, lessonsRes, lessonProgRes, completionRes] = await Promise.all([
    getTenantLearningSettings(db, tenantId),
    db
      .from('lms_course_module')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('course_id', courseId)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
    db
      .from('lms_lesson')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('course_id', courseId)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
    enrolment
      ? db
          .from('lms_lesson_progress')
          .select('*')
          .eq('tenant_id', tenantId)
          .eq('enrolment_id', enrolment.id)
      : { data: [], error: null },
    enrolment
      ? db
          .from('lms_course_completion')
          .select('*')
          .eq('tenant_id', tenantId)
          .eq('enrolment_id', enrolment.id)
          .maybeSingle()
      : { data: null, error: null },
  ]);

  if (modulesRes.error) throw modulesRes.error;
  if (lessonsRes.error) throw lessonsRes.error;
  if (lessonProgRes.error) throw lessonProgRes.error;
  if (completionRes.error) throw completionRes.error;

  const lessonsByModule = new Map();
  const standaloneLessons = [];
  for (const les of lessonsRes.data || []) {
    if (les.module_id) {
      if (!lessonsByModule.has(les.module_id)) lessonsByModule.set(les.module_id, []);
      lessonsByModule.get(les.module_id).push(les);
    } else {
      standaloneLessons.push(les);
    }
  }

  const modules = (modulesRes.data || []).map((mod) => ({
    ...mod,
    lessons: lessonsByModule.get(mod.id) || [],
  }));

  const lessonProgressById = new Map((lessonProgRes.data || []).map((lp) => [lp.lesson_id, lp]));

  return {
    ok: true,
    course,
    enrolment,
    settings,
    modules,
    standaloneLessons,
    lessonProgressById,
    completion: completionRes.data || null,
  };
}

/**
 * Hydrate an authorised lesson's blocks with signed Mux tokens, video progress,
 * event registration/attendance status, and assessment summaries.
 */
async function hydrateLessonBlocks(
  db,
  tenantId,
  course,
  lesson,
  {
    enrolment = null,
    memberId = null,
    settings = {},
    isPreview = false,
    includePlaybackTokens = true,
    dependencies = {},
  } = {}
) {
  const env = dependencies.env ?? process.env;
  const signTokens = dependencies.createSignedPlaybackTokens ?? defaultCreateSignedPlaybackTokens;
  const getMuxCfg = dependencies.getMuxConfig ?? defaultGetMuxConfig;
  const recordDelta = dependencies.recordTenantVideoUsageDelta ?? defaultRecordTenantVideoUsageDelta;

  const { data: blocks, error: blocksErr } = await db
    .from('lms_lesson_block')
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('course_id', course.id)
    .eq('lesson_id', lesson.id)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });
  if (blocksErr) throw blocksErr;

  const blockList = blocks || [];
  const videoAssetIds = [...new Set(blockList.map((b) => b.video_asset_id).filter(Boolean))];
  const assessmentIds = [...new Set(blockList.map((b) => b.assessment_id).filter(Boolean))];
  const eventIds = [
    ...new Set(
      blockList
        .filter((b) => b.block_type === 'event_webinar' && b.content?.event_id && isUuid(b.content.event_id))
        .map((b) => b.content.event_id)
    ),
  ];

  const [
    videoAssetsRes,
    videoProgRes,
    assessmentsRes,
    attemptsRes,
    eventsRes,
    bookingsRes,
  ] = await Promise.all([
    videoAssetIds.length > 0
      ? db
          .from('video_asset')
          .select('id, tenant_id, title, status, mux_playback_id, duration_seconds, aspect_ratio, max_stored_resolution, thumbnail_time_seconds, caption_tracks')
          .eq('tenant_id', tenantId)
          .in('id', videoAssetIds)
          .neq('status', 'deleted')
      : { data: [], error: null },
    enrolment && blockList.length > 0
      ? db
          .from('lms_video_progress')
          .select('*')
          .eq('tenant_id', tenantId)
          .eq('enrolment_id', enrolment.id)
          .eq('lesson_id', lesson.id)
      : { data: [], error: null },
    assessmentIds.length > 0
      ? db
          .from('lms_assessment')
          .select('id, title, description, assessment_type, passing_score_percent, max_attempts, is_required, show_correct_answers, settings')
          .eq('tenant_id', tenantId)
          .in('id', assessmentIds)
      : { data: [], error: null },
    enrolment && assessmentIds.length > 0
      ? db
          .from('lms_assessment_attempt')
          .select('id, assessment_id, attempt_number, status, score_percent, total_score, max_score, passed, feedback, submitted_at, marked_at')
          .eq('tenant_id', tenantId)
          .eq('enrolment_id', enrolment.id)
          .in('assessment_id', assessmentIds)
          .order('attempt_number', { ascending: false })
      : { data: [], error: null },
    eventIds.length > 0
      ? db
          .from('event')
          .select('id, title, slug, start_date, end_date, location, is_online, status')
          .eq('tenant_id', tenantId)
          .in('id', eventIds)
      : { data: [], error: null },
    memberId && eventIds.length > 0
      ? db
          .from('booking')
          .select('id, event_id, status, attendance_status, attended')
          .eq('tenant_id', tenantId)
          .eq('member_id', memberId)
          .in('event_id', eventIds)
      : { data: [], error: null },
  ]);

  if (videoAssetsRes.error) throw videoAssetsRes.error;
  if (videoProgRes.error) throw videoProgRes.error;
  if (assessmentsRes.error) throw assessmentsRes.error;
  if (attemptsRes.error) throw attemptsRes.error;
  // Event/booking queries are best-effort if optional columns differ
  const eventById = new Map(((eventsRes && !eventsRes.error ? eventsRes.data : []) || []).map((e) => [e.id, e]));
  const bookingByEventId = new Map();
  for (const b of (bookingsRes && !bookingsRes.error ? bookingsRes.data : []) || []) {
    if (b.status !== 'cancelled' && !bookingByEventId.has(b.event_id)) {
      bookingByEventId.set(b.event_id, b);
    }
  }

  const videoAssetById = new Map((videoAssetsRes.data || []).map((v) => [v.id, v]));
  const videoProgressByBlockId = new Map((videoProgRes.data || []).map((vp) => [vp.lesson_block_id, vp]));
  const assessmentById = new Map((assessmentsRes.data || []).map((a) => [a.id, a]));
  const attemptsByAssessmentId = new Map();
  const assessmentPassedById = new Map();

  for (const att of attemptsRes.data || []) {
    if (!attemptsByAssessmentId.has(att.assessment_id)) {
      attemptsByAssessmentId.set(att.assessment_id, []);
    }
    attemptsByAssessmentId.get(att.assessment_id).push(att);
    if (att.status === 'passed' || att.passed === true) {
      assessmentPassedById.set(att.assessment_id, true);
    }
  }

  const defaultThreshold = settings.default_video_watch_threshold_percent ?? 90;
  const muxCfg = getMuxCfg(env);
  let issuedPlaybackTokensCount = 0;

  const hydratedBlocks = blockList.map((block) => {
    const content = block.content && typeof block.content === 'object' ? { ...block.content } : {};
    const out = {
      id: block.id,
      block_type: block.block_type,
      title: block.title || '',
      sort_order: block.sort_order ?? 0,
      content,
      video_asset_id: block.video_asset_id || null,
      assessment_id: block.assessment_id || null,
    };

    if (block.block_type === 'video' && content.source !== 'external' && block.video_asset_id) {
      const asset = videoAssetById.get(block.video_asset_id) || null;
      const vp = videoProgressByBlockId.get(block.id) || null;
      const thresholdPct = Number(content.watch_threshold_percent || defaultThreshold || 90);

      let playback = null;
      if (
        includePlaybackTokens &&
        asset &&
        asset.status === 'ready' &&
        asset.mux_playback_id &&
        muxCfg.signingConfigured
      ) {
        try {
          const signed = signTokens(asset.mux_playback_id, {
            expiresInSeconds: 3600,
            thumbnailTime: asset.thumbnail_time_seconds ?? undefined,
            env,
          });
          issuedPlaybackTokensCount += 1;
          playback = {
            videoAssetId: asset.id,
            title: asset.title || block.title || 'Lesson video',
            playbackId: signed.playbackId,
            tokens: signed.tokens,
            expiresAt: signed.expiresAt,
            ttlSeconds: signed.ttlSeconds,
            thumbnailUrl: signed.thumbnailUrl,
            durationSeconds: asset.duration_seconds != null ? Number(asset.duration_seconds) : null,
            aspectRatio: asset.aspect_ratio || null,
            maxStoredResolution: asset.max_stored_resolution || '1080p',
            captionTracks: Array.isArray(asset.caption_tracks) ? asset.caption_tracks : [],
            allowDownload: false,
          };
        } catch {
          playback = null;
        }
      }

      out.video_asset = asset
        ? {
            id: asset.id,
            title: asset.title,
            status: asset.status,
            duration_seconds: asset.duration_seconds != null ? Number(asset.duration_seconds) : null,
            aspect_ratio: asset.aspect_ratio || null,
            caption_tracks: Array.isArray(asset.caption_tracks) ? asset.caption_tracks : [],
          }
        : null;
      out.video_playback = playback;
      out.video_progress = {
        watched_seconds: vp ? Number(vp.watched_seconds || 0) : 0,
        duration_seconds:
          vp?.duration_seconds != null
            ? Number(vp.duration_seconds)
            : asset?.duration_seconds != null
              ? Number(asset.duration_seconds)
              : null,
        watched_percent: vp ? Number(vp.watched_percent || 0) : 0,
        resume_position_seconds: vp ? Number(vp.resume_position_seconds || 0) : 0,
        watched_segments: Array.isArray(vp?.watched_segments) ? vp.watched_segments : [],
        threshold_enabled: Boolean(content.watch_threshold_enabled),
        threshold_percent: thresholdPct,
        threshold_met: Boolean(vp?.threshold_met),
      };
    }

    if ((block.block_type === 'quiz' || block.block_type === 'assignment') && block.assessment_id) {
      const assess = assessmentById.get(block.assessment_id) || null;
      const attList = attemptsByAssessmentId.get(block.assessment_id) || [];
      const latest = attList[0] || null;
      out.assessment = assess
        ? {
            id: assess.id,
            title: assess.title,
            description: assess.description || '',
            assessment_type: assess.assessment_type,
            passing_score_percent:
              assess.passing_score_percent != null ? Number(assess.passing_score_percent) : null,
            max_attempts: assess.max_attempts != null ? Number(assess.max_attempts) : null,
            is_required: assess.is_required !== false,
            attempts_used: attList.length,
            passed: Boolean(assessmentPassedById.get(assess.id)),
            latest_attempt: latest
              ? {
                  id: latest.id,
                  attempt_number: latest.attempt_number,
                  status: latest.status,
                  score_percent: latest.score_percent != null ? Number(latest.score_percent) : null,
                  passed: latest.passed,
                  feedback: latest.feedback || null,
                  submitted_at: latest.submitted_at,
                  marked_at: latest.marked_at,
                }
              : null,
          }
        : null;
    }

    if (block.block_type === 'event_webinar') {
      const ev = content.event_id ? eventById.get(content.event_id) || null : null;
      const booking = content.event_id ? bookingByEventId.get(content.event_id) || null : null;
      const attended = Boolean(
        booking &&
          (booking.attended === true ||
            String(booking.attendance_status || '').toLowerCase() === 'attended' ||
            String(booking.status || '').toLowerCase() === 'attended')
      );
      out.event_status = {
        event_id: ev?.id || content.event_id || null,
        title: ev?.title || content.event_title || block.title || 'Linked Event',
        slug: ev?.slug || null,
        start_date: ev?.start_date || content.event_start_date || null,
        end_date: ev?.end_date || null,
        location: ev?.location || null,
        is_online: Boolean(ev?.is_online),
        event_url: ev?.slug ? `/events/${ev.slug}` : ev?.id ? `/EventDetails?id=${ev.id}` : null,
        registered: Boolean(booking),
        booking_status: booking?.status || null,
        attended,
      };
    }

    return out;
  });

  if (issuedPlaybackTokensCount > 0 && !isPreview) {
    await recordDelta(db, tenantId, {
      usageDate: getUtcDateString(),
      playbackTokenDelta: issuedPlaybackTokensCount,
    }).catch(() => {});
  }

  const completionRequirements = evaluateLessonCompletionRequirements({
    blocks: hydratedBlocks,
    videoProgressByBlockId,
    assessmentPassedById,
    defaultVideoThreshold: defaultThreshold,
  });

  return {
    blocks: hydratedBlocks,
    completionRequirements,
  };
}

/**
 * GET /api/lms/player/:courseId — Course Player outline + optional active lesson payload.
 */
export async function getCoursePlayerOutline(
  db,
  tenantId,
  courseId,
  { memberId = null, isPreview = false, lessonId = null, now = new Date(), dependencies = {} } = {}
) {
  const ctx = await loadPlayerContext(db, tenantId, courseId, { memberId, isPreview });
  if (!ctx.ok) return ctx;

  const { course, enrolment, settings, modules, standaloneLessons, lessonProgressById, completion } = ctx;
  const lockState = computeCourseLockStates({
    course,
    modules,
    standaloneLessons,
    enrolment,
    lessonProgressById,
    now,
    isPreview,
  });

  const targetLessonId = lessonId || lockState.resume_lesson_id;
  let activeLesson = null;
  let activeLessonError = null;

  if (targetLessonId) {
    const lessonRes = await getCoursePlayerLesson(db, tenantId, courseId, targetLessonId, {
      memberId,
      isPreview,
      now,
      dependencies,
      preloadedCtx: ctx,
      preloadedLockState: lockState,
    });
    if (lessonRes.ok) {
      activeLesson = lessonRes.lesson;
    } else {
      activeLessonError = {
        status: lessonRes.status,
        code: lessonRes.code || null,
        error: lessonRes.error,
        unlock_at: lessonRes.unlock_at || null,
      };
    }
  }

  return {
    ok: true,
    status: 200,
    preview_mode: Boolean(isPreview),
    course: {
      id: course.id,
      title: course.title,
      slug: course.slug,
      description: course.description || '',
      banner_image_url: course.banner_image_url || null,
      category: course.category || null,
      status: course.status,
      sequential_learning: Boolean(course.sequential_learning),
      cpd_points: course.cpd_points != null ? Number(course.cpd_points) : null,
      tutor_name: course.tutor_name || null,
      tutor_title: course.tutor_title || null,
      tutor_avatar_url: course.tutor_avatar_url || null,
    },
    enrolment: enrolment
      ? {
          id: enrolment.id,
          status: lockState.access_expired && enrolment.status === 'active' ? 'expired' : enrolment.status,
          enrolled_at: enrolment.enrolled_at,
          started_at: enrolment.started_at,
          completed_at: completion?.completed_at || enrolment.completed_at || null,
          expires_at: enrolment.expires_at || null,
          access_expired: lockState.access_expired,
          progress_percent: enrolment.status === 'completed' ? 100 : lockState.progress_percent,
        }
      : null,
    certificate: completion
      ? {
          certificate_number: completion.certificate_number || null,
          certificate_url: completion.certificate_url || null,
          certificate_issued_at: completion.certificate_issued_at || null,
          cpd_points_awarded:
            completion.cpd_points_awarded != null ? Number(completion.cpd_points_awarded) : null,
        }
      : null,
    outline: {
      standalone_lessons: lockState.standalone_lessons,
      modules: lockState.modules,
      total_lessons_count: lockState.total_lessons_count,
      completed_lessons_count: lockState.completed_lessons_count,
      progress_percent: lockState.progress_percent,
      resume_lesson_id: lockState.resume_lesson_id,
      next_drip_release: lockState.next_drip_release,
    },
    active_lesson: activeLesson,
    active_lesson_error: activeLessonError,
  };
}

/**
 * GET /api/lms/player/:courseId/lessons/:lessonId — Authorise and return a single lesson's
 * full hydrated content blocks (or 403 LESSON_LOCKED / ACCESS_EXPIRED without leaking content).
 */
export async function getCoursePlayerLesson(
  db,
  tenantId,
  courseId,
  lessonId,
  {
    memberId = null,
    isPreview = false,
    now = new Date(),
    dependencies = {},
    preloadedCtx = null,
    preloadedLockState = null,
  } = {}
) {
  const ctx = preloadedCtx || (await loadPlayerContext(db, tenantId, courseId, { memberId, isPreview }));
  if (!ctx.ok) return ctx;

  const { course, enrolment, settings, modules, standaloneLessons, lessonProgressById } = ctx;
  const lockState =
    preloadedLockState ||
    computeCourseLockStates({
      course,
      modules,
      standaloneLessons,
      enrolment,
      lessonProgressById,
      now,
      isPreview,
    });

  const lessonState = lockState.lesson_state_by_id.get(lessonId);
  if (!lessonState) {
    return { ok: false, status: 404, error: 'Lesson not found in this course' };
  }

  if (!isPreview && lockState.access_expired) {
    return {
      ok: false,
      status: 403,
      code: 'ACCESS_EXPIRED',
      error: lessonState.lock_message || 'Your access to this course has expired.',
      expires_at: enrolment?.expires_at || null,
    };
  }

  if (!isPreview && !lessonState.unlocked) {
    return {
      ok: false,
      status: 403,
      code: lessonState.lock_reason_code || 'LESSON_LOCKED',
      error: lessonState.lock_message || 'This lesson is currently locked.',
      unlock_at: lessonState.unlock_at || null,
    };
  }

  // Record last_accessed_at & mark in_progress for real learners (never in preview mode)
  const nowIso = (now instanceof Date ? now : new Date(now)).toISOString();
  if (!isPreview && enrolment && memberId) {
    const existingLp = lessonProgressById.get(lessonId);
    const nextStatus = existingLp?.status === 'completed' ? 'completed' : 'in_progress';
    await db
      .from('lms_lesson_progress')
      .upsert(
        {
          tenant_id: tenantId,
          enrolment_id: enrolment.id,
          course_id: courseId,
          lesson_id: lessonId,
          member_id: memberId,
          status: nextStatus,
          started_at: existingLp?.started_at || nowIso,
          completed_at: existingLp?.completed_at || null,
          last_accessed_at: nowIso,
          updated_at: nowIso,
        },
        { onConflict: 'tenant_id,enrolment_id,lesson_id' }
      );

    if (!enrolment.started_at) {
      await db
        .from('lms_enrolment')
        .update({ started_at: nowIso, updated_at: nowIso })
        .eq('tenant_id', tenantId)
        .eq('id', enrolment.id);
    }
  }

  const { blocks, completionRequirements } = await hydrateLessonBlocks(
    db,
    tenantId,
    course,
    lessonState,
    { enrolment, memberId, settings, isPreview, dependencies }
  );

  // Compute previous/next navigation pointers
  const idx = lockState.flat_lessons.findIndex((l) => l.id === lessonId);
  const prevLesson = idx > 0 ? lockState.flat_lessons[idx - 1] : null;
  const nextLesson = idx >= 0 && idx < lockState.flat_lessons.length - 1 ? lockState.flat_lessons[idx + 1] : null;

  return {
    ok: true,
    status: 200,
    preview_mode: Boolean(isPreview),
    lesson: {
      ...lessonState,
      blocks,
      completion_requirements: {
        can_complete: isPreview ? true : completionRequirements.canComplete,
        unmet_requirements: completionRequirements.unmetRequirements,
      },
      navigation: {
        previous: prevLesson
          ? { id: prevLesson.id, title: prevLesson.title, unlocked: prevLesson.unlocked }
          : null,
        next: nextLesson
          ? {
              id: nextLesson.id,
              title: nextLesson.title,
              unlocked: nextLesson.unlocked,
              lock_message: nextLesson.lock_message,
            }
          : null,
      },
    },
  };
}

/**
 * POST /api/lms/player/:courseId/lessons/:lessonId — Record lesson completion (or un-complete),
 * enforcing server-side unlock state, video watch thresholds, and required assessments.
 */
export async function recordLessonCompletion(
  db,
  tenantId,
  courseId,
  lessonId,
  { memberId, completed = true, actor = null, now = new Date(), dependencies = {} } = {}
) {
  const ctx = await loadPlayerContext(db, tenantId, courseId, { memberId, isPreview: false });
  if (!ctx.ok) return ctx;

  const { course, enrolment, settings, modules, standaloneLessons, lessonProgressById } = ctx;
  const lockState = computeCourseLockStates({
    course,
    modules,
    standaloneLessons,
    enrolment,
    lessonProgressById,
    now,
    isPreview: false,
  });

  const lessonState = lockState.lesson_state_by_id.get(lessonId);
  if (!lessonState) {
    return { ok: false, status: 404, error: 'Lesson not found in this course' };
  }
  if (lockState.access_expired) {
    return { ok: false, status: 403, code: 'ACCESS_EXPIRED', error: 'Your course access has expired.' };
  }
  if (!lessonState.unlocked) {
    return {
      ok: false,
      status: 403,
      code: lessonState.lock_reason_code || 'LESSON_LOCKED',
      error: lessonState.lock_message || 'This lesson is locked.',
      unlock_at: lessonState.unlock_at || null,
    };
  }

  // Enforce video thresholds and required assessments before allowing completion
  if (completed) {
    const { completionRequirements } = await hydrateLessonBlocks(
      db,
      tenantId,
      course,
      lessonState,
      {
        enrolment,
        memberId,
        settings,
        isPreview: false,
        includePlaybackTokens: false,
        dependencies,
      }
    );
    if (!completionRequirements.canComplete) {
      return {
        ok: false,
        status: 409,
        code: 'COMPLETION_REQUIREMENTS_UNMET',
        error: completionRequirements.unmetRequirements[0]?.message || 'Lesson completion requirements are not yet met.',
        unmet_requirements: completionRequirements.unmetRequirements,
      };
    }
  }

  const nowIso = (now instanceof Date ? now : new Date(now)).toISOString();
  const existingLp = lessonProgressById.get(lessonId);

  const { data: savedLp, error: lpErr } = await db
    .from('lms_lesson_progress')
    .upsert(
      {
        tenant_id: tenantId,
        enrolment_id: enrolment.id,
        course_id: courseId,
        lesson_id: lessonId,
        member_id: memberId,
        status: completed ? 'completed' : 'in_progress',
        started_at: existingLp?.started_at || nowIso,
        completed_at: completed ? existingLp?.completed_at || nowIso : null,
        last_accessed_at: nowIso,
        completion_source: completed ? 'learner' : null,
        updated_at: nowIso,
      },
      { onConflict: 'tenant_id,enrolment_id,lesson_id' }
    )
    .select('*')
    .single();
  if (lpErr) throw lpErr;

  // Recompute course progress & lock states with the updated lesson progress
  const nextLpMap = new Map(lessonProgressById);
  nextLpMap.set(lessonId, savedLp);

  const nextLockState = computeCourseLockStates({
    course,
    modules,
    standaloneLessons,
    enrolment,
    lessonProgressById: nextLpMap,
    now,
    isPreview: false,
  });

  const courseJustCompleted = nextLockState.all_required_completed && enrolment.status !== 'completed';
  const enrolmentUpdate = {
    progress_percent: nextLockState.progress_percent,
    started_at: enrolment.started_at || nowIso,
    updated_at: nowIso,
  };
  if (courseJustCompleted) {
    enrolmentUpdate.status = 'completed';
    enrolmentUpdate.completed_at = enrolment.completed_at || nowIso;
    enrolmentUpdate.progress_percent = 100;
  }

  const { data: updatedEnrolment, error: enrUpdateErr } = await db
    .from('lms_enrolment')
    .update(enrolmentUpdate)
    .eq('tenant_id', tenantId)
    .eq('id', enrolment.id)
    .select('*')
    .single();
  if (enrUpdateErr) throw enrUpdateErr;

  if (courseJustCompleted) {
    await db
      .from('lms_course_completion')
      .upsert(
        {
          tenant_id: tenantId,
          enrolment_id: enrolment.id,
          course_id: courseId,
          member_id: memberId,
          completed_at: nowIso,
          completion_method: 'automatic',
          cpd_points_awarded: course.cpd_points != null ? Number(course.cpd_points) : null,
          certificate_template_id:
            course.certificate_template_id || settings.default_certificate_template_id || null,
          updated_at: nowIso,
        },
        { onConflict: 'tenant_id,enrolment_id' }
      );

    await writeLmsAuditLog(db, {
      tenantId,
      entityType: 'enrolment',
      entityId: enrolment.id,
      action: 'course_completed',
      summary: `Learner completed "${course.title}"`,
      actor: actor || { actor_kind: 'member', actor_id: String(memberId), actor_name: 'Learner' },
      details: { courseId, memberId, progress_percent: 100 },
    });
  }

  return {
    ok: true,
    status: 200,
    lesson_progress: savedLp,
    enrolment: {
      id: updatedEnrolment.id,
      status: updatedEnrolment.status,
      progress_percent: Number(updatedEnrolment.progress_percent || 0),
      completed_at: updatedEnrolment.completed_at || null,
    },
    course_completed: updatedEnrolment.status === 'completed',
    outline: {
      standalone_lessons: nextLockState.standalone_lessons,
      modules: nextLockState.modules,
      total_lessons_count: nextLockState.total_lessons_count,
      completed_lessons_count: nextLockState.completed_lessons_count,
      progress_percent: nextLockState.progress_percent,
      resume_lesson_id: nextLockState.resume_lesson_id,
      next_drip_release: nextLockState.next_drip_release,
    },
  };
}

/**
 * POST /api/lms/player/:courseId/video-progress — Merge watched segments into iConnect's
 * `lms_video_progress` record and persist resume position.
 */
export async function recordVideoProgress(
  db,
  tenantId,
  courseId,
  {
    memberId,
    lessonId,
    lessonBlockId,
    segments = [],
    resumePositionSeconds = null,
    durationSeconds = null,
    now = new Date(),
  } = {}
) {
  if (!isUuid(lessonId) || !isUuid(lessonBlockId)) {
    return { ok: false, status: 400, error: 'Valid lesson_id and lesson_block_id are required' };
  }

  const ctx = await loadPlayerContext(db, tenantId, courseId, { memberId, isPreview: false });
  if (!ctx.ok) return ctx;

  const { course, enrolment, settings, modules, standaloneLessons, lessonProgressById } = ctx;
  const lockState = computeCourseLockStates({
    course,
    modules,
    standaloneLessons,
    enrolment,
    lessonProgressById,
    now,
    isPreview: false,
  });

  const lessonState = lockState.lesson_state_by_id.get(lessonId);
  if (!lessonState) {
    return { ok: false, status: 404, error: 'Lesson not found in this course' };
  }
  if (lockState.access_expired) {
    return { ok: false, status: 403, code: 'ACCESS_EXPIRED', error: 'Your course access has expired.' };
  }
  if (!lessonState.unlocked) {
    return {
      ok: false,
      status: 403,
      code: lessonState.lock_reason_code || 'LESSON_LOCKED',
      error: lessonState.lock_message || 'This lesson is locked.',
    };
  }

  // Verify the lesson block belongs to this tenant, course, and lesson
  const { data: block, error: blockErr } = await db
    .from('lms_lesson_block')
    .select('id, block_type, content, video_asset_id')
    .eq('tenant_id', tenantId)
    .eq('course_id', courseId)
    .eq('lesson_id', lessonId)
    .eq('id', lessonBlockId)
    .maybeSingle();
  if (blockErr) throw blockErr;
  if (!block || block.block_type !== 'video') {
    return { ok: false, status: 404, error: 'Video block not found in this lesson' };
  }

  const [existingProgRes, assetRes] = await Promise.all([
    db
      .from('lms_video_progress')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('enrolment_id', enrolment.id)
      .eq('lesson_block_id', lessonBlockId)
      .maybeSingle(),
    block.video_asset_id
      ? db
          .from('video_asset')
          .select('id, duration_seconds')
          .eq('tenant_id', tenantId)
          .eq('id', block.video_asset_id)
          .maybeSingle()
      : { data: null, error: null },
  ]);
  if (existingProgRes.error) throw existingProgRes.error;
  if (assetRes.error) throw assetRes.error;

  const existing = existingProgRes.data || null;
  const content = block.content && typeof block.content === 'object' ? block.content : {};
  const thresholdPercent = Number(
    content.watch_threshold_percent ||
      existing?.threshold_percent ||
      settings.default_video_watch_threshold_percent ||
      90
  );

  // Authoritative duration: prefer stored Mux video_asset duration, then existing, then client-reported
  const authoritativeDuration =
    assetRes.data?.duration_seconds != null && Number(assetRes.data.duration_seconds) > 0
      ? Number(assetRes.data.duration_seconds)
      : existing?.duration_seconds != null && Number(existing.duration_seconds) > 0
        ? Number(existing.duration_seconds)
        : durationSeconds != null && Number.isFinite(Number(durationSeconds)) && Number(durationSeconds) > 0
          ? Number(durationSeconds)
          : null;

  const merged = mergeWatchedSegments(existing?.watched_segments || [], segments, {
    durationSeconds: authoritativeDuration,
    thresholdPercent,
    previousThresholdMet: Boolean(existing?.threshold_met),
  });

  let nextResume = existing?.resume_position_seconds != null ? Number(existing.resume_position_seconds) : 0;
  if (resumePositionSeconds !== null && resumePositionSeconds !== undefined && Number.isFinite(Number(resumePositionSeconds))) {
    nextResume = Math.max(0, round2(Number(resumePositionSeconds)));
    if (authoritativeDuration && nextResume > authoritativeDuration) {
      nextResume = round2(authoritativeDuration);
    }
  }

  const nowIso = (now instanceof Date ? now : new Date(now)).toISOString();
  const thresholdMetAt =
    merged.thresholdMet
      ? existing?.threshold_met_at || nowIso
      : null;

  const { data: saved, error: saveErr } = await db
    .from('lms_video_progress')
    .upsert(
      {
        tenant_id: tenantId,
        enrolment_id: enrolment.id,
        course_id: courseId,
        lesson_id: lessonId,
        lesson_block_id: lessonBlockId,
        video_asset_id: block.video_asset_id || null,
        member_id: memberId,
        watched_seconds: merged.watchedSeconds,
        duration_seconds: authoritativeDuration,
        watched_percent: merged.watchedPercent,
        resume_position_seconds: nextResume,
        watched_segments: merged.segments,
        threshold_percent: thresholdPercent,
        threshold_met: merged.thresholdMet,
        threshold_met_at: thresholdMetAt,
        last_watched_at: nowIso,
        updated_at: nowIso,
      },
      { onConflict: 'tenant_id,enrolment_id,lesson_block_id' }
    )
    .select('*')
    .single();
  if (saveErr) throw saveErr;

  // Also touch lesson progress so Continue Learning resumes here
  const existingLp = lessonProgressById.get(lessonId);
  await db
    .from('lms_lesson_progress')
    .upsert(
      {
        tenant_id: tenantId,
        enrolment_id: enrolment.id,
        course_id: courseId,
        lesson_id: lessonId,
        member_id: memberId,
        status: existingLp?.status === 'completed' ? 'completed' : 'in_progress',
        started_at: existingLp?.started_at || nowIso,
        completed_at: existingLp?.completed_at || null,
        last_accessed_at: nowIso,
        updated_at: nowIso,
      },
      { onConflict: 'tenant_id,enrolment_id,lesson_id' }
    );

  return {
    ok: true,
    status: 200,
    video_progress: {
      lesson_block_id: lessonBlockId,
      watched_seconds: Number(saved.watched_seconds || 0),
      duration_seconds: saved.duration_seconds != null ? Number(saved.duration_seconds) : null,
      watched_percent: Number(saved.watched_percent || 0),
      resume_position_seconds: Number(saved.resume_position_seconds || 0),
      watched_segments: Array.isArray(saved.watched_segments) ? saved.watched_segments : [],
      threshold_enabled: Boolean(content.watch_threshold_enabled),
      threshold_percent: Number(saved.threshold_percent || thresholdPercent),
      threshold_met: Boolean(saved.threshold_met),
      threshold_met_at: saved.threshold_met_at || null,
    },
  };
}
