// Real board, cards, completion/cache hooks, deep links, modal and DnD.
// All requests are served by this synthetic loopback API, never a live board.
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import loadConfig from 'tailwindcss/loadConfig.js';

test('completed sections: independent controls, filters, confirmed mutations, viewers, links and grouped dragging', { timeout: 120000 }, async () => {
  const output = await build({
    outfile: '/tmp/completed-board-fixture.js',
    stdin: { contents: `
      import React from 'react'; import {createRoot} from 'react-dom/client';
      import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
      import {MemoryRouter,Routes,Route,useNavigate} from 'react-router-dom';
      import {Toaster} from 'sonner';
      import Board from './client/src/pages/ProjectBoard.jsx';
      const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});
      window.client=client;
      function App(){window.navigate=useNavigate();return <Routes><Route path="/ProjectBoard/:id" element={<Board/>}/></Routes>;}
      createRoot(document.getElementById('root')).render(<QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/ProjectBoard/board'+location.search]}><App/></MemoryRouter><Toaster/>
      </QueryClientProvider>);
    `, resolveDir: process.cwd(), loader: 'jsx' },
    bundle: true, write: false, format: 'iife', jsx: 'automatic',
    alias: { '@': `${process.cwd()}/client/src` },
    define: { 'process.env.NODE_ENV': '"test"', 'import.meta.env': '{}' }, logLevel: 'silent',
    plugins: [{ name: 'unrelated-board-boundaries', setup(b) {
      b.onLoad({ filter: /\/useMemberAccess\.[jt]sx?$/ }, () => ({ contents: 'const no=()=>false; export const useMemberAccess=()=>({isFeatureExcluded:no,isAccessReady:true});' }));
      b.onLoad({ filter: /\/useProjectBoardRealtime\.js$/ }, () => ({ contents: 'export const useProjectBoardRealtime=()=>{};' }));
      b.onLoad({ filter: /\/useBoardInbox\.[jt]sx?$/ }, () => ({ contents: 'export const useBoardInboxSummary=()=>({data:{unreadCardIds:[]}}); export const boardInboxSummaryKey=id=>["board-inbox",id,"summary"];' }));
      b.onLoad({ filter: /\/(ProjectBoardInbox|ProjectBoardOpportunityPanel|ProjectBoardTaskDeepLink)\.[jt]sx?$/ }, () => ({ contents: 'export default function Stub(){return null;}' }));
    } }],
  });
  const config = loadConfig(`${process.cwd()}/tailwind.config.ts`);
  const css = (await postcss([tailwindcss({ ...config, content: [
    './client/src/pages/ProjectBoard.jsx', './client/src/components/projects/*.{jsx,js}',
    './client/src/components/sales/ProjectCardDetailModal.jsx', './client/src/components/ui/**/*.{jsx,tsx}',
  ] })]).process(await readFile('client/src/index.css', 'utf8'), { from: 'client/src/index.css' })).css
    + (output.outputFiles.find(file => file.path.endsWith('.css'))?.text || '');
  const lists = ['Work', 'Review', 'Empty', 'Finished'].map((name, position) => ({ id: `l${position}`, name, position }));
  const make = (id, list_id, position, is_complete, patch = {}) => ({
    id, list_id, position, is_complete, title: id, board_id: 'board',
    project_card_label: [], project_card_assignee: [], ...patch,
  });
  let cards = [
    make('done-a', 'l0', 0, true, { title: 'Published programme', description: 'Retained completed details',
      cover_color: '#a7c9e8', due_date: '2026-12-03',
      project_card_label: [{ label_id: 'red' }], project_card_assignee: [{ identity_id: 'me' }],
      project_card_comment: [{ count: 2 }], project_card_attachment: [{ id: 'file', name: 'Agenda.pdf', file_type: 'application/pdf' }] }),
    make('open-a', 'l0', 1, false, { title: 'Plan next event', project_card_label: [{ label_id: 'red' }], project_card_assignee: [{ identity_id: 'me' }] }),
    make('done-b', 'l0', 2, true, { title: 'Approved speakers' }),
    make('open-b', 'l0', 3, false, { title: 'Prepare invitations' }),
    make('review-open', 'l1', 0, false, { title: 'Review draft' }),
    make('review-done', 'l1', 1, true, { title: 'Reviewed budget' }),
    make('finished', 'l3', 0, true, { title: 'Archived briefing' }),
  ];
  let viewer = false, fail = false, delay = 0, holdRefresh = false, refreshes = [], writes = [];
  const unexpected = [];
  const snapshot = boardId => ({
    board: { id: boardId, name: 'Completed task fixture', user_role: viewer ? 'viewer' : 'member' },
    viewerIdentityId: 'me', lists, cards, members: [{ identity_id: 'me', first_name: 'Alex', last_name: 'Example' }],
    labels: [{ id: 'red', name: 'Events', color: '#ad4040' }],
  });
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://fixture.test');
    if (url.pathname === '/fixture.js') { res.setHeader('Content-Type', 'text/javascript'); return res.end(output.outputFiles.find(file => file.path.endsWith('.js')).text); }
    if (url.pathname === '/fixture.css') { res.setHeader('Content-Type', 'text/css'); return res.end(css); }
    if (!url.pathname.startsWith('/api/')) {
      res.setHeader('Content-Type', 'text/html');
      return res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>');
    }
    res.setHeader('Content-Type', 'application/json');
    const json = body => res.end(JSON.stringify(body));
    if (req.method === 'GET' && /^\/api\/projects\/boards\/[^/]+$/.test(url.pathname)) {
      if (url.searchParams.has('searchIndex')) return json({ documents: [{ cardId: 'done-a', text: 'Comment: unique evidence' }] });
      if (holdRefresh) { refreshes.push(() => json(snapshot(url.pathname.split('/').at(-1)))); return; }
      return json(snapshot(url.pathname.split('/').at(-1)));
    }
    const cardRoute = url.pathname.match(/^\/api\/projects\/cards\/([^/]+)(\/move)?$/);
    const card = cardRoute && cards.find(card => card.id === cardRoute[1]);
    if (req.method === 'GET' && card && !cardRoute[2]) return json({
      card, attachments: card.project_card_attachment || [], comments: [], activity: [], discussionVersion: 0, discussionCanWrite: !viewer,
    });
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    if (req.method === 'PATCH' && url.pathname.endsWith('/inbox')) return json({ success: true });
    if (card && (req.method === 'PATCH' || (req.method === 'POST' && cardRoute[2]))) {
      writes.push({ id: card.id, body });
      await new Promise(resolve => setTimeout(resolve, delay));
      if (fail || viewer) { res.statusCode = 500; return json({ error: 'Synthetic save failed' }); }
      if (cardRoute[2]) {
        const sourceId = card.list_id;
        const source = cards.filter(c => c.list_id === sourceId && c.id !== card.id).sort((a, b) => a.position - b.position);
        const destination = sourceId === body.list_id ? source : cards.filter(c => c.list_id === body.list_id).sort((a, b) => a.position - b.position);
        source.forEach((c, i) => { c.position = i; });
        card.list_id = body.list_id; destination.splice(body.position, 0, card);
        destination.forEach((c, i) => { c.position = i; });
      } else Object.assign(card, body);
      return json({ card });
    }
    unexpected.push(`${req.method} ${url.pathname}`);
    res.statusCode = 500; json({ error: 'Unexpected fixture request' });
  });
  await new Promise(resolve => server.listen(process.argv.includes('--serve') ? 5188 : 0, '0.0.0.0', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  if (process.argv.includes('--serve')) { console.log(`Fixture ready on ${origin}`); await new Promise(() => {}); }
  const browser = await chromium.launch({ executablePath: execFileSync('which', ['chromium'], { encoding: 'utf8' }).trim(), headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => route.request().url().startsWith(origin) ? route.continue() : route.abort());
  const toggle = (list = 'l0') => page.locator(`[aria-controls="completed-cards-board-${list}"]`);
  const tile = id => page.getByTestId(`card-${id}`);
  const count = async (list, value) => {
    await page.waitForFunction(({ list, value }) =>
      document.querySelector(`[aria-controls="completed-cards-board-${list}"]`)?.textContent === `Completed tasks${value}`, { list, value });
  };
  const order = async list => page.getByTestId(`board-list-${list}`).locator('[data-testid^="card-"]').evaluateAll(nodes => nodes.map(n => n.dataset.testid.slice(5)));
  const clear = () => page.getByRole('button', { name: 'Clear Filters', exact: true }).click();
  async function drag(id, keys) {
    const before = writes.length;
    await tile(id).locator('..').focus(); await page.keyboard.press('Space'); await page.waitForTimeout(100);
    if (await toggle().count()) assert.equal(await toggle().isDisabled(), true);
    for (const key of keys) { await page.keyboard.press(key); await page.waitForTimeout(130); }
    await page.keyboard.press('Space');
    await page.waitForFunction(() => !document.querySelector('[aria-controls="completed-cards-board-l0"]')?.disabled);
    await page.waitForTimeout(350);
    assert.equal(writes.length, before + 1, 'exactly one move was saved');
    assert.deepEqual(Object.keys(writes.at(-1).body).sort(), ['list_id', 'position']);
    return writes.at(-1);
  }
  try {
    await page.goto(origin);
    await count('l0', 2); await count('l1', 1); await count('l2', 0); await count('l3', 1);
    assert.equal(await toggle().getAttribute('aria-expanded'), 'false');
    assert.deepEqual(await order('l0'), ['open-a', 'open-b']);
    assert.equal(await tile('done-a').count(), 0);
    assert.equal(await page.getByTestId('list-count-l0').textContent().then(t => t.trim()), '4');
    await toggle().focus(); await page.keyboard.press('Enter');
    assert.deepEqual(await order('l0'), ['open-a', 'open-b', 'done-a', 'done-b']);
    assert.equal(await toggle('l1').getAttribute('aria-expanded'), 'false');
    assert.equal(await tile('done-a').getByLabel('Has description', { exact: true }).count(), 1);
    assert.equal(await tile('done-a').getByLabel('2 comments', { exact: true }).count(), 1);
    assert.equal(await tile('done-a').getByLabel('1 attachment', { exact: true }).count(), 1);
    assert.equal(await tile('done-a').locator('[title="Events"]').count(), 1);
    assert.ok(await tile('done-a').locator('[style*="background-color"]').count());
    await toggle('l3').click(); await tile('finished').waitFor();
    await toggle('l2').click(); assert.equal(await toggle('l2').getAttribute('aria-expanded'), 'true');
    await toggle().focus(); await page.keyboard.press('Space');
    assert.equal(await tile('done-a').count(), 0);
    assert.equal(await tile('finished').isVisible(), true);
    await toggle().click();
    await mkdir('generated-artifacts/project-completed-sections', { recursive: true });
    await page.screenshot({ path: 'generated-artifacts/project-completed-sections/desktop.png' });
    await page.setViewportSize({ width: 390, height: 844 });
    const row = await toggle().boundingBox();
    assert.ok(row.width < 288 && row.height <= 36);
    assert.equal(await toggle().evaluate(el => el.scrollWidth <= el.clientWidth), true);
    await page.screenshot({ path: 'generated-artifacts/project-completed-sections/narrow.png' });
    await page.setViewportSize({ width: 1280, height: 850 });

    // Filters affect both sections, not the original cards or calendar grouping.
    await page.getByRole('button', { name: 'Labels', exact: true }).click();
    await page.getByRole('menuitemcheckbox', { name: 'Events', exact: true }).click(); await page.keyboard.press('Escape');
    await count('l0', 1); assert.deepEqual(await order('l0'), ['open-a', 'done-a']);
    await page.getByRole('button', { name: 'Assignees', exact: true }).click();
    await page.getByRole('menuitemcheckbox', { name: 'Assigned to Me', exact: true }).click(); await page.keyboard.press('Escape');
    await page.getByRole('textbox', { name: 'Search cards', exact: true }).fill('unique evidence');
    await page.getByText('1 of 7 cards', { exact: true }).waitFor();
    await count('l0', 1); assert.deepEqual(await order('l0'), ['done-a']);
    await page.getByRole('button', { name: 'Hide completed', exact: true }).click();
    assert.equal(await toggle().count(), 0);
    assert.equal(await tile('done-a').count(), 0);
    await clear(); await count('l0', 2);
    await page.getByRole('button', { name: 'Calendar', exact: true }).click();
    assert.equal(await page.getByTestId('calendar-card-done-a').isVisible(), true);
    await page.getByRole('button', { name: 'Board', exact: true }).click();

    // Do not move cards or counts until PATCH succeeds, and do not wait for GET.
    await toggle().click(); // collapse
    delay = 250; holdRefresh = true;
    await page.getByTestId('tile-complete-open-a').click();
    assert.equal(await tile('open-a').isVisible(), true); await count('l0', 2);
    await count('l0', 3); assert.equal(await tile('open-a').count(), 0);
    await toggle().click(); await tile('open-a').waitFor();
    await page.getByTestId('tile-complete-open-a').click();
    await count('l0', 2);
    assert.equal(await tile('open-a').isVisible(), true);
    assert.deepEqual((await order('l0')).slice(0, 2), ['open-a', 'open-b']);
    holdRefresh = false; refreshes.splice(0).forEach(release => release());
    fail = true;
    await page.getByTestId('tile-complete-open-a').click();
    await page.getByText('Synthetic save failed', { exact: true }).first().waitFor();
    await count('l0', 2); assert.equal(await tile('open-a').isVisible(), true);
    await page.getByTestId('tile-complete-done-a').click();
    await page.waitForTimeout(350);
    await count('l0', 2); assert.equal(cards.find(c => c.id === 'done-a').is_complete, true);
    fail = false; delay = 0;
    // A peer refresh changes section membership without resetting expansion.
    cards.find(c => c.id === 'open-b').is_complete = true;
    await page.evaluate(() => window.client.invalidateQueries({ queryKey: ['project-board', 'board'] }));
    await count('l0', 3); assert.equal(await toggle().getAttribute('aria-expanded'), 'true');
    cards.find(c => c.id === 'open-b').is_complete = false;
    await page.evaluate(() => window.client.invalidateQueries({ queryKey: ['project-board', 'board'] }));
    await count('l0', 2);

    // Interleaved saved positions: open reorder, completed reorder, cross-list,
    // collapsed destination, filtered hidden cards, and failure rollback.
    await toggle().click();
    async function mouseMove(id, targetId, below) {
      const before = writes.length;
      const from = await tile(id).boundingBox(), to = await tile(targetId).boundingBox();
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 + 8, { steps: 3 });
      await page.mouse.move(to.x + to.width / 2, below ? to.y + to.height : to.y, { steps: 15 });
      await page.mouse.up();
      await page.waitForTimeout(400);
      assert.equal(writes.length, before + 1);
    }
    await mouseMove('open-a', 'open-b', true);
    assert.deepEqual(await order('l0'), ['open-b', 'open-a']);
    await mouseMove('open-a', 'open-b', false);
    assert.deepEqual(await order('l0'), ['open-a', 'open-b']);
    assert.deepEqual(cards.filter(c => c.list_id === 'l0' && c.is_complete).sort((a, b) => a.position - b.position).map(c => c.id), ['done-a', 'done-b']);
    await toggle().click();
    let move = await drag('open-a', ['ArrowDown']);
    assert.equal(move.body.position, 3);
    assert.deepEqual(await order('l0'), ['open-b', 'open-a', 'done-a', 'done-b']);
    move = await drag('done-a', ['ArrowDown']);
    assert.equal(move.body.position, 1);
    assert.deepEqual(await order('l0'), ['open-b', 'open-a', 'done-b', 'done-a']);
    await toggle('l1').click();
    move = await drag('done-a', ['ArrowRight']);
    assert.equal(move.body.list_id, 'l1'); assert.equal(cards.find(c => c.id === 'done-a').is_complete, true);
    await count('l0', 1); await count('l1', 2);
    await toggle('l1').click(); // destination now hides its completed cards
    move = await drag('done-b', ['ArrowRight']);
    assert.equal(move.body.list_id, 'l1'); assert.equal(move.body.position, 3);
    await count('l0', 0); await count('l1', 3);
    assert.equal(await tile('done-b').count(), 0);
    await page.getByRole('button', { name: 'Hide completed', exact: true }).click();
    move = await drag('open-a', ['ArrowRight']);
    assert.equal(move.body.list_id, 'l1'); assert.equal(move.body.position, 1);
    assert.equal(cards.find(c => c.id === 'open-a').is_complete, false);
    await clear(); await count('l1', 3);
    await toggle('l1').click();
    const beforeFailure = await order('l1');
    fail = true; await drag('open-a', ['ArrowUp']);
    assert.deepEqual(await order('l1'), beforeFailure);
    fail = false;

    // Board changes reset disclosure state even when returning to this board.
    await page.evaluate(() => window.navigate('/ProjectBoard/other'));
    await page.locator('[aria-controls="completed-cards-other-l1"]').waitFor();
    assert.equal(await page.locator('[aria-controls="completed-cards-other-l1"]').getAttribute('aria-expanded'), 'false');
    await page.evaluate(() => window.navigate('/ProjectBoard/board'));
    await count('l1', 3); assert.equal(await toggle('l1').getAttribute('aria-expanded'), 'false');

    // Genuine deep-link hook and detail modal, even with its list collapsed.
    viewer = true; const beforeViewer = writes.length;
    await page.goto(origin + '?cardId=done-a');
    await page.getByTestId('card-detail-modal').waitFor();
    assert.equal(await toggle('l1').getAttribute('aria-expanded'), 'false');
    assert.equal(await page.getByTestId('button-save-card').count(), 0);
    await page.keyboard.press('Escape');
    await toggle('l1').click(); await tile('done-a').waitFor();
    assert.equal(await page.getByTestId('tile-complete-done-a').count(), 0);
    assert.equal(await tile('done-a').locator('..').getAttribute('draggable'), null);
    await tile('done-a').click(); await page.getByTestId('card-detail-modal').waitFor();
    assert.equal(await page.getByTestId('button-save-card').count(), 0);
    assert.equal(writes.length, beforeViewer);
    assert.deepEqual(unexpected, []); assert.deepEqual(errors, []);
  } finally {
    refreshes.splice(0).forEach(release => release());
    await browser.close(); await new Promise(resolve => server.close(resolve));
  }
});
