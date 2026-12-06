import { Worker } from 'node:worker_threads';
// Explicit literal renderer import in delegateBadgePreview.js plus includeFiles
// in vercel.json retain the same authoritative modules for this isolated worker.
export const BADGE_RENDER_MS = 5000;
export function createDelegateBadgeRenderer({ WorkerClass = Worker, timeoutMs = BADGE_RENDER_MS } = {}) {
 let active = false;
 return async function renderDelegateBadge(payload) {
  if (active) throw Object.assign(new Error('Renderer busy'), { badgeCode: 'BADGE_RENDERER_UNAVAILABLE' });
  active = true;
  let worker, timer;
  try {
    return await new Promise((resolve, reject) => {
      worker = new WorkerClass(`
        const { parentPort, workerData } = require('node:worker_threads');
        import(workerData.renderer).then(async ({renderBadge}) => {
          const image = await renderBadge(workerData.payload, {format:'png', target:'preview', dpi:150});
          parentPort.postMessage({body:image.body});
        }).catch(() => parentPort.postMessage({failed:true}));
      `, { eval: true, env: {}, execArgv: [],
        workerData: { payload, renderer: new URL('../../shared/badgeRenderer/index.js', import.meta.url).href },
        resourceLimits: { maxOldGenerationSizeMb: 128 } });
      timer = setTimeout(() => reject(Object.assign(new Error('Render deadline'), { badgeCode: 'BADGE_RENDER_TIMEOUT' })), Math.min(timeoutMs, BADGE_RENDER_MS));
      worker.once('message', value => value.failed ? reject(new Error('Render failed')) : resolve(Buffer.from(value.body)));
      worker.once('error', () => reject(new Error('Renderer unavailable')));
      worker.once('exit', code => { if (code !== 0) reject(new Error('Renderer exited')); });
    });
  } finally {
    clearTimeout(timer);
    if (worker) await worker.terminate();
    active = false;
  }
 };
}
export const renderDelegateBadge = createDelegateBadgeRenderer();
