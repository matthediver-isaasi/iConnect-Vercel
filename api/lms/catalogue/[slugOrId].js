/**
 * GET /api/lms/catalogue/:slugOrId — Course Catalogue detail view
 * Supports public visitors and authenticated members (cookie or Bearer token).
 * Returns course metadata, outline titles, pricing, CPD, and prerequisite status.
 */

import { supabase } from '../../_lib/database.js';
import {
  getTenantContext as defaultGetTenantContext,
  hasAdminAccess as defaultHasAdminAccess,
} from '../../_lib/tenantContext.js';
import { getCatalogueCourseDetail } from '../../_lib/lmsLearnerService.js';

export async function handleCatalogueDetail(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  const resolveContext = dependencies.getTenantContext ?? defaultGetTenantContext;
  const checkAdmin = dependencies.hasAdminAccess ?? defaultHasAdminAccess;

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const slugOrId = req.query?.slugOrId;
  if (!slugOrId || typeof slugOrId !== 'string') {
    return res.status(400).json({ error: 'Course slug or ID is required' });
  }

  try {
    const context = await resolveContext(req);
    if (!context?.tenantId) {
      return res.status(400).json({ error: 'Tenant context could not be resolved' });
    }

    const isAdmin = context.isAuthenticated ? await checkAdmin(context) : false;
    const result = await getCatalogueCourseDetail(db, context.tenantId, slugOrId, {
      memberId: context.memberId || null,
      isAdmin,
    });

    if (!result.ok) {
      return res.status(result.status || 404).json({ error: result.error || 'Course not found' });
    }

    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).json(result);
  } catch (err) {
    console.error('[GET /api/lms/catalogue/:slugOrId] Error:', err);
    return res.status(500).json({ error: 'Failed to load course details' });
  }
}

export default async function handler(req, res) {
  return handleCatalogueDetail(req, res);
}
