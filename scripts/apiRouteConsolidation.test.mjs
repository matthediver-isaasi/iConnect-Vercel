import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { CONSOLIDATED_DOMAINS, generateRouterSource } from './sync-api-routers.mjs';
import { createDomainRouter, resolveDomainSegments } from '../api/_lib/domainRouter.js';

const ROOT = process.cwd();

const STANDALONE_EXCEPTION_PATHS = [
  'api/membership/member-amendments.js',
  'api/membership/member-start.js',
  'api/due-diligence/update-status.js',
  'api/reports/registrant-survey-email.js',
  'api/event-funnels/checkout.js',
  'api/event-funnels/invoices.js',
  'api/event-funnels/reversals.js',
  'api/sales/accounting/[...path].js',
  'api/sales/allocations/index.js',
  'api/sales/allocations/[...path].js',
  'api/sales/catalogue/[...path].js',
  'api/sales/quotes/index.js',
  'api/sales/quotes/[...path].js',
  'api/admin/form-submission-export-jobs/index.js',
  'api/admin/form-submission-export-jobs/process.js',
  'api/admin/form-submission-forwards.js',
  'api/admin/form-submissions-word-export.js',
  'api/admin/stripe-payout-report/index.js',
  'api/public/cookie-consent.js',
  'api/public/favicon.js',
  'api/public/fundraising/update-profile.js',
  'api/public/fundraising/upload-update-image.js',
  'api/public/manifest.js',
  'api/public/robots.txt.js',
  'api/public/sales-quote-entry.js',
  'api/public/sales-quote/[...path].js',
  'api/public/sitemap.xml.js',
  'api/cpd-certificate-templates/[id]/signatures.js',
  'api/cpd-certificate-templates/[id]/source.js',
  'api/cpd-certificate-templates/index.js',
  'api/email-campaigns/process-scheduled.js',
  'api/platform/backups/run.js',
  'api/platform/demo-tenants/operate.js',
  'api/zoom/attendance-auto-sync.js',
  'api/ai-compositions/edit.js',
  'api/ai-compositions/generate.js',
  'api/ai-compositions/images.js',
  'api/ai-compositions/seo.js',
  'api/article-briefs/publication-import.js',
  'api/fundraising/upload-update-file.js',
  'api/fundraising/upload-update-image.js',
];

const STANDALONE_EXCEPTION_URLS = [
  '/api/membership/member-amendments',
  '/api/membership/member-start',
  '/api/due-diligence/update-status',
  '/api/reports/registrant-survey-email',
  '/api/event-funnels/checkout',
  '/api/event-funnels/invoices',
  '/api/event-funnels/reversals',
  '/api/sales/accounting/settings',
  '/api/sales/allocations',
  '/api/sales/allocations/invite-1',
  '/api/sales/catalogue/item-1',
  '/api/sales/quotes',
  '/api/sales/quotes/quote-1/issue',
  '/api/admin/form-submission-export-jobs',
  '/api/admin/form-submission-export-jobs/process',
  '/api/admin/form-submission-forwards',
  '/api/admin/form-submissions-word-export',
  '/api/admin/stripe-payout-report',
  '/api/public/cookie-consent',
  '/api/public/favicon',
  '/api/public/fundraising/update-profile',
  '/api/public/fundraising/upload-update-image',
  '/api/public/manifest',
  '/api/public/robots.txt',
  '/api/public/sales-quote-entry',
  '/api/public/sales-quote/tok-1',
  '/api/public/sales-quote/tok-1/send-code',
  '/api/public/sitemap.xml',
  '/api/cpd-certificate-templates',
  '/api/cpd-certificate-templates/tpl-1/signatures',
  '/api/cpd-certificate-templates/tpl-1/source',
  '/api/email-campaigns/process-scheduled',
  '/api/platform/backups/run',
  '/api/platform/demo-tenants/operate',
  '/api/zoom/attendance-auto-sync',
  '/api/ai-compositions/edit',
  '/api/ai-compositions/generate',
  '/api/ai-compositions/images',
  '/api/ai-compositions/seo',
  '/api/article-briefs/publication-import',
  '/api/fundraising/upload-update-file',
  '/api/fundraising/upload-update-image',
];

const STANDALONE_SET = new Set([
  ...STANDALONE_EXCEPTION_PATHS,
  'api/public/directory-schema-contract.mjs',
  'api/public/formSubmissionCompatibility.helpers.mjs',
]);

function synthUrlAndParams(domainName, pattern) {
  const segs = [];
  const params = {};
  for (let i = 0; i < pattern.length; i++) {
    const tok = pattern[i];
    if (tok.static !== undefined) {
      segs.push(tok.static);
    } else {
      const val = `synth_${tok.param}_${i}`;
      segs.push(val);
      params[tok.param] = val;
    }
  }
  const url = segs.length ? `/api/${domainName}/${segs.join('/')}` : `/api/${domainName}`;
  return { url, suffix: segs.join('/'), params };
}

function rewriteSourceToRegExp(source) {
  if (source.includes(':path+')) {
    const escaped = source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(':path\\+', '(.+)');
    return new RegExp(`^${escaped}$`);
  }
  return new RegExp(`^${source}$`);
}

test('Layer 1 & 2: all 11 consolidated domain routers import cleanly and every moved route resolves identically via raw URL and Vercel rewrite', async () => {
  let totalRoutesChecked = 0;

  for (const domain of CONSOLIDATED_DOMAINS) {
    const mod = await import(`../api/${domain.name}/router.js`);
    assert.equal(typeof mod.default, 'function', `${domain.name}/router.js must export default handler`);
    assert.ok(Array.isArray(mod.routes) && mod.routes.length > 0, `${domain.name}/router.js must have routes`);

    const seenHandlers = new Set();
    for (const entry of mod.routes) {
      const { url, suffix, params } = synthUrlAndParams(domain.name, entry.pattern);

      const rawSegs = resolveDomainSegments({ url, query: {} }, domain.name, domain.queryParam);
      const rawMatch = mod.matchRoute(rawSegs);
      assert.ok(rawMatch, `Raw URL failed to match: ${url}`);
      assert.equal(typeof rawMatch.handler, 'function', `Handler not a function for ${url}`);
      assert.deepEqual(rawMatch.params, params, `Raw params mismatch for ${url}`);

      const rewriteQuery = suffix ? { [domain.queryParam]: suffix, extra: '1' } : { extra: '1' };
      const rewriteSegs = resolveDomainSegments({ url: `/api/${domain.name}/router`, query: rewriteQuery }, domain.name, domain.queryParam);
      const rewriteMatch = mod.matchRoute(rewriteSegs);
      assert.ok(rewriteMatch, `Rewrite query failed to match: ${url}`);
      assert.equal(rewriteMatch.handler, rawMatch.handler, `Handler mismatch between raw & rewrite for ${url}`);
      assert.deepEqual(rewriteMatch.params, params);

      seenHandlers.add(rawMatch.handler);
      totalRoutesChecked += 1;
    }
    assert.ok(seenHandlers.size >= mod.routes.length - 2, `Unexpected handler collision in ${domain.name}: ${seenHandlers.size} unique for ${mod.routes.length} routes`);
  }

  assert.equal(totalRoutesChecked, 674, `Expected 674 consolidated routes across 31 domains, got ${totalRoutesChecked}`);
});

test('Layer 1: domain router strips internal rewrite param, blocks param spoofing, and returns 404/400 safely', async () => {
  let capturedQuery = null;
  const router = createDomainRouter({
    prefix: 'projects',
    queryParam: '__projectsPath',
    // Package blocking has its own tests; keep this one away from the database.
    gate: { check: async () => null },
    routes: [
      {
        pattern: [{ static: 'cards' }, { param: 'cardId' }],
        handler: async (req, res) => {
          capturedQuery = { ...req.query };
          return res.status(200).json({ ok: true });
        },
      },
    ],
    notFoundMessage: 'Projects endpoint not found',
  });

  const makeRes = () => ({
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  });

  const resOk = makeRes();
  await router(
    { url: '/api/projects/router?__projectsPath=cards/real-id&cardId=spoofed&limit=10', query: { __projectsPath: 'cards/real-id', cardId: 'spoofed', limit: '10' } },
    resOk,
  );
  assert.equal(resOk.statusCode, 200);
  assert.deepEqual(capturedQuery, { cardId: 'real-id', limit: '10' });
  assert.equal('__projectsPath' in capturedQuery, false);

  const res404 = makeRes();
  await router({ url: '/api/projects/nonexistent', query: {} }, res404);
  assert.equal(res404.statusCode, 404);

  const res400 = makeRes();
  await router({ url: '/api/projects/cards/%E0%A4%A', query: {} }, res400);
  assert.equal(res400.statusCode, 400);
});

test('Layer 2: generated routers are in sync, use only literal static imports, and contain no custom bodyParser/config handlers', () => {
  execFileSync(process.execPath, ['scripts/sync-api-routers.mjs', '--check'], { stdio: 'pipe' });

  for (const domain of CONSOLIDATED_DOMAINS) {
    const routerPath = path.join(ROOT, 'api', domain.name, 'router.js');
    const src = fs.readFileSync(routerPath, 'utf8');
    assert.equal(src, generateRouterSource(domain, ROOT));
    assert.equal(/import\s*\(/.test(src), false, `${routerPath} must not use dynamic import()`);

    const routesRoot = path.join(ROOT, 'api', '_routes', domain.name);
    const stack = [routesRoot];
    while (stack.length) {
      const dir = stack.pop();
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) stack.push(full);
        else if (entry.name.endsWith('.js')) {
          const handlerSrc = fs.readFileSync(full, 'utf8');
          assert.equal(
            /export\s+const\s+config\b/.test(handlerSrc),
            false,
            `Handler with custom config must stay standalone: ${path.relative(ROOT, full)}`,
          );
        }
      }
    }
  }
});

test('Layer 3: vercel.json rewrites match all 483 consolidated routes, NEVER shadow any standalone exception or router itself, and preserve all functions/crons targets', async () => {
  const vercelConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  const rewrites = vercelConfig.rewrites || [];
  const routerRewrites = rewrites
    .filter((r) => /\/api\/[^/]+\/router/.test(r.destination))
    .map((r) => ({ ...r, re: rewriteSourceToRegExp(r.source) }));

  // 1. Every consolidated route matches its own domain router rewrite
  for (const domain of CONSOLIDATED_DOMAINS) {
    const mod = await import(`../api/${domain.name}/router.js`);
    for (const entry of mod.routes) {
      const { url } = synthUrlAndParams(domain.name, entry.pattern);
      const matched = routerRewrites.filter((r) => r.re.test(url));
      assert.equal(matched.length, 1, `Expected exactly 1 router rewrite for ${url}, got ${matched.length}`);
      assert.ok(matched[0].destination.startsWith(`/api/${domain.name}/router`), `Wrong destination for ${url}: ${matched[0].destination}`);
    }
    // Router endpoint itself must not match a self-looping rewrite (for regex-based domains)
    const routerSelfUrl = `/api/${domain.name}/router`;
    const selfMatches = routerRewrites.filter((r) => r.source.includes('(?!router$') && r.re.test(routerSelfUrl));
    assert.equal(selfMatches.length, 0, `Router self-loop detected for ${routerSelfUrl}`);
  }

  // 2. NO standalone exception URL is shadowed by any domain router rewrite
  for (const exUrl of STANDALONE_EXCEPTION_URLS) {
    const shadowed = routerRewrites.filter((r) => r.re.test(exUrl));
    assert.equal(shadowed.length, 0, `Standalone exception ${exUrl} is shadowed by rewrite: ${JSON.stringify(shadowed[0]?.source)}`);
  }

  // 3. Every standalone exception file still exists on disk
  for (const exPath of STANDALONE_EXCEPTION_PATHS) {
    assert.equal(fs.existsSync(path.join(ROOT, exPath)), true, `Missing standalone exception: ${exPath}`);
  }

  // 4. No unexpected leftover standalone files in consolidated domains
  for (const domain of CONSOLIDATED_DOMAINS) {
    const dir = path.join(ROOT, 'api', domain.name);
    const leftovers = [];
    const stack = [dir];
    while (stack.length) {
      const cur = stack.pop();
      for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
        const full = path.join(cur, entry.name);
        if (entry.isDirectory()) {
          if (entry.name.startsWith('_')) continue;
          stack.push(full);
        } else if (/\.(js|mjs)$/.test(entry.name) && !entry.name.startsWith('_') && !/\.test\./.test(entry.name) && full !== path.join(dir, 'router.js')) {
          const rel = path.relative(ROOT, full).split(path.sep).join('/');
          if (!STANDALONE_SET.has(rel) && !rel.startsWith('api/sales/catalogue/')) leftovers.push(rel);
        }
      }
    }
    assert.deepEqual(leftovers, [], `Unexpected leftover standalone files in api/${domain.name}/`);
  }

  // 5. Every explicit file in vercel.json functions still exists on disk
  for (const fnKey of Object.keys(vercelConfig.functions || {})) {
    if (fnKey.includes('*')) continue;
    assert.equal(fs.existsSync(path.join(ROOT, fnKey)), true, `Missing vercel.json function target: ${fnKey}`);
  }
});
