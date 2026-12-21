import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateNewsPostExpiryDate } from '../../shared/newsPostVisibility.js';

const createSource = readFileSync(new URL('./[entity]/index.js', import.meta.url), 'utf8');
const patchSource = readFileSync(new URL('./[entity]/[id].js', import.meta.url), 'utf8');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

const createSectionStart = createSource.indexOf("      if (entityNorm === 'newspost') {");
const createSectionEnd = createSource.indexOf("      if (entityNorm === 'organization' && (", createSectionStart);
const createSection = createSource.slice(createSectionStart, createSectionEnd);

const patchSectionStart = patchSource.indexOf("      if (entityNormalized === 'newspost' && sanitizedBody && (");
const patchSectionEnd = patchSource.indexOf('      // The organisation member-login kill switch', patchSectionStart);
const patchSection = patchSource.slice(patchSectionStart, patchSectionEnd);

async function runPostValidation(body) {
  const sanitizedBody = structuredClone(body);
  let persisted = false;
  const res = {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
  const fn = new AsyncFunction(
    'entityNorm',
    'sanitizedBody',
    'validateNewsPostExpiryDate',
    'res',
    'markPersisted',
    `${createSection}\nmarkPersisted();`,
  );
  await fn('newspost', sanitizedBody, validateNewsPostExpiryDate, res, () => { persisted = true; });
  return { res, sanitizedBody, persisted };
}

async function runPatchValidation(body, existing = null, { lookupError = null } = {}) {
  const sanitizedBody = structuredClone(body);
  let persisted = false;
  const trace = [];
  const res = {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
  const query = {
    select(cols) { trace.push(`select:${cols}`); return query; },
    eq(k, v) { trace.push(`eq:${k}:${v}`); return query; },
    async maybeSingle() { return { data: existing, error: lookupError }; },
  };
  const requestDatabase = {
    from(table) { trace.push(`from:${table}`); return query; },
  };
  const fn = new AsyncFunction(
    'entityNormalized',
    'sanitizedBody',
    'requestDatabase',
    'id',
    'shouldApplyTenantFilter',
    'tenantCtx',
    'validateNewsPostExpiryDate',
    'res',
    'markPersisted',
    `${patchSection}\nmarkPersisted();`,
  );
  await fn(
    'newspost',
    sanitizedBody,
    requestDatabase,
    '11111111-1111-4111-8111-111111111111',
    true,
    { tenantId: '22222222-2222-4222-8222-222222222222' },
    validateNewsPostExpiryDate,
    res,
    () => { persisted = true; },
  );
  return { res, sanitizedBody, persisted, trace };
}

test('NewsPost expiry validation precedes insert and update in both entity handlers', () => {
  assert.ok(createSectionStart > 0 && createSectionEnd > createSectionStart);
  assert.ok(patchSectionStart > 0 && patchSectionEnd > patchSectionStart);
  assert.ok(createSectionStart < createSource.indexOf('.insert(sanitizedBody)'));
  assert.ok(patchSectionStart < patchSource.indexOf('.update(sanitizedBody)'));
});

test('POST NewsPost rejects expiry_date on or before published_date, missing published_date, or invalid date', async () => {
  for (const bad of [
    { published_date: '2026-12-10T10:00:00.000Z', expiry_date: '2026-12-10T10:00:00.000Z' },
    { published_date: '2026-12-10T10:00:00.000Z', expiry_date: '2026-12-09T10:00:00.000Z' },
    { published_date: null, expiry_date: '2026-12-15T10:00:00.000Z' },
    { published_date: '2026-12-10T10:00:00.000Z', expiry_date: 'not-a-date' },
  ]) {
    const out = await runPostValidation(bad);
    assert.equal(out.res.statusCode, 400);
    assert.equal(out.persisted, false);
  }
});

test('POST NewsPost allows omitted, null, blank (normalized to null), and valid future expiry_date', async () => {
  const omitted = await runPostValidation({ published_date: '2026-12-10T10:00:00.000Z' });
  assert.equal(omitted.res.statusCode, 200);
  assert.equal(omitted.persisted, true);

  const blank = await runPostValidation({ published_date: '2026-12-10T10:00:00.000Z', expiry_date: '' });
  assert.equal(blank.res.statusCode, 200);
  assert.equal(blank.persisted, true);
  assert.equal(blank.sanitizedBody.expiry_date, null);

  const valid = await runPostValidation({
    published_date: '2026-12-10T10:00:00.000Z',
    expiry_date: '2026-12-15T10:00:00.000Z',
  });
  assert.equal(valid.res.statusCode, 200);
  assert.equal(valid.persisted, true);
  assert.equal(valid.sanitizedBody.expiry_date, '2026-12-15T10:00:00.000Z');
});

test('PATCH NewsPost falls back to existing published_date on partial expiry_date update', async () => {
  const existing = { published_date: '2026-12-10T10:00:00.000Z', expiry_date: null };
  const rejected = await runPatchValidation({ expiry_date: '2026-12-10T10:00:00.000Z' }, existing);
  assert.equal(rejected.res.statusCode, 400);
  assert.equal(rejected.persisted, false);
  assert.ok(rejected.trace.includes('from:news_post'));

  const accepted = await runPatchValidation({ expiry_date: '2026-12-15T10:00:00.000Z' }, existing);
  assert.equal(accepted.res.statusCode, 200);
  assert.equal(accepted.persisted, true);
  assert.equal(accepted.sanitizedBody.expiry_date, '2026-12-15T10:00:00.000Z');
});

test('PATCH NewsPost rejects moving published_date past existing expiry_date', async () => {
  const existing = {
    published_date: '2026-12-01T10:00:00.000Z',
    expiry_date: '2026-12-10T10:00:00.000Z',
  };
  const rejected = await runPatchValidation({ published_date: '2026-12-12T10:00:00.000Z' }, existing);
  assert.equal(rejected.res.statusCode, 400);
  assert.equal(rejected.persisted, false);

  const cleared = await runPatchValidation({ expiry_date: '' }, existing);
  assert.equal(cleared.res.statusCode, 200);
  assert.equal(cleared.persisted, true);
  assert.equal(cleared.sanitizedBody.expiry_date, null);
});
