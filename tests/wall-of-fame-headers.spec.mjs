import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createBlock, normalizeCanvasDesign } from '../client/src/lib/canvasDesign.js';
import { resolveWallOfFameHeadingLevel } from '../client/src/lib/wallOfFameHeadings.js';

// Run against the development workflow:
// playwright test --config=tests/wall-of-fame-headers.config.mjs
// Real components, inspector and Builder; synthetic public data and a local
// serialized-design save boundary. No API writes or live-page verification.
// Axe is injected and invoked in the preview iframe, not the editor document.
const require = createRequire(import.meta.url);
const axe = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const section = { id: 'section', name: 'Our community', description: 'Section introduction', is_active: true };
const categories = [
  { id: 'commissioners', name: 'Commissioners', description: 'Category introduction' },
  { id: 'fellows', name: 'Fellows', description: 'Fellow introduction' },
];
const person = { id: 'person', title_prefix: 'Dr', first_name: 'Alex', last_name: 'Example', job_title: 'Researcher', biography: 'A meaningful biography.' };

async function mount(page, request, { mode = 'all', level, hidden = false, version = 2, iedit = false, builder = false } = {}) {
  const response = await request.get('/src/components/canvas/blocks/dynamicBlocks.jsx');
  const source = await response.text();
  const react = source.match(/from\s+"([^"]*\/\.vite\/deps\/react\.js\?[^"]*)"/)?.[1];
  if (!react) throw new Error('Running Vite app required');
  const dep = name => react.replace(/react\.js\?/, `${name}.js?`);
  const block = createBlock('wall-of-fame', { id: 'wall' });
  // Deliberately omit the new settings to exercise previously saved blocks.
  block.content = { sectionId: section.id, categoryId: mode === 'pinned' ? 'commissioners' : null, columns: { desktop: 3 }, showPhoto: true, showJobTitle: true, showBioSnippet: true };
  if (hidden) block.content.showHeader = false;
  if (level !== undefined) block.content.headingLevel = level;
  block.geom = { x: 0, y: 0, w: 1100, h: 850 };
  block.flow = { heightMode: 'auto' };
  block.a11y = { ariaLabel: 'Honoured people' };
  const design = version === 2
    ? { version: 2, root: { sections: [{ id: 'section-node', type: 'section', style: {}, flow: { gap: 0 }, children: [block] }] } }
    : { version: 1, root: { sections: [{ id: 'root-section', children: [block] }] } };
  const errors = [], denied = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== new URL(response.url()).origin) {
      // Font loaders are intentionally local-only; do not contact a CDN.
      if (req.method() === 'GET' && ['https://cdnjs.cloudflare.com', 'https://fonts.googleapis.com'].includes(url.origin)) {
        return route.fulfill({ contentType: 'text/css', body: '' });
      }
      denied.push(`${req.method()} ${url.origin}`);
      return route.abort();
    }
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (req.method() !== 'GET') {
      denied.push(`${req.method()} ${url.pathname}`);
      return route.fulfill({ status: 405, body: 'Fixture forbids writes' });
    }
    let data = [];
    if (url.pathname === '/api/public/wall-of-fame') {
      data = url.searchParams.get('type') === 'sections' ? [section]
        : url.searchParams.get('type') === 'categories' ? (mode === 'single' ? categories.slice(0, 1) : categories)
          : [person];
    } else if (url.pathname.includes('theme')) data = { theme: null };
    else if (url.pathname.includes('symbols')) data = { symbols: [] };
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
  });
  const preamble = `
    import RefreshRuntime from '/@react-refresh';
    RefreshRuntime.injectIntoGlobalHook(window);
    window.$RefreshReg$ = () => {};
    window.$RefreshSig$ = () => type => type;
    window.__vite_plugin_react_preamble_installed__ = true;
    await import('/src/index.css');
    const React = (await import(${JSON.stringify(react)})).default;
    const {createRoot} = (await import(${JSON.stringify(dep('react-dom_client'))})).default;
    const {QueryClient,QueryClientProvider} = await import(${JSON.stringify(dep('@tanstack_react-query'))});
    const {MemoryRouter} = await import(${JSON.stringify(dep('react-router-dom'))});
    const {default:LayoutContext} = await import('/src/contexts/LayoutContext.jsx');
    const {default:CanvasPageRenderer} = await import('/src/components/canvas/CanvasPageRenderer.jsx');
    const {DYNAMIC_BLOCK_DEFINITIONS} = await import('/src/components/canvas/blocks/dynamicBlocks.jsx');
    const {normalizeCanvasDesign} = await import('/src/lib/canvasDesign.js');
    const h = React.createElement;
    const initial = ${JSON.stringify(design)};
    const client = new QueryClient({defaultOptions:{queries:{retry:false}}});
    const wall = d => d.root.sections[0].children[0];
    const stored = () => JSON.parse(localStorage.getItem('wall-header-design') || 'null') || initial;
    const wrap = child => h(MemoryRouter,null,h(QueryClientProvider,{client},
      h(LayoutContext.Provider,{value:{sessionValidated:true,authResolved:true,memberInfo:null}},child)));
  `;
  await page.route('**/__wall-preview', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><html lang="en"><title>Public preview</title><body><h1>Community</h1><div id="context"></div><div id="root"></div><script type="module">
      ${preamble}
      const design = normalizeCanvasDesign(stored());
      const level = [2,3,4].includes(Number(wall(design).content.headingLevel)) ? Number(wall(design).content.headingLevel) : 2;
      for(let n=2;n<level;n++) { const el=document.createElement('h'+n);el.textContent='Surrounding level '+n;document.getElementById('context').append(el); }
      createRoot(document.getElementById('root')).render(wrap(h(CanvasPageRenderer,{page:{id:'fixture-page',canvas_design:design},symbols:[],embedded:true,forceBreakpoint:'desktop'})));
    </script></body></html>`,
  }));
  await page.route('**/__wall-editor', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><html lang="en"><title>Editor fixture</title><body>
      <h1>Editor</h1><h4 id="parent-only-violation">Deliberately invalid editor shell heading</h4>
      <div id="root"></div><iframe title="Public preview" src="/__wall-preview" style="width:1200px;height:950px"></iframe>
      <script type="module">
      ${preamble}
      const {IEditWallOfFameElementRenderer:IEdit} = await import('/src/components/iedit/elements/IEditWallOfFameElement.jsx');
      const {default:CanvasBuilder} = await import('/src/components/canvas/CanvasBuilder.jsx');
      localStorage.setItem('canvas.layersPanel.open','false');
      const initialStored = stored();
      function App() {
        const [design,setDesign] = React.useState(initialStored);
        const def = DYNAMIC_BLOCK_DEFINITIONS['wall-of-fame'];
        const update = fn => setDesign(d => ({...d,root:{...d.root,sections:[{...d.root.sections[0],children:[fn(wall(d))]}]}}));
        return h(React.Fragment,null,
          ${builder ? "h('div',{style:{height:950}},h(CanvasBuilder,{initialDesign:initialStored,onDesignChange:setDesign}))" : "h('aside',null,h(def.Inspector,{block:wall(design),update}))"},
          h('button',{onClick:()=>{localStorage.setItem('wall-header-design',JSON.stringify(normalizeCanvasDesign(design)));document.querySelector('iframe').src='/__wall-preview?reload='+Date.now();}},'Save fixture design'),
          h('div',{'data-testid':'editor-output'},${iedit ? "h(IEdit,{element:{content:{section_id:'section',show_category_name:true,custom_title:'Authored title',heading_text:'<h2>Authored intro</h2>'}}})" : "h(def.Editor,{block:wall(design),breakpoint:'desktop'})"}));
      }
      createRoot(document.getElementById('root')).render(wrap(h(App)));
      </script></body></html>`,
  }));
  await page.goto('/__wall-editor');
  const frame = page.frameLocator('iframe');
  await expect(frame.getByRole('region', { name: 'Honoured people' })).toBeVisible();
  await expect(frame.getByText(mode === 'all' ? 'Commissioners' : 'Dr Alex Example').first()).toBeVisible();
  return { frame, errors, denied };
}

async function audit(page) {
  const frame = page.frames().find(f => f.url().includes('__wall-preview'));
  await frame.addScriptTag({ content: axe });
  const result = await frame.evaluate(async () => ({
    title: document.title,
    parentMarker: !!document.getElementById('parent-only-violation'),
    violations: (await window.axe.run(document, { runOnly: ['heading-order'] })).violations.map(v => v.id),
  }));
  expect(result).toEqual({ title: 'Public preview', parentMarker: false, violations: [] });
}

test('defaults and supported heading levels survive the design round trip', () => {
  const block = createBlock('wall-of-fame');
  expect(block.content).toMatchObject({ showHeader: true, headingLevel: 2 });
  for (const value of [undefined, null, 0, 1, 5, 6, 'bad', 'h3']) expect(resolveWallOfFameHeadingLevel(value)).toBe(2);
  for (const value of [2, 3, 4, '3']) expect(resolveWallOfFameHeadingLevel(value)).toBe(Number(value));
  expect(normalizeCanvasDesign({ version: 1, root: { sections: [{ id: 'root', children: [block] }] } }).root.sections[0].children[0].content.showHeader).toBe(true);
});

for (const version of [1, 2]) for (const mode of ['all', 'single', 'pinned']) for (const hidden of [false, true]) for (const level of [undefined, 3, 4]) {
  const base = level || 2;
  test(`Canvas v${version} ${mode} H${base}, header ${hidden ? 'hidden' : 'shown'}: hierarchy and navigation`, async ({ page, request }) => {
    const { frame, errors, denied } = await mount(page, request, { version, mode, hidden, level });
    const region = frame.getByRole('region', { name: 'Honoured people' });
    if (mode === 'all') {
      await expect(region.getByRole('heading', { name: 'Our community' })).toHaveCount(hidden ? 0 : 1);
      await expect(region.getByText('Section introduction')).toHaveCount(hidden ? 0 : 1);
      await expect(region.getByRole('heading', { name: 'Commissioners', level: hidden ? base : base+1 })).toBeVisible();
      await audit(page);
      await region.getByRole('heading', { name: 'Commissioners' }).click();
    }
    await expect(region.getByText('Dr Alex Example').first()).toBeVisible();
    await expect(region.getByRole('heading', { name: 'Commissioners', level: base })).toHaveCount(hidden ? 0 : 1);
    await expect(region.getByText('Category introduction')).toHaveCount(hidden ? 0 : 1);
    await expect(region.getByRole('heading', { name: 'Dr Alex Example', level: hidden ? base : base+1 })).toHaveCount(2);
    await expect(region.getByText('Researcher').first()).toBeVisible();
    await expect(region.getByText('A meaningful biography.').first()).toBeVisible();
    // No title/description wrapper remains when pinned/auto-selected headers are off.
    if (hidden && mode !== 'all') {
      await expect(region.locator('.max-w-7xl > div > .mb-8')).toHaveCount(0);
      await expect(region.locator('.max-w-7xl > div > div')).toHaveCount(1);
    }
    await audit(page);
    await expect(region.getByRole('button', { name: 'Back to Categories' })).toHaveCount(mode === 'all' ? 1 : 0);
    if (mode === 'all') {
      await region.getByRole('button', { name: 'Back to Categories' }).click();
      await expect(region.getByRole('heading', { name: 'Fellows', level: hidden ? base : base+1 })).toBeVisible();
      await audit(page);
    }
    expect([...errors, ...denied]).toEqual([]);
  });
}

for (const level of [2, 3, 4]) {
  test(`inspector H${level}: toggle, save/reload and editor/public parity`, async ({ page, request }) => {
    const { frame, errors, denied } = await mount(page, request, { mode: 'pinned' });
    const toggle = page.getByRole('switch', { name: 'Show header', exact: true });
    await expect(toggle).toBeChecked();
    await page.getByTestId('select-wall-of-fame-heading-level').click();
    await page.getByRole('option', { name: `H${level}`, exact: true }).click();
    const output = page.getByTestId('editor-output');
    await expect(output.getByRole('heading', { name: 'Commissioners', level })).toBeVisible();
    const before = await output.getByRole('heading', { name: 'Commissioners' }).evaluate(el => ({ size:getComputedStyle(el).fontSize, font:getComputedStyle(el).fontFamily, weight:getComputedStyle(el).fontWeight }));
    expect(before).toEqual({ size:'32px', font:'Poppins', weight:'700' });
    await toggle.click();
    await expect(output.getByRole('heading', { name: 'Commissioners' })).toHaveCount(0);
    await expect(output.getByRole('heading', { name: 'Dr Alex Example', level })).toHaveCount(2);
    await page.getByRole('button', { name: 'Save fixture design' }).click();
    await page.reload();
    await expect(toggle).not.toBeChecked();
    await expect(page.getByTestId('select-wall-of-fame-heading-level')).toHaveText(`H${level}`);
    await expect(frame.getByRole('heading', { name: 'Commissioners' })).toHaveCount(0);
    await expect(frame.getByRole('heading', { name: 'Dr Alex Example', level })).toHaveCount(2);
    await audit(page);
    await toggle.click();
    await page.getByRole('button', { name: 'Save fixture design' }).click();
    await page.reload();
    await expect(toggle).toBeChecked();
    await expect(frame.getByRole('heading', { name: 'Commissioners', level })).toBeVisible();
    await expect(frame.getByRole('heading', { name: 'Dr Alex Example', level: level+1 })).toHaveCount(2);
    await audit(page);
    expect([...errors, ...denied]).toEqual([]);
  });
}

test('legacy iEdit keeps authored intro/title, typography and H3/H4 ranks', async ({ page, request }) => {
  const { errors, denied } = await mount(page, request, { mode: 'single', iedit: true });
  const output = page.getByTestId('editor-output');
  await expect(output.getByRole('heading', { name: 'Authored intro', level: 2 })).toBeVisible();
  await expect(output.getByRole('heading', { name: 'Authored title', level: 3 })).toBeVisible();
  await expect(output.getByRole('heading', { name: 'Dr Alex Example', level: 4 })).toHaveCount(2);
  await expect(output.getByText('Category introduction')).toBeVisible();
  expect([...errors, ...denied]).toEqual([]);
});

for (const version of [1, 2]) {
  test(`real Canvas Builder v${version}: inspector changes persist through serialization and reload`, async ({ page, request }) => {
    const { frame, errors, denied } = await mount(page, request, { mode: 'pinned', builder: true, version });
    await page.locator('[data-block-id="wall"]').first().click({ position: { x: 20, y: 20 } });
    const toggle = page.getByRole('switch', { name: 'Show header', exact: true });
    await expect(toggle).toBeChecked();
    await toggle.click();
    await page.getByRole('button', { name: 'Save fixture design' }).click();
    await page.reload();
    await page.locator('[data-block-id="wall"]').first().click({ position: { x: 20, y: 20 } });
    await expect(toggle).not.toBeChecked();
    await expect(frame.getByRole('heading', { name: 'Commissioners' })).toHaveCount(0);
    await expect(frame.getByRole('heading', { name: 'Dr Alex Example', level: 2 })).toHaveCount(2);
    await audit(page);
    expect([...errors, ...denied]).toEqual([]);
  });
}
