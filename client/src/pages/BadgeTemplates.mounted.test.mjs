import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { existsSync } from 'node:fs';
import Module from 'node:module';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { defaultBadgeDefinition } from '../../../shared/badgeRenderer/contract.js';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://isolated.example.test/BadgeTemplates/t1' });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'HTMLSelectElement', 'HTMLButtonElement', 'Element', 'Node', 'Event', 'MouseEvent', 'CustomEvent', 'MutationObserver', 'getComputedStyle', 'FileReader']) {
  Object.defineProperty(globalThis, key, { configurable: true, value: key === 'window' ? dom.window : dom.window[key] });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.URL.createObjectURL = () => 'blob:preview';
globalThis.URL.revokeObjectURL = () => {};
globalThis.atob = value => Buffer.from(value, 'base64').toString('binary');
const require = Module.createRequire(import.meta.url);
const React = require('react');
const { act } = React;
const { createRoot } = require('react-dom/client');
const { QueryClient, QueryClientProvider } = require('@tanstack/react-query');
const { MemoryRouter, Routes, Route } = require('react-router-dom');
after(() => dom.window.close());

const STUB_ACCESS = `export function useMemberAccess() { return globalThis.__badgeAccess; }`;
const bundle = await build({
  entryPoints: ['client/src/pages/BadgeTemplates.jsx'],
  bundle: true, write: false, packages: 'external', platform: 'node', format: 'cjs', jsx: 'automatic',
  plugins: [{ name: 'local-alias', setup(builder) {
    builder.onResolve({ filter: /^@\/hooks\/useMemberAccess$/ }, () => ({ path: 'access-stub', namespace: 'stub' }));
    builder.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: STUB_ACCESS, loader: 'js' }));
    builder.onResolve({ filter: /^@\// }, args => {
      const base = `${process.cwd()}/client/src/${args.path.slice(2)}`;
      return { path: [base, `${base}.jsx`, `${base}.js`, `${base}.tsx`, `${base}.ts`].find(existsSync) };
    });
  } }],
});
const compiled = new Module(`${process.cwd()}/badge-templates-fixture.cjs`);
compiled.filename = `${process.cwd()}/badge-templates-fixture.cjs`;
compiled.paths = Module._nodeModulePaths(process.cwd());
compiled._compile(bundle.outputFiles[0].text, compiled.filename);
const BadgeTemplates = compiled.exports.default;

const allowed = { authResolved: true, isRoleLoading: false, memberInfo: { role_id: 'r' }, memberRole: { id: 'r' }, isFeatureExcluded: () => false };

function server() {
  const template = { id: 't1', name: 'Delegate', description: null, draft_definition: defaultBadgeDefinition(), draft_revision: 1,
    current_version: null, archived_at: null, versions: [] };
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : undefined;
    calls.push({ url: String(url), method: options.method || 'GET', body });
    const json = value => new Response(JSON.stringify(value), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (String(url).includes('action=preview')) {
      return new Response(new Uint8Array([137, 80, 78, 71]), { status: 200, headers: { 'Content-Type': 'image/png',
        'X-Badge-Report': Buffer.from(JSON.stringify({ hidden: ['speaker-band'], omitted_preprinted: [], shrunk: [], truncated: [], empty_qr: [], notes: [], dpi: 150, pixel_width: 508, pixel_height: 709 })).toString('base64') } });
    }
    if (String(url).includes('action=publish')) {
      template.current_version = (template.current_version || 0) + 1;
      template.versions = [{ id: `v${template.current_version}`, version: template.current_version, published_at: '2026-11-30T10:00:00Z' }, ...template.versions];
      return json({ version: { version: template.current_version }, template: { ...template } });
    }
    if (options.method === 'PATCH') {
      Object.assign(template, { name: body.name, draft_definition: body.definition, draft_revision: template.draft_revision + 1 });
      return json({ template: { ...template } });
    }
    return json({ template: { ...template } });
  };
  return { calls, template };
}

const clients = [];
after(() => clients.forEach(client => client.clear()));
async function mount(path) {
  const container = document.createElement('div');
  document.body.innerHTML = '';
  document.body.appendChild(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  clients.push(client);
  await act(async () => root.render(React.createElement(QueryClientProvider, { client },
    React.createElement(MemoryRouter, { initialEntries: [path] },
      React.createElement(Routes, null,
        React.createElement(Route, { path: '/BadgeTemplates', element: React.createElement(BadgeTemplates) }),
        React.createElement(Route, { path: '/BadgeTemplates/:templateId', element: React.createElement(BadgeTemplates) }))))));
  return { root, container };
}
const wait = ms => act(() => new Promise(resolve => setTimeout(resolve, ms)));
const buttonByText = text => [...document.querySelectorAll('button')].find(el => el.textContent.trim() === text);

test('denies access without the badge template capability', async () => {
  globalThis.__badgeAccess = { ...allowed, isFeatureExcluded: key => key === 'events.badge-templates' };
  server();
  const { root } = await mount('/BadgeTemplates/t1');
  assert.match(document.body.textContent, /does not include badge template management/);
  await act(async () => root.unmount());
});

test('designer adds an element, saves the draft and publishes v1', async () => {
  globalThis.__badgeAccess = allowed;
  const { calls } = server();
  window.confirm = () => true;
  const { root } = await mount('/BadgeTemplates/t1');
  await wait(20);
  assert.match(document.body.textContent, /Not published/);
  assert.match(document.body.textContent, /Live preview of the draft/);
  await wait(600); // debounced preview render
  assert.ok(calls.some(call => call.url.includes('action=preview')), 'preview requested');
  assert.match(document.body.textContent, /1 conditional element\(s\) hidden/);

  const before = document.querySelectorAll('ol li').length;
  await act(async () => buttonByText('Colour block').click());
  assert.equal(document.querySelectorAll('ol li').length, before + 1);
  assert.match(document.body.textContent, /Colour block element/);
  assert.match(document.body.textContent, /unsaved changes/);

  await act(async () => buttonByText('Save draft').click());
  await wait(20);
  const save = calls.find(call => call.method === 'PATCH');
  assert.equal(save.body.expected_revision, 1);
  assert.equal(save.body.definition.elements.length, before + 1);

  await act(async () => buttonByText('Publish').click());
  await wait(20);
  const publish = calls.find(call => call.url.includes('action=publish'));
  assert.equal(publish.body.expected_revision, 2);
  assert.match(document.body.textContent, /v1 · Current/);
  assert.match(document.body.textContent, /v1 — Current/);
  await act(async () => root.unmount());
});
