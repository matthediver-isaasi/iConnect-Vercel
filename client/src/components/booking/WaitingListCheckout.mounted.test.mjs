import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import Module from 'node:module';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://isolated.example.test/EventDetails' });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent']) {
  Object.defineProperty(globalThis, key, { configurable: true, value: key === 'window' ? dom.window : dom.window[key] });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const React = (await import('react')).default;
const { act } = React;
const { createRoot } = await import('react-dom/client');
const calls = [];
let fail = true;
let logins = 0;
globalThis.__waitingListTest = {
  request: async (url, options) => {
    calls.push({ url, ...JSON.parse(options.body) });
    if (fail) throw new Error('Temporary network failure');
    return globalThis.__waitingListTest.response?.(url) || { registration_id: 'r7', entries: [] };
  },
  login: () => { logins++; },
};
const bundle = await build({
  entryPoints: ['client/src/components/booking/WaitingListCheckout.jsx'],
  bundle: true, write: false, platform: 'node', packages: 'external', format: 'cjs', jsx: 'automatic',
  plugins: [{
    name: 'isolated-waiting-checkout',
    setup(build) {
      build.onResolve({ filter: /^@\/|^uuid$|^@tanstack\/react-query$|^react-router-dom$/ }, args => {
        if (args.path === '@/lib/eventWaitingList.mjs' || args.path === '@/lib/eventCodeOfConduct.mjs') return { path: new URL(`../../lib/${args.path.split('/').pop()}`, import.meta.url).pathname };
        if (args.path === '@/hooks/useEventCodeOfConduct') return { path: new URL('../../hooks/useEventCodeOfConduct.js', import.meta.url).pathname };
        return { path: args.path, namespace: 'isolated' };
      });
      build.onLoad({ filter: /.*/, namespace: 'isolated' }, args => {
        let contents;
        if (args.path === 'uuid') contents = `export const v4 = () => '9a475cac-16b2-49ba-b394-4735ed6a8b1e';`;
        else if (args.path === '@tanstack/react-query') contents = `export const useQuery = () => ({ data: globalThis.__waitingListTest.settings || [], isLoading: false, isError: false }); export const useQueryClient = () => ({ invalidateQueries() {} });`;
        else if (args.path === 'react-router-dom') contents = `import React from 'react'; export const Link = ({to,children,...props}) => <a href={to} {...props}>{children}</a>;`;
        else if (args.path.endsWith('useMemberAccess')) contents = `export const useMemberAccess = () => ({ authResolved: true, sessionValidated: true, roleStatus: 'ready' });`;
        else if (args.path.endsWith('useEventLogin')) contents = `export const useEventLogin = () => ({ openLogin: globalThis.__waitingListTest.login, loginModal: null });`;
        else if (args.path.endsWith('useEventWaitingList')) contents = `export const waitingListRequest = (...args) => globalThis.__waitingListTest.request(...args);`;
        else if (args.path.endsWith('publicClient')) contents = `export const publicClient = { listSystemSettings: async () => [] };`;
        else if (args.path.endsWith('CaptchaWidget')) contents = `import React, { forwardRef, useImperativeHandle } from 'react';
          export const captchaConfig = () => globalThis.__waitingListTest.captcha || null;
          export default forwardRef(function Captcha({ provider, siteKey, onToken }, ref) {
            useImperativeHandle(ref, () => ({ reset() { globalThis.__waitingListTest.resets = (globalThis.__waitingListTest.resets || 0) + 1; onToken(''); } }));
            return <button type="button" data-testid="captcha-solve" data-provider={provider} data-sitekey={siteKey} onClick={() => onToken('solved-' + ((globalThis.__waitingListTest.resets || 0) + 1))}>solve</button>;
          });`;
        else if (args.path.endsWith('/button')) contents = `import React from 'react'; export const Button = ({children,variant,...props}) => <button {...props}>{children}</button>;`;
        else if (args.path.endsWith('/checkbox')) contents = `import React from 'react'; export const Checkbox = ({onCheckedChange,...props}) => <input type="checkbox" onChange={e => onCheckedChange(e.target.checked)} {...props} />;`;
        else contents = `import React from 'react'; const Box = ({children,...props}) => <div {...props}>{children}</div>; export const Dialog = ({open,children}) => open ? <div role="dialog">{children}</div> : null; export const Input = props => <input {...props} />; export const Card=Box, CardHeader=Box, CardTitle=Box, CardContent=Box, DialogContent=Box, DialogHeader=Box, DialogTitle=Box;`;
        return { contents, loader: 'jsx', resolveDir: process.cwd() };
      });
    },
  }],
});
const compiled = new Module('waiting-checkout-isolated', import.meta.url);
compiled.paths = modulePaths();
function modulePaths() {
  return Module._nodeModulePaths(process.cwd());
}
compiled._compile(bundle.outputFiles[0].text, `${process.cwd()}/waiting-checkout-isolated.cjs`);
const Checkout = compiled.exports.default;
const memberInfo = { id: 'member7', tenant_id: 'tenant8' };
const defaults = {
  event: { id: 'event2', waiting_list_enabled: true },
  memberInfo, selectedTicketClass: { id: 'ticket3' },
  attendees: [{ first_name: 'Mira', last_name: 'Shah', email: 'mira@example.org', dietary_selections: ['Vegetarian'] }],
};
async function mount(props) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => { root.render(React.createElement(Checkout, props)); });
  return { host, rerender: async props => { await act(async () => root.render(React.createElement(Checkout, props))); }, close: async () => { await act(async () => root.unmount()); host.remove(); } };
}
async function click(element) {
  await act(async () => { element.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); });
}
test('retry keeps the UUID and sends only waiting-list registration, then renders unambiguous success', async () => {
  calls.length = 0;
  fail = true;
  const view = await mount(defaults);
  const button = view.host.querySelector('[data-testid="button-join-waiting-list"]');
  assert.equal(button.disabled, false);
  await click(button);
  assert.match(view.host.textContent, /Temporary network failure/);
  fail = false;
  await click(button);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].idempotency_key, calls[1].idempotency_key);
  assert.equal(calls[0].url, '/api/member/event-waiting-list');
  assert.equal(calls[0].event_kind, 'simple');
  assert.deepEqual(calls[0].attendees[0].dietary_selections, ['Vegetarian']);
  assert.match(view.host.textContent, /You're on the waiting list!/);
  assert.match(view.host.textContent, /not a confirmed booking/);
  await view.close();
});
test('guests must log in, and incomplete attendees cannot submit', async () => {
  const guest = await mount({ ...defaults, memberInfo: null });
  assert.equal(guest.host.querySelector('[data-testid="button-join-waiting-list"]'), null);
  await click(guest.host.querySelector('button'));
  assert.equal(logins, 1);
  await guest.close();
  const invalid = await mount({ ...defaults, attendees: [{ first_name: 'Mira', email: 'invalid' }] });
  assert.equal(invalid.host.querySelector('[data-testid="button-join-waiting-list"]').disabled, true);
  await invalid.close();
});

test('required booking agreements are hidden and do not block waiting-list interest', async () => {
  calls.length = 0;
  fail = false;
  const content = '<h2>Our Code</h2><p>Respect everyone &amp; their views.</p>';
  const settings = html => [{ setting_key: 'event_code_of_conduct', setting_value: JSON.stringify({ content: html, required: true }) }];
  globalThis.__waitingListTest.settings = settings(content);
  const props = { ...defaults, hasBookingTerms: true, termsAccepted: false };
  const view = await mount(props);
  const button = () => view.host.querySelector('[data-testid="button-join-waiting-list"]');
  const checkbox = () => view.host.querySelector('[data-testid="checkbox-code-of-conduct"]');
  assert.equal(button().disabled, false);
  assert.equal(checkbox(), null);
  assert.doesNotMatch(view.host.textContent, /I accept the|Code of Conduct|terms and conditions/);
  globalThis.__waitingListTest.settings = settings(content + '<p>Updated</p>');
  await view.rerender(props);
  assert.equal(checkbox(), null);
  assert.equal(button().disabled, false);
  await view.rerender({ ...props, event: { ...props.event, id: 'other-event' } });
  assert.equal(checkbox(), null);
  await click(button());
  assert.equal(Object.hasOwn(calls[0], 'code_of_conduct_accepted'), false);
  assert.equal(Object.hasOwn(calls[0], 'code_of_conduct_content'), false);
  await view.close();
  globalThis.__waitingListTest.settings = [];
});

test('changing conduct settings does not expose booking agreements on a waiting list', async () => {
  const content = '<p>Everyone is welcome.</p><img src=x onerror="alert(1)"><script>alert(1)</script>';
  globalThis.__waitingListTest.settings = [{ setting_key: 'event_code_of_conduct', setting_value: JSON.stringify({ content, required: false }) }];
  const view = await mount(defaults);
  assert.equal(view.host.querySelector('[data-testid="button-join-waiting-list"]').disabled, false);
  assert.equal(view.host.querySelector('[data-testid="checkbox-code-of-conduct"]'), null);
  globalThis.__waitingListTest.settings = [{ setting_key: 'event_code_of_conduct', setting_value: JSON.stringify({ content, required: true }) }];
  await view.rerender(defaults);
  assert.equal(view.host.querySelector('[data-testid="link-code-of-conduct"]'), null);
  assert.equal(view.host.querySelector('[role="dialog"]'), null);
  assert.equal(view.host.querySelector('[data-testid="button-join-waiting-list"]').disabled, false);
  await view.close();
  globalThis.__waitingListTest.settings = [];
});

test('policy revisions never require acceptance for waiting-list interest', async () => {
  const setPolicy = content => {
    globalThis.__waitingListTest.settings = [{ setting_key: 'event_code_of_conduct', setting_value: JSON.stringify({ content, required: true }) }];
  };
  setPolicy('<p>First version</p>');
  const view = await mount(defaults);
  setPolicy('<p>Second version</p>');
  await view.rerender(defaults);
  setPolicy('<p>First version</p>');
  await view.rerender(defaults);
  assert.equal(view.host.querySelector('[data-testid="checkbox-code-of-conduct"]'), null);
  assert.equal(view.host.querySelector('[data-testid="button-join-waiting-list"]').disabled, false);
  await view.close();
  globalThis.__waitingListTest.settings = [];
});
test('complex preferences retain each selected ticket/session without a normal booking call', async () => {
  fail = false;
  calls.length = 0;
  globalThis.__waitingListTest.settings = [{ setting_key: 'event_code_of_conduct', setting_value: JSON.stringify({ content: '<p>Required for bookings</p>', required: true }) }];
  const view = await mount({ ...defaults, hasBookingTerms: true, termsAccepted: false, isComplexEvent: true, waitingListItems: [{
    ticket_class_id: 'multi-ticket', attendees: [{ ...defaults.attendees[0], session_ids: ['s4'], option_ids: ['o2'] }],
  }] });
  await click(view.host.querySelector('[data-testid="button-join-waiting-list"]'));
  assert.equal(calls[0].event_kind, 'complex');
  assert.equal(calls[0].attendees[0].ticket_class_id, 'multi-ticket');
  assert.deepEqual(calls[0].attendees[0].session_ids, ['s4']);
  assert.equal(Object.hasOwn(calls[0], 'code_of_conduct_accepted'), false);
  await view.close();
  globalThis.__waitingListTest.settings = [];
});
test('third-party consent remains separate and is not removed with booking agreements', async () => {
  fail = false;
  calls.length = 0;
  const view = await mount({ ...defaults, hasBookingTerms: true, termsAccepted: false,
    collectThirdPartyConsent: true, thirdPartyConsent: true, setThirdPartyConsent() {} });
  assert.match(view.host.textContent, /I consent to my name/);
  assert.doesNotMatch(view.host.textContent, /terms and conditions|Code of Conduct/);
  await click(view.host.querySelector('[data-testid="button-join-waiting-list"]'));
  assert.equal(calls[0].third_party_consent, true);
  await view.close();
});
test('logged-out visitors join guest-eligible tickets through the public endpoint with guest wording', async () => {
  fail = false;
  calls.length = 0;
  globalThis.__waitingListTest.response = () => ({ registration_id: 'r9', joined: true, confirmation: 'sent', email_sent: true });
  const publicTicket = { id: 'ticket3', visibility_mode: 'members_and_public' };
  const view = await mount({ ...defaults, memberInfo: null, selectedTicketClass: publicTicket });
  assert.doesNotMatch(view.host.textContent, /Log in to join/);
  const button = view.host.querySelector('[data-testid="button-join-waiting-list"]');
  await click(button);
  assert.equal(calls[0].url, '/api/public/event-waiting-list');
  assert.equal(calls[0].attendees.length, 1);
  assert.match(calls[0].idempotency_key, /^[0-9a-f-]{36}$/);
  assert.match(view.host.textContent, /You're on the waiting list!/);
  assert.ok(view.host.querySelector('[data-testid="text-guest-waiting-confirmation"]'));
  assert.equal(view.host.querySelector('a[href="/waitingList"]'), null);
  await view.close();
});
test('restricted tickets, private group events and multi-attendee guest carts keep the login route', async () => {
  const before = logins;
  for (const props of [
    { selectedTicketClass: { id: 't', visibility_mode: 'members_only' } },
    { selectedTicketClass: { id: 't', visibility_mode: 'members_and_public', audience_mode: 'selected_members' } },
    { selectedTicketClass: { id: 't', visibility_mode: 'public_only', organization_type_enabled: true } },
    { selectedTicketClass: { id: 't', visibility_mode: 'members_and_public' }, event: { ...defaults.event, member_group_id: 'g1', group_event_public: false } },
  ]) {
    const view = await mount({ ...defaults, memberInfo: null, ...props });
    assert.equal(view.host.querySelector('[data-testid="button-join-waiting-list"]'), null);
    await click(view.host.querySelector('button'));
    await view.close();
  }
  assert.equal(logins, before + 4);
  const many = await mount({ ...defaults, memberInfo: null, isComplexEvent: true,
    checkoutTicketClasses: [{ id: 'p', visibility_mode: 'members_and_public' }],
    waitingListItems: [{ ticket_class_id: 'p', attendees: [defaults.attendees[0], { ...defaults.attendees[0], email: 'two@example.org' }] }] });
  assert.equal(many.host.querySelector('[data-testid="button-join-waiting-list"]'), null);
  assert.match(many.host.textContent, /one attendee, themselves/);
  await many.close();
});
test('captcha challenge gates guest submission and each single-use token is reset after use', async () => {
  fail = false; calls.length = 0;
  globalThis.__waitingListTest.captcha = { provider: 'turnstile', siteKey: 'site-key' };
  globalThis.__waitingListTest.resets = 0;
  globalThis.__waitingListTest.response = () => ({ registration_id: 'r9', joined: true, confirmation: 'sent', email_sent: true });
  const view = await mount({ ...defaults, memberInfo: null, selectedTicketClass: { id: 'ticket3', visibility_mode: 'members_and_public' } });
  const solve = view.host.querySelector('[data-testid="captcha-solve"]');
  assert.equal(solve.dataset.provider, 'turnstile');
  assert.equal(solve.dataset.sitekey, 'site-key');
  const button = view.host.querySelector('[data-testid="button-join-waiting-list"]');
  assert.equal(button.disabled, true, 'cannot submit before the challenge');
  await click(solve);
  assert.equal(button.disabled, false);
  await click(button);
  assert.equal(calls[0].captcha_token, 'solved-1');
  assert.equal(globalThis.__waitingListTest.resets, 1);
  assert.ok(view.host.querySelector('[data-testid="text-guest-waiting-confirmation"]'));
  await view.close();
  delete globalThis.__waitingListTest.captcha;
});
test('a failed confirmation email keeps the join and offers a same-key resend', async () => {
  fail = false; calls.length = 0;
  globalThis.__waitingListTest.captcha = { provider: 'hcaptcha', siteKey: 'k' };
  globalThis.__waitingListTest.resets = 0;
  let confirmation = 'failed';
  globalThis.__waitingListTest.response = () => ({ registration_id: 'r9', joined: true, confirmation, email_sent: confirmation === 'sent' });
  const view = await mount({ ...defaults, memberInfo: null, selectedTicketClass: { id: 'ticket3', visibility_mode: 'members_and_public' } });
  await click(view.host.querySelector('[data-testid="captcha-solve"]'));
  await click(view.host.querySelector('[data-testid="button-join-waiting-list"]'));
  assert.match(view.host.textContent, /You're on the waiting list!/);
  assert.ok(view.host.querySelector('[data-testid="text-guest-waiting-email-failed"]'));
  assert.equal(view.host.querySelector('[data-testid="text-guest-waiting-confirmation"]'), null, 'never claims the email was sent');
  const resend = view.host.querySelector('[data-testid="button-resend-waiting-confirmation"]');
  assert.equal(resend.disabled, true, 'needs a fresh captcha token');
  await click(view.host.querySelector('[data-testid="captcha-solve"]'));
  confirmation = 'sent';
  await click(view.host.querySelector('[data-testid="button-resend-waiting-confirmation"]'));
  assert.equal(calls.length, 2);
  assert.equal(calls[1].idempotency_key, calls[0].idempotency_key);
  assert.deepEqual(calls[1].attendees, calls[0].attendees);
  assert.equal(calls[1].captcha_token, 'solved-2');
  assert.ok(view.host.querySelector('[data-testid="text-guest-waiting-confirmation"]'));
  await view.close();
  delete globalThis.__waitingListTest.captcha;
});
after(() => { delete globalThis.__waitingListTest; dom.window.close(); });
