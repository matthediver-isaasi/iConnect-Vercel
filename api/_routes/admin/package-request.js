/** POST /api/admin/package-request { planCode } -> ask for a level. */
import { supabase } from '../../_lib/database.js';
import { getTenantContext, hasAdminAccess } from '../../_lib/tenantContext.js';
import { LEVEL_CODES, writeRequest } from '../../_lib/packageRequest.js';

export function createPackageRequestHandler({ db, getContext, isAdmin }) {
  return async function handler(req, res) {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    if (!db) return res.status(503).json({ error: 'Database not configured' });
    const context = await getContext(req);
    if (!context?.tenantId || context.tenantMismatch) return res.status(401).json({ error: 'Authentication required' });
    if (!(await isAdmin(context))) return res.status(403).json({ error: 'Admin access required' });

    const planCode = req.body?.planCode;
    if (!LEVEL_CODES.includes(planCode)) return res.status(400).json({ error: 'Choose a level' });
    try {
      const { data: tenant, error } = await db.from('tenant').select('plan_code').eq('id', context.tenantId).single();
      if (error) throw error;
      const current = tenant.plan_code || 'free';
      const rank = LEVEL_CODES.indexOf(current);
      // Only upwards from Free or a lower level; anything else is a conversation.
      if ((current !== 'free' && rank === -1) || LEVEL_CODES.indexOf(planCode) <= rank) {
        return res.status(400).json({ error: 'That level is not an upgrade on what you have' });
      }
      const wanted = await db.from('plan').select('is_offered').eq('code', planCode).maybeSingle();
      if (wanted.error) throw wanted.error;
      if (wanted.data?.is_offered === false) return res.status(400).json({ error: 'That level is no longer on sale' });
      await writeRequest(db, context.tenantId, { plan_code: planCode, status: 'pending' });
      return res.status(200).json({ request: { planCode, status: 'pending' } });
    } catch (error) {
      console.error('[package-request]', error.message);
      return res.status(500).json({ error: 'Could not send your request. Please try again.' });
    }
  };
}

export default createPackageRequestHandler({ db: supabase, getContext: getTenantContext, isAdmin: hasAdminAccess });
