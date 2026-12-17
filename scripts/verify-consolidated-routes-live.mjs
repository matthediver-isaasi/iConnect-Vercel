#!/usr/bin/env node
/**
 * Read-only live HTTP smoke probe for all 11 consolidated domain routers and
 * their standalone exceptions on a deployed Vercel Preview/Production host
 * (e.g. https://dev.iconn.app).
 *
 * Sends unauthenticated GET requests with synthetic IDs (zero DB writes) and
 * confirms Vercel routed each URL to the right router/standalone handler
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
  // Awards (consolidated)
  { method: 'GET', path: '/api/awards', allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: '/api/awards/programmes', allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: '/api/awards/rounds', allowedStatuses: [401, 403, 400, 405] },
  // Projects (consolidated)
  { method: 'GET', path: '/api/projects/boards', allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: `/api/projects/cards/${SYNTHETIC_UUID}/attachments/confirm`, allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: `/api/projects/cards/${SYNTHETIC_UUID}/checklists/${SYNTHETIC_UUID}/items/${SYNTHETIC_UUID}/convert`, allowedStatuses: [401, 403, 400, 405] },
  // Membership (consolidated + standalone exception)
  { method: 'GET', path: '/api/membership/canvas-summary', allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: '/api/membership/historical-dd', allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: '/api/membership/member-start', allowedStatuses: [401, 403, 400, 405] },
  // Due diligence (consolidated + standalone exception)
  { method: 'GET', path: '/api/due-diligence/list-submissions', allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: '/api/due-diligence/update-status', allowedStatuses: [401, 403, 400, 405] },
  // Reports (consolidated + standalone exception)
  { method: 'GET', path: '/api/reports/reconcile-booking-credits', allowedStatuses: [401, 403, 400, 405, 410] },
  { method: 'GET', path: '/api/reports/registrant-survey-email', allowedStatuses: [401, 403, 400, 405] },
  // Forms (consolidated)
  { method: 'GET', path: `/api/forms/${SYNTHETIC_UUID}/editor-metadata`, allowedStatuses: [401, 403, 400, 405] },
  // Event funnels (bare collection + consolidated + standalone exception)
  { method: 'GET', path: '/api/event-funnels', allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: '/api/event-funnels/checkout', allowedStatuses: [401, 403, 400, 405] },
  // Events (consolidated)
  { method: 'GET', path: '/api/events/budget-revenue', allowedStatuses: [401, 403, 400, 405] },
  // Sales (consolidated + standalone catch-all exceptions)
  { method: 'GET', path: '/api/sales/settings', allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: '/api/sales/allocations', allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: '/api/sales/quotes', allowedStatuses: [401, 403, 400, 405] },
  // Admin (consolidated + standalone exceptions)
  { method: 'GET', path: '/api/admin/events/click-counts', allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: '/api/admin/roles/copy-settings', allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: '/api/admin/form-submissions-word-export', allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: '/api/admin/stripe-payout-report', allowedStatuses: [401, 403, 400, 405] },
  // Public (consolidated + standalone exceptions)
  { method: 'GET', path: '/api/public/article-preview', allowedStatuses: [200, 400, 401, 403, 404, 405] },
  { method: 'GET', path: '/api/public/form/communication-categories', allowedStatuses: [200, 400, 401, 403, 405] },
  { method: 'GET', path: '/api/public/cookie-consent', allowedStatuses: [200, 400, 405, 503] },
  { method: 'GET', path: '/api/public/robots.txt', allowedStatuses: [200] },
  // Second-pass consolidated domains + standalone exceptions
  { method: 'GET', path: `/api/cpd-certificate-templates/${SYNTHETIC_UUID}`, allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: '/api/cpd-certificate-templates', allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: '/api/email-campaigns', allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: '/api/member-campaigns', allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: '/api/auth/me', allowedStatuses: [200, 401, 403] },
  { method: 'GET', path: '/api/platform/tenants', allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: '/api/zoom/status', allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: '/api/article-briefs/publication-import', allowedStatuses: [401, 403, 400, 405] },
  { method: 'GET', path: '/api/judging', allowedStatuses: [401, 403, 400, 404, 405] },
  { method: 'GET', path: '/api/dashboard/widgets', allowedStatuses: [401, 403, 400, 405] },
  // Negative probes: unknown paths return router JSON 404 (not HTML)
  { method: 'GET', path: '/api/admin/__nonexistent_probe__', allowedStatuses: [404], expectJson: true },
  { method: 'GET', path: '/api/public/__nonexistent_probe__', allowedStatuses: [404], expectJson: true },
  { method: 'GET', path: '/api/membership/__nonexistent_probe__', allowedStatuses: [404], expectJson: true },
  { method: 'GET', path: '/api/sales/__nonexistent_probe__', allowedStatuses: [404], expectJson: true },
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
