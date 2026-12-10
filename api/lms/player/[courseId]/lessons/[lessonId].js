/**
 * GET /api/lms/player/:courseId/lessons/:lessonId — Fetch authorised lesson content + signed Mux tokens
 * POST /api/lms/player/:courseId/lessons/:lessonId — Mark lesson complete / incomplete (enforced server-side)
 */

import { supabase } from '../../../../_lib/database.js';
import {
  getTenantContext as defaultGetTenantContext,
  hasAdminAccess as defaultHasAdminAccess,
  hasFeatureAccess as defaultHasFeatureAccess,
} from '../../../../_lib/tenantContext.js';
import { extractActorFromContext, isUuid } from '../../../../_lib/lmsService.js';
import {
  getCoursePlayerLesson,
  recordLessonCompletion,
} from '../../../../_lib/lmsLearnerService.js';

async function canUseLearnerPreview(context, checkAdmin, checkFeature) {
  if (!context?.isAuthenticated) return false;
  if (await checkAdmin(context)) return true;
  if (context.roleId) {
    const excluded = context.memberExcludedFeatures || [];
    if (await checkFeature(context.roleId, 'learning.courses', excluded)) return true;
    if (await checkFeature(context.roleId, 'learning.courses.manage', excluded)) return true;
  }
  return false;
}

export async function handlePlayerLesson(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  const resolveContext = dependencies.getTenantContext ?? defaultGetTenantContext;
  const checkAdmin = dependencies.hasAdminAccess ?? defaultHasAdminAccess;
  const checkFeature = dependencies.hasFeatureAccess ?? defaultHasFeatureAccess;

  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const courseId = req.query?.courseId;
  const lessonId = req.query?.lessonId;
  if (!isUuid(courseId) || !isUuid(lessonId)) {
    return res.status(400).json({ error: 'Valid course ID and lesson ID are required' });
  }

  const context = await resolveContext(req);
  if (!context?.isAuthenticated || !context?.tenantId) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  if (req.method === 'GET') {
    try {
      const previewRequested = req.query?.preview === 'true' || req.query?.preview === '1';
      let isPreview = false;
      if (previewRequested) {
        isPreview = await canUseLearnerPreview(context, checkAdmin, checkFeature);
        if (!isPreview) {
          return res.status(403).json({ error: 'You do not have permission to use Learner Preview' });
        }
      }

      const result = await getCoursePlayerLesson(db, context.tenantId, courseId, lessonId, {
        memberId: context.memberId || null,
        isPreview,
        dependencies,
      });

      if (!result.ok) {
        return res.status(result.status || 400).json(result);
      }

      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).json(result);
    } catch (err) {
      console.error('[GET /api/lms/player/:courseId/lessons/:lessonId] Error:', err);
      return res.status(500).json({ error: 'Failed to load lesson' });
    }
  }

  if (req.method === 'POST') {
    if (!context.memberId) {
      return res.status(403).json({ error: 'A member account is required to record lesson progress' });
    }
    try {
      const completed = req.body?.completed !== false;
      const result = await recordLessonCompletion(db, context.tenantId, courseId, lessonId, {
        memberId: context.memberId,
        completed,
        actor: extractActorFromContext(context),
        dependencies,
      });

      if (!result.ok) {
        return res.status(result.status || 400).json(result);
      }
      return res.status(200).json(result);
    } catch (err) {
      console.error('[POST /api/lms/player/:courseId/lessons/:lessonId] Error:', err);
      return res.status(500).json({ error: 'Failed to update lesson completion' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}

export default async function handler(req, res) {
  return handlePlayerLesson(req, res);
}
