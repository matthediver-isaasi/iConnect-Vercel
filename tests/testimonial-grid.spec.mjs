import { test, expect } from '@playwright/test';

// Real CanvasBuilder and public renderer; persistence is deliberately confined
// to browser storage. Never read or write a customer page or external service.
async function mount(page, request) {
  // Keep Vite's reload socket local; the fixture does not need hot reload.
  await page.routeWebSocket(url => url.searchParams.has('token'), socket => socket.onMessage(() => {}));
  const source = await (await request.get('/src/components/canvas/CanvasBuilder.jsx')).text();
  const react = source.match(/from\s+"([^"]*\/\.vite\/deps\/react\.js\?[^"]*)"/)?.[1];
  if (!react) throw new Error('Running Vite app required');
  const dep = name => react.replace(/react\.js\?/, `${name}.js?`);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const req = route.request();
    if (!new URL(req.url()).pathname.startsWith('/api/')) return route.continue();
    if (req.method() !== 'GET') {
      errors.push(`Unexpected API write: ${req.method()} ${new URL(req.url()).pathname}`);
      return route.abort();
    }
    return route.fulfill({ contentType: 'application/json', body: '[]' });
  });
  await page.route('**/__testimonial-grid-fixture*', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><html><body style="margin:0"><div id="root"></div><script type="module">
      import RefreshRuntime from '/@react-refresh';
      RefreshRuntime.injectIntoGlobalHook(window);
      window.$RefreshReg$ = () => {};
      window.$RefreshSig$ = () => type => type;
      window.__vite_plugin_react_preamble_installed__ = true;
      await import('/src/index.css');
      const React = (await import(${JSON.stringify(react)})).default;
      const {createRoot} = (await import(${JSON.stringify(dep('react-dom_client'))})).default;
      const {QueryClient, QueryClientProvider} = await import(${JSON.stringify(dep('@tanstack_react-query'))});
      const {MemoryRouter} = await import(${JSON.stringify(dep('react-router-dom'))});
      const {default: CanvasBuilder} = await import('/src/components/canvas/CanvasBuilder.jsx');
      const {default: CanvasPageRenderer} = await import('/src/components/canvas/CanvasPageRenderer.jsx');
      const {createBlock, normalizeCanvasDesign, validateCanvasDesign} = await import('/src/lib/canvasDesign.js');
      const h = React.createElement;
      window.__TENANT_TYPOGRAPHY_STYLES__ = [];
      const svg = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="teal"/></svg>');
      const block = createBlock('testimonial-grid', {id:'quotes'});
      block.bp.desktop = {x:0,y:0,w:960,h:600};
      block.content = {...block.content, heading:'Optional testimonial authors', items:[
        {quote:'Clear this existing author',author:'Original Author'},
        {quote:'Missing author'},
        {quote:'Empty author',author:''},
        {quote:'Whitespace author',author:' \\t '},
        {quote:'Named quote',author:'Preserved Author'},
        {quote:'Role only',author:' ',role:'Member'},
        {quote:'Company only',company:'Example Company'},
        {quote:'Avatar only',avatarUrl:svg,avatarAlt:'Portrait'},
        {quote:'Logo only',companyLogoUrl:svg,companyLogoAlt:'Company logo'},
        {quote:'Everything except author',author:' ',role:'Director',company:'Sample Organisation',avatarUrl:svg,avatarAlt:'Director portrait',companyLogoUrl:svg,companyLogoAlt:'Organisation logo'},
        {quote:'Blank details',author:' ',role:' \\t ',company:' '},
      ]};
      const initial = normalizeCanvasDesign({version:1,root:{sections:[{id:'root',children:[block]}]}});
      const saved = localStorage.getItem('testimonial-grid-test-page');
      const design = saved ? JSON.parse(saved) : initial;
      function App() {
        const ref = React.useRef();
        const [status,setStatus] = React.useState('');
        const onSave = async next => {
          const issues = validateCanvasDesign(next);
          if (issues.length) { setStatus(JSON.stringify(issues)); throw new Error('Invalid page'); }
          localStorage.setItem('testimonial-grid-test-page', JSON.stringify(next));
          setStatus('Saved isolated page');
        };
        return location.search.includes('public')
          ? h(CanvasPageRenderer,{page:{id:'isolated-grid-page',canvas_design:design},symbols:[],embedded:true})
          : h('div',{style:{height:'100vh'}},
              h('button',{onClick:()=>ref.current.saveNow(),'data-testid':'save-isolated-page'},'Save isolated page'),
              h('output',null,status),
              h(CanvasBuilder,{ref,initialDesign:design,breakpoint:'desktop',onSave}));
      }
      createRoot(document.getElementById('root')).render(h(MemoryRouter,null,
        h(QueryClientProvider,{client:new QueryClient({defaultOptions:{queries:{retry:false}}})},h(App))));
    </script></body></html>`,
  }));
  return errors;
}

async function assertAttribution(page) {
  const figure = quote => page.locator('figure').filter({ has: page.locator('blockquote', { hasText: new RegExp(`^${quote}$`) }) });
  for (const quote of ['Missing author', 'Empty author', 'Whitespace author', 'Blank details']) {
    await expect(figure(quote).locator('figcaption')).toHaveCount(0);
    await expect(figure(quote).locator('blockquote')).toBeVisible();
  }
  await expect(figure('Named quote').locator('cite')).toHaveText('Preserved Author');
  for (const [quote, text] of [['Role only', 'Member'], ['Company only', 'Example Company']]) {
    await expect(figure(quote).locator('figcaption')).toHaveText(text);
    await expect(figure(quote).locator('cite')).toHaveCount(0);
  }
  for (const [quote, alt] of [['Avatar only', 'Portrait'], ['Logo only', 'Company logo']]) {
    await expect(figure(quote).getByAltText(alt, { exact: true })).toBeVisible();
    await expect(figure(quote).locator('cite')).toHaveCount(0);
    await expect(figure(quote).locator('figcaption > div')).toHaveCount(0);
  }
  const all = figure('Everything except author');
  await expect(all.locator('figcaption')).toHaveText('Director, Sample Organisation');
  await expect(all.locator('cite')).toHaveCount(0);
  await expect(all.locator('img')).toHaveCount(2);
}

test('clear author in CanvasBuilder, save and reload, then render the same page publicly', async ({ page, request }) => {
  const errors = await mount(page, request);
  await page.goto('/__testimonial-grid-fixture');
  await expect(page.locator('cite').first()).toHaveText('Original Author', { timeout: 30_000 });
  await assertAttribution(page);
  await page.getByTestId('button-toggle-layers').click();
  await page.getByTestId('canvas-block-quotes').click({ position: { x: 20, y: 20 } });
  await expect(page.getByText('Author (optional)', { exact: true }).first()).toBeVisible();
  await page.getByTestId('testimonial-grid-0-author').fill('');
  await page.getByTestId('save-isolated-page').click();
  await expect(page.locator('output')).toHaveText('Saved isolated page');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('testimonial-grid-test-page')));
  expect(stored.root.sections[0].children[0].content.items[0].author).toBe('');
  await page.reload();
  await expect(page.locator('blockquote').first()).toHaveText('Clear this existing author', { timeout: 30_000 });
  await expect(page.locator('figure').first().locator('figcaption')).toHaveCount(0);
  await assertAttribution(page);
  await page.goto('/__testimonial-grid-fixture?public');
  await expect(page.locator('blockquote').first()).toHaveText('Clear this existing author', { timeout: 30_000 });
  await expect(page.locator('figure').first().locator('figcaption')).toHaveCount(0);
  await assertAttribution(page);
  expect(errors).toEqual([]);
});
