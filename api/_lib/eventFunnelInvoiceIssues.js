const REASONS = {
  invoice_creation_ambiguous: 'An earlier attempt may have reached Xero, so no new invoice is created until Xero has been checked. Contact support to recover it.',
  invoice_customer_identity_unverified: 'The payer could not be matched to one Xero contact. Correct the contact in Xero, then retry.',
  invoice_address_required: 'A new Xero contact needs a billing address. Add the contact in Xero or a billing address to the payer, then retry.',
  invoice_address_lookup_unavailable: 'The billing address could not be read.',
  payment_creation_ambiguous: 'The invoice exists, but recording the card payment was not confirmed. Check the invoice in Xero.',
  invoice_settlement_mismatch: 'The invoice in Xero does not match the card payment. Check the invoice in Xero.',
  invoice_evidence_mismatch: 'The invoice in Xero differs from the original checkout.',
  provider_reconnect_required: 'Xero needs to be reconnected.',
  provider_binding_changed: 'The connected accounting system is not the one used at checkout.',
  provider_rejected: 'Xero rejected the request.',
  provider_validation: 'Xero rejected the invoice details.',
  provider_rate_limited: 'Xero asked for a pause before further requests.',
  provider_unavailable: 'Xero was temporarily unavailable.',
  provider_or_transport_unavailable: 'The connection to Xero failed.',
  transport_ambiguous: 'Xero did not answer in time.',
  time_budget: 'The attempt ran out of time before anything was sent.',
  captured_charge_unverified: 'The card charge was not recorded at checkout. Contact support to recover it.',
  settlement_live_mode_unverified: 'The card payment is not a live payment.',
  accounting_company_unverified: 'The accounting company used at checkout could not be confirmed.',
  accounting_customer_missing: 'The checkout did not record who to invoice.',
  checkout_tax_unverified: 'The tax terms recorded at checkout are incomplete.',
};

export function funnelInvoiceReason(code) {
  if (!code) return null;
  return REASONS[code] || `Invoicing stopped for review (${String(code).replace(/_/g, ' ')}).`;
}

export function describeFunnelInvoiceIssue(order) {
  const invoices = (order.invoices || []).filter(item => !['complete', 'not_applicable'].includes(item.status))
    .map(item => ({
      id: item.id, status: item.status, invoiceNumber: item.invoiceNumber || null,
      retryable: item.retryable === true && !order.cancelled,
      reason: funnelInvoiceReason(item.reasonCode),
      firstReason: item.firstReasonCode && item.firstReasonCode !== item.reasonCode
        ? funnelInvoiceReason(item.firstReasonCode) : null,
      detail: item.detail || null,
    }));
  const purchaser = order.purchaser || {};
  return {
    orderId: order.orderId, createdAt: order.createdAt, paymentMethod: order.paymentMethod,
    amount: Number(order.payableMinor) / 100, currency: order.currency, cancelled: order.cancelled === true,
    payer: order.payer || null,
    bookedBy: [purchaser.first_name, purchaser.last_name].filter(Boolean).join(' ') || purchaser.email || null,
    invoices,
  };
}
