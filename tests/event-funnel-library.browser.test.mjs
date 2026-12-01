// Event Funnels library page: folders, cards, duplicate and move-to-group, and
// the designer's library mode (Back and Duplicate instead of saved pickers).
// Synthetic fixtures only; requests to /api/event-funnels are intercepted.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCREENSHOT_DIR = process.env.FUNNEL_LIBRARY_SCREENSHOTS || null;
let server, browser, origin;
before(async () => {
  const output = await build({
    stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
      import React, { useState } from 'react'; import {createRoot} from 'react-dom/client';
      import Library from './client/src/components/events/EventFunnelLibrary.jsx';
      import Builder from './client/src/components/events/EventFunnelBuilder.jsx';
      const tenant='tenant', eventId='00000000-0000-4000-8000-0000000000e1', groupId='00000000-0000-4000-8000-0000000000c1';
      const funnel=(id,name,extra={})=>({id,name,revision:2,updated_at:'2026-11-28T10:00:00Z',published_version_id:extra.published?'00000000-0000-4000-8000-0000000000f9':null,layout:{positions:{}},
        graph:{version:1,tenantId:tenant,reservationSeconds:900,invoiceMode:'per_event',entry:'source',nodes:[
          {id:'source',type:'source',event:{id:eventId,kind:'simple',tenantId:tenant},ticketIds:['standard'],requires:[],accept:'parking'},
          {id:'parking',type:'addon',event:{id:eventId,kind:'simple',tenantId:tenant},ticketIds:['parking'],requires:['source'],accept:'checkout',skip:'checkout'},
          {id:'checkout',type:'checkout'}]}});
      const block={id:'00000000-0000-4000-8000-0000000000b1',name:'Conference extras',revision:1,updated_at:'2026-11-20T10:00:00Z',published_version_id:null,layout:{positions:{}},
        graph:{version:1,kind:'block',tenantId:tenant,entry:'start',nodes:[{id:'start',type:'start',accept:'done'},{id:'done',type:'continue'}]}};
      const catalog=[{id:eventId,kind:'simple',title:'Annual Conference',start_date:'2099-03-04',selectable:true,supported:true,tickets:[{id:'standard',name:'Standard'},{id:'parking',name:'Parking'}]}];
      window.initialData={tenantId:tenant,blocksAvailable:true,groupsAvailable:true,lifecycleAvailable:true,
        definitions:[funnel('00000000-0000-4000-8000-0000000000a1','Admissions',{published:true}),funnel('00000000-0000-4000-8000-0000000000a2','Gala dinner offers'),block],
        groups:[{id:groupId,name:'Spring Conference',revision:1}],
        groupMembers:[{definition_id:'00000000-0000-4000-8000-0000000000a1',collection_id:groupId}],
        eventLinks:[{event_kind:'simple',event_id:eventId,definition_id:'00000000-0000-4000-8000-0000000000a1',collection_id:null,revision:1}],
        blockUsage:{[block.id]:{drafts:['00000000-0000-4000-8000-0000000000a2'],published:[]}}};
      async function request(body){ const r=await fetch('/api/event-funnels',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}); const j=await r.json(); if(!r.ok) throw new Error(j.error); return j; }
      function App(){
        const [data,setData]=useState(window.initialData); const [view,setView]=useState(null);
        const patch=fn=>setData(current=>({...current,...fn(current)}));
        const duplicate=async definition=>{ const {definition:copy,groupId:g}=await request({action:'duplicate',sourceId:definition.id,id:crypto.randomUUID(),name:'Copy of '+definition.name});
          patch(current=>({definitions:[copy,...current.definitions],groupMembers:g?[...current.groupMembers,{definition_id:copy.id,collection_id:g}]:current.groupMembers})); return copy; };
        window.view=view;
        if(view) return <Builder tenantId={tenant} catalog={catalog} membershipTiers={[]} definitions={data.definitions.filter(d=>d.graph.kind!=='block')} blocks={data.definitions.filter(d=>d.graph.kind==='block')}
          blocksAvailable blockUsage={data.blockUsage} initialDefinitionId={view.id||null} initialNew={view.kind||null} onBack={()=>setView(null)} onDuplicate={duplicate}
          onSaved={saved=>{window.savedIds=[...(window.savedIds||[]),saved.id];}} onSave={async input=>({...input,revision:input.expectedRevision+1})} onPreview={async()=>({route:[]})} onPublish={async()=>({})} />;
        return <Library data={data} catalog={catalog} onOpen={id=>setView({id})} onNew={kind=>setView({kind})} onDuplicate={duplicate} onChange={patch} />;
      }
      createRoot(document.getElementById('root')).render(<App />);
    ` },
    bundle: true, write: false, format: 'iife', jsx: 'automatic', outdir: '/tmp/funnel-library-build',
    alias: { '@': `${process.cwd()}/client/src` }, define: { 'process.env.NODE_ENV': '"test"' },
  });
  const js = output.outputFiles.find(file => file.path.endsWith('.js')).text;
  const builderCss = output.outputFiles.find(file => file.path.endsWith('.css'))?.text || '';
  // Compile Tailwind utilities used by the library so screenshots are faithful.
  const dir = mkdtempSync(join(tmpdir(), 'funnel-library-'));
  writeFileSync(join(dir, 'in.css'), '@tailwind base;@tailwind components;@tailwind utilities;');
  execFileSync('npx', ['tailwindcss', '-c', 'tailwind.config.ts', '-i', join(dir, 'in.css'), '-o', join(dir, 'out.css'),
    '--content', 'client/src/components/events/EventFunnelLibrary.jsx,client/src/components/ui/*.jsx'], { stdio: 'ignore' });
  const css = readFileSync(join(dir, 'out.css'), 'utf8') + builderCss;
  server = createServer((req, res) => {
    if (req.url === '/fixture.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(js); }
    else if (req.url === '/') { res.setHeader('Content-Type', 'text/html'); res.end(`<!doctype html><html><head><style>body{font-family:Arial;margin:24px;background:#fff}${css}</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>`); }
    else { res.statusCode = 404; res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ executablePath: execFileSync('which', ['chromium'], { encoding: 'utf8' }).trim(), headless: true, args: ['--no-sandbox'] });
});
after(async () => { await browser?.close(); if (server) await new Promise(resolve => server.close(resolve)); });

async function open() {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [], posts = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/event-funnels', async route => {
    const body = JSON.parse(route.request().postData());
    posts.push(body);
    if (['archive', 'restore', 'delete'].includes(body.action)) {
      const source = await page.evaluate(id => window.initialData.definitions.find(item => item.id === id), body.id);
      return route.fulfill({ json: body.action === 'delete' ? { id: body.id, deleted: true }
        : { ...source, revision: body.expectedRevision + 1, archived_at: body.action === 'archive' ? '2026-12-01T12:00:00Z' : null } });
    }
    if (body.action === 'duplicate') {
      const source = await page.evaluate(id => window.initialData.definitions.find(item => item.id === id), body.sourceId);
      const group = await page.evaluate(id => window.initialData.groupMembers.find(row => row.definition_id === id)?.collection_id || null, body.sourceId);
      return route.fulfill({ json: { definition: { ...source, id: body.id, name: body.name, revision: 1, published_version_id: null }, groupId: group } });
    }
    if (body.action === 'save_group') return route.fulfill({ json: { id: body.id, name: body.name, revision: body.expectedRevision + 1 } });
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto(origin);
  await page.getByTestId('event-funnel-library').waitFor();
  return { page, errors, posts };
}

test('library shows funnels as cards in folders, with step blocks separate', async () => {
  const { page, errors } = await open();
  try {
    const names = () => page.getByTestId('funnel-card').locator('span.line-clamp-2').allInnerTexts();
    assert.deepEqual(await names(), ['Admissions', 'Gala dinner offers']);
    const admissions = page.getByTestId('funnel-card').first();
    for (const text of ['Published', 'Annual Conference', '2 steps', 'linked to 1 event', 'Spring Conference', 'Updated 28 Nov 2026']) {
      assert.match(await admissions.innerText(), new RegExp(text));
    }
    if (SCREENSHOT_DIR) await page.screenshot({ path: join(SCREENSHOT_DIR, 'funnel-library.png') });
    await page.getByRole('button', { name: /Spring Conference/ }).click();
    assert.deepEqual(await names(), ['Admissions']);
    await page.getByTestId('funnel-folder-ungrouped').click();
    assert.deepEqual(await names(), ['Gala dinner offers']);
    await page.getByTestId('funnel-folder-blocks').click();
    assert.deepEqual(await names(), ['Conference extras']);
    assert.match(await page.getByTestId('funnel-card').innerText(), /used by 1 funnel/);
    await page.getByTestId('funnel-folder-all').click();
    await page.getByTestId('funnel-library-search').fill('conference');
    assert.deepEqual(await names(), ['Admissions', 'Gala dinner offers'], 'search matches the source event name');
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('archive and restore only change library visibility; delete requires confirmation', async () => {
  const { page, errors, posts } = await open();
  try {
    const cards = page.getByTestId('funnel-card');
    // Published, linked funnels cannot be permanently deleted from the UI.
    await page.getByTestId('funnel-card-menu').first().click();
    assert.equal(await page.getByTestId('funnel-card-delete').getAttribute('aria-disabled'), 'true');
    page.once('dialog', dialog => { assert.match(dialog.message(), /Live routing.*will not change/); return dialog.accept(); });
    await page.getByTestId('funnel-card-archive').click();
    await page.getByText('"Admissions" archived.', { exact: true }).waitFor();
    assert.equal(await cards.count(), 1);
    await page.getByTestId('funnel-folder-archived').click();
    assert.equal(await cards.count(), 1);
    assert.match(await cards.innerText(), /Admissions[\s\S]*Published · Archived/);
    await page.getByTestId('funnel-card-menu').click();
    await page.getByTestId('funnel-card-archive').click(); // restore
    await page.getByText('"Admissions" restored.', { exact: true }).waitFor();
    assert.equal(await cards.count(), 0);
    await page.getByTestId('funnel-folder-all').click();
    assert.equal(await cards.count(), 2);
    // Cancelling a deletion sends no request and retains the card.
    await page.getByTestId('funnel-card-menu').nth(1).click();
    page.once('dialog', dialog => dialog.dismiss());
    await page.getByTestId('funnel-card-delete').click();
    assert.equal(posts.filter(p => p.action === 'delete').length, 0);
    assert.equal(await cards.count(), 2);
    await page.keyboard.press('Escape');
    await page.getByTestId('funnel-card-delete').waitFor({ state: 'hidden' });
    await page.getByTestId('funnel-card-menu').nth(1).click();
    page.once('dialog', dialog => { assert.match(dialog.message(), /cannot be undone/); return dialog.accept(); });
    await page.getByTestId('funnel-card-delete').click();
    await page.getByText('"Gala dinner offers" permanently deleted.', { exact: true }).waitFor();
    assert.equal(await cards.count(), 1);
    assert.deepEqual(posts.filter(p => p.action === 'archive' || p.action === 'restore').map(p => p.expectedRevision), [2, 3]);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('step blocks can be archived and restored without changing their usage', async () => {
  const { page, errors } = await open();
  try {
    await page.getByTestId('funnel-folder-blocks').click();
    await page.getByTestId('funnel-card-menu').click();
    assert.equal(await page.getByTestId('funnel-card-delete').getAttribute('aria-disabled'), 'true');
    page.once('dialog', dialog => dialog.accept());
    await page.getByTestId('funnel-card-archive').click();
    await page.getByText('"Conference extras" archived.', { exact: true }).waitFor();
    assert.equal(await page.getByTestId('funnel-card').count(), 0);
    await page.getByTestId('funnel-folder-archived').click();
    assert.match(await page.getByTestId('funnel-card').innerText(), /used by 1 funnel/);
    await page.getByTestId('funnel-card-menu').click();
    await page.getByTestId('funnel-card-archive').click();
    await page.getByText('"Conference extras" restored.', { exact: true }).waitFor();
    await page.getByTestId('funnel-folder-blocks').click();
    assert.equal(await page.getByTestId('funnel-card').count(), 1);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('duplicate asks the server to copy the saved funnel and keeps it in the same group', async () => {
  const { page, errors, posts } = await open();
  try {
    await page.getByTestId('funnel-card-menu').first().click();
    await page.getByTestId('funnel-card-duplicate').click();
    await page.getByText('Created "Copy of Admissions" as an unpublished draft.').waitFor();
    const duplicate = posts.find(body => body.action === 'duplicate');
    assert.equal(duplicate.sourceId, '00000000-0000-4000-8000-0000000000a1');
    assert.equal(duplicate.name, 'Copy of Admissions');
    assert.equal(duplicate.graph, undefined, 'the client never sends graph content to copy');
    await page.getByRole('button', { name: /Spring Conference/ }).click();
    const cards = page.getByTestId('funnel-card');
    assert.equal(await cards.count(), 2);
    assert.match(await cards.nth(1).innerText(), /Copy of Admissions[\s\S]*Draft/);
    // Step blocks duplicate too, and never join a group.
    await page.getByTestId('funnel-folder-blocks').click();
    await page.getByTestId('funnel-card-menu').click();
    await page.getByTestId('funnel-card-duplicate').click();
    await page.getByText('Created "Copy of Conference extras" as an unpublished draft.').waitFor();
    assert.equal(await page.getByTestId('funnel-card').count(), 2);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('move to group and group management use the existing group actions', async () => {
  const { page, errors, posts } = await open();
  try {
    await page.getByTestId('funnel-card-menu').nth(1).click();
    await page.getByText('Move to group').click();
    await page.getByRole('menuitemradio', { name: 'Spring Conference' }).click();
    await page.getByText('Moved "Gala dinner offers" to Spring Conference.').waitFor();
    assert.deepEqual(posts.at(-1), { action: 'assign_group', definitionId: '00000000-0000-4000-8000-0000000000a2', groupId: '00000000-0000-4000-8000-0000000000c1' });
    await page.getByRole('button', { name: /Spring Conference/ }).click();
    assert.equal(await page.getByTestId('funnel-card').count(), 2);
    await page.getByTestId('event-funnel-group-new').click();
    await page.getByTestId('event-funnel-group-name').fill('Autumn');
    await page.getByTestId('event-funnel-group-create').click();
    await page.getByRole('heading', { name: /Autumn/ }).waitFor();
    assert.equal(posts.at(-1).action, 'save_group');
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test('opening a card shows the designer with Back and Duplicate instead of saved pickers', async () => {
  const { page, errors, posts } = await open();
  try {
    await page.getByRole('button', { name: 'Open Gala dinner offers' }).click();
    await page.getByTestId('event-funnel-builder').waitFor();
    assert.equal(await page.getByTestId('funnel-definition-choice').count(), 0);
    assert.equal(await page.getByTestId('funnel-block-choice').count(), 0);
    assert.equal(await page.getByTestId('funnel-name').inputValue(), 'Gala dinner offers');
    if (SCREENSHOT_DIR) await page.screenshot({ path: join(SCREENSHOT_DIR, 'funnel-designer.png') });
    // Unsaved edits block duplication and prompt before leaving.
    await page.getByTestId('funnel-name').fill('Gala dinner offers v2');
    assert.equal(await page.getByTestId('funnel-duplicate').isDisabled(), true);
    page.once('dialog', dialog => dialog.dismiss());
    await page.getByTestId('funnel-back').click();
    assert.equal(await page.getByTestId('event-funnel-builder').count(), 1, 'cancelled leave keeps the designer open');
    await page.getByTestId('funnel-name').fill('Gala dinner offers');
    await page.getByTestId('funnel-duplicate').click();
    await page.getByText('You are now editing "Copy of Gala dinner offers"').waitFor();
    assert.equal(await page.getByTestId('funnel-name').inputValue(), 'Copy of Gala dinner offers');
    assert.equal(posts.filter(body => body.action === 'duplicate').length, 1);
    await page.getByTestId('funnel-back').click();
    await page.getByTestId('event-funnel-library').waitFor();
    await page.getByTestId('funnel-new-block').click();
    assert.equal(await page.getByTestId('funnel-name').inputValue(), 'Untitled step block');
    assert.equal(await page.getByTestId('funnel-duplicate').isDisabled(), true, 'unsaved new drafts cannot be duplicated');
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});
