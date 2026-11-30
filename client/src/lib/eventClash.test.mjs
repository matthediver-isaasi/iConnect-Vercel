import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkEventClashes } from './eventClash.js';

const input = { windows: [{ start: '2099-06-01T09:00:00', end: '2099-06-01T10:00:00' }], excludeComplexEventId: 'editing' };
const failed = { hasClashes: false, clashes: [], redacted: false, clashCount: 0, error: true };

test('clash success retains results and the edited event exclusion', async t => {
  let options;
  t.mock.method(globalThis, 'fetch', async (_url, opts) => {
    options = opts;
    return { ok: true, json: async () => ({ hasClashes: true, clashes: [{ id: 'other' }] }) };
  });
  assert.deepEqual(await checkEventClashes(input), {
    hasClashes: true, clashes: [{ id: 'other' }], redacted: false, clashCount: 1,
  });
  assert.equal(JSON.parse(options.body).excludeComplexEventId, 'editing');
  assert.equal(options.credentials, 'include');
  assert.equal(options.signal.aborted, false);
});

test('HTTP and malformed-body failures do not block saving', async t => {
  t.mock.method(console, 'error', () => {});
  const fetch = t.mock.method(globalThis, 'fetch', async () => ({ ok: false, status: 500 }));
  assert.deepEqual(await checkEventClashes(input), failed);
  fetch.mock.mockImplementation(async () => ({ ok: true, json: async () => { throw new Error('bad JSON'); } }));
  assert.deepEqual(await checkEventClashes(input), failed);
});

for (const stalled of ['headers', 'body']) {
  test(`a stalled response ${stalled} is bounded and aborted`, async t => {
    let signal;
    t.mock.method(console, 'error', () => {});
    t.mock.method(globalThis, 'fetch', async (_url, opts) => {
      signal = opts.signal;
      if (stalled === 'headers') return new Promise(() => {});
      return { ok: true, json: () => new Promise(() => {}) };
    });
    assert.deepEqual(await checkEventClashes(input, { timeoutMs: 10 }), failed);
    assert.equal(signal.aborted, true);
  });
}

test('redacted group-admin results preserve count without revealing details', async t => {
  t.mock.method(globalThis, 'fetch', async () => ({
    ok: true, json: async () => ({ hasClashes: true, redacted: true, clashCount: 3, clashes: [] }),
  }));
  assert.deepEqual(await checkEventClashes(input), { hasClashes: true, redacted: true, clashCount: 3, clashes: [] });
});

test('complex editor reports per-session progress and clears it after save', () => {
  const source = readFileSync(new URL('../pages/CreateComplexEvent.jsx', import.meta.url), 'utf8');
  assert.match(source, /setSaveProgress\(`Saving session \$\{si \+ 1\} of \$\{sessions\.length\}…`\)/);
  assert.match(source, /role="status" aria-live="polite"[\s\S]*?data-testid="save-progress"/);
  assert.match(source, /finally\s*\{\s*setSaving\(false\);\s*setSaveProgress\(""\)/);
});
