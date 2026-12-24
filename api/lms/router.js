import { packageGate } from '../_lib/packageGate.js';
import settingsHandler from '../_lib/lmsRoutes/settings.js';
import eventsHandler from '../_lib/lmsRoutes/events.js';
import overviewHandler from '../_lib/lmsRoutes/overview.js';
import myLearningHandler from '../_lib/lmsRoutes/my-learning.js';
import coursesIndexHandler from '../_lib/lmsRoutes/courses/index.js';
import courseDetailHandler from '../_lib/lmsRoutes/courses/[id].js';
import courseContentHandler from '../_lib/lmsRoutes/courses/[id]/content.js';
import courseDuplicateHandler from '../_lib/lmsRoutes/courses/[id]/duplicate.js';
import courseStatusHandler from '../_lib/lmsRoutes/courses/[id]/status.js';
import courseAccessHandler from '../_lib/lmsRoutes/courses/[id]/access.js';
import courseCheckoutHandler from '../_lib/lmsRoutes/courses/[id]/checkout.js';
import courseEnrolHandler from '../_lib/lmsRoutes/courses/[id]/enrol.js';
import courseEnrolmentsHandler from '../_lib/lmsRoutes/courses/[id]/enrolments.js';
import courseCompletionHandler from '../_lib/lmsRoutes/courses/[id]/completion.js';
import courseProgressHandler from '../_lib/lmsRoutes/courses/[id]/progress.js';
import catalogueIndexHandler from '../_lib/lmsRoutes/catalogue/index.js';
import catalogueDetailHandler from '../_lib/lmsRoutes/catalogue/[slugOrId].js';
import assessmentDetailHandler from '../_lib/lmsRoutes/assessments/[id].js';
import assessmentAttemptsHandler from '../_lib/lmsRoutes/assessments/[id]/attempts.js';
import markingIndexHandler from '../_lib/lmsRoutes/marking/index.js';
import markingDetailHandler from '../_lib/lmsRoutes/marking/[attemptId].js';
import markingDownloadHandler from '../_lib/lmsRoutes/marking/[attemptId]/download.js';
import completionCertificateHandler from '../_lib/lmsRoutes/completions/[id]/certificate.js';
import learnersIndexHandler from '../_lib/lmsRoutes/learners/index.js';
import learnerDetailHandler from '../_lib/lmsRoutes/learners/[enrolmentId].js';
import playerCourseHandler from '../_lib/lmsRoutes/player/[courseId]/index.js';
import playerVideoProgressHandler from '../_lib/lmsRoutes/player/[courseId]/video-progress.js';
import playerLessonHandler from '../_lib/lmsRoutes/player/[courseId]/lessons/[lessonId].js';

function resolveSegments(req) {
  const rawUrl = typeof req?.url === 'string' ? req.url : '';
  const pathname = rawUrl.split('?')[0].replace(/\/+$/, '');
  for (const prefix of ['/api/lms/', '/lms/']) {
    if (pathname.startsWith(prefix) && pathname !== `${prefix}router`) {
      return pathname
        .slice(prefix.length)
        .split('/')
        .filter(Boolean)
        .map((s) => decodeURIComponent(s));
    }
  }
  const qPath = req?.query?.__lmsPath;
  if (Array.isArray(qPath)) {
    return qPath.flatMap((s) => String(s).split('/')).filter(Boolean);
  }
  if (typeof qPath === 'string' && qPath.trim()) {
    return qPath
      .replace(/^\/+|\/+$/g, '')
      .split('/')
      .filter(Boolean)
      .map((s) => decodeURIComponent(s));
  }
  return [];
}

export function matchLmsRoute(segments) {
  const [a, b, c, d] = segments;
  if (segments.length === 1) {
    if (a === 'settings') return { handler: settingsHandler, params: {} };
    if (a === 'events') return { handler: eventsHandler, params: {} };
    if (a === 'overview') return { handler: overviewHandler, params: {} };
    if (a === 'my-learning') return { handler: myLearningHandler, params: {} };
    if (a === 'courses') return { handler: coursesIndexHandler, params: {} };
    if (a === 'catalogue') return { handler: catalogueIndexHandler, params: {} };
    if (a === 'marking') return { handler: markingIndexHandler, params: {} };
    if (a === 'learners') return { handler: learnersIndexHandler, params: {} };
    return null;
  }
  if (segments.length === 2) {
    if (a === 'courses') return { handler: courseDetailHandler, params: { id: b } };
    if (a === 'catalogue') return { handler: catalogueDetailHandler, params: { slugOrId: b } };
    if (a === 'assessments') return { handler: assessmentDetailHandler, params: { id: b } };
    if (a === 'marking') return { handler: markingDetailHandler, params: { attemptId: b } };
    if (a === 'learners') return { handler: learnerDetailHandler, params: { enrolmentId: b } };
    if (a === 'player') return { handler: playerCourseHandler, params: { courseId: b } };
    return null;
  }
  if (segments.length === 3) {
    if (a === 'courses') {
      if (c === 'content') return { handler: courseContentHandler, params: { id: b } };
      if (c === 'duplicate') return { handler: courseDuplicateHandler, params: { id: b } };
      if (c === 'status') return { handler: courseStatusHandler, params: { id: b } };
      if (c === 'access') return { handler: courseAccessHandler, params: { id: b } };
      if (c === 'checkout') return { handler: courseCheckoutHandler, params: { id: b } };
      if (c === 'enrol') return { handler: courseEnrolHandler, params: { id: b } };
      if (c === 'enrolments') return { handler: courseEnrolmentsHandler, params: { id: b } };
      if (c === 'completion') return { handler: courseCompletionHandler, params: { id: b } };
      if (c === 'progress') return { handler: courseProgressHandler, params: { id: b } };
    }
    if (a === 'assessments' && c === 'attempts') {
      return { handler: assessmentAttemptsHandler, params: { id: b } };
    }
    if (a === 'marking' && c === 'download') {
      return { handler: markingDownloadHandler, params: { attemptId: b } };
    }
    if (a === 'completions' && c === 'certificate') {
      return { handler: completionCertificateHandler, params: { id: b } };
    }
    if (a === 'player' && c === 'video-progress') {
      return { handler: playerVideoProgressHandler, params: { courseId: b } };
    }
    return null;
  }
  if (segments.length === 4) {
    if (a === 'player' && c === 'lessons') {
      return { handler: playerLessonHandler, params: { courseId: b, lessonId: d } };
    }
  }
  return null;
}

export default async function handler(req, res) {
  const segments = resolveSegments(req);
  const matched = matchLmsRoute(segments);
  if (!matched) {
    return res.status(404).json({ error: 'LMS endpoint not found' });
  }

  const nextQuery = { ...(req.query || {}) };
  delete nextQuery.__lmsPath;
  req.query = { ...nextQuery, ...matched.params };

  const blocked = await packageGate.check(req, ['lms', ...segments].join('/'));
  if (blocked) return res.status(blocked.status).json(blocked.body);

  return matched.handler(req, res);
}
