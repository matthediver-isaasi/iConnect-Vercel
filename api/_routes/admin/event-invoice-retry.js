import { supabase } from '../../_lib/database.js';
import { getTenantContext, hasAdminAccess } from '../../_lib/tenantContext.js';
import { processEventInvoiceRecovery } from '../../_lib/eventInvoiceRecovery.js';
import { formatEventInvoiceReason } from '../../_lib/stripePayoutDiagnosis.js';

const ALLOWED_SOURCES = new Set(['booking', 'complex_event_booking']);

export function createEventInvoiceRetryHandler(deps = {}) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Method not allowed' });
    }
    try {
      const ctx = await (deps.getContext || getTenantContext)(req);
      if (!ctx?.isAuthenticated || !ctx.tenantId) {
        return res.status(401).json({ error: 'Authentication required' });
      }
      if (ctx.tenantMismatch) {
        return res.status(409).json({ error: 'Tenant changed. Reload the page.' });
      }
      if (!(await (deps.checkAdmin || hasAdminAccess)(ctx))) {
        return res.status(403).json({ error: 'Admin access required' });
      }

      const db = deps.db || supabase;
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const source = typeof body.source === 'string' ? body.source.trim() : '';
      const bookingGroupReference = typeof body.bookingGroupReference === 'string'
        ? body.bookingGroupReference.trim()
        : '';

      if (!ALLOWED_SOURCES.has(source) || !bookingGroupReference || bookingGroupReference.length > 200) {
        return res.status(400).json({ error: 'Valid booking source and bookingGroupReference are required.' });
      }

      const { data: row, error: loadErr } = await db
        .from('event_invoice_recovery')
        .select('id, source, booking_group_reference, status, reason_code, invoice_id, invoice_number, payment_id, invoice_write_started_at, payment_write_started_at')
        .eq('tenant_id', ctx.tenantId)
        .eq('source', source)
        .eq('booking_group_reference', bookingGroupReference)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (loadErr) {
        return res.status(503).json({ error: 'Could not load invoice recovery state. Please try again.' });
      }
      if (!row) {
        return res.status(404).json({ error: 'No event invoice recovery record was found for this booking.' });
      }

      if (row.status === 'complete' || row.invoice_id) {
        return res.status(200).json({
          ok: true,
          alreadyComplete: true,
          invoiceId: row.invoice_id || null,
          invoiceNumber: row.invoice_number || null,
        });
      }

      if (row.invoice_write_started_at || row.payment_write_started_at || row.payment_id) {
        return res.status(409).json({
          error: 'An invoice or payment write was already started in Xero. Verify Xero before retrying so no duplicate invoice is created.',
        });
      }

      if (row.reason_code === 'snapshot_unavailable') {
        return res.status(409).json({
          error: 'Frozen checkout invoice evidence is unavailable for this booking and cannot be automatically retried.',
        });
      }

      if (row.status === 'needs_review') {
        const { data: released, error: releaseErr } = await db.rpc('event_invoice_recovery_release_review', {
          p_id: row.id,
          p_tenant_id: ctx.tenantId,
        });
        if (releaseErr) {
          if (['42883', 'PGRST202'].includes(releaseErr.code)) {
            return res.status(503).json({
              error: 'Self-service retry is waiting on the database release RPC migration (event_invoice_recovery_release_review).',
            });
          }
          return res.status(503).json({ error: 'Could not release invoice job for retry. Please try again.' });
        }
        if (!released?.id) {
          return res.status(409).json({
            error: 'This invoice job could not be released for retry — it may already be running or have started a Xero write.',
          });
        }
      }

      // Run one bounded immediate recovery attempt so the admin gets instant feedback.
      const runRecovery = deps.processRecovery || processEventInvoiceRecovery;
      await runRecovery({
        db,
        tenantId: ctx.tenantId,
        source,
        bookingGroupReference,
        deadlineAt: Date.now() + 12_000,
      }).catch(() => null);

      // Re-read authoritative state after the bounded attempt.
      const { data: updated } = await db
        .from('event_invoice_recovery')
        .select('status, reason_code, invoice_id, invoice_number')
        .eq('id', row.id)
        .eq('tenant_id', ctx.tenantId)
        .maybeSingle();

      if (updated?.invoice_id || updated?.status === 'complete') {
        return res.status(200).json({
          ok: true,
          invoiceId: updated.invoice_id || null,
          invoiceNumber: updated.invoice_number || null,
        });
      }

      if (updated?.status === 'needs_review') {
        const info = formatEventInvoiceReason(updated.reason_code);
        return res.status(422).json({
          error: info?.summary || `Retry paused again (${updated.reason_code || 'needs review'}).`,
          reasonCode: updated.reason_code || null,
        });
      }

      return res.status(202).json({
        ok: true,
        accounting_pending: true,
        message: 'Invoice retry queued. It should complete within a minute — refresh the report shortly to confirm.',
      });
    } catch (error) {
      console.error('[admin/event-invoice-retry] failed:', error?.message || error);
      return res.status(500).json({ error: 'Unexpected error while retrying event invoice.' });
    }
  };
}

export default createEventInvoiceRetryHandler();
