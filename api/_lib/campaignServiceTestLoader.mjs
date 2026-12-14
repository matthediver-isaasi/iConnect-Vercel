import { readFile } from 'node:fs/promises';
import crypto from 'node:crypto';

const CAMPAIGN_SERVICE_URL = new URL('./campaignService.js', import.meta.url);
const OVERRIDES_STORE_KEY = '__campaignServiceTestOverrides';
const GLOBAL_OVERRIDES = new Set(['console', 'process']);
const IMPORT_FROM_RE = /^import\s+([\s\S]*?)\s+from\s+(['"])([^'"]+)\2\s*;?/gm;
const SIDE_EFFECT_IMPORT_RE = /^import\s+(['"])([^'"]+)\1\s*;?/gm;
const REEXPORT_FROM_RE = /^(export\s+[\s\S]*?\s+from\s+)(['"])(\.\.?\/[^'"]+)\2/gm;
const SUPABASE_DECL = 'const supabase = preparationDatabase(rawSupabase);';

let cachedSourcePromise = null;

function readCampaignServiceSource() {
  if (!cachedSourcePromise) {
    cachedSourcePromise = readFile(CAMPAIGN_SERVICE_URL, 'utf8');
  }
  return cachedSourcePromise;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function resolveImportSpecifier(specifier) {
  if (specifier.startsWith('./') || specifier.startsWith('../')) {
    return new URL(specifier, CAMPAIGN_SERVICE_URL).href;
  }
  return specifier;
}

function rewriteNamedImports(namedBlock, overrides, applied, overrideDecls) {
  const cleaned = namedBlock
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
  const rewritten = cleaned
    .split(',')
    .map(part => {
      const trimmed = part.trim();
      if (!trimmed) return '';
      const aliasMatch = trimmed.match(/^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/);
      const imported = aliasMatch ? aliasMatch[1] : trimmed;
      const local = aliasMatch ? aliasMatch[2] : trimmed;
      if (Object.hasOwn(overrides, local)) {
        applied.add(local);
        overrideDecls.push(`const ${local} = __overrides[${JSON.stringify(local)}];`);
        return `${imported} as __orig_${local}`;
      }
      return trimmed;
    })
    .filter(Boolean);
  return `{ ${rewritten.join(', ')} }`;
}

function rewriteImportClause(clause, overrides, applied, overrideDecls) {
  const trimmed = clause.trim();

  if (trimmed.startsWith('{')) {
    const inner = trimmed.slice(1, trimmed.lastIndexOf('}'));
    return rewriteNamedImports(inner, overrides, applied, overrideDecls);
  }

  const nsMatch = trimmed.match(/^\*\s+as\s+([A-Za-z_$][\w$]*)$/);
  if (nsMatch) {
    const local = nsMatch[1];
    if (Object.hasOwn(overrides, local)) {
      applied.add(local);
      overrideDecls.push(`const ${local} = __overrides[${JSON.stringify(local)}];`);
      return `* as __orig_${local}`;
    }
    return trimmed;
  }

  const defaultNamedMatch = trimmed.match(/^([A-Za-z_$][\w$]*)\s*,\s*\{([\s\S]*)\}$/);
  if (defaultNamedMatch) {
    const [, defLocal, inner] = defaultNamedMatch;
    let rewrittenDef = defLocal;
    if (Object.hasOwn(overrides, defLocal)) {
      applied.add(defLocal);
      overrideDecls.push(`const ${defLocal} = __overrides[${JSON.stringify(defLocal)}];`);
      rewrittenDef = `__orig_${defLocal}`;
    }
    return `${rewrittenDef}, ${rewriteNamedImports(inner, overrides, applied, overrideDecls)}`;
  }

  const defaultNsMatch = trimmed.match(/^([A-Za-z_$][\w$]*)\s*,\s*\*\s+as\s+([A-Za-z_$][\w$]*)$/);
  if (defaultNsMatch) {
    const [, defLocal, nsLocal] = defaultNsMatch;
    let rewrittenDef = defLocal;
    let rewrittenNs = nsLocal;
    if (Object.hasOwn(overrides, defLocal)) {
      applied.add(defLocal);
      overrideDecls.push(`const ${defLocal} = __overrides[${JSON.stringify(defLocal)}];`);
      rewrittenDef = `__orig_${defLocal}`;
    }
    if (Object.hasOwn(overrides, nsLocal)) {
      applied.add(nsLocal);
      overrideDecls.push(`const ${nsLocal} = __overrides[${JSON.stringify(nsLocal)}];`);
      rewrittenNs = `__orig_${nsLocal}`;
    }
    return `${rewrittenDef}, * as ${rewrittenNs}`;
  }

  if (/^[A-Za-z_$][\w$]*$/.test(trimmed)) {
    if (Object.hasOwn(overrides, trimmed)) {
      applied.add(trimmed);
      overrideDecls.push(`const ${trimmed} = __overrides[${JSON.stringify(trimmed)}];`);
      return `__orig_${trimmed}`;
    }
    return trimmed;
  }

  return trimmed;
}

/**
 * Load api/_lib/campaignService.js as a real ES module with selective
 * dependency overrides. Unoverridden imports resolve directly to their real
 * modules and all export syntax stays native ESM, so adding new helper imports
 * or export forms to campaignService.js does not break unit tests.
 */
export async function loadCampaignService(overrides = {}) {
  const source = await readCampaignServiceSource();
  const applied = new Set();
  const rewrittenImports = [];
  const overrideDecls = [];
  const postBindStatements = [];

  let body = source.replace(IMPORT_FROM_RE, (_match, clause, _quote, specifier) => {
    const rewrittenClause = rewriteImportClause(clause, overrides, applied, overrideDecls);
    const resolvedSpecifier = resolveImportSpecifier(specifier);
    rewrittenImports.push(`import ${rewrittenClause} from ${JSON.stringify(resolvedSpecifier)};`);
    return '';
  });

  body = body.replace(SIDE_EFFECT_IMPORT_RE, (_match, _quote, specifier) => {
    rewrittenImports.push(`import ${JSON.stringify(resolveImportSpecifier(specifier))};`);
    return '';
  });

  body = body.replace(
    REEXPORT_FROM_RE,
    (_match, prefix, quote, specifier) => `${prefix}${quote}${resolveImportSpecifier(specifier)}${quote}`,
  );

  if (Object.hasOwn(overrides, 'supabase')) {
    if (!body.includes(SUPABASE_DECL)) {
      throw new Error('Expected campaignService.js to declare supabase via preparationDatabase(rawSupabase)');
    }
    body = body.replace(SUPABASE_DECL, 'const supabase = __overrides.supabase;');
    applied.add('supabase');
  }

  for (const globalName of GLOBAL_OVERRIDES) {
    if (Object.hasOwn(overrides, globalName)) {
      applied.add(globalName);
      overrideDecls.push(`const ${globalName} = __overrides[${JSON.stringify(globalName)}];`);
    }
  }

  for (const key of Object.keys(overrides)) {
    if (applied.has(key)) continue;
    const fnDeclRe = new RegExp(`(?:^|\\n)(?:export\\s+)?(?:async\\s+)?function\\s+${escapeRegExp(key)}\\s*\\(`);
    if (!fnDeclRe.test(body)) {
      throw new Error(`Unknown campaignService test override: ${key}`);
    }
    applied.add(key);
    postBindStatements.push(`${key} = __overrides[${JSON.stringify(key)}];`);
  }

  const store = (globalThis[OVERRIDES_STORE_KEY] ||= new Map());
  const token = crypto.randomUUID();
  store.set(token, overrides);

  const moduleSource = [
    ...rewrittenImports,
    `const __overrides = globalThis[${JSON.stringify(OVERRIDES_STORE_KEY)}].get(${JSON.stringify(token)});`,
    `globalThis[${JSON.stringify(OVERRIDES_STORE_KEY)}].delete(${JSON.stringify(token)});`,
    ...overrideDecls,
    body,
    ...postBindStatements,
    `// campaign-service-test-instance:${token}`,
  ].join('\n');

  try {
    return await import(`data:text/javascript;base64,${Buffer.from(moduleSource, 'utf8').toString('base64')}`);
  } finally {
    store.delete(token);
  }
}
