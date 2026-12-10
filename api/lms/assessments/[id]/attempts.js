/**
 * POST /api/lms/assessments/:id/attempts — Submit a learner attempt for an assessment
 * or assignment. Enforces enrolment & max attempts, validates protected file uploads,
 * auto-grades objective questions, and preserves full historical attempt records.
 */

import { supabase } from '../../../_lib/database.js';
import { getTenantContext as defaultGetTenantContext } from '../../../_lib/tenantContext.js';
import { extractActorFromContext, isUuid } from '../../../_lib/lmsService.js';
import { submitLearnerAssessment } from '../../../_lib/lmsAssessmentService.js';

export async function handleSubmitAssessmentAttempt(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  const resolveContext = dependencies.getTenantContext ?? defaultGetTenantContext;

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const assessmentId = req.query?.id;
  if (!isUuid(assessmentId)) {
    return res.status(400).json({ error: 'Invalid assessment ID' });
  }

  const context = await resolveContext(req);
  if (!context?.isAuthenticated || !context?.tenantId) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  if (!context.memberId) {
    return res.status(403).json({ error: 'A member account is required to submit an assessment' });
  }

  try {
    const result = await submitLearnerAssessment(
      db,
      context.tenantId,
      assessmentId,
      {
        memberId: context.memberId,
        actor: extractActorFromContext(context),
      },
      req.body || {}
    );
    if (!result.ok) {
      return res.status(result.status).json(result);
    }
    return res.status(201).json(result);
  } catch (err) {
    console.error('[POST /api/lms/assessments/:id/attempts] Error:', err);
    return res.status(500).json({ error: 'Failed to submit assessment attempt' });
  }
}

export default async function handler(req, res) {
  return handleSubmitAssessmentAttempt(req, res);
}
