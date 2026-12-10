/**
 * POST /api/lms/courses/:id/duplicate — Duplicate a course structure without learner history,
 * reusing existing Mux video assets by reference.
 */

import { supabase } from '../../../_lib/database.js';
import {
  duplicateCourse,
  isUuid,
  requireLmsPermission,
} from '../../../_lib/lmsService.js';

export async function handleDuplicateCourse(req, res, dependencies = {}) {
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

  const auth = await requireLmsPermission(req, res, 'learning.courses.manage', { ...dependencies, db });
  if (!auth) return;

  try {
    const result = await duplicateCourse(db, auth.tenantId, courseId, auth.actor);
    if (!result.ok) {
      return res.status(result.status).json(result);
    }
    return res.status(201).json(result);
  } catch (err) {
    console.error('[POST /api/lms/courses/:id/duplicate] Error:', err);
    return res.status(500).json({ error: 'Failed to duplicate course' });
  }
}

export default async function handler(req, res) {
  return handleDuplicateCourse(req, res);
}
