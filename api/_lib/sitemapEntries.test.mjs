// /sitemap.xml and the admin Site Map page must list exactly the same addresses.
// Run: node --test api/_lib/sitemapEntries.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSitemapHandler } from '../public/sitemap.xml.js';
import { createPrerenderHandler } from '../_routes/public/prerender.js';

const tenant = { id: 'alpha', name: 'Alpha', domain: 'alpha.test', settings: { allow_search_indexing: true } };
const page = (id, extra = {}) => ({ id, slug: id, title: `Title ${id}`, tenant_id: 'alpha', microsite_id: null,
  status: 'published', layout_type: 'public', builder_type: 'ai_static',
  static_html: `<h2>Content of ${id} for every visitor</h2>`, static_css: '', ...extra });

function fixture() {
  const own = { tenant_id: 'alpha', status: 'published' };
  return {
    tenant: [tenant],
    system_settings: [{ tenant_id: 'alpha', setting_key: 'public_home_page_slug', setting_value: 'chosen-home' }],
    microsite: [{ id: 'm1', tenant_id: 'alpha', name: 'Conference', path_prefix: 'conf', is_active: true, home_page_id: 'conf-home' }],
    event: [
      { ...own, id: 'e1', slug: 'open-day', title: 'Open day', member_group_id: null, is_private: false },
      { ...own, id: 'e2', slug: 'private-day', title: 'Private', member_group_id: null, is_private: true },
      { ...own, id: 'e3', slug: 'group-day', title: 'Group', member_group_id: 'g', is_private: false },
    ],
    blog_post: [{ ...own, id: 'a1', slug: 'story', title: 'Story', is_sample: true, guest_writer_id: 'w', published_date: '2026-01-01' }],
    news_post: [
      { ...own, id: 'n1', slug: 'current & new', title: 'Current', published_date: '2026-01-01', expiry_date: null },
      { ...own, id: 'n2', slug: 'old', title: 'Expired', published_date: '2020-01-01', expiry_date: '2020-02-01' },
    ],
    job_posting: [{ tenant_id: 'alpha', status: 'active', id: 'j1', title: 'Analyst', company_name: 'Acme' }],
    i_edit_page: [
      page('chosen-home'),
      page('about'),
      page('landing', { layout_type: 'public_no_chrome' }),
      page('2027-offer', { layout_type: 'public_no_chrome' }),
      page('conf-home', { microsite_id: 'm1', layout_type: 'public_no_chrome' }),
      page('members-only', { layout_type: 'member' }),
      page('draft', { layout_type: 'public_no_chrome', status: 'draft' }),
      page('elsewhere', { layout_type: 'public_no_chrome', tenant_id: 'beta' }),
    ],
  };
}

function database(tables, failTable) {
  return { async rpc() { return { error: { code: 'PGRST202' } }; }, from(table) {
    const filters = [];
    let single = false;
    const q = {
      select() { return q; }, order() { return q; }, limit() { return q; }, or() { return q; },
      eq(k, v) { filters.push(row => row[k] === v); return q; },
      ilike(k, v) { filters.push(row => row[k]?.toLowerCase() === v.toLowerCase()); return q; },
      is(k, v) { filters.push(row => (row[k] ?? null) === v); return q; },
      in(k, v) { filters.push(row => v.includes(row[k])); return q; },
      not(k, op, v) { filters.push(row => (row[k] ?? null) !== v); return q; },
      single() { single = true; return q; }, maybeSingle() { single = true; return q; },
      then(resolve, reject) {
        const data = (tables[table] || []).filter(row => filters.every(f => f(row)));
        return Promise.resolve(table === failTable ? { data: null, error: { message: 'unavailable' } }
          : { data: single ? data[0] || null : data, error: null }).then(resolve, reject);
      },
    };
    return q;
  } };
}

const response = () => ({
  headers: {}, statusCode: 200, setHeader(k, v) { this.headers[k] = v; },
  status(code) { this.statusCode = code; return this; }, end(body) { this.body = body; return this; },
  send(body) { this.body = body; return this; }, json(body) { this.body = body; return this; },
});

async function call({ tables = fixture(), failTable, resolved = tenant, format } = {}) {
  const res = response();
  await createSitemapHandler({ database: database(tables, failTable), resolveTenant: async () => resolved })(
    { method: 'GET', query: format ? { format } : {}, headers: { host: 'alpha.test' } }, res);
  return res;
}

const xmlLocs = xml => [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1]
  .replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&'));

test('page entries are exactly the XML addresses, including events and header-free pages', async () => {
  const xml = await call();
  const json = await call({ format: 'entries' });
  assert.equal(json.body.indexingEnabled, true);
  assert.match(json.headers['Cache-Control'], /no-store/);
  const locs = json.body.entries.map(e => e.loc);
  assert.deepEqual(locs, xmlLocs(xml.body));

  const paths = locs.map(loc => loc.replace('https://alpha.test', ''));
  for (const path of ['/', '/News', '/events/open-day', '/articles/guest/story', '/JobDetails?id=j1',
    '/about', '/landing', '/2027-offer', '/conf', '/conf/conf-home']) assert.ok(paths.includes(path), path);
  for (const path of ['/chosen-home', '/members-only', '/draft', '/elsewhere', '/events/private-day',
    '/events/group-day', '/NewsView?slug=old']) assert.ok(!paths.includes(path), path);

  assert.deepEqual([...new Set(json.body.entries.map(e => e.type))].sort(),
    ['articles', 'events', 'jobs', 'main', 'news', 'pages']);
  assert.ok(json.body.entries.every(e => e.title));
  assert.equal(json.body.entries.find(e => e.type === 'articles').sample, true);
});

test('indexing off publishes no list in either format', async () => {
  const resolved = { ...tenant, settings: {} };
  assert.equal((await call({ resolved })).statusCode, 404);
  const json = await call({ resolved, format: 'entries' });
  assert.equal(json.statusCode, 200);
  assert.deepEqual(json.body, { indexingEnabled: false, entries: [] });
});

test('a failed load is an error for the page, never a partial or empty list', async () => {
  for (const failTable of ['event', 'blog_post', 'news_post', 'job_posting', 'i_edit_page']) {
    const json = await call({ failTable, format: 'entries' });
    assert.equal(json.statusCode, 503, failTable);
    assert.equal(json.body.entries, undefined);
  }
  assert.equal((await call({ resolved: null, format: 'entries' })).statusCode, 404);
});

test('crawlers receive the content of header-free pages at their sitemap addresses', async () => {
  const handler = createPrerenderHandler({ database: database(fixture()), resolveTenant: async () => tenant });
  for (const [path, slug] of [['/landing', 'landing'], ['/2027-offer', '2027-offer'],
    ['/conf', 'conf-home'], ['/conf/conf-home', 'conf-home']]) {
    const res = response();
    await handler({ method: 'GET', url: path, query: { path }, headers: { host: 'alpha.test' } }, res);
    assert.equal(res.statusCode, 200, path);
    assert.match(res.body, new RegExp(`Content of ${slug} for every visitor`), path);
  }
});
