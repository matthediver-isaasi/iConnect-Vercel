import { supabase } from '../../_lib/database.js';
import { getTenantContext, hasAdminAccess } from '../../_lib/tenantContext.js';
import { processEventInvoiceRecovery } from '../../_lib/eventInvoiceRecovery.js';
import { formatEventInvoiceReason, inspectXeroRecoveryInvoice } from '../../_lib/stripePayoutDiagnosis.js';
import { unifiedBookingChoices } from '../../_lib/unifiedBookingContract.js';
import { INVOICING_ADDRESS_KEYS, invoicingAddressError } from '../../../shared/invoicingAddress.js';

const ALLOWED_SOURCES = new Set(['booking', 'complex_event_booking']);
const ALLOWED_ADDRESS_KINDS = new Set(['organization', 'organization_group']);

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
        return res.status(409).json({ error: 'Workspace changed. Reload the page.' });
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
        .select('id, source, booking_group_reference, status, reason_code, invoice_id, invoice_number, payment_id, invoice_write_started_at, payment_write_started_at, snapshot')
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

      if (row.status === 'complete') {
        return res.status(200).json({
          ok: true,
          alreadyComplete: true,
          invoiceId: row.invoice_id || null,
          invoiceNumber: row.invoice_number || null,
        });
      }

      const isPaymentReview = Boolean(
        row.status === 'needs_review'
        && row.reason_code === 'payment_creation_ambiguous'
        && row.invoice_id
        && !row.payment_id
        && row.payment_write_started_at,
      );
      const isSettlementReview = Boolean(
        row.status === 'needs_review'
        && row.reason_code === 'invoice_settlement_mismatch'
        && row.invoice_id
        && !row.payment_id
        && !row.payment_write_started_at,
      );
      const isExistingInvoiceReview = isPaymentReview || isSettlementReview;

      let verifiedXeroInvoice = null;
      if (isExistingInvoiceReview) {
        verifiedXeroInvoice = await (deps.inspectInvoice || inspectXeroRecoveryInvoice)({
          invoiceId: row.invoice_id,
          expectedAmount: row.snapshot?.amount ?? null,
          tenantId: ctx.tenantId,
          xeroDeps: deps.xero,
        });
        if (!verifiedXeroInvoice || !['unpaid_safe_to_pay', 'already_paid'].includes(verifiedXeroInvoice.status)) {
          return res.status(409).json({
            error: verifiedXeroInvoice?.summary || 'Could not verify the existing Xero invoice state. Check Xero before taking action.',
          });
        }

        // If Xero confirms the exact invoice is already PAID in full for the expected amount,
        // link the verified existing invoice directly without posting a duplicate payment.
        if (verifiedXeroInvoice.status === 'already_paid') {
          const verifiedPaymentId = verifiedXeroInvoice.payments?.[0]?.paymentId || null;
          if (!verifiedPaymentId) {
            return res.status(409).json({
              error: 'Xero reports this invoice as PAID without an active payment record. Verify Xero before linking.',
            });
          }
          const { data: linked, error: linkErr } = await db.rpc('event_invoice_recovery_link_verified_paid_invoice', {
            p_id: row.id,
            p_tenant_id: ctx.tenantId,
            p_invoice_id: row.invoice_id,
            p_invoice_number: verifiedXeroInvoice.invoiceNumber || row.invoice_number || null,
            p_payment_id: verifiedPaymentId,
          });
          if (linkErr) {
            if (['42883', 'PGRST202'].includes(linkErr.code)) {
              return res.status(503).json({
                error: 'Linking a verified paid invoice is waiting on the database RPC migration (event_invoice_recovery_link_verified_paid_invoice).',
              });
            }
            return res.status(503).json({ error: 'Could not link the verified paid invoice. Please try again.' });
          }
          if (!linked?.id) {
            return res.status(409).json({
              error: 'This invoice job could not be linked — it may already have changed state or have a conflicting booking invoice.',
            });
          }
          return res.status(200).json({
            ok: true,
            linkedExistingPaid: true,
            invoiceId: linked.invoice_id || row.invoice_id,
            invoiceNumber: linked.invoice_number || verifiedXeroInvoice.invoiceNumber || row.invoice_number || null,
          });
        }
      } else if (row.invoice_id || row.invoice_write_started_at || row.payment_write_started_at || row.payment_id) {
        return res.status(409).json({
          error: 'An invoice or payment write was already started in Xero. Verify Xero before retrying so no duplicate invoice is created.',
        });
      }

      if (row.reason_code === 'snapshot_unavailable') {
        return res.status(409).json({
          error: 'Frozen checkout invoice evidence is unavailable for this booking and cannot be automatically retried.',
        });
      }

      // Optional: apply a complete invoicing address (either directly from a
      // related organisation/group or completed inline in the modal) before retrying.
      const applyAddress = body.applyAddress && typeof body.applyAddress === 'object' ? body.applyAddress : null;
      if (applyAddress) {
        const bookingQuery = await db
          .from(source)
          .select('id, member_id')
          .eq('tenant_id', ctx.tenantId)
          .eq('booking_group_reference', bookingGroupReference)
          .order('created_at', { ascending: true })
          .limit(1);
        const memberId = bookingQuery.data?.[0]?.member_id || null;
        if (bookingQuery.error || !memberId) {
          return res.status(409).json({ error: 'Could not verify the member record linked to this booking.' });
        }

        let resolvedAddr = null;
        let verifiedRelatedTarget = null;
        const rawInline = applyAddress.address && typeof applyAddress.address === 'object' ? applyAddress.address : null;
        const sourceKind = typeof applyAddress.sourceKind === 'string' ? applyAddress.sourceKind.trim() : '';
        const sourceId = typeof applyAddress.sourceId === 'string' ? applyAddress.sourceId.trim() : '';

        if (sourceKind || sourceId) {
          if (!ALLOWED_ADDRESS_KINDS.has(sourceKind) || !sourceId) {
            return res.status(400).json({ error: 'Select a valid organisation or organisation group.' });
          }
          const { choices } = await (deps.loadChoices || unifiedBookingChoices)(db, ctx.tenantId, memberId);
          const matched = (choices || []).find((c) => c.kind === sourceKind && c.id === sourceId);
          if (!matched) {
            return res.status(403).json({ error: 'Selected organisation or group is not related to this member.' });
          }
          verifiedRelatedTarget = matched;
          if (!rawInline) {
            resolvedAddr = matched.invoicingAddress?.address || null;
          }
        }

        if (rawInline) {
          resolvedAddr = Object.fromEntries(
            INVOICING_ADDRESS_KEYS.map((k) => [k, typeof rawInline[k] === 'string' ? rawInline[k].trim() : '']),
          );
        }

        if (!resolvedAddr || !resolvedAddr.invoicing_address_line1 || !resolvedAddr.invoicing_city
          || !resolvedAddr.invoicing_postal_code || !resolvedAddr.invoicing_country) {
          return res.status(400).json({
            error: 'Complete billing address required: street, city, postcode, and country must all be provided.',
          });
        }
        const addrErr = invoicingAddressError(resolvedAddr);
        if (addrErr) {
          return res.status(400).json({ error: addrErr });
        }

        const cleanFields = Object.fromEntries(
          INVOICING_ADDRESS_KEYS.map((k) => [k, resolvedAddr[k] ? String(resolvedAddr[k]).trim() : null]),
        );

        const { error: upsertErr } = await db
          .from('invoicing_address_private')
          .upsert({
            tenant_id: ctx.tenantId,
            owner_type: 'member',
            owner_id: memberId,
            ...cleanFields,
          }, { onConflict: 'tenant_id,owner_type,owner_id' });
        if (upsertErr) {
          return res.status(503).json({ error: 'Could not save invoicing address to the member record. Please try again.' });
        }

        if (applyAddress.alsoSaveToSource === true && verifiedRelatedTarget) {
          await db
            .from('invoicing_address_private')
            .upsert({
              tenant_id: ctx.tenantId,
              owner_type: verifiedRelatedTarget.kind,
              owner_id: verifiedRelatedTarget.id,
              ...cleanFields,
            }, { onConflict: 'tenant_id,owner_type,owner_id' });
        }
      }

      if (row.status === 'needs_review') {
        const rpcName = isPaymentReview
          ? 'event_invoice_recovery_release_payment_review'
          : isSettlementReview
            ? 'event_invoice_recovery_release_settlement_review'
            : 'event_invoice_recovery_release_review';
        const { data: released, error: releaseErr } = await db.rpc(rpcName, {
          p_id: row.id,
          p_tenant_id: ctx.tenantId,
        });
        if (releaseErr) {
          if (['42883', 'PGRST202'].includes(releaseErr.code)) {
            return res.status(503).json({
              error: `Self-service retry is waiting on the database release RPC migration (${rpcName}).`,
            });
          }
          return res.status(503).json({ error: 'Could not release invoice job for retry. Please try again.' });
        }
        if (!released?.id) {
          return res.status(409).json({
            error: 'This invoice job could not be released for retry — it may already be running or have changed state.',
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

      if (updated?.status === 'complete' || (!isExistingInvoiceReview && updated?.invoice_id)) {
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
