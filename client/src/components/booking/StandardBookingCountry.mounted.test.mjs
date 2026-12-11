import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import Module from 'node:module';
import path from 'node:path';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { bookingBillingAddress } from '../../lib/bookingBillingAddress.mjs';
import { invoiceAddressDraft } from '../../lib/eventInvoiceAddress.mjs';

const dom = new JSDOM('<html><body></body></html>', { url: 'https://isolated.example.test/booking' });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Element',
  'DocumentFragment', 'Event', 'CustomEvent', 'MouseEvent', 'NodeFilter', 'MutationObserver', 'Node',
  'sessionStorage', 'localStorage'])
  Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const React = (await import('react')).default, { act } = React;
const { createRoot } = await import('react-dom/client');
// The component bundle is CommonJS: use the same export condition for context.
const { QueryClient, QueryClientProvider } = Module.createRequire(import.meta.url)('@tanstack/react-query');
const h = React.createElement;

// Mount the real ordinary checkout, not a replacement submit handler.
// Every provider boundary is local; unexpected calls fail the test.
const stubs = {
  '@/api/base44Client': `
    export const getActiveTenantId = () => 'tenant';
    export const subscribeToActiveTenantId = () => () => {};
    export const base44 = { entities: { Voucher: { list: async () => [] } },
      functions: { invoke: async (name, payload) => {
        if (name === 'checkDuplicateRegistrations') return {data:{duplicates:[]}};
        if (name === 'getProgramEntitlements') return {data:{personal_balances:{}}};
        if (name === 'getStripePublishableKey') return {data:{}};
        if (name === 'createOneOffEventBooking') {
          globalThis.__standardCountry.requests.push(payload);
          return {data:{success:false,error:'Isolated test stops after submission'}};
        }
        throw new Error('Unexpected provider call: ' + name);
      } } };`,
  '@/api/publicClient': `export const publicClient = {
    listSystemSettings: async () => [],
    getSystemSetting: async () => null,
    checkMemberEmail: async () => ({isMember:false})
  };`,
  '@/lib/adminFetch': `export const adminFetch = () => {throw new Error('Unexpected HTTP call')};`,
  '@/contexts/EventReservationContext': `export const useOwnedEventReservation = () => null;`,
  '@/hooks/useUnifiedBookingCapability': `export const useUnifiedBookingCapability = () => globalThis.__standardCountry.discovery;`,
  '@/hooks/useBalancesRealtime': `export const useBalancesRealtime = () => ({isConnected:false});`,
  './WaitingListCheckout': `export default function WaitingList() { throw new Error('Unexpected waiting list checkout'); }`,
  './EventInvoiceAddressStep': `export const useEventInvoiceAddress = () => ({
    selection:null, step:null, notice:null, discover:async()=>null, freeze:()=>{},
    reset:()=>{}, handleError:()=>false
  });`,
  sonner: `export const toast = {error:message=>globalThis.__standardCountry.errors.push(message),
    success:()=>{},info:()=>{},warning:()=>{}};`,
};
const bundle = await build({
  entryPoints: ['client/src/components/booking/PaymentOptions.jsx'],
  bundle: true, write: false, packages: 'external', platform: 'node', format: 'cjs',
  jsx: 'automatic', loader: { '.css': 'empty' }, alias: { '@': path.resolve('client/src') },
  define: { 'import.meta.env.DEV': 'false' },
  plugins: [{
    name: 'standard-country-boundaries',
    setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => stubs[args.path]
        ? { path: args.path, namespace: 'fixture' } : undefined);
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({
        contents: stubs[args.path], loader: 'js',
      }));
    },
  }],
});
const compiled = new Module(`${process.cwd()}/standard-country.cjs`);
compiled.filename = `${process.cwd()}/standard-country.cjs`;
compiled.paths = Module._nodeModulePaths(process.cwd());
compiled._compile(bundle.outputFiles[0].text, compiled.filename);
const PaymentOptions = compiled.exports.default;
const { buildUnifiedStripeBillingDetails } = compiled.exports;
after(() => { delete globalThis.__standardCountry; dom.window.close(); });

const address = {
  invoicing_address_line1: '12 Test Road', invoicing_address_line2: '',
  invoicing_city: 'Leeds', invoicing_region: '', invoicing_postal_code: 'LS1 1AA',
  invoicing_country: '',
};
const choice = (kind, id, country) => ({
  kind, id, name: id,
  invoicingAddress: { source: 'structured', address: { ...address, invoicing_country: country } },
});
async function mount({ member = false, country = '', enabled = true, allowPo = true, complex = true } = {}) {
  const choices = member ? [
    choice('member', 'me', country), choice('organization', 'employer', 'GB'),
    choice('organization_group', 'trust', 'Lao PDR'), choice('organization', 'unknown', 'Atlantis'),
    choice('organization', 'blank', ''),
  ] : [];
  const original = structuredClone(choices);
  const requests = [], errors = [];
  globalThis.__standardCountry = {
    discovery: { data: { version: 2, enabled, choices }, isPending: false, isError: false }, errors, requests,
  };
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const queryClient = new QueryClient({ defaultOptions: {
    queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 },
  } });
  const person = { id: 'me', tenant_id: 'tenant', first_name: 'Test', last_name: 'Booker',
    email: 'booker@example.test', isValid: true };
  await act(async () => {
    root.render(h(QueryClientProvider, { client: queryClient }, h(PaymentOptions, {
      event: { id: 'event', tenant_id: 'tenant', title: 'Workshop', allow_public_invoice_po: allowPo },
      totalCost: 125, ticketPrice: 125, numberOfLinks: 0, attendees: [person],
      memberInfo: member ? person : null, organizationInfo: null, registrationMode: 'self',
      isComplexEvent: complex, isOneOffEvent: !complex,
      isGuestCheckout: !member, guestInfo: person, renderAsCard: false,
      oneOffCostDetails: { subtotal: 125, total: 125 },
      selectedTicketClass: { id: 'ticket', name: 'Public', price: 125, visibility_mode: 'members_and_public' },
      complexEventApi: { submitBooking: async payload => {
        requests.push(payload);
        return { success: false, error: 'Isolated test stops after submission' };
      } },
    })));
  });
  // Settle cached settings and their dependent queries.
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 25)); });
  return {
    host, requests, errors, choices, original,
    async select(selector, value) {
      const node = host.querySelector(selector);
      assert.ok(node, selector);
      await act(async () => { node.value = value; node.dispatchEvent(new Event('change', { bubbles: true })); });
    },
    async input(key, value) {
      const node = host.querySelector(`#unified-${key}`);
      await act(async () => {
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(node, value);
        node.dispatchEvent(new Event('input', { bubbles: true }));
      });
    },
    async click(text) {
      const button = [...host.querySelectorAll('button, label')].find(node => node.textContent.includes(text));
      assert.ok(button, text); await act(async () => button.click());
    },
    async submit() {
      const button = host.querySelector('#confirm-booking-button');
      assert.equal(button.disabled, false, `Booking enabled: ${host.textContent}`);
      await act(async () => button.click());
      return requests.at(-1);
    },
    async close() {
      assert.deepEqual(choices, original, 'saved customer addresses are never mutated');
      await act(async () => root.unmount()); queryClient.clear(); host.remove(); sessionStorage.clear();
    },
  };
}

test('shared invoice drafts stay blank; only booking-local missing countries default', () => {
  assert.equal(invoiceAddressDraft(null).invoicing_country, '');
  assert.equal(bookingBillingAddress(address).invoicing_country, 'United Kingdom');
  assert.equal(address.invoicing_country, '');
  for (const country of ['GB', 'Lao PDR', 'Atlantis']) {
    const saved = { ...address, invoicing_country: country };
    assert.equal(bookingBillingAddress(saved), saved);
  }
});

test('ordinary guest country changes reach the submitted invoice customer', async () => {
  const f = await mount();
  try {
    assert.equal(f.host.querySelector('#unified-invoicing_country').value, 'United Kingdom');
    await f.click('Invoice / PO');
    await f.input('invoicing_address_line1', address.invoicing_address_line1);
    await f.input('invoicing_city', address.invoicing_city);
    await f.input('invoicing_postal_code', address.invoicing_postal_code);
    await f.select('#unified-invoicing_country', 'France');
    const payload = await f.submit();
    assert.ok(payload, f.errors.join('; '));
    assert.equal(payload.unifiedInvoiceSelection.kind, 'guest');
    assert.equal(payload.unifiedInvoiceSelection.address.invoicing_country, 'France');
    assert.equal(payload.booking_contract_version, 2);
    assert.equal(payload.payment_method, 'public_invoice_po');
  } finally { await f.close(); }
});

test('ordinary one-off booking submits its selected country too', async () => {
  const f = await mount({ complex: false });
  try {
    await f.click('Invoice / PO');
    for (const key of ['invoicing_address_line1', 'invoicing_city', 'invoicing_postal_code'])
      await f.input(key, address[key]);
    await f.select('#unified-invoicing_country', 'Germany');
    const payload = await f.submit();
    assert.ok(payload, f.errors.join('; '));
    assert.equal(payload.unifiedInvoiceSelection.address.invoicing_country, 'Germany');
    assert.equal(payload.paymentMethod, 'public_invoice_po');
  } finally { await f.close(); }
});

test('a guest can submit the UK default but clearing country keeps the existing address guard', async () => {
  const f = await mount();
  try {
    await f.click('Invoice / PO');
    for (const key of ['invoicing_address_line1', 'invoicing_city', 'invoicing_postal_code'])
      await f.input(key, address[key]);
    const payload = await f.submit();
    assert.ok(payload, f.errors.join('; '));
    assert.equal(payload.unifiedInvoiceSelection.address.invoicing_country, 'United Kingdom');
    await f.select('#unified-invoicing_country', '');
    assert.equal(f.host.querySelector('#unified-invoicing_country').required, true);
    assert.equal(f.host.querySelector('#confirm-booking-button').disabled, true,
      'cleared country does not default again or bypass validation');
    assert.equal(f.requests.length, 1);
  } finally { await f.close(); }
});

for (const saved of ['GB', 'Lao PDR', 'Atlantis']) {
  test(`ordinary member submission preserves initial saved country ${saved}`, async () => {
    const f = await mount({ member: true, country: saved });
    try {
      await f.click('Invoice Organisation');
      const payload = await f.submit();
      assert.ok(payload, f.errors.join('; '));
      assert.equal(payload.unifiedInvoiceSelection.address.invoicing_country, saved);
      assert.equal(f.host.querySelector('#unified-invoicing_country').required, false);
    } finally { await f.close(); }
  });
}

test('ordinary member defaults, customer switching and country edits reach submission without rewriting saved values', async () => {
  const f = await mount({ member: true });
  try {
    const country = () => f.host.querySelector('#unified-invoicing_country');
    assert.equal(country().value, 'United Kingdom');
    await f.click('Invoice Organisation');
    assert.equal((await f.submit()).unifiedInvoiceSelection.address.invoicing_country, 'United Kingdom');
    const billTo = 'section[aria-label="Billing details"] select:not([id])';
    for (const [id, display, saved] of [
      ['organization:employer', 'United Kingdom', 'GB'],
      ['organization_group:trust', 'Laos', 'Lao PDR'],
      ['organization:unknown', 'Atlantis', 'Atlantis'],
      ['organization:blank', 'United Kingdom', 'United Kingdom'],
    ]) {
      await f.select(billTo, id);
      assert.equal(country().value, display);
      await f.click('Invoice Organisation');
      const payload = await f.submit();
      assert.ok(payload, f.errors.join('; '));
      assert.equal(payload.unifiedInvoiceSelection.address.invoicing_country, saved);
    }
    await f.select('#unified-invoicing_country', 'France');
    const payload = await f.submit();
    assert.equal(payload.unifiedInvoiceSelection.address.invoicing_country, 'France');
    assert.equal(payload.unifiedInvoiceSelection.id, 'blank');
  } finally { await f.close(); }
});

test('country edits do not enable invoice payment when the event forbids it', async () => {
  const f = await mount({ allowPo: false });
  try {
    assert.doesNotMatch(f.host.textContent, /Confirm Invoice \/ PO Registration/);
    const invoiceButtons = () => f.host.querySelectorAll('[data-testid="payment-option-public-invoice-po"]');
    assert.equal(invoiceButtons().length, 0);
    await f.select('#unified-invoicing_country', 'France');
    assert.equal(invoiceButtons().length, 0);
    assert.equal(f.requests.length, 0);
  } finally { await f.close(); }
});

test('country dropdown does not opt legacy bookings into unified billing', async () => {
  const f = await mount({ enabled: false });
  try {
    assert.equal(f.host.querySelector('#unified-invoicing_country'), null);
    assert.equal(f.requests.length, 0);
  } finally { await f.close(); }
});

test('buildUnifiedStripeBillingDetails maps complete unified address to Stripe billing_details and returns null when incomplete', () => {
  assert.deepEqual(
    buildUnifiedStripeBillingDetails(
      { address: { ...address, invoicing_address_line2: 'Floor 2', invoicing_region: 'West Yorkshire', invoicing_country: 'United Kingdom' } },
      { first_name: 'Ada', last_name: 'Lovelace', email: 'ada@example.test' },
    ),
    {
      name: 'Ada Lovelace',
      email: 'ada@example.test',
      address: {
        line1: '12 Test Road',
        line2: 'Floor 2',
        city: 'Leeds',
        state: 'West Yorkshire',
        postal_code: 'LS1 1AA',
        country: 'GB',
      },
    },
  );
  assert.equal(
    buildUnifiedStripeBillingDetails({ address: { ...address, invoicing_country: '' } }, { first_name: 'Ada' }),
    null,
  );
  assert.equal(
    buildUnifiedStripeBillingDetails({ address: { ...address, invoicing_address_line1: '', invoicing_country: 'GB' } }, null),
    null,
  );
});
