/**
 * GET /api/lms/settings — Load tenant-wide learning defaults
 * PATCH /api/lms/settings — Update tenant-wide learning defaults
 */

import { supabase } from '../_lib/database.js';
import {
  getTenantLearningSettings,
  requireLmsPermission,
  upsertTenantLearningSettings,
} from '../_lib/lmsService.js';

export async function handleLmsSettings(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  if (req.method === 'GET') {
    const auth = await requireLmsPermission(req, res, 'learning.settings', { ...dependencies, db });
    if (!auth) return;

    try {
      const settings = await getTenantLearningSettings(db, auth.tenantId);
      return res.status(200).json({ settings });
    } catch (err) {
      console.error('[GET /api/lms/settings] Error:', err);
      return res.status(500).json({ error: 'Failed to load learning settings' });
    }
  }

  if (req.method === 'PATCH') {
    const auth = await requireLmsPermission(req, res, 'learning.settings', { ...dependencies, db });
    if (!auth) return;

    try {
      const result = await upsertTenantLearningSettings(db, auth.tenantId, req.body || {}, auth.actor);
      if (!result.ok) {
        return res.status(result.status).json(result);
      }
      return res.status(200).json({ settings: result.settings });
    } catch (err) {
      console.error('[PATCH /api/lms/settings] Error:', err);
      return res.status(500).json({ error: 'Failed to save learning settings' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}

export default async function handler(req, res) {
  return handleLmsSettings(req, res);
}
