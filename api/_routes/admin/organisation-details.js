/**
 * /api/admin/organisation-details
 *
 *   GET → the caller's organisation's legal details
 *   PUT → replace them
 *   POST { postcode } → UK addresses at that postcode
 */
import { supabase } from '../../_lib/database.js';
import { getTenantContext, hasAdminAccess } from '../../_lib/tenantContext.js';
import { cleanDetails } from '../../../shared/organisationDetails.js';
import { lookupIdealPostcodes, normalizeUkPostcode } from '../../_lib/idealPostcodes.js';

// Each search is billed to the platform. Counted per server instance, which is
// enough to stop a stuck or repeated search by a signed-in administrator.
const SEARCHES_PER_MINUTE = 10;

export function createOrganisationDetailsHandler({
  db, getContext, isAdmin,
  lookup = lookupIdealPostcodes, apiKey = () => process.env.IDEAL_POSTCODES_API_KEY,
}) {
  const searches = new Map();
  const allowSearch = (tenantId, now = Date.now()) => {
    const recent = (searches.get(tenantId) || []).filter((at) => now - at < 60_000);
    if (recent.length >= SEARCHES_PER_MINUTE) return false;
    searches.set(tenantId, [...recent, now]);
    return true;
  };

  return async function handler(req, res) {
    if (!db) return res.status(503).json({ error: 'Database not configured' });
    const ctx = await getContext(req);
    if (!ctx?.tenantId || !ctx.isAuthenticated) return res.status(401).json({ error: 'Authentication required' });
    if (!(await isAdmin(ctx))) return res.status(403).json({ error: 'Admin access required' });
    if (ctx.tenantMismatch) {
      return res.status(409).json({ code: 'TENANT_CONTEXT_CHANGED', error: 'Reload this tab after switching organisation.' });
    }
    if (!['GET', 'PUT', 'POST'].includes(req.method)) return res.status(405).json({ error: 'Method not allowed' });

    if (req.method === 'POST') {
      const postcode = normalizeUkPostcode(req.body?.postcode);
      if (!postcode) return res.status(400).json({ error: 'Enter a full UK postcode.' });
      const unavailable = 'Address search is unavailable. Enter your address below.';
      const key = apiKey();
      if (!key) return res.status(503).json({ error: unavailable });
      if (!allowSearch(ctx.tenantId)) {
        return res.status(429).json({ error: 'Too many searches. Please try again in a minute.' });
      }
      try {
        return res.status(200).json({ addresses: await lookup(postcode, key) });
      } catch (failure) {
        // The provider's URL carries the platform key, so log the message only.
        console.error('[Organisation address lookup] failed:', failure?.message);
        return res.status(502).json({ error: unavailable });
      }
    }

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
