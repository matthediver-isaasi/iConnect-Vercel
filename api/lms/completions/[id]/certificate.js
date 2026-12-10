/**
 * GET /api/lms/completions/:id/certificate — Download the retained issued PDF
 * certificate for an LMS course completion (authorised for the earning learner
 * or an LMS administrator).
 */

import { supabase } from '../../../_lib/database.js';
import {
  getTenantContext as defaultGetTenantContext,
  hasAdminAccess as defaultHasAdminAccess,
  hasFeatureAccess as defaultHasFeatureAccess,
} from '../../../_lib/tenantContext.js';
import { isUuid } from '../../../_lib/lmsService.js';
import { getIssuedLmsCertificatePdf } from '../../../_lib/lmsCompletionService.js';

export async function handleLmsCompletionCertificate(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const completionId = req.query?.id;
  if (!isUuid(completionId)) {
    return res.status(400).json({ error: 'Invalid completion ID' });
  }

  const resolveContext = dependencies.getTenantContext ?? defaultGetTenantContext;
  const checkAdmin = dependencies.hasAdminAccess ?? defaultHasAdminAccess;
  const checkFeature = dependencies.hasFeatureAccess ?? defaultHasFeatureAccess;

  const context = await resolveContext(req);
  if (!context?.isAuthenticated || !context?.tenantId) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  let isAdmin = await checkAdmin(context);
  if (!isAdmin && context.roleId) {
    isAdmin = await checkFeature(
      context.roleId,
      'learning.courses',
      context.memberExcludedFeatures || []
    );
  }

  try {
    const result = await getIssuedLmsCertificatePdf(db, context.tenantId, completionId, {
      viewerMemberId: context.memberId || null,
      isAdmin,
    });
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${req.query?.inline === 'true' ? 'inline' : 'attachment'}; filename="${result.filename.replace(/["\r\n]/g, '_')}"`
    );
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.status(200).send(result.pdf);
  } catch (err) {
    console.error('[GET /api/lms/completions/:id/certificate] Error:', err);
    return res.status(500).json({ error: 'Failed to retrieve course certificate' });
  }
}

export default async function handler(req, res) {
  return handleLmsCompletionCertificate(req, res);
}
