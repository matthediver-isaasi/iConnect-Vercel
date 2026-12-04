// Single-purpose READ-ONLY runner. There is deliberately no apply mode.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile, chmod } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { connectDestination, PROJECT } from './lib/member-index-destination.mjs';
import { SOURCE_PATH, SOURCE_HASH, parseSource, digest, hash, compareRows, summarize, mapping } from './lib/bnms-invoice-address-preview.mjs';
import { captureSnapshot } from './lib/bnms-invoice-address-preview-db.mjs';
import { reviewWorkbook } from './lib/bnms-invoice-address-preview-report.mjs';
import { managedRequest, replayManagedSnapshot } from './lib/bnms-invoice-preview-managed.mjs';

const mode = process.argv[2]?.startsWith('--') ? process.argv[2] : 'direct';
assert.ok(['direct', '--managed-prepare', '--managed-finish'].includes(mode), 'No apply mode');
const dir = process.argv[mode === 'direct' ? 2 : 3];
assert.equal(process.argv.length, mode === 'direct' ? 3 : 4, 'Only an output directory and explicit capture mode accepted');
assert.match(dir || '', /^generated-artifacts\/bnms-invoice-preview-[a-zA-Z0-9-]+$/);
for (const path of [SOURCE_PATH, `${dir}/review.xlsx`, `${dir}/manifest.json`]) {
  execFileSync('git', ['check-ignore', '-q', path]);
}
// Create-only directory and files: never overwrite an earlier reviewed snapshot.
if (mode !== '--managed-finish') await mkdir(dir, { mode: 0o700 });
const save = async (name, value) => {
  await writeFile(`${dir}/${name}`, value, { mode: 0o600, flag: 'wx' });
  await chmod(`${dir}/${name}`, 0o400);
};
let db;
try {
  const bytes = await readFile(SOURCE_PATH);
  const source = await parseSource(bytes);
  assert.equal(source.length, 1979, 'Source total changed');
  // Preserve malformed rows for explicit blocked outcomes but never query invalid IDs.
  const ids = [...new Set(source.filter(r => !r.errors.includes('Invalid member UUID')).map(r => r.memberId))];
  if (mode !== '--managed-finish') await save('source.xlsx', bytes);
  const tracked = execFileSync('git', ['ls-files', '--', SOURCE_PATH], { encoding: 'utf8' }).trim();
  assert.equal(tracked, '', 'Private source must not be tracked');
  const pathHistory = execFileSync('git', ['log', '--all', '--full-history', '--format=%H', '--', SOURCE_PATH], { encoding: 'utf8' }).trim();
  const blob = execFileSync('git', ['hash-object', SOURCE_PATH], { encoding: 'utf8' }).trim();
  const objects = execFileSync('git', ['rev-list', '--all', '--objects'], { encoding: 'utf8', maxBuffer: 100 * 1024 * 1024 });
  const blobFound = objects.split('\n').some(line => line.split(' ')[0] === blob);
  const historyNote = pathHistory || blobFound
    ? 'Private source found in reachable history. Current input is ignored/untracked; older copies are NOT purged. No shared history rewritten.'
    : 'Source is untracked; neither its path nor exact blob was found in locally reachable Git history. Remote/hidden checkpoints, backups and unreachable objects cannot be certified purged. No history rewritten.';
  if (mode === '--managed-prepare') {
    // Live catalog preflight established no secondary role-assignment table;
    // the final same-transaction catalog must independently confirm this.
    const request = managedRequest(ids, false);
    await save('managed-request.json', JSON.stringify(request));
    await save('managed-request.sql', request.query);
    await save('managed-request-pin.json', JSON.stringify({ requestHash: hash(request) }));
    console.log(JSON.stringify({ stage: 'managed request prepared', sourceRows: source.length, project: PROJECT, requestHash: hash(request) }));
  } else {
  let snapshot;
  if (mode === '--managed-finish') {
    const request = JSON.parse(await readFile(`${dir}/managed-request.json`, 'utf8'));
    const pin = JSON.parse(await readFile(`${dir}/managed-request-pin.json`, 'utf8'));
    assert.equal(hash(request), pin.requestHash);
    assert.deepEqual(request.ids, ids);
    const rawBytes = await readFile(`${dir}/managed-result.json`);
    const receipt = JSON.parse(await readFile(`${dir}/managed-receipt.json`, 'utf8'));
    assert.equal(receipt.project, PROJECT);
    assert.equal(receipt.requestHash, pin.requestHash);
    assert.equal(receipt.rawHash, digest(rawBytes));
    snapshot = await replayManagedSnapshot(request, JSON.parse(rawBytes));
  } else {
  // Only the existing connector's public CA download may use HTTP. No provider,
  // application, workflow, email or RPC modules are imported by this runner.
  const nativeFetch = globalThis.fetch;
  const caURL = 'https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt';
  globalThis.fetch = (url, options) => {
    assert.equal(url, caURL, 'HTTP forbidden except trusted public CA');
    assert.ok(!options?.method || options.method === 'GET');
    return nativeFetch(url, { ...options, redirect: 'error' });
  };
  db = await connectDestination();
  globalThis.fetch = () => { throw new Error('HTTP disabled after verified TLS connection'); };
  snapshot = await captureSnapshot(db, ids);
  await db.end(); db = null;
  }
  const rows = compareRows(source, snapshot), summary = summarize(rows);
  assert.equal(rows.length, 1979);
  assert.equal(new Set(rows.map(r => r.sourceRow)).size, 1979);
  assert.equal(snapshot.members.length + ids.filter(id => !snapshot.members.some(m => m.id === id)).length, ids.length);
  await save('snapshot.json', JSON.stringify(snapshot, null, 2));
  const manifest = { version: 1, mode: 'READ ONLY — no import authorised', sourceHash: SOURCE_HASH,
    sourceSheet: 'Import', mapping, project: PROJECT, tenant: snapshot.tenant,
    capturedAt: snapshot.capturedAt, snapshotHash: hash(snapshot),
    connectionMethod: snapshot.connectionMethod || 'Pinned DEST_DATABASE_URL with verified TLS',
    historyNote, summary, rows };
  const manifestBytes = JSON.stringify(manifest);
  const manifestHash = digest(manifestBytes);
  await save('manifest.json', manifestBytes);
  const workbook = await reviewWorkbook(manifest);
  await save('BNMS-invoice-address-preview.xlsx', workbook);
  const evidence = { sourceHash: SOURCE_HASH, manifestHash, snapshotHash: hash(snapshot),
    workbookHash: digest(workbook), capturedAt: snapshot.capturedAt, project: PROJECT, tenant: snapshot.tenant,
    historyNote, summary, sourceValidationErrors: source.filter(r => r.errors.length).length,
    batches: snapshot.batches, sqlJournal: snapshot.journal, isolation: snapshot.settings, connectionMethod: manifest.connectionMethod,
    noDatabaseWrites: true, noLegacyChanges: true, noProviderCalls: true, noInvoiceChanges: true, noEmailsOrWorkflows: true };
  await save('reconciliation.json', JSON.stringify(evidence, null, 2));
  assert.equal(digest(await readFile(`${dir}/manifest.json`)), manifestHash);
  console.log(JSON.stringify({ ...evidence, sqlJournal: undefined }, null, 2));
  }
} catch (error) {
  await save('failure.json', JSON.stringify({ name: error.name, message: error.message, code: error.code }, null, 2)).catch(() => {});
  console.error('Preview stopped. Inspect restricted failure.json; no member details printed.');
  process.exitCode = 1;
} finally { if (db) await db.end(); }
