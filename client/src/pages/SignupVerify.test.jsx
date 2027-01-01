import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';

// Mount the real page with stand-ins for its presentation components.
const source = readFileSync(new URL('./SignupVerify.jsx', import.meta.url), 'utf8')
  .replace(/^import .*;\r?$/gm, '')
  .replace('export default function SignupVerify', 'function SignupVerify');
const code = transformSync(`${source}\nmodule.exports = SignupVerify;`, {
  loader: 'jsx', jsx: 'transform', format: 'cjs',
}).code;

const plain = ({ children }) => <div>{children}</div>;

async function mount(query, respond) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://iconn.app/signup-verify' });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const requests = [];
  const events = [];
  const module = { exports: {} };
  vm.runInNewContext(code, {
    module, React, useRef: React.useRef, useState: React.useState, window: dom.window,
    useSearchParams: () => [new URLSearchParams(query)],
    platformDomain: () => 'iconn.app', trackSalesEvent: (name) => events.push(name),
    ICONNECT_BRAND: {}, ICONNECT_LOGO: '/iconnect-logo.png',
    Card: plain, CardContent: plain, CardHeader: plain, CardTitle: plain, CardDescription: plain, CardFooter: plain,
    Alert: plain, AlertDescription: plain, Button: (props) => <button {...props} />,
    Loader2: () => null, CheckCircle2: () => null, AlertCircle: () => null,
    WorkspaceProgress: () => <div data-testid="progress" />,
    fetch: async (url, options) => { requests.push({ url, body: JSON.parse(options.body) }); return respond(); },
  });
  const container = dom.window.document.getElementById('root');
  const root = createRoot(container);
  const render = () => act(async () => { root.render(<React.StrictMode><module.exports /></React.StrictMode>); });
  await render();
  const button = () => container.querySelector('[data-testid="button-verify-create-workspace"]');
  return { container, requests, events, button, render, unmount: () => act(async () => root.unmount()) };
}

const click = (node) => node.dispatchEvent(new node.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));
const success = { ok: true, json: async () => ({ tenant: { name: 'Sam Society', slug: 'sam', portalUrl: 'https://sam.iconn.app' } }) };

test('loading and reloading send nothing; repeated presses send one request', async () => {
  let release;
  const query = 'token=abc&email=sam%40example.invalid&level=growth';
  for (let visit = 0; visit < 2; visit += 1) {
    const page = await mount(query, () => success);
    await page.render();
    assert.equal(page.requests.length, 0);
    assert.match(page.container.textContent, /sam@example\.invalid/);
    assert.equal(page.button().textContent, 'Verify my email & create my workspace');
    await page.unmount();
  }
  const page = await mount(query, () => new Promise((resolve) => { release = resolve; }));
  const button = page.button();
  await act(async () => { click(button); click(button); click(button); });
  assert.equal(page.requests.length, 1);
  assert.deepEqual(page.requests[0], { url: '/api/public/signup-verify', body: { token: 'abc', email: 'sam@example.invalid', level: 'growth' } });
  assert.ok(page.container.querySelector('[data-testid="progress"]'));
  assert.equal(page.button(), null);
  await act(async () => { release(success); });
  assert.match(page.container.textContent, /Workspace created/);
  assert.deepEqual(page.events, ['signup_completed']);
  await page.unmount();
});

test('links sent before this change, without a level, still verify', async () => {
  const page = await mount('token=abc&email=sam%40example.invalid', () => success);
  await act(async () => { click(page.button()); });
  assert.deepEqual(page.requests[0].body, { token: 'abc', email: 'sam@example.invalid' });
  await page.unmount();
});

test('server refusals appear only after the button is pressed', async () => {
  for (const message of ['Invalid or expired verification link', 'This verification link has expired. Please sign up again.', 'This signup link has already been used. Please log in.']) {
    const page = await mount('token=abc&email=a%40example.invalid', () => ({ ok: false, json: async () => ({ error: message }) }));
    assert.ok(!page.container.textContent.includes(message));
    await act(async () => { click(page.button()); });
    assert.ok(page.container.textContent.includes(message));
    assert.deepEqual(page.events, []);
    await page.unmount();
  }
});

test('a link with missing information shows its error at once', async () => {
  for (const query of ['', 'token=abc', 'email=a%40example.invalid']) {
    const page = await mount(query, () => success);
    assert.match(page.container.textContent, /This verification link is missing required information\./);
    assert.equal(page.button(), null);
    assert.equal(page.requests.length, 0);
    await page.unmount();
  }
});
