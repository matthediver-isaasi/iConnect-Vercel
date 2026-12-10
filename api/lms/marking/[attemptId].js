/**
 * GET /api/lms/marking/:attemptId — Load full submission detail for manual marking.
 * PATCH /api/lms/marking/:attemptId — Save manual scores, feedback, and pass/fail/resubmission decision.
 * Gated by `learning.assessments.mark`.
 */

import { supabase } from '../../_lib/database.js';
import { isUuid, requireLmsPermission } from '../../_lib/lmsService.js';
import {
  getMarkingSubmissionDetail,
  gradeManualAttempt,
} from '../../_lib/lmsAssessmentService.js';

export async function handleMarkingAttempt(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  if (req.method !== 'GET' && req.method !== 'PATCH') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const attemptId = req.query?.attemptId;
  if (!isUuid(attemptId)) {
    return res.status(400).json({ error: 'Invalid attempt ID' });
  }

  const auth = await requireLmsPermission(req, res, 'learning.assessments.mark', { ...dependencies, db });
  if (!auth) return;

  try {
    if (req.method === 'GET') {
      const result = await getMarkingSubmissionDetail(db, auth.tenantId, attemptId);
      if (!result.ok) {
        return res.status(result.status).json(result);
      }
      return res.status(200).json(result);
    }

    const result = await gradeManualAttempt(db, auth.tenantId, attemptId, req.body || {}, auth.actor);
    if (!result.ok) {
      return res.status(result.status).json(result);
    }
    return res.status(200).json(result);
  } catch (err) {
    console.error(`[${req.method} /api/lms/marking/:attemptId] Error:`, err);
    return res.status(500).json({ error: 'Failed to process manual marking request' });
  }
}

export default async function handler(req, res) {
  return handleMarkingAttempt(req, res);
}
