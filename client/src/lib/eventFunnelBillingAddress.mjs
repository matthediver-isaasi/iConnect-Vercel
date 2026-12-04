// Funnel-only draft default. Never normalise or replace a saved nonblank value.
export function funnelBillingAddress(address = {}) {
  return String(address?.invoicing_country || '').trim()
    ? address
    : { ...address, invoicing_country: 'United Kingdom' };
}
