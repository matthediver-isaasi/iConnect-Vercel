/**
 * GET /api/tenant/package-access -> which features this organisation is without,
 * for locking screens and menus. Empty unless package blocking is on.
 */
import { getTenantContext, hasAdminAccess } from '../../_lib/tenantContext.js';
import { packageGate } from '../../_lib/packageGate.js';
import { supabase } from '../../_lib/database.js';
import { FEATURES } from '../../../shared/featureCatalogue.js';

// Lowest first; the first level listing a feature is the one to name.
const LEVEL_CODES = ['starter', 'growth', 'enterprise'];

async function readLevels(missing, db = supabase) {
  const { data, error } = await db.from('plan').select('code,name,features').in('code', LEVEL_CODES);
  if (error) return {};
  const plans = LEVEL_CODES.map((code) => data.find((plan) => plan.code === code)).filter(Boolean);
  return Object.fromEntries(missing.flatMap((key) => {
    const plan = plans.find((item) => item.features?.includes(key));
    return plan ? [[key, plan.name]] : [];
  }));
}

export function createPackageAccessHandler({ gate, getContext, isAdmin, getLevels = readLevels }) {
  return async function handler(req, res) {
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
    res.setHeader('Cache-Control', 'private, no-store');
    const none = { missing: [], isAdmin: false };
    try {
      if (!(await gate.isEnforced())) return res.status(200).json(none);
      const context = await getContext(req);
      if (!context?.tenantId || context.tenantMismatch) return res.status(200).json(none);
      const features = await gate.tenantFeatures(context.tenantId);
      if (!features) return res.status(200).json(none);
      const missing = FEATURES.filter((f) => !features.includes(f.key)).map((f) => f.key);
      const admin = await isAdmin(context);
      return res.status(200).json({ missing, isAdmin: admin, ...(admin && { levels: await getLevels(missing) }) });
    } catch (error) {
      console.warn('[package-access] could not check:', error.message);
      return res.status(200).json(none);
    }
  };
}

export default createPackageAccessHandler({ gate: packageGate, getContext: getTenantContext, isAdmin: hasAdminAccess });
