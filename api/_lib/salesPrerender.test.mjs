import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPrerenderHandler } from '../_routes/public/prerender.js';

async function crawl(host, path) {
  const handler = createPrerenderHandler({ database: {}, resolveTenant: async () => null });
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(code) { this.code = code; return this; }, send(body) { this.body = body; return this; }, json(body) { this.body = body; return this; } };
  await handler({ method: 'GET', headers: { host }, query: { path } }, res);
  return res;
}

test('search engines get the sales page for the iconn.app front page only', async () => {
  const home = await crawl('iconn.app', '/?utm_source=x');
  assert.equal(home.code, 200);
  assert.match(home.body, /<h1>One platform\. A stronger member community\.<\/h1>/);
  assert.doesNotMatch(home.body, /£|\d+-day/);
  for (const [host, path] of [['iconn.app', '/other'], ['unknown.iconn.app', '/'], ['example.org', '/']]) {
    assert.equal((await crawl(host, path)).code, 404, host + path);
  }
});
