#!/usr/bin/env node
/**
 * Generates or verifies consolidated domain routers in api/<domain>/router.js
 * from handler files under api/_routes/<domain>/.
 *
 * Usage:
 *   node scripts/sync-api-routers.mjs          # write router.js files
 *   node scripts/sync-api-routers.mjs --check  # exit 1 if any router is out of sync
 */

import fs from 'node:fs';
import path from 'node:path';

export const CONSOLIDATED_DOMAINS = [
  { name: 'awards', queryParam: '__awardsPath', notFoundMessage: 'Awards endpoint not found', hasRootIndex: true },
  { name: 'projects', queryParam: '__projectsPath', notFoundMessage: 'Projects endpoint not found', hasRootIndex: false },
  { name: 'membership', queryParam: '__membershipPath', notFoundMessage: 'Membership endpoint not found', hasRootIndex: false },
  { name: 'due-diligence', queryParam: '__dueDiligencePath', notFoundMessage: 'Due diligence endpoint not found', hasRootIndex: false },
  { name: 'reports', queryParam: '__reportsPath', notFoundMessage: 'Reports endpoint not found', hasRootIndex: false },
  { name: 'forms', queryParam: '__formsPath', notFoundMessage: 'Forms endpoint not found', hasRootIndex: false },
  { name: 'event-funnels', queryParam: '__eventFunnelsPath', notFoundMessage: 'Event funnels endpoint not found', hasRootIndex: true },
  { name: 'events', queryParam: '__eventsPath', notFoundMessage: 'Events endpoint not found', hasRootIndex: false },
  { name: 'sales', queryParam: '__salesPath', notFoundMessage: 'Sales endpoint not found', hasRootIndex: false },
  { name: 'admin', queryParam: '__adminPath', notFoundMessage: 'Admin endpoint not found', hasRootIndex: false },
  { name: 'public', queryParam: '__publicPath', notFoundMessage: 'Public endpoint not found', hasRootIndex: false },
  { name: 'cpd-certificate-templates', queryParam: '__cpdTemplatesPath', notFoundMessage: 'CPD certificate templates endpoint not found', hasRootIndex: false },
  { name: 'email-campaigns', queryParam: '__emailCampaignsPath', notFoundMessage: 'Email campaigns endpoint not found', hasRootIndex: true },
  { name: 'member-campaigns', queryParam: '__memberCampaignsPath', notFoundMessage: 'Member campaigns endpoint not found', hasRootIndex: true },
  { name: 'auth', queryParam: '__authPath', notFoundMessage: 'Auth endpoint not found', hasRootIndex: false },
  { name: 'platform', queryParam: '__platformPath', notFoundMessage: 'Platform endpoint not found', hasRootIndex: false },
  { name: 'zoom', queryParam: '__zoomPath', notFoundMessage: 'Zoom endpoint not found', hasRootIndex: false },
  { name: 'functions', queryParam: '__functionsPath', notFoundMessage: 'Functions endpoint not found', hasRootIndex: false },
  { name: 'ai-compositions', queryParam: '__aiCompositionsPath', notFoundMessage: 'AI compositions endpoint not found', hasRootIndex: false },
  { name: 'article-briefs', queryParam: '__articleBriefsPath', notFoundMessage: 'Article briefs endpoint not found', hasRootIndex: false },
  { name: 'contracts', queryParam: '__contractsPath', notFoundMessage: 'Contracts endpoint not found', hasRootIndex: false },
  { name: 'dashboard', queryParam: '__dashboardPath', notFoundMessage: 'Dashboard endpoint not found', hasRootIndex: false },
  { name: 'members', queryParam: '__membersPath', notFoundMessage: 'Members endpoint not found', hasRootIndex: false },
  { name: 'judging', queryParam: '__judgingPath', notFoundMessage: 'Judging endpoint not found', hasRootIndex: true },
  { name: 'tenant', queryParam: '__tenantPath', notFoundMessage: 'Workspace endpoint not found', hasRootIndex: false },
  { name: 'audience-lists', queryParam: '__audienceListsPath', notFoundMessage: 'Audience lists endpoint not found', hasRootIndex: false },
  { name: 'quickbooks', queryParam: '__quickbooksPath', notFoundMessage: 'QuickBooks endpoint not found', hasRootIndex: false },
  { name: 'resources', queryParam: '__resourcesPath', notFoundMessage: 'Resources endpoint not found', hasRootIndex: false },
  { name: 'zoho-campaigns', queryParam: '__zohoCampaignsPath', notFoundMessage: 'Zoho campaigns endpoint not found', hasRootIndex: false },
  { name: 'dd-meeting-requests', queryParam: '__ddMeetingRequestsPath', notFoundMessage: 'DD meeting requests endpoint not found', hasRootIndex: false },
  { name: 'fundraising', queryParam: '__fundraisingPath', notFoundMessage: 'Fundraising endpoint not found', hasRootIndex: false },
];

function walkRouteFiles(dir, baseDir = dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name.startsWith('_')) continue;
      results.push(...walkRouteFiles(full, baseDir));
    } else if (entry.name.endsWith('.js') && !entry.name.startsWith('_') && !/\.test\./.test(entry.name)) {
      results.push(path.relative(baseDir, full).split(path.sep).join('/'));
    }
  }
  return results;
}

function fileToPattern(relFile) {
  const noExt = relFile.replace(/\.js$/, '');
  const parts = noExt.split('/');
  if (parts[parts.length - 1] === 'index') {
    parts.pop();
  }
  return parts.map((seg) => {
    const m = seg.match(/^\[([^\]]+)\]$/);
    if (m) return { param: m[1] };
    return { static: seg };
  });
}

/**
 * Sort patterns to match Vercel's filesystem precedence:
 *  - shorter or longer compared segment-by-segment: static segments ALWAYS precede [param] segments
 *  - static segments sorted lexicographically
 */
function comparePatterns(a, b) {
  const len = Math.min(a.pattern.length, b.pattern.length);
  for (let i = 0; i < len; i++) {
    const ta = a.pattern[i];
    const tb = b.pattern[i];
    const aStatic = ta.static !== undefined;
    const bStatic = tb.static !== undefined;
    if (aStatic !== bStatic) return aStatic ? -1 : 1;
    const sa = aStatic ? ta.static : ta.param;
    const sb = bStatic ? tb.static : tb.param;
    if (sa !== sb) return sa.localeCompare(sb);
  }
  return a.pattern.length - b.pattern.length;
}

export function generateRouterSource(domain, rootDir = process.cwd()) {
  const routesDir = path.join(rootDir, 'api', '_routes', domain.name);
  const relFiles = walkRouteFiles(routesDir);

  const entries = relFiles.map((relFile) => ({
    relFile,
    pattern: fileToPattern(relFile),
  }));
  entries.sort(comparePatterns);

  const imports = entries.map((e, idx) =>
    `import h${idx} from '../_routes/${domain.name}/${e.relFile}';`,
  );

  const routeLines = entries.map((e, idx) => {
    const pat = JSON.stringify(e.pattern);
    return `  { pattern: ${pat}, handler: h${idx} },`;
  });

  return [
    `// AUTO-GENERATED by scripts/sync-api-routers.mjs — do not edit manually.`,
    `// Source directory: api/_routes/${domain.name}/`,
    `import { createDomainRouter, matchRouteTable, resolveDomainSegments } from '../_lib/domainRouter.js';`,
    ...imports,
    ``,
    `export const routes = [`,
    ...routeLines,
    `];`,
    ``,
    `export function matchRoute(segments) {`,
    `  return matchRouteTable(routes, segments);`,
    `}`,
    ``,
    `export function resolveSegments(req) {`,
    `  return resolveDomainSegments(req, '${domain.name}', '${domain.queryParam}');`,
    `}`,
    ``,
    `export default createDomainRouter({`,
    `  prefix: '${domain.name}',`,
    `  queryParam: '${domain.queryParam}',`,
    `  routes,`,
    `  notFoundMessage: '${domain.notFoundMessage}',`,
    `});`,
    ``,
  ].join('\n');
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  const checkOnly = process.argv.includes('--check');
  let drifted = false;
  for (const domain of CONSOLIDATED_DOMAINS) {
    const targetPath = path.join(process.cwd(), 'api', domain.name, 'router.js');
    const expected = generateRouterSource(domain);
    const current = fs.existsSync(targetPath) ? fs.readFileSync(targetPath, 'utf8') : null;
    if (checkOnly) {
      if (current !== expected) {
        console.error(`[sync-api-routers] Out of sync: ${path.relative(process.cwd(), targetPath)}`);
        drifted = true;
      }
    } else {
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, expected, 'utf8');
      console.log(`[sync-api-routers] Wrote ${path.relative(process.cwd(), targetPath)}`);
    }
  }
  if (checkOnly && drifted) {
    process.exit(1);
  }
  if (checkOnly) {
    console.log(`[sync-api-routers] All ${CONSOLIDATED_DOMAINS.length} domain routers are in sync.`);
  }
}
