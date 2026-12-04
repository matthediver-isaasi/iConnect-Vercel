import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import Module from 'node:module';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { countryBuildOptions, countryFixture, completeAddress } from '../../../../tests/fixtures/event-funnel-country-build.mjs';
import { COUNTRIES, resolveCountryToIso2 } from '../../../../shared/countries.js';
import { funnelBillingAddress } from '../../lib/eventFunnelBillingAddress.mjs';
import { invoiceAddressDraft } from '../../lib/eventInvoiceAddress.mjs';

const dom = new JSDOM('<html><body></body></html>', { url: 'https://isolated.example.test/checkout' });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Event', 'MouseEvent'])
  Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const React = (await import('react')).default, { act } = React;
const { createRoot } = await import('react-dom/client');
const bundle = await build({
  ...countryBuildOptions, entryPoints: ['client/src/components/booking/EventFunnelCheckoutSlot.jsx'],
  packages: 'external', platform: 'node', format: 'cjs',
});
const compiled = new Module(`${process.cwd()}/country-mounted.cjs`);
compiled.filename = `${process.cwd()}/country-mounted.cjs`;
compiled.paths = Module._nodeModulePaths(process.cwd());
compiled._compile(bundle.outputFiles[0].text, compiled.filename);
const Checkout = compiled.exports.default;
after(() => { delete globalThis.__countryFixture; dom.window.close(); });

async function mount(options = {}, stageId = null) {
  const fixture = countryFixture(options);
  globalThis.__countryFixture = fixture;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const billingDrafts = { current: new Map() };
  const render = () => root.render(React.createElement(Checkout, {
    snapshot: { session: { id: 'session', revision: 2, state: 'held' }, route: { checkoutStageId: stageId } },
    checkoutEligibility: { allowed: true, canSubmitNow: () => true }, refresh: async () => {}, change: async () => {},
    billingDrafts,
  }));
  await act(async () => render());
  return {
    fixture, host,
    rerender: () => act(async () => render()),
    async remount(nextStage = stageId) {
      await act(async () => root.render(null));
      stageId = nextStage;
      await act(async () => render());
    },
    async click(text) {
      const button = [...host.querySelectorAll('button')].find(node => node.textContent === text);
      assert.ok(button, text); await act(async () => button.click());
    },
    async open() {
      if (!host.querySelector('#unified-invoicing_country')) await this.click('Change');
    },
    async country(next) {
      await this.open();
      const select = host.querySelector('#unified-invoicing_country');
      await act(async () => { select.value = next; select.dispatchEvent(new Event('change', { bubbles: true })); });
    },
    async submit() {
      await act(async () => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
      return fixture.requests.slice(-2);
    },
    async close() { await act(async () => root.unmount()); host.remove(); },
  };
}
const countrySelect = f => f.host.querySelector('#unified-invoicing_country');

for (const member of [false, true]) for (const stage of [null, 'mid-journey']) {
  test(`${member ? 'member' : 'guest'} blank country defaults in quote and preparation at ${stage || 'final'} checkout`, async () => {
    const f = await mount({ member }, stage);
    try {
      await f.open();
      const select = countrySelect(f);
      assert.equal(select.tagName, 'SELECT');
      assert.equal(select.value, 'United Kingdom');
      assert.equal(select.labels[0].textContent.startsWith('Invoicing country'), true);
      assert.equal(select.required, true);
      assert.equal(select.options.length, COUNTRIES.length + 1);
      assert.equal(f.fixture.hookArgs[4], stage);
      const requests = await f.submit();
      assert.deepEqual(requests.map(r => r.action), ['quote', 'prepare']);
      for (const request of requests) assert.equal(request.command.customer.address.invoicing_country, 'United Kingdom');
      if (member) assert.equal(f.fixture.summary.customers[0].invoicingAddress.address.invoicing_country, '');
    } finally { await f.close(); }
  });
}
for (const saved of ['France', 'de', 'Congo, Dem. Rep.', 'Atlantis']) {
  test(`saved ${saved} remains selected and unchanged in payload`, async () => {
    const f = await mount({ member: true, country: saved });
    try {
      await f.open();
      assert.equal(countrySelect(f).selectedOptions[0].textContent,
        COUNTRIES.find(c => c.code === resolveCountryToIso2(saved))?.name || saved);
      for (const request of await f.submit()) {
        assert.equal(request.command.customer.address.invoicing_country, saved);
        assert.deepEqual(request.command.customer.address, { ...completeAddress, invoicing_country: saved });
      }
    } finally { await f.close(); }
  });
}
test('chosen country survives Done, Change, same-customer method switches and recovery navigation', async () => {
  const f = await mount({ member: true });
  try {
    await f.country('Canada');
    await f.click('Done'); await f.click('Change');
    assert.equal(countrySelect(f).value, 'Canada');
    await act(async () => f.host.querySelector('input[value="public_invoice_po"]').click());
    await f.open(); assert.equal(countrySelect(f).value, 'Canada');
    for (const request of await f.submit()) assert.equal(request.command.customer.address.invoicing_country, 'Canada');
    f.fixture.order = { id: 'order', paymentMethod: 'card', state: 'payable', payableMinor: 1000 };
    await f.rerender();
    await f.click('Change payment method');
    f.fixture.order = null; await f.rerender();
    await f.open(); assert.equal(countrySelect(f).value, 'Canada');
    f.fixture.order = { id: 'order', paymentMethod: 'card', state: 'failed' };
    f.fixture.canReturnToReservation = true;
    await f.rerender(); await f.click('Back to payment options');
    f.fixture.order = null; await f.rerender();
    await f.open(); assert.equal(countrySelect(f).value, 'Canada');
  } finally { await f.close(); }
});
test('guest selection is submitted as a country name and remains required when cleared', async () => {
  const f = await mount();
  try {
    await f.country('Ireland');
    for (const [key, value] of Object.entries(completeAddress).filter(([key]) => key !== 'invoicing_country')) {
      const input = f.host.querySelector(`#unified-${key}`);
      await act(async () => {
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
    assert.equal(f.host.querySelector('form').checkValidity(), true);
    await f.click('Done'); await f.click('Change');
    assert.equal(countrySelect(f).value, 'Ireland');
    for (const request of await f.submit()) {
      assert.equal(request.command.customer.kind, 'guest');
      assert.deepEqual(request.command.customer.address, { ...completeAddress, invoicing_country: 'Ireland' });
    }
    await f.country('');
    assert.equal(countrySelect(f).checkValidity(), false);
  } finally { await f.close(); }
});
for (const member of [false, true]) {
  test(`${member ? 'member' : 'guest'} billing survives Back to options remount without crossing checkout stages`, async () => {
    const f = await mount({ member }, 'first-stage');
    try {
      await f.country('Canada');
      await f.remount();
      await f.open(); assert.equal(countrySelect(f).value, 'Canada');
      for (const request of await f.submit()) assert.equal(request.command.customer.address.invoicing_country, 'Canada');
      await f.remount('second-stage');
      await f.open(); assert.equal(countrySelect(f).value, 'United Kingdom');
      await f.remount('first-stage');
      await f.open(); assert.equal(countrySelect(f).value, 'Canada');
    } finally { await f.close(); }
  });
}
test('bill-to and method-driven replacement default only blank customer addresses', async () => {
  const choices = [
    { kind: 'member', id: 'me', name: 'Me', paymentMethods: ['card'], invoicingAddress: { source: 'structured', address: { ...completeAddress, invoicing_country: 'FR' } } },
    { kind: 'organization', id: 'org', name: 'Employer', paymentMethods: ['card', 'public_invoice_po'], invoicingAddress: { source: 'structured', address: { ...completeAddress, invoicing_country: '  ' } } },
    { kind: 'organization_group', id: 'trust', name: 'Trust', paymentMethods: ['public_invoice_po'], invoicingAddress: { source: 'structured', address: { ...completeAddress, invoicing_country: 'USA' } } },
  ];
  const f = await mount({ member: true, customers: choices });
  async function billTo(value) {
    await f.open();
    const select = [...f.host.querySelectorAll('select')].find(node => node !== countrySelect(f));
    await act(async () => { select.value = value; select.dispatchEvent(new Event('change', { bubbles: true })); });
  }
  try {
    await billTo('organization:org');
    assert.equal(countrySelect(f).value, 'United Kingdom');
    for (const request of await f.submit()) assert.equal(request.command.customer.address.invoicing_country, 'United Kingdom');
    await act(async () => f.host.querySelector('input[value="public_invoice_po"]').click());
    await billTo('organization_group:trust'); assert.equal(countrySelect(f).value, 'United States');
    for (const request of await f.submit()) assert.equal(request.command.customer.address.invoicing_country, 'USA');
    await act(async () => f.host.querySelector('input[value="card"]').click());
    await f.open(); assert.equal(countrySelect(f).value, 'France');
    for (const request of await f.submit()) {
      assert.equal(request.command.customer.id, 'me');
      assert.equal(request.command.customer.address.invoicing_country, 'FR');
    }
    // Remove card eligibility from self: replacement now picks the blank organisation.
    choices[0].paymentMethods = ['public_invoice_po'];
    await act(async () => f.host.querySelector('input[value="public_invoice_po"]').click());
    await act(async () => f.host.querySelector('input[value="card"]').click());
    await f.open(); assert.equal(countrySelect(f).value, 'United Kingdom');
    for (const request of await f.submit()) assert.equal(request.command.customer.id, 'org');
    assert.equal(choices[1].invoicingAddress.address.invoicing_country, '  ');
  } finally { await f.close(); }
});
test('defaults do not modify other fields or shared address drafts', () => {
  const address = { ...completeAddress, invoicing_country: '  ' };
  assert.deepEqual(funnelBillingAddress(address), { ...address, invoicing_country: 'United Kingdom' });
  assert.equal(address.invoicing_country, '  ');
  assert.equal(invoiceAddressDraft(null).invoicing_country, '');
  const saved = { ...address, invoicing_country: 'Unknown country' };
  assert.equal(funnelBillingAddress(saved), saved);
});
