// Synthetic, read-only browser fixture. No database, payment or email endpoints.
// Run directly: node tests/fixtures/event-funnel-country-server.mjs
import { createServer } from 'node:http';
import { build } from 'esbuild';
import { countryBuildOptions } from './event-funnel-country-build.mjs';

const result = await build({
  ...countryBuildOptions, format: 'esm',
  stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import Checkout from './client/src/components/booking/EventFunnelCheckoutSlot.jsx';
    import {countryFixture} from './tests/fixtures/event-funnel-country-build.mjs';
    globalThis.__countryFixture = countryFixture({member:true});
    createRoot(document.getElementById('root')).render(<Checkout
      snapshot={{session:{id:'fixture',revision:2,state:'held'},route:{checkoutStageId:'intermediate'}}}
      checkoutEligibility={{allowed:true,canSubmitNow:()=>true}} change={async()=>{}} refresh={async()=>{}}/>);
  ` },
  plugins: [
    ...countryBuildOptions.plugins,
    {
      name: 'browser-fixture-data',
      setup(builder) {
        builder.onResolve({ filter: /event-funnel-country-build.mjs$/ }, () => ({ path: 'data', namespace: 'browser-data' }));
        builder.onLoad({ filter: /.*/, namespace: 'browser-data' }, async () => {
          const { readFile } = await import('node:fs/promises');
          const source = await readFile(new URL('./event-funnel-country-build.mjs', import.meta.url), 'utf8');
          return { contents: source.slice(source.indexOf('export const completeAddress')), loader: 'js' };
        });
      },
    },
  ],
});
const js = result.outputFiles.find(file => file.path.endsWith('.js')) || result.outputFiles[0];
createServer((req, res) => {
  if (req.url === '/app.js') {
    res.setHeader('Content-Type', 'text/javascript'); res.end(js.text); return;
  }
  if (req.url?.startsWith('/api/')) { res.writeHead(403); res.end('No live APIs in this fixture'); return; }
  res.setHeader('Content-Type', 'text/html');
  res.end(`<!doctype html><html lang="en"><meta charset="UTF-8"><title>Funnel country verification</title>
    <style>body{font:16px system-ui;max-width:850px;margin:30px auto;padding:20px}
    label{display:block;margin:12px 0}select,input{display:block;padding:8px;min-width:260px}
    button{padding:8px;margin:8px}fieldset{border:0;padding:0}svg{width:20px;height:20px}
    .sr-only,[aria-hidden=true]{display:none}</style>
    <h1>Isolated funnel billing verification</h1><p>No real purchases can be submitted.</p>
    <div id="root"></div><script type="module" src="/app.js"></script></html>`);
}).listen(5000, '0.0.0.0', () => console.log('Country browser fixture listening on port 5000'));
