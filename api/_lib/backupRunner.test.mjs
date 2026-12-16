/**
 * Tests for the scheduled-backup cron loop helpers in backupRunner.js:
 *  - isSameUtcDay (per-UTC-day early-exit comparison)
 *  - runStorageBackupToCompletion (multi-chunk loop, deadline stop, error stop)
 *  - runDatabaseBackupToCompletion (multi-chunk loop, no-progress error stop)
 *
 * Chunk runners are injected stubs — no Supabase/R2/Postgres access.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSameUtcDay,
  streamObjects,
  runStorageBackup,
  runStorageBackupToCompletion,
  runDatabaseBackupToCompletion,
  STORAGE_CURSOR_KEY,
} from './backupRunner.js';

test('isSameUtcDay', () => {
  assert.equal(isSameUtcDay('2026-07-20T02:00:00Z', '2026-07-20T23:59:59Z'), true);
  assert.equal(isSameUtcDay('2026-07-19T23:59:59Z', '2026-07-20T00:00:01Z'), false);
  assert.equal(isSameUtcDay(null, '2026-07-20T00:00:01Z'), false);
  assert.equal(isSameUtcDay('not-a-date', '2026-07-20T00:00:01Z'), false);
});

test('storage loop runs chunks until sweep completes and aggregates totals', async () => {
  const chunks = [
    { ok: true, copied: 5, skipped: 10, errored: 0, bytes: 100, deferred: true },
    { ok: true, copied: 3, skipped: 2, errored: 1, bytes: 50, deferred: true },
    { ok: true, copied: 1, skipped: 0, errored: 0, bytes: 10, deferred: false },
  ];
  let calls = 0;
  const result = await runStorageBackupToCompletion({
    deadline: Date.now() + 60_000,
    runChunk: async () => chunks[calls++],
  });
  assert.equal(calls, 3);
  assert.equal(result.ok, true);
  assert.equal(result.deferred, false);
  assert.deepEqual(
    { copied: result.copied, skipped: result.skipped, errored: result.errored, bytes: result.bytes, chunks: result.chunks },
    { copied: 9, skipped: 12, errored: 1, bytes: 160, chunks: 3 }
  );
});

test('storage loop stops at the deadline and reports deferred', async () => {
  let calls = 0;
  const result = await runStorageBackupToCompletion({
    deadline: Date.now() + 5_000, // below MIN_CHUNK_MS => no chunk should run
    runChunk: async () => {
      calls++;
      return { ok: true, deferred: true };
    },
  });
  assert.equal(calls, 0);
  assert.equal(result.deferred, true);
  assert.equal(result.ok, true);
});

test('storage loop caps chunk budget at remaining time', async () => {
  let seenBudget = null;
  await runStorageBackupToCompletion({
    deadline: Date.now() + 20_000,
    chunkBudgetMs: 50_000,
    runChunk: async ({ timeBudgetMs }) => {
      seenBudget = timeBudgetMs;
      return { ok: true, deferred: false };
    },
  });
  assert.ok(seenBudget <= 20_000, `budget ${seenBudget} should be capped at remaining time`);
});

test('storage loop stops on a failed chunk and surfaces the error', async () => {
  let calls = 0;
  const result = await runStorageBackupToCompletion({
    deadline: Date.now() + 60_000,
    runChunk: async () => {
      calls++;
      return { ok: false, error: 'boom', deferred: true };
    },
  });
  assert.equal(calls, 1);
  assert.equal(result.ok, false);
  assert.equal(result.error, 'boom');
});

test('database loop resumes across chunks until complete', async () => {
  const chunks = [
    { ok: true, complete: false, runStamp: 'S', totalTables: 10, dumped: [{}, {}, {}], skipped: ['a', 'b'], errored: [], totalCompressedBytes: 100 },
    { ok: true, complete: true, runStamp: 'S', totalTables: 10, dumped: [{}, {}], skipped: [], errored: [], totalCompressedBytes: 40 },
  ];
  let calls = 0;
  const result = await runDatabaseBackupToCompletion({
    deadline: Date.now() + 60_000,
    runChunk: async () => chunks[calls++],
  });
  assert.equal(calls, 2);
  assert.equal(result.complete, true);
  assert.equal(result.ok, true);
  assert.equal(result.dumped, 5);
  assert.equal(result.totalCompressedBytes, 140);
  assert.equal(result.runStamp, 'S');
});

test('database loop does not retry-spin when tables errored with nothing deferred', async () => {
  let calls = 0;
  const result = await runDatabaseBackupToCompletion({
    deadline: Date.now() + 600_000,
    runChunk: async () => {
      calls++;
      return { ok: true, complete: false, totalTables: 3, dumped: [{}], skipped: [], errored: [{ table: 'x', error: 'perm' }], totalCompressedBytes: 5 };
    },
  });
  assert.equal(calls, 1, 'must stop after one no-progress chunk');
  assert.equal(result.ok, false);
  assert.equal(result.complete, false);
  assert.equal(result.erroredTables.length, 1);
});

test('database loop stops when remaining time is below the minimum chunk', async () => {
  let calls = 0;
  const result = await runDatabaseBackupToCompletion({
    deadline: Date.now() + 1_000,
    runChunk: async () => {
      calls++;
      return { ok: true, complete: true, dumped: [], skipped: [], errored: [] };
    },
  });
  assert.equal(calls, 0);
  assert.equal(result.complete, false);
});

// ── storage resume pruning, listing deadline, and zero-progress guard ───────

function makeMockStorage(tree, { onList = null } = {}) {
  const listed = [];
  const file = (name, size = 10, updatedAt = '2026-01-01T00:00:00Z') => ({
    id: `id-${name}`,
    name,
    metadata: { size },
    updated_at: updatedAt,
  });
  const folder = (name) => ({ id: null, name });

  const supabase = {
    storage: {
      listBuckets: async () => ({
        data: Object.keys(tree).map((name) => ({ name })),
        error: null,
      }),
      from: (bucketName) => ({
        list: async (prefix, { limit = 1000, offset = 0 } = {}) => {
          listed.push(`${bucketName}:${prefix}`);
          if (onList) onList(bucketName, prefix, offset);
          const entries = (tree[bucketName]?.[prefix] || []).map((item) =>
            typeof item === 'string'
              ? item.endsWith('/')
                ? folder(item.slice(0, -1))
                : file(item)
              : item
          );
          return { data: entries.slice(offset, offset + limit), error: null };
        },
      }),
    },
  };
  return { supabase, listed };
}

async function collect(gen) {
  const out = [];
  for await (const item of gen) out.push(item.path);
  return out;
}

test('streamObjects skips prior folders without listing them when resuming mid-bucket', async () => {
  const { supabase, listed } = makeMockStorage({
    'member-photos': {
      '': ['m-001/', 'm-002/', 'm-003/', 'm-004/'],
      'm-001': ['a.jpg'],
      'm-002': ['a.jpg'],
      'm-003': ['a.jpg', 'b.jpg', 'c.jpg'],
      'm-004': ['a.jpg'],
    },
  });

  const paths = await collect(
    streamObjects(supabase, 'member-photos', '', {
      resumeSegments: ['m-003', 'b.jpg'],
    })
  );

  assert.deepEqual(paths, ['m-003/b.jpg', 'm-003/c.jpg', 'm-004/a.jpg']);
  assert.deepEqual(listed, [
    'member-photos:',
    'member-photos:m-003',
    'member-photos:m-004',
  ]);
});

test('streamObjects prunes nested folders at every level without recursing into earlier branches', async () => {
  const { supabase, listed } = makeMockStorage({
    docs: {
      '': ['a/', 'b/', 'c/'],
      a: ['x/'],
      'a/x': ['1.pdf'],
      b: ['a/', 'c/', 'd/'],
      'b/a': ['old.pdf'],
      'b/c': ['alpha.pdf', 'file.pdf', 'zebra.pdf'],
      'b/d': ['next.pdf'],
      c: ['tail.pdf'],
    },
  });

  const paths = await collect(
    streamObjects(supabase, 'docs', '', {
      resumeSegments: ['b', 'c', 'file.pdf'],
    })
  );

  assert.deepEqual(paths, [
    'b/c/file.pdf',
    'b/c/zebra.pdf',
    'b/d/next.pdf',
    'c/tail.pdf',
  ]);
  assert.deepEqual(listed, [
    'docs:',
    'docs:b',
    'docs:b/c',
    'docs:b/d',
    'docs:c',
  ]);
});

test('streamObjects handles prefix-name edge cases cleanly in segment order', async () => {
  const tree = {
    bucket: {
      '': ['foo/', 'foo-bar/', 'foo-baz/'],
      foo: ['a.jpg', 'img.jpg', 'z.jpg'],
      'foo-bar': ['a.jpg', 'img.jpg'],
      'foo-baz': ['a.jpg'],
    },
  };

  // Resuming at foo-bar/img.jpg must skip folder "foo" without listing it
  const case1 = makeMockStorage(tree);
  const paths1 = await collect(
    streamObjects(case1.supabase, 'bucket', '', {
      resumeSegments: ['foo-bar', 'img.jpg'],
    })
  );
  assert.deepEqual(paths1, ['foo-bar/img.jpg', 'foo-baz/a.jpg']);
  assert.deepEqual(case1.listed, ['bucket:', 'bucket:foo-bar', 'bucket:foo-baz']);

  // Resuming at foo/img.jpg must still yield foo-bar/* (even though '-' < '/' in flat strings)
  const case2 = makeMockStorage(tree);
  const paths2 = await collect(
    streamObjects(case2.supabase, 'bucket', '', {
      resumeSegments: ['foo', 'img.jpg'],
    })
  );
  assert.deepEqual(paths2, [
    'foo/img.jpg',
    'foo/z.jpg',
    'foo-bar/a.jpg',
    'foo-bar/img.jpg',
    'foo-baz/a.jpg',
  ]);

  // Same-name file alongside folder: resuming at foo/img.jpg skips file "foo" and enters folder "foo"
  const case3 = makeMockStorage({
    bucket: {
      '': ['foo', 'foo/', 'foo-bar/'],
      foo: ['a.jpg', 'img.jpg'],
      'foo-bar': ['x.jpg'],
    },
  });
  const paths3 = await collect(
    streamObjects(case3.supabase, 'bucket', '', {
      resumeSegments: ['foo', 'img.jpg'],
    })
  );
  assert.deepEqual(paths3, ['foo/img.jpg', 'foo-bar/x.jpg']);
});

test('streamObjects handles deleted resume files and deleted resume folders', async () => {
  // Deleted file inside existing folder
  const case1 = makeMockStorage({
    bucket: {
      '': ['m-001/', 'm-002/', 'm-003/'],
      'm-001': ['a.jpg'],
      'm-002': ['a.jpg', 'z.jpg'],
      'm-003': ['a.jpg'],
    },
  });
  const paths1 = await collect(
    streamObjects(case1.supabase, 'bucket', '', {
      resumeSegments: ['m-002', 'deleted.jpg'],
    })
  );
  assert.deepEqual(paths1, ['m-002/z.jpg', 'm-003/a.jpg']);
  assert.deepEqual(case1.listed, ['bucket:', 'bucket:m-002', 'bucket:m-003']);

  // Deleted folder entirely
  const case2 = makeMockStorage({
    bucket: {
      '': ['m-001/', 'm-003/'],
      'm-001': ['a.jpg'],
      'm-003': ['a.jpg'],
    },
  });
  const paths2 = await collect(
    streamObjects(case2.supabase, 'bucket', '', {
      resumeSegments: ['m-002', 'deleted.jpg'],
    })
  );
  assert.deepEqual(paths2, ['m-003/a.jpg']);
  assert.deepEqual(case2.listed, ['bucket:', 'bucket:m-003']);

  // Deleted last folder
  const case3 = makeMockStorage({
    bucket: {
      '': ['m-001/'],
      'm-001': ['a.jpg'],
    },
  });
  const paths3 = await collect(
    streamObjects(case3.supabase, 'bucket', '', {
      resumeSegments: ['m-009', 'deleted.jpg'],
    })
  );
  assert.deepEqual(paths3, []);
  assert.deepEqual(case3.listed, ['bucket:']);
});

test('streamObjects stops before issuing further list calls once deadline expires', async () => {
  let clock = 1000;
  const { supabase, listed } = makeMockStorage(
    {
      bucket: {
        '': ['m-001/', 'm-002/', 'm-003/'],
        'm-001': ['a.jpg'],
        'm-002': ['a.jpg'],
        'm-003': ['a.jpg'],
      },
    },
    {
      onList: () => {
        clock += 600; // root list => 1600, m-001 list => 2200 (exceeds deadline 2000)
      },
    }
  );

  const state = { timedOut: false };
  const paths = await collect(
    streamObjects(supabase, 'bucket', '', {
      deadlineMs: 2000,
      now: () => clock,
      state,
    })
  );

  assert.equal(state.timedOut, true);
  assert.deepEqual(paths, ['m-001/a.jpg']);
  assert.deepEqual(listed, ['bucket:', 'bucket:m-001']);
});

test('runStorageBackup preserves existing resume cursor when time budget expires mid-listing before reaching an object', async () => {
  let clock = 10_000;
  const savedCursors = [];
  let cleared = false;
  const existingCursor = {
    lastBucket: 'member-photos',
    lastPath: 'm-002/b.jpg',
    sweepStarted: '2026-07-20T02:00:00Z',
    updatedAt: '2026-07-20T02:01:00Z',
  };

  const { supabase, listed } = makeMockStorage(
    {
      'member-photos': {
        '': ['m-001/', 'm-002/', 'm-003/'],
        'm-001': ['a.jpg'],
        'm-002': ['a.jpg', 'b.jpg'],
        'm-003': ['a.jpg'],
      },
    },
    {
      onList: (_bucket, prefix) => {
        if (prefix === '') {
          // Root listing consumes the entire 500ms budget before m-002 can be listed
          clock += 600;
        }
      },
    }
  );

  const result = await runStorageBackup({
    timeBudgetMs: 500,
    deps: {
      now: () => clock,
      supabase,
      loadCursor: async () => existingCursor,
      saveCursor: async (key, cursor) => savedCursors.push({ key, cursor }),
      clearCursor: async () => {
        cleared = true;
      },
      headR2Object: async () => null,
      uploadObject: async () => {},
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.deferred, true);
  assert.equal(result.copied, 0);
  assert.equal(result.skipped, 0);
  assert.equal(cleared, false, 'must not clear cursor on mid-listing timeout');
  assert.equal(savedCursors.length, 0, 'must preserve existing cursor without overwriting or regressing it');
  assert.deepEqual(listed, ['member-photos:']);
});

test('runStorageBackup saves forward cursor when time budget expires mid-listing after processing objects', async () => {
  let clock = 10_000;
  let storedCursor = {
    lastBucket: 'member-photos',
    lastPath: 'm-002/a.jpg',
    sweepStarted: '2026-07-20T02:00:00Z',
    updatedAt: '2026-07-20T02:01:00Z',
  };
  let cleared = false;

  const { supabase } = makeMockStorage(
    {
      'member-photos': {
        '': ['m-001/', 'm-002/', 'm-003/'],
        'm-001': ['a.jpg'],
        'm-002': ['a.jpg'],
        'm-003': ['a.jpg'],
      },
    },
    {
      onList: (_bucket, prefix) => {
        if (prefix === 'm-002') clock += 200;
      },
    }
  );

  const result = await runStorageBackup({
    timeBudgetMs: 500,
    deps: {
      now: () => clock,
      supabase,
      loadCursor: async () => storedCursor,
      saveCursor: async (key, cursor) => {
        assert.equal(key, STORAGE_CURSOR_KEY);
        storedCursor = cursor;
      },
      clearCursor: async () => {
        cleared = true;
      },
      headR2Object: async () => null,
      uploadObject: async () => {
        // Processing m-002/a.jpg pushes clock past the 500ms budget before m-003 can be listed
        clock += 400;
      },
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.deferred, true);
  assert.equal(result.copied, 1);
  assert.equal(cleared, false);
  assert.equal(storedCursor.lastBucket, 'member-photos');
  assert.equal(storedCursor.lastPath, 'm-002/a.jpg');
});

test('storage loop stops immediately and reports error when deferred chunk makes zero total progress', async () => {
  let calls = 0;
  const result = await runStorageBackupToCompletion({
    deadline: Date.now() + 600_000,
    runChunk: async () => {
      calls++;
      return { ok: true, copied: 0, skipped: 0, errored: 0, bytes: 0, deferred: true };
    },
  });
  assert.equal(calls, 1, 'must stop immediately on zero-progress deferred chunk');
  assert.equal(result.ok, false);
  assert.equal(result.deferred, true);
  assert.match(result.error, /zero objects processed/i);
});

test('storage loop cleanly defers without error when a later chunk stalls after earlier chunks made progress', async () => {
  const chunks = [
    { ok: true, copied: 4, skipped: 1, errored: 0, bytes: 400, deferred: true },
    { ok: true, copied: 0, skipped: 0, errored: 0, bytes: 0, deferred: true },
    { ok: true, copied: 10, skipped: 0, errored: 0, bytes: 1000, deferred: false },
  ];
  let calls = 0;
  const result = await runStorageBackupToCompletion({
    deadline: Date.now() + 600_000,
    runChunk: async () => chunks[calls++],
  });
  assert.equal(calls, 2, 'must stop after the stalled chunk without spinning further');
  assert.equal(result.ok, true);
  assert.equal(result.deferred, true);
  assert.equal(result.copied, 4);
  assert.equal(result.skipped, 1);
});

test('storage loop treats completed zero-object chunk as success, not a stall', async () => {
  let calls = 0;
  const result = await runStorageBackupToCompletion({
    deadline: Date.now() + 600_000,
    runChunk: async () => {
      calls++;
      return { ok: true, copied: 0, skipped: 0, errored: 0, bytes: 0, deferred: false };
    },
  });
  assert.equal(calls, 1);
  assert.equal(result.ok, true);
  assert.equal(result.deferred, false);
});

test('multi-chunk storage backup advances across multi-folder bucket without re-listing completed folders', async () => {
  let clock = 100_000;
  let storedCursor = null;
  const uploaded = new Map();
  const listedPerChunk = [];
  let currentChunkListed = [];

  const { supabase } = makeMockStorage(
    {
      'member-photos': {
        '': ['m-001/', 'm-002/', 'm-003/', 'm-004/'],
        'm-001': ['a.jpg', 'b.jpg'],
        'm-002': ['a.jpg', 'b.jpg'],
        'm-003': ['a.jpg', 'b.jpg'],
        'm-004': ['a.jpg'],
      },
    },
    {
      onList: (_bucket, prefix) => {
        currentChunkListed.push(prefix);
      },
    }
  );

  const result = await runStorageBackupToCompletion({
    deadline: Date.now() + 600_000,
    chunkBudgetMs: 250,
    runChunk: async ({ timeBudgetMs }) => {
      currentChunkListed = [];
      const res = await runStorageBackup({
        timeBudgetMs,
        deps: {
          now: () => clock,
          supabase,
          loadCursor: async () => storedCursor,
          saveCursor: async (_key, cursor) => {
            storedCursor = cursor;
          },
          clearCursor: async () => {
            storedCursor = { completed: true };
          },
          headR2Object: async (key) => uploaded.get(key) || null,
          uploadObject: async ({ obj, r2Key }) => {
            uploaded.set(r2Key, {
              metadata: {
                'supabase-size': String(obj.size),
                'supabase-updated-at': String(obj.updatedAt),
              },
            });
            clock += 150; // ~2 uploads per 250ms chunk
          },
        },
      });
      listedPerChunk.push(currentChunkListed);
      return res;
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.deferred, false);
  assert.equal(result.copied, 7);
  assert.equal(storedCursor?.completed, true);
  assert.deepEqual(listedPerChunk, [
    ['', 'm-001'],
    ['', 'm-001', 'm-002'],
    ['', 'm-002', 'm-003'],
    ['', 'm-003', 'm-004'],
  ]);
});
