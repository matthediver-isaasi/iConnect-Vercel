import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPrerenderHandler } from '../_routes/public/prerender.js';
import { salesPageHtml } from './salesPrerender.js';
import { annualOnly, durationText } from '../../shared/salesSite.js';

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
  assert.match(home.body, /href="https:\/\/isaasi\.co\.uk\/signup"/);
  assert.match(home.body, /<h2>Thinking of moving from YourMembership\?<\/h2><p>[^<]+<\/p><p><a href="https:\/\/isaasi\.co\.uk\/iconnect\/yourmembership-alternative">Move beyond YourMembership<\/a>/);
  for (const [host, path] of [['iconn.app', '/other'], ['unknown.iconn.app', '/'], ['example.org', '/']]) {
    assert.equal((await crawl(host, path)).code, 404, host + path);
  }
});

test('published partnership details reach search engines, without prices', () => {
  const partnership = {
    name: 'Launch Partnership', shortDescription: 'With our team.', includedServices: ['Project management'],
    workshop: { description: 'We plan.', deliveryOptions: [{ label: 'Online' }] },
  };
  const html = salesPageHtml(partnership);
  assert.match(html, /Get started your way/);
  assert.match(html, /How are implementation fees paid/);
  assert.doesNotMatch(html, /three simple steps|£/);
  assert.doesNotMatch(salesPageHtml(null), /Launch Partnership/);
});

test('timeframes and monthly availability follow the published packages', () => {
  const pkg = (durationDays, durationType = 'calendar') => ({ durationDays, durationType, annualBillingEligible: true });
  assert.equal(durationText([pkg(90), pkg(30), pkg(60)]), '30, 60 or 90-day target implementation');
  assert.equal(durationText([pkg(30, 'working')]), '30 working-day target implementation');
  assert.equal(durationText([pkg(30), pkg(40, 'working')]), '30 calendar days or 40 working days target implementation');
  assert.equal(annualOnly({ packages: [pkg(30), { ...pkg(60), annualBillingEligible: false }] }), false);
});
