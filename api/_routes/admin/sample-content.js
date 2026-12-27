/**
 * DELETE /api/admin/sample-content
 *
 * Removes the caller's sample records, keeping any that genuine data depends on
 * or that have been edited; the response says what was kept and why.
 */

import { supabase } from '../../_lib/database.js';
import { getTenantContext, hasAdminAccess } from '../../_lib/tenantContext.js';
import { removeSampleContent } from '../../_lib/onboardingSeeder.js';

export default async function handler(req, res) {
  if (req.method !== 'DELETE' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!supabase) return res.status(503).json({ error: 'Database not configured' });

  const ctx = await getTenantContext(req);
  if (!ctx?.tenantId) return res.status(401).json({ error: 'Authentication required' });
  if (!(await hasAdminAccess(ctx))) return res.status(403).json({ error: 'Admin access required' });

  try {
    return res.status(200).json(await removeSampleContent(ctx.tenantId));
  } catch (error) {
    console.error('[sample-content] removal failed:', error.message);
    return res.status(503).json({ error: 'Sample content could not be removed. Please try again.' });
  }
}
