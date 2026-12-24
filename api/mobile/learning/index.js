import { packageGated } from '../../_lib/packageGate.js';
import { supabase } from '../../_lib/database.js';
import {
  MOBILE_LEARNING_ERROR_CODES,
  mobileLearningError,
  mobileLearningHeaders,
  resolveMobileLearningViewer,
  sendMobileLearningError,
} from '../../_lib/mobileLearningAccess.js';
import {
  getMobileLearningCapabilities,
  listMobileLearningCatalogue,
  getMobileLearningCourseDetail,
  getMobileMyLearning,
  enrolMobileLearner,
  initiateMobileCourseCheckout,
  confirmMobileCourseCheckout,
  getMobileCoursePlayerOutline,
  getMobileCoursePlayerLesson,
  completeMobileLesson,
  recordMobileVideoProgress,
  getMobileVideoPlaybackToken,
  getMobileAssessment,
  submitMobileAssessment,
  getMobileCompletionCertificate,
} from '../../_lib/mobileLearningService.js';

const GET_ACTIONS = new Set([
  'capabilities',
  'catalogue',
  'course-detail',
  'my-learning',
  'player-outline',
  'player-lesson',
  'video-playback-token',
  'assessment',
  'certificate',
]);

const POST_ACTIONS = new Set([
  'enrol',
  'checkout-initiate',
  'checkout-confirm',
  'complete-lesson',
  'video-progress',
  'submit-assessment',
]);

async function handler(req, res, deps = {}) {
  mobileLearningHeaders(res);

  try {
    if (!['GET', 'POST'].includes(req.method)) {
      res.setHeader('Allow', 'GET, POST');
      throw mobileLearningError(405, 'Method not allowed', 'METHOD_NOT_ALLOWED');
    }

    if (
      req.method === 'POST'
      && (
        !req.headers?.['content-type']?.toLowerCase().startsWith('application/json')
        || !req.body
        || typeof req.body !== 'object'
        || Array.isArray(req.body)
      )
    ) {
      throw mobileLearningError(415, 'Use application/json', 'INVALID_CONTENT_TYPE');
    }

    const db = deps.db || supabase;
    const env = deps.env || process.env;
    const input = req.method === 'GET' ? (req.query || {}) : req.body;
    const action = input.action || (req.method === 'GET' ? 'catalogue' : '');

    const allowed = req.method === 'GET' ? GET_ACTIONS : POST_ACTIONS;
    if (!allowed.has(action)) {
      throw mobileLearningError(
        400,
        'Unknown Learning action',
        MOBILE_LEARNING_ERROR_CODES.INVALID_REQUEST,
      );
    }

    const viewer = await resolveMobileLearningViewer(req, { ...deps, db });

    if (action === 'certificate') {
      const cert = await getMobileCompletionCertificate(db, viewer, input, deps);
      if (input.format === 'base64') {
        return res.status(200).json({
          data: {
            filename: cert.filename,
            contentType: 'application/pdf',
            pdfBase64: Buffer.from(cert.buffer).toString('base64'),
          },
        });
      }
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `${input.inline === 'true' ? 'inline' : 'attachment'}; filename="${String(cert.filename || 'certificate.pdf').replace(/["\r\n]/g, '_')}"`,
      );
      return res.status(200).send(cert.buffer);
    }

    let data;
    if (action === 'capabilities') {
      data = await getMobileLearningCapabilities(db, env, viewer, deps);
    } else if (action === 'catalogue') {
      data = await listMobileLearningCatalogue(db, viewer, input, deps);
    } else if (action === 'course-detail') {
      data = await getMobileLearningCourseDetail(db, viewer, input, deps);
    } else if (action === 'my-learning') {
      data = await getMobileMyLearning(db, viewer, deps);
    } else if (action === 'player-outline') {
      data = await getMobileCoursePlayerOutline(db, viewer, input, deps);
    } else if (action === 'player-lesson') {
      data = await getMobileCoursePlayerLesson(db, viewer, input, deps);
    } else if (action === 'video-playback-token') {
      data = await getMobileVideoPlaybackToken(db, env, viewer, input, deps);
    } else if (action === 'assessment') {
      data = await getMobileAssessment(db, viewer, input, deps);
    } else if (action === 'enrol') {
      data = await enrolMobileLearner(db, viewer, input, deps);
    } else if (action === 'checkout-initiate') {
      data = await initiateMobileCourseCheckout(db, viewer, input, deps);
    } else if (action === 'checkout-confirm') {
      data = await confirmMobileCourseCheckout(db, viewer, input, deps);
    } else if (action === 'complete-lesson') {
      data = await completeMobileLesson(db, viewer, input, deps);
    } else if (action === 'video-progress') {
      data = await recordMobileVideoProgress(db, viewer, input, deps);
    } else if (action === 'submit-assessment') {
      data = await submitMobileAssessment(db, viewer, input, deps);
    }

    return res.status(200).json({ data });
  } catch (error) {
    return sendMobileLearningError(res, error);
  }
}

export default packageGated(handler);
