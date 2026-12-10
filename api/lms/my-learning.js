/**
 * GET /api/lms/my-learning — Signed-in learner's My Learning dashboard
 * Compatible with session cookies and Bearer-token mobile sessions.
 */

import { supabase } from '../_lib/database.js';
import { getTenantContext as defaultGetTenantContext } from '../_lib/tenantContext.js';
import { getMyLearningDashboard } from '../_lib/lmsLearnerService.js';

export async function handleMyLearning(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  const resolveContext = dependencies.getTenantContext ?? defaultGetTenantContext;

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  try {
    const context = await resolveContext(req);
    if (!context?.isAuthenticated || !context?.tenantId) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (!context.memberId) {
      return res.status(200).json({
        ok: true,
        my_learning_title: 'My Learning',
        continue_learning: null,
        summary: { total: 0, in_progress: 0, not_started: 0, completed: 0, expired: 0 },
        courses: [],
      });
    }

    const result = await getMyLearningDashboard(db, context.tenantId, {
      memberId: context.memberId,
      statusFilter: req.query?.status || 'all',
      search: req.query?.search || '',
    });

    if (!result.ok) {
      return res.status(result.status || 400).json(result);
    }

    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).json(result);
  } catch (err) {
    console.error('[GET /api/lms/my-learning] Error:', err);
    return res.status(500).json({ error: 'Failed to load My Learning dashboard' });
  }
}

export default async function handler(req, res) {
  return handleMyLearning(req, res);
}
