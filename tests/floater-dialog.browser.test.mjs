// Real management page, Radix portals/scroll lock and current application CSS.
// Only auth/data boundaries are replaced; no tenant or provider is contacted.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';

let browser, server, origin;
before(async () => {
  const output = await build({
    stdin: {
      contents: `
        import React from 'react'; import {createRoot} from 'react-dom/client';
        import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
        import {Toaster} from 'sonner';
        import FloaterManagement from './client/src/pages/FloaterManagement.jsx';
        const client = new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});
        createRoot(document.getElementById('root')).render(
          <QueryClientProvider client={client}><FloaterManagement/><Toaster/></QueryClientProvider>);
      `,
      resolveDir: process.cwd(), loader: 'jsx',
    },
    bundle: true, write: false, format: 'iife', jsx: 'automatic',
    alias: { '@': `${process.cwd()}/client/src` },
    define: { 'process.env.NODE_ENV': '"test"' },
    plugins: [{
      name: 'isolated-floater-data',
      setup(builder) {
        const stubs = {
          useMemberAccess: `export const useMemberAccess=()=>({isAdmin:true,isFeatureExcluded:()=>false,isAccessReady:true,authResolved:true,sessionValidated:true});`,
          base44Client: `
            const request=async(path,method='GET',data)=>{const r=await fetch(path,{method,headers:{'Content-Type':'application/json'},...(data?{body:JSON.stringify(data)}:{})});if(!r.ok)throw Error('Fixture API failure');return r.json()};
            export const base44={entities:{
              Floater:{list:()=>request('/api/floaters'),create:data=>request('/api/floaters','POST',data),update:(id,data)=>request('/api/floaters/'+id,'PUT',data)},
              Form:{list:()=>request('/api/forms')}
            },integrations:{Core:{UploadFile:()=>request('/api/upload','POST',{})}}};`,
          publicClient: `export const publicClient={listMicrosites:async()=>{const r=await fetch('/api/microsites');return r.json()}};`,
          planQuotaError: `export const showUploadErrorToast=()=>{throw Error('Unexpected upload error')};`,
          utils: `export const createPageUrl=name=>'/'+name;`,
        };
        builder.onResolve({ filter: /^@\/(?:hooks\/useMemberAccess|api\/base44Client|api\/publicClient|lib\/planQuotaError|utils)$/ }, args => ({
          path: args.path.split('/').at(-1), namespace: 'floater-fixture',
        }));
        builder.onLoad({ filter: /.*/, namespace: 'floater-fixture' }, args => ({ contents: stubs[args.path] }));
      },
    }],
  });
  const css = execFileSync('node', ['node_modules/tailwindcss/lib/cli.js', '-i', 'client/src/index.css'], { maxBuffer: 10 * 1024 * 1024 });
  server = createServer((req, res) => {
    if (req.url === '/fixture.js') { res.setHeader('Content-Type', 'text/javascript'); return res.end(output.outputFiles[0].text); }
    if (req.url === '/fixture.css') { res.setHeader('Content-Type', 'text/css'); return res.end(css); }
    if (req.url.startsWith('/api/')) { res.writeHead(500); return res.end('Unexpected unmocked request'); }
    res.setHeader('Content-Type', 'text/html');
    res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><div style="height:3000px">Background page</div><script src="/fixture.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
    || execFileSync('which', ['chromium'], { encoding: 'utf8' }).trim();
  browser = await chromium.launch({ headless: true, executablePath });
});
after(async () => {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
});

const image = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="80" height="80"%3E%3Crect width="80" height="80" fill="blue"/%3E%3C/svg%3E';
const sites = Array.from({ length: 35 }, (_, i) => ({
  id: `site-${i}`, name: i === 0 ? 'Primary microsite' : `Site ${i} with a very long unbroken label ${'x'.repeat(70)}`, path_prefix: `site-${i}`,
}));
const existing = {
  id: 'existing', name: 'Existing floater', description: 'Keep this description',
  image_url: image, action_type: 'url', redirect_url: 'https://example.invalid/kept',
  window_target: 'popup', popup_width: 720, popup_height: 480,
  offset_x: 0, offset_y: 15, width: 90, height: 100,
  show_background: false, is_active: false, display_order: 3,
  site_targets: { main_site: true, microsite_ids: sites.map(site => site.id) },
};
async function inViewport(locator) {
  const box = await locator.boundingBox();
  assert.ok(box, 'Control is rendered');
  const viewport = locator.page().viewportSize();
  assert.ok(box.x >= -1 && box.y >= -1 && box.x + box.width <= viewport.width + 1 && box.y + box.height <= viewport.height + 1,
    `Control fits viewport: ${JSON.stringify(box)}`);
}
async function choose(page, trigger, option) {
  await trigger.click();
  await page.getByRole('option', { name: option, exact: true }).click();
}
async function touchSwipe(page, locator) {
  const box = await locator.boundingBox();
  const x = box.x + box.width / 2;
  const startY = box.y + box.height * 0.8;
  const client = await page.context().newCDPSession(page);
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: startY }] });
  for (let i = 1; i <= 8; i++) {
    await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: startY - box.height * 0.6 * i / 8 }] });
    await page.waitForTimeout(20);
  }
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await client.detach();
}

for (const viewport of [{ width: 1024, height: 480 }, { width: 360, height: 560 }, { width: 667, height: 375 }]) {
  for (const edit of [false, true]) {
    test(`${edit ? 'edit' : 'create'} floater scroll and actions at ${viewport.width}x${viewport.height}`, async () => {
      const page = await browser.newPage({ viewport, hasTouch: true, isMobile: viewport.width < 800 });
      const writes = [], unexpected = [], errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/*', async route => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin !== origin) { unexpected.push(request.url()); return route.abort(); }
        const method = request.method(), path = url.pathname;
        const json = body => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
        if (path === '/api/floaters' && method === 'GET') return json([existing]);
        if (path === '/api/forms' && method === 'GET') return json([{ id: 'form', name: 'Contact form', slug: 'contact' }]);
        if (path === '/api/microsites' && method === 'GET') return json({ microsites: sites });
        if (path === '/api/upload' && method === 'POST') return json({ file_url: image });
        if ((path === '/api/floaters' && method === 'POST') || (path === '/api/floaters/existing' && method === 'PUT')) {
          writes.push({ path, method, data: request.postDataJSON() });
          return json({ id: edit ? 'existing' : 'new', ...request.postDataJSON() });
        }
        if (path.startsWith('/api/') || method !== 'GET') { unexpected.push(`${method} ${path}`); return route.abort(); }
        return route.continue();
      });
      try {
        await page.goto(origin);
        const opener = page.getByRole('button', { name: edit ? 'Edit' : 'Create Floater', exact: true });
        await opener.click();
        const backgroundScroll = await page.evaluate(() => window.scrollY);
        const dialog = page.getByRole('dialog', { name: `${edit ? 'Edit' : 'Create'} Floater` });
        await dialog.waitFor();
        await dialog.evaluate(async el => { await Promise.all(el.getAnimations({ subtree: true }).map(a => a.finished.catch(() => {}))); });
        const settings = dialog.getByRole('region', { name: 'Floater settings' });
        const save = dialog.getByRole('button', { name: `${edit ? 'Update' : 'Create'} Floater`, exact: true });
        const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true });
        const close = dialog.getByRole('button', { name: 'Close', exact: true });
        const header = dialog.getByRole('heading');
        for (const control of [dialog, header, close, cancel, save]) await inViewport(control);
        const headerBefore = await header.boundingBox();
        assert.equal(await page.locator('body').getAttribute('data-scroll-locked'), '1');
        const metrics = await settings.evaluate(el => ({
          height: el.clientHeight, scrollHeight: el.scrollHeight, overflow: getComputedStyle(el).overflowY,
        }));
        assert.ok(metrics.scrollHeight > metrics.height);
        assert.equal(metrics.overflow, 'auto');
        const nameBefore = await dialog.locator('#name').boundingBox();
        const area = await settings.boundingBox();
        await page.mouse.move(area.x + area.width - 10, area.y + area.height / 2);
        await page.mouse.wheel(0, 500);
        await page.waitForFunction(() => document.querySelector('[aria-label="Floater settings"]').scrollTop > 100);
        assert.ok((await dialog.locator('#name').boundingBox()).y < nameBefore.y - 100);
        await inViewport(save);
        assert.deepEqual(await header.boundingBox(), headerBefore);
        assert.equal(await page.evaluate(() => window.scrollY), backgroundScroll);
        await settings.evaluate(el => { el.scrollTop = 0; });
        await touchSwipe(page, settings);
        await page.waitForFunction(() => document.querySelector('[aria-label="Floater settings"]').scrollTop > 20);
        await page.waitForTimeout(700); // Let native touch momentum settle.

        if (!edit) {
          await save.click();
          await page.getByText('Please fill in name and image', { exact: true }).waitFor();
          assert.equal(writes.length, 0);
          await dialog.locator('#name').fill('New test floater');
          await dialog.locator('#image-upload').setInputFiles({ name: 'widget.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') });
          await dialog.getByAltText('Floater', { exact: true }).waitFor();
        } else {
          assert.equal(await dialog.locator('#name').inputValue(), existing.name);
          assert.equal(await dialog.locator('#offset_x').inputValue(), '0');
          assert.equal(await dialog.locator('#show_background').getAttribute('aria-checked'), 'false');
        }
        await choose(page, dialog.locator('#action-type'), 'Open Form');
        await choose(page, dialog.locator('#form-slug'), 'Contact form');
        await choose(page, dialog.locator('#action-type'), 'Navigate to URL');
        await choose(page, dialog.locator('#window-target'), 'Popup Window');
        await dialog.locator('#popup-width').fill('740');
        if (!edit) await dialog.locator('#redirect-url').fill('https://example.invalid/new');
        await choose(page, dialog.locator('#action-type'), 'Call Webhook');
        await dialog.locator('#webhook-url').fill('https://example.invalid/hook');
        await choose(page, dialog.locator('#action-type'), 'Navigate to URL');
        assert.equal(await dialog.locator('#popup-width').inputValue(), '740');
        // Traverse the entire long target list using genuine keyboard navigation.
        await dialog.locator('#name').focus();
        let reachedActive = false;
        for (let i = 0; i < 90; i++) {
          await page.keyboard.press('Tab');
          const focus = await page.evaluate(() => ({ id: document.activeElement.id, inDialog: !!document.activeElement.closest('[role="dialog"]') }));
          assert.ok(focus.inDialog, 'Focus remains trapped in the editor');
          if (focus.id === 'is_active') { reachedActive = true; break; }
        }
        assert.ok(reachedActive, 'Keyboard can reach settings after all site targets');
        await inViewport(dialog.locator('#is_active'));
        await page.keyboard.press('Tab');
        assert.equal(await cancel.evaluate(el => el === document.activeElement), true);
        await inViewport(cancel);
        await settings.evaluate(el => {
          if (el.scrollWidth > el.clientWidth + 1) throw Error('Horizontal overflow in settings');
        });
        for (const control of [header, close, cancel, save]) await inViewport(control);
        await page.screenshot({ path: `/tmp/floater-${edit ? 'edit' : 'create'}-${viewport.width}.png` });
        await save.click();
        await dialog.waitFor({ state: 'hidden' });
        assert.equal(writes.length, 1);
        assert.equal(writes[0].method, edit ? 'PUT' : 'POST');
        assert.equal(writes[0].path, edit ? '/api/floaters/existing' : '/api/floaters');
        const saved = writes[0].data;
        assert.equal(saved.name, edit ? existing.name : 'New test floater');
        assert.equal(saved.description, edit ? existing.description : '');
        assert.equal(saved.popup_width, 740);
        assert.equal(saved.form_slug, 'contact');
        assert.equal(saved.webhook_url, 'https://example.invalid/hook');
        assert.equal(saved.redirect_url, edit ? existing.redirect_url : 'https://example.invalid/new');
        assert.equal(saved.site_targets.microsite_ids.length, sites.length);
        if (edit) {
          assert.equal(saved.offset_x, 0);
          assert.equal(saved.show_background, false);
          assert.equal(saved.is_active, false);
        }
        await opener.click();
        await dialog.locator('#name').fill('Discard this change');
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        await dialog.waitFor({ state: 'hidden' });
        assert.equal(writes.length, 1, 'Cancel does not save');
        await opener.click();
        assert.equal(await dialog.locator('#name').inputValue(), edit ? existing.name : '');
        await dialog.getByRole('button', { name: 'Close', exact: true }).click();
        await dialog.waitFor({ state: 'hidden' });
        assert.equal(writes.length, 1);
        // The separate confirmation dialog retains its original behavior.
        await page.getByRole('button', { name: '', exact: true }).click();
        const confirmation = page.getByRole('alertdialog', { name: 'Are you sure?' });
        await confirmation.waitFor();
        await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click();
        await confirmation.waitFor({ state: 'hidden' });
        assert.equal(writes.length, 1);
        assert.deepEqual(unexpected, []);
        assert.deepEqual(errors, []);
      } finally { await page.close(); }
    });
  }
}
