import { supabase } from '../../_lib/database.js';
import { getTenantContext, hasAdminAccess } from '../../_lib/tenantContext.js';
import { describeFunnelInvoiceIssue } from '../../_lib/eventFunnelInvoiceIssues.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const missing = error => ['42883', 'PGRST202'].includes(error?.code);

/** Administrators see checkout orders that are paid for or confirmed but not
 * invoiced, and may retry one that never reached the accounting provider. */
export function createEventFunnelInvoiceIssuesHandler(deps = {}) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({ error: 'Method not allowed' });
    try {
      const ctx = await (deps.getContext || getTenantContext)(req);
      if (!ctx?.isAuthenticated || !ctx.tenantId) return res.status(401).json({ error: 'Authentication required' });
      if (ctx.tenantMismatch) return res.status(409).json({ error: 'Workspace changed. Reload the page.' });
      if (!(await (deps.checkAdmin || hasAdminAccess)(ctx))) return res.status(403).json({ error: 'Admin access required' });
      const db = deps.db || supabase;
      if (req.method === 'GET') {
        const result = await db.rpc('event_funnel_invoice_issues', { p_tenant: ctx.tenantId });
        if (missing(result.error)) return res.status(200).json({ available: false, orders: [] });
        if (result.error || !Array.isArray(result.data)) {
          return res.status(503).json({ error: 'Could not check checkout invoices. Please try again.' });
        }
        return res.status(200).json({ available: true, orders: result.data.map(describeFunnelInvoiceIssue) });
      }
      const workId = typeof req.body?.workId === 'string' ? req.body.workId : '';
      if (!UUID.test(workId)) return res.status(400).json({ error: 'Choose an invoice to retry.' });
      const result = await db.rpc('event_funnel_invoice_retry', {
        p_tenant: ctx.tenantId, p_work: workId, p_actor: `administrator:${ctx.memberId || ctx.userId || 'unknown'}`,
      });
      if (result.error) return res.status(503).json({ error: 'Could not queue the retry. Please try again.' });
      if (result.data !== true) {
        return res.status(409).json({ error: 'This invoice can no longer be retried here. Refresh the list.' });
      }
      return res.status(202).json({ queued: true });
    } catch (error) {
      console.error('[admin/event-funnel-invoice-issues] failed:', error?.message || error);
      return res.status(500).json({ error: 'Unexpected error while checking checkout invoices.' });
    }
  };
}

export default createEventFunnelInvoiceIssuesHandler();
