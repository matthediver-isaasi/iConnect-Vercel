import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildEventCommercial, buildOrganisationCommercial, buildSalesDashboard, buildSalesReport,
  paginateSalesReport, parseSalesReportQuery, readSalesReportSource, salesReportCsv,
} from './salesReports.js';
import { createSalesReportsHandler } from '../_routes/sales/reports/index.js';

const fixture = {
  stages: [
    { id: 'open', name: 'Open', probability: 25, is_won: false, is_lost: false },
    { id: 'lost', name: 'Lost', probability: 0, is_won: false, is_lost: true },
  ],
  lossReasons: [{ id: 'price', name: 'Price' }],
  organisations: [{ id: 'org-a', name: 'Alpha' }, { id: 'org-b', name: 'Beta' }],
  opportunities: [
    { id: 'o-open', organization_id: 'org-a', stage_id: 'open', owner_id: 'u1', name: 'Pipeline',
      value_minor: 10001, currency: 'GBP', expected_close_date: '2026-02-01', created_at: '2026-01-01T00:00:00Z' },
    { id: 'o-lost', organization_id: 'org-a', stage_id: 'lost', loss_reason_id: 'price', owner_id: 'u1',
      name: 'Lost', value_minor: 500, currency: 'GBP', lost_at: '2026-02-03T00:00:00Z', created_at: '2026-01-01T00:00:00Z' },
    { id: 'o-sale', organization_id: 'org-b', stage_id: 'open', owner_id: 'u2', name: 'Sale',
      value_minor: 2000, currency: 'USD', expected_close_date: '2025-01-01', created_at: '2026-01-01T00:00:00Z' },
  ],
  quotes: [
    { id: 'q1', quote_number: 'Q1', opportunity_id: 'o-sale', current_version: 1 },
    { id: 'q2', quote_number: 'Q2', opportunity_id: 'o-open', current_version: 1 },
  ],
  versions: [
    { id: 'v1', quote_id: 'q1', version_number: 1, status: 'converted', currency: 'USD',
      net_minor: 1000, tax_minor: 200, gross_minor: 1200, issued_at: '2026-02-01T00:00:00Z',
      event_snapshot: { id: 'event-1', title: 'Conference' } },
    { id: 'v2', quote_id: 'q2', version_number: 1, status: 'issued', currency: 'GBP',
      net_minor: 500, tax_minor: 100, gross_minor: 600, issued_at: '2026-02-02T00:00:00Z' },
  ],
  lines: [
    { id: 'l1', quote_version_id: 'v1', product_id: 'product-1',
      catalogue_snapshot: { category_id: 'category-1', event_id: 'event-1' } },
  ],
  sales: [{ id: 'sale-1', quote_id: 'q1', quote_version_id: 'v1', opportunity_id: 'o-sale',
    created_at: '2026-02-10T00:00:00Z' }],
  invoices: [{ sale_id: 'sale-1', provider: 'xero', provider_status: 'paid', provider_invoice_number: 'INV-1' }],
  allocations: [{ allocation_id: 'a1', sale_id: 'sale-1', event_reference_kind: 'simple',
    event_id: 'event-1', ticket_type_id: 'ticket', allocated: 10, named: 3, reserved: 2,
    released: 1, cancelled: 0, remaining: 9 }],
  events: [{ id: 'event-1', title: 'Conference',
    pricing_config: { ticket_classes: [
      { id: 'ticket', name: 'General', available_count: 20 },
      { id: 'untouched', name: 'Untouched', available_count: 5 },
    ] } }],
  complexEvents: [], complexTickets: [],
  bookings: [{ id: 'b1', event_id: 'event-1', ticket_class_id: 'ticket', status: 'confirmed' }],
  complexBookings: [],
  activities: [{ id: 'activity-1', opportunity_id: 'o-open', action: 'updated',
    summary: 'Pipeline updated', created_at: '2026-02-01T00:00:00Z' }],
  tasks: [{ id: 'task-1', opportunity_id: 'o-open', title: 'Follow up',
    due_at: '2020-01-01T00:00:00Z', completed_at: null }],
};

const filters = (input = {}) => parseSalesReportQuery({ mode: 'report', report: 'sales', ...input });

test('archiving excludes active pipeline totals without removing historical sales', () => {
  const archived = { ...fixture, opportunities: fixture.opportunities.map(row => ({
    ...row, archived_at: '2026-02-20T00:00:00Z',
  })) };
  const baseline = buildSalesReport(fixture, filters());
  const result = buildSalesReport(archived, filters());
  assert.deepEqual(buildSalesReport(archived, filters({report:'pipeline'})).details, []);
  assert.deepEqual(result.summary.pipeline, []);
  assert.deepEqual(result.details, baseline.details);
});

test('expected-close filters validate dates and ordering separately from report filters', () => {
  for (const query of [
    { expectedCloseFrom: '2026-02-30' }, { expectedCloseTo: '12/10/2026' },
    { expectedCloseFrom: '2026-10-12', expectedCloseTo: '2026-10-11' },
    { expectedCloseSort: 'invalid' },
  ]) assert.throws(() => parseSalesReportQuery({ view: 'dashboard', ...query }));
  const parsed = parseSalesReportQuery({ view: 'dashboard', expectedCloseFrom: '2026-10-12', expectedCloseSort: 'desc' });
  assert.equal(parsed.from, null);
  assert.equal(parsed.to, null);
  assert.equal(parsed.expectedCloseSort, 'desc');
});

test('dashboard sorts and filters the full expected-close set before limiting, without changing totals', async () => {
  const data = { ...fixture, opportunities: Array.from({ length: 12 }, (_, index) => ({
    ...fixture.opportunities[0], id: `close-${String(index + 1).padStart(2, '0')}`,
    expected_close_date: `2026-01-${String(index + 1).padStart(2, '0')}`,
  })) };
  data.opportunities.push({ ...data.opportunities[0], id: 'lost-close', stage_id: 'lost' });
  const handler = createSalesReportsHandler({
    loadSalesReportData: async () => data,
    loadSalesDashboardActivity: async () => [],
    getTenantContext: async () => ({ isAuthenticated: true, tenantId: 'tenant-a', tenantUserId: 'user-a' }),
  });
  async function dashboard(query) {
    const res = response();
    await handler({ method: 'GET', query: { view: 'dashboard', ...query } }, res);
    assert.equal(res.statusCode, 200);
    return res.body;
  }
  const asc = await dashboard({ expectedCloseFrom: '2026-01-01', expectedCloseTo: '2026-01-12' });
  const desc = await dashboard({ expectedCloseFrom: '2026-01-01', expectedCloseTo: '2026-01-12', expectedCloseSort: 'desc' });
  assert.equal(asc.expectedClosesTotal, 12);
  assert.equal(asc.expectedCloses.length, 8);
  assert.equal(asc.expectedCloses[0].date, '2026-01-01');
  assert.equal(desc.expectedCloses[0].date, '2026-01-12');
  assert.equal(desc.expectedCloses[7].date, '2026-01-05');
  const range = await dashboard({ expectedCloseFrom: '2026-01-03', expectedCloseTo: '2026-01-04' });
  assert.deepEqual(range.expectedCloses.map(row => row.date), ['2026-01-03', '2026-01-04']);
  assert.deepEqual(range.summary, asc.summary);
  assert.deepEqual(range.recentWins, asc.recentWins);
  assert.equal((await dashboard({ expectedCloseTo: '2026-01-01' })).expectedClosesTotal, 1);
  assert.equal((await dashboard({ expectedCloseFrom: '2027-01-01' })).expectedClosesTotal, 0);
});

test('default expected closes include today and break equal-date ties by id', () => {
  const today = new Date().toISOString().slice(0, 10);
  const data = { ...fixture, opportunities: ['z', 'a'].map(id => ({
    ...fixture.opportunities[0], id, expected_close_date: today,
  })) };
  const result = buildSalesReport(data, parseSalesReportQuery({ view: 'dashboard' }));
  assert.deepEqual(buildSalesDashboard(data, result).expectedCloses.map(row => row.id), ['a', 'z']);
});

test('weighted pipeline uses stage probability and keeps currencies separate', () => {
  const result = buildSalesReport(fixture, filters({ report: 'pipeline' }));
  assert.equal(result.details.find((row) => row.id === 'o-open').weightedValueMinor, 2500);
  assert.deepEqual(result.summary.quotes.map((row) => row.currency), ['GBP', 'USD']);
  assert.deepEqual(result.summary.sales.map((row) => row.currency), ['USD']);
});

test('pagination and CSV use the same stable filtered report rows', () => {
  const parsed = filters({ report: 'quotes', currency: 'GBP', pageSize: '1' });
  const result = buildSalesReport(fixture, parsed);
  const page = paginateSalesReport(result.details, parsed);
  assert.equal(page.total, 1);
  assert.equal(page.items[0].quoteId, 'q2');
  assert.match(salesReportCsv(result.details), /Q2/);
  assert.doesNotMatch(salesReportCsv(result.details), /Q1/);
});

test('conversion, losses, deal size, and sales cycle have explicit denominators', () => {
  const result = buildSalesReport(fixture, filters());
  assert.deepEqual(result.summary.conversion, {
    wonCount: 1, lostCount: 1, denominator: 2, conversionRateBps: 5000,
  });
  assert.deepEqual(result.summary.losses, [{ id: 'price', name: 'Price', count: 1 }]);
  assert.equal(result.summary.dealSize[0].averageGrossMinor, 1200);
  assert.equal(result.summary.salesCycle.averageDays, 40);
});

test('organisation and event summaries use sales and allocation facts', () => {
  const result = buildSalesReport(fixture, filters());
  assert.equal(result.organisations.find((row) => row.id === 'org-b').values[0].grossMinor, 1200);
  const event = result.events.find((row) => row.id === 'event-1');
  assert.equal(event.saleCount, 1);
  assert.equal(event.allocations[0].available, 4);
});

test('view and frontend report key aliases normalize to supported reports', () => {
  assert.equal(parseSalesReportQuery({ view: 'dashboard' }).mode, 'dashboard');
  for (const report of ['owners', 'products', 'bundles', 'categories']) {
    assert.equal(parseSalesReportQuery({ view: 'report', report }).report, report);
  }
  assert.equal(parseSalesReportQuery({ view: 'report', report: 'loss_reasons' }).report, 'losses');
  assert.equal(parseSalesReportQuery({ view: 'report', report: 'deal_size' }).report, 'deal-size');
  assert.equal(parseSalesReportQuery({ view: 'report', report: 'sales_cycle' }).report, 'sales-cycle');
});

test('dashboard, organisation, and event builders expose frontend contract sections', () => {
  const result = buildSalesReport(fixture, filters());
  const dashboard = buildSalesDashboard(fixture, result);
  assert.equal(dashboard.byCurrency.find((row) => row.currency === 'USD').convertedValue, 1000);
  assert.equal(dashboard.byCurrency.find((row) => row.currency === 'USD').wonValue, 0, 'won is opportunity-stage based');
  assert.equal(dashboard.recentWins.length, 1);
  assert.equal(dashboard.recentActivity.length, 1);
  assert.equal(dashboard.overdueTasks, undefined, 'task progress uses its own access-scoped aggregate');
  assert.ok(Array.isArray(dashboard.outstandingQuotes));

  const organisation = buildOrganisationCommercial(fixture, result, 'org-b');
  assert.equal(organisation.opportunities.length, 1);
  assert.equal(organisation.sales.length, 1);
  assert.equal(organisation.invoices.length, 1);
  assert.equal(organisation.allocations.length, 1);

  const event = buildEventCommercial(fixture, result, 'event-1');
  assert.deepEqual(event.summary, {
    allocated: 10, named: 3, reserved: 2, unused: 4, confirmedBookings: 1,
    trueAvailability: 20, true_available: 20,
  });
  assert.equal(event.capacity[0].trueAvailability, 15);
  assert.equal(event.capacity.find((row) => row.id === 'untouched').trueAvailability, 5);
});

test('dashboard uses authoritative net amounts while report and organisation contracts stay gross-compatible', () => {
  const query = parseSalesReportQuery({ view: 'dashboard', expectedCloseFrom: '2020-01-01' });
  const result = buildSalesReport(fixture, query);
  const dashboard = buildSalesDashboard(fixture, result, query);
  const gbp = dashboard.byCurrency.find(row => row.currency === 'GBP');
  assert.equal(gbp.pipelineValue, 500, 'linked proposal replaces manual/gross-backed opportunity amount');
  assert.equal(gbp.weightedPipeline, 125);
  assert.equal(gbp.issuedValue, 500);
  assert.equal(dashboard.recentWins[0].value, 1000);
  assert.equal(dashboard.expectedCloses.find(row => row.id === 'o-sale').value, 1000);
  assert.equal(dashboard.outstandingQuotes[0].opportunityName, 'Pipeline');
  assert.equal(dashboard.outstandingQuotes[0].quoteNumber, 'Q2');
  assert.equal(dashboard.outstandingQuotes[0].organisationName, 'Alpha');
  assert.equal(dashboard.outstandingQuotes[0].date, '2026-02-02T00:00:00Z');
  const gbpQuery = parseSalesReportQuery({ view: 'dashboard', currency: 'GBP' });
  const single = buildSalesDashboard(fixture, buildSalesReport(fixture, gbpQuery), gbpQuery);
  assert.equal(single.summary.currency, 'GBP');
  assert.equal(single.summary.pipelineValue, 500);
  assert.equal(single.summary.weightedPipeline, 125);
  assert.equal(single.summary.issuedValue, 500);
  assert.equal(single.summary.issuedCount, 1);
  assert.equal(single.summary.wonValue, 0);
  assert.equal(buildOrganisationCommercial(fixture, result, 'org-b').summary.salesValue, 1200);
  assert.equal(buildSalesReport(fixture, filters({ report: 'pipeline' })).details.find(row => row.id === 'o-open').valueMinor, 10001);
});

test('outstanding eligibility, counts, zero amounts and missing net evidence remain explicit', () => {
  const data = structuredClone(fixture);
  for (let i = 0; i < 11; i++) {
    data.quotes.push({ id: `extra-${i}`, quote_number: i ? `P-${i}` : null, current_version: 1 });
    data.versions.push({ id: `extra-v-${i}`, quote_id: `extra-${i}`, version_number: 1,
      status: ['issued', 'sent', 'accepted'][i % 3], currency: i % 2 ? 'EUR' : 'GBP',
      net_minor: 0, tax_minor: 0, gross_minor: 0, issue_date: i ? '2026-02-03' : null });
  }
  // Accepted version with confirmed sale must still be excluded.
  data.versions[0].status = 'accepted';
  const query = parseSalesReportQuery({ view: 'dashboard' });
  let dashboard = buildSalesDashboard(data, buildSalesReport(data, query), query);
  assert.equal(dashboard.summary.outstandingQuotes, 12);
  assert.equal(dashboard.outstandingQuotes.some(row => row.quoteId === 'q1'), false);
  const zero = dashboard.outstandingQuotes.find(row => row.quoteId === 'extra-0');
  assert.equal(zero.netMinor, 0);
  assert.equal(zero.quoteNumber, null);
  assert.equal(zero.organisationName, null);
  assert.equal(zero.opportunityName, null);
  assert.equal(zero.date, null);
  data.versions.find(row => row.id === 'v2').net_minor = null;
  dashboard = buildSalesDashboard(data, buildSalesReport(data, query), query);
  assert.equal(dashboard.byCurrency.find(row => row.currency === 'GBP').issuedValue, null);
  assert.equal(dashboard.byCurrency.find(row => row.currency === 'GBP').pipelineValue, null);
  assert.equal(dashboard.outstandingQuotes.find(row => row.quoteId === 'q2').netMinor, null);
  assert.equal(dashboard.byCurrency.find(row => row.currency === 'EUR').sentValue, 0);
  assert.equal(dashboard.byCurrency.find(row => row.currency === 'EUR').sentCount, 2);
});

test('dashboard excludes archived parents locally and restores them on a fresh endpoint read', async () => {
  const data = {
    quotes: [
      { id: 'active', quote_number: 'ACTIVE' },
      { id: 'archived', quote_number: 'ARCHIVED', archived_at: '2026-02-20T00:00:00Z' },
    ],
    versions: [
      { id: 'active-v', quote_id: 'active', version_number: 1, status: 'issued', currency: 'GBP',
        net_minor: 10000, tax_minor: 2000, gross_minor: 12000 },
      { id: 'archived-v', quote_id: 'archived', version_number: 1, status: 'sent', currency: 'GBP',
        net_minor: 5000, tax_minor: 1000, gross_minor: 6000 },
    ],
  };
  const handler = createSalesReportsHandler({
    loadSalesReportData: async () => structuredClone(data),
    loadSalesDashboardActivity: async () => [],
    getTenantContext: async () => ({ isAuthenticated: true, tenantId: 'tenant-a', tenantUserId: 'user-a' }),
  });
  const read = async () => {
    const res = response();
    await handler({ method: 'GET', query: { view: 'dashboard' } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['Cache-Control'], 'private, no-store');
    return res.body;
  };
  const before = structuredClone(data);
  let dashboard = await read();
  assert.equal(dashboard.summary.issuedValue, 10000);
  assert.equal(dashboard.summary.sentCount, 0);
  assert.equal(dashboard.summary.outstandingQuotes, 1);
  assert.equal(dashboard.byCurrency[0].issuedValue, 10000);
  assert.equal(dashboard.byCurrency[0].sentValue, 0);
  assert.match(dashboard.definitions.description, /Archived records are excluded/);
  assert.deepEqual(dashboard.outstandingQuotes.map(row => row.quoteId), ['active']);
  assert.deepEqual(data, before, 'reporting must not mutate archived records');
  const history = buildSalesReport(data, filters({ report: 'quotes' }));
  assert.equal(history.details.length, 2);
  assert.equal(history.summary.quotes[0].netMinor, 15000);
  assert.match(salesReportCsv(history.details), /ARCHIVED/);

  data.quotes[1].archived_at = null;
  dashboard = await read();
  assert.equal(dashboard.summary.issuedValue, 10000);
  assert.equal(dashboard.summary.sentValue, 5000);
  assert.equal(dashboard.summary.sentCount, 1);
  assert.equal(dashboard.summary.outstandingQuotes, 2);
  assert.equal(dashboard.byCurrency[0].sentValue, 5000);
  assert.deepEqual(dashboard.outstandingQuotes.map(row => row.quoteId), ['active', 'archived']);
  assert.deepEqual(buildSalesReport(data, filters({ report: 'quotes' })).details, history.details);

  data.quotes.forEach(row => { row.archived_at = '2026-02-20T00:00:00Z'; });
  dashboard = await read();
  assert.equal(dashboard.summary.outstandingQuotes, 0);
  assert.deepEqual(dashboard.outstandingQuotes, []);
  assert.deepEqual(dashboard.byCurrency, []);
  assert.equal(dashboard.summary.issuedValue, null, 'no currency must not invent a scalar total');
  assert.equal(dashboard.summary.issuedCount, 0);
});

test('archive exclusion preserves latest immutable status, sale exclusion, currencies and net evidence', () => {
  const data = { quotes: [], versions: [], sales: [] };
  const add = (id, status, net, currency = 'GBP', archived = false) => {
    data.quotes.push({ id, archived_at: archived ? '2026-02-20T00:00:00Z' : null });
    data.versions.push({ id: `${id}-v`, quote_id: id, version_number: 1, status, currency,
      net_minor: net, tax_minor: 2000, gross_minor: 99000 });
  };
  for (const status of ['issued', 'sent', 'accepted']) {
    add(status, status, 10000);
    add(`archived-${status}`, status, 5000, 'GBP', true);
  }
  add('archived-missing', 'issued', null, 'GBP', true);
  add('archived-only-currency', 'issued', 5000, 'USD', true);
  add('zero', 'accepted', 0, 'EUR');
  add('missing', 'sent', null, 'CAD');
  for (const status of ['draft', 'declined', 'expired', 'superseded', 'converted']) add(status, status, 90000);
  add('sold', 'accepted', 80000);
  data.sales.push({ id: 'sale', quote_id: 'sold', quote_version_id: 'sold-v' });
  add('latest-declined', 'issued', 70000);
  data.versions.push({ ...data.versions.at(-1), id: 'declined-v2', version_number: 2, status: 'declined' });
  add('new-draft', 'sent', 4000);
  data.versions.push({ ...data.versions.at(-1), id: 'draft-v2', version_number: 2, status: 'draft' });
  const query = parseSalesReportQuery({ view: 'dashboard' });
  const report = buildSalesReport(data, query);
  const dashboard = buildSalesDashboard(data, report, query);
  assert.deepEqual(dashboard.outstandingQuotes.map(row => row.quoteId),
    ['issued', 'sent', 'accepted', 'zero', 'missing', 'new-draft']);
  assert.equal(dashboard.summary.outstandingQuotes, 6);
  assert.equal(dashboard.summary.currency, null);
  assert.equal(dashboard.summary.issuedValue, null);
  // One card per current status: draft revisions, declined and archived proposals are excluded,
  // and a recorded sale moves an accepted proposal into Converted.
  assert.deepEqual(dashboard.byCurrency.map(row => [row.currency,
    row.issuedValue, row.sentValue, row.acceptedValue, row.convertedValue]),
  [['CAD', 0, null, 0, 0], ['EUR', 0, 0, 0, 0], ['GBP', 10000, 10000, 10000, 170000]]);
  assert.deepEqual(['issued', 'sent', 'accepted', 'converted'].map(key => dashboard.summary[`${key}Count`]), [1, 2, 2, 2]);
  assert.equal(dashboard.outstandingQuotes.find(row => row.quoteId === 'zero').netMinor, 0);
  assert.equal(dashboard.outstandingQuotes.find(row => row.quoteId === 'missing').netMinor, null);

  // Archiving a confirmed sale cannot change historical sales/report/export contracts.
  const salesBefore = buildSalesReport(data, filters());
  data.quotes.find(row => row.id === 'sold').archived_at = '2026-02-20T00:00:00Z';
  const salesAfter = buildSalesReport(data, filters());
  assert.deepEqual(salesAfter.details, salesBefore.details);
  assert.deepEqual(salesAfter.summary, salesBefore.summary);
  assert.equal(salesReportCsv(salesAfter.details), salesReportCsv(salesBefore.details));
  assert.deepEqual(buildSalesDashboard(data, salesAfter, query).recentWins, dashboard.recentWins);
});

test('event report handler exposes reconciled allocation and true availability', async () => {
  const handler = createSalesReportsHandler({
    loadSalesReportData: async () => fixture,
    getTenantContext: async () => ({
      isAuthenticated: true, tenantId: 'tenant-a', tenantUserId: 'user-a',
    }),
  });
  const result = response();
  await handler({ method: 'GET', query: { view: 'report', report: 'events' } }, result);
  assert.equal(result.statusCode, 200);
  assert.equal(result.body.rows[0].allocated, 10);
  assert.equal(result.body.rows[0].named, 3);
  assert.equal(result.body.rows[0].unused, 4);
  assert.equal(result.body.rows[0].trueAvailability, 20);
});

function response() {
  return {
    statusCode: 0, body: null, headers: {},
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    send(body) { this.body = body; return this; },
  };
}

test('handler rejects unauthenticated reads and scopes its injected loader to tenant', async () => {
  const denied = createSalesReportsHandler({
    loadSalesReportData: async () => fixture,
    getTenantContext: async () => ({ isAuthenticated: false }),
  });
  const deniedResponse = response();
  await denied({ method: 'GET', query: {} }, deniedResponse);
  assert.equal(deniedResponse.statusCode, 401);

  let seenTenant;
  const handler = createSalesReportsHandler({
    loadSalesReportData: async (_db, tenantId) => { seenTenant = tenantId; return fixture; },
    getTenantContext: async () => ({
      isAuthenticated: true, tenantId: 'tenant-a', tenantUserId: 'user-a',
    }),
  });
  const allowedResponse = response();
  await handler({ method: 'GET', query: { mode: 'report', report: 'sales' } }, allowedResponse);
  assert.equal(allowedResponse.statusCode, 200);
  assert.equal(seenTenant, 'tenant-a');
  assert.equal(allowedResponse.body.metadata.money.unit, 'minor');
  assert.equal(allowedResponse.body.rows.length, 1);
  assert.equal(allowedResponse.body.items.length, 1);
  assert.equal(allowedResponse.body.pagination.total, 1);
  assert.ok(allowedResponse.body.columns.length > 0);
  assert.ok(allowedResponse.body.facets.currencies.length > 0);
});

function pagedDb(total) {
  return {
    from() {
      return {
        select() { return this; },
        eq() { return this; },
        order() { return this; },
        async range(from, to) {
          const count = Math.max(0, Math.min(to, total - 1) - from + 1);
          return { data: Array.from({ length: count }, (_, index) => ({ id: from + index })) };
        },
      };
    },
  };
}

test('bounded source reads return exact limits and reject any overflow', async () => {
  const exact = await readSalesReportSource(pagedDb(50000), 'opportunity', 'tenant-a');
  assert.equal(exact.length, 50000);
  await assert.rejects(
    readSalesReportSource(pagedDb(50001), 'opportunity', 'tenant-a'),
    /exceeds the maximum scan/,
  );
  await assert.rejects(
    readSalesReportSource(pagedDb(60000), 'opportunity', 'tenant-a'),
    /exceeds the maximum scan/,
  );
});

test('conversion endpoint real loader includes confirmed commercial sales', async () => {
  const tableData = {
    opportunity: fixture.opportunities,
    opportunity_stage: fixture.stages,
    opportunity_loss_reason: fixture.lossReasons,
    organization: fixture.organisations,
    sales_quote: fixture.quotes,
    sales_quote_version: fixture.versions,
    sales_quote_line: fixture.lines,
    sales_commercial_sale: fixture.sales,
    sales_accounting_invoice_link: fixture.invoices,
    sales_commercial_allocation_totals: fixture.allocations,
  };
  const db = {
    from(table) {
      return {
        select() { return this; },
        eq() { return this; },
        order() { return this; },
        async range(from, to) {
          return { data: (tableData[table] || []).slice(from, to + 1) };
        },
      };
    },
  };
  const handler = createSalesReportsHandler({
    db,
    getTenantContext: async () => ({
      isAuthenticated: true, tenantId: 'tenant-a', tenantUserId: 'user-a',
    }),
  });
  const result = response();
  await handler({ method: 'GET', query: { view: 'report', report: 'conversion' } }, result);
  assert.equal(result.statusCode, 200);
  assert.equal(result.body.rows[0].wonCount, 1);
  assert.equal(result.body.rows[0].conversionRateBps, 5000);
});
test('dashboard KPI rows split opportunity stages and proposal statuses, excluding archived records', () => {
  const stages = [
    { id: 'open', name: 'Open', probability: 50, is_won: false, is_lost: false },
    { id: 'won', name: 'Won', probability: 100, is_won: true, is_lost: false },
    { id: 'lost', name: 'Lost', probability: 0, is_won: false, is_lost: true },
  ];
  const opp = (id, stage_id, value_minor, extra = {}) => ({ id, stage_id, value_minor, currency: 'GBP',
    organization_id: 'org', owner_id: 'u', ...extra });
  const data = {
    stages,
    opportunities: [
      opp('open-1', 'open', 1000), opp('open-2', 'open', 3000),
      opp('won-1', 'won', 7000), opp('lost-1', 'lost', 500), opp('lost-2', 'lost', 1500),
      opp('archived-open', 'open', 90000, { archived_at: '2026-01-01T00:00:00Z' }),
      opp('archived-won', 'won', 90000, { archived_at: '2026-01-01T00:00:00Z' }),
      opp('usd-won', 'won', 2500, { currency: 'USD' }),
      // Linked sale evidence replaces the manual estimate on the won opportunity.
      opp('won-sale', 'won', 99999),
    ],
    quotes: [
      { id: 'q-issued', current_version: 1 }, { id: 'q-sent', current_version: 2 },
      { id: 'q-sold', current_version: 1, opportunity_id: 'won-sale' },
      { id: 'q-archived', current_version: 1, archived_at: '2026-01-01T00:00:00Z' },
      { id: 'q-draft', current_version: 2 },
    ],
    versions: [
      { id: 'v-issued', quote_id: 'q-issued', version_number: 1, status: 'issued', currency: 'GBP', net_minor: 100 },
      { id: 'v-sent-1', quote_id: 'q-sent', version_number: 1, status: 'superseded', currency: 'GBP', net_minor: 1 },
      { id: 'v-sent-2', quote_id: 'q-sent', version_number: 2, status: 'sent', currency: 'GBP', net_minor: 200 },
      { id: 'v-sold', quote_id: 'q-sold', version_number: 1, status: 'accepted', currency: 'GBP', net_minor: 4000 },
      { id: 'v-archived', quote_id: 'q-archived', version_number: 1, status: 'issued', currency: 'GBP', net_minor: 9999 },
      { id: 'v-draft-1', quote_id: 'q-draft', version_number: 1, status: 'issued', currency: 'GBP', net_minor: 9999 },
      { id: 'v-draft-2', quote_id: 'q-draft', version_number: 2, status: 'draft', currency: 'GBP', net_minor: 9999 },
    ],
    sales: [{ id: 'sale', quote_id: 'q-sold', quote_version_id: 'v-sold', opportunity_id: 'won-sale' }],
  };
  const query = parseSalesReportQuery({ view: 'dashboard' });
  const dashboard = buildSalesDashboard(data, buildSalesReport(data, query), query);
  const gbp = dashboard.byCurrency.find(row => row.currency === 'GBP');
  assert.deepEqual([gbp.pipelineValue, gbp.weightedPipeline, gbp.openCount], [4000, 2000, 2]);
  assert.deepEqual([gbp.wonValue, gbp.wonCount, gbp.lostValue, gbp.lostCount], [11000, 2, 2000, 2]);
  assert.deepEqual([gbp.issuedValue, gbp.issuedCount, gbp.sentValue, gbp.sentCount], [100, 1, 200, 1]);
  assert.deepEqual([gbp.acceptedValue, gbp.acceptedCount, gbp.convertedValue, gbp.convertedCount], [0, 0, 4000, 1]);
  const usd = dashboard.byCurrency.find(row => row.currency === 'USD');
  assert.deepEqual([usd.wonValue, usd.wonCount, usd.issuedCount], [2500, 1, 0]);
  assert.equal(dashboard.summary.currency, null, 'multiple currencies show By currency');
  assert.equal(dashboard.summary.wonValue, null);
  assert.equal(dashboard.summary.wonCount, 3);
  assert.equal(dashboard.summary.lostCount, 2);
  assert.equal(dashboard.summary.convertedCount, 1);

  // Unavailable evidence makes only the affected card unavailable, never zero.
  data.versions.find(row => row.id === 'v-sold').net_minor = null;
  data.versions.find(row => row.id === 'v-issued').net_minor = null;
  data.opportunities = data.opportunities.filter(row => row.currency === 'GBP');
  const single = buildSalesDashboard(data, buildSalesReport(data, query), query);
  assert.equal(single.summary.currency, 'GBP');
  assert.equal(single.summary.wonValue, null);
  assert.equal(single.summary.convertedValue, null);
  assert.equal(single.summary.issuedValue, null);
  assert.equal(single.summary.convertedCount, 1);
  assert.equal(single.summary.sentValue, 200);
  assert.equal(single.summary.pipelineValue, 4000);
  assert.equal(single.summary.lostValue, 2000);
});

test('dashboard pipelineStages orders active stages, excludes inactive/archived, separates currencies, and preserves unavailable evidence', () => {
  const data = {
    stages: [
      { id: 's-late', name: 'Negotiation', position: 3, color: '#f59e0b', is_active: true, is_won: false, is_lost: false, created_at: '2026-01-03T00:00:00Z' },
      { id: 's-inactive', name: 'Retired', position: 0, color: '#94a3b8', is_active: false, is_won: false, is_lost: false, created_at: '2026-01-01T00:00:00Z' },
      { id: 's-tie-b', name: 'Qualified B', position: 1, color: '#3b82f6', is_active: true, is_won: false, is_lost: false, created_at: '2026-01-02T00:00:00Z' },
      { id: 's-tie-a', name: 'Qualified A', position: 1, color: '#2563eb', is_active: true, is_won: false, is_lost: false, created_at: '2026-01-01T00:00:00Z' },
      { id: 's-empty', name: 'Empty stage', position: 2, color: '#10b981', is_active: true, is_won: false, is_lost: false, created_at: '2026-01-04T00:00:00Z' },
      { id: 's-won', name: 'Closed Won', position: 4, color: '#22c55e', is_active: true, is_won: true, is_lost: false, created_at: '2026-01-05T00:00:00Z' },
    ],
    opportunities: [
      // Qualified A: proposal-backed GBP + manual EUR + archived GBP (excluded)
      { id: 'o-1', stage_id: 's-tie-a', value_minor: 99999, currency: 'GBP', organization_id: 'org', owner_id: 'u' },
      { id: 'o-2', stage_id: 's-tie-a', value_minor: 4500, currency: 'EUR', organization_id: 'org', owner_id: 'u' },
      { id: 'o-archived', stage_id: 's-tie-a', value_minor: 88000, currency: 'GBP', organization_id: 'org', owner_id: 'u', archived_at: '2026-02-01T00:00:00Z' },
      // Qualified B: one valid GBP and one unavailable GBP -> GBP total must be unavailable (null), never 0; USD stays numeric
      { id: 'o-3', stage_id: 's-tie-b', value_minor: 3000, currency: 'GBP', organization_id: 'org', owner_id: 'u' },
      { id: 'o-missing', stage_id: 's-tie-b', value_minor: null, currency: 'GBP', organization_id: 'org', owner_id: 'u' },
      { id: 'o-usd', stage_id: 's-tie-b', value_minor: 0, currency: 'USD', organization_id: 'org', owner_id: 'u' },
      // Negotiation: single GBP manual estimate
      { id: 'o-neg', stage_id: 's-late', value_minor: 7500, currency: 'GBP', organization_id: 'org', owner_id: 'u' },
      // Closed Won: linked sale net replaces manual value
      { id: 'o-won', stage_id: 's-won', value_minor: 50000, currency: 'GBP', organization_id: 'org', owner_id: 'u' },
      // Inactive stage opportunity must not appear in pipelineStages
      { id: 'o-retired', stage_id: 's-inactive', value_minor: 1000, currency: 'GBP', organization_id: 'org', owner_id: 'u' },
    ],
    quotes: [
      { id: 'q-1', opportunity_id: 'o-1', current_version: 1 },
      { id: 'q-won', opportunity_id: 'o-won', current_version: 1 },
    ],
    versions: [
      { id: 'v-1', quote_id: 'q-1', version_number: 1, status: 'issued', currency: 'GBP', net_minor: 12000, tax_minor: 2400, gross_minor: 14400 },
      { id: 'v-won', quote_id: 'q-won', version_number: 1, status: 'converted', currency: 'GBP', net_minor: 20000, tax_minor: 4000, gross_minor: 24000 },
    ],
    sales: [
      { id: 'sale-won', quote_id: 'q-won', quote_version_id: 'v-won', opportunity_id: 'o-won', created_at: '2026-02-10T00:00:00Z' },
    ],
  };
  const query = parseSalesReportQuery({ view: 'dashboard' });
  const dashboard = buildSalesDashboard(data, buildSalesReport(data, query), query);
  assert.deepEqual(
    dashboard.pipelineStages.map(stage => stage.stageId),
    ['s-tie-a', 's-tie-b', 's-empty', 's-late', 's-won', 'invoiced'],
    'active stages follow pipeline order (position, created_at, id), exclude inactive stages, and append Invoiced',
  );
  const qualifiedA = dashboard.pipelineStages[0];
  assert.equal(qualifiedA.count, 2);
  assert.deepEqual(qualifiedA.currencies, [
    { currency: 'EUR', count: 1, unavailableCount: 0, unavailable: false, valueMinor: 4500 },
    { currency: 'GBP', count: 1, unavailableCount: 0, unavailable: false, valueMinor: 12000 },
  ]);
  const qualifiedB = dashboard.pipelineStages[1];
  assert.equal(qualifiedB.count, 3);
  assert.deepEqual(qualifiedB.currencies, [
    { currency: 'GBP', count: 2, unavailableCount: 1, unavailable: true, valueMinor: null },
    { currency: 'USD', count: 1, unavailableCount: 0, unavailable: false, valueMinor: 0 },
  ]);
  const emptyStage = dashboard.pipelineStages[2];
  assert.equal(emptyStage.count, 0);
  assert.deepEqual(emptyStage.currencies, []);
  const negotiation = dashboard.pipelineStages[3];
  assert.equal(negotiation.count, 1);
  assert.deepEqual(negotiation.currencies, [
    { currency: 'GBP', count: 1, unavailableCount: 0, unavailable: false, valueMinor: 7500 },
  ]);
  const wonStage = dashboard.pipelineStages[4];
  assert.equal(wonStage.isWon, true);
  assert.equal(wonStage.count, 1);
  assert.deepEqual(wonStage.currencies, [
    { currency: 'GBP', count: 1, unavailableCount: 0, unavailable: false, valueMinor: 20000 },
  ]);
  const invoicedStage = dashboard.pipelineStages[5];
  assert.equal(invoicedStage.name, 'Invoiced');
  assert.equal(invoicedStage.isVirtual, true);
  assert.equal(invoicedStage.count, 0);
  assert.deepEqual(invoicedStage.currencies, []);
});

test('dashboard pipelineStages Invoiced option sums active whole-sale and scheduled invoices separately from Won', () => {
  const data = {
    stages: [
      { id: 's-won', name: 'Won', is_active: true, is_won: true, is_lost: false, position: 1 },
    ],
    opportunities: [
      { id: 'o-whole', name: 'Whole invoiced', organization_id: 'org-1', owner_id: 'u-1', stage_id: 's-won', currency: 'GBP', value_minor: 100000 },
      { id: 'o-sched', name: 'Partial scheduled', organization_id: 'org-1', owner_id: 'u-1', stage_id: 's-won', currency: 'GBP', value_minor: 1500000 },
      { id: 'o-uninvoiced', name: 'Won not invoiced', organization_id: 'org-1', owner_id: 'u-1', stage_id: 's-won', currency: 'GBP', value_minor: 50000 },
      { id: 'o-void', name: 'Voided invoice only', organization_id: 'org-1', owner_id: 'u-1', stage_id: 's-won', currency: 'GBP', value_minor: 20000 },
      { id: 'o-arch', name: 'Archived invoiced', organization_id: 'org-1', owner_id: 'u-1', stage_id: 's-won', currency: 'GBP', value_minor: 80000, archived_at: '2026-03-01T00:00:00Z' },
    ],
    quotes: [
      { id: 'q-whole', quote_number: 'Q1', opportunity_id: 'o-whole', current_version: 1 },
      { id: 'q-sched', quote_number: 'Q2', opportunity_id: 'o-sched', current_version: 1 },
      { id: 'q-uninvoiced', quote_number: 'Q3', opportunity_id: 'o-uninvoiced', current_version: 1 },
      { id: 'q-void', quote_number: 'Q4', opportunity_id: 'o-void', current_version: 1 },
      { id: 'q-arch', quote_number: 'Q5', opportunity_id: 'o-arch', current_version: 1 },
    ],
    versions: [
      { id: 'v-whole', quote_id: 'q-whole', version_number: 1, status: 'converted', currency: 'GBP', net_minor: 100000, tax_minor: 20000, gross_minor: 120000 },
      { id: 'v-sched', quote_id: 'q-sched', version_number: 1, status: 'converted', currency: 'GBP', net_minor: 1500000, tax_minor: 300000, gross_minor: 1800000 },
      { id: 'v-uninvoiced', quote_id: 'q-uninvoiced', version_number: 1, status: 'converted', currency: 'GBP', net_minor: 50000, tax_minor: 10000, gross_minor: 60000 },
      { id: 'v-void', quote_id: 'q-void', version_number: 1, status: 'converted', currency: 'GBP', net_minor: 20000, tax_minor: 4000, gross_minor: 24000 },
      { id: 'v-arch', quote_id: 'q-arch', version_number: 1, status: 'converted', currency: 'GBP', net_minor: 80000, tax_minor: 16000, gross_minor: 96000 },
    ],
    sales: [
      { id: 'sale-whole', quote_id: 'q-whole', quote_version_id: 'v-whole', opportunity_id: 'o-whole', created_at: '2026-02-10T00:00:00Z' },
      { id: 'sale-sched', quote_id: 'q-sched', quote_version_id: 'v-sched', opportunity_id: 'o-sched', created_at: '2026-02-11T00:00:00Z' },
      { id: 'sale-uninvoiced', quote_id: 'q-uninvoiced', quote_version_id: 'v-uninvoiced', opportunity_id: 'o-uninvoiced', created_at: '2026-02-12T00:00:00Z' },
      { id: 'sale-void', quote_id: 'q-void', quote_version_id: 'v-void', opportunity_id: 'o-void', created_at: '2026-02-13T00:00:00Z' },
      { id: 'sale-arch', quote_id: 'q-arch', quote_version_id: 'v-arch', opportunity_id: 'o-arch', created_at: '2026-02-14T00:00:00Z' },
    ],
    schedules: [
      { id: 'sch-1', sale_id: 'sale-sched', quote_version_id: 'v-sched', snapshot: { currency: 'GBP', netMinor: 750000, taxMinor: 150000, grossMinor: 900000 } },
      { id: 'sch-2', sale_id: 'sale-sched', quote_version_id: 'v-sched', snapshot: { currency: 'GBP', netMinor: 750000, taxMinor: 150000, grossMinor: 900000 } },
    ],
    invoices: [
      { id: 'inv-whole', sale_id: 'sale-whole', quote_version_id: 'v-whole', schedule_id: null, provider: 'xero', provider_status: 'paid' },
      { id: 'inv-sched-1', sale_id: 'sale-sched', quote_version_id: 'v-sched', schedule_id: 'sch-1', provider: 'xero', provider_status: 'authorised' },
      { id: 'inv-void', sale_id: 'sale-void', quote_version_id: 'v-void', schedule_id: null, provider: 'xero', provider_status: 'voided' },
      { id: 'inv-arch', sale_id: 'sale-arch', quote_version_id: 'v-arch', schedule_id: null, provider: 'xero', provider_status: 'paid' },
    ],
  };
  const query = parseSalesReportQuery({ view: 'dashboard' });
  const dashboard = buildSalesDashboard(data, buildSalesReport(data, query), query);
  const won = dashboard.pipelineStages.find(s => s.stageId === 's-won');
  const invoiced = dashboard.pipelineStages.find(s => s.stageId === 'invoiced');
  assert.equal(won.count, 4);
  assert.equal(won.currencies[0].valueMinor, 1670000);
  assert.equal(invoiced.count, 2);
  assert.deepEqual(invoiced.currencies, [
    { currency: 'GBP', count: 2, unavailableCount: 0, unavailable: false, valueMinor: 850000 },
  ]);
});
