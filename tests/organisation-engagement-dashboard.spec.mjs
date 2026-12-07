import { test, expect } from '@playwright/test';
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import loadConfig from 'tailwindcss/loadConfig.js';
import { createOrganisationEngagementHandler } from '../api/crm/organisation-engagement.js';
import { engagementFixture, engagementContext, eid } from './fixtures/organisationEngagementDb.mjs';
import { __setRoleAccessOverlayForTests } from '../api/_lib/roleVisibility.js';

__setRoleAccessOverlayForTests([]);
const origin = 'http://organisation-engagement.fixture.test';
let script, parentScript, stylesheet;
test.beforeAll(async () => {
  const config = loadConfig(path.resolve('tailwind.config.ts'));
  config.content = ['client/src/components/crm/OrganisationEngagementTab.jsx', 'client/src/components/crm/OrganisationEngagementTables.jsx', 'client/src/components/crm/OrganisationMemberTimestamps.jsx',
    'client/src/components/crm/OrganisationCommunicationsSection.jsx',
    'client/src/components/ui/{button,card,badge,tabs}.jsx'];
  stylesheet = (await postcss([tailwindcss(config)]).process(readFileSync('client/src/index.css', 'utf8'), { from: path.resolve('client/src/index.css') })).css;
  const result = await build({
    stdin: { contents: `
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
      import Engagement from './client/src/components/crm/OrganisationEngagementTab.jsx';
      import {useOrganisationMemberTimestamps,OrganisationTimestampHeading,OrganisationMemberTimestamp} from './client/src/components/crm/OrganisationMemberTimestamps.jsx';
      import {Tabs,TabsList,TabsTrigger,TabsContent} from './client/src/components/ui/tabs';
      const client=new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false,gcTime:0}}});
      const root=createRoot(document.getElementById('root'));
      function Timestamps({props}){
        const query=useOrganisationMemberTimestamps({...props,enabled:true});
        return <section aria-label="Members timestamp fixture"><p>{query.data?.explanation}</p><table><thead><tr><th>Member</th><th><OrganisationTimestampHeading query={query}/></th></tr></thead>
          <tbody><tr><td>Member 20</td><td><OrganisationMemberTimestamp query={query} memberId="${eid(20)}"/></td></tr><tr><td>Member 21</td><td><OrganisationMemberTimestamp query={query} memberId="${eid(21)}"/></td></tr></tbody></table></section>;
      }
      function Harness(props){return <main><h1>Organisation CRM fixture</h1><Tabs defaultValue="engagement"><TabsList aria-label="Organisation record"><TabsTrigger value="members">Members</TabsTrigger><TabsTrigger value="engagement">Engagement</TabsTrigger></TabsList>
        <TabsContent value="members"><Timestamps props={props}/></TabsContent><TabsContent value="engagement"><Engagement {...props} onOpenMember={id=>window.__openedMember=id}/></TabsContent></Tabs></main>;}
      window.mountEngagement=(props={})=>root.render(<QueryClientProvider client={client}><Harness key={props.organizationId||'default'} organizationId="${eid(10)}" tenantId="${eid(1)}" viewerId="${eid(2)}" {...props}/></QueryClientProvider>);
      window.mountEngagement();
    `, resolveDir: process.cwd(), loader: 'jsx' },
    bundle: true, write: false, jsx: 'automatic', alias: { '@': path.resolve('client/src') },
    define: { 'process.env.NODE_ENV': '"test"' },
    plugins: [{ name: 'isolated-admin-fetch', setup(plugin) {
      plugin.onResolve({ filter: /[/\\]lib[/\\]adminFetch(?:\.js)?$/ }, () => ({ path: 'admin-fetch-fixture', namespace: 'fixture' }));
      plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
        contents: `export const adminFetch=(url,options={},tenant)=>fetch(url,{...options,headers:{...options.headers,'X-Tenant-Id':tenant}});`, loader: 'js',
      }));
    } }],
  });
  script = result.outputFiles[0].text;
  const parent = await build({
    stdin: { contents: `
      import React from 'react'; import {createRoot} from 'react-dom/client';
      import {QueryClient,QueryClientProvider} from '@tanstack/react-query'; import {MemoryRouter} from 'react-router-dom';
      import OrganisationDetailView from './client/src/components/OrganisationDetailView.jsx';
      window.__crmAccess={isAdmin:true,excluded:[]};
      window.__crmMembers=[{id:"${eid(20)}",first_name:"Member 20",last_name:"Fixture",email:"member20@example.test",role_id:"${eid(3)}",organization_id:"${eid(10)}",login_enabled:true}];
      const root=createRoot(document.getElementById('root'));
      const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0,refetchOnWindowFocus:false}}});
      window.mountEngagement=()=>root.render(<QueryClientProvider client={client}><MemoryRouter><OrganisationDetailView organization={{id:"${eid(10)}",name:"Fixture Organisation",tenant_id:"${eid(1)}"}} onBack={()=>{}}/></MemoryRouter></QueryClientProvider>);
      window.mountEngagement();
    `, resolveDir: process.cwd(), loader: 'jsx' },
    bundle: true, write: false, jsx: 'automatic', alias: { '@': path.resolve('client/src') },
    define: { 'process.env.NODE_ENV': '"test"' },
    plugins: [{ name: 'crm-parent-isolation', setup(plugin) {
      plugin.onResolve({ filter: /^@\/components\// }, args => {
        if (args.path.includes('/ui/') || /OrganisationEngagementTab|OrganisationMemberTimestamps/.test(args.path)) return;
        return { path: args.path, namespace: 'crm-stub' };
      });
      plugin.onResolve({ filter: /^@\/hooks\// }, args => ({ path: args.path, namespace: 'crm-hooks' }));
      plugin.onResolve({ filter: /^@\/contexts\/MemberTerminologyContext$/ }, () => ({ path: 'terminology', namespace: 'crm-hooks' }));
      plugin.onResolve({ filter: /^@\/pages\/customObjects\/RelatedRecordsPanel$/ }, () => ({ path: 'related', namespace: 'crm-stub' }));
      plugin.onResolve({ filter: /^@\/api\/base44Client$/ }, () => ({ path: 'base44', namespace: 'crm-hooks' }));
      plugin.onResolve({ filter: /[/\\]lib[/\\]adminFetch(?:\.js)?$/ }, () => ({ path: 'admin-fetch', namespace: 'crm-hooks' }));
      plugin.onLoad({ filter: /.*/, namespace: 'crm-stub' }, () => ({
        contents: `const Stub=()=>null;export default Stub;export const InvoicingAddressStatus=Stub,DryRunSimulationModal=Stub,OrganisationCommercial=Stub,CustomFieldFileDisplay=Stub,RelatedRecordsDefinitionState=Stub,RelatedRecordsPanel=Stub;export const useRelatedRecordDefinitions=()=>({panels:[],data:[],isFetching:false});`, loader: 'js',
      }));
      plugin.onLoad({ filter: /.*/, namespace: 'crm-hooks' }, () => ({
        contents: `
          export const useMemberAccess=()=>({isAdmin:window.__crmAccess.isAdmin,memberInfo:{id:"${eid(2)}",tenant_id:"${eid(1)}"},sessionValidated:true,isAccessReady:true,isFeatureExcluded:key=>window.__crmAccess.excluded.includes(key)});
          export const useInvoicingAddress=()=>({}); export const useRealtimeSubscription=()=>{};export const useZohoInboundUpdateNotifier=()=>{};
          export const CORE_FIELDS=[]; export const useOrgDetailLayout=()=>({layoutConfig:{cards:[],showTrainingFund:false},isLoading:false});export const mergeLayoutWithCustomFields=x=>x;
          export const useOrgFieldVisibilityRules=()=>({rulesConfig:{rules:[]}});export const evaluateVisibilityRules=()=>({});
          export const useDateFormat=()=>({formatDate:value=>String(value||'')});
          export const useWorkflowConfirmation=()=>({pendingWorkflows:[],dryRunResults:[]});
          export const useMemberTerminology=()=>({memberLabel:'Member',memberLabelPlural:'Members'});
          export const adminFetch=(url,options={},tenant)=>fetch(url,{...options,headers:{...options.headers,'X-Tenant-Id':tenant}});
          export const getActiveTenantId=()=>"${eid(1)}";
          export const base44={entities:new Proxy({},{get:(_,key)=>({list:async()=>key==='Member'?window.__crmMembers:key==='Role'?[{id:"${eid(3)}",name:'Fixture role'}]:[]})})};
        `, loader: 'js',
      }));
    } }],
  });
  parentScript = parent.outputFiles[0].text;
});
async function mount(page, options = {}) {
  const db = engagementFixture(), calls = [], unexpected = [], errors = [];
  // Synthetic RPC boundary only. The real read function is exercised separately
  // against disposable PostgreSQL, not reproduced as a JS recipient aggregator.
  db.communicationsReads = [];
  db.rpc = async (name, params) => {
    expect(name).toBe('crm_organisation_communications_v1');
    db.communicationsReads.push(params);
    const empty = { sent: 0, opened: 0, optOuts: 0 };
    return { data: { rows: [], total: 0, summary: empty, current: empty, previous: empty, undatedSent: 0 }, error: null };
  };
  db.tables.booking = [{ id: eid(100), tenant_id: eid(1), event_id: eid(50), attendee_email: 'member20@example.test',
    status: 'confirmed', checked_in_at: '2026-05-10T12:00:00Z' }];
  db.tables.blog_post = [{ id: eid(301), tenant_id: eid(1), title: 'Published fixture article', slug: 'published-fixture-article', author_id: eid(20), status: 'published', published_date: '2026-05-01' }];
  if (options.prepare) options.prepare(db);
  page.on('pageerror', error => errors.push(error.message));
  const handler = createOrganisationEngagementHandler({ db, getTenantContext: async () => engagementContext, hasAdminAccess: async () => true,
    now: () => new Date('2026-12-07T12:00:00Z') });
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (req.url() === `${origin}/`) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="en"><head><title>CRM engagement fixture</title><link rel="stylesheet" href="/fixture.css"><style>body{padding:16px;font-family:Arial,sans-serif}</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>' });
    if (url.pathname === '/fixture.js') return route.fulfill({ contentType: 'application/javascript', body: options.parent ? parentScript : script });
    if (url.pathname === '/fixture.css') return route.fulfill({ contentType: 'text/css', body: stylesheet });
    if (options.parent && url.pathname === `/api/admin/organizations/${eid(10)}/login-access`) return route.fulfill({
      contentType: 'application/json', body: JSON.stringify({ loginEnabled: true, canManage: true, provenance: {} }),
    });
    if (url.pathname !== '/api/crm/organisation-engagement') {
      unexpected.push(req.method() + ' ' + url.pathname);
      return route.fulfill({ status: 500, body: 'Unexpected fixture request' });
    }
    const query = Object.fromEntries(url.searchParams);
    calls.push({ query, method: req.method(), body: req.postDataJSON() });
    if (options.delay) await new Promise(resolve => setTimeout(resolve, options.delay));
    if (options.delayQuery) await options.delayQuery(query);
    const res = { code: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; },
      status(n) { this.code = n; return this; }, json(body) { this.body = body; return this; } };
    await handler({ method: req.method(), query, body: req.postDataJSON(), headers: req.headers() }, res);
    await route.fulfill({ status: res.code, headers: res.headers, contentType: 'application/json', body: JSON.stringify(res.body) }).catch(error => {
      // Scope changes abort communications reads deliberately.
      if (query.view !== 'communications') throw error;
    });
  });
  await page.goto(`${origin}/`);
  if (options.parent) await page.getByTestId('tab-engagement').click();
  await expect(page.getByRole('heading', { name: 'Organisation engagement', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: /Published fixture article/ })).toBeVisible();
  return { db, calls, unexpected, errors };
}
function category(page, title) { return page.getByRole('heading', { name: title, exact: true }).locator('..').locator('..').locator('..'); }

test('CRM tab integration remains gated and the standalone report stays independent', async ({ page }) => {
  const source = readFileSync('client/src/components/OrganisationDetailView.jsx', 'utf8');
  expect(source).toContain("isAdmin");
  expect(source).toContain("!isFeatureExcluded('crm.members')");
  expect(source).toContain('canViewEngagement && <TabsTrigger value="engagement"');
  expect(source).toContain('activeTab === \'engagement\' && canViewEngagement');
  expect(source).toContain('<OrganisationMemberTimestamp');
  const fixture = await mount(page);
  await expect(page.getByRole('tab', { name: 'Engagement', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('Confirmed attendance', { exact: false }).first()).toBeVisible();
  await expect(page.getByText(/Recorded resource views, not downloads/).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Logins', exact: true })).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: 'Last recorded tenant login', exact: true })).toHaveCount(0);
  await expect(page.getByRole('option', { name: 'Current academic year' })).toBeDisabled();
  expect(fixture.unexpected).toEqual([]); expect(fixture.errors).toEqual([]);
  await page.screenshot({ path: '/tmp/organisation-engagement-desktop.jpg' });
});
test('the actual Organisation record mounts Engagement and the truthful Members timestamp without removing role filtering', async ({ page }) => {
  const { errors, unexpected } = await mount(page, { parent: true });
  await expect(page.getByRole('heading', { name: 'Organisation engagement', exact: true })).toBeVisible();
  await page.getByTestId('tab-members').click();
  await expect(page.getByRole('columnheader', { name: 'Last platform activity', exact: true })).toBeVisible();
  await expect(page.getByTestId(`row-member-${eid(20)}`)).toContainText('May 1, 2026');
  await expect(page.getByText(/Latest stored platform activity, not a successful login/)).toBeVisible();
  await expect(page.getByTestId('button-add-org-member')).toBeVisible();
  await expect(page.getByTestId('select-role-filter')).toBeVisible();
  await expect(page.getByTestId('link-member-' + eid(20))).toBeVisible();
  expect(errors).toEqual([]); expect(unexpected).toEqual([]);
});
test('disabled filters and member focus show accurate totals and preserve organisation context', async ({ page }) => {
  const { calls, errors } = await mount(page);
  await expect(page.getByText('Member 21 Fixture', { exact: true })).toHaveCount(0);
  await page.getByLabel('Include disabled accounts').check();
  await expect(page.getByText('Member 21 Fixture', { exact: true })).toBeVisible();
  await page.getByRole('row').filter({ hasText: 'Member 20 Fixture' }).filter({ has: page.getByRole('button', { name: 'View activity' }) }).getByRole('button', { name: 'View activity' }).click();
  await expect(page.getByRole('heading', { name: 'Member activity detail' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Simple fixture event/ })).toHaveAttribute('target', '_blank');
  await expect(page.getByText('Matching records for this member').first()).toBeVisible();
  await page.getByRole('button', { name: 'Clear member focus' }).click();
  await expect(page.getByRole('heading', { name: 'Recorded participation' })).toBeVisible();
  expect(calls.some(c => c.query.memberId === eid(20) && c.query.includeDisabled === 'true')).toBe(true);
  expect(errors).toEqual([]);
});
test('settings persist annual start and explicit CoP classification and enable academic presets', async ({ page }) => {
  const { calls, errors } = await mount(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Academic year starts (MM-DD)').fill('04-01');
  await page.getByLabel('Explicit CoP classification').check();
  await page.getByRole('button', { name: 'Save settings', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Organisation engagement settings saved');
  await expect(page.getByText(/derived end date is March 31/)).toBeVisible();
  await expect(page.getByRole('option', { name: 'Current academic year' })).toBeEnabled();
  await page.getByLabel('Date range').selectOption('previous');
  await expect.poll(() => calls.at(-1)?.query.period).toBe('previous');
  expect(calls.find(c => c.method === 'PUT').body.copClassificationIds).toEqual([eid(40)]);
  expect(errors).toEqual([]);
});
test('invalid custom ranges hide old data and do not issue invalid API requests', async ({ page }) => {
  const { calls } = await mount(page);
  await page.getByLabel('Date range').selectOption('custom');
  await expect(page.getByRole('link', { name: /Published fixture article/ })).toHaveCount(0);
  await page.getByLabel('Start (UTC)').fill('2026-05-02');
  await page.getByLabel('End (UTC)').fill('2026-05-01');
  await expect(page.getByRole('alert')).toContainText('start on or before');
  expect(calls.some(c => c.query.period === 'custom')).toBe(false);
  await page.getByLabel('End (UTC)').fill('2026-05-31');
  await expect.poll(() => calls.at(-1)?.query.endDate).toBe('2026-05-31');
});
test('source failures and unavailable history are distinct and retry restores the source', async ({ page }) => {
  const { db } = await mount(page, { prepare(db) { db.fail.booking = 'XX000'; db.fail.member_lifecycle_login_evidence = 'PGRST205'; } });
  await expect(page.getByText('Source unavailable', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Logins', exact: true })).toHaveCount(0);
  delete db.fail.booking;
  await page.getByRole('button', { name: 'Retry source', exact: true }).click();
  await expect(page.getByRole('link', { name: /Simple fixture event/ })).toBeVisible();
});

test('Resources shows recorded views and member focus without inventing downloads', async ({ page }) => {
  const { calls, errors } = await mount(page, { prepare(db) {
    db.tables.resource.push({ id: eid(500), tenant_id: eid(1), title: 'A recorded resource' });
    db.tables.resource_view.push({ id: eid(501), tenant_id: eid(1), resource_id: eid(500),
      user_identifier: 'member20@example.test', is_member: true, viewed_at: '2026-05-03T12:00:00Z' });
  } });
  const resources = category(page, 'Resources');
  await expect(resources.getByRole('link', { name: /A recorded resource/ })).toHaveAttribute('href', `/Resources?resourceId=${eid(500)}`);
  await expect(resources.getByText('Recorded resource views', { exact: true })).toBeVisible();
  await expect(resources.getByText('Member 20 Fixture', { exact: true })).toBeVisible();
  await expect(resources.getByText('Recorded resource view (not a verified download)', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'View activity', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Member activity detail', exact: true })).toBeVisible();
  await expect(category(page, 'Resources').getByRole('link', { name: /A recorded resource/ })).toBeVisible();
  expect(calls.at(-1).query.memberId).toBe(eid(20));
  expect(errors).toEqual([]);
});

test('academic-year resources retain the period on detail pagination, member focus and year changes', async ({ page }) => {
  const { calls, errors } = await mount(page, { prepare(db) {
    db.tables.system_settings.push({ id: eid(600), tenant_id: eid(1), setting_key: 'crm_organisation_engagement',
      setting_value: JSON.stringify({ version: 1, revision: 'years', academicStart: '09-01', copClassificationIds: [] }) });
    for (const [year, date] of [['Previous', '2026-05-03T12:00:00Z'], ['Current', '2026-10-03T12:00:00Z']]) {
      const offset = year === 'Current' ? 100 : 0;
      db.tables.resource.push({ id: eid(500 + offset), tenant_id: eid(1), title: `${year} year resource` });
      for (let i = 0; i < 55; i++) db.tables.resource_view.push({ id: eid(1000 + offset + i),
        tenant_id: eid(1), resource_id: eid(500 + offset), user_identifier: 'member20@example.test',
        is_member: true, viewed_at: date });
    }
  } });
  await page.getByLabel('Date range').selectOption('current');
  const resources = category(page, 'Resources');
  await expect(resources.getByRole('link', { name: /Current year resource/ })).toHaveCount(50);
  await expect(resources.getByRole('link', { name: /Previous year resource/ })).toHaveCount(0);
  await expect(resources.getByText('Selected period: 2026-09-01 – 2027-08-31 (UTC)')).toBeVisible();
  await resources.getByRole('button', { name: 'Next page' }).click();
  await expect(resources.getByRole('link', { name: /Current year resource/ })).toHaveCount(5);
  await page.getByLabel('Date range').selectOption('previous');
  await expect(resources.getByRole('link', { name: /Previous year resource/ })).toHaveCount(50);
  await expect(resources.getByRole('link', { name: /Current year resource/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'View activity', exact: true }).click();
  await expect(category(page, 'Resources').getByRole('link', { name: /Previous year resource/ })).toHaveCount(50);
  expect(calls.some(c => c.query.period === 'current' && c.query.category === 'resources' && c.query.detailPage === '2')).toBe(true);
  expect(errors).toEqual([]);
});

test('the sixth Events statistic filters the Members list, supports clearing and respects date and account filters', async ({ page }) => {
  const { calls, errors } = await mount(page, { prepare(db) { db.tables.member.push(db.member(25)); } });
  const stat = () => category(page, 'Events').getByRole('button', { name: /Members with no registrations/ });
  await expect(stat()).toContainText('1');
  await stat().click();
  const members = page.getByRole('region', { name: 'Engagement members' });
  await expect(members.locator('tbody tr')).toHaveCount(1);
  await expect(members).toContainText('Member 25 Fixture');
  await expect(members).not.toContainText('Member 20 Fixture');
  await expect(stat()).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Clear registration filter' }).click();
  await expect(members.locator('tbody tr')).toHaveCount(2);
  await page.getByLabel('Include disabled accounts').check();
  await expect(stat()).toContainText('2');
  await stat().click();
  await expect(members.locator('tbody tr')).toHaveCount(2);
  await page.getByLabel('Date range').selectOption('custom');
  await page.getByLabel('Start (UTC)').fill('2027-01-01');
  await page.getByLabel('End (UTC)').fill('2027-12-31');
  await expect(stat()).toContainText('3');
  await expect(stat()).toHaveAttribute('aria-pressed', 'false');
  await stat().click();
  await expect(members.locator('tbody tr')).toHaveCount(3);
  expect(calls.some(c => c.query.eventRegistration === 'none' && c.query.includeDisabled === 'true' && c.query.period === 'custom')).toBe(true);
  expect(errors).toEqual([]);
});

test('Groups renders alphabetical group sections and alphabetically ordered members', async ({ page }) => {
  await mount(page, { prepare(db) {
    db.tables.member[0].first_name = 'Zoe';
    db.tables.member.push(db.member(25, { first_name: 'Amy' }));
    db.tables.system_settings.push({ id: eid(600), tenant_id: eid(1), setting_key: 'crm_organisation_engagement',
      setting_value: JSON.stringify({ version: 1, revision: 'fixture', academicStart: null, copClassificationIds: [eid(40)] }) });
    for (const [i, name] of [[0, 'Zebra group'], [1, 'Alpha group']]) {
      db.tables.member_group.push({ id: eid(700 + i), tenant_id: eid(1), classification_id: eid(40), name, is_active: true });
      for (const [j, id] of [eid(20), eid(25)].entries()) db.tables.member_group_assignment.push({
        id: eid(800 + i * 2 + j), tenant_id: eid(1), group_id: eid(700 + i), member_id: id, group_role: 'Member',
      });
    }
  } });
  await expect(category(page, 'Groups').getByRole('heading', { level: 4 })).toHaveText(['Alpha group (opens in a new tab)', 'Zebra group (opens in a new tab)']);
  for (const group of ['Alpha group', 'Zebra group']) {
    const section = page.getByRole('region', { name: `${group} group members`, exact: true });
    await expect(section.locator('li > span:first-child')).toHaveText(['Amy Fixture', 'Zoe Fixture']);
  }
});

test('Events uses descending event dates, including additional category pages', async ({ page }) => {
  await mount(page, { prepare(db) {
    for (let i = 0; i < 56; i++) {
      db.tables.event.push({ id: eid(1000 + i), tenant_id: eid(1), title: `Dated event ${i}`,
        start_date: new Date(Date.UTC(2026, 5, i + 1)).toISOString(), status: 'published', speaker_ids: [] });
      db.tables.booking.push({ id: eid(2000 + i), tenant_id: eid(1), event_id: eid(1000 + i),
        attendee_email: 'member20@example.test', status: 'confirmed' });
    }
  } });
  const events = category(page, 'Events');
  await expect(events.locator('tbody tr').first()).toContainText('Dated event 55');
  await events.getByRole('button', { name: 'Next page' }).click();
  await expect(events.locator('tbody tr').first()).toContainText('Dated event 5');
  await expect(events.locator('tbody tr').last()).toContainText('Simple fixture event');
});

test('Members sorting is accessible, server-wide and resets paging when direction changes', async ({ page }) => {
  const { calls, errors } = await mount(page, { prepare(db) {
    db.tables.member.push(...Array.from({ length: 60 }, (_, i) => db.member(3000 + i, { first_name: `Person ${60 - i}` })));
  } });
  const members = page.getByRole('region', { name: 'Engagement members' }).locator('..');
  await expect(members.getByRole('columnheader').first()).toHaveAttribute('aria-sort', 'ascending');
  await members.getByRole('button', { name: 'Next page' }).click();
  await expect(members.getByText('Page 2 of 2')).toBeVisible();
  await members.getByRole('button', { name: 'Sort Member descending', exact: true }).click();
  await expect(members.getByText('Page 1 of 2')).toBeVisible();
  await expect(members.locator('tbody tr').first()).toContainText('Person 60 Fixture');
  for (const label of ['Account', 'Last platform activity', 'Registrations', 'Attendances']) {
    await members.getByRole('button', { name: `Sort ${label} ascending`, exact: true }).click();
    await expect(members.getByRole('button', { name: `Sort ${label} descending`, exact: true })).toBeVisible();
    await members.getByRole('button', { name: `Sort ${label} descending`, exact: true }).click();
    await expect(members.getByRole('button', { name: `Sort ${label} ascending`, exact: true })).toBeVisible();
  }
  expect(calls.some(call => call.query.sortBy === 'attendances' && call.query.sortDirection === 'desc' && call.query.page === '1')).toBe(true);
  expect(errors).toEqual([]);
});
test('the Members timestamp uses platform activity without login evidence, never a false never-login date', async ({ page }) => {
  await mount(page, { prepare(db) { db.fail.member_lifecycle_login_evidence = 'PGRST205'; } });
  await page.getByRole('tab', { name: 'Members', exact: true }).click();
  const members = page.getByRole('region', { name: 'Members timestamp fixture' });
  await expect(members.getByRole('columnheader', { name: 'Last platform activity' })).toBeVisible();
  await expect(members.getByText('May 1, 2026', { exact: false }).first()).toBeVisible();
  await expect(members.getByText(/not a successful login/)).toBeVisible();
  await expect(members.getByText('Never', { exact: true })).toHaveCount(0);
});
test('the Members timestamp switches to actual tenant login evidence without inventing missing history', async ({ page }) => {
  await mount(page, { prepare(db) { db.tables.member_lifecycle_login_evidence.push({
    id: eid(900), tenant_id: eid(1), member_id: eid(20), occurred_at: '2026-05-02T10:00:00Z', source: 'password',
  }); } });
  await page.getByRole('tab', { name: 'Members', exact: true }).click();
  const members = page.getByRole('region', { name: 'Members timestamp fixture' });
  await expect(members.getByRole('columnheader', { name: 'Last login', exact: true })).toBeVisible();
  await expect(members.getByRole('row').filter({ hasText: 'Member 21' }).getByText('Not recorded', { exact: true })).toBeVisible();
});
test('member pagination beyond 1,000 stays in scope and organisation switching never displays stale evidence', async ({ page }) => {
  const { db } = await mount(page);
  db.tables.member.push(...Array.from({ length: 1001 }, (_, i) => db.member(1000 + i)));
  await page.getByLabel('Include disabled accounts').check();
  const nextMembers = page.getByRole('button', { name: 'Next page', exact: true }).first();
  await nextMembers.click();
  await expect(page.getByText('Member 1048 Fixture', { exact: true })).toBeVisible();
  await page.getByRole('row').filter({ hasText: 'Member 1048 Fixture' }).getByRole('button', { name: 'View activity' }).click();
  await expect(page.getByRole('heading', { name: 'Member activity detail' })).toBeVisible();
  await expect(page.getByText('Member activity focus: Member 1048 Fixture')).toBeVisible();
  db.tables.organization.push({ id: eid(600), tenant_id: eid(1), name: 'Empty second organisation' });
  await page.evaluate(id => window.mountEngagement({ organizationId: id }), eid(600));
  await expect(page.getByText('No currently linked members match these filters.')).toBeVisible();
  await expect(page.getByText('Member 1048 Fixture', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Published fixture article/ })).toHaveCount(0);
});
test('category pagination returns the second page and verified empty shows numerical zero rather than unavailability', async ({ page }) => {
  await mount(page, { prepare(db) {
    db.tables.booking = Array.from({ length: 61 }, (_, i) => ({ id: eid(1000 + i), tenant_id: eid(1),
      event_id: eid(50), attendee_email: 'member20@example.test', status: 'confirmed' }));
  } });
  const events = category(page, 'Events');
  await expect(events.getByText('61', { exact: true }).first()).toBeVisible();
  await events.getByRole('button', { name: 'Next page', exact: true }).click();
  await expect(events.getByText('51–61 of 61')).toBeVisible();
  await expect(events.getByRole('link', { name: /Simple fixture event/ })).toHaveCount(11);
});
test('narrow layout contains tables, filters remain labelled and accessibility has no serious violations', async ({ page }) => {
  const { errors } = await mount(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByLabel('Date range')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.addScriptTag({ path: path.resolve('node_modules/axe-core/axe.min.js') });
  const violations = await page.evaluate(async () => (await window.axe.run(document.querySelector('[aria-label="Organisation engagement"]'))).violations.filter(v => ['serious', 'critical'].includes(v.impact)).map(v => ({ id: v.id, nodes: v.nodes.map(n => ({ target: n.target, summary: n.failureSummary })) })));
  expect(violations).toEqual([]);
  expect(errors).toEqual([]);
});

function communications(page) { return page.locator('[aria-label="Organisation communications"]'); }
function communicationsFixture(db, { total = 104, previousSends = 40 } = {}) {
  db.rpc = async (name, p) => {
    expect(name).toBe('crm_organisation_communications_v1');
    db.communicationsReads.push(p);
    const scope = p.p_member_id ? 'Member campaign' : p.p_include_disabled ? 'Disabled included campaign' : 'Organisation campaign';
    return { data: {
      rows: Array.from({ length: Math.max(0, Math.min(50, total - (p.p_page - 1) * 50)) }, (_, i) => ({
        id: eid(1000 + (p.p_page - 1) * 50 + i), title: `${scope} ${(p.p_page - 1) * 50 + i + 1}`,
        subject: 'Retained campaign subject', date: '2026-12-01T12:00:00Z', sent: 12, opened: 6, optOuts: 1,
      })),
      total, summary: { sent: p.p_member_id ? 12 : 1248, opened: p.p_member_id ? 6 : 624, optOuts: p.p_member_id ? 1 : 104 },
      current: { sent: 80, opened: 20, optOuts: 2 }, previous: { sent: previousSends, opened: 0, optOuts: previousSends ? 1 : 0 },
      undatedSent: 2,
    }, error: null };
  };
}
test('Communications has independent 50-row paging, full totals, UTC trends and evidence definitions', async ({ page }) => {
  const { calls, errors } = await mount(page, { prepare(db) { communicationsFixture(db); } });
  const section = communications(page);
  await expect(section.locator('tbody tr')).toHaveCount(50);
  await expect(section.getByText('1–50 of 104 communications')).toBeVisible();
  await expect(section.locator('dl')).toContainText('1,248');
  await expect(section.locator('dl')).toContainText('624');
  await expect(section.locator('dl')).toContainText('50%');
  await expect(section.getByRole('region', { name: 'Communications comparison' })).toContainText('+100%');
  await expect(section.getByText(/Last 90 complete UTC days/)).toBeVisible();
  await expect(section.getByText(/Current Sep 8, 2026–Dec 6, 2026 UTC/)).toBeVisible();
  await expect(section.getByText(/Previous Jun 10, 2026–Sep 7, 2026 UTC/)).toBeVisible();
  await expect(section.getByText(/older cohorts have had longer/)).toBeVisible();
  await expect(section.getByText(/No campaign creation date is substituted/)).toBeVisible();
  await expect(section.getByText(/not a complete consent history/)).toBeVisible();
  const mainReads = calls.filter(c => !c.query.view).length;
  await section.getByRole('button', { name: 'Next communications page' }).click();
  await expect(section.getByText('51–100 of 104 communications')).toBeVisible();
  await expect(section.getByText('Organisation campaign 51', { exact: true })).toBeVisible();
  await expect(section.locator('dl')).toContainText('1,248');
  expect(calls.filter(c => !c.query.view)).toHaveLength(mainReads);
  await section.getByRole('button', { name: 'Next communications page' }).click();
  await expect(section.locator('tbody tr')).toHaveCount(4);
  await expect(section.getByRole('button', { name: 'Next communications page' })).toBeDisabled();
  await section.getByRole('button', { name: 'Previous communications page' }).click();
  await expect(section.getByText('51–100 of 104 communications')).toBeVisible();
  // Sort and Members-only filter must neither reset nor refetch communications.
  const communicationReads = calls.filter(c => c.query.view === 'communications').length;
  await page.getByRole('button', { name: 'Sort Member descending' }).click();
  await expect(page.getByRole('button', { name: 'Sort Member ascending' })).toBeVisible();
  await expect(section.getByText('51–100 of 104 communications')).toBeVisible();
  await category(page, 'Events').getByRole('button', { name: /Members with no registrations/ }).click();
  await expect(page.getByRole('button', { name: 'Clear registration filter' })).toBeVisible();
  await expect(section.getByText('51–100 of 104 communications')).toBeVisible();
  expect(calls.filter(c => c.query.view === 'communications')).toHaveLength(communicationReads);
  expect(calls.filter(c => c.query.view === 'communications').every(c => !('eventRegistration' in c.query) && !('page' in c.query))).toBe(true);
  expect(errors).toEqual([]);
});
test('Communications resets pages on scope changes and retains meaningful member metrics', async ({ page }) => {
  const { calls, errors } = await mount(page, { prepare(db) { communicationsFixture(db); } });
  const section = communications(page);
  await section.getByRole('button', { name: 'Next communications page' }).click();
  await expect(section.getByText('51–100 of 104 communications')).toBeVisible();
  await page.getByLabel('Include disabled accounts').check();
  await expect(section.getByText('Disabled included campaign 1', { exact: true })).toBeVisible();
  await expect(section.getByText('1–50 of 104 communications')).toBeVisible();
  await page.getByRole('row').filter({ hasText: 'Member 20 Fixture' }).filter({ has: page.getByRole('button', { name: 'View activity' }) }).getByRole('button', { name: 'View activity' }).click();
  await expect(section.getByText('Member campaign 1', { exact: true })).toBeVisible();
  await expect(section.locator('dl')).toContainText('Accepted sends');
  await expect(section.locator('dl')).not.toContainText('Matching records');
  await page.getByLabel('Date range').selectOption('custom');
  await expect(section).toHaveCount(0);
  await page.getByLabel('Start (UTC)').fill('2026-12-01');
  await page.getByLabel('End (UTC)').fill('2026-12-07');
  await expect(section.getByText('Disabled included campaign 1', { exact: true })).toBeVisible();
  await expect(section.getByText(/Selected period versus preceding equal-length period/)).toBeVisible();
  expect(calls.some(c => c.query.view === 'communications' && c.query.startDate === '2026-12-01' && c.query.endDate === '2026-12-07')).toBe(true);
  expect(errors).toEqual([]);
});
test('Communications distinguishes restricted, missing, failed, retried and verified-empty evidence', async ({ page }) => {
  const { db } = await mount(page, { prepare(db) { db.tables.role[0].excluded_features = ['communication.management']; } });
  const section = communications(page);
  await expect(section.getByText('Access restricted', { exact: true })).toBeVisible();
  expect(db.communicationsReads).toHaveLength(0);
  await expect(section.locator('dl')).toHaveCount(0);
  db.tables.role[0].excluded_features = [];
  db.rpc = async () => ({ error: { code: 'PGRST202' } });
  await page.getByLabel('Include disabled accounts').check();
  await expect(section.getByText('Not recorded', { exact: true })).toBeVisible();
  await expect(section.locator('dl')).toHaveCount(0);
  db.rpc = async () => ({ error: { code: 'XX000' } });
  await section.getByRole('button', { name: 'Retry source' }).click();
  await expect(section.getByText('Source unavailable', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: /Published fixture article/ })).toBeVisible();
  communicationsFixture(db, { total: 0, previousSends: 0 });
  db.rpc = async () => ({ data: { rows: [], total: 0, undatedSent: 0,
    summary: { sent: 0, opened: 0, optOuts: 0 }, current: { sent: 0, opened: 0, optOuts: 0 },
    previous: { sent: 0, opened: 0, optOuts: 0 } }, error: null });
  await section.getByRole('button', { name: 'Retry source' }).click();
  await expect(section.getByText('No recorded communications in this view.')).toBeVisible();
  await expect(section.getByText('No previous sends', { exact: true })).toBeVisible();
  await expect(section.getByText(/Infinity|NaN/)).toHaveCount(0);
  await expect(section.getByRole('button', { name: 'Next communications page' })).toBeDisabled();
});
test('Communications ignores stale responses after organisation and member switches and is accessible on phones', async ({ page }) => {
  const { db, errors, unexpected } = await mount(page, {
    prepare(db) {
      communicationsFixture(db);
      db.tables.organization.push({ id: eid(12), tenant_id: eid(1), name: 'Second fixture organisation' });
    },
    async delayQuery(query) { if (query.view === 'communications' && (query.memberId || query.communicationsPage === '2')) await new Promise(r => setTimeout(r, 300)); },
  });
  const section = communications(page);
  await section.getByRole('button', { name: 'Next communications page' }).click();
  await page.evaluate((organizationId) => window.mountEngagement({ organizationId }), eid(12));
  await expect(section.getByText('Organisation campaign 1', { exact: true })).toBeVisible();
  await page.waitForTimeout(400);
  await expect(section.getByText('Organisation campaign 51', { exact: true })).toHaveCount(0);
  await page.evaluate((organizationId) => window.mountEngagement({ organizationId }), eid(10));
  await page.getByRole('button', { name: 'View activity', exact: true }).click();
  await page.getByRole('button', { name: 'Clear member focus' }).click();
  await expect(section.getByText('Organisation campaign 1', { exact: true })).toBeVisible();
  await page.waitForTimeout(400);
  await expect(section.getByText('Member campaign 1', { exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(section.getByRole('region', { name: 'Communications records' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.addScriptTag({ path: path.resolve('node_modules/axe-core/axe.min.js') });
  const violations = await page.evaluate(async () => (await window.axe.run(document.querySelector('[aria-label="Organisation communications"]'))).violations.filter(v => ['serious','critical'].includes(v.impact)));
  expect(violations).toEqual([]);
  expect(errors).toEqual([]);
  expect(unexpected).toEqual([]);
});
