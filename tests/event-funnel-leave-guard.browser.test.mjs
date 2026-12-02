// Leaving checkout while places are held: links and browser Back open the
// warning; staying keeps the reservation; leaving releases it, then navigates.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';

let server, browser, origin, releases;
before(async () => {
  const output = await build({
    stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
      import React,{useState} from 'react'; import {createRoot} from 'react-dom/client';
      import {BrowserRouter,Routes,Route,Link} from 'react-router-dom';
      import Guard from './client/src/components/booking/CheckoutLeaveGuard.jsx';
      import {markFunnelPaymentStarted,setFunnelLeaveHook} from './client/src/lib/eventFunnelLeaveGuard.mjs';
      import {InPageBody} from './client/src/components/booking/EventFunnelInPageJourney.jsx';
      import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
      // Card form open: the session is no longer 'held' (active false) but an
      // unpaid card attempt registers how to cancel it.
      function CardWindow(){
        const control=React.useRef(null);
        const [exited,setExited]=useState(false);
        React.useEffect(()=>{
          setFunnelLeaveHook('s3',async()=>{window.cancels=(window.cancels||0)+1;
            return window.failCancel?{ok:false}:{ok:true};});
          return ()=>setFunnelLeaveHook('s3',null);
        },[]);
        if(exited)return <h1 data-testid="exited">Event page</h1>;
        const snapshot={session:{id:'s3',revision:1,state:'payable'},serverNow:new Date().toISOString(),
          graph:{nodes:[{id:'source',type:'source'},{id:'checkout',type:'checkout'}],entry:'source'},
          route:{route:['source','checkout'],currentNodeId:'checkout',atCheckout:true},holds:[],drafts:{}};
        return <div><Guard sessionId="s3" active={false} controlRef={control}/>
          <InPageBody snapshot={snapshot} change={()=>null} refresh={()=>{}} pending={false} frozen={false} expired={false}
            blocked={false} canMutateOffer={()=>true} checkoutEligibility={{allowed:true}} holding
            requestLeave={after=>control.current?.(after)===true} onExit={()=>setExited(true)}/></div>;
      }
      function CheckoutWindow(){
        const control=React.useRef(null);
        const [exited,setExited]=useState(false);
        if(exited)return <h1 data-testid="exited">Event page</h1>;
        const snapshot={session:{id:'s2',revision:1,state:'held'},serverNow:new Date().toISOString(),
          graph:{nodes:[{id:'source',type:'source'},{id:'checkout',type:'checkout'}],entry:'source'},
          route:{route:['source','checkout'],currentNodeId:'checkout',atCheckout:true},holds:[],drafts:{}};
        return <div><Guard sessionId="s2" active controlRef={control}/>
          <InPageBody snapshot={snapshot} change={()=>null} refresh={()=>{}} pending={false} frozen={false} expired={false}
            blocked={false} canMutateOffer={()=>true} checkoutEligibility={{allowed:true}} holding
            requestLeave={after=>control.current?.(after)===true} onExit={()=>setExited(true)}/></div>;
      }
      function Checkout(){
        const [paying,setPaying]=useState(false);
        return <div><h1 data-testid="checkout">Checkout</h1>
          <Link to="/other" data-testid="link">Other page</Link>
          <a href="#terms" data-testid="hash">Terms</a>
          <button data-testid="pay" onClick={()=>{markFunnelPaymentStarted('s1');setPaying(true);}}>Pay</button>
          <Guard sessionId="s1" active={!paying}/></div>;
      }
      createRoot(document.getElementById('root')).render(<BrowserRouter><Routes>
        <Route path="/" element={<Link to="/checkout" data-testid="start">Start</Link>}/>
        <Route path="/checkout" element={<Checkout/>}/>
        <Route path="/other" element={<h1 data-testid="other">Other</h1>}/>
        <Route path="/card" element={<QueryClientProvider client={new QueryClient()}><CardWindow/></QueryClientProvider>}/>
        <Route path="/window" element={<QueryClientProvider client={new QueryClient()}><CheckoutWindow/></QueryClientProvider>}/>
      </Routes></BrowserRouter>);` },
    bundle: true, write: false, format: 'esm', outdir: 'out', loader: { '.css': 'css' }, jsx: 'automatic',
    plugins: [{ name: 'isolated', setup(b) {
      b.onResolve({ filter: /EventFunnelCheckoutSlot$/ }, () => ({ path: 'slot', namespace: 'fixture' }));
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ loader: 'jsx', resolveDir: process.cwd(),
        contents: 'export default function Slot(){return <p data-testid="cart">Cart</p>};' }));
    } }],
  });
  const js = output.outputFiles.find(f => f.path.endsWith('.js')).text;
  server = createServer(async (req, res) => {
    if (req.url === '/app.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(js); return; }
    if (req.url === '/api/event-funnels/journey') {
      let body = ''; for await (const chunk of req) body += chunk;
      releases.push(JSON.parse(body));
      res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ released: true, state: 'cancelled' })); return;
    }
    res.setHeader('Content-Type', 'text/html');
    res.end('<!doctype html><html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ executablePath: execFileSync('which', ['chromium'], { encoding: 'utf8' }).trim(), headless: true, args: ['--no-sandbox'] });
});
after(async () => { await browser?.close(); if (server) await new Promise(resolve => server.close(resolve)); });

async function openCheckout() {
  releases = [];
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(origin);
  await page.getByTestId('start').click();
  await page.getByTestId('checkout').waitFor();
  return { page, errors };
}

test('a site link warns; staying keeps the reservation; leaving releases then navigates', async () => {
  const { page, errors } = await openCheckout();
  await page.getByTestId('hash').click();
  assert.equal(await page.getByTestId('checkout-leave-dialog').count(), 0);
  await page.getByTestId('link').click();
  await page.getByTestId('checkout-leave-dialog').waitFor();
  await page.getByTestId('checkout-leave-stay').click();
  await page.getByTestId('checkout-leave-dialog').waitFor({ state: 'detached' });
  assert.equal(new URL(page.url()).pathname, '/checkout');
  assert.equal(releases.length, 0);
  await page.getByTestId('link').click();
  await page.getByTestId('checkout-leave-confirm').click();
  await page.getByTestId('other').waitFor();
  assert.deepEqual(releases, [{ action: 'release', sessionId: 's1' }]);
  // Back from the new page returns to checkout's original entry, not a loop.
  await page.goBack();
  await page.getByTestId('checkout').waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});

test('browser Back warns; staying re-arms; leaving releases and goes back', async () => {
  const { page, errors } = await openCheckout();
  await page.goBack();
  await page.getByTestId('checkout-leave-dialog').waitFor();
  assert.equal(new URL(page.url()).pathname, '/checkout');
  await page.getByTestId('checkout-leave-stay').click();
  await page.goBack();
  await page.getByTestId('checkout-leave-dialog').waitFor();
  await page.getByTestId('checkout-leave-confirm').click();
  await page.getByTestId('start').waitFor();
  assert.equal(new URL(page.url()).pathname, '/');
  assert.equal(releases.length, 1);
  assert.deepEqual(errors, []);
  await page.close();
});

test('once payment has started nothing warns or releases', async () => {
  const { page } = await openCheckout();
  await page.getByTestId('pay').click();
  await page.waitForTimeout(100);
  await page.getByTestId('link').click();
  await page.getByTestId('other').waitFor();
  assert.equal(await page.getByTestId('checkout-leave-dialog').count(), 0);
  assert.equal(releases.length, 0);
  await page.close();
});

test('the X on the checkout window warns; staying keeps it open; leaving releases and exits', async () => {
  releases = [];
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(origin + '/window');
  const checkout = page.getByTestId('journey-checkout-dialog');
  await checkout.getByTestId('cart').waitFor();
  await checkout.getByRole('button', { name: 'Close' }).click();
  await page.getByTestId('checkout-leave-dialog').waitFor();
  await page.getByTestId('checkout-leave-stay').click();
  await page.getByTestId('checkout-leave-dialog').waitFor({ state: 'detached' });
  assert.equal(await checkout.isVisible(), true);
  await page.keyboard.press('Escape');
  await page.getByTestId('checkout-leave-dialog').waitFor();
  await page.getByTestId('checkout-leave-confirm').click();
  await page.getByTestId('exited').waitFor();
  assert.deepEqual(releases, [{ action: 'release', sessionId: 's2' }]);
  assert.deepEqual(errors, []);
  await page.close();
});

test('with the card form open, the X warns, cancels the unpaid card attempt, then releases', async () => {
  releases = [];
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(origin + '/card');
  const checkout = page.getByTestId('journey-checkout-dialog');
  await checkout.getByTestId('cart').waitFor();
  // A failed cancellation keeps the reservation and says so.
  await page.evaluate(() => { window.failCancel = true; });
  await checkout.getByRole('button', { name: 'Close' }).click();
  await page.getByTestId('checkout-leave-card').waitFor();
  await page.getByTestId('checkout-leave-confirm').click();
  await page.getByTestId('checkout-leave-error').waitFor();
  assert.equal(releases.length, 0);
  await page.getByTestId('checkout-leave-stay').click();
  assert.equal(await checkout.isVisible(), true);
  await page.evaluate(() => { window.failCancel = false; });
  await checkout.getByRole('button', { name: 'Close' }).click();
  await page.getByTestId('checkout-leave-confirm').click();
  await page.getByTestId('exited').waitFor();
  assert.equal(await page.evaluate(() => window.cancels), 2);
  assert.deepEqual(releases, [{ action: 'release', sessionId: 's3' }]);
  assert.deepEqual(errors, []);
  await page.close();
});
