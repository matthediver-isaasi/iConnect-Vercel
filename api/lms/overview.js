/**
 * GET /api/lms/overview — Tenant-scoped Learning Overview statistics,
 * actionable pending marking queue, and recent learning activity.
 * Gated by `learning.overview`.
 */

import { supabase } from '../_lib/database.js';
import { requireLmsPermission } from '../_lib/lmsService.js';
import { getLmsOverview } from '../_lib/lmsReportingService.js';
import {
  hasAdminAccess as defaultHasAdminAccess,
  hasFeatureAccess as defaultHasFeatureAccess,
} from '../_lib/tenantContext.js';

export async function handleLmsOverview(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  res.setHeader?.('Cache-Control', 'private, no-store');
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const auth = await requireLmsPermission(req, res, 'learning.overview', { ...dependencies, db });
  if (!auth) return;

  try {
    const checkAdmin = dependencies.hasAdminAccess ?? defaultHasAdminAccess;
    const checkFeature = dependencies.hasFeatureAccess ?? defaultHasFeatureAccess;
    let canMark = await checkAdmin(auth.context);
    if (!canMark && auth.context?.roleId) {
      canMark = await checkFeature(
        auth.context.roleId,
        'learning.assessments.mark',
        auth.context.memberExcludedFeatures || []
      );
    }

    const overview = await getLmsOverview(db, auth.tenantId, {
      includeMarkingQueue: Boolean(canMark),
      now: dependencies.now?.(),
    });
    return res.status(200).json(overview);
  } catch (err) {
    console.error('[GET /api/lms/overview] Error:', err);
    return res.status(500).json({ error: 'Failed to load learning overview' });
  }
}

export default async function handler(req, res) {
  return handleLmsOverview(req, res);
}
