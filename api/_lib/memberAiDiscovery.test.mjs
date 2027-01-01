import test from 'node:test';
import assert from 'node:assert/strict';
import { balanceByFamily, isPastEvent, wantsUpcoming } from './memberAiDiscovery.js';
import { listSuggestions, SETTINGS_KEY } from './memberAiSuggestions.js';
import { buildOperations, selectItems } from './libraryPlan.js';

const now = new Date('2027-06-10T12:00:00Z');
const chunk = (content_type, source_id, extra = {}) => ({ id: `c-${source_id}`, content_type, source_id, ...extra });

test('past events are told apart by the workspace\u2019s own day, and left out when looking ahead', () => {
  const late = chunk('event', 'e', { start_date: '2027-06-09T23:30:00Z' });
  assert.equal(isPastEvent(late, { now, timezone: 'Europe/London' }), false);
  assert.equal(isPastEvent(late, { now, timezone: 'America/New_York' }), true);
  assert.equal(isPastEvent(chunk('news_post', 'n', { start_date: '2020-01-01' }), { now }), false);
  assert.equal(wantsUpcoming('What workshops or learning events are coming up?'), true);
  assert.equal(wantsUpcoming('What was covered at last year\u2019s conference?'), false);
});

test('each kind of content gets a place ahead of the rest', () => {
  const ranked = ['a', 'b', 'c'].map((id) => chunk('news_post', id))
    .concat(chunk('resource', 'r'), chunk('event', 'e'), chunk('blog_post', 'p'));
  assert.deepEqual(balanceByFamily(ranked).map((c) => c.source_id), ['a', 'b', 'r', 'e', 'p', 'c']);
});

/** Returns the rows asked for; visibility is decided by the stand-in below. */
const database = (rows) => ({
  from: () => {
    const filters = [];
    const query = {
      select: () => query, order: () => query, limit: () => query,
      eq: (key, value) => { if (key === 'tenant_id') filters.push((row) => row.tenant_id === value); return query; },
      in: (key, values) => { filters.push((row) => values.includes(row[key])); return query; },
      then: (resolve) => resolve({ data: rows.filter((row) => filters.every((f) => f(row))), error: null }),
    };
    return query;
  },
});
const rows = [
  chunk('news_post', 'n1', { tenant_id: 'w' }),
  chunk('resource', 'r1', { tenant_id: 'w', hidden: true }),
  chunk('event', 'e1', { tenant_id: 'w', start_date: '2027-01-01T10:00:00Z' }),
  chunk('news_post', 'x', { tenant_id: 'other' }),
];
const list = (settings) => listSuggestions({
  db: database(rows), tenantId: 'w', profile: { settings, timezone: 'Europe/London' },
  allowedContentTypes: ['news_post', 'resource', 'event'], visibilityCtx: { tenantId: 'w', now },
  revalidate: async ({ candidates }) => candidates.filter((c) => !c.hidden),
});

test('a card needs content this viewer can see; past events and other workspaces do not count', async () => {
  const suggestion = (id, order, ...sources) => ({ id, order, question: `Question ${id}?`, sources });
  const { cards } = await list({ [SETTINGS_KEY]: [
    suggestion('later', 2, { type: 'news_post', id: 'n1' }, { type: 'resource', id: 'r1' }),
    suggestion('hidden', 1, { type: 'resource', id: 'r1' }),
    suggestion('past', 3, { type: 'event', id: 'e1' }),
    suggestion('foreign', 4, { type: 'news_post', id: 'x' }),
  ] });
  assert.deepEqual(cards.map((c) => [c.id, c.sources]), [['later', ['news']]]);
  assert.equal(JSON.stringify(cards).includes('n1'), false);
});

test('without usable suggestions only general questions with visible content are offered', async () => {
  const { cards, types } = await list({});
  assert.deepEqual(types, ['news', 'resources', 'events']);
  assert.deepEqual(cards.map((c) => c.id), ['new', 'developments']);
});

test('library suggestions point at the workspace\u2019s own copies and skip unsupported ones', () => {
  const item = (library_key, type, title, content) => ({ library_key, type, title, content, status: 'active' });
  const items = [
    item('news-1', 'news', 'News one', { summary: 's', body: '<p>b</p>', publishedDaysAgo: 1 }),
    item('ask-1', 'ask_suggestion', 'What is new?', { order: 1, sources: ['news-1'] }),
    item('ask-2', 'ask_suggestion', 'Unsupported?', { order: 2, sources: ['gone'] }),
  ];
  const selection = selectItems(items, { plan: { code: 'enterprise', name: 'Enterprise', is_full_access: true }, assetIds: [] });
  const { operations } = buildOperations(selection, {
    tenantId: 'w', assets: [], publicUrl: (path) => path,
    context: { organisationName: 'Org', industryName: 'Industry', timezone: 'Europe/London', memberSingular: 'Member', memberPlural: 'Members', now },
  });
  const news = operations.find((op) => op.table === 'news_post');
  assert.deepEqual(operations.at(-1).items.map((s) => [s.question, s.sources]), [['What is new?', [{ type: 'news_post', id: news.row.id }]]]);
});
