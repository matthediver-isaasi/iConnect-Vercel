import { supabase } from '../../_lib/database.js';
import { getTenantContext, hasAdminAccess } from '../../_lib/tenantContext.js';
import { diagnoseMissingInvoice } from '../../_lib/stripePayoutDiagnosis.js';

const ALLOWED_SOURCES = new Set(['booking', 'complex_event_booking']);

export function createEventInvoiceDiagnoseHandler(deps = {}) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    if (req.method !== 'GET') {
      return res.status(405).json({ error: 'Method not allowed' });
    }
    try {
      const ctx = await (deps.getContext || getTenantContext)(req);
      if (!ctx?.isAuthenticated || !ctx.tenantId) {
        return res.status(401).json({ error: 'Authentication required' });
      }
      if (ctx.tenantMismatch) {
        return res.status(409).json({ error: 'Workspace changed. Reload the page.' });
      }
      if (!(await (deps.checkAdmin || hasAdminAccess)(ctx))) {
        return res.status(403).json({ error: 'Admin access required' });
      }

      const source = typeof req.query?.source === 'string' ? req.query.source.trim() : '';
      const reference = typeof req.query?.reference === 'string' ? req.query.reference.trim() : '';
      if (!ALLOWED_SOURCES.has(source) || !reference || reference.length > 200) {
        return res.status(400).json({ error: 'Valid booking source and reference are required.' });
      }

      const diagnosis = await (deps.diagnose || diagnoseMissingInvoice)({
        db: deps.db || supabase,
        tenantId: ctx.tenantId,
        source,
        reference,
        xeroDeps: deps.xero,
      });
      return res.status(200).json(diagnosis);
    } catch (error) {
      console.error('[admin/event-invoice-diagnose] failed:', error?.message || error);
      return res.status(502).json({
        error: 'Could not inspect this booking invoice right now. Please try again.',
      });
    }
  };
}

export default createEventInvoiceDiagnoseHandler();
