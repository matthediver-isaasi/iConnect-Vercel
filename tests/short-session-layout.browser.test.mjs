// Real timetable components with isolated conference fixtures; no tenant data or writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { expect } from '@playwright/test';

test('short breaks align across tracks and expose full details without overlap', { timeout: 120000 }, async () => {
  const source = readFileSync('client/src/pages/CreateComplexEvent.jsx', 'utf8');
  const admin = source.slice(source.indexOf('const TRACK_COLOURS ='), source.indexOf('function generateId('));
  const result = await build({
    stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
      import React,{useState,useMemo} from 'react'; import {createRoot} from 'react-dom/client';
      import {format,parseISO} from 'date-fns'; import {formatInTimeZone,fromZonedTime} from 'date-fns-tz';
      import DOMPurify from 'dompurify';
      import {Badge} from './client/src/components/ui/badge';
      import {Button} from './client/src/components/ui/button';
      import {Pencil,Trash2,Layers,Clock,Mic,MapPin,Monitor,Video,Building2,ChevronRight,ChevronDown,Calendar,Plus} from 'lucide-react';
      import SessionCategoryBadges from './client/src/components/events/SessionCategoryBadges';
      import {computeTimelineLayout} from './client/src/lib/timelineUtils';
      import {ScheduleGrid,ExpandedSessionModal} from './client/src/components/events/ComplexEventSchedule';
      ${admin}
      const tracks=[{id:'a',name:'Hall 3'},{id:'b',name:'Boardroom 1'},{id:'c',name:'Boardroom 3'}];
      const sessions=[
        {id:'break',_localId:'break',title:'Comfort Break',start_time:'2027-05-17T14:50:00+01:00',end_time:'2027-05-17T15:00:00+01:00',
         track_ids:['a','b','c'],track_names:tracks.map(t=>t.name),description:'Full break information',categories:[{id:'cat',name:'Break category'}]},
        {id:'next',_localId:'next',title:'Next session',start_time:'2027-05-17T15:00:00+01:00',end_time:'2027-05-17T16:30:00+01:00',
         track_ids:['a'],track_names:['Hall 3'],description:'Normal session description'}
      ];
      function App(){
        const [selected,setSelected]=useState(null); const [edited,setEdited]=useState('');
        return <main className="p-4 min-w-0">
          <section data-testid="admin"><h1>Editor</h1><AdminScheduleGrid sessions={sessions} tracks={tracks} timezone="Europe/London" onEdit={s=>setEdited(s.title)} onAddAtSlot={()=>{}}/></section>
          <p data-testid="edited">{edited}</p>
          <section data-testid="public"><h1>Public programme</h1><ScheduleGrid sessions={sessions} eventTracks={tracks} timezone="Europe/London" trackColorMap={{}} onSessionClick={setSelected}/></section>
          <ExpandedSessionModal session={selected} open={!!selected} onOpenChange={open=>!open&&setSelected(null)} timezone="Europe/London" speakerMap={{}} isAdmin={false}/>
        </main>;
      }
      createRoot(document.getElementById('root')).render(<App/>);
    ` },
    bundle: true, write: false, format: 'iife', jsx: 'automatic',
    alias: { '@': `${process.cwd()}/client/src` },
    define: { 'process.env.NODE_ENV': '"test"', 'import.meta.env': '{}' },
  });
  const css = execFileSync('node', ['node_modules/tailwindcss/lib/cli.js', '-i', 'client/src/index.css'], { maxBuffer: 10 * 1024 * 1024 });
  const server = createServer((req, res) => {
    if (req.url === '/fixture.js') { res.setHeader('Content-Type', 'text/javascript'); return res.end(result.outputFiles[0].text); }
    if (req.url === '/fixture.css') { res.setHeader('Content-Type', 'text/css'); return res.end(css); }
    res.setHeader('Content-Type', 'text/html');
    res.end('<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>');
  });
  let browser;
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    browser = await chromium.launch({ headless: true, executablePath: execFileSync('which', ['chromium'], { encoding: 'utf8' }).trim() });
    mkdirSync('generated-artifacts/short-session-layout', { recursive: true });
    for (const width of [1280, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 1000 } });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/*', route => route.request().url().startsWith(origin) ? route.continue() : route.abort());
      await page.goto(origin);
      for (const mode of ['admin', 'public']) {
        const section = page.getByTestId(mode);
        const pauses = section.getByTestId('session-card-break');
        await expect(pauses).toHaveCount(3);
        const first = await pauses.first().boundingBox();
        const next = await section.getByTestId('session-card-next').boundingBox();
        assert.ok(next.y >= first.y + first.height, `${mode}: consecutive cards must not overlap`);
        for (let i = 0; i < 3; i++) {
          const card = pauses.nth(i);
          const box = await card.boundingBox();
          assert.equal(box.y, first.y, `${mode}: tracks start together`);
          assert.equal(box.height, first.height);
          assert.ok(box.height >= 60, 'short cards remain readable');
          await expect(card).toContainText('2:50 PM - 3:00 PM');
          await expect(card).not.toContainText('Full break information');
          await expect(card).not.toContainText('Break category');
          assert.ok(await card.evaluate(el => el.scrollHeight <= el.clientHeight), 'title and time fit without clipping');
        }
        await expect(section.getByTestId('session-card-next')).toContainText('Normal session description');
      }
      await page.getByTestId('admin').getByRole('button', { name: 'Edit session details: Comfort Break' }).first().focus();
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('edited')).toHaveText('Comfort Break');
      await page.getByTestId('public').getByRole('button', { name: 'Open session details: Comfort Break' }).first().click();
      await expect(page.getByRole('dialog')).toContainText('Full break information');
      await expect(page.getByRole('dialog')).toContainText('Break category');
      await page.keyboard.press('Escape');
      await page.screenshot({ path: `generated-artifacts/short-session-layout/schedule-${width}.png`, fullPage: true });
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});
