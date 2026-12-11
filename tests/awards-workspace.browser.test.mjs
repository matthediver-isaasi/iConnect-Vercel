// Real Awards parent and panels in Chromium, isolated HTTP/session fixtures.
// No real tenant, database, mail, PDF upload or provider operation is performed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';
import { build } from 'esbuild';
import postcss from 'postcss';
import tailwind from 'tailwindcss';
import loadConfig from 'tailwindcss/loadConfig.js';
import { chromium, expect } from '@playwright/test';

let server, browser, origin;
const initialAward = (id = 'award', state = 'draft', tenant = 'tenant-one') => ({
  id, tenant_id: tenant, version: 1, name: id === 'award' ? 'Research Excellence' : 'Teaching Excellence',
  state, timezone: 'UTC', cycle: '2027', form_id: 'form', review_field_ids: [],
  retention_policy: { retention_days: 365, disposal_authority: 'Privacy administrator', legal_hold_policy: 'Hold disposal' },
});

before(async () => {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
      import React from 'react'; import {createRoot} from 'react-dom/client';
      import {BrowserRouter} from 'react-router-dom';
      import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
      import Awards from './client/src/components/awards/Awards.jsx';
      window.fixtureTenant='tenant-one';
      window.changeFixtureTenant=()=>{window.fixtureTenant='tenant-two';window.dispatchEvent(new Event('fixture-tenant'));};
      createRoot(document.getElementById('root')).render(<BrowserRouter><QueryClientProvider client={new QueryClient({
        defaultOptions:{queries:{retry:false},mutations:{retry:false}}
      })}><main id="main-content" style={{height:'100dvh',overflowY:'auto'}}>
        <div style={{height:160}}>Isolated Awards workspace fixture</div><Awards/>
      </main></QueryClientProvider></BrowserRouter>);
    ` },
    bundle: true, write: false, outdir: '/tmp/awards-workspace-build', format: 'esm', jsx: 'automatic',
    alias: { '@': `${process.cwd()}/client/src` }, define: { 'process.env.NODE_ENV': '"test"' },
    plugins: [{
      name: 'isolated-session-authority',
      setup(builder) {
        builder.onResolve({ filter: /(?:^|\/)(?:base44Client|queryClient|useMemberAccess|useFormAlerts)$/ }, args => ({ path: args.path, namespace: 'fixture' }));
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => {
          if (args.path.endsWith('useMemberAccess')) return { loader: 'js', contents: `
            export const useMemberAccess=()=>({isAccessReady:true,memberInfo:{id:'fixture-admin'},
              isFeatureExcluded(feature){const role=new URLSearchParams(location.search).get('role');
                return role&&feature!=='awards.management'&&feature!=='awards.management.'+role;
              }});` };
          if (args.path.endsWith('useFormAlerts')) return { resolveDir: process.cwd(), loader: 'js', contents: `
            import {useState,useEffect} from 'react';
            export function useFormAlertTenant(){
              const [id,setId]=useState(window.fixtureTenant);
              useEffect(()=>{const update=()=>setId(window.fixtureTenant);window.addEventListener('fixture-tenant',update);
                return()=>window.removeEventListener('fixture-tenant',update)},[]);
              return {tenantId:id,scopeKey:id,status:'ready',assertCurrent(){
                if(window.fixtureTenant!==id)throw Error('Fixture tenant changed');
              }};
            }` };
          return { loader: 'js', contents: `
            export const getActiveTenantId=()=>window.fixtureTenant;
            export const emitTenantContextChanged=()=>{};
            export const base44={entities:{Form:{listAll:async()=>[{id:'form',name:'Research application',fields:[]}]}}};
          ` };
        });
      },
    }],
  });
  // Include actual application styles (including Tailwind display utilities),
  // not a style-free fixture that could miss hidden/focus regressions.
  const styles = await postcss([tailwind({
    ...loadConfig(`${process.cwd()}/tailwind.config.ts`),
    content: ['./client/src/components/awards/**/*.{jsx,js}', './client/src/components/ui/*.{jsx,tsx}', './client/src/components/events/TimezoneAwareDateTimeInput*'],
  })]).process(readFileSync('client/src/index.css', 'utf8'), { from: undefined });
  const css = styles.css + bundle.outputFiles.find(file => file.path.endsWith('.css')).text;
  server = createServer((req, res) => {
    if (req.url === '/bundle.js') { res.setHeader('Content-Type', 'text/javascript'); return res.end(bundle.outputFiles.find(file => file.path.endsWith('.js')).text); }
    if (req.url === '/style.css') { res.setHeader('Content-Type', 'text/css'); return res.end(css); }
    res.setHeader('Content-Type', 'text/html');
    res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body style="margin:0"><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true, executablePath: execFileSync('which', ['chromium'], { encoding: 'utf8' }).trim() });
});
after(async () => { await browser?.close(); if (server) await new Promise(resolve => server.close(resolve)); });

async function fixture({ width = 1280, role = '', state = 'draft', paginated = false, holdWrite = false, uncertain = false } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  page.setDefaultTimeout(7000);
  const errors = [], unexpected = [], writes = [], reads = [];
  page.on('pageerror', error => errors.push(error.message));
  let award = initialAward('award', state), release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin) { unexpected.push(req.url()); return route.abort(); }
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const tenant = req.headers()['x-tenant-id'];
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    const pagination = { page: Number(url.searchParams.get('page') || 1), pageSize: 50, total: 0 };
    if (req.method() === 'POST') {
      const body = req.postDataJSON(); writes.push({ path: url.pathname, body, tenant });
      if (holdWrite) await gate;
      if (url.pathname === '/api/awards/lifecycle') {
        if (uncertain) return json({ error: 'Fixture connection outcome unknown' }, 503);
        award = { ...award, state: 'judging', version: award.version + 1 };
        return json({ award });
      }
      if (url.pathname === '/api/awards/rounds') {
        if (body.command === 'start') {
          return json({
            round: {
              id: 'round-1', version: 2, name: 'Main judging round', state: 'judging',
              required_judges: 2, require_all: false, visibility: 'blind', comments_visible: true,
              moderation_required: true, self_approval: false,
              moderation_proposers: ['chair'], moderation_approvers: ['approver'], moderation_discussion: ['chair', 'approver'],
            },
          });
        }
        return json({ round: { id: 'round-1', version: 2, name: body.payload?.name || 'Main judging round', state: 'draft' } });
      }
      if (url.pathname === '/api/awards') {
        award = body.command === 'configure' ? { ...award, ...body.payload, version: award.version + 1 }
          : { ...initialAward(`${body.command}-award`), ...body.payload };
        return json({ award });
      }
      unexpected.push(`${req.method()} ${url.pathname}`); return json({ error: 'Unexpected fixture write' }, 500);
    }
    reads.push({ path: url.pathname, tenant });
    switch (url.pathname) {
      case '/api/awards': {
        const rows = paginated ? Array.from({ length: 51 }, (_, i) => ({ ...initialAward(`award-${i}`), name: `Competition ${i}` }))
          : [{ ...award, tenant_id: tenant }, initialAward('second', 'draft', tenant)];
        return json({ ...pagination, total: rows.length, awards: rows.slice((pagination.page - 1) * 50, pagination.page * 50) });
      }
      case '/api/awards/programmes': return json({ ...pagination, programmes: [] });
      case '/api/awards/rounds': {
        if (url.searchParams.get('roundId')) {
          return json({
            round: {
              id: 'round-1', version: 1, name: 'Main judging round', state: 'draft',
              required_judges: 2, require_all: false, visibility: 'blind', comments_visible: true,
              moderation_required: true, self_approval: false,
              moderation_proposers: ['chair'], moderation_approvers: ['approver'], moderation_discussion: ['chair', 'approver'],
            },
            criteria: null,
          });
        }
        return json({
          ...pagination,
          total: 1,
          rounds: [{
            id: 'round-1', version: 1, name: 'Main judging round', state: 'draft',
            required_judges: 2, require_all: false, visibility: 'blind', comments_visible: true,
            moderation_required: true, self_approval: false,
            moderation_proposers: ['chair'], moderation_approvers: ['approver'], moderation_discussion: ['chair', 'approver'],
          }],
        });
      }
      case '/api/awards/templates': return json({ ...pagination, templates: [] });
      case '/api/awards/appointments': return json({ ...pagination, appointments: [] });
      case '/api/awards/assignments': return json({ ...pagination, assignments: [] });
      case '/api/awards/assignment-controls': return json({ ...pagination, assignments: [] });
      case '/api/awards/panel-conflicts': return json({ ...pagination, conflicts: [] });
      case '/api/awards/snapshot-adoption': return json({ ...pagination, candidates: [] });
      case '/api/awards/applications': return json({ ...pagination, applications: [] });
      case '/api/awards/outcomes': return json({ ...pagination, outcomes: [], categories: [] });
      case '/api/awards/publications': return json({ ...pagination, publications: [] });
      case '/api/awards/shortlist-publications': return json({ ...pagination, shortlists: [] });
      case '/api/awards/audit': return json({ ...pagination, events: [] });
      case '/api/awards/certificates': return json({ ...pagination, templates: [], issues: [], templateTotal: 0, issueTotal: 0, placeholderKeys: [] });
      case '/api/awards/communications': return json({ ...pagination, templates: [], applications: [], appointments: [], certificates: [], templateTotal: 0,
        applicationTotal: 0, appointmentTotal: 0, certificateTotal: 0, configurations: [], categories: ['application_confirmation'], placeholderKeys: [], deliveries: [], deliveryTotal: 0 });
      default: unexpected.push(`${req.method()} ${url.pathname}`); return json({ error: 'Unexpected fixture read' }, 500);
    }
  });
  await page.goto(`${origin}/${role ? `?role=${role}` : ''}`);
  await page.getByRole('navigation', { name: 'Competitions', exact: true }).getByRole('button').first().click();
  await expect(page.locator('[data-award-section]:visible')).toHaveAttribute('data-award-section', 'setup');
  return { page, errors, unexpected, writes, reads, release, close: async () => {
    release(); await page.close(); assert.deepEqual(errors, []); assert.deepEqual(unexpected, []);
  } };
}

async function choose(page, id) {
  if (page.viewportSize().width < 768) await page.getByLabel('Competition section', { exact: true }).selectOption(id);
  else await page.locator(`button[aria-controls="award-section-${id}"]`).click();
  await expect(page.locator('[data-award-section]:visible')).toHaveAttribute('data-award-section', id);
}

for (const width of [1280, 390]) test(`one visible section, all actions reachable and drafts retained at ${width}px`, async () => {
  const f = await fixture({ width }), { page } = f;
  let prompts = 0; page.on('dialog', async dialog => { prompts++; await dialog.dismiss(); });
  try {
    assert.equal(await page.getByText('Programmes', { exact: false }).first().evaluate(el => el.closest('details').open), false);
    assert.equal(await page.getByLabel('Selected competition').textContent(), 'Research Excellencedraft');
    await expect(page.locator('summary').filter({ hasText: 'Advanced actions: reopen finalised review' })).toHaveCount(0);
    // Deliberately edit and switch in the same task, before effects can publish
    // dirty state to the parent. Retained mounting must not depend on that timing.
    await page.evaluate(() => {
      const input = document.querySelector('#award-name');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Immediate local draft');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      if (innerWidth >= 768) document.querySelector('[aria-controls="award-section-judging"]').click();
      else {
        const select = document.querySelector('#awards-competition-section');
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, 'judging');
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    await expect(page.locator('[data-award-section]:visible')).toHaveCount(1);
    await expect(page.getByLabel('Competition name')).toBeHidden();
    await page.getByRole('button', { name: 'New round', exact: true }).click();
    await page.getByLabel('Round name', { exact: true }).fill('Retained assessment round');
    await choose(page, 'applications');
    await expect(page.getByText('Application status', { exact: true })).toBeVisible();
    await choose(page, 'decisions');
    for (const label of ['Shortlist', 'Outcomes & categories', 'Publication & release', 'Shortlist visibility & release'])
      await expect(page.getByRole('button', { name: label, exact: true })).toBeVisible();
    await choose(page, 'certificates');
    await expect(page.getByRole('heading', { name: 'Immutable issue history', exact: true })).toBeVisible();
    await page.getByLabel('Template name', { exact: true }).fill('Retained certificate artwork');
    await choose(page, 'communications');
    await expect(page.getByText('Authorised messages & delivery records', { exact: true })).toBeVisible();
    await choose(page, 'reports');
    await expect(page.getByText('Reporting & exports', { exact: true })).toBeVisible();
    await expect(page.getByText('Award audit history', { exact: true })).toBeHidden();
    await page.getByLabel('Reports and history view').selectOption('history');
    await expect(page.getByText('Award audit history', { exact: true })).toBeVisible();
    await expect(page.getByText('Reporting & exports', { exact: true })).toBeHidden();
    await choose(page, 'judging');
    await expect(page.getByLabel('Round name', { exact: true })).toHaveValue('Retained assessment round');
    await choose(page, 'certificates');
    await expect(page.getByLabel('Template name', { exact: true })).toHaveValue('Retained certificate artwork');
    await choose(page, 'setup');
    await expect(page.getByLabel('Competition name')).toHaveValue('Immediate local draft');
    // Hidden descendants are inert even when script attempts to focus one.
    assert.equal(await page.locator('#new-round-name').evaluate(el => { el.focus(); return document.activeElement === el; }), false);
    assert.equal(await page.locator('[data-award-section]:visible').count(), 1);
    assert.equal(prompts, 0); assert.deepEqual(f.writes, []);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    mkdirSync('generated-artifacts/awards-workspace', { recursive: true });
    await page.screenshot({ path: `generated-artifacts/awards-workspace/${width}.png` });
  } finally { await f.close(); }
});

test('read-only capability filtering retains existing panel access', async () => {
  for (const [role, expected] of [
    ['none', ['setup']], ['configure', ['setup', 'judging', 'decisions']],
    ['assign', ['setup', 'judging']], ['applications', ['setup', 'applications', 'judging']],
    ['moderate', ['setup', 'applications', 'judging']], ['approve', ['setup', 'applications', 'judging', 'decisions']],
    ['publish', ['setup', 'judging', 'decisions']], ['certificates', ['setup', 'certificates']],
    ['communicate', ['setup', 'judging', 'decisions', 'communications']], ['report', ['setup', 'judging', 'reports']],
  ]) {
    const f = await fixture({ role });
    try {
      assert.deepEqual(await f.page.locator('.awards-section-nav__button').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-controls').replace('award-section-', ''))), expected);
      if (role === 'configure') await expect(f.page.getByLabel('Competition name')).toBeEnabled();
      else await expect(f.page.getByLabel('Competition name')).toBeDisabled();
      if (role !== 'configure') await expect(f.page.getByRole('button', { name: 'New competition', exact: true })).toHaveCount(0);
      assert.deepEqual(f.writes, []);
    } finally { await f.close(); }
  }
});

test('in-flight writes block navigation, then retained drafts can move without actions', async () => {
  const f = await fixture({ holdWrite: true }), { page } = f;
  try {
    await page.getByLabel('Competition name').fill('Saved after response');
    await page.getByRole('button', { name: 'Save configuration', exact: true }).click();
    await expect(page.locator('.awards-section-nav__button').first()).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Reload competition', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'New competition', exact: true })).toBeDisabled();
    await expect(page.getByRole('navigation', { name: 'Competitions', exact: true }).getByRole('button').last()).toBeDisabled();
    assert.equal(f.writes.length, 1);
    f.release();
    await expect(page.getByText('Configuration saved.', { exact: true })).toBeVisible();
    await choose(page, 'applications');
    await choose(page, 'setup');
    await expect(page.getByLabel('Competition name')).toHaveValue('Saved after response');
    assert.equal(f.writes.length, 1);
  } finally { await f.close(); }
});

test('advanced review retains uncertain writes, reasons and reconciliation across section switches', async () => {
  const f = await fixture({ state: 'completed', uncertain: true }), { page } = f;
  try {
    const advanced = page.locator('summary').filter({ hasText: 'Advanced actions: reopen finalised review' });
    await expect(page.getByLabel('Review reopening reason (required)')).toBeHidden();
    await advanced.click();
    await page.getByLabel('Review reopening reason (required)').fill('Investigate retained review evidence');
    await page.getByRole('button', { name: 'Review reopening to judging…', exact: true }).click();
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Confirm review-only reopening', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Fixture connection outcome unknown' })).toBeVisible();
    await advanced.click();
    await expect(advanced).toContainText('Recovery details retained');
    await choose(page, 'judging');
    await expect(page.getByRole('status').filter({ hasText: 'Retained inputs or recovery details in: Setup' })).toBeVisible();
    await choose(page, 'setup');
    await advanced.click();
    await expect(page.getByLabel('Review reopening reason (required)')).toHaveValue('Investigate retained review evidence');
    await expect(page.getByRole('button', { name: 'Review reopening to judging…', exact: true })).toBeDisabled();
    assert.equal(f.writes.length, 1);
    await page.getByRole('button', { name: 'Re-read award lifecycle metadata (keep all drafts)', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Review reopening to judging…', exact: true })).toBeEnabled();
    assert.equal(f.writes.length, 1);
  } finally { await f.close(); }
});

test('confirmed review reopening stays accessible after the award returns to judging', async () => {
  const f = await fixture({ state: 'results_approved' }), { page } = f;
  try {
    await page.locator('summary').filter({ hasText: 'Advanced actions: reopen finalised review' }).click();
    await page.getByLabel('Review reopening reason (required)').fill('Authorised reassessment');
    await page.getByRole('button', { name: 'Review reopening to judging…', exact: true }).click();
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Confirm review-only reopening', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Server confirmed review reopened to judging' })).toBeVisible();
    await expect(page.getByLabel('Selected competition')).toContainText('judging');
    await choose(page, 'applications');
    await choose(page, 'setup');
    await expect(page.getByLabel('Review reopening reason (required)')).toHaveValue('Authorised reassessment');
    await expect(page.getByLabel('Review reopening reason (required)')).toHaveAttribute('readonly', '');
    await expect(page.getByRole('button', { name: 'Review reopening to judging…', exact: true })).toHaveCount(0);
    assert.equal(f.writes.length, 1);
  } finally { await f.close(); }
});

test('competition changes, creation, duplication and tenant changes reset to Setup; reload retains other sections', async () => {
  const f = await fixture(), { page } = f;
  page.on('dialog', dialog => dialog.accept());
  try {
    await choose(page, 'judging');
    await page.getByRole('button', { name: 'New round', exact: true }).click();
    await page.getByLabel('Round name', { exact: true }).fill('Keep through reload');
    await page.getByRole('button', { name: 'Reload competition', exact: true }).click();
    await expect(page.getByLabel('Round name', { exact: true })).toHaveValue('Keep through reload');
    await page.getByRole('navigation', { name: 'Competitions', exact: true }).getByRole('button').last().click();
    await expect(page.locator('[data-award-section]:visible')).toHaveAttribute('data-award-section', 'setup');
    await choose(page, 'reports');
    await page.getByRole('button', { name: 'Duplicate configuration', exact: true }).click();
    await page.getByLabel('New competition name (required)').fill('Copied competition');
    await page.getByRole('button', { name: 'Create draft copy', exact: true }).click();
    await expect(page.locator('[data-award-section]:visible')).toHaveAttribute('data-award-section', 'setup');
    await expect(page.getByLabel('Selected competition')).toContainText('Copied competition');
    await choose(page, 'applications');
    await page.getByRole('button', { name: 'New competition', exact: true }).click();
    await expect(page.locator('[data-award-section]:visible')).toHaveAttribute('data-award-section', 'setup');
    await page.getByLabel('Competition name').fill('New fixture competition');
    await page.getByRole('button', { name: 'Create draft', exact: true }).click();
    await expect(page.getByLabel('Selected competition')).toContainText('New fixture competition');
    await choose(page, 'judging');
    await page.getByRole('button', { name: 'New round', exact: true }).click();
    await page.getByLabel('Round name', { exact: true }).fill('Must not cross tenants');
    await page.evaluate(() => window.changeFixtureTenant());
    await expect(page.getByRole('heading', { name: 'Choose a competition', exact: true })).toBeVisible();
    await page.getByRole('navigation', { name: 'Competitions', exact: true }).getByRole('button').first().click();
    await expect(page.locator('[data-award-section]:visible')).toHaveAttribute('data-award-section', 'setup');
    await choose(page, 'judging');
    await expect(page.getByLabel('Round name', { exact: true })).toHaveCount(0);
    assert.ok(f.reads.some(read => read.tenant === 'tenant-two'));
  } finally { await f.close(); }
});

test('directory pagination remains available and clears selection', async () => {
  const f = await fixture({ paginated: true });
  try {
    await choose(f.page, 'judging');
    await f.page.getByRole('button', { name: 'Next page', exact: true }).click();
    await expect(f.page.getByRole('heading', { name: 'Choose a competition', exact: true })).toBeVisible();
    await f.page.getByRole('navigation', { name: 'Competitions', exact: true }).getByRole('button', { name: /Competition 50/ }).click();
    await expect(f.page.locator('[data-award-section]:visible')).toHaveAttribute('data-award-section', 'setup');
    assert.deepEqual(f.writes, []);
  } finally { await f.close(); }
});

test('native keyboard navigation focuses the heading in the actual portal scroll container', async () => {
  const f = await fixture(), { page } = f;
  try {
    const button = page.locator('button[aria-controls="award-section-applications"]');
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#award-section-heading-applications')).toBeFocused();
    await expect.poll(() => page.locator('#award-section-heading-applications').evaluate(el => {
      const main = document.querySelector('main'), rect = el.getBoundingClientRect();
      return main.scrollTop > 0 && rect.top >= 0 && rect.top < main.clientHeight;
    })).toBe(true);
    assert.equal(await page.evaluate(() => window.scrollY), 0);
    await button.focus(); await page.keyboard.press('Tab');
    await expect(page.locator('button[aria-controls="award-section-judging"]')).toBeFocused();
    await page.keyboard.press('Space');
    await expect(page.locator('#award-section-heading-judging')).toBeFocused();
    assert.deepEqual(f.writes, []);
  } finally { await f.close(); }
});

test('mobile section selector supports native keyboard selection without exposing desktop controls', async () => {
  const f = await fixture({ width: 390 }), { page } = f;
  try {
    const selector = page.getByLabel('Competition section', { exact: true });
    await expect(page.locator('.awards-section-nav__desktop')).toBeHidden();
    await selector.focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-award-section]:visible')).toHaveAttribute('data-award-section', 'applications');
    await expect(page.locator('#award-section-heading-applications')).toBeFocused();
    assert.deepEqual(f.writes, []);
  } finally { await f.close(); }
});

test('judging tab collapses advanced panels, tracks 100% weight live, and starts judging with optional note', async () => {
  const f = await fixture({ width: 1280 }), { page } = f;
  try {
    await choose(page, 'judging');
    await page.getByRole('button', { name: /Main judging round/ }).click();
    await expect(page.getByText('Scoring criteria', { exact: true })).toBeVisible();
    for (const label of [
      'Advanced: Reusable scoring templates',
      'Advanced: Appointed panel role policy',
      'Advanced: Post-start criteria revision',
    ]) {
      const open = await page.locator('summary').filter({ hasText: label }).evaluate(el => el.closest('details').open);
      assert.equal(open, false);
    }
    await expect(page.getByLabel('Unanswered optional scored criteria')).toHaveCount(0);
    await page.getByRole('button', { name: 'Add criterion', exact: true }).click();
    await page.getByLabel('Title', { exact: true }).fill('Quality');
    await page.getByLabel('Minimum', { exact: true }).fill('0');
    await page.getByLabel('Maximum', { exact: true }).fill('10');
    await page.getByLabel('Weight (%)', { exact: true }).fill('100');
    await expect(page.getByText('Total weight: 100% / 100% ✓', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Unanswered optional scored criteria')).toHaveCount(0);
    await page.getByLabel('Response required', { exact: true }).uncheck();
    await expect(page.getByLabel('Unanswered optional scored criteria')).toBeVisible();
    await page.getByLabel('Response required', { exact: true }).check();
    await expect(page.getByLabel('Unanswered optional scored criteria')).toHaveCount(0);
    await page.getByRole('button', { name: 'Save criteria', exact: true }).click();
    await expect(page.getByText('Criteria saved.', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Start judging', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Start judging', exact: true }).click();
    await expect(page.getByText('Judging started. Round settings and criteria are now locked.', { exact: true })).toBeVisible();
    const startWrite = f.writes.find(w => w.path === '/api/awards/rounds' && w.body.command === 'start');
    assert.equal(startWrite.body.payload.reason, 'Judging started');
  } finally { await f.close(); }
});

test('progress header shows current stage, navigates to next section, and Decisions auto-selects single round', async () => {
  const f = await fixture({ width: 1280, state: 'closed' }), { page } = f;
  try {
    const progress = page.getByLabel('Competition progress');
    await expect(progress).toBeVisible();
    await expect(progress.locator('[aria-current="step"]')).toHaveText('Closed');
    await progress.getByRole('button', { name: 'Go to Judging', exact: true }).click();
    await expect(page.locator('[data-award-section]:visible')).toHaveAttribute('data-award-section', 'judging');
    await choose(page, 'decisions');
    await expect(page.getByLabel('Assessment round', { exact: true })).toHaveValue('round-1');
    await expect(page.getByRole('button', { name: 'Generate shortlist preview', exact: true })).toBeVisible();
  } finally { await f.close(); }
});
