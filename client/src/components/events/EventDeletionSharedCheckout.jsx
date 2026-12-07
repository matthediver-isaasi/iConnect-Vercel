// Shared-checkout (Event Funnel) reporting for the event delete dialogs on the
// Events page and EventCard. Those registrations are refunded through their
// checkout rather than the per-booking card refund / credit-note path.

export function SharedCheckoutPreviewNotice({ sharedCheckout, testIdPrefix = 'delete' }) {
  if (!sharedCheckout) return null;
  if (sharedCheckout.status === 'unavailable') {
    return (
      <p className="text-warning" data-testid={`text-${testIdPrefix}-preview-shared-checkout-unavailable`}>
        ⚠ {sharedCheckout.message || 'Shared checkout ownership could not be checked.'} Deleting will stop before any refund until this can be checked.
      </p>
    );
  }
  if (!sharedCheckout.bookingCount) return null;
  const checkouts = sharedCheckout.checkoutCount || 1;
  return (
    <p data-testid={`text-${testIdPrefix}-preview-shared-checkout`}>
      <strong>{sharedCheckout.bookingCount}</strong> registration(s) were bought through {checkouts === 1 ? 'a shared checkout' : `${checkouts} shared checkouts`} and
      will be refunded in full through {checkouts === 1 ? 'that checkout' : 'each checkout separately'} (card, invoice credit, training fund and vouchers).
      Other registrations in the same checkout are not affected.
    </p>
  );
}

export function sharedCheckoutToastSuffix(data) {
  const outcomes = Array.isArray(data?.sharedCheckouts) ? data.sharedCheckouts : [];
  const cancelled = outcomes.filter(o => o.status === 'cancelled');
  if (!cancelled.length) return '';
  const registrations = cancelled.reduce((n, o) => n + (o.bookings?.length || 0), 0);
  const allComplete = cancelled.every(o => o.refunds === 'completed');
  return ` · ${registrations} shared-checkout registration(s) cancelled, refunds ${allComplete ? 'completed' : 'queued'}`;
}

export function SharedCheckoutOutcomeList({ sharedCheckouts, testIdPrefix = 'delete' }) {
  const outcomes = Array.isArray(sharedCheckouts) ? sharedCheckouts : [];
  if (!outcomes.length) return null;
  return (
    <div className="space-y-1" data-testid={`text-${testIdPrefix}-shared-checkout-outcomes`}>
      <p className="font-semibold text-slate-700">Shared checkouts:</p>
      <ul className="list-disc pl-4 max-h-32 overflow-auto">
        {outcomes.map((o) => (
          <li key={o.orderId} className={o.status === 'cancelled' ? 'text-slate-700' : 'text-red-700'}>
            {(o.bookings || []).length} registration(s) —{' '}
            {o.status === 'cancelled'
              ? `cancelled, refunds ${o.refunds === 'completed' ? 'completed' : 'queued'}`
              : (o.error || 'could not be cancelled')}
          </li>
        ))}
      </ul>
    </div>
  );
}
