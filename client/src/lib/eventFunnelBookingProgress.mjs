const terminal = new Set(['confirmed', 'cancelled', 'failed']);
export function funnelAwaitingBooking(order) {
  if (!order || terminal.has(order.state)) return false;
  return ['confirming', 'processing', 'succeeded'].includes(order.state)
    || (['account', 'public_invoice_po', 'free'].includes(order.paymentMethod) && order.state === 'payable');
}

export function funnelBookingInProgress({ order, finalizing, cardSubmitting, busy, payment, error }) {
  // Booking confirmation, not invoice readiness or the parent's refresh promise.
  if (error || terminal.has(order?.state)) return false;
  if (cardSubmitting) return true;
  if (funnelAwaitingBooking(order)) return true;
  // Waiting for the visitor's card details is not an in-flight booking.
  if (payment) return false;
  return Boolean(finalizing || busy === 'prepare' || busy === 'payment'
    || (busy === 'status' && order));
}
