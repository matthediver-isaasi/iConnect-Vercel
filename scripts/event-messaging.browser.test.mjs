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
  const EVENT2 = '81000000-0000-4000-8000-000000000002';
  const A = '82000000-0000-4000-8000-000000000001', B = '82000000-0000-4000-8000-000000000002';
  const model = {
    enabled: true, endChatV1: true, canStaff: true, reads: [], readThrough: {}, sendRequests: [], sent: new Map(),
    endRequests: [], ended: new Map(), endKeys: new Map(), failNextEnd: false, staleNextEnd: false,
    failNextSend: false, holdCatchup: false, releaseCatchup: null, catchupHeld: null,
    answers: { [EVENT]: [{ id: 'answer-directions', text: 'The registration desk is beside the main entrance.', createdBy: { name: 'Riley Chen' }, createdAt: new Date().toISOString() }], [EVENT2]: [] },
    answerRequests: [], failNextAnswerSave: false, failSavedAnswerList: false,
    messages: { [A]: [], [B]: [] }, eventRequests: 0, threadIds: [A, B],
    names: { [A]: 'Ada Delegate', [B]: 'Ben Delegate' },
  };
  function append(thread, text, role = 'delegate', clientMessageId = randomUUID()) {
    const rows = model.messages[thread];
    const m = { id: randomUUID(), threadId: thread, sequence: rows.length + 1, text, clientMessageId,
       sender: { id: role === 'staff' ? 'tenant_user:fixture-staff' : `member:${thread}`,
         name: role === 'staff' ? 'Sam Responder' : thread === A ? 'Ada Delegate' : 'Ben Delegate', role,
         ...(role === 'staff' ? { avatarUrl: '/__avatar/broken.png' } : thread === A ? { avatarUrl: '/__avatar/actual.png' } : {}) },
      createdAt: new Date().toISOString() };
    rows.push(m);
    return m;
  }
  append(A, 'Where can I find the registration desk?');
  append(B, 'Can I collect my badge before lunch?');
  append(B, 'Your accessible entrance is ready.', 'staff');
  const thread = id => {
    const rows = model.messages[id], last = rows.at(-1);
    const resolution = model.ended.get(id) || null;
    return { id, eventId: EVENT, eventType: 'simple',
       member: { id, name: model.names[id] || 'Synthetic Delegate',
         ...(id === A ? { avatarUrl: '/__avatar/actual.png' } : id === B ? { avatarUrl: '/__avatar/broken.png' } : {}) },
      lastSequence: last?.sequence || 0, lastMessageAt: last?.createdAt || null, lastMessage: last,
       needsReply: last?.sender.role === 'delegate' && (!resolution || resolution.throughSequence < last.sequence),
       resolution: resolution && resolution.throughSequence >= (last?.sequence || 0) ? resolution : null,
       unread: (model.readThrough[id] || 0) < (last?.sequence || 0) };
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
      if (url.pathname === '/__avatar/actual.png') return route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/XioAAAAASUVORK5CYII=', 'base64') });
      if (url.pathname === '/__avatar/broken.png') return route.fulfill({ status: 404, contentType: 'text/plain', body: 'synthetic missing avatar' });
      if (url.pathname !== '/api/event-messaging') return route.abort();
      const input = req.method() === 'POST' ? req.postDataJSON() : Object.fromEntries(url.searchParams);
      let data;
      switch (input.action) {
         case 'capabilities': data = { eventMessagingV1: model.enabled, endChatV1: model.endChatV1, canStaff: model.canStaff, canDelegate: true }; break;
        case 'events': {
          model.eventRequests++;
          const date = new Date().toISOString().slice(0, 10);
          data = [
            { id: EVENT, type: 'simple', title: 'Synthetic Support Conference', start_date: `${date}T09:00:00Z`, end_date: `${date}T23:59:00Z`, location: 'Registration Hall' },
            { id: EVENT2, type: 'simple', title: 'Second Support Conference', start_date: `${date}T09:00:00Z`, end_date: `${date}T23:59:00Z`, location: 'North Hall' },
          ];
          break;
        }
        case 'saved-answers': {
          if (model.failSavedAnswerList) return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Saved answers migration unavailable' }) });
          data = { answers: model.answers[input.eventId] || [] }; break;
        }
        case 'save-answer': {
          assert.equal(input.view, 'staff');
          assert.equal(input.eventType, 'simple');
          model.answerRequests.push(input);
          let answer = (model.answers[input.eventId] || []).find(item => item.id === input.clientAnswerId);
          if (!answer) {
            answer = { id: input.clientAnswerId, text: input.text, createdBy: { name: 'Sam Responder' }, createdAt: new Date().toISOString() };
            model.answers[input.eventId] = [...(model.answers[input.eventId] || []), answer];
          }
          if (model.failNextAnswerSave) {
            model.failNextAnswerSave = false;
            return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Synthetic answer acknowledgement loss' }) });
          }
          data = { answer, replayed: false }; break;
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
        case 'end-chat': {
          assert.equal(input.view, 'staff');
          model.endRequests.push(input);
          const current = thread(input.threadId);
          if (model.staleNextEnd) {
            model.staleNextEnd = false;
            append(input.threadId, 'A newer delegate message arrived during closure.', 'delegate');
            return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'Chat changed', code: 'EVENT_MESSAGING_CHAT_CHANGED' }) });
          }
          if (model.failNextEnd) {
            model.failNextEnd = false;
            return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Synthetic closure failure' }) });
          }
          if (Number(input.throughSequence) !== Number(current.lastSequence) || current.lastMessage?.sender.role !== 'delegate') {
            return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'Chat changed', code: 'EVENT_MESSAGING_CHAT_CHANGED' }) });
          }
          const key = `${input.threadId}:${input.throughSequence}`;
          let resolution = model.endKeys.get(key);
          const replayed = !!resolution;
          if (!resolution) {
            resolution = { throughSequence: input.throughSequence, endedAt: new Date().toISOString(), endedBy: { id: 'tenant_user:fixture-staff', name: 'Sam Responder' } };
            model.endKeys.set(key, resolution);
            model.ended.set(input.threadId, resolution);
          }
          data = { thread: { ...thread(input.threadId), needsReply: false, resolution }, ended: true, replayed };
          break;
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
    const answerPanel = page.getByRole('complementary', { name: 'Saved answers' });
    await expect(answerPanel.getByText('The registration desk is beside the main entrance.', { exact: true })).toBeVisible();
    await expect(answerPanel.getByText('Riley Chen')).toBeVisible();
    await expect(answerPanel.getByRole('button', { name: 'Insert', exact: true }).first()).toBeDisabled();
    await page.getByRole('button', { name: /Ada Delegate/ }).click();
    await expect(page.getByText('Where can I find the registration desk?', { exact: true }).last()).toBeVisible();
    const attendeeRow = page.locator('[data-message-side="attendee"]').filter({ hasText: 'Where can I find the registration desk?' });
    await expect(attendeeRow.getByTestId('event-message-avatar').locator('img')).toBeVisible();
    await expect.poll(() => attendeeRow.getByTestId('event-message-avatar').locator('img').evaluate(img => img.naturalWidth)).toBe(1);
    const attendeeAvatarBox = await attendeeRow.getByTestId('event-message-avatar').boundingBox();
    const attendeeBubbleBox = await attendeeRow.getByTestId('event-message-bubble').boundingBox();
    assert.ok(attendeeAvatarBox.x < attendeeBubbleBox.x, 'attendee avatar stays left of its bubble');
    await expect(attendeeRow.getByTestId('event-message-avatar').locator('img')).toHaveAttribute('referrerpolicy', 'no-referrer');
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

    // Shared answer retry reuses its id, insertion only edits the draft, and sending remains staff-attributed.
    model.failNextAnswerSave = true;
    await answerPanel.getByLabel('Add an answer').fill('For step-free access, use the west entrance.');
    await answerPanel.getByRole('button', { name: 'Save answer' }).click();
    await expect(answerPanel.getByRole('alert')).toContainText('preserved');
    const failedSaveId = model.answerRequests.at(-1).clientAnswerId;
    await answerPanel.getByRole('button', { name: 'Save answer' }).click();
    await expect(answerPanel.getByText('For step-free access, use the west entrance.', { exact: true })).toBeVisible();
    assert.equal(model.answerRequests.at(-1).clientAnswerId, failedSaveId, 'answer save retry reuses its id');
    await answerPanel.locator('article').filter({ hasText: 'For step-free access, use the west entrance.' }).getByRole('button', { name: 'Insert', exact: true }).click();
    await expect(reply).toHaveValue('  Draft kept during live updates  \nFor step-free access, use the west entrance.');
    const staffReply = 'Draft kept during live updates  \nFor step-free access, use the west entrance.';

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
    assert.equal(model.messages[A].filter(m => m.text === staffReply).length, 1);
    assert.equal(model.messages[A].find(m => m.text === staffReply)?.sender.role, 'staff');
    assert.equal(model.messages[A].find(m => m.text === staffReply)?.sender.name, 'Sam Responder');
    await expect(page.locator('[data-event-message-scroll]').getByText('Sam Responder', { exact: true })).toBeVisible();
    const staffRow = page.locator('[data-message-side="staff"]').filter({ hasText: staffReply });
    await expect(staffRow.getByTestId('event-message-avatar')).toContainText('SR');
    const staffAvatarBox = await staffRow.getByTestId('event-message-avatar').boundingBox();
    const staffBubbleBox = await staffRow.getByTestId('event-message-bubble').boundingBox();
    assert.ok(staffAvatarBox.x > staffBubbleBox.x, 'staff avatar stays right of its bubble');
    await expect(staffRow.getByTestId('event-message-avatar').locator('img')).toHaveCount(0);

    // End chat is metadata-only: it closes Needs reply, keeps the draft, and never creates a staff message.
    const closeQuestion = append(A, 'Please confirm my registration details.');
    await page.evaluate(() => window.__emit());
    await expect(page.locator('[data-event-message-scroll]').getByText(closeQuestion.text, { exact: true })).toBeVisible();
    await expect.poll(() => model.readThrough[A]).toBe(closeQuestion.sequence);
    await reply.fill('Keep this unsent note exactly as written.');
    const sentBeforeClosure = model.messages[A].length;
    model.failNextEnd = true;
    await page.getByRole('button', { name: 'End chat', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Your draft is preserved');
    await expect(reply).toHaveValue('Keep this unsent note exactly as written.');
    assert.equal(summary().unansweredCount, 1, 'failed closure leaves Needs reply unchanged');
    assert.equal(model.messages[A].length, sentBeforeClosure, 'closure never creates a chat message');

    // A stale sequence is a review-and-retry conflict, never an automatic close of the unseen message.
    model.staleNextEnd = true;
    await page.getByRole('button', { name: 'End chat', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('A new message arrived');
    const racedMessage = model.messages[A].at(-1);
    await expect(page.locator('[data-event-message-scroll]').getByText(racedMessage.text, { exact: true })).toBeVisible();
    assert.equal(summary().unansweredCount, 1);
    assert.equal(model.ended.has(A), false, 'stale closure did not end the newer delegate message');
    await expect.poll(() => model.readThrough[A]).toBe(racedMessage.sequence);
    await page.getByRole('button', { name: 'End chat', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Ended', exact: true })).toBeVisible();
    await expect(page.getByText('Chat ended by Sam Responder', { exact: true })).toBeVisible();
    await expect(reply).toHaveValue('Keep this unsent note exactly as written.');
    assert.equal(summary().unansweredCount, 0, 'successful closure is reflected in authoritative needs-reply count');
    assert.equal(model.messages[A].length, sentBeforeClosure + 1, 'only the racing delegate message was appended after the baseline');
    assert.equal(model.ended.get(A).endedBy.name, 'Sam Responder');
    await page.screenshot({ path: 'generated-artifacts/event-messaging-ended.png' });

    const reopened = append(A, 'One more question reopens this conversation.');
    await page.evaluate(() => window.__emit());
    await expect(page.locator('[data-event-message-scroll]').getByText(reopened.text, { exact: true })).toBeVisible();
    await expect.poll(() => summary().unansweredCount).toBe(1);
    await page.locator('[data-event-message-scroll]').evaluate(node => { node.scrollTop = node.scrollHeight; node.dispatchEvent(new Event('scroll')); });
    await expect.poll(() => model.readThrough[A]).toBe(reopened.sequence);
    await expect(page.getByRole('button', { name: 'End chat', exact: true })).toBeEnabled();
    assert.equal(thread(A).resolution, null, 'new delegate activity clears the prior resolution');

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
    const missingAvatarRow = page.locator('[data-message-side="attendee"]').filter({ hasText: 'Can I collect my badge before lunch?' });
    await expect(missingAvatarRow.getByTestId('event-message-avatar')).toContainText('BD');
    await expect(missingAvatarRow.getByTestId('event-message-avatar').locator('img')).toHaveCount(0);
    await expect(page.locator('[data-message-side="staff"]').getByTestId('event-message-avatar')).toContainText('SR');
    await expect(page.locator('header').getByTestId('event-message-avatar')).toContainText('BD');
    model.releaseCatchup();
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    await expect(page.locator('[data-event-message-scroll]').getByText(lateText, { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: /Ada Delegate/ }).click();
    await expect(page.locator('[data-event-message-scroll]').getByText(lateText, { exact: true })).toBeVisible();
    await mkdir('generated-artifacts', { recursive: true });
    await page.screenshot({ path: 'generated-artifacts/event-messaging-desktop.png' });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(reply).toBeVisible();
    const mobileEndChat = page.getByRole('button', { name: 'End chat', exact: true });
    await expect(mobileEndChat).toBeVisible();
    assert.ok((await mobileEndChat.boundingBox()).x >= 0, 'End chat remains usable at narrow width');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.getByRole('button', { name: 'Answers', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Saved answers' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Saved answers' })).toHaveCount(0);
    await expect(reply).toBeVisible();
    await page.getByRole('button', { name: 'Back to conversations', exact: true }).click();
    await expect(page.getByRole('button', { name: /Ada Delegate/ })).toBeVisible();
    await page.getByRole('button', { name: /Ada Delegate/ }).click();
    await expect(reply).toBeVisible();
    const mobileAttendee = page.locator('[data-message-side="attendee"]').filter({ hasText: 'Where can I find the registration desk?' });
    const mobileAttendeeAvatar = await mobileAttendee.getByTestId('event-message-avatar').boundingBox();
    const mobileAttendeeBubble = await mobileAttendee.getByTestId('event-message-bubble').boundingBox();
    assert.ok(mobileAttendeeAvatar.x < mobileAttendeeBubble.x, 'attendee avatar remains left of bubble on mobile');
    const mobileStaff = page.locator('[data-message-side="staff"]').filter({ hasText: staffReply });
    const mobileStaffAvatar = await mobileStaff.getByTestId('event-message-avatar').boundingBox();
    const mobileStaffBubble = await mobileStaff.getByTestId('event-message-bubble').boundingBox();
    assert.ok(mobileStaffAvatar.x > mobileStaffBubble.x, 'staff avatar remains right of bubble on mobile');
    await page.screenshot({ path: 'generated-artifacts/event-messaging-narrow.png' });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    for (let i = 0; i < 65; i++) append(A, `Transcript row ${i}`, 'staff');
    await page.locator('[data-event-message-scroll]').evaluate(node => { node.scrollTop = node.scrollHeight; node.dispatchEvent(new Event('scroll')); });
    await page.evaluate(() => window.__emit());
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    const latestButton = page.getByRole('button', { name: 'Latest messages', exact: true });
    if (await latestButton.isVisible()) await latestButton.click();
    await page.locator('[data-event-message-scroll]').evaluate(node => { node.scrollTop = node.scrollHeight; node.dispatchEvent(new Event('scroll')); });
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
    assert.equal(await page.locator('[data-event-message-scroll] img').count(), await page.locator('[data-event-message-scroll] [data-testid="event-message-avatar"] img').count());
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
    model.failSavedAnswerList = true;
    await page.getByTestId(`button-today-event-${EVENT2}`).click();
    await expect(page.getByRole('heading', { name: 'Second Support Conference' })).toBeVisible();
    await expect(page.getByText('Saved answers unavailable', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /Ada Delegate/ })).toBeVisible();
    model.failSavedAnswerList = false;
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(page.getByText('No saved answers yet', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: /Back to Event List/ }).click();
    await page.getByTestId(`button-today-event-${EVENT}`).click();
    await mount();
    await page.getByTestId(`button-today-event-${EVENT}`).click();
    await expect(page.getByRole('complementary', { name: 'Saved answers' }).getByText('For step-free access, use the west entrance.', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: /Back to Event List/ }).click();

    model.endChatV1 = false;
    await mount();
    await page.getByTestId(`button-today-event-${EVENT}`).click();
    await page.getByRole('button', { name: /Ada Delegate/ }).click();
    const legacyReply = page.getByRole('textbox', { name: 'Reply to delegate' });
    await expect(legacyReply).toBeVisible();
    await expect(page.getByRole('button', { name: 'End chat', exact: true })).toHaveCount(0);
    const legacySentBefore = model.sendRequests.length;
    await legacyReply.fill('Legacy capability still supports replies.');
    await page.getByRole('button', { name: 'Send reply', exact: true }).click();
    await expect(legacyReply).toHaveValue('');
    assert.equal(model.sendRequests.length, legacySentBefore + 1);
    model.endChatV1 = true;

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
