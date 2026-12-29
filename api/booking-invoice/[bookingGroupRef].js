import { getSessionMember } from '../_lib/session.js';
import { getAccountingProvider, getAccountingProviderByName } from '../_lib/accountingProvider.js';
import { supabase } from '../_lib/database.js';
import { getTenantContext, hasAdminAccess } from '../_lib/tenantContext.js';
import { readFunnelInvoiceDownload, fetchFunnelInvoicePdf } from '../_lib/eventFunnelInvoiceReaders.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('CDN-Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!supabase) {
    return res.status(503).json({ error: 'Supabase not configured' });
  }

  const sessionMember = await getSessionMember(req);
  const context = await getTenantContext(req);
  if (context?.tenantMismatch || (sessionMember?.tenant_id && context?.tenantId && sessionMember.tenant_id !== context.tenantId)) {
    return res.status(403).json({ error: 'Workspace context mismatch' });
  }
  const isAdmin = context?.isAuthenticated && await hasAdminAccess(context);
  const tenantId = sessionMember?.tenant_id || (isAdmin && context?.tenantId);
  if (!tenantId || (!sessionMember && !isAdmin)) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const { bookingGroupRef } = req.query;

  if (!bookingGroupRef) {
    return res.status(400).json({ error: 'Booking group reference required' });
  }

  try {
    const sharedInvoice = await readFunnelInvoiceDownload({ db: supabase, tenantId,
      groupRef: bookingGroupRef, memberId: sessionMember?.id, isAdmin });
    if (sharedInvoice) {
      const pdf = await fetchFunnelInvoicePdf({ db: supabase, tenantId, link: sharedInvoice });
      const filename = String(sharedInvoice.invoiceNumber || bookingGroupRef).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0,100);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Length', pdf.length);
      res.setHeader('Content-Disposition', `${req.query.inline === 'true' ? 'inline' : 'attachment'}; filename="invoice-${filename}.pdf"`);
      return res.send(pdf);
    }
    let booking = null;

    const { data: regularBooking, error } = await supabase
      .from('booking')
      .select('xero_invoice_id, xero_invoice_number, accounting_provider, accounting_invoice_id, accounting_invoice_number, member_id, organization_id')
      .eq('booking_group_reference', bookingGroupRef)
      .eq('tenant_id', tenantId)
      .or('xero_invoice_id.not.is.null,accounting_invoice_id.not.is.null')
      .limit(1)
      .maybeSingle();

    if (error) {
      console.error('Error fetching booking:', error);
      return res.status(500).json({ error: 'Failed to fetch booking' });
    }

    booking = regularBooking;
    const hasInvoice = (b) => b && (b.accounting_invoice_id || b.xero_invoice_id);

    if (!hasInvoice(booking)) {
      const { data: complexBooking, error: complexError } = await supabase
        .from('complex_event_booking')
        .select('xero_invoice_id, xero_invoice_number, accounting_provider, accounting_invoice_id, accounting_invoice_number, member_id, organization_id')
        .eq('booking_group_reference', bookingGroupRef)
        .eq('tenant_id', tenantId)
        .or('xero_invoice_id.not.is.null,accounting_invoice_id.not.is.null')
        .limit(1)
        .maybeSingle();

      if (complexError) {
        console.error('Error fetching complex event booking:', complexError);
      }

      if (hasInvoice(complexBooking)) {
        booking = complexBooking;
      }
    }

    if (!hasInvoice(booking)) {
      return res.status(404).json({ error: 'Invoice not found for this booking' });
    }

    const isSameMember = !!sessionMember && booking.member_id === sessionMember.id;
    const isSameOrg = sessionMember?.organization_id && booking.organization_id && sessionMember.organization_id === booking.organization_id;
    
    if (!isAdmin && !isSameMember && !isSameOrg) {
      return res.status(403).json({ error: 'Not authorized to view this invoice' });
    }

    const appTenantId = tenantId;
    if (!appTenantId) {
      console.error('[booking-invoice] Cannot determine tenant for Xero PDF fetch');
      return res.status(500).json({ error: 'Cannot determine workspace context for invoice' });
    }

    const invoiceId = booking.accounting_invoice_id || booking.xero_invoice_id;
    const invoiceNumber = booking.accounting_invoice_number || booking.xero_invoice_number;
    // Historical linkage must not follow a subsequent active-provider switch.
    const pinnedProvider = booking.accounting_provider || (booking.xero_invoice_id ? 'xero' : null);
    const provider = pinnedProvider
      ? getAccountingProviderByName(pinnedProvider)
      : await getAccountingProvider(appTenantId);
    const pdfBuffer = await provider.fetchInvoicePdf(invoiceId, appTenantId);

    const inline = req.query.inline === 'true';

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Length', pdfBuffer.length);

    const disposition = inline ? 'inline' : 'attachment';
    res.setHeader('Content-Disposition', `${disposition}; filename="invoice-${invoiceNumber || bookingGroupRef}.pdf"`);

    return res.send(pdfBuffer);
  } catch (error) {
    if ([403,409,503].includes(error.status)) {
      return res.status(error.status).json({ error: 'The original checkout invoice is not available.' });
    }
    console.error('Error serving invoice PDF:', error);
    if (error.code === 'ACCOUNTING_PROVIDER_NONE' || error.code === 'ACCOUNTING_PROVIDER_NOT_CONFIGURED') {
      return res.status(503).json({ error: 'The invoice is temporarily unavailable. Please try again later.' });
    }
    return res.status(500).json({ error: 'Failed to fetch invoice from accounting provider' });
  }
}
