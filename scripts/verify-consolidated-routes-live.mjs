#!/usr/bin/env node
/**
 * Read-only live HTTP smoke probe for consolidated domain routers on a deployed
 * Vercel Preview/Production host (e.g. https://dev.iconn.app).
 *
 * Sends unauthenticated GET requests with synthetic IDs (zero DB writes) and
 * confirms Vercel routed each URL to the consolidated router + bundled handler
 * (app JSON 401/403/400/405/200) rather than platform 404 NOT_FOUND or 500.
 *
 * Usage:
 *   node scripts/verify-consolidated-routes-live.mjs https://dev.iconn.app
 */

const baseUrl = (process.argv[2] || '').replace(/\/+$/, '');
if (!/^https?:\/\//.test(baseUrl)) {
  console.error('Usage: node scripts/verify-consolidated-routes-live.mjs <https://host>');
  process.exit(1);
}

const SYNTHETIC_UUID = '00000000-0000-4000-8000-000000000000';

const PROBES = [
  // Awards: bare collection + static routes
  { method: 'GET', path: '/api/awards', allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: '/api/awards/programmes', allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: '/api/awards/rounds', allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: '/api/awards/my-applications', allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: '/api/awards/external-application', allowedStatuses: [401, 403, 400, 405] },
  // Projects: collection, dynamic [boardId], static sibling, deep 6-segment route
  { method: 'GET', path: '/api/projects/boards', allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: `/api/projects/boards/${SYNTHETIC_UUID}`, allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: `/api/projects/boards/${SYNTHETIC_UUID}/inbox`, allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: `/api/projects/cards/${SYNTHETIC_UUID}`, allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: `/api/projects/cards/${SYNTHETIC_UUID}/attachments/confirm`, allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: `/api/projects/cards/${SYNTHETIC_UUID}/checklists/${SYNTHETIC_UUID}/items/${SYNTHETIC_UUID}/convert`, allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: `/api/projects/lists/${SYNTHETIC_UUID}`, allowedStatuses: [401, 403, 400, 405] },
  // Negative check: unknown path returns router JSON 404 (not HTML)
  { method: 'GET', path: '/api/awards/__nonexistent_probe__', allowedStatuses: [404], expectJson: true },
  { method: 'GET', path: '/api/projects/__nonexistent_probe__', allowedStatuses: [404], expectJson: true },
];

let failed = 0;
for (const probe of PROBES) {
  const res = await fetch(`${baseUrl}${probe.path}`, {
    method: probe.method,
    headers: { Accept: 'application/json' },
    redirect: 'manual',
  });
  const contentType = res.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');
  const okStatus = probe.allowedStatuses.includes(res.status);
  const okJson = !probe.expectJson || isJson;
  const pass = okStatus && okJson;
  console.log(`${pass ? 'PASS' : 'FAIL'} ${probe.method} ${probe.path} -> ${res.status} (${contentType})`);
  if (!pass) failed += 1;
}

if (failed > 0) {
  console.error(`\n${failed} probe(s) failed.`);
  process.exit(1);
}
console.log(`\nAll ${PROBES.length} live probes passed.`);
