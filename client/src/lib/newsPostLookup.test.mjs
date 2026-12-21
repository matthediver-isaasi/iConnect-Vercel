import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchNewsPostBySlug, isNewsPostPubliclyVisible, pickVisibleNewsPost } from './newsPostLookup.js';

const NOW = new Date('2026-11-30T12:00:00Z');
const SLUG = 'graduate-futures-institute-welcomes-three-new-board-members';

const published = { id: 'pub', slug: SLUG, status: 'published', published_date: '2026-11-26T12:13:06Z', title: 'Board' };
const draftTwin = { id: 'draft', slug: SLUG, status: 'draft', published_date: '2026-11-25T14:22:35Z' };
const expiredTwin = { id: 'exp-twin', slug: SLUG, status: 'published', published_date: '2026-11-28T12:00:00Z', expiry_date: '2026-11-29T12:00:00Z' };
const expired = { id: 'exp', slug: 'expired-post', status: 'published', published_date: '2026-11-01T00:00:00Z', expiry_date: '2026-11-30T12:00:00Z' };
const archived = { id: 'arch', slug: 'archived-post', status: 'archived', published_date: '2026-11-01T00:00:00Z' };
const future = { id: 'future', slug: 'future-post', status: 'published', published_date: '2026-12-25T00:00:00Z' };
const draft = { id: 'd2', slug: 'draft-post', status: 'draft', published_date: null };

function notFound() {
  const err = new Error('Public API Error (404): News post not found');
  err.status = 404;
  return err;
}

// Simulates the generic entity API: server-side equality filters, then a row cap.
function fakeEntity(rows, { cap = 3 } = {}) {
  const calls = [];
  return {
    calls,
    async list(options = {}) {
      calls.push(options);
      let out = rows;
      if (options && typeof options === 'object' && options.filter) {
        out = out.filter((r) => Object.entries(options.filter).every(([k, v]) => r[k] === v));
      }
      return out.slice(0, options.limit ? Math.min(options.limit, cap) : cap);
    },
  };
}

function fakePublic(bySlug = {}) {
  const calls = [];
  return {
    calls,
    async getNewsPostBySlug(slug) {
      calls.push(slug);
      if (bySlug[slug]) return bySlug[slug];
      throw notFound();
    },
  };
}

test('logged-in lookup finds a post missing from a capped unfiltered list', async () => {
  const filler = Array.from({ length: 10 }, (_, i) => ({ id: `n${i}`, slug: `other-${i}`, status: 'published', published_date: '2026-01-01T00:00:00Z' }));
  const rows = [...filler, published];
  const entity = fakeEntity(rows, { cap: 3 });
  // An unfiltered list would not contain the post at all.
  assert.ok(!(await entity.list({})).some((r) => r.slug === SLUG));

  const publicApi = fakePublic();
  const post = await fetchNewsPostBySlug({ slug: SLUG, isAuthenticated: true, newsEntity: entity, publicApi, now: NOW });
  assert.equal(post?.id, 'pub');
  assert.deepEqual(entity.calls.at(-1).filter, { slug: SLUG, status: 'published' });
  assert.equal(publicApi.calls.length, 0);
});

test('logged-in lookup ignores a draft that shares the slug of the published post', async () => {
  const entity = fakeEntity([draftTwin, published]);
  const post = await fetchNewsPostBySlug({ slug: SLUG, isAuthenticated: true, newsEntity: entity, publicApi: fakePublic(), now: NOW });
  assert.equal(post?.id, 'pub');
  // Even if a server ignored the status filter, the draft twin is never chosen.
  assert.equal(pickVisibleNewsPost([draftTwin, published], SLUG, NOW)?.id, 'pub');
});

test('falls back to the public endpoint when the logged-in result is empty', async () => {
  const entity = fakeEntity([]);
  const publicApi = fakePublic({ [SLUG]: published });
  const post = await fetchNewsPostBySlug({ slug: SLUG, isAuthenticated: true, newsEntity: entity, publicApi, now: NOW });
  assert.equal(post?.id, 'pub');
  assert.deepEqual(publicApi.calls, [SLUG]);
});

test('falls back to the public endpoint when the logged-in request fails', async () => {
  const entity = { async list() { throw new Error('boom'); } };
  const publicApi = fakePublic({ [SLUG]: published });
  const original = console.error;
  console.error = () => {};
  try {
    const post = await fetchNewsPostBySlug({ slug: SLUG, isAuthenticated: true, newsEntity: entity, publicApi, now: NOW });
    assert.equal(post?.id, 'pub');
  } finally {
    console.error = original;
  }
});

test('draft, archived, expired, and future-dated posts stay hidden when logged in and logged out', async () => {
  for (const hidden of [draft, archived, expired, future]) {
    // Entity API that ignores filters entirely (worst case) still must not leak.
    const leakyEntity = { async list() { return [hidden]; } };
    const leakyPublic = { calls: [], async getNewsPostBySlug() { return hidden; } };
    assert.equal(await fetchNewsPostBySlug({ slug: hidden.slug, isAuthenticated: true, newsEntity: leakyEntity, publicApi: leakyPublic, now: NOW }), null);
    assert.equal(await fetchNewsPostBySlug({ slug: hidden.slug, isAuthenticated: false, newsEntity: leakyEntity, publicApi: leakyPublic, now: NOW }), null);
    // Normal endpoints: filtered out / 404.
    assert.equal(await fetchNewsPostBySlug({ slug: hidden.slug, isAuthenticated: true, newsEntity: fakeEntity([hidden]), publicApi: fakePublic(), now: NOW }), null);
    assert.equal(await fetchNewsPostBySlug({ slug: hidden.slug, isAuthenticated: false, newsEntity: fakeEntity([]), publicApi: fakePublic(), now: NOW }), null);
  }
});

test('logged-in slug lookup skips an expired row sharing the slug of a live published post', async () => {
  const entity = fakeEntity([expiredTwin, published]);
  const post = await fetchNewsPostBySlug({ slug: SLUG, isAuthenticated: true, newsEntity: entity, publicApi: fakePublic(), now: NOW });
  assert.equal(post?.id, 'pub');
  assert.equal(pickVisibleNewsPost([expiredTwin, published], SLUG, NOW)?.id, 'pub');
});

test('logged-out lookup uses the public endpoint only', async () => {
  const entity = fakeEntity([published]);
  const publicApi = fakePublic({ [SLUG]: published });
  const post = await fetchNewsPostBySlug({ slug: SLUG, isAuthenticated: false, newsEntity: entity, publicApi, now: NOW });
  assert.equal(post?.id, 'pub');
  assert.equal(entity.calls.length, 0);
});

test('non-404 public errors still surface', async () => {
  const publicApi = { async getNewsPostBySlug() { const e = new Error('500'); e.status = 500; throw e; } };
  await assert.rejects(fetchNewsPostBySlug({ slug: SLUG, isAuthenticated: false, newsEntity: fakeEntity([]), publicApi, now: NOW }));
});

test('visibility rule matches the public endpoint', () => {
  assert.equal(isNewsPostPubliclyVisible(published, NOW), true);
  assert.equal(isNewsPostPubliclyVisible({ ...published, published_date: null }, NOW), true);
  assert.equal(isNewsPostPubliclyVisible({ ...published, expiry_date: '2026-12-05T00:00:00Z' }, NOW), true);
  assert.equal(isNewsPostPubliclyVisible(expired, NOW), false);
  assert.equal(isNewsPostPubliclyVisible(archived, NOW), false);
  assert.equal(isNewsPostPubliclyVisible(draftTwin, NOW), false);
  assert.equal(isNewsPostPubliclyVisible(future, NOW), false);
  assert.equal(isNewsPostPubliclyVisible(null, NOW), false);
});
