/**
 * POST /api/lms/courses/:id/status — Transition course status (draft, published, archived)
 * Enforces learner-impact warning & explicit confirmation on destructive transitions.
 */

import { supabase } from '../../../_lib/database.js';
import {
  isUuid,
  requireLmsPermission,
  transitionCourseStatus,
} from '../../../_lib/lmsService.js';

export async function handleCourseStatusTransition(req, res, dependencies = {}) {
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

  const nextStatus = String(req.body?.status || '').trim();
  const requiredPerm =
    nextStatus === 'archived' ? 'learning.courses.archive' : 'learning.courses.manage';

  const auth = await requireLmsPermission(req, res, requiredPerm, { ...dependencies, db });
  if (!auth) return;

  try {
    const result = await transitionCourseStatus(db, auth.tenantId, courseId, nextStatus, {
      confirmed: Boolean(req.body?.confirmed),
      actor: auth.actor,
    });
    if (!result.ok) {
      return res.status(result.status).json(result);
    }
    return res.status(200).json(result);
  } catch (err) {
    console.error('[POST /api/lms/courses/:id/status] Error:', err);
    return res.status(500).json({ error: 'Failed to update course status' });
  }
}

export default async function handler(req, res) {
  return handleCourseStatusTransition(req, res);
}
