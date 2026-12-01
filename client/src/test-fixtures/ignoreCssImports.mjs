// Test-only: stub stylesheet imports so components that `import './x.css'`
// can be loaded under `node --import tsx --test` (Node cannot evaluate .css).
import { registerHooks } from 'node:module';

registerHooks({
  load(url, context, nextLoad) {
    if (/\.css(\?.*)?$/.test(url)) {
      return { format: 'module', source: 'export default {};', shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
