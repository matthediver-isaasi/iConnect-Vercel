/**
 * GET /api/lms/learners/:enrolmentId — Individual learner progress,
 * lesson completion breakdown, assessment attempts, CPD award, and
 * certificate details for drill-down from the Learners directory.
 * Gated by `learning.learners`.
 */

import { supabase } from '../../_lib/database.js';
import { isUuid, requireLmsPermission } from '../../_lib/lmsService.js';
import { getLmsLearnerEnrolmentDetail } from '../../_lib/lmsReportingService.js';

export async function handleLmsLearnerDetail(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  res.setHeader?.('Cache-Control', 'private, no-store');
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const auth = await requireLmsPermission(req, res, 'learning.learners', { ...dependencies, db });
  if (!auth) return;

  const enrolmentId = req.query?.enrolmentId;
  if (!isUuid(enrolmentId)) {
    return res.status(400).json({ error: 'Invalid enrolment ID' });
  }

  try {
    const detail = await getLmsLearnerEnrolmentDetail(db, auth.tenantId, enrolmentId, {
      now: dependencies.now?.(),
    });
    if (!detail) {
      return res.status(404).json({ error: 'Learner enrolment not found' });
    }
    return res.status(200).json(detail);
  } catch (err) {
    console.error('[GET /api/lms/learners/:enrolmentId] Error:', err);
    return res.status(500).json({ error: 'Failed to load learner progress detail' });
  }
}

export default async function handler(req, res) {
  return handleLmsLearnerDetail(req, res);
}
