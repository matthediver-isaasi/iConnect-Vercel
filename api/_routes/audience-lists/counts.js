import { getTenantContext, hasAdminAccess } from '../../_lib/tenantContext.js';
import { supabase } from '../../_lib/database.js';
import { getTargetRecipients } from '../../_lib/campaignService.js';

export default async function handler(req, res) {
  if (req.method !== 'POST' && req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const tenantContext = await getTenantContext(req);
  if (!tenantContext.isAuthenticated || !tenantContext.tenantId) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  if (!(await hasAdminAccess(tenantContext))) {
    return res.status(403).json({ error: 'Admin access required' });
  }

  const { tenantId } = tenantContext;

  try {
    const ids = req.body?.ids;
    if (ids !== undefined && (!Array.isArray(ids) || ids.length > 50 ||
        ids.some(id => typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)))) {
      return res.status(400).json({ error: 'Invalid audience list selection.' });
    }
    if (Array.isArray(ids) && !ids.length) return res.json({ success: true, counts: {}, errors: {} });
    let query = supabase
      .from('audience_list')
      .select('id, target_audiences, ignore_opt_outs')
      .eq('tenant_id', tenantId);
    if (ids) query = query.in('id', ids);
    const { data: lists, error } = await query;

    if (error) {
      console.error('[AudienceListCounts] Fetch error:', error);
      return res.status(500).json({ error: error.message });
    }

    const counts = {};
    const errors = {};

    await Promise.all((lists || []).map(async (list) => {
      try {
        const fakeCampaign = {
          target_audiences: [{ type: 'audience_list', ids: [list.id] }],
        };
        const result = await getTargetRecipients(fakeCampaign, tenantId, true, false);
        if (result.success) {
          counts[list.id] = result.count;
        } else {
          errors[list.id] = result.error || 'Audience could not be resolved. Reopen it and check its filters.';
        }
      } catch (e) {
        errors[list.id] = e.message;
        console.error('[AudienceListCounts] Failed to resolve count for list', list.id, e.message);
      }
    }));

    return res.json({ success: true, counts, errors });
  } catch (err) {
    console.error('[AudienceListCounts] Error:', err);
    return res.status(500).json({ error: err.message });
  }
}
