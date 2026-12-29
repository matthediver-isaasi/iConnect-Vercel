/**
 * "Tenant" is internal language that clients must never see. Fails when text
 * that can reach an /admin screen, the setup wizard or their emails uses it.
 * /platform screens and routes are exempt; so are identifiers, paths, logs and
 * comments.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const CODE = /\.(m?[jt]sx?|cjs)$/;
const NOT_PRODUCT = /\.(test|spec|browser)\.|\/(tests?|_test|__tests__|fixtures?)\//;

// Server code no client reads: the platform console, scheduled jobs and webhooks.
const SERVER_EXEMPT = /^(api\/platform\/|api\/_routes\/platform\/(?!tenants\/provision\.js)|api\/cron\/|api\/webhooks\/|api\/_lib\/tenantDeletion|shared\/cookieConsent\.js)/;

// Individual strings that are not client copy. Matched by file and start of text.
const ALLOWED = {
  // Shared with /platform: these branches render only there.
  'client/src/components/admin/CookieConsentSettings.jsx': [
    'Set the shared CookieYes defaults', 'Tenants can override banner copy', 'Off disables all tracking',
    'Pilot tenants', 'selected. Readiness', 'Find a tenant', 'No tenants match', 'No tenants are available',
    'Unavailable tenant:', 'the tenant’s',
  ],
  'shared/featureCatalogue.js': ['Signup and platform-owner pages', 'backup-database-to-r2'],
  // Instructions to language models, never shown.
  'api/ai-reports/generate.js': ['You have access to a PostgreSQL database'],
  'api/member-ai/ask.js': ['The tenant preferences below', 'Tenant presentation preferences'],
  'api/_lib/memberAiStructured.js': ['- Map tenant vocabulary'],
  'api/_lib/tenantAiAssistant.js': ['The following tenant preferences'],
};

/** Words that read as English, not as an identifier, path, header or query string. */
export function saysTenant(text) {
  const prose = /\s/.test(text.trim());
  if (!prose) return /^\W*Tenants?\W*$/.test(text);
  return text.split(/[\s<>"'`()]+/).some((token) => /\btenants?\b/i.test(token)
    && !/[/_=@]|\.\w|:\w|X-Tenant-Id|^\{?tenants?:$/.test(token)
    && (!/-tenant|tenant-/i.test(token)
      || /tenants?-(admin|wide|specific|level|owned|scoped|bound|private|verified|discovery|uploaded)\b|\b(cross|multi|per|non|null)-tenants?\b/i.test(token)));
}

const parse = (file) => ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);

function visit(node, fn) {
  fn(node);
  ts.forEachChild(node, (child) => visit(child, fn));
}

function resolveImport(from, spec) {
  let base;
  if (spec.startsWith('@/')) base = join(ROOT, 'client/src', spec.slice(2));
  else if (spec.startsWith('@shared/')) base = join(ROOT, 'shared', spec.slice(8));
  else if (spec.startsWith('.')) base = resolve(dirname(from), spec);
  else return null;
  return ['', '.js', '.jsx', '.ts', '.tsx', '.mjs', '/index.js', '/index.jsx', '/index.ts']
    .map((ext) => base + ext)
    .find((path) => existsSync(path) && statSync(path).isFile()) || null;
}

const list = (dir) => (existsSync(join(ROOT, dir))
  ? readdirSync(join(ROOT, dir), { recursive: true }).map((name) => join(ROOT, dir, name))
    .filter((path) => CODE.test(path) && !NOT_PRODUCT.test(path) && !path.includes('node_modules'))
  : []);

/** Everything the /admin pages and their frame import, directly or not. */
function adminClientFiles() {
  const queue = [
    ...list('client/src/pages/admin'),
    ...list('client/src/components/admin'),
    join(ROOT, 'client/src/components/getting-started/SetupProgressBanner.jsx'),
  ];
  const seen = new Set();
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file) || !CODE.test(file)) continue;
    seen.add(file);
    visit(parse(file), (node) => {
      let spec;
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) spec = node.moduleSpecifier;
      else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) spec = node.arguments[0];
      const target = spec && ts.isStringLiteralLike(spec) && resolveImport(file, spec.text);
      if (target) queue.push(target);
    });
  }
  return [...seen];
}

function offences(file) {
  const name = relative(ROOT, file);
  const source = parse(file);
  const found = [];
  visit(source, (node) => {
    const isText = ts.isStringLiteralLike(node) || ts.isJsxText(node)
      || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node);
    if (!isText || !saysTenant(node.text)) return;
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (ts.isImportDeclaration(parent)) return;
      if (ts.isCallExpression(parent) && /^(console|logger)\./.test(parent.expression.getText(source))) return;
    }
    if (ts.isPropertyAssignment(node.parent) && node.parent.name === node) return; // object key
    if (/\b(SELECT|INSERT|UPDATE|DELETE FROM|WHERE|CREATE TABLE|ALTER)\b/.test(node.text)) return; // SQL
    const text = node.text.replace(/\s+/g, ' ').trim();
    if ((ALLOWED[name] || []).some((start) => text.startsWith(start))) return;
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    found.push(`${name}:${line + 1} ${text.slice(0, 120)}`);
  });
  return found;
}

test('the matcher catches copy and ignores identifiers', () => {
  for (const text of ['Tenant', 'Tenant not found', 'your tenant.', 'the tenant-admin guide', 'Cross-tenant access denied']) {
    assert.ok(saysTenant(text), text);
  }
  for (const text of ['tenant', '/api/auth/tenant-user-me', 'tenant_id is required', 'text-tenant-name', 'Cookie, X-Tenant-Id', 'a workspace']) {
    assert.ok(!saysTenant(text), text);
  }
});

test('admin screens and the components they use never say "tenant"', () => {
  const files = adminClientFiles();
  assert.ok(files.some((file) => file.endsWith('AdminLogin.jsx')));
  assert.deepEqual(files.flatMap(offences), []);
});

test('server messages and emails never say "tenant"', () => {
  const files = ['api', 'server', 'shared'].flatMap(list)
    .filter((file) => !SERVER_EXEMPT.test(relative(ROOT, file)));
  assert.ok(files.length > 100);
  assert.deepEqual(files.flatMap(offences), []);
});

test('guides linked from admin screens never say "tenant"', () => {
  const html = readFileSync(join(ROOT, 'client/public/guides/stripe-membership-payments.html'), 'utf8');
  assert.doesNotMatch(html.replace(/<(style|script)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' '), /\btenants?\b/i);
});
