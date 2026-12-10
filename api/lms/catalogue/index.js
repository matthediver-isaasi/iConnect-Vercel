/**
 * GET /api/lms/catalogue — List visible courses for the Course Catalogue
 * Supports public visitors (hostname tenant resolution) and authenticated members
 * (cookie or Bearer token), with search and category filters.
 */

import { supabase } from '../../_lib/database.js';
import {
  getTenantContext as defaultGetTenantContext,
  hasAdminAccess as defaultHasAdminAccess,
} from '../../_lib/tenantContext.js';
import { listCatalogueCourses } from '../../_lib/lmsLearnerService.js';

export async function handleListCatalogue(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  const resolveContext = dependencies.getTenantContext ?? defaultGetTenantContext;
  const checkAdmin = dependencies.hasAdminAccess ?? defaultHasAdminAccess;

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  try {
    const context = await resolveContext(req);
    if (!context?.tenantId) {
      return res.status(400).json({ error: 'Tenant context could not be resolved' });
    }

    const isAdmin = context.isAuthenticated ? await checkAdmin(context) : false;
    const result = await listCatalogueCourses(db, context.tenantId, {
      memberId: context.memberId || null,
      isAdmin,
      search: req.query?.search || '',
      category: req.query?.category || '',
    });

    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).json(result);
  } catch (err) {
    console.error('[GET /api/lms/catalogue] Error:', err);
    return res.status(500).json({ error: 'Failed to load course catalogue' });
  }
}

export default async function handler(req, res) {
  return handleListCatalogue(req, res);
}
