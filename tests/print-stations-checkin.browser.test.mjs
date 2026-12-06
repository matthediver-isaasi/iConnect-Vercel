// Isolated browser fixtures for the web check-in Print Station flow and the
// Print Stations admin page, on phone and tablet viewports. Real components,
// mocked HTTP; no tenant sessions, databases or external services.
// Run: node --test tests/print-stations-checkin.browser.test.mjs
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import loadTailwindConfig from 'tailwindcss/loadConfig.js';
import { renderBadge, buildRenderPayload, defaultBadgeDefinition, badgeSampleValues } from '../shared/badgeRenderer/index.js';

const origin = 'http://print-stations.example.test';
const EVENT = '11111111-1111-4111-8111-111111111111';
const DESK_A = '22222222-2222-4222-8222-222222222222';
const DESK_B = '33333333-3333-4333-8333-333333333333';
const VIEWPORTS = { phone: { width: 390, height: 844 }, tablet: { width: 820, height: 1180 } };
let browser;
let script;
let css;
let demoImageDataUrl;

before(async () => {
  const image = await renderBadge(buildRenderPayload({
    template: { id: 'fixture-template', version: 1, name: 'Demo badge' },
    definition: defaultBadgeDefinition(), values: badgeSampleValues({
      attendee_number: 'DEMO', qr_code: 'DEMO ONLY - NOT A CHECK-IN CODE',
    }), assets: {},
  }), { format: 'png', target: 'preview', dpi: 150 });
  demoImageDataUrl = `data:image/png;base64,${Buffer.from(image.body).toString('base64')}`;
  const mocks = {
    useMemberAccess: `export const useMemberAccess = () => ({
      authResolved: true, isRoleLoading: false, isAccessReady: true, isFeatureExcluded: () => false,
      memberInfo: { id: 'staff', tenant_id: 'fixture-tenant', role_id: 'staff-role' }, memberRole: { id: 'staff-role' },
    });`,
  };
  const result = await build({
    stdin: {
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { BrowserRouter } from 'react-router-dom';
        import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
        import EventCheckIn from './client/src/pages/EventCheckIn.jsx';
        import PrintStations from './client/src/pages/PrintStations.jsx';
        import { Toaster } from './client/src/components/ui/toaster.jsx';
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
        const Page = window.location.pathname === '/PrintStations' ? PrintStations : EventCheckIn;
        createRoot(document.getElementById('root')).render(
          <QueryClientProvider client={queryClient}><BrowserRouter><Page /><Toaster /></BrowserRouter></QueryClientProvider>
        );
      `,
      resolveDir: process.cwd(), loader: 'jsx',
    },
    bundle: true, write: false, jsx: 'automatic',
    alias: { '@': path.resolve('client/src') },
    define: { 'process.env.NODE_ENV': '"test"', 'import.meta.env': '{}' },
    plugins: [{
      name: 'isolated-print-station-dependencies',
      setup(plugin) {
        plugin.onResolve({ filter: /(?:^|[/\\])useMemberAccess(?:\.js)?$/ }, () => ({ path: 'useMemberAccess', namespace: 'fixture' }));
        plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: mocks[args.path], loader: 'js' }));
      },
    }],
  });
  script = result.outputFiles[0].text;
  css = (await postcss([tailwindcss({
    ...loadTailwindConfig(path.resolve('tailwind.config.ts')),
    content: ['client/src/pages/{EventCheckIn,PrintStations}.jsx', 'client/src/components/print-stations/*.jsx', 'client/src/components/ui/*.jsx'],
  })]).process('@tailwind base; @tailwind components; @tailwind utilities; :root { --background: 0 0% 100%; --foreground: 222 47% 11%; --muted: 210 40% 96%; --muted-foreground: 215 16% 47%; --border: 214 32% 91%; --input: 214 32% 91%; --card: 0 0% 100%; --card-foreground: 222 47% 11%; --popover: 0 0% 100%; --popover-foreground: 222 47% 11%; --primary: 222 47% 11%; --primary-foreground: 0 0% 100%; --secondary: 210 40% 96%; --secondary-foreground: 222 47% 11%; }', { from: undefined })).css;
  browser = await chromium.launch({
    executablePath: execFileSync('which', ['chromium'], { encoding: 'utf8' }).trim(),
    headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
});
after(async () => { await browser?.close(); });

const station = (id, name, hubStatus, extra = {}) => ({
  id, name, description: null, enabled: true, hubStatus, hubLastSeenAt: '2026-11-30T09:00:00Z',
  printerStatus: hubStatus === 'offline' ? 'OFFLINE' : 'READY', printerStatusLabel: hubStatus === 'offline' ? 'Offline' : 'Ready',
  queueCount: 0, templateName: 'Delegate', ...extra,
});

function fixture(overrides = {}) {
  return {
    settings: { enabled: true, trigger: 'automatic', requireStation: false, allowReprints: true, defaultCopies: 1 },
    stations: [station(DESK_A, 'Registration Desk A', 'online'), station(DESK_B, 'Registration Desk B', 'offline')],
    checkedIn: false,
    jobStatus: [], // sequence returned by print-job polling
    authStatus: 200,
    ...overrides,
  };
}

async function mount(t, viewport, url, state, context) {
  const ownContext = !context;
  context = context || await browser.newContext({ viewport });
  if (ownContext) t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const calls = [];
  await page.route('**/*', async route => {
    const request = route.request();
    const u = new URL(request.url());
    if (u.origin !== origin) throw new Error(`Fixture attempted external access: ${u.href}`);
    if (!u.pathname.startsWith('/api/')) {
      return route.fulfill({ contentType: 'text/html', body: '<html><body><div id="root"></div></body></html>' });
    }
    const body = request.postData() ? JSON.parse(request.postData()) : null;
    calls.push({ path: u.pathname, query: Object.fromEntries(u.searchParams), body });
    if (state.blockCheckin && u.pathname === '/api/admin/event-checkin') return route.fulfill({ status: 403, json: { error: 'Forbidden' } });
    if (state.authStatus !== 200) return route.fulfill({ status: state.authStatus, json: { error: 'Authentication required' } });
    const action = u.searchParams.get('action') || body?.action;
    // Live updates are optional; screens fall back to polling when unavailable.
    if (action === 'print-realtime-token' || action === 'realtime-token') {
      return route.fulfill({ status: 503, json: { error: 'Live updates unavailable', code: 'REALTIME_UNAVAILABLE' } });
    }
    const job = status => ({ id: 'job-1', status, stationId: body?.printStationId || DESK_A,
      stationName: (state.stations.find(s => s.id === (body?.printStationId || DESK_A)) || {}).name, isReprint: false,
      lastErrorMessage: status === 'FAILED' ? 'Printer out of labels' : null, updatedAt: '2026-11-30T10:00:00Z' });
    if (u.pathname === '/api/admin/event-checkin' && action === 'events') {
      return route.fulfill({ json: { data: [{ id: EVENT, title: 'Annual Conference', type: 'simple', start_date: '2026-11-30T09:00:00Z' }] } });
    }
    if (u.pathname === '/api/admin/event-checkin') {
      if (action === 'scan-options') return route.fulfill({ json: { data: { bookingQrV1: false } } });
      if (action === 'print-stations') return route.fulfill({ json: { data: { badgePrinting: state.settings, stations: state.stations } } });
      if (action === 'print-station-qr') {
        const found = state.stations.find(s => `ps_${s.id.slice(0, 8)}` === u.searchParams.get('code'));
        return found
          ? route.fulfill({ json: { data: { station: found, eventId: EVENT, eventType: 'simple', eventTitle: 'Annual Conference' } } })
          : route.fulfill({ status: 404, json: { error: 'Print Station not found' } });
      }
      if (action === 'print-job') return route.fulfill({ json: { data: { ...job(state.jobStatus.shift() || 'PRINTED'), id: u.searchParams.get('jobId') || 'job-1', stationId: state.lastStation, stationName: state.stations.find(s => s.id === state.lastStation)?.name } } });
      if (action === 'print-badge') { state.lastStation = body.printStationId; return route.fulfill({ status: 201, json: { data: job('QUEUED') } }); }
      if (action === 'print-retry' || action === 'print-reprint') {
        state.lastStation = body.printStationId || state.lastStation;
        return route.fulfill({ status: 201, json: { data: { ...job('QUEUED'), id: 'job-2', stationId: state.lastStation } } });
      }
      const attendee = {
        type: 'simple', token: 'tok', attendee: { first_name: 'Jane', last_name: 'Smith', email: 'jane@example.test' },
        event: { id: EVENT, title: 'Annual Conference', start_date: '2026-11-30T09:00:00Z' },
        alreadyCheckedIn: state.checkedIn, sessionEntitled: true, flags: [],
      };
      if (request.method() === 'GET') return route.fulfill({ json: { data: attendee } });
      if (action === 'mark') {
        state.checkedIn = true;
        state.lastStation = body.printStationId;
        const print = !body.printStationId ? { outcome: 'no_station', job: null }
          : state.settings.trigger === 'manual' ? { outcome: 'manual', job: null }
            : { outcome: 'job_created', job: job('QUEUED') };
        return route.fulfill({ json: { data: { ...attendee, alreadyCheckedIn: true }, alreadyCheckedIn: false, print } });
      }
    }
    if (u.pathname === '/api/print-stations') {
      if (action === 'stations') {
        return route.fulfill({ json: { data: { stations: [
          { ...state.stations[0], printHubId: 'h1', hub: { id: 'h1', name: 'Desk A laptop', hubCode: 'HUB-A' }, badgeTemplateId: null, qrCode: 'ps_22222222', printedCount: 12, failedCount: 0, lastPrintedAt: '2026-11-30T09:55:00Z' },
          { ...state.stations[1], printHubId: 'h2', hub: { id: 'h2', name: 'Desk B laptop', hubCode: 'HUB-B' }, badgeTemplateId: null, qrCode: 'ps_33333333', queueCount: 4, printedCount: 3, failedCount: 2, lastPrintedAt: '2026-11-30T09:10:00Z' },
          ...(state.demoStation ? [state.demoStation] : []),
        ] } } });
      }
      if (action === 'station-save') {
        state.demoStation = { ...station('demo-desk', body.name || 'Client demo', 'offline'),
          id: 'demo-desk', isDemo: true, badgeTemplateId: null, printHubId: null, qrCode: 'ps_demoonly' };
        return route.fulfill({ json: { data: { station: state.demoStation } } });
      }
      if (action === 'demo-preview') {
        if (state.failPreview) return route.fulfill({ status: 422, json: { error: 'Publish a badge template before previewing' } });
        return route.fulfill({ json: { data: { isDemo: true, station: { id: 'demo-desk', name: 'Client demo' },
          badge: { imageDataUrl: demoImageDataUrl,
            widthMm: 90, heightMm: 55 }, message: 'Demo only — nothing will print.' } } });
      }
      if (action === 'events') {
        return route.fulfill({ json: { data: { events: [
          { id: EVENT, title: 'Annual Conference', type: 'simple', start_date: '2099-11-30T09:00:00Z', end_date: '2099-11-30T17:00:00Z' },
        ] } } });
      }
      if (action === 'hubs') return route.fulfill({ json: { data: { hubs: [] } } });
    }
    if (u.pathname === '/api/badge-templates') return route.fulfill({ json: { templates: [] } });
    throw new Error(`Unexpected fixture request: ${request.method()} ${u.pathname}${u.search}`);
  });
  await page.goto(`${origin}${url}`);
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: script });
  return { page, calls, context };
}

for (const [label, viewport] of Object.entries(VIEWPORTS)) {
  test(`${label}: choose a station, see separate check-in and badge results, and keep the station for the next scan`, async t => {
    const state = fixture({ jobStatus: ['PRINTING', 'PRINTED'] });
    const { page, calls, context } = await mount(t, viewport, '/EventCheckIn?token=tok', state);
    await page.getByTestId('list-station-picker').waitFor();
    await page.getByTestId(`picker-${DESK_B}-hub-status`).getByText('Offline').waitFor();
    await page.getByTestId(`button-select-station-${DESK_A}`).click();
    assert.match(await page.getByTestId('text-selected-station').innerText(), /Registration Desk A/);
    await page.getByTestId('button-mark-attended').click();
    assert.equal(await page.getByTestId('text-checkin-result').innerText(), 'Jane Smith checked in.');
    await page.getByTestId('text-badge-status').getByText('Badge printed — Registration Desk A').waitFor();
    const mark = calls.find(c => c.body?.action === 'mark');
    assert.equal(mark.body.printStationId, DESK_A);
    assert.equal(mark.body.token, 'tok');
    assert.ok(calls.filter(c => c.body?.action?.startsWith('print-')).every(c => !('token' in c.body)));
    await page.getByTestId('button-print-reprint').waitFor();

    // Next attendee on the same device: the station is remembered.
    const next = await mount(t, viewport, '/EventCheckIn?token=tok2', fixture(), context);
    await next.page.getByTestId('button-change-station').waitFor();
    assert.match(await next.page.getByTestId('text-selected-station').innerText(), /Registration Desk A/);
    assert.equal(await next.page.getByTestId('list-station-picker').count(), 0);
    await next.page.getByTestId('button-change-station').click();
    await next.page.getByTestId('list-station-picker').waitFor();
  });

  test(`${label}: an offline printer keeps the check-in successful and explains the badge`, async t => {
    const state = fixture({ jobStatus: ['QUEUED', 'FAILED'] });
    const { page, calls } = await mount(t, viewport, '/EventCheckIn?token=tok', state);
    await page.getByTestId(`button-select-station-${DESK_B}`).click();
    await page.getByTestId('text-station-offline').waitFor();
    await page.getByTestId('button-mark-attended').click();
    assert.equal(await page.getByTestId('text-checkin-result').innerText(), 'Jane Smith checked in.');
    await page.getByText('Badge queued — printer temporarily unavailable').waitFor();
    await page.getByText('Badge needs attention').waitFor();
    assert.match(await page.getByTestId('text-badge-detail').innerText(), /successfully checked in/);
    // Choose another station, then retry there.
    await page.getByTestId('button-choose-station').click();
    await page.getByTestId(`button-select-station-${DESK_A}`).click();
    state.jobStatus = ['PRINTED'];
    await page.getByTestId('button-print-retry').click();
    await page.getByText('Badge printed — Registration Desk A').waitFor();
    const retry = calls.find(c => c.body?.action === 'print-retry');
    assert.deepEqual(retry.body, { action: 'print-retry', jobId: 'job-1', printStationId: DESK_A });
  });
}

test('a station whose Print Hub access was revoked is flagged in the picker and when selected', async t => {
  const state = fixture({ stations: [
    station(DESK_A, 'Registration Desk A', 'online', { credentialActive: false }),
    station(DESK_B, 'Registration Desk B', 'online', { credentialActive: true }),
  ] });
  const { page } = await mount(t, VIEWPORTS.tablet, '/EventCheckIn?token=tok', state);
  await page.getByTestId('list-station-picker').waitFor();
  await page.getByTestId(`picker-${DESK_A}-hub-revoked`).waitFor();
  assert.equal(await page.getByTestId(`picker-${DESK_A}-status`).getAttribute('data-tone'), 'danger');
  assert.match(await page.getByTestId(`text-picker-problem-${DESK_A}`).innerText(), /Hub access revoked/);
  assert.equal(await page.getByTestId(`picker-${DESK_B}-status`).getAttribute('data-tone'), 'ok');
  assert.equal(await page.getByTestId(`picker-${DESK_B}-hub-revoked`).count(), 0);
  await page.getByTestId(`button-select-station-${DESK_A}`).click();
  assert.equal(await page.getByTestId('card-print-station').locator('[data-tone="danger"]').count(), 1);
  assert.match(await page.getByTestId('text-station-offline').innerText(), /Hub access revoked/);
});

test('desk QR selects the station; signed-out staff get the sign-in prompt', async t => {
  const signedOut = await mount(t, VIEWPORTS.phone, '/EventCheckIn?station=ps_33333333', fixture({ authStatus: 401 }));
  await signedOut.page.getByTestId('button-login').waitFor();

  const { page } = await mount(t, VIEWPORTS.phone, '/EventCheckIn?station=ps_33333333', fixture());
  await page.getByText('Registration Desk B selected for this device.').waitFor();
  assert.match(await page.getByTestId('text-selected-station').innerText(), /Registration Desk B/);
  assert.equal(new URL(page.url()).searchParams.get('station'), null);
  await page.getByTestId('text-idle').waitFor();
});

test('manual trigger shows Print Badge instead of printing automatically', async t => {
  const state = fixture({ settings: { enabled: true, trigger: 'manual', requireStation: true, allowReprints: true, defaultCopies: 1 }, jobStatus: ['PRINTED'] });
  const { page, calls } = await mount(t, VIEWPORTS.tablet, '/EventCheckIn?token=tok', state);
  await page.getByTestId('list-station-picker').waitFor();
  assert.equal(await page.getByTestId('button-mark-attended').isDisabled(), true);
  await page.getByTestId('text-station-required').waitFor();
  await page.getByTestId(`button-select-station-${DESK_A}`).click();
  await page.getByTestId('button-mark-attended').click();
  await page.getByText('Badge not printed yet').waitFor();
  await page.getByTestId('button-print-badge').click();
  await page.getByText('Badge printed — Registration Desk A').waitFor();
  const print = calls.find(c => c.body?.action === 'print-badge');
  assert.deepEqual(print.body, { action: 'print-badge', attendeeToken: 'tok', printStationId: DESK_A });
});

for (const [label, viewport] of Object.entries(VIEWPORTS)) {
  test(`${label}: create a Demo station, preview without hardware and show a recoverable preview error`, async t => {
    const state = fixture();
    const { page, calls } = await mount(t, viewport, `/PrintStations?eventType=simple&eventId=${EVENT}`, state);
    await page.getByTestId('button-add-demo-station').click();
    const editor = page.getByTestId('dialog-station-editor');
    assert.equal(await editor.getByTestId('select-station-hub').count(), 0);
    await page.getByTestId('input-station-name').fill('Client demo');
    await page.getByTestId('button-save-station').click();
    await editor.waitFor({ state: 'hidden' });
    assert.equal(calls.find(c => c.query.action === 'station-save')?.body.isDemo, true);
    const card = page.getByTestId('card-station-demo-desk');
    await card.waitFor();
    assert.match(await card.innerText(), /Demo/);
    assert.equal(await card.getByText('Printed', { exact: true }).count(), 0);
    assert.equal(await card.getByTestId('button-test-print-demo-desk').count(), 0);
    await card.getByRole('button', { name: 'Preview badge' }).click();
    await page.getByTestId('image-demo-badge-preview').waitFor();
    await page.getByTestId('dialog-demo-badge-preview').evaluate(el =>
      Promise.all(el.getAnimations({ subtree: true }).map(a => a.finished.catch(() => {}))));
    assert.match(await page.getByTestId('dialog-demo-badge-preview').innerText(), /nothing will print/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
      JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('*')].filter(el =>
        el.getBoundingClientRect().right > innerWidth + 1).map(el => ({ tag: el.tagName, className: el.className })).slice(0, 8))));
    await page.screenshot({ path: `generated-artifacts/demo-station-${label}.png`, fullPage: true });
    await page.keyboard.press('Escape');
    await card.getByRole('button', { name: 'Edit', exact: true }).click();
    assert.equal(await page.getByTestId('select-station-hub').count(), 0);
    assert.equal(await page.getByTestId('checkbox-station-demo').count(), 0);
    await page.keyboard.press('Escape');
    state.failPreview = true;
    await card.getByRole('button', { name: 'Preview badge' }).click();
    await page.getByRole('alert').getByText('Publish a badge template before previewing').waitFor();
    assert.ok(!calls.some(c => ['test-print', 'station-assign-hub', 'print-badge'].includes(c.query.action || c.body?.action)));
  });
}

test('admin Print Stations page makes offline hubs and failures prominent on a tablet', async t => {
  const { page } = await mount(t, VIEWPORTS.tablet, `/PrintStations?eventType=simple&eventId=${EVENT}`, fixture());
  await page.getByTestId(`card-station-${DESK_B}`).waitFor();
  assert.equal(await page.getByTestId(`card-station-${DESK_B}`).getAttribute('data-tone'), 'danger');
  assert.equal(await page.getByTestId(`card-station-${DESK_A}`).getAttribute('data-tone'), 'ok');
  assert.match(await page.getByTestId(`text-station-problem-${DESK_B}`).innerText(), /Hub offline/);
  assert.equal(await page.getByTestId(`stat-waiting-${DESK_B}`).innerText(), '4');
  assert.equal(await page.getByTestId(`stat-failed-${DESK_B}`).innerText(), '2');
  await page.getByTestId(`button-desk-qr-${DESK_A}`).click();
  assert.equal(await page.getByTestId('text-desk-qr-title').innerText(), 'Registration Desk A — Scan to use this badge printer');
  assert.match(await page.getByTestId('text-desk-qr-url').innerText(), /\/EventCheckIn\?station=ps_22222222$/);
  await page.getByTestId('img-desk-qr').waitFor();
});

test('a Print Station manager without check-in access can open the page from the menu', async t => {
  const { page, calls } = await mount(t, VIEWPORTS.tablet, '/PrintStations', fixture({ blockCheckin: true }));
  await page.getByTestId(`card-station-${DESK_B}`).waitFor();
  const url = new URL(page.url());
  assert.equal(url.searchParams.get('eventId'), EVENT);
  assert.equal(url.searchParams.get('eventType'), 'simple');
  assert.equal(await page.getByTestId('button-add-station').isDisabled(), false);
  assert.ok(!calls.some(c => c.path === '/api/admin/event-checkin'));
});

test('reprint choices survive the background station refresh', async t => {
  const state = fixture({ checkedIn: false, jobStatus: ['PRINTED'] });
  const { page, calls } = await mount(t, VIEWPORTS.phone, '/EventCheckIn?token=tok', state);
  await page.getByTestId(`button-select-station-${DESK_A}`).click();
  await page.getByTestId('button-mark-attended').click();
  await page.getByText('Badge printed — Registration Desk A').waitFor();
  await page.getByTestId('button-print-reprint').click();
  await page.getByTestId('radio-reprint-current').click();
  await page.getByTestId('select-reprint-station').selectOption(DESK_B);
  await page.getByTestId('input-reprint-reason').fill('Name misspelt');
  const before = calls.filter(c => c.query.action === 'print-stations').length;
  const deadline = Date.now() + 15_000;
  while (calls.filter(c => c.query.action === 'print-stations').length <= before && Date.now() < deadline) await page.waitForTimeout(250);
  assert.ok(calls.filter(c => c.query.action === 'print-stations').length > before, 'station list refreshed while the dialog was open');
  await page.waitForTimeout(300);
  assert.equal(await page.getByTestId('radio-reprint-current').getAttribute('data-state'), 'checked');
  assert.equal(await page.getByTestId('select-reprint-station').inputValue(), DESK_B);
  assert.equal(await page.getByTestId('input-reprint-reason').inputValue(), 'Name misspelt');
  await page.getByTestId('button-reprint-confirm').click();
  await page.getByTestId('dialog-reprint').waitFor({ state: 'hidden' });
  const reprint = calls.find(c => c.body?.action === 'print-reprint');
  assert.deepEqual(reprint.body, { action: 'print-reprint', jobId: 'job-1', mode: 'current', reason: 'Name misspelt', printStationId: DESK_B });
});
