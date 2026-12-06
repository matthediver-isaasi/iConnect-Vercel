// Run separately with `env -i PATH="$PATH" node --test ...`. The general
// JS isolation boundary intentionally rejects arbitrary workers. This test
// imports only the renderer/worker, with no DB, session or operational modules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import sharp from 'sharp';
import { createDelegateBadgeRenderer, renderDelegateBadge } from '../api/_lib/delegateBadgeRender.js';
import { defaultBadgeDefinition, buildRenderPayload } from '../shared/badgeRenderer/index.js';
const payload = () => buildRenderPayload({ definition: defaultBadgeDefinition(), values: { qr_code: 'synthetic-worker-qr' } });
test('real worker renders PNG, rejects overload, and can be reused without credentials', async () => {
  const first = renderDelegateBadge(payload());
  await assert.rejects(renderDelegateBadge(payload()), e => e.badgeCode === 'BADGE_RENDERER_UNAVAILABLE');
  assert.equal((await sharp(await first).metadata()).format, 'png');
  assert.equal((await sharp(await renderDelegateBadge(payload())).metadata()).format, 'png');
});
test('deadline terminates an actually blocked worker and releases concurrency slot', async () => {
  let terminated = 0;
  class BlockedWorker extends Worker {
    constructor(_source, options) { super('while(true) {}', options); }
    async terminate() { terminated++; return super.terminate(); }
  }
  const render = createDelegateBadgeRenderer({ WorkerClass: BlockedWorker, timeoutMs: 30 });
  const start = performance.now();
  for (let i = 0; i < 2; i++) await assert.rejects(render(payload()), e => e.badgeCode === 'BADGE_RENDER_TIMEOUT');
  assert.equal(terminated, 2);
  assert.ok(performance.now() - start < 2000);
});
