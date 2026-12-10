/**
 * PUT /api/lms/courses/:id/content — Save full Course -> optional Modules -> Lessons -> Blocks tree,
 * inline drip availability rules, and sequential learning toggle.
 */

import { supabase } from '../../../_lib/database.js';
import {
  isUuid,
  requireLmsPermission,
  saveCourseContentTree,
} from '../../../_lib/lmsService.js';

export async function handleSaveCourseContent(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  if (req.method !== 'PUT') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const courseId = req.query?.id;
  if (!isUuid(courseId)) {
    return res.status(400).json({ error: 'Invalid course ID' });
  }

  const auth = await requireLmsPermission(req, res, 'learning.courses.manage', { ...dependencies, db });
  if (!auth) return;

  try {
    const result = await saveCourseContentTree(db, auth.tenantId, courseId, req.body || {}, auth.actor);
    if (!result.ok) {
      return res.status(result.status).json(result);
    }
    return res.status(200).json(result);
  } catch (err) {
    if (err?.status === 400) {
      return res.status(400).json({ error: err.message });
    }
    console.error('[PUT /api/lms/courses/:id/content] Error:', err);
    return res.status(500).json({ error: 'Failed to save course content' });
  }
}

export default async function handler(req, res) {
  return handleSaveCourseContent(req, res);
}
