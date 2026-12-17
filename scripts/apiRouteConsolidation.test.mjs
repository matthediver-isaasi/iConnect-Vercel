import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { CONSOLIDATED_DOMAINS, generateRouterSource } from './sync-api-routers.mjs';
import { createDomainRouter, resolveDomainSegments } from '../api/_lib/domainRouter.js';
import awardsRouter, { routes as awardsRoutes, matchRoute as matchAwardsRoute } from '../api/awards/router.js';
import projectsRouter, { routes as projectsRoutes, matchRoute as matchProjectsRoute } from '../api/projects/router.js';

const ROOT = process.cwd();

const EXPECTED_AWARDS_URLS = [
  { url: '/api/awards', params: {} },
  { url: '/api/awards/advance', params: {} },
  { url: '/api/awards/allocation', params: {} },
  { url: '/api/awards/applicant-access', params: {} },
  { url: '/api/awards/applications', params: {} },
  { url: '/api/awards/appointments', params: {} },
  { url: '/api/awards/assessment-history', params: {} },
  { url: '/api/awards/assignment-controls', params: {} },
  { url: '/api/awards/audit', params: {} },
  { url: '/api/awards/certificates', params: {} },
  { url: '/api/awards/communications', params: {} },
  { url: '/api/awards/criteria-revision', params: {} },
  { url: '/api/awards/events', params: {} },
  { url: '/api/awards/external-application', params: {} },
  { url: '/api/awards/invitations', params: {} },
  { url: '/api/awards/lifecycle', params: {} },
  { url: '/api/awards/moderation', params: {} },
  { url: '/api/awards/my-applications', params: {} },
  { url: '/api/awards/outcomes', params: {} },
  { url: '/api/awards/panel-policy', params: {} },
  { url: '/api/awards/programmes', params: {} },
  { url: '/api/awards/publications', params: {} },
  { url: '/api/awards/report', params: {} },
  { url: '/api/awards/rounds', params: {} },
  { url: '/api/awards/shortlist', params: {} },
  { url: '/api/awards/shortlist-publications', params: {} },
  { url: '/api/awards/snapshot-adoption', params: {} },
  { url: '/api/awards/templates', params: {} },
];

const EXPECTED_PROJECTS_URLS = [
  { url: '/api/projects/boards', params: {} },
  { url: '/api/projects/boards/b-123', params: { boardId: 'b-123' } },
  { url: '/api/projects/boards/b-123/available-users', params: { boardId: 'b-123' } },
  { url: '/api/projects/boards/b-123/inbox', params: { boardId: 'b-123' } },
  { url: '/api/projects/boards/b-123/labels', params: { boardId: 'b-123' } },
  { url: '/api/projects/boards/b-123/lists', params: { boardId: 'b-123' } },
  { url: '/api/projects/boards/b-123/members', params: { boardId: 'b-123' } },
  { url: '/api/projects/cards', params: {} },
  { url: '/api/projects/cards/c-456', params: { cardId: 'c-456' } },
  { url: '/api/projects/cards/c-456/assignees', params: { cardId: 'c-456' } },
  { url: '/api/projects/cards/c-456/attachments', params: { cardId: 'c-456' } },
  { url: '/api/projects/cards/c-456/attachments/confirm', params: { cardId: 'c-456' } },
  { url: '/api/projects/cards/c-456/attachments/att-789', params: { cardId: 'c-456', attachmentId: 'att-789' } },
  { url: '/api/projects/cards/c-456/checklists', params: { cardId: 'c-456' } },
  { url: '/api/projects/cards/c-456/checklists/cl-1/items', params: { cardId: 'c-456', checklistId: 'cl-1' } },
  { url: '/api/projects/cards/c-456/checklists/cl-1/items/it-2/convert', params: { cardId: 'c-456', checklistId: 'cl-1', itemId: 'it-2' } },
  { url: '/api/projects/cards/c-456/comments', params: { cardId: 'c-456' } },
  { url: '/api/projects/cards/c-456/labels', params: { cardId: 'c-456' } },
  { url: '/api/projects/cards/c-456/move', params: { cardId: 'c-456' } },
  { url: '/api/projects/lists/l-999', params: { listId: 'l-999' } },
];

test('Layer 1: all 28 awards routes resolve identically via raw URL and Vercel rewrite query param', () => {
  assert.equal(awardsRoutes.length, EXPECTED_AWARDS_URLS.length);
  const seenHandlers = new Set();

  for (const { url, params } of EXPECTED_AWARDS_URLS) {
    const rawSegs = resolveDomainSegments({ url, query: {} }, 'awards', '__awardsPath');
    const rawMatch = matchAwardsRoute(rawSegs);
    assert.ok(rawMatch, `Raw URL failed to match: ${url}`);
    assert.equal(typeof rawMatch.handler, 'function');
    assert.deepEqual(rawMatch.params, params, `Raw params mismatch for ${url}`);

    const suffix = url.replace(/^\/api\/awards\/?/, '');
    const rewriteQuery = suffix ? { __awardsPath: suffix, foo: 'bar' } : { foo: 'bar' };
    const rewriteSegs = resolveDomainSegments({ url: '/api/awards/router', query: rewriteQuery }, 'awards', '__awardsPath');
    const rewriteMatch = matchAwardsRoute(rewriteSegs);
    assert.ok(rewriteMatch, `Rewrite query failed to match: ${url}`);
    assert.equal(rewriteMatch.handler, rawMatch.handler, `Handler mismatch between raw & rewrite for ${url}`);
    assert.deepEqual(rewriteMatch.params, params);

    seenHandlers.add(rawMatch.handler);
  }
  assert.equal(seenHandlers.size, EXPECTED_AWARDS_URLS.length, 'Each awards route must resolve to a distinct handler');
});

test('Layer 1: all 20 projects routes resolve identically, including static confirm before [attachmentId] and deep 6-segment nesting', () => {
  assert.equal(projectsRoutes.length, EXPECTED_PROJECTS_URLS.length);
  const seenHandlers = new Set();

  for (const { url, params } of EXPECTED_PROJECTS_URLS) {
    const rawSegs = resolveDomainSegments({ url, query: {} }, 'projects', '__projectsPath');
    const rawMatch = matchProjectsRoute(rawSegs);
    assert.ok(rawMatch, `Raw URL failed to match: ${url}`);
    assert.equal(typeof rawMatch.handler, 'function');
    assert.deepEqual(rawMatch.params, params, `Raw params mismatch for ${url}`);

    const suffix = url.replace(/^\/api\/projects\/?/, '');
    const rewriteSegs = resolveDomainSegments({ url: '/api/projects/router', query: { __projectsPath: suffix } }, 'projects', '__projectsPath');
    const rewriteMatch = matchProjectsRoute(rewriteSegs);
    assert.ok(rewriteMatch, `Rewrite query failed to match: ${url}`);
    assert.equal(rewriteMatch.handler, rawMatch.handler);
    assert.deepEqual(rewriteMatch.params, params);

    seenHandlers.add(rawMatch.handler);
  }
  assert.equal(seenHandlers.size, EXPECTED_PROJECTS_URLS.length, 'Each projects route must resolve to a distinct handler');

  // Verify static 'confirm' beats dynamic '[attachmentId]'
  const confirmMatch = matchProjectsRoute(['cards', 'c-1', 'attachments', 'confirm']);
  const dynamicMatch = matchProjectsRoute(['cards', 'c-1', 'attachments', 'att-1']);
  assert.notEqual(confirmMatch.handler, dynamicMatch.handler);
  assert.deepEqual(confirmMatch.params, { cardId: 'c-1' });
  assert.deepEqual(dynamicMatch.params, { cardId: 'c-1', attachmentId: 'att-1' });
});

test('Layer 1: domain router strips internal rewrite param, preserves caller query params, blocks param spoofing, and returns 404/400 safely', async () => {
  let capturedQuery = null;
  const router = createDomainRouter({
    prefix: 'projects',
    queryParam: '__projectsPath',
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

  // Spoofed cardId in query string must never override URL path param
  const resOk = makeRes();
  await router(
    { url: '/api/projects/router?__projectsPath=cards/real-id&cardId=spoofed&limit=10', query: { __projectsPath: 'cards/real-id', cardId: 'spoofed', limit: '10' } },
    resOk,
  );
  assert.equal(resOk.statusCode, 200);
  assert.deepEqual(capturedQuery, { cardId: 'real-id', limit: '10' });
  assert.equal('__projectsPath' in capturedQuery, false);

  // Unknown route -> 404
  const res404 = makeRes();
  await router({ url: '/api/projects/nonexistent', query: {} }, res404);
  assert.equal(res404.statusCode, 404);

  // Malformed URI encoding -> 400
  const res400 = makeRes();
  await router({ url: '/api/projects/cards/%E0%A4%A', query: {} }, res400);
  assert.equal(res400.statusCode, 400);

  // Smoke-check exported default router handlers are callable functions
  assert.equal(typeof awardsRouter, 'function');
  assert.equal(typeof projectsRouter, 'function');
});

test('Layer 2: generated routers are in sync, use only literal static imports, and contain no custom bodyParser/config handlers', () => {
  execFileSync(process.execPath, ['scripts/sync-api-routers.mjs', '--check'], { stdio: 'pipe' });

  for (const domain of CONSOLIDATED_DOMAINS) {
    const routerPath = path.join(ROOT, 'api', domain.name, 'router.js');
    const src = fs.readFileSync(routerPath, 'utf8');
    assert.equal(src, generateRouterSource(domain, ROOT));
    assert.equal(/import\s*\(/.test(src), false, `${routerPath} must not use dynamic import()`);

    // Verify no moved handler inside api/_routes/<domain>/ exports custom config (bodyParser/maxDuration)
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

test('Layer 3: vercel.json rewrites cover all pilot routes without shadowing standalone functions or breaking functions/crons targets', () => {
  const vercelConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  const rewrites = vercelConfig.rewrites || [];

  assert.ok(rewrites.some((r) => r.source === '/api/awards' && r.destination === '/api/awards/router'));
  assert.ok(rewrites.some((r) => r.source === '/api/awards/:path+' && r.destination === '/api/awards/router?__awardsPath=:path+'));
  assert.ok(rewrites.some((r) => r.source === '/api/projects/:path+' && r.destination === '/api/projects/router?__projectsPath=:path+'));

  // No standalone non-router handler files left under api/awards/ or api/projects/
  for (const domain of CONSOLIDATED_DOMAINS) {
    const dir = path.join(ROOT, 'api', domain.name);
    const leftovers = [];
    const stack = [dir];
    while (stack.length) {
      const cur = stack.pop();
      for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
        const full = path.join(cur, entry.name);
        if (entry.isDirectory()) stack.push(full);
        else if (entry.name.endsWith('.js') && !/\.test\./.test(entry.name) && full !== path.join(dir, 'router.js')) {
          leftovers.push(path.relative(ROOT, full));
        }
      }
    }
    assert.deepEqual(leftovers, [], `Unexpected leftover standalone files in api/${domain.name}/`);
  }

  // Every explicit file in vercel.json functions still exists on disk
  for (const fnKey of Object.keys(vercelConfig.functions || {})) {
    if (fnKey.includes('*')) continue;
    assert.equal(fs.existsSync(path.join(ROOT, fnKey)), true, `Missing vercel.json function target: ${fnKey}`);
  }
});
