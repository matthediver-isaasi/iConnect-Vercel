/**
 * /api/admin/sample-content
 *
 * GET    lists the caller's sample items.
 * PATCH  { type, id, kept } sets "Keep this" on one item.
 * DELETE removes sample content, keeping what was chosen to be kept, what
 *        genuine data depends on and what has been edited; the response says
 *        what was kept and why.
 */

import { supabase } from '../../_lib/database.js';
import { getTenantContext, hasAdminAccess } from '../../_lib/tenantContext.js';
import { removeSampleContent, listSampleContent, SAMPLE_TYPES } from '../../_lib/sampleContent.js';
import { setSampleKept } from '../../_lib/sampleRegister.js';
import { cancelProvisionJob } from '../../_lib/libraryProvisioner.js';

export default async function handler(req, res) {
  if (!['GET', 'PATCH', 'DELETE', 'POST'].includes(req.method)) {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!supabase) return res.status(503).json({ error: 'Database not configured' });

  const ctx = await getTenantContext(req);
  if (!ctx?.tenantId) return res.status(401).json({ error: 'Authentication required' });
  if (!(await hasAdminAccess(ctx))) return res.status(403).json({ error: 'Admin access required' });

  try {
    if (req.method === 'GET') return res.status(200).json(await listSampleContent(ctx.tenantId));
    if (req.method === 'PATCH') {
      const { type, id, kept } = req.body || {};
      if (!Object.hasOwn(SAMPLE_TYPES, type) || typeof id !== 'string' || typeof kept !== 'boolean') {
        return res.status(400).json({ error: 'type, id and kept are required' });
      }
      const outcome = await setSampleKept(supabase, ctx.tenantId, { table: type, id, kept, by: ctx.memberId || null });
      if (outcome === 'not_found') return res.status(404).json({ error: 'That sample item no longer exists.' });
      if (outcome === 'unavailable') return res.status(503).json({ error: '"Keep this" is not available on this installation yet.' });
      return res.status(200).json({ success: true, kept });
    }
    // Stop any copy still running, so nothing arrives after removal.
    if ((await cancelProvisionJob(supabase, ctx.tenantId)).busy) {
      return res.status(409).json({ error: 'Sample content is still being created. Please try again in a minute.' });
    }
    return res.status(200).json(await removeSampleContent(ctx.tenantId));
  } catch (error) {
    console.error('[sample-content] request failed:', error.message);
    return res.status(503).json({ error: 'That sample content request failed. Please try again.' });
  }
}
