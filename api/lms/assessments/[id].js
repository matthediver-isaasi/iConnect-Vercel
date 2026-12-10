/**
 * GET /api/lms/assessments/:id — Fetch an active assessment for an enrolled learner
 * (or staff preview), applying question randomisation when enabled and returning
 * attempt history without exposing answer keys for unsubmitted questions.
 */

import { supabase } from '../../_lib/database.js';
import {
  getTenantContext as defaultGetTenantContext,
  hasAdminAccess as defaultHasAdminAccess,
  hasFeatureAccess as defaultHasFeatureAccess,
} from '../../_lib/tenantContext.js';
import { isUuid } from '../../_lib/lmsService.js';
import { getLearnerAssessment } from '../../_lib/lmsAssessmentService.js';

export async function handleGetAssessment(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  const resolveContext = dependencies.getTenantContext ?? defaultGetTenantContext;
  const checkAdmin = dependencies.hasAdminAccess ?? defaultHasAdminAccess;
  const checkFeature = dependencies.hasFeatureAccess ?? defaultHasFeatureAccess;

  if (req.method !== 'GET') {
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

  // Allow staff preview when requested by an admin or course manager/marker
  const previewRequested = req.query?.preview === 'true' || req.query?.preview === '1';
  let isStaffPreview = false;
  if (previewRequested) {
    isStaffPreview = await checkAdmin(context);
    if (!isStaffPreview && context.roleId) {
      isStaffPreview =
        (await checkFeature(context.roleId, 'learning.courses', context.memberExcludedFeatures || [])) ||
        (await checkFeature(context.roleId, 'learning.assessments.mark', context.memberExcludedFeatures || []));
    }
  }

  try {
    const result = await getLearnerAssessment(db, context.tenantId, assessmentId, {
      memberId: context.memberId || null,
      isStaffPreview,
    });
    if (!result.ok) {
      return res.status(result.status).json(result);
    }
    return res.status(200).json(result);
  } catch (err) {
    console.error('[GET /api/lms/assessments/:id] Error:', err);
    return res.status(500).json({ error: 'Failed to load assessment' });
  }
}

export default async function handler(req, res) {
  return handleGetAssessment(req, res);
}
