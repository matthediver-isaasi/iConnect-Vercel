// Public privacy/support pages for the iConnect Check-In app: served statically
// on the apex domain only, to browsers and crawlers, without tenant routing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import middleware, { isApexStaticPage } from '../middleware.js';

const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const PAGES = ['/checkin-app/privacy', '/checkin-app/support'];
const CRAWLER = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const BROWSER = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1';

async function run(url, ua) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (target) => { calls.push(String(target)); return new Response('x', { status: 200 }); };
  try {
    const result = await middleware(new Request(url, { headers: { 'user-agent': ua, host: new URL(url).host } }));
    return { result, calls };
  } finally { globalThis.fetch = original; }
}

test('apex host matches only the two static pages', () => {
  for (const page of PAGES) {
    assert.equal(isApexStaticPage('iconn.app', page), true);
    assert.equal(isApexStaticPage('www.iconn.app', page), true);
    assert.equal(isApexStaticPage('client.iconn.app', page), false);
    assert.equal(isApexStaticPage('members.example.org', page), false);
  }
  assert.equal(isApexStaticPage('iconn.app', '/'), false);
  assert.equal(isApexStaticPage('iconn.app', '/checkin-app/other'), false);
});

test('middleware passes apex static pages straight through for crawlers and browsers', async () => {
  for (const page of PAGES) for (const ua of [CRAWLER, BROWSER]) {
    const { result, calls } = await run(`https://iconn.app${page}`, ua);
    assert.equal(result, undefined);
    assert.deepEqual(calls, []);
  }
});

test('tenant sites and the apex landing page keep their existing middleware behaviour', async () => {
  const tenantCrawler = await run('https://client.iconn.app/checkin-app/privacy', CRAWLER);
  assert.equal(tenantCrawler.calls.length, 1);
  assert.match(tenantCrawler.calls[0], /\/api\/public\/prerender\?/);
  const tenantBrowser = await run('https://client.iconn.app/checkin-app/privacy', BROWSER);
  assert.equal(tenantBrowser.result, undefined);
  assert.deepEqual(tenantBrowser.calls, []);
  const apexRoot = await run('https://iconn.app/', BROWSER);
  assert.equal(apexRoot.calls.length, 1);
  assert.match(apexRoot.calls[0], /\/api\/render\?/);
});

test('vercel rewrites serve the static files on the apex host before the SPA catch-all', () => {
  const rewrites = vercel.rewrites;
  const catchAll = rewrites.findIndex(r => r.source === '/((?!api/).*)');
  assert(catchAll > 0);
  for (const page of PAGES) {
    const index = rewrites.findIndex(r => r.source === page);
    assert(index >= 0 && index < catchAll, page);
    const rule = rewrites[index];
    assert.equal(rule.destination, `${page}.html`);
    assert.equal(rule.has.length, 1);
    assert.equal(rule.has[0].type, 'host');
    const hostPattern = new RegExp(`^${rule.has[0].value}$`);
    assert(hostPattern.test('iconn.app') && hostPattern.test('www.iconn.app'));
    assert(!hostPattern.test('client.iconn.app') && !hostPattern.test('iconnXapp'));
  }
});

test('static pages exist, are self-contained and link to each other', () => {
  const privacy = readFileSync(new URL('../client/public/checkin-app/privacy.html', import.meta.url), 'utf8');
  const support = readFileSync(new URL('../client/public/checkin-app/support.html', import.meta.url), 'utf8');
  for (const html of [privacy, support]) {
    assert.match(html, /^<!doctype html>/i);
    assert.doesNotMatch(html, /<script/i);
  }
  assert.match(privacy, /href="\/checkin-app\/support"/);
  assert.match(support, /href="\/checkin-app\/privacy"/);
  assert.match(privacy, /camera/i);
  assert.match(support, /Settings/);
  assert.match(support, /Lost or stolen device/);
});

test('owner-confirmed policy facts are filled and no placeholders remain', () => {
  const privacy = readFileSync(new URL('../client/public/checkin-app/privacy.html', import.meta.url), 'utf8');
  const support = readFileSync(new URL('../client/public/checkin-app/support.html', import.meta.url), 'utf8');
  for (const html of [privacy, support]) {
    assert.doesNotMatch(html, /OWNER TO SUPPLY|owner-placeholder|\[[A-Z ]{6,}/);
    assert.match(html, /hello@isaasi\.co\.uk/);
  }
  assert.match(privacy, /Last updated: \d{1,2} [A-Z][a-z]+ \d{4}/);
  assert.match(privacy, /isaasi Ltd/);
  assert.match(privacy, /124–128 City Road, London, EC1V 2NX, United Kingdom/);
  assert.match(privacy, /controls its own attendee and staff data/);
  assert.match(privacy, /Washington, D\.C\., United States/);
  assert.match(privacy, /Frankfurt, Germany/);
  assert.match(privacy, /No other provider receives data or logs/);
  assert.match(privacy, /Standard Contractual Clauses/);
  assert.match(privacy, /UK GDPR/);
  assert.match(privacy, /Information Commissioner's Office \(ICO\)/);
  assert.match(privacy, /client organisation's retention policy and instructions/);
  assert.match(privacy, /log retention of the Vercel and Supabase services/);
  assert.match(privacy, /Sign-in and security records: [^<]*not currently deleted automatically/);
  assert.match(support, /We aim to respond within two UK working days\./);
});
