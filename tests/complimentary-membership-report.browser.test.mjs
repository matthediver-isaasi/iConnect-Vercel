// Complimentary Membership report: lists awards, filters by email and a
// type-ahead (alphabetical) event list, and revokes with a recorded reason.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

let server, browser, origin, fixture;
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const future = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
const item = (n, state, email, events, extra = {}) => ({
  id: id(n), state, scope: 'member', recipient: { kind: 'member', id: id(50 + n), name: `Person ${n}`, email },
  claimedAt: null, tier: { id: id(90), name: 'Full member', currentName: 'Full member', effectiveTo: future, isActive: true },
  awardedAt: '2026-11-30T10:00:00Z',
  award: { funnelName: 'Conference offer', recipientMode: 'purchaser', orderId: id(70 + n), orderedAt: null, purchaserEmail: email, purchaserName: null, events },
  redemption: null, withdrawnAt: null, revocation: null, redeemableUntil: ['available', 'reserved'].includes(state) ? future : null, ...extra,
});
const zebra = { id: id(1), title: 'Zebra Summit', startDate: '2027-05-01', isComplex: false };
const alpha = { id: id(2), title: 'Alpha Congress', startDate: '2027-03-01', isComplex: true };
const annual = { id: id(3), title: 'Annual Meeting', startDate: null, isComplex: false };

before(async () => {
  const output = await build({
    stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
      import React from 'react'; import {createRoot} from 'react-dom/client';
      import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
      import Page from './client/src/pages/ComplimentaryMembershipReport.jsx';
      createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient()}><Page/></QueryClientProvider>);` },
    bundle: true, write: false, format: 'esm', outdir: 'out', jsx: 'automatic', loader: { '.css': 'empty' },
    alias: { '@': path.resolve('client/src') },
    plugins: [{ name: 'fixtures', setup(b) {
      b.onResolve({ filter: /useMemberAccess$|^@\/utils$|adminFetch$/ }, args => ({ path: args.path, namespace: 'fixture' }));
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ loader: 'js', contents:
        args.path.endsWith('useMemberAccess') ? `export function useMemberAccess(){return {isAccessReady:true,isFeatureExcluded:()=>false,memberInfo:{tenant_id:'t',id:'m'}};}`
        : args.path.endsWith('adminFetch') ? `export const adminFetch=(u,o)=>fetch(u,o);`
        : `export const createPageUrl=p=>'/'+p;` }));
    } }],
  });
  const js = output.outputFiles.find(f => f.path.endsWith('.js')).text;
  server = createServer(async (req, res) => {
    if (req.url === '/app.js') { res.setHeader('Content-Type', 'text/javascript'); return res.end(js); }
    if (req.url === '/api/reports/complimentary-memberships') {
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'POST') {
        let raw = ''; for await (const c of req) raw += c;
        const body = JSON.parse(raw); fixture.revokes.push(body);
        if (fixture.revokeError) { res.statusCode = 409; return res.end(JSON.stringify({ error: fixture.revokeError })); }
        const target = fixture.items.find(i => i.id === body.entitlementId);
        Object.assign(target, { state: 'revoked', redeemableUntil: null, revocation: { revokedAt: '2026-12-02T10:00:00Z', revokedBy: 'Ada Admin', reason: body.reason } });
        return res.end(JSON.stringify({ state: 'revoked' }));
      }
      return res.end(JSON.stringify({ items: fixture.items, events: fixture.events, truncated: false, installed: fixture.installed, revokeAvailable: fixture.installed }));
    }
    res.setHeader('Content-Type', 'text/html');
    res.end('<!doctype html><div id="root"></div><script type="module" src="/app.js"></script>');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ executablePath: execFileSync('which', ['chromium'], { encoding: 'utf8' }).trim(), headless: true, args: ['--no-sandbox'] });
});
after(async () => { await browser?.close(); if (server) await new Promise(r => server.close(r)); });

async function open(overrides = {}) {
  fixture = { revokes: [], installed: true, events: [alpha, annual, zebra], items: [
    item(1, 'available', 'ann@example.test', [zebra]),
    item(2, 'redeemed', 'bob@example.test', [alpha], { redemption: { redeemedAt: '2026-12-01T09:00:00Z', membershipYear: '2026-2027' } }),
    item(3, 'available', 'cat@other.test', [alpha, annual]),
  ], ...overrides };
  const page = await browser.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(origin);
  await page.getByTestId('complimentary-table').waitFor();
  return { page, errors };
}
const rows = page => page.getByTestId('complimentary-row');
const titles = options => options.evaluateAll(list => list.map(o => (o.querySelector('span') || o).textContent.trim()));

test('lists awards with redemption and time left, and filters by email and type-ahead event', async () => {
  const { page, errors } = await open();
  assert.equal(await rows(page).count(), 3);
  const redeemed = page.locator('[data-testid="complimentary-row"][data-state="redeemed"]');
  assert.match(await redeemed.innerText(), /Membership year 2026-2027/);
  assert.equal(await redeemed.getByTestId('complimentary-revoke').count(), 0);
  assert.match(await rows(page).first().innerText(), /10 days left/);

  await page.getByTestId('complimentary-email-search').fill('OTHER.test');
  assert.equal(await rows(page).count(), 1);
  await page.getByTestId('complimentary-email-search').fill('');

  await page.getByTestId('complimentary-event-search').click();
  const options = page.getByTestId('complimentary-event-options').getByRole('option');
  assert.deepEqual(await titles(options), ['All events', 'Alpha Congress', 'Annual Meeting', 'Zebra Summit']);
  await page.getByTestId('complimentary-event-search').fill('a');
  // Titles starting with the typed text come first.
  assert.deepEqual(await titles(options), ['All events', 'Alpha Congress', 'Annual Meeting', 'Zebra Summit']);
  await page.getByTestId('complimentary-event-search').fill('alp');
  assert.deepEqual(await titles(options), ['All events', 'Alpha Congress']);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  assert.equal(await rows(page).count(), 2);
  await page.getByTestId('complimentary-state-filter').selectOption('available');
  assert.equal(await rows(page).count(), 1);
  assert.deepEqual(errors, []);
  await page.close();
});

test('revoking needs a reason, shows refusals, and records who and why', async () => {
  const { page, errors } = await open({ revokeError: 'This complimentary membership has already been redeemed and cannot be revoked' });
  await rows(page).first().getByTestId('complimentary-revoke').click();
  await page.getByTestId('complimentary-revoke-confirm').click();
  assert.match(await page.getByTestId('complimentary-revoke-error').innerText(), /Enter a reason/);
  assert.equal(fixture.revokes.length, 0);
  await page.getByTestId('complimentary-revoke-reason').fill('Awarded in error');
  await page.getByTestId('complimentary-revoke-confirm').click();
  await page.getByText('already been redeemed', { exact: false }).waitFor();
  fixture.revokeError = null;
  await page.getByTestId('complimentary-revoke-confirm').click();
  await page.getByTestId('complimentary-revoke-dialog').waitFor({ state: 'detached' });
  await page.locator('[data-testid="complimentary-row"][data-state="revoked"]').getByText('by Ada Admin: Awarded in error', { exact: false }).waitFor();
  assert.deepEqual(fixture.revokes.at(-1), { entitlementId: id(1), reason: 'Awarded in error' });
  assert.deepEqual(errors, []);
  await page.close();
});

test('before the database update is installed, awards still list and Revoke is disabled', async () => {
  const { page } = await open({ installed: false });
  await page.getByTestId('complimentary-revoke-unavailable').waitFor();
  assert.equal(await rows(page).first().getByTestId('complimentary-revoke').isDisabled(), true);
  await page.close();
});
