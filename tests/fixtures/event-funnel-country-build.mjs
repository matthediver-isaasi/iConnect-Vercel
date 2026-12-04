import path from 'node:path';

// Keep checkout state and provider calls local while mounting the real billing UI.
export const countryCheckoutPlugin = {
  name: 'country-checkout-fixture',
  setup(builder) {
    builder.onResolve({ filter: /\/useEventFunnelCheckout$/ }, () => ({ path: 'hook', namespace: 'country-fixture' }));
    builder.onResolve({ filter: /EventFunnelCheckout(Funding|Payment)$|EventFunnelInvoices$/ }, () => ({ path: 'empty', namespace: 'country-fixture' }));
    builder.onLoad({ filter: /.*/, namespace: 'country-fixture' }, ({ path: name }) => ({
      contents: name === 'hook'
        ? `export const checkoutTerminal = state => ['confirmed','cancelled','failed'].includes(state);
           export const useEventFunnelCheckout = (...args) => {
             globalThis.__countryFixture.hookArgs = args;
             return globalThis.__countryFixture;
           };`
        : 'export default function Empty(){return null} export const EventFunnelDiscountCode=Empty; export const EventFunnelTrainingFund=Empty;',
      loader: 'js',
    }));
  },
};
export const countryBuildOptions = {
  bundle: true, write: false, jsx: 'automatic', logLevel: 'silent',
  alias: { '@': path.resolve('client/src') },
  loader: { '.css': 'empty' },
  plugins: [countryCheckoutPlugin],
};
export const completeAddress = {
  invoicing_address_line1: '12 Test Road', invoicing_address_line2: 'Accounts',
  invoicing_city: 'Leeds', invoicing_region: 'Yorkshire', invoicing_postal_code: 'LS1 1AA',
  invoicing_country: '',
};
export function countryFixture({ member = false, country = '', customers } = {}) {
  const requests = [];
  const summary = {
    revision: 2, currency: 'GBP', totalMinor: 1000, paymentMethods: ['card', 'public_invoice_po'],
    atCheckout: true, memberFunding: member, trainingFund: { enabled: false },
    customers: customers || (member ? [{
      kind: 'member', id: 'me', name: 'Test member',
      invoicingAddress: { source: 'structured', address: { ...completeAddress, invoicing_country: country } },
    }] : []),
    lines: [{ nodeId: 'source', ticketId: 'ticket', quantity: 1, amountMinor: 1000, eventTitle: 'Test event' }],
  };
  return {
    summary, order: null, fence: '', busy: '', error: null, requests,
    async quote(command) {
      requests.push({ action: 'quote', command });
      return { ...summary, payableMinor: 1000, paymentMethod: command.paymentMethod, discountMinor: 0, voucherMinor: 0, trainingFundMinor: 0 };
    },
    async prepare(command) { requests.push({ action: 'prepare', command }); return null; },
    async changePaymentMethod() { return { returned: true, summary }; },
    async returnToReservation() { return { returned: true, summary }; },
  };
}
