// Booking-local draft default. Never normalise or replace a saved nonblank value.
export function bookingBillingAddress(address = {}) {
  return String(address?.invoicing_country || '').trim()
    ? address
    : { ...address, invoicing_country: 'United Kingdom' };
}
