/**
 * GET /api/tenant/package-access -> which features this organisation is without,
 * for locking screens and menus. Empty unless package blocking is on.
 */
import { getTenantContext, hasAdminAccess } from '../../_lib/tenantContext.js';
import { packageGate } from '../../_lib/packageGate.js';
import { FEATURES } from '../../../shared/featureCatalogue.js';

export function createPackageAccessHandler({ gate, getContext, isAdmin }) {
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
      return res.status(200).json({
        missing: FEATURES.filter((f) => !features.includes(f.key)).map((f) => f.key),
        isAdmin: await isAdmin(context),
      });
    } catch (error) {
      console.warn('[package-access] could not check:', error.message);
      return res.status(200).json(none);
    }
  };
}

export default createPackageAccessHandler({ gate: packageGate, getContext: getTenantContext, isAdmin: hasAdminAccess });
