// Isolated UI evidence only: no tenant, database or email access.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { mkdir } from 'node:fs/promises';

let browser, server, origin;
before(async () => {
  const output = await build({
    stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
      import Dialog from './client/src/components/events/ProposalReservationAttendeesDialog.jsx';
      createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient()}>
        <Dialog allocationId="a1" open onOpenChange={()=>{}}/></QueryClientProvider>);
    ` },
    bundle: true, write: false, format: 'esm', outdir: 'out', jsx: 'automatic', loader: { '.css': 'empty' },
    alias: { '@': path.resolve('client/src') },
  });
  const js = output.outputFiles.find(file => file.path.endsWith('.js')).text;
  let state = { open: 3, named: [] };
  const detail = () => ({ allocationId: 'a1', eventName: 'Summit', ticketName: 'Delegate', proposalNumber: 'P-7', organizationName: 'Acme',
    places: { purchased: 3, named: state.named.length, invited: 0, open: state.open }, closed: false, requiresSelfRegistration: false,
    requireJobTitle: false, pendingInvitations: [],
    attendees: state.named.map((n, i) => ({ bookingId: 'b' + i, name: n.first_name + ' ' + n.last_name, email: n.email, status: 'confirmed' })),
    existing: { registrations: [{ first_name: 'Ann', last_name: 'Lee', name: 'Ann Lee', email: 'ann@example.org', ticket: 'Standard' },
      ...state.named.map(n => ({ first_name: n.first_name, last_name: n.last_name, email: n.email }))], invitations: [], drafts: [] } });
  server = createServer(async (req, res) => {
    if (req.url === '/app.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(js); return; }
    if (req.url.startsWith('/api/reports/proposal-reservation-attendees')) {
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'POST') {
        let body = ''; for await (const chunk of req) body += chunk;
        const { attendees } = JSON.parse(body);
        globalThis.posted = attendees;
        state.named.push(...attendees); state.open -= attendees.length;
        res.end(JSON.stringify({ results: attendees.map(a => ({ commandId: a.commandId, status: 'added' })), reservation: detail() }));
        return;
      }
      res.end(JSON.stringify(detail())); return;
    }
    res.setHeader('Content-Type', 'text/html');
    res.end('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ executablePath: execFileSync('which', ['chromium'], { encoding: 'utf8' }).trim(), headless: true, args: ['--no-sandbox'] });
});
after(async () => { await browser?.close(); await new Promise(resolve => server?.close(resolve)); });

test('staff add attendees with duplicate checks, then see them as named', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(origin);
  const dialog = page.getByTestId('proposal-reservation-dialog');
  await dialog.getByText('Summit — Delegate').waitFor();
  const save = dialog.getByTestId('proposal-attendees-save');
  const row0 = dialog.getByTestId('proposal-attendee-row-0');
  await row0.getByLabel('First name').fill('Bea');
  await row0.getByLabel('Last name').fill('Kim');
  await row0.getByLabel('Email').fill('ANN@example.org');
  await row0.getByText(/Already registered for this event as Ann Lee/).waitFor();
  assert.equal(await save.isDisabled(), true);

  await row0.getByLabel('Email').fill('bea@example.org');
  await dialog.getByRole('button', { name: 'Add row' }).click();
  const row1 = dialog.getByTestId('proposal-attendee-row-1');
  await row1.getByLabel('First name').fill('Ann');
  await row1.getByLabel('Last name').fill('Lee');
  await row1.getByLabel('Email').fill('ann.lee@other.org');
  await row1.getByText(/Someone with this name is already registered/).waitFor();
  assert.equal(await save.isDisabled(), true, 'a same-name match needs confirmation');
  await row1.getByText('This is a different person').click();
  assert.equal(await save.isDisabled(), false);
  assert.match(await save.textContent(), /Add 2 attendees/);
  await mkdir('generated-artifacts/proposal-reservations', { recursive: true });
  await page.screenshot({ path: 'generated-artifacts/proposal-reservations/add-attendees.png' });

  await save.click();
  await dialog.getByTestId('proposal-reservation-attendees').getByText('Bea Kim').waitFor();
  assert.deepEqual(globalThis.posted.map(a => [a.email, a.allowNameMatch, a.organization]),
    [['bea@example.org', false, 'Acme'], ['ann.lee@other.org', true, 'Acme']]);
  assert.equal(await dialog.getByTestId('proposal-reservation-attendees').locator('li').count(), 2);
  await dialog.getByText('Left to name').locator('..').getByText('1').waitFor();
  await page.close();
});
