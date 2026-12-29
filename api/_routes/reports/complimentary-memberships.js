import { supabase } from '../../_lib/database.js';
import { getTenantContext, hasAdminAccess, hasFeatureAccess } from '../../_lib/tenantContext.js';
import { loadComplimentaryMemberships, revokeComplimentaryMembership, revokeInput } from '../../_lib/complimentaryMembershipReport.js';

// Same gate as the Event Registration Report: administrator AND events.event-report.
export function makeComplimentaryMembershipHandler({ db, getContext, adminAccess, featureAccess }) {
  return async (req, res) => {
    res.setHeader?.('Cache-Control', 'private, no-store');
    if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({ error: 'Method not allowed' });
    if (!db) return res.status(500).json({ error: 'Database not configured' });
    try {
      const ctx = await getContext(req);
      if (!ctx?.tenantId || !ctx.isAuthenticated) return res.status(401).json({ error: 'Unauthorized' });
      if (ctx.tenantMismatch) return res.status(409).json({ error: 'Workspace context changed. Reload this page.' });
      if (!(await adminAccess(ctx))
        || (ctx.roleId && !(await featureAccess(ctx.roleId, 'events.event-report', ctx.memberExcludedFeatures)))) {
        return res.status(403).json({ error: 'You do not have access to the Complimentary Membership report' });
      }
      if (req.method === 'GET') return res.json(await loadComplimentaryMemberships(db, ctx.tenantId));
      const input = revokeInput(req.body);
      if (input.error) return res.status(400).json({ error: input.error });
      const result = await revokeComplimentaryMembership(db, ctx, input);
      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error('[complimentary-memberships]', error?.code || '', error?.message || error);
      return res.status(503).json({ error: 'Complimentary memberships could not be loaded. Please try again.' });
    }
  };
}

export default makeComplimentaryMembershipHandler({
  db: supabase, getContext: getTenantContext, adminAccess: hasAdminAccess, featureAccess: hasFeatureAccess,
});
