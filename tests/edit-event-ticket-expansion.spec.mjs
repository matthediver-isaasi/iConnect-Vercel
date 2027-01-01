import { test, expect } from './helpers/editorFakeGuard.mjs';
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

// Real EditEvent and route boundary; only services are isolated.
const stubs = {
  '@/api/base44Client': `export const base44 = window.fixture.base44;
    export const getActiveTenantId=()=> 'tenant'; export const subscribeToActiveTenantId=()=>()=>{};`,
  '@/hooks/useMemberAccess': `export const useMemberAccess = () => ({
    memberInfo: null, isAccessReady: true, isFeatureExcluded: () => false
  });`,
  '@/hooks/useServerAdminAuth': `export const useServerAdminAuth = () => ({ isAdmin: true });`,
  '@/hooks/useEventTypes': `export const useEventTypes = () => ({ eventTypes: [] });`,
  '@/hooks/useInternalEventTypes': `export const useInternalEventTypes = () => ({ internalEventTypes: [] });`,
  '@/hooks/useAgendaItemTypes': `export const useAgendaItemTypes = () => ({ agendaItemTypes: [] });
    export const inferAgendaTypeBehaviour = () => ({});`,
  '@/hooks/useSpeakerModuleName': `export const useSpeakerModuleName = () => ({ singular: 'Speaker', plural: 'Speakers' });`,
  '@/hooks/useMemberGroupSettings': `export const useMemberGroupSettings = () => ({ ticketTypeName: 'Standard Ticket', featureName: 'Groups' });`,
};
const ticket = { role_ids: [], member_group_ids: [], visibility_mode: 'members_only', offer_type: 'none' };
const savedEvent = {
  id: 'saved-event', title: 'Saved event', status: 'published', event_state: 'active',
  start_date: '2099-06-10T09:00:00.000Z', end_date: '2099-06-10T10:00:00.000Z',
  timezone: 'Europe/London', is_unlimited_registration: true,
  pricing_config: { ticket_classes: [
    { ...ticket, id: 'free', name: 'Community place', price: 0, is_default: true, is_unlimited_tickets: true },
    { ...ticket, id: 'paid', name: 'Full place', price: 125, available_count: 40, is_unlimited_tickets: false },
  ] },
};
function resolve(base) {
  return [base, ...['.jsx', '.js', '.mjs', '.ts', '.tsx', '/index.js', '/index.ts'].map(ext => base + ext)]
    .find(file => fs.existsSync(file) && fs.statSync(file).isFile()) || base;
}
let script;
test.beforeAll(async () => {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import { BrowserRouter } from 'react-router-dom';
      import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
      import EditEvent from './client/src/pages/EditEvent.jsx';
      import { RouteLoadingBoundary } from './client/src/components/routing/RouteLoadingBoundary.jsx';
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      createRoot(document.getElementById('root')).render(
        <QueryClientProvider client={client}><BrowserRouter>
          <RouteLoadingBoundary resetKey="/EditEvent"><EditEvent /></RouteLoadingBoundary>
        </BrowserRouter></QueryClientProvider>);
    ` },
    bundle: true, write: false, outfile: 'fixture.js', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"test"', 'import.meta.env.DEV': 'false' },
    plugins: [{
      name: 'isolated-edit-event',
      setup(api) {
        api.onResolve({ filter: /.*/ }, args => {
          if (stubs[args.path]) return { path: args.path, namespace: 'fixture' };
          if (args.path.startsWith('@/')) return { path: resolve(path.resolve('client/src', args.path.slice(2))) };
          if (args.path.startsWith('@shared/')) return { path: resolve(path.resolve('shared', args.path.slice(8))) };
        });
        api.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: stubs[args.path], loader: 'jsx', resolveDir: process.cwd() }));
        api.onLoad({ filter: /\.css$/ }, () => ({ contents: '', loader: 'css' }));
      },
    }],
  });
  script = bundle.outputFiles.find(file => file.path.endsWith('.js')).text;
});

// Writes are rejected unless a test opts into saving the event.
async function mount(page, { event = savedEvent, saves = false } = {}) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const url = 'http://edit-event.fixture/EditEvent?id=saved-event';
  await page.route('**/*', route => route.request().url() === url
    ? route.fulfill({ contentType: 'text/html', body: '<html><body><div id="root"></div></body></html>' })
    : route.abort());
  await page.goto(url);
  await page.evaluate(({ event, saves }) => {
    const unexpected = [];
    const updates = [];
    let stored = event;
    let reads = 0;
    const reject = description => { unexpected.push(description); throw new Error(description); };
    window.fixture = {
      unexpected, updates, reads: () => reads,
      base44: {
        entities: new Proxy({}, { get: (_, entity) => ({
          list: async () => [], listAll: async () => [], filter: async () => [],
          get: async () => entity === 'Event' ? (reads++, structuredClone(stored)) : null,
          create: () => reject(`Unexpected create ${entity}`),
          update: async (id, body) => {
            if (!saves || entity !== 'Event' || id !== stored.id) return reject(`Unexpected update ${entity}`);
            updates.push(structuredClone(body));
            stored = { ...stored, ...structuredClone(body) };
            return structuredClone(stored);
          },
          delete: () => reject(`Unexpected delete ${entity}`),
        }) }),
        functions: { invoke: name => reject(`Unexpected function ${name}`) },
      },
    };
    window.fetch = async (request, options = {}) => {
      const saveReplies = {
        'POST /api/events/check-clashes': { hasClashes: false, clashes: [] },
        'POST /api/admin/speaker-awards/reconcile': {},
        'PUT /api/admin/event-registration-communication': {},
        'PUT /api/admin/event-cpd-badge-rules': {},
        'PUT /api/admin/event-cpd-points-rules': {},
        'PUT /api/admin/event-cpd-certificate-rules': {},
      };
      const saveReply = saveReplies[`${options.method} ${String(request).split('?')[0]}`];
      if (saves && saveReply) {
        return new Response(JSON.stringify(saveReply), { headers: { 'Content-Type': 'application/json' } });
      }
      if ((options.method || 'GET') !== 'GET') return reject(`Unexpected write ${request}`);
      const responses = {
        '/api/functions/get-current-tenant': { tenant: { slug: 'fixture' } },
        '/api/tenant/package-access': { missing: [] },
        '/api/event-emails/saved-event': [],
        '/api/event-emails/saved-event/stats': { trackingStartedAt: null, emails: {} },
        '/api/event-announcements': { data: { eventAnnouncementsV1: false } },
        '/api/events/budget-revenue': { actual_revenue: 0 },
        '/api/badge-templates': { templates: [] },
        '/api/print-stations': { settings: null, stations: [] },
        '/api/admin/event-cpd-badge-replay': { sync: null },
        '/api/events/ticket-members': { organization_types: [], diagnostics: [] },
        '/api/zoom/webinars': [],
        '/api/zoom/meetings': [],
        '/api/admin/speaker-award-grants': { grants: [] },
        '/api/admin/event-cpd-badge-rules': { rules: [], badges: [] },
        '/api/admin/event-cpd-points-rules': { rules: [] },
        '/api/admin/event-cpd-certificate-rules': { rules: [], templates: [] },
        '/api/admin/event-registration-communication': { categories: [], category_ids: [] },
      };
      const route = String(request).split('?')[0];
      if (!(route in responses)) return reject(`Unexpected read ${request}`);
      return new Response(JSON.stringify(responses[route]), { headers: { 'Content-Type': 'application/json' } });
    };
    window.fixture.base44 = window.__guardBase44(window.fixture.base44);
    window.__guardFakes();
  }, { event, saves });
  await page.addScriptTag({ content: script });
  return async () => {
    await expect(page.getByText('Unable to load this page', { exact: true })).toHaveCount(0);
    expect(errors).toEqual([]);
    expect(await page.evaluate(() => window.fixture.unexpected)).toEqual([]);
  };
}

for (const { kind, id, name, heading, price } of [
  { kind: 'free', id: 'free', name: 'Community place', heading: 'Free', price: '0' },
  { kind: 'paid', id: 'paid', name: 'Full place', heading: '£125', price: '125' },
]) {
  test(`a saved ${kind} ticket opens with its heading and fields`, async ({ page }) => {
    const assertHealthy = await mount(page);
    await page.getByTestId('button-tab-tickets').click();
    const panel = page.getByRole('tabpanel', { name: 'Tickets' });
    // The clickable heading holds the duplicate button, two levels down.
    const header = page.getByTestId(`button-duplicate-ticket-${id}`).locator('xpath=../..');
    await expect(header.getByText(name, { exact: true })).toBeVisible();
    await expect(header.getByText(heading, { exact: true })).toBeVisible();

    const field = testId => panel.getByTestId(`${testId}-${id}`);
    const nameField = field('input-ticket-name');
    // The first ticket starts open, so close it to prove that it opens again.
    if (await nameField.count()) await header.getByText(name, { exact: true }).click();
    await expect(nameField).toHaveCount(0);
    await header.getByText(name, { exact: true }).click();

    await expect(nameField).toBeVisible();
    await expect(nameField).toHaveValue(name);
    await expect(panel.locator(`label[for="ticket-name-${id}"]`)).toHaveText('Ticket Name *');
    await expect(panel.locator(`label[for="ticket-price-${id}"]`)).toHaveText('Price (£) *');
    await expect(field('input-ticket-price')).toHaveValue(price);
    if (kind === 'free') {
      await expect(field('input-ticket-price')).toBeDisabled();
      await expect(field('switch-free')).toBeChecked();
      await expect(field('switch-unlimited-tickets')).toBeChecked();
      await expect(field('input-ticket-available-count')).toHaveCount(0);
      await expect(panel.getByText('Early Bird Pricing')).toHaveCount(0);
    } else {
      await expect(field('input-ticket-price')).toBeEnabled();
      await expect(field('switch-free')).not.toBeChecked();
      await expect(field('switch-unlimited-tickets')).not.toBeChecked();
      await expect(field('input-ticket-available-count')).toHaveValue('40');
      await expect(panel.getByText('Early Bird Pricing')).toBeVisible();
    }
    await expect(panel.getByTestId(`ticket-release-${id}`)).toBeVisible();
    await expect(field('switch-group-ticket')).toBeVisible();
    await expect(field('role-selector-trigger')).toBeVisible();
    await expect(field('visibility-members-only')).toBeVisible();
    await expect(field('select-vat-rate')).toBeVisible();
    await assertHealthy();
  });
}

test('saving an existing event keeps name, price and free or paid changes', async ({ page }) => {
  const untouched = {
    ...ticket, id: 'untouched', name: 'Supporter place', price: 80, is_unlimited_tickets: false, available_count: 25,
    early_bird_enabled: true, early_bird_price: 60, early_bird_deadline: '2099-01-02T10:00',
  };
  const event = { ...savedEvent, pricing_config: {
    ticket_classes: [...savedEvent.pricing_config.ticket_classes, untouched],
  } };
  const assertHealthy = await mount(page, { event, saves: true });
  await page.getByTestId('button-tab-tickets').click();
  const panel = page.getByRole('tabpanel', { name: 'Tickets' });
  const field = (testId, id) => panel.getByTestId(`${testId}-${id}`);

  // Free to paid. The first ticket starts open.
  await field('switch-free', 'free').click();
  await expect(field('switch-free', 'free')).not.toBeChecked();
  await field('input-ticket-name', 'free').fill('Workshop place');
  await field('input-ticket-price', 'free').fill('35.5');

  // Paid to free.
  await panel.getByText('Full place', { exact: true }).click();
  await field('switch-free', 'paid').click();
  await expect(field('switch-free', 'paid')).toBeChecked();

  const reads = await page.evaluate(() => window.fixture.reads());
  await page.getByTestId('button-save-event').click();
  // The editor reads the event again once its post-save work has finished.
  await expect.poll(() => page.evaluate(() => window.fixture.reads())).toBeGreaterThan(reads);
  const updates = await page.evaluate(() => window.fixture.updates);
  expect(updates).toHaveLength(1);
  const { ticket_classes: saved, ticket_price } = updates[0].pricing_config;
  expect(saved.map(item => item.id)).toEqual(['free', 'paid', 'untouched']);
  expect(saved[0]).toMatchObject({ name: 'Workshop place', price: 35.5, is_free: false, is_default: true });
  expect(saved[1]).toMatchObject({ name: 'Full place', price: 0, is_free: true, available_count: 40 });
  expect(saved[2]).toMatchObject({ ...untouched, is_free: false });
  // The legacy single price follows the default ticket.
  expect(ticket_price).toBe(35.5);
  await assertHealthy();
});
