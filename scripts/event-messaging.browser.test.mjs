import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { build } from 'esbuild';
import { chromium, expect } from '@playwright/test';

// Actual page/components/hook/HTTP adapter, with synthetic HTTP and socket peers.
// This does not bypass application auth or send anything to a live tenant.
test('staff inbox: live updates preserve drafts/focus, safe retry, scope races, read visibility and narrow screens', { timeout: 60000 }, async () => {
  const css = execFileSync(process.execPath, [
    'node_modules/tailwindcss/lib/cli.js', '-i', 'client/src/index.css', '--minify',
    '--content', [
      './client/src/pages/EventsMessaging.jsx', './client/src/components/event-messaging/*.jsx',
      './client/src/components/events/EventCheckInEventPicker.jsx', './client/src/components/ui/*.jsx',
    ].join(','),
  ], { encoding: 'utf8', maxBuffer: 3e6, stdio: ['ignore', 'pipe', 'pipe'] });
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
      import React from 'react'; import {createRoot} from 'react-dom/client';
      import Page from './client/src/pages/EventsMessaging.jsx';
      createRoot(document.getElementById('root')).render(<Page/>);`,
    },
    bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic',
    alias: { '@': resolve('client/src') }, define: { 'process.env.NODE_ENV': '"test"' },
    plugins: [{ name: 'synthetic-socket', setup(p) {
      p.onResolve({ filter: /^@supabase\/supabase-js$/ }, () => ({ path: 'socket', namespace: 'fixture' }));
      p.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ loader: 'js', contents: `
        export function createClient() {
          return {
            realtime:{setAuth:async()=>{},disconnect:()=>{window.__disconnects=(window.__disconnects||0)+1}},
            removeChannel:async()=>{},removeAllChannels:async()=>{},
            channel(){let notify;return {on(_type,_scope,fn){notify=fn;return this},
              subscribe(fn){window.__emit=()=>notify({new:{thread_id:"ids-only"}});
                queueMicrotask(()=>fn("SUBSCRIBED"));return this}}}
          }
        }`,
      }));
    } }],
  });
  const EVENT = '81000000-0000-4000-8000-000000000001';
  const A = '82000000-0000-4000-8000-000000000001', B = '82000000-0000-4000-8000-000000000002';
  const model = {
    enabled: true, canStaff: true, reads: [], readThrough: {}, sendRequests: [], sent: new Map(),
    failNextSend: false, holdCatchup: false, releaseCatchup: null, catchupHeld: null,
    messages: { [A]: [], [B]: [] }, eventRequests: 0, threadIds: [A, B],
    names: { [A]: 'Ada Delegate', [B]: 'Ben Delegate' },
  };
  function append(thread, text, role = 'delegate', clientMessageId = randomUUID()) {
    const rows = model.messages[thread];
    const m = { id: randomUUID(), threadId: thread, sequence: rows.length + 1, text, clientMessageId,
      sender: { id: role === 'staff' ? 'tenant_user:fixture-staff' : `member:${thread}`,
        name: role === 'staff' ? 'Sam Responder' : thread === A ? 'Ada Delegate' : 'Ben Delegate', role },
      createdAt: new Date().toISOString() };
    rows.push(m);
    return m;
  }
  append(A, 'Where can I find the registration desk?');
  append(B, 'Your accessible entrance is ready.', 'staff');
  const thread = id => {
    const rows = model.messages[id], last = rows.at(-1);
    return { id, eventId: EVENT, eventType: 'simple',
      member: { id, name: model.names[id] || 'Synthetic Delegate' },
      lastSequence: last?.sequence || 0, lastMessageAt: last?.createdAt || null, lastMessage: last,
      needsReply: last?.sender.role === 'delegate', unread: (model.readThrough[id] || 0) < (last?.sequence || 0) };
  };
  const summary = () => ({ unansweredCount: model.threadIds.filter(id => thread(id).needsReply).length,
    unreadCount: model.threadIds.filter(id => thread(id).unread).length });
  const browser = await chromium.launch({ headless: true,
    executablePath: execFileSync('which', ['chromium'], { encoding: 'utf8' }).trim(), args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, timezoneId: 'UTC' });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url());
      if (req.isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><head><style>${css}</style></head><body class="bg-background text-foreground"><div id="root"></div></body></html>` });
      if (url.pathname !== '/api/event-messaging') return route.abort();
      const input = req.method() === 'POST' ? req.postDataJSON() : Object.fromEntries(url.searchParams);
      let data;
      switch (input.action) {
        case 'capabilities': data = { eventMessagingV1: model.enabled, canStaff: model.canStaff, canDelegate: true }; break;
        case 'events': {
          model.eventRequests++;
          const date = new Date().toISOString().slice(0, 10);
          data = [{ id: EVENT, type: 'simple', title: 'Synthetic Support Conference', start_date: `${date}T09:00:00Z`, end_date: `${date}T23:59:00Z`, location: 'Registration Hall' }];
          break;
        }
        case 'summary': data = summary(); break;
        case 'threads': {
          const filtered = model.threadIds.map(thread).filter(t => !input.search || t.member.name.toLowerCase().includes(input.search.toLowerCase()));
          const offset = input.cursor ? Number(input.cursor.split(':')[1]) : 0;
          data = { threads: filtered.slice(offset, offset + 50),
            nextCursor: offset + 50 < filtered.length ? `offset:${offset + 50}` : null, summary: summary() };
          break;
        }
        case 'messages': {
          const rows = model.messages[input.threadId] || [];
          const after = input.afterSequence == null ? null : Number(input.afterSequence);
          const before = input.cursor ? Number(input.cursor.split(':')[1]) : Infinity;
          const selected = after === null ? rows.filter(m => m.sequence < before).slice(-50) : rows.filter(m => m.sequence > after).slice(0, 50);
          data = { thread: thread(input.threadId), messages: [...selected],
            nextCursor: after === null && selected[0]?.sequence > 1 ? `before:${selected[0].sequence}` : null,
            nextAfterSequence: after !== null && selected.at(-1)?.sequence < rows.length ? selected.at(-1).sequence : null };
          if (model.holdCatchup && input.threadId === A && after !== null) {
            model.holdCatchup = false;
            await new Promise(done => { model.releaseCatchup = done; model.catchupHeld?.(); });
          }
          break;
        }
        case 'read':
          assert.equal(input.eventId, EVENT, 'read markers require the complete event scope');
          assert.equal(input.eventType, 'simple');
          model.reads.push(input);
          model.readThrough[input.threadId] = Math.max(model.readThrough[input.threadId] || 0, input.throughSequence);
          data = { readThrough: model.readThrough[input.threadId] }; break;
        case 'send': {
          model.sendRequests.push(input);
          let m = model.sent.get(input.clientMessageId);
          if (!m) {
            m = append(input.threadId, input.text, 'staff', input.clientMessageId);
            model.sent.set(input.clientMessageId, m);
          }
          if (model.failNextSend) {
            model.failNextSend = false;
            return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Synthetic acknowledgement loss' }) });
          }
          data = { message: m, threadId: input.threadId, replayed: true }; break;
        }
        case 'realtime-token':
          data = { supabaseUrl: 'https://socket.example.invalid', apiKey: 'synthetic-public',
            accessToken: 'synthetic-token', expiresAt: new Date(Date.now() + 300000).toISOString(), refreshAfterSeconds: 210,
            subscription: { schema: 'public', table: 'event_messaging_signal', event: 'INSERT', filter: `event_id=eq.${EVENT}` } }; break;
        default: return route.fulfill({ status: 400, body: '{}' });
      }
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data }) });
    });
    const mount = async () => {
      await page.goto('https://event-messaging.fixture.invalid/');
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
    };
    await mount();
    await expect(page.getByRole('heading', { name: 'Today’s Events' })).toBeVisible();
    await page.getByTestId(`button-today-event-${EVENT}`).click();
    await expect(page.getByRole('button', { name: /Back to Event List/ })).toBeVisible();
    await expect(page.getByTestId('event-picker')).toHaveCount(0);
    await page.getByRole('button', { name: /Ada Delegate/ }).click();
    await expect(page.getByText('Where can I find the registration desk?', { exact: true }).last()).toBeVisible();
    await expect.poll(() => model.readThrough[A]).toBe(1);
    assert.equal(summary().unansweredCount, 1, 'reading is not a reply');
    const reply = page.getByRole('textbox', { name: 'Reply to delegate' });
    await reply.fill('  Draft kept during live updates  ');
    const search = page.getByRole('textbox', { name: 'Search members' });
    await search.fill('Ada');
    await search.focus();
    const newText = 'I have arrived. Which desk should I use?';
    append(A, newText);
    await page.evaluate(() => window.__emit());
    await expect(page.locator('[data-event-message-scroll]').getByText(newText, { exact: true })).toBeVisible();
    await expect(search).toHaveValue('Ada');
    await expect(search).toBeFocused();
    await expect(reply).toHaveValue('  Draft kept during live updates  ');
    await expect.poll(() => model.readThrough[A]).toBe(2);

    // A persisted send with a lost acknowledgement must reuse its UUID on retry.
    model.failNextSend = true;
    await page.getByRole('button', { name: 'Send reply', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Retry sending message', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: /Back to Event List/ }).click();
    await page.getByTestId(`button-today-event-${EVENT}`).click();
    await page.getByRole('button', { name: /Ada Delegate/ }).click();
    await expect(page.getByRole('button', { name: 'Retry sending message', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: 'Retry sending message', exact: true }).click();
    await expect(reply).toHaveValue('');
    assert.equal(model.sendRequests.length, 2);
    assert.equal(model.sendRequests[0].clientMessageId, model.sendRequests[1].clientMessageId);
    assert.equal(model.messages[A].filter(m => m.text === 'Draft kept during live updates').length, 1);
    await expect(page.locator('[data-event-message-scroll]').getByText('Sam Responder', { exact: true })).toBeVisible();

    // A late catch-up for another thread must never merge into the active one.
    await search.fill('');
    await expect(page.getByRole('button', { name: /Ben Delegate/ })).toBeVisible();
    const lateText = 'Late Ada refresh must stay in Ada';
    append(A, lateText);
    const held = new Promise((done, reject) => {
      const timer = setTimeout(() => reject(new Error('Catch-up did not start')), 5000);
      model.catchupHeld = () => { clearTimeout(timer); done(); };
    });
    model.holdCatchup = true;
    await page.evaluate(() => window.__emit());
    await held;
    await page.getByRole('button', { name: /Ben Delegate/ }).click();
    await expect(page.locator('[data-event-message-scroll]').getByText('Your accessible entrance is ready.', { exact: true })).toBeVisible();
    model.releaseCatchup();
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    await expect(page.locator('[data-event-message-scroll]').getByText(lateText, { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: /Ada Delegate/ }).click();
    await expect(page.locator('[data-event-message-scroll]').getByText(lateText, { exact: true })).toBeVisible();
    await mkdir('generated-artifacts', { recursive: true });
    await page.screenshot({ path: 'generated-artifacts/event-messaging-desktop.png' });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(reply).toBeVisible();
    await page.getByRole('button', { name: 'Back to conversations', exact: true }).click();
    await expect(page.getByRole('button', { name: /Ada Delegate/ })).toBeVisible();
    await page.getByRole('button', { name: /Ada Delegate/ }).click();
    await expect(reply).toBeVisible();
    await page.screenshot({ path: 'generated-artifacts/event-messaging-narrow.png' });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    for (let i = 0; i < 65; i++) append(A, `Transcript row ${i}`, 'staff');
    await page.evaluate(() => window.__emit());
    await expect.poll(() => model.readThrough[A]).toBe(model.messages[A].length);
    await page.locator('[data-event-message-scroll]').evaluate(node => { node.scrollTop = 0; node.dispatchEvent(new Event('scroll')); });
    await expect(page.getByRole('button', { name: 'Latest messages', exact: true })).toBeVisible();
    const unseen = append(A, 'Do not mark this read while the reader is looking at older messages.');
    await page.evaluate(() => window.__emit());
    await expect(page.locator('[data-event-message-scroll]').getByText(unseen.text, { exact: true })).toBeAttached();
    await page.waitForTimeout(450); // Beyond the intentional 300ms read-marker debounce.
    assert.ok(model.readThrough[A] < unseen.sequence);
    await page.getByRole('button', { name: 'Latest messages', exact: true }).click();
    await expect.poll(() => model.readThrough[A]).toBe(unseen.sequence);
    append(A, '<img src=x onerror="window.__unsafe=true">');
    await page.evaluate(() => window.__emit());
    await expect(page.locator('[data-event-message-scroll]').getByText('<img src=x onerror="window.__unsafe=true">', { exact: true })).toBeAttached();
    assert.equal(await page.evaluate(() => window.__unsafe), undefined);
    assert.equal(await page.locator('[data-event-message-scroll] img').count(), 0);
    const long = append(A, 'A'.repeat(1500));
    await page.evaluate(() => window.__emit());
    await expect(page.locator('[data-event-message-scroll]').getByText(long.text, { exact: true })).toBeAttached();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.setViewportSize({ width: 1280, height: 900 });
    for (let i = 0; i < 51; i++) {
      const id = randomUUID();
      model.threadIds.push(id); model.names[id] = `Synthetic delegate ${i}`;
      model.messages[id] = []; append(id, `Additional conversation ${i}`);
    }
    await page.evaluate(() => window.__emit());
    await page.getByRole('button', { name: 'Load more conversations', exact: true }).click();
    await expect(page.getByText('53 conversations', { exact: true })).toBeVisible();
    const refreshedTail = page.waitForResponse(r => r.url().includes('action=threads') && r.url().includes('cursor='));
    await page.evaluate(() => window.__emit());
    await refreshedTail;
    await expect(page.getByText('53 conversations', { exact: true })).toBeVisible();
    const beforeDisconnect = await page.evaluate(() => window.__disconnects || 0);
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    assert.ok(await page.evaluate(n => (window.__disconnects || 0) > n, beforeDisconnect));
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(page.getByText('Live updates', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: /Back to Event List/ }).click();
    await expect(page.getByTestId('event-picker')).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Reply to delegate' })).toHaveCount(0);

    model.enabled = false;
    await mount();
    await expect(page.getByText('Messaging is not available yet', { exact: true })).toBeVisible();
    model.enabled = true; model.canStaff = false;
    const oldEventRequests = model.eventRequests;
    await mount();
    await expect(page.getByText('Staff access required', { exact: true })).toBeVisible();
    assert.equal(model.eventRequests, oldEventRequests);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
