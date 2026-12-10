/**
 * GET /api/lms/courses/:id/enrol — Evaluate learner visibility, eligibility,
 *   prerequisites, pricing, and active enrolment / expiry status.
 * POST /api/lms/courses/:id/enrol — Free self-enrolment for authenticated learners.
 *   Unauthenticated visitors on public courses receive ACCOUNT_REGISTRATION_REQUIRED
 *   with login/registration routing so learning activity links to an identifiable learner.
 */

import { supabase } from '../../../_lib/database.js';
import { getTenantContext as defaultGetTenantContext, hasAdminAccess as defaultHasAdminAccess } from '../../../_lib/tenantContext.js';
import { isUuid, extractActorFromContext } from '../../../_lib/lmsService.js';
import { evaluateLearnerCourseAccess, selfEnrolInCourse } from '../../../_lib/lmsAccessService.js';

export async function handleCourseSelfEnrol(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  const resolveContext = dependencies.getTenantContext ?? defaultGetTenantContext;
  const checkAdmin = dependencies.hasAdminAccess ?? defaultHasAdminAccess;

  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const courseId = req.query?.id;
  if (!isUuid(courseId)) {
    return res.status(400).json({ error: 'Invalid course ID' });
  }

  const context = await resolveContext(req);
  const tenantId = context?.tenantId;
  if (!tenantId) {
    return res.status(400).json({ error: 'Tenant context could not be resolved' });
  }

  if (req.method === 'GET') {
    try {
      const isAdmin = context?.isAuthenticated ? await checkAdmin(context) : false;
      const result = await evaluateLearnerCourseAccess(db, tenantId, courseId, {
        memberId: context?.memberId || null,
        isAdmin,
      });
      if (!result.ok) {
        return res.status(result.status).json(result);
      }
      if (!result.can_view) {
        return res.status(404).json({ error: 'Course not found' });
      }
      return res.status(200).json(result);
    } catch (err) {
      console.error('[GET /api/lms/courses/:id/enrol] Error:', err);
      return res.status(500).json({ error: 'Failed to evaluate course access' });
    }
  }

  if (req.method === 'POST') {
    try {
      const result = await selfEnrolInCourse(db, tenantId, courseId, {
        memberId: context?.memberId || null,
        actor: extractActorFromContext(context),
      });
      if (!result.ok) {
        return res.status(result.status).json(result);
      }
      return res.status(result.status).json(result);
    } catch (err) {
      console.error('[POST /api/lms/courses/:id/enrol] Error:', err);
      return res.status(500).json({ error: 'Failed to enrol in course' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}

export default async function handler(req, res) {
  return handleCourseSelfEnrol(req, res);
}
