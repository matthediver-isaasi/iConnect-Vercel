/**
 * /api/admin/organisation-details
 *
 *   GET → the caller's organisation's legal details
 *   PUT → replace them
 */
import { supabase } from '../../_lib/database.js';
import { getTenantContext, hasAdminAccess } from '../../_lib/tenantContext.js';
import { cleanDetails } from '../../../shared/organisationDetails.js';

export function createOrganisationDetailsHandler({ db, getContext, isAdmin }) {
  return async function handler(req, res) {
    if (!db) return res.status(503).json({ error: 'Database not configured' });
    const ctx = await getContext(req);
    if (!ctx?.tenantId || !ctx.isAuthenticated) return res.status(401).json({ error: 'Authentication required' });
    if (!(await isAdmin(ctx))) return res.status(403).json({ error: 'Admin access required' });
    if (ctx.tenantMismatch) {
      return res.status(409).json({ code: 'TENANT_CONTEXT_CHANGED', error: 'Reload this tab after switching organisation.' });
    }
    if (!['GET', 'PUT'].includes(req.method)) return res.status(405).json({ error: 'Method not allowed' });

    const { data: tenant, error } = await db.from('tenant').select('name, settings').eq('id', ctx.tenantId).single();
    if (error || !tenant) return res.status(500).json({ error: 'Could not load your organisation.' });

    if (req.method === 'GET') {
      return res.status(200).json({ name: tenant.name, details: tenant.settings?.business_details || {} });
    }

    const { details, error: invalid } = cleanDetails(req.body);
    if (invalid) return res.status(400).json({ error: invalid });
    const saved = await db.from('tenant')
      .update({ settings: { ...(tenant.settings || {}), business_details: details } })
      .eq('id', ctx.tenantId);
    if (saved.error) return res.status(500).json({ error: 'Could not save your details.' });
    return res.status(200).json({ name: tenant.name, details });
  };
}

export default createOrganisationDetailsHandler({ db: supabase, getContext: getTenantContext, isAdmin: hasAdminAccess });
