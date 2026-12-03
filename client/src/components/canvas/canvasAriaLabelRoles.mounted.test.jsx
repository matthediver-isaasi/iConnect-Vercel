// Mounted regression guard for the axe "aria-label on a div with no valid
// role" finding: renders the public Canvas renderer (freeform v1 + flow v2,
// normal + embedded) with blocks that carry ARIA labels with and without a
// landmark role, then asserts no <div>/<span> carries aria-label without a
// role and runs axe-core's aria-prohibited-attr rule over the output.
//
// Run: node --import tsx --test client/src/components/canvas/canvasAriaLabelRoles.mounted.test.jsx
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html lang="en"><head><title>Canvas</title></head><body></body></html>', {
  url: 'https://canvas.test/page',
  pretendToBeVisual: true,
  runScripts: 'outside-only',
});
for (const name of [
  'window', 'document', 'navigator', 'localStorage', 'sessionStorage',
  'HTMLElement', 'HTMLInputElement', 'Element', 'Node', 'NodeFilter',
  'DocumentFragment', 'CustomEvent', 'MutationObserver', 'getComputedStyle',
]) Object.defineProperty(globalThis, name, { value: name === 'window' ? dom.window : dom.window[name], configurable: true, writable: true });
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
window.ResizeObserver = globalThis.ResizeObserver;
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
window.__TENANT_TYPOGRAPHY_STYLES__ = [];
globalThis.fetch = async (url) => {
  if (String(url).includes('tenant-canvas-theme')) return { ok: true, json: async () => ({ theme: null }) };
  throw new Error(`Unexpected request in isolated Canvas renderer test: ${url}`);
};
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const React = (await import('react')).default;
globalThis.React = React;
const { act } = React;
const { createRoot } = await import('react-dom/client');
const { MemoryRouter } = await import('react-router-dom');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const { default: LayoutContext } = await import('@/contexts/LayoutContext.jsx');
const { default: CanvasPageRenderer } = await import('./CanvasPageRenderer.jsx');

// axe-core evaluated inside the jsdom window.
const require = createRequire(import.meta.url);
window.eval(readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8'));

const layout = { sessionValidated: true, authResolved: true, memberInfo: null };

function block(id, type, a11y, content = {}) {
  return {
    id, type, a11y,
    content: type === 'text' ? { html: `<p>${id}</p>` } : content,
    geom: { x: 0, y: 0, w: 600, h: 120 },
    style: {},
    flow: { heightMode: 'auto' },
  };
}

function design(version) {
  const texts = [
    block('text-label-only', 'text', { ariaLabel: 'Intro copy' }),
    block('text-nav', 'text', { role: 'navigation', ariaLabel: 'Quick links' }),
    block('text-plain', 'text', {}),
    block('text-region', 'text', { role: 'region', ariaLabel: 'Highlights' }),
  ];
  const flow = { gap: 16, padTop: 0, padBottom: 0 };
  if (version === 1) {
    // Freeform: section *blocks* sit inside the root section's children.
    return {
      version,
      root: {
        sections: [{
          id: 'root-section', style: {}, flow,
          children: [
            { ...block('sec-banner', 'section', { role: 'banner', ariaLabel: 'Site banner' }), geom: { x: 0, y: 0, w: 1200, h: 200 } },
            { ...block('sec-label-only', 'section', { ariaLabel: 'Partners' }), geom: { x: 0, y: 220, w: 1200, h: 200 } },
            ...texts.map((t, i) => ({ ...t, geom: { x: 0, y: 440 + i * 140, w: 600, h: 120 } })),
          ],
        }],
      },
    };
  }
  return {
    version,
    root: {
      sections: [
        { id: 'sec-banner', type: 'section', style: {}, a11y: { role: 'banner', ariaLabel: 'Site banner' }, flow, children: texts.slice(0, 3) },
        { id: 'sec-label-only', type: 'section', style: {}, a11y: { ariaLabel: 'Partners' }, flow, children: texts.slice(3) },
      ],
    },
  };
}

async function render(child) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => root.render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <LayoutContext.Provider value={layout}>{child}</LayoutContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>,
  ));
  return {
    container,
    async close() { await act(async () => root.unmount()); client.clear(); container.remove(); },
  };
}

function roleLessLabelled(container) {
  return [...container.querySelectorAll('div[aria-label], span[aria-label]')]
    .filter((el) => !el.getAttribute('role'))
    .map((el) => el.outerHTML.slice(0, 120));
}

for (const version of [1, 2]) {
  for (const embedded of [false, true]) {
    test(`public renderer v${version}${embedded ? ' (embedded)' : ''}: labels never sit on role-less div/span`, async () => {
      const mounted = await render(
        <CanvasPageRenderer page={{ id: `a11y-${version}`, canvas_design: design(version) }} embedded={embedded} forceBreakpoint="desktop" />,
      );
      try {
        const { container } = mounted;
        assert.deepEqual(roleLessLabelled(container), []);

        const byId = (id) => container.querySelector(`[data-cb="${id}"]`);
        // Label without a role keeps its accessible name via a neutral role.
        assert.equal(byId('text-label-only').getAttribute('aria-label'), 'Intro copy');
        assert.equal(byId('text-label-only').getAttribute('role'), 'group');
        // Non-section landmark roles stay as attributes.
        assert.equal(byId('text-nav').getAttribute('role'), embedded ? 'group' : 'navigation');
        assert.equal(byId('text-region').getAttribute('role'), embedded ? 'group' : 'region');
        // Unlabelled, role-less blocks are untouched.
        assert.equal(byId('text-plain').getAttribute('role'), null);
        assert.equal(byId('text-plain').getAttribute('aria-label'), null);
        // Section with landmark role renders as the landmark element.
        const banner = byId('sec-banner');
        assert.equal(banner.tagName, embedded ? 'SECTION' : 'HEADER');
        // Inside the stage's <main> a <header> is generic, so the authored
        // landmark role stays explicit to keep the label valid.
        assert.equal(banner.getAttribute('role'), embedded ? null : 'banner');
        assert.equal(banner.getAttribute('aria-label'), 'Site banner');
        // Labelled section without role: <section> already permits a name.
        assert.equal(byId('sec-label-only').tagName, 'SECTION');
        assert.equal(byId('sec-label-only').getAttribute('aria-label'), 'Partners');

        const result = await window.axe.run(container, { runOnly: ['aria-prohibited-attr', 'aria-allowed-attr', 'aria-allowed-role'] });
        assert.deepEqual(Array.from(result.violations, (v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 100)).join(' | ')}`), []);
      } finally {
        await mounted.close();
      }
    });
  }
}
