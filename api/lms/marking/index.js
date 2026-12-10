/**
 * GET /api/lms/marking — List learner assessment & assignment submissions
 * requiring manual marking (or filtered by status/course/search).
 * Gated by the `learning.assessments.mark` permission.
 */

import { supabase } from '../../_lib/database.js';
import { isUuid, requireLmsPermission } from '../../_lib/lmsService.js';
import { listMarkingQueue } from '../../_lib/lmsAssessmentService.js';

export async function handleListMarkingQueue(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const auth = await requireLmsPermission(req, res, 'learning.assessments.mark', { ...dependencies, db });
  if (!auth) return;

  const courseId = req.query?.courseId || null;
  if (courseId && !isUuid(courseId)) {
    return res.status(400).json({ error: 'Invalid courseId filter' });
  }

  try {
    const result = await listMarkingQueue(db, auth.tenantId, {
      courseId,
      status: req.query?.status || 'pending_marking',
      search: req.query?.search || '',
      limit: req.query?.limit ? Number(req.query.limit) : 100,
    });
    return res.status(200).json(result);
  } catch (err) {
    console.error('[GET /api/lms/marking] Error:', err);
    return res.status(500).json({ error: 'Failed to load manual marking queue' });
  }
}

export default async function handler(req, res) {
  return handleListMarkingQueue(req, res);
}
