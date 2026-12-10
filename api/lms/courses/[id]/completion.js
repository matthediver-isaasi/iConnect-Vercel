/**
 * GET /api/lms/courses/:id/completion — Load derived mandatory requirements,
 *     completion/CPD/certificate/drip config, and active tenant CPD certificate templates.
 * PUT /api/lms/courses/:id/completion — Save CPD points, certificate template,
 *     completion email, and drip notification settings.
 */

import { supabase } from '../../../_lib/database.js';
import { isUuid, requireLmsPermission } from '../../../_lib/lmsService.js';
import {
  getCourseCompletionConfig,
  saveCourseCompletionConfig,
} from '../../../_lib/lmsCompletionService.js';

export async function handleCourseCompletion(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const courseId = req.query?.id;
  if (!isUuid(courseId)) {
    return res.status(400).json({ error: 'Invalid course ID' });
  }

  if (req.method === 'GET') {
    const auth = await requireLmsPermission(req, res, 'learning.courses', { ...dependencies, db });
    if (!auth) return;

    try {
      const result = await getCourseCompletionConfig(db, auth.tenantId, courseId);
      if (!result.ok) return res.status(result.status).json(result);
      return res.status(200).json(result);
    } catch (err) {
      console.error('[GET /api/lms/courses/:id/completion] Error:', err);
      return res.status(500).json({ error: 'Failed to load course completion settings' });
    }
  }

  if (req.method === 'PUT') {
    const auth = await requireLmsPermission(req, res, 'learning.courses.manage', {
      ...dependencies,
      db,
    });
    if (!auth) return;

    try {
      const result = await saveCourseCompletionConfig(
        db,
        auth.tenantId,
        courseId,
        req.body || {},
        auth.actor
      );
      if (!result.ok) return res.status(result.status).json(result);
      return res.status(200).json(result);
    } catch (err) {
      console.error('[PUT /api/lms/courses/:id/completion] Error:', err);
      return res.status(500).json({ error: 'Failed to save course completion settings' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}

export default async function handler(req, res) {
  return handleCourseCompletion(req, res);
}
