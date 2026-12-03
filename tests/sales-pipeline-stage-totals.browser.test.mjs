// Real opportunities board in an isolated browser fixture: stage totals come
// from the server's full filtered set, not the cards loaded on screen.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';

let browser, server, origin;
before(async () => {
  const bundle = await build({
    stdin: { contents: `
      import React from 'react'; import {createRoot} from 'react-dom/client';
      import {MemoryRouter} from 'react-router-dom';
      import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
      import {OpportunitiesList} from './client/src/components/sales/OpportunitiesWorkspace.jsx';
      const destination = new URLSearchParams(location.search).get('destination');
      createRoot(document.getElementById('root')).render(<MemoryRouter><QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><OpportunitiesList destination={destination}/></QueryClientProvider></MemoryRouter>);
    `, resolveDir: process.cwd(), loader: 'jsx' },
    bundle: true, write: false, format: 'iife', jsx: 'automatic', loader: { '.css': 'empty' },
    alias: { '@': `${process.cwd()}/client/src`, '@shared': `${process.cwd()}/shared` },
    define: { 'process.env.NODE_ENV': '"test"', 'import.meta.env': '{}' },
    plugins: [{
      name: 'fixture-hooks',
      setup(builder) {
        builder.onResolve({ filter: /\/useMemberAccess$/ }, () => ({ path: 'member', namespace: 'fixture' }));
        builder.onLoad({ filter: /^member$/, namespace: 'fixture' }, () => ({
          contents: 'export const useMemberAccess=()=>({memberInfo:{id:"m",tenant_id:"t"}});',
        }));
      },
    }],
  });
  const css = execFileSync('node', ['node_modules/tailwindcss/lib/cli.js', '-i', 'client/src/index.css'], { maxBuffer: 10 * 1024 * 1024 });
  server = createServer((req, res) => {
    if (req.url === '/fixture.js') { res.setHeader('Content-Type', 'application/javascript'); return res.end(bundle.outputFiles[0].text); }
    if (req.url === '/fixture.css') { res.setHeader('Content-Type', 'text/css'); return res.end(css); }
    res.setHeader('Content-Type', 'text/html');
    res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><main id="root" style="max-width:1200px;margin:auto;padding:16px"></main><script src="/fixture.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true, executablePath: execFileSync('which', ['chromium'], { encoding: 'utf8' }).trim() });
});
after(async () => {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
});

const stages = [
  { id: 'lead', name: 'Lead', color: '#2563eb', probability: 20 },
  { id: 'won', name: 'Won', color: '#16a34a', probability: 100, is_won: true },
  { id: 'empty', name: 'Empty', color: '#64748b', probability: 10 },
];
// Only one card per stage is loaded, but totals describe many more.
const items = [
  { id: 'o1', name: 'Loaded lead', stage_id: 'lead', currency: 'GBP', value_minor: 100, netValueMinor: 100, netValueSource: 'manual' },
  { id: 'o2', name: 'Loaded win', stage_id: 'won', currency: 'GBP', value_minor: 200, netValueMinor: 200, netValueSource: 'proposal' },
];
const stageTotals = [
  { stageId: 'lead', count: 140, currencies: [
    { currency: 'GBP', count: 139, unavailableCount: 0, unavailable: false, valueMinor: 1234567 },
    { currency: 'USD', count: 1, unavailableCount: 0, unavailable: false, valueMinor: 5000 },
  ] },
  { stageId: 'won', count: 3, currencies: [{ currency: 'GBP', count: 3, unavailableCount: 1, unavailable: true, valueMinor: null }] },
];

for (const destination of ['pipeline', 'opportunities']) {
  test(`stage totals in kanban headers and list summary for ${destination}`, async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const totalsRequests = [];
    await page.route('**/api/opportunity-settings?*', route => route.fulfill({ json: route.request().url().includes('stages') ? stages : [] }));
    await page.route('**/api/opportunities?*', route => {
      const url = new URL(route.request().url());
      assert.equal(route.request().method(), 'GET');
      if (url.searchParams.get('stageTotals') === 'only') {
        totalsRequests.push(url);
        return route.fulfill({ json: { stageTotals } });
      }
      return route.fulfill({ json: { items, page: 1, pageSize: 100, total: 2 } });
    });
    try {
      await page.goto(`${origin}/?destination=${destination}`);
      if (destination === 'opportunities') {
        await page.getByRole('button', { name: 'Kanban view' }).click();
      }
      const totals = page.getByTestId('stage-total');
      await page.waitForFunction(() => document.body.textContent.includes('12,345.67'));
      assert.deepEqual(await totals.allInnerTexts(), [
        'GBP £12,345.67 net · USD $50.00 net', 'Net unavailable', 'No value',
      ]);
      const lead = page.locator('section').filter({ hasText: 'Loaded lead' });
      assert.match(await lead.innerText(), /Lead\s*GBP £12,345.67 net · USD \$50.00 net\s*140/);
      assert.equal(totalsRequests.at(-1).searchParams.get('archived'), 'false');
      await mkdir('generated-artifacts/sales-stage-totals', { recursive: true });
      await page.screenshot({ path: `generated-artifacts/sales-stage-totals/${destination}-kanban.png` });

      await page.getByRole('button', { name: 'Table view' }).click();
      const summary = page.getByLabel('Stage totals');
      await summary.waitFor();
      assert.match(await summary.innerText(), /Lead\s*140\s*GBP £12,345.67 net · USD \$50.00 net/);
      assert.match(await summary.innerText(), /Won\s*3\s*Net unavailable/);
      assert.match(await summary.innerText(), /Empty\s*0\s*No value/);

      await page.getByRole('button', { name: 'My opportunities' }).click();
      await page.waitForFunction(() => true);
      await page.waitForTimeout(150);
      assert.equal(totalsRequests.at(-1).searchParams.get('mine'), 'true', 'totals follow the list filters');
      await page.screenshot({ path: `generated-artifacts/sales-stage-totals/${destination}-list.png` });

      await page.getByRole('button', { name: 'Archived' }).click();
      await page.waitForTimeout(150);
      assert.equal(await page.getByLabel('Stage totals').count(), 0, 'archived view has no totals');
      assert.deepEqual(errors, []);
    } finally { await page.close(); }
  });
}
