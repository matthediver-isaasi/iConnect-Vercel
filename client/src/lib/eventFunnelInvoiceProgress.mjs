const workStates = new Set(['pending', 'processing', 'retry', 'complete', 'needs_review']);
const deliveryStates = new Set(['pending', 'running', 'delivered', 'needs_review', 'not_applicable']);

export function validateFunnelInvoiceProgress(data) {
  if (!data || !deliveryStates.has(data.state) || !Array.isArray(data.invoices)
    || data.invoices.some(invoice => !invoice || typeof invoice.id !== 'string'
      || !workStates.has(invoice.status) || typeof invoice.available !== 'boolean'
      || (invoice.available && invoice.status !== 'complete'))
    || (data.email != null && (typeof data.email.to !== 'string'
      || !['pending', 'sent', 'unconfirmed'].includes(data.email.state)))) {
    throw new Error('Invoice information could not be verified. Your confirmed bookings have not changed.');
  }
  return data;
}

export function funnelInvoiceProgress(data) {
  const review = data.state === 'needs_review' || data.email?.state === 'unconfirmed'
    || data.invoices.some(invoice => invoice.status === 'needs_review');
  const preparing = data.state !== 'not_applicable' && !review
    && (!data.invoices.length || data.invoices.some(invoice => !invoice.available));
  const emailPending = data.state !== 'not_applicable' && !review && data.email?.state === 'pending';
  return { review, preparing, emailPending, waiting: preparing || emailPending };
}
