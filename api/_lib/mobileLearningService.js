import { isUuid } from './lmsService.js';
import {
  listCatalogueCourses,
  getCatalogueCourseDetail,
  getMyLearningDashboard,
  getCoursePlayerOutline,
  getCoursePlayerLesson,
  recordLessonCompletion,
  recordVideoProgress,
} from './lmsLearnerService.js';
import {
  selfEnrolInCourse,
  initiatePaidCourseCheckout,
  confirmPaidCourseCheckout,
} from './lmsAccessService.js';
import {
  getLearnerAssessment,
  submitLearnerAssessment,
} from './lmsAssessmentService.js';
import { getIssuedLmsCertificatePdf } from './lmsCompletionService.js';
import { getStripeCredentials } from './stripeCredentials.js';
import { createSignedPlaybackTokens } from './muxService.js';
import { getUtcDateString, recordTenantVideoUsageDelta } from './videoUsage.js';
import {
  MOBILE_LEARNING_ERROR_CODES,
  mobileLearningError,
  mobileLearningUnavailable,
} from './mobileLearningAccess.js';

// A team login's response never told the app a member id, so naming the linked member
// here makes the app reject the response. Member logins keep it (same as userId).
function viewerScope(viewer) {
  return {
    tenantId: viewer.tenantId,
    userId: viewer.userId,
    ...(viewer.memberId && !viewer.isTenantUser ? { memberId: viewer.memberId } : {}),
  };
}

function requireMemberAccount(viewer, actionDescription) {
  if (!viewer.memberId) {
    throw mobileLearningError(
      403,
      `A linked member account is required to ${actionDescription}.`,
      MOBILE_LEARNING_ERROR_CODES.MEMBER_REQUIRED,
    );
  }
  return viewer.memberId;
}

function requireUuidParam(value, fieldName) {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (!isUuid(clean)) {
    throw mobileLearningError(
      400,
      `${fieldName} must be a valid UUID`,
      MOBILE_LEARNING_ERROR_CODES.INVALID_REQUEST,
    );
  }
  return clean;
}

function unwrapServiceResult(result, fallbackMessage = 'Request failed') {
  if (result && result.ok === false) {
    const status = Number.isInteger(result.status) ? result.status : 400;
    const code = result.code
      || (status === 404
        ? MOBILE_LEARNING_ERROR_CODES.NOT_FOUND
        : (status === 409
          ? MOBILE_LEARNING_ERROR_CODES.CONFLICT
          : MOBILE_LEARNING_ERROR_CODES.INVALID_REQUEST));
    throw mobileLearningError(status, result.error || fallbackMessage, code, result);
  }
  return result;
}

/**
 * Enrich any hosted Mux video blocks with a ready-to-play signed HLS URL
 * so native players (expo-video / react-native-video) can stream immediately.
 */
export function buildSignedHlsUrl(playbackId, playbackToken) {
  if (!playbackId || !playbackToken) return null;
  return `https://stream.mux.com/${encodeURIComponent(playbackId)}.m3u8?token=${encodeURIComponent(playbackToken)}`;
}

function enrichLessonVideoBlocks(lessonPayload) {
  if (!lessonPayload || typeof lessonPayload !== 'object') return lessonPayload;
  const blocks = Array.isArray(lessonPayload.lesson?.blocks)
    ? lessonPayload.lesson.blocks
    : (Array.isArray(lessonPayload.blocks) ? lessonPayload.blocks : null);
  if (!blocks) return lessonPayload;

  for (const block of blocks) {
    const vp = block?.video_playback || block?.videoPlayback || block?.playback;
    if (vp && vp.playbackId && vp.tokens?.playback) {
      vp.hlsUrl = buildSignedHlsUrl(vp.playbackId, vp.tokens.playback);
    }
  }
  return lessonPayload;
}

export async function getMobileLearningCapabilities(db, env, viewer, deps = {}) {
  const getStripeCreds = deps.getStripeCredentials ?? getStripeCredentials;
  let stripe = { configured: false, publishableKey: null, mode: null };
  try {
    const creds = await getStripeCreds(viewer.tenantId, 'learning');
    if (creds && creds.is_enabled && creds.publishable_key && creds.secret_key) {
      stripe = {
        configured: true,
        publishableKey: creds.publishable_key,
        mode: creds.mode === 'test' ? 'test' : 'live',
      };
    }
  } catch {
    // Non-fatal: paid checkout simply reports stripe.configured = false.
  }

  return {
    scope: viewerScope(viewer),
    learningV1: true,
    paidCheckoutMode: 'stripe_payment_sheet',
    permissions: {
      canAccessCatalogue: viewer.canAccessCatalogue,
      canAccessMyLearning: viewer.canAccessMyLearning,
      canEnrol: Boolean(viewer.memberId),
    },
    stripe,
  };
}

export async function listMobileLearningCatalogue(db, viewer, query = {}, deps = {}) {
  if (!viewer.canAccessCatalogue) {
    throw mobileLearningError(
      403,
      'You do not have permission to view the Course Catalogue.',
      MOBILE_LEARNING_ERROR_CODES.ACCESS_FORBIDDEN,
    );
  }
  const listFn = deps.listCatalogueCourses ?? listCatalogueCourses;
  const result = await listFn(db, viewer.tenantId, {
    memberId: viewer.memberId || null,
    isAdmin: viewer.isPrivileged,
    search: typeof query.search === 'string' ? query.search : '',
    category: typeof query.category === 'string' ? query.category : '',
  });
  return {
    scope: viewerScope(viewer),
    ...result,
  };
}

export async function getMobileLearningCourseDetail(db, viewer, query = {}, deps = {}) {
  const slugOrId = typeof (query.courseId || query.slug || query.slugOrId) === 'string'
    ? (query.courseId || query.slug || query.slugOrId).trim()
    : '';
  if (!slugOrId) {
    throw mobileLearningError(
      400,
      'courseId or slug is required',
      MOBILE_LEARNING_ERROR_CODES.INVALID_REQUEST,
    );
  }
  const detailFn = deps.getCatalogueCourseDetail ?? getCatalogueCourseDetail;
  const result = unwrapServiceResult(
    await detailFn(db, viewer.tenantId, slugOrId, {
      memberId: viewer.memberId || null,
      isAdmin: viewer.isPrivileged,
    }),
    'Course not found',
  );
  return {
    scope: viewerScope(viewer),
    ...result,
  };
}

export async function getMobileMyLearning(db, viewer, deps = {}) {
  if (!viewer.canAccessMyLearning) {
    throw mobileLearningError(
      403,
      'You do not have permission to view My Learning.',
      MOBILE_LEARNING_ERROR_CODES.ACCESS_FORBIDDEN,
    );
  }
  const memberId = requireMemberAccount(viewer, 'view My Learning');
  const dashboardFn = deps.getMyLearningDashboard ?? getMyLearningDashboard;
  const result = await dashboardFn(db, viewer.tenantId, memberId);
  return {
    scope: viewerScope(viewer),
    ...result,
  };
}

export async function enrolMobileLearner(db, viewer, input = {}, deps = {}) {
  const memberId = requireMemberAccount(viewer, 'enrol in a course');
  const courseId = requireUuidParam(input.courseId || input.course_id, 'courseId');
  const enrolFn = deps.selfEnrolInCourse ?? selfEnrolInCourse;
  const result = unwrapServiceResult(
    await enrolFn(db, viewer.tenantId, courseId, {
      memberId,
      actor: viewer.actor,
    }, deps),
    'Unable to enrol in this course',
  );
  return {
    scope: viewerScope(viewer),
    ...result,
  };
}

export async function initiateMobileCourseCheckout(db, viewer, input = {}, deps = {}) {
  const memberId = requireMemberAccount(viewer, 'purchase a course');
  const courseId = requireUuidParam(input.courseId || input.course_id, 'courseId');
  const initiateFn = deps.initiatePaidCourseCheckout ?? initiatePaidCourseCheckout;
  const result = unwrapServiceResult(
    await initiateFn(db, viewer.tenantId, courseId, { memberId }, deps),
    'Unable to start course checkout',
  );
  return {
    scope: viewerScope(viewer),
    ...result,
  };
}

export async function confirmMobileCourseCheckout(db, viewer, input = {}, deps = {}) {
  const memberId = requireMemberAccount(viewer, 'confirm course payment');
  const courseId = requireUuidParam(input.courseId || input.course_id, 'courseId');
  const orderId = input.orderId || input.order_id || null;
  const paymentIntentId = input.paymentIntentId || input.payment_intent_id || null;
  if (!orderId && !paymentIntentId) {
    throw mobileLearningError(
      400,
      'orderId or paymentIntentId is required',
      MOBILE_LEARNING_ERROR_CODES.INVALID_REQUEST,
    );
  }
  const confirmFn = deps.confirmPaidCourseCheckout ?? confirmPaidCourseCheckout;
  const result = unwrapServiceResult(
    await confirmFn(db, viewer.tenantId, courseId, {
      memberId,
      orderId,
      paymentIntentId,
      actor: viewer.actor,
    }, deps),
    'Unable to confirm course checkout',
  );
  return {
    scope: viewerScope(viewer),
    ...result,
  };
}

export async function getMobileCoursePlayerOutline(db, viewer, query = {}, deps = {}) {
  const memberId = requireMemberAccount(viewer, 'open the course player');
  const courseId = requireUuidParam(query.courseId || query.course_id, 'courseId');
  const lessonId = query.lessonId || query.lesson_id || null;
  if (lessonId && !isUuid(lessonId)) {
    throw mobileLearningError(
      400,
      'lessonId must be a valid UUID',
      MOBILE_LEARNING_ERROR_CODES.INVALID_REQUEST,
    );
  }
  const outlineFn = deps.getCoursePlayerOutline ?? getCoursePlayerOutline;
  const result = unwrapServiceResult(
    await outlineFn(db, viewer.tenantId, courseId, {
      memberId,
      isPreview: false,
      lessonId,
      dependencies: deps,
    }),
    'Unable to load course outline',
  );
  return {
    scope: viewerScope(viewer),
    ...enrichLessonVideoBlocks(result),
  };
}

export async function getMobileCoursePlayerLesson(db, viewer, query = {}, deps = {}) {
  const memberId = requireMemberAccount(viewer, 'view course lessons');
  const courseId = requireUuidParam(query.courseId || query.course_id, 'courseId');
  const lessonId = requireUuidParam(query.lessonId || query.lesson_id, 'lessonId');
  const lessonFn = deps.getCoursePlayerLesson ?? getCoursePlayerLesson;
  const result = unwrapServiceResult(
    await lessonFn(db, viewer.tenantId, courseId, lessonId, {
      memberId,
      isPreview: false,
      dependencies: deps,
    }),
    'Unable to load lesson',
  );
  return {
    scope: viewerScope(viewer),
    ...enrichLessonVideoBlocks(result),
  };
}

export async function completeMobileLesson(db, viewer, input = {}, deps = {}) {
  const memberId = requireMemberAccount(viewer, 'update lesson progress');
  const courseId = requireUuidParam(input.courseId || input.course_id, 'courseId');
  const lessonId = requireUuidParam(input.lessonId || input.lesson_id, 'lessonId');
  const completed = input.completed !== undefined ? Boolean(input.completed) : true;
  const completeFn = deps.recordLessonCompletion ?? recordLessonCompletion;
  const result = unwrapServiceResult(
    await completeFn(db, viewer.tenantId, courseId, lessonId, {
      memberId,
      completed,
      actor: viewer.actor,
      dependencies: deps,
    }),
    'Unable to update lesson completion',
  );
  return {
    scope: viewerScope(viewer),
    ...result,
  };
}

export async function recordMobileVideoProgress(db, viewer, input = {}, deps = {}) {
  const memberId = requireMemberAccount(viewer, 'record video progress');
  const courseId = requireUuidParam(input.courseId || input.course_id, 'courseId');
  const lessonId = requireUuidParam(input.lessonId || input.lesson_id, 'lessonId');
  const lessonBlockId = requireUuidParam(input.lessonBlockId || input.lesson_block_id, 'lessonBlockId');
  const progressFn = deps.recordVideoProgress ?? recordVideoProgress;
  const result = unwrapServiceResult(
    await progressFn(db, viewer.tenantId, courseId, {
      memberId,
      lessonId,
      lessonBlockId,
      segments: Array.isArray(input.segments) ? input.segments : [],
      resumePositionSeconds:
        input.resumePositionSeconds !== undefined
          ? input.resumePositionSeconds
          : input.resume_position_seconds,
      durationSeconds:
        input.durationSeconds !== undefined ? input.durationSeconds : input.duration_seconds,
    }),
    'Unable to record video progress',
  );
  return {
    scope: viewerScope(viewer),
    ...result,
  };
}

export async function getMobileVideoPlaybackToken(db, env, viewer, query = {}, deps = {}) {
  const videoId = requireUuidParam(query.videoId || query.videoAssetId || query.id, 'videoId');
  const signTokens = deps.createSignedPlaybackTokens ?? createSignedPlaybackTokens;
  const recordDelta = deps.recordTenantVideoUsageDelta ?? recordTenantVideoUsageDelta;

  const { data: asset, error } = await db
    .from('video_asset')
    .select('id, tenant_id, title, status, mux_playback_id, duration_seconds, aspect_ratio, max_stored_resolution, thumbnail_time_seconds, caption_tracks')
    .eq('id', videoId)
    .eq('tenant_id', viewer.tenantId)
    .neq('status', 'deleted')
    .is('deleted_at', null)
    .maybeSingle();

  if (error) throw mobileLearningUnavailable(error);
  if (!asset) {
    throw mobileLearningError(404, 'Video not found', MOBILE_LEARNING_ERROR_CODES.NOT_FOUND);
  }
  if (asset.status !== 'ready' || !asset.mux_playback_id) {
    throw mobileLearningError(
      409,
      asset.status === 'failed'
        ? 'Video failed processing and cannot be played'
        : 'Video is still processing and not ready for playback yet',
      MOBILE_LEARNING_ERROR_CODES.CONFLICT,
    );
  }

  const requestedTtl = query.expiresInSeconds ? Number(query.expiresInSeconds) : 3600;
  const signed = signTokens(asset.mux_playback_id, {
    expiresInSeconds: Number.isFinite(requestedTtl) && requestedTtl > 0 ? requestedTtl : 3600,
    thumbnailTime: asset.thumbnail_time_seconds ?? undefined,
    env,
  });

  await recordDelta(db, viewer.tenantId, {
    usageDate: getUtcDateString(),
    playbackTokenDelta: 1,
  }).catch(() => {});

  return {
    scope: viewerScope(viewer),
    videoAssetId: asset.id,
    title: asset.title || 'Untitled video',
    playbackId: signed.playbackId,
    hlsUrl: buildSignedHlsUrl(signed.playbackId, signed.tokens?.playback),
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
}

export async function getMobileAssessment(db, viewer, query = {}, deps = {}) {
  const memberId = requireMemberAccount(viewer, 'view an assessment');
  const assessmentId = requireUuidParam(query.assessmentId || query.id, 'assessmentId');
  const getFn = deps.getLearnerAssessment ?? getLearnerAssessment;
  const result = unwrapServiceResult(
    await getFn(db, viewer.tenantId, assessmentId, { memberId }),
    'Assessment not found',
  );
  return {
    scope: viewerScope(viewer),
    ...result,
  };
}

export async function submitMobileAssessment(db, viewer, input = {}, deps = {}) {
  const memberId = requireMemberAccount(viewer, 'submit an assessment');
  const assessmentId = requireUuidParam(input.assessmentId || input.assessment_id || input.id, 'assessmentId');
  const submitFn = deps.submitLearnerAssessment ?? submitLearnerAssessment;
  const result = unwrapServiceResult(
    await submitFn(
      db,
      viewer.tenantId,
      assessmentId,
      { memberId, actor: viewer.actor },
      input,
    ),
    'Unable to submit assessment',
  );
  return {
    scope: viewerScope(viewer),
    ...result,
  };
}

export async function getMobileCompletionCertificate(db, viewer, query = {}, deps = {}) {
  const completionId = requireUuidParam(query.completionId || query.id, 'completionId');
  const certFn = deps.getIssuedLmsCertificatePdf ?? getIssuedLmsCertificatePdf;
  const result = unwrapServiceResult(
    await certFn(db, viewer.tenantId, completionId, {
      viewerMemberId: viewer.memberId || null,
      isAdmin: viewer.isPrivileged,
    }),
    'Certificate not found',
  );
  return result;
}
