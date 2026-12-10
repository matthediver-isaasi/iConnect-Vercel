/**
 * GET /api/lms/player/:courseId — Server-enforced Course Player outline + active lesson
 * Supports `?preview=true` for administrators / course managers on draft or published courses
 * without writing any real learner progress.
 */

import { supabase } from '../../../_lib/database.js';
import {
  getTenantContext as defaultGetTenantContext,
  hasAdminAccess as defaultHasAdminAccess,
  hasFeatureAccess as defaultHasFeatureAccess,
} from '../../../_lib/tenantContext.js';
import { isUuid } from '../../../_lib/lmsService.js';
import { getCoursePlayerOutline } from '../../../_lib/lmsLearnerService.js';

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

export async function handleCoursePlayerOutline(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  const resolveContext = dependencies.getTenantContext ?? defaultGetTenantContext;
  const checkAdmin = dependencies.hasAdminAccess ?? defaultHasAdminAccess;
  const checkFeature = dependencies.hasFeatureAccess ?? defaultHasFeatureAccess;

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const courseId = req.query?.courseId;
  if (!isUuid(courseId)) {
    return res.status(400).json({ error: 'Invalid course ID' });
  }

  const lessonId = req.query?.lessonId || null;
  if (lessonId && !isUuid(lessonId)) {
    return res.status(400).json({ error: 'Invalid lesson ID' });
  }

  try {
    const context = await resolveContext(req);
    if (!context?.isAuthenticated || !context?.tenantId) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const previewRequested = req.query?.preview === 'true' || req.query?.preview === '1';
    let isPreview = false;
    if (previewRequested) {
      isPreview = await canUseLearnerPreview(context, checkAdmin, checkFeature);
      if (!isPreview) {
        return res.status(403).json({ error: 'You do not have permission to use Learner Preview' });
      }
    }

    const result = await getCoursePlayerOutline(db, context.tenantId, courseId, {
      memberId: context.memberId || null,
      isPreview,
      lessonId,
      dependencies,
    });

    if (!result.ok) {
      return res.status(result.status || 400).json(result);
    }

    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).json(result);
  } catch (err) {
    console.error('[GET /api/lms/player/:courseId] Error:', err);
    return res.status(500).json({ error: 'Failed to load course player' });
  }
}

export default async function handler(req, res) {
  return handleCoursePlayerOutline(req, res);
}
