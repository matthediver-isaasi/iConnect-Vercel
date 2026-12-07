// Real MemberDetail route/tab + unchanged MemberEmails + real meeting UI.
// Unrelated CRM panels and auth providers are replaced at bundle time. All
// browser requests are isolated; no application server or live tenant is used.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { expect } from '@playwright/test';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';

const id = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const tenant = id(1), memberId = id(3), secondId = id(4), actionId = id(30);
const person = n => ({ id: id(n), tenant_id: tenant, first_name: n === 3 ? 'First' : 'Second', last_name: 'Attendee',
  email: `member-${n}@example.invalid`, role_id: id(9), login_enabled: true });
let browser, server, origin;
const mocks = {
  '@/api/base44Client': `export const getActiveTenantId=()=>${JSON.stringify(tenant)};
    export const subscribeToActiveTenantId=()=>()=>{};
    export const base44={entities:new Proxy({}, {get:(_,entity)=>({get:async id=>fetch('/api/entities/'+entity+'/'+id).then(r=>r.json()),list:async()=>[]})})};`,
  '@/api/supabaseClient': 'export const supabase={};',
  '@/hooks/useMemberAccess': `export const useMemberAccess=()=>({isAdmin:true,isAccessReady:true,isFeatureExcluded:()=>false,memberInfo:{tenant_id:${JSON.stringify(tenant)}}});`,
  '@/contexts/MemberTerminologyContext': `export const useMemberTerminology=()=>({memberLabel:'Member',listPath:'/members'});`,
  '@/hooks/useMemberBalancesVisibility': 'export const useMemberBalancesVisibility=()=>({resolved:true,visible:false});',
  '@/hooks/useInvoicingAddress': 'const state={address:{},reset:()=>{}}; export const useInvoicingAddress=()=>state;',
  '@/hooks/useZohoInboundUpdateNotifier': 'export const useZohoInboundUpdateNotifier=()=>{};',
  '@/hooks/useWorkflowConfirmation': 'export const useWorkflowConfirmation=()=>({pendingWorkflows:[]});',
  '@/hooks/useMemberDetailLayout': `export const MEMBER_CORE_FIELDS=[];export const useMemberDetailLayout=()=>({layoutConfig:{cards:[]}});
    export const mergeLayoutWithCustomFields=()=>({cards:[]});`,
  '@/hooks/useMemberFieldVisibilityRules': `export const useMemberFieldVisibilityRules=()=>({rulesConfig:{}});
    export const evaluateVisibilityRules=()=>({hiddenFields:new Set(),hiddenCards:new Set(),lockedFields:new Set(),lockedCards:new Set()});`,
  '@/hooks/useOrgDetailLayout': 'export const CORE_FIELDS=[];',
  '@/hooks/useDateFormat': `import {format} from 'date-fns';export const useDateFormat=()=>({formatDate:v=>format(new Date(v),'dd/MM/yyyy')});`,
  '@/pages/customObjects/RelatedRecordsPanel': `export const useRelatedRecordDefinitions=()=>({panels:[],data:[]});
    export const RelatedRecordsDefinitionState=()=>null;export const RelatedRecordsPanel=()=>null;`,
};
before(async () => {
  const bundle = await build({
    stdin: { contents: `import React from 'react';import {createRoot} from 'react-dom/client';
      import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
      import {BrowserRouter,Routes,Route,Link} from 'react-router-dom';
      import MemberDetail from './client/src/pages/MemberDetail.jsx';
      const q=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});window.q=q;
      createRoot(document.getElementById('root')).render(<QueryClientProvider client={q}><BrowserRouter>
      <nav><Link to="/members/${memberId}?tab=communications">First record</Link> <Link to="/members/${secondId}?tab=communications">Second record</Link></nav>
      <Routes><Route path="/members/:id" element={<MemberDetail/>}/><Route path="/ProjectBoard/:id" element={<h1>Project destination</h1>}/></Routes>
      </BrowserRouter></QueryClientProvider>);`, resolveDir: process.cwd(), loader: 'jsx' },
    bundle: true, write: false, format: 'iife', jsx: 'automatic', alias: { '@': `${process.cwd()}/client/src` },
    define: { 'process.env.NODE_ENV': '"test"' },
    plugins: [{ name: 'isolated-crm-dependencies', setup(builder) {
      builder.onResolve({ filter: /^@\// }, args => {
        if (mocks[args.path]) return { path: args.path, namespace: 'fixture-mock' };
        const isPage = args.importer.endsWith('/pages/MemberDetail.jsx');
        if (isPage && args.path.startsWith('@/components/') && !args.path.startsWith('@/components/ui/')
          && args.path !== '@/components/MemberEmails' && !args.path.startsWith('@/components/meetings/')) {
          return { path: args.path, namespace: 'panel-stub' };
        }
      });
      builder.onResolve({ filter: /^\.\/ComposeEmailModal$/ }, () => ({ path: 'compose', namespace: 'panel-stub' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture-mock' }, args => ({ contents: mocks[args.path], loader: 'jsx', resolveDir: process.cwd() }));
      builder.onLoad({ filter: /.*/, namespace: 'panel-stub' }, () => ({ contents: `export default ()=>null;
        export const MemberDocumentUpload=()=>null,MemberNoteDocuments=()=>null,MemberMembershipOverview=()=>null,
        InvoicingAddressStatus=()=>null,CustomFieldFileDisplay=()=>null;`, loader: 'jsx' }));
    } }],
  });
  const css = execFileSync('node', ['node_modules/tailwindcss/lib/cli.js', '-i', 'client/src/index.css'], { maxBuffer: 12 * 1024 * 1024 });
  server = createServer((req, res) => {
    if (req.url === '/fixture.js') { res.setHeader('Content-Type', 'text/javascript'); return res.end(bundle.outputFiles[0].text); }
    if (req.url === '/fixture.css') { res.setHeader('Content-Type', 'text/css'); return res.end(css); }
    if (req.url.startsWith('/api/')) { res.statusCode = 599; return res.end('Unexpected API request'); }
    res.setHeader('Content-Type', 'text/html');
    res.end('<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true, executablePath: execFileSync('which', ['chromium'], { encoding: 'utf8' }).trim() });
});
after(async () => { await browser?.close(); if (server) await new Promise(resolve => server.close(resolve)); });
async function setup(options = {}) {
  const page = await browser.newPage({ viewport: options.mobile ? { width: 390, height: 844 } : { width: 1280, height: 1000 },
    timezoneId: 'America/Los_Angeles' });
  const state = { meetings: [], posts: [], conversions: [], errors: [], unexpected: [], historyFailure: false, ...options };
  page.on('pageerror', e => state.errors.push(e.message));
  const json = (route, data, status = 200) => route.fulfill({ status, json: data });
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin) { state.unexpected.push(req.url()); return route.abort(); }
    const path = url.pathname;
    if (!path.startsWith('/api/')) return route.continue();
    if (path.startsWith('/api/entities/Member/')) return json(route, person(path.endsWith(secondId) ? 4 : 3));
    if (path === '/api/auth/tenant-user-me') return json(route, { authenticated: true, tenant: { id: tenant } });
    if (path.startsWith('/api/outlook/emails/')) return json(route, { emails: [{ id: 'email-one', subject: 'Preserved email subject',
      direction: 'inbound', from_name: 'Existing sender', sent_at: '2026-01-01T10:00:00Z', body_preview: 'Existing email preview' }] });
    if (path === '/api/outlook/sync') return json(route, { synced: 0 });
    if (path === '/api/crm/member-meetings') {
      assert.equal(req.headers()['x-tenant-id'], tenant);
      if (req.method() === 'GET') {
        if (url.searchParams.get('view') === 'members') return json(route, { members: [{ id: secondId, name: 'Second Attendee' }] });
        if (url.searchParams.get('view') === 'projects') return json(route, { boards: [{ id: id(40), name: 'Writable board', lists: [{ id: id(41), name: 'To do' }] }],
          canCreateBoard: !state.projectsDenied, nextPage: null }, state.projectsDenied ? 403 : 200);
        if (state.historyFailure) return json(route, { error: 'Synthetic history failure' }, 500);
        return json(route, { meetings: state.meetings.filter(m => m.attendees.some(a => a.id === url.searchParams.get('memberId'))), nextCursor: null });
      }
      const payload = req.postDataJSON();
      if (url.searchParams.get('view') === 'convert') {
        state.conversions.push(payload);
        if (state.failConversion) { state.failConversion = false; return json(route, { error: 'Synthetic project failure; meeting saved' }, 500); }
        state.meetings[0].actions = state.meetings[0].actions.map(a => a.id === payload.actionId
          ? { ...a, task_created: true, task_available: true, task_url: `/ProjectBoard/${id(40)}?cardId=${id(50)}` } : a);
        return json(route, { card: { id: id(50), board_id: id(40), list_id: id(41), title: 'Follow up' }, boardId: id(40), taskUrl: `/ProjectBoard/${id(40)}?cardId=${id(50)}` });
      }
      state.posts.push(payload);
      if (state.failValidation) { state.failValidation = false; return json(route, { error: 'Choose a valid timezone' }, 400); }
      if (state.failSave) { state.failSave = false; return json(route, { error: 'Synthetic save failure' }, 500); }
      state.meetings.push({ id: id(20), occurred_at: '2026-01-02T00:30:00Z', local_time: '2026-01-02T09:30:00',
        timezone: 'Asia/Tokyo', format: payload.format, location: payload.location, notes: payload.notes,
        created_by_name: 'Actual Recorder', created_at: '2026-01-03T10:45:00Z',
        attendees: payload.attendeeIds.map(n => ({ id: n, name: n === memberId ? 'First Attendee' : 'Second Attendee' })),
        actions: payload.actions.map((text, n) => ({ id: id(30 + n), text, task_created: false })) });
      return json(route, { meetingId: id(20), attendeeIds: payload.attendeeIds }, 201);
    }
    if (!['GET', 'HEAD'].includes(req.method())) {
      state.unexpected.push(`${req.method()} ${path}`); return json(route, { error: 'Unexpected write rejected' }, 599);
    }
    if (path.includes('gocardless-mandate')) return json(route, null, 404);
    if (path.includes('/admin/organizations')) return json(route, { organizations: [] });
    return json(route, []);
  });
  await page.goto(`${origin}/members/${memberId}?tab=communications`);
  await expect(page.getByTestId('tab-member-communications')).toHaveAttribute('data-state', 'active');
  await expect(page.getByText('Email History', { exact: true })).toBeVisible();
  await expect(page.getByText('Preserved email subject', { exact: true })).toBeVisible();
  await expect(page.getByTestId('meeting-open-composer')).toBeVisible();
  return { page, state };
}
async function fillMeeting(page, inPerson = false) {
  await page.getByTestId('meeting-open-composer').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByTestId('meeting-fixed-attendee')).toContainText('First Attendee');
  await page.getByTestId('meeting-local-time').fill('2026-01-02T09:30');
  await page.getByTestId('meeting-timezone').fill('Asia/Tokyo');
  await page.getByTestId('meeting-notes').fill('Private notes <script>never executed</script>');
  await page.getByTestId('meeting-action-0').fill('Follow up');
  if (inPerson) {
    await page.getByTestId('meeting-format').selectOption('in_person');
    await expect(page.getByTestId('meeting-location')).toHaveAttribute('required', '');
    await page.getByTestId('meeting-location').fill('Meeting room');
  } else await expect(page.getByTestId('meeting-location')).toHaveCount(0);
  await page.getByTestId('meeting-attendee-search').fill('Second');
  await page.getByTestId(`meeting-attendee-option-${secondId}`).click();
  await expect(page.getByTestId(`meeting-attendee-option-${secondId}`)).toHaveCount(0);
}
test('Communications preserves email and shared meetings with explicit attendees and original recorder', async () => {
  const { page, state } = await setup();
  try {
    await fillMeeting(page);
    await page.getByTestId('meeting-save').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    assert.equal(state.posts.length, 1); assert.deepEqual(state.posts[0].attendeeIds, [memberId, secondId]);
    assert.equal(state.posts[0].created_by_name, undefined);
    await expect(page.getByTestId(`meeting-item-${id(20)}`)).toContainText('02/01/2026');
    await expect(page.getByTestId(`meeting-item-${id(20)}`)).toContainText('Asia/Tokyo');
    await expect(page.getByTestId(`meeting-recorder-${id(20)}`)).toContainText('Actual Recorder');
    await expect(page.getByTestId(`meeting-recorder-${id(20)}`)).toContainText('02:45');
    await expect(page.getByTestId(`meeting-notes-${id(20)}`)).toContainText('<script>never executed</script>');
    await expect(page.getByText('Preserved email subject', { exact: true })).toBeVisible();
    await page.goto(`${origin}/members/${memberId}?tab=communications&meeting=${id(20)}`);
    await expect(page.getByText('Showing the linked meeting.')).toBeVisible();
    await expect(page.getByTestId(`meeting-item-${id(20)}`)).toBeVisible();
    await page.getByRole('button', { name: 'Show all meetings', exact: true }).click();
    await page.getByRole('link', { name: 'Second record' }).click();
    await expect(page.getByTestId(`meeting-item-${id(20)}`)).toContainText('First Attendee, Second Attendee');
    assert.deepEqual(state.errors, []); assert.deepEqual(state.unexpected, []);
  } finally { await page.close(); }
});
test('in-person validation and exact retries preserve draft without duplicate save; 400 remains editable', async () => {
  const { page, state } = await setup({ failSave: true, mobile: true });
  try {
    await fillMeeting(page, true);
    await page.getByTestId('meeting-save').click();
    await expect(page.getByTestId('meeting-save-error')).toContainText('Synthetic save failure');
    await expect(page.getByTestId('meeting-notes')).toBeDisabled();
    await page.getByTestId('meeting-retry-save').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    assert.deepEqual(state.posts[0], state.posts[1]); assert.equal(state.meetings.length, 1);
    await expect(page.getByTestId(`meeting-item-${id(20)}`)).toContainText('Meeting room');
    state.failValidation = true;
    await fillMeeting(page);
    await page.getByTestId('meeting-save').click();
    await expect(page.getByTestId('meeting-save-error')).toContainText('valid timezone');
    await expect(page.getByTestId('meeting-timezone')).toBeEnabled();
    assert.deepEqual(state.errors, []); assert.deepEqual(state.unexpected, []);
  } finally { await page.close(); }
});
test('follow-up conversion retries safely and navigates existing/new boards without sharing notes', async () => {
  const { page, state } = await setup({ failConversion: true });
  try {
    await fillMeeting(page); await page.getByTestId('meeting-save').click();
    await page.getByTestId(`meeting-create-task-${actionId}`).click();
    await page.getByTestId(`meeting-project-board-${actionId}`).selectOption(id(40));
    await page.getByTestId(`meeting-project-list-${actionId}`).selectOption(id(41));
    await page.getByTestId(`meeting-confirm-task-${actionId}`).click();
    await expect(page.getByRole('alert')).toContainText('meeting saved');
    await expect(page.getByTestId(`meeting-notes-${id(20)}`)).toContainText('Private notes');
    await page.getByTestId(`meeting-confirm-task-${actionId}`).click();
    const link = page.getByTestId(`meeting-action-link-${actionId}`);
    await expect(link).toBeVisible();
    assert.equal(state.conversions.length, 2);
    assert.deepEqual(state.conversions[0], state.conversions[1]);
    assert.equal(state.conversions[0].notes, undefined);
    const popupPromise = page.waitForEvent('popup'); await link.click(); const popup = await popupPromise;
    await expect(popup.getByRole('heading', { name: 'Project destination' })).toBeVisible(); await popup.close();
    assert.deepEqual(state.errors, []); assert.deepEqual(state.unexpected, []);
  } finally { await page.close(); }
  const next = await setup();
  try {
    await fillMeeting(next.page); await next.page.getByTestId('meeting-save').click();
    await next.page.getByTestId(`meeting-create-task-${actionId}`).click();
    await next.page.getByRole('button', { name: 'New board', exact: true }).click();
    await next.page.getByTestId(`meeting-new-board-${actionId}`).fill('Follow-ups');
    await next.page.getByTestId(`meeting-new-list-${actionId}`).fill('Actions');
    await next.page.getByTestId(`meeting-confirm-task-${actionId}`).click();
    await expect(next.page.getByTestId(`meeting-action-link-${actionId}`)).toBeVisible();
    assert.deepEqual(next.state.conversions[0], { memberId, actionId, newBoardName: 'Follow-ups', newListName: 'Actions' });
  } finally { await next.page.close(); }
});
test('failed history is not empty; recovery and unavailable Projects preserve recorded actions', async () => {
  const { page, state } = await setup({ historyFailure: true, projectsDenied: true });
  try {
    await expect(page.getByTestId('meeting-history-error')).toBeVisible();
    await expect(page.getByTestId('meeting-history-empty')).toHaveCount(0);
    state.historyFailure = false; await page.getByTestId('meeting-history-retry').click();
    await expect(page.getByTestId('meeting-history-empty')).toBeVisible();
    await fillMeeting(page); await page.getByTestId('meeting-save').click();
    await page.getByTestId(`meeting-create-task-${actionId}`).click();
    await expect(page.getByText('Loading Projects…')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
    await expect(page.getByTestId(`meeting-notes-${id(20)}`)).toContainText('Private notes');
    assert.equal(state.conversions.length, 0); assert.deepEqual(state.errors, []);
  } finally { await page.close(); }
});
