/**
 * POST /api/lms/courses/:id/progress — Record learner lesson completion or video
 * watch progress and automatically evaluate course completion.
 */

import { supabase } from '../../../_lib/database.js';
import { getTenantContext as defaultGetTenantContext } from '../../../_lib/tenantContext.js';
import { extractActorFromContext, isUuid } from '../../../_lib/lmsService.js';
import { recordLearnerLessonProgress } from '../../../_lib/lmsCompletionService.js';

export async function handleCourseProgress(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const courseId = req.query?.id;
  if (!isUuid(courseId)) {
    return res.status(400).json({ error: 'Invalid course ID' });
  }

  const resolveContext = dependencies.getTenantContext ?? defaultGetTenantContext;
  const context = await resolveContext(req);
  if (!context?.isAuthenticated || !context?.tenantId) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  if (!context.memberId) {
    return res.status(403).json({ error: 'A member account is required to record course progress' });
  }

  try {
    const result = await recordLearnerLessonProgress(
      db,
      context.tenantId,
      courseId,
      context.memberId,
      req.body || {},
      {
        actor: extractActorFromContext(context),
        dependencies,
      }
    );
    if (!result.ok) return res.status(result.status).json(result);
    return res.status(200).json(result);
  } catch (err) {
    console.error('[POST /api/lms/courses/:id/progress] Error:', err);
    return res.status(500).json({ error: 'Failed to record course progress' });
  }
}

export default async function handler(req, res) {
  return handleCourseProgress(req, res);
}
