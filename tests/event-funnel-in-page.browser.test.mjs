// Isolated UI evidence only: no tenant, database, storage or payment access.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { mkdir } from 'node:fs/promises';

let browser, server, origin;
before(async () => {
  const output = await build({
    stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
      import React,{useState,useEffect} from 'react';
      import {createRoot} from 'react-dom/client';
      import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
      import {InPageBody} from './client/src/components/booking/EventFunnelInPageJourney.jsx';
      import ComplexFunnelTicketChoice from './client/src/components/booking/ComplexFunnelTicketChoice.jsx';
      import {EventReservationProvider} from './client/src/contexts/EventReservationContext.jsx';
      const params=new URLSearchParams(location.search);
      const event={id:'conference',kind:params.get('kind')||'simple',tenantId:'fixture'};
      const nodes=[
        {id:'source',type:'source',event,ticketIds:['A'],requires:[],accept:'extra'},
        {id:'extra',type:params.has('event')?'event':'addon',event,ticketIds:['B','C'],requires:['source'],accept:'checkout',skip:'checkout',
          presentation:{heading:'Join our workshop',imageUrl:'/banner.svg',bodyHtml:'<p><strong>Hands-on learning</strong><script>window.injected=true</script></p>'}},
        ...(params.has('sequence') ? [{id:'next',type:'event',event:{id:'conference',kind:'simple'},
          presentation:{heading:'Next event',bodyHtml:'<p>Choose a further event</p>'}}] : []),
        {id:'checkout',type:'checkout'}
      ];
      const sourceAnswers={purchaser:{first_name:'Pat',last_name:'Buyer',email:'pat@example.org'},terms_accepted:true,terms_content:'T',
        code_of_conduct_accepted:true,code_of_conduct_content:'C',
        attendeesByTicket:{A:[{first_name:'Ann',last_name:'A',email:'ann@example.org'},{first_name:'Bob',last_name:'B',email:'bob@example.org'}]}};
      window.calls=[];
      function EntryApp(){
        const [offer,setOffer]=useState(null),[cart,setCart]=useState({});
        useEffect(()=>{fetch('/offer/extra').then(r=>r.json()).then(setOffer)},[]);
        if(!offer)return null;
        return <EventReservationProvider value={{snapshot:{},offer}}>
          <ComplexFunnelTicketChoice eventId="conference" tickets={offer.tickets} cart={cart} setCart={setCart}
            memberInfo={{id:'member',first_name:'Fixture',last_name:'Buyer',email:'buyer@example.test'}}
            isSoldOut={t=>t.is_sold_out===true} isRestricted={()=>false} isReleaseBlocked={()=>false}
            getRemaining={t=>t.remaining} eventOptions={{}}/>
          <output data-testid="entry-selection">{Object.keys(cart).join(',')}</output>
        </EventReservationProvider>;
      }
      function App(){
        const [step,setStep]=useState('extra'),[revision,setRevision]=useState(1);
        const [requestError,setRequestError]=useState(null);
        const snapshot={session:{id:'fixture',revision,state:'held'},serverNow:new Date().toISOString(),graph:{nodes,entry:'source'},
          route:{route:['source','extra'],currentNodeId:step,atCheckout:step==='checkout'},holds:[],drafts:{source:sourceAnswers}};
        async function change(command){
          window.calls.push(command);
          if(window.rejectNextChoice){
            setRequestError({code:'INCOMPATIBLE_COMPANY',message:'These events use different payment or accounting accounts.'});
            return null;
          }
          setRequestError(null);setStep(params.has('sequence')&&step==='extra'?'next':'checkout');setRevision(v=>v+1);return {ok:true};
        }
        return <main><h1>Spring Meeting</h1><InPageBody snapshot={snapshot} change={change} refresh={()=>{}} pending={false}
          frozen={false} expired={false} blocked={false} canMutateOffer={()=>true} checkoutEligibility={{allowed:true}}
          requestError={requestError} onExit={()=>{}}/></main>;
      }
      const client=new QueryClient({defaultOptions:{queries:{retry:false}}});window.fixtureQueryClient=client;
      createRoot(document.getElementById('root')).render(<QueryClientProvider client={client}>
        {params.has('entry')?<EntryApp/>:<App/>}</QueryClientProvider>);
    ` },
    bundle: true, write: false, format: 'esm', outdir: 'out', jsx: 'automatic',
    alias: { '@': path.resolve('client/src') },
    plugins: [{ name: 'isolated', setup(b) {
      b.onResolve({ filter: /EventFunnel(JourneyFrame|CheckoutSlot)$/ }, () => ({ path: 'checkout', namespace: 'fixture' }));
      b.onResolve({ filter: /useEventFunnelEntry$/ }, () => ({ path: 'entry', namespace: 'fixture' }));
      b.onResolve({ filter: /useUnifiedBookingCapability$/ }, () => ({ path: 'capability', namespace: 'fixture' }));
      b.onResolve({ filter: /\/(AttendeeOptionsSelector|RegistrationAssociationField)$/ }, () => ({ path: 'empty', namespace: 'fixture' }));
      b.onResolve({ filter: /pages\/(EventDetails|ComplexEventDetail)$/ }, () => ({ path: 'eventpage', namespace: 'fixture' }));
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path: name }) => ({ loader: 'jsx', resolveDir: process.cwd(),
        contents: name === 'eventpage' ? `import {useQuery} from '@tanstack/react-query';
          function Page({eventId,funnelStepPanel}){
            const detail=useQuery({queryKey:['fixture-step-details',eventId],
              queryFn:()=>fetch('/step-details/'+eventId).then(r=>r.json())});
            const speakers=useQuery({queryKey:['event-speakers',detail.data?.speakerIds||[]],
              enabled:!!detail.data,queryFn:()=>fetch('/step-speakers').then(r=>r.json())});
            return <div data-testid="full-event" data-event={eventId}>
            <section data-testid="full-event-content">Full event page</section>
            {detail.data&&<section data-testid="loaded-agenda" style={{height:160}}>Loaded agenda</section>}
            {speakers.data&&<section data-testid="loaded-speakers" style={{height:100}}>Loaded speakers</section>}
            <aside>{funnelStepPanel}</aside></div>;}
          export const EventDetailsExperience=Page;export const ComplexEventDetailExperience=Page;`
          : name === 'entry' ? `export async function readEventFunnelOffer(session,node){return (await fetch('/offer/'+node)).json();}
            export const useEventFunnelEntry=()=>({});export const startEventFunnel=()=>{throw Error('Unexpected start')};`
          : name === 'capability' ? `export const useUnifiedBookingCapability=()=>({});`
          : name === 'empty' ? `export default function Empty(){return null;}`
          : `export default function Checkout(){return <p data-testid="cart">Cart</p>};export const EventFunnelCheckoutSlot=Checkout;` }));
    } }],
  });
  const js = output.outputFiles.find(file => file.path.endsWith('.js')).text;
  const css = output.outputFiles.filter(file => file.path.endsWith('.css')).map(file => file.text).join('\n');
  server = createServer((req, res) => {
    if (req.url === '/app.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(js); return; }
    if (req.url.startsWith('/step-details/')) {
      res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ speakerIds: ['fixture-speaker'] })); return;
    }
    if (req.url === '/step-speakers') {
      res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify([{ name: 'Fixture speaker' }])); return;
    }
    if (req.url === '/banner.svg') { res.setHeader('Content-Type', 'image/svg+xml');
      res.end('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200"><rect width="600" height="200" fill="#cce5e1"/></svg>'); return; }
    if (req.url.startsWith('/offer/')) {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ nodeId: 'extra', eventId: 'conference', eventKind: 'simple', selectionMode: 'multiple',
        event: { title: 'Spring Meeting' }, tickets: [{ id: 'B', name: 'Workshop', price: 40, remaining: 5 }, { id: 'C', name: 'Dinner', price: 0, is_free: true, remaining: null }],
        selectedTickets: [], draft: {} })); return;
    }
    res.setHeader('Content-Type', 'text/html');
    res.end(`<html><head><style>${css} body{font:16px system-ui;padding:24px}
      [role=dialog]{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);background:white;width:min(600px,90vw);max-height:85vh;overflow:auto;border:1px solid #abc;border-radius:12px}
      img{max-width:100%;display:block}</style></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ executablePath: execFileSync('which', ['chromium'], { encoding: 'utf8' }).trim(), headless: true, args: ['--no-sandbox'] });
});
after(async () => { await browser?.close(); await new Promise(resolve => server?.close(resolve)); });

const liveEarlyBird = { price: 100, currency: 'GBP', early_bird_enabled: true,
  early_bird_price: 65, early_bird_deadline: '2030-06-01T12:00:00Z' };
async function pricingPage(query = '', ticket = liveEarlyBird) {
  const page = await browser.newPage();
  await page.clock.install({ time: new Date('2030-06-01T11:59:00Z') });
  await page.route('**/offer/extra', route => route.fulfill({ json: {
    nodeId: 'extra', eventId: 'conference', eventKind: query.includes('complex') ? 'complex' : 'simple',
    selectionMode: 'multiple', event: { title: 'Spring Meeting' },
    tickets: [{ id: 'B', name: 'Workshop', remaining: 5, ...ticket }], selectedTickets: [], draft: {},
  } }));
  await page.goto(origin + '/' + query);
  await page.getByTestId(query.includes('entry') ? 'funnel-ticket-B' : 'journey-step-ticket-B').waitFor();
  return page;
}
for (const [label, query] of [['add-on', ''], ['simple further event', '?event=1'], ['complex further event', '?event=1&kind=complex']]) {
  test(`${label} advertises the active early bird amount before selection`, async () => {
    const page = await pricingPage(query);
    try {
      const card = page.getByTestId('journey-step-ticket-B');
      assert.match(await card.innerText(), /£65\.00/);
      assert.equal(await card.getByText('Early Bird', { exact: true }).count(), 1);
      assert.equal(await card.locator('del').innerText(), '£100.00');
      await card.getByText('Bob B').click();
      await page.getByTestId('journey-step-continue').click();
      await page.getByTestId('cart').waitFor();
      assert.deepEqual((await page.evaluate(() => window.calls))[0].tickets, [{ id: 'B', quantity: 1 }]);
    } finally { await page.close(); }
  });
}
test('invalid, expired, disabled, free and frozen offers do not advertise a live saving', async () => {
  for (const [patch, amount] of [
    [{ early_bird_enabled: false }, '£100.00'],
    [{ early_bird_deadline: '2030-06-01T11:58:00Z' }, '£100.00'],
    [{ early_bird_deadline: 'invalid' }, '£100.00'],
    [{ early_bird_price: -5 }, '£100.00'],
    [{ early_bird_price: 'invalid' }, '£100.00'],
    [{ is_free: true }, 'Free'],
    // This is the public API's held-price projection: stale catalogue early
    // bird fields may remain, but enabled=false makes the snapshot authoritative.
    [{ price: 42, early_bird_enabled: false, currency: 'USD' }, 'US$42.00'],
    [{ is_sold_out: true }, 'Sold out'],
  ]) {
    const page = await pricingPage('', { ...liveEarlyBird, ...patch });
    try {
      const card = page.getByTestId('journey-step-ticket-B');
      assert.match(await card.innerText(), new RegExp(amount.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      assert.equal(await card.getByText('Early Bird', { exact: true }).count(), 0);
      assert.equal(await card.locator('del').count(), 0);
    } finally { await page.close(); }
  }
});
test('an open offer stops advertising early bird at its deadline without a user action', async () => {
  const page = await pricingPage('', { ...liveEarlyBird, currency: 'EUR' });
  try {
    const card = page.getByTestId('journey-step-ticket-B');
    assert.match(await card.innerText(), /€65\.00/);
    await page.clock.runFor(60_001);
    assert.match(await card.innerText(), /€100\.00/);
    assert.equal(await card.getByText('Early Bird', { exact: true }).count(), 0);
    assert.equal(await card.locator('del').count(), 0);
  } finally { await page.close(); }
});

test('complex entry selector uses the same offer rate, currency and deadline transition', async () => {
  const page = await pricingPage('?entry=complex', { ...liveEarlyBird, currency: 'USD' });
  try {
    const card = page.getByTestId('funnel-ticket-B');
    assert.match(await card.innerText(), /US\$65\.00/);
    assert.equal(await card.locator('del').innerText(), 'US$100.00');
    await card.getByRole('radio').check();
    assert.equal(await page.getByTestId('entry-selection').innerText(), 'B');
    await page.clock.runFor(60_001);
    assert.match(await card.innerText(), /US\$100\.00/);
    assert.equal(await card.getByText('Early Bird', { exact: true }).count(), 0);
    assert.equal(await card.locator('del').count(), 0);
  } finally { await page.close(); }
});
test('complex entry selector keeps the server-frozen held amount with no live early bird label', async () => {
  const page = await pricingPage('?entry=complex', { ...liveEarlyBird, price: 42, early_bird_enabled: false });
  try {
    const card = page.getByTestId('funnel-ticket-B');
    assert.match(await card.innerText(), /£42\.00/);
    await page.clock.runFor(60_001);
    assert.match(await card.innerText(), /£42\.00/);
    assert.equal(await card.getByText('Early Bird', { exact: true }).count(), 0);
  } finally { await page.close(); }
});

test('add-on step shows banner, heading, text and its tickets only, then hands over to the cart', async () => {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  await page.goto(origin);
  const dialog = page.getByTestId('journey-step-dialog');
  await dialog.getByText('Join our workshop', { exact: true }).waitFor();
  await dialog.getByTestId('journey-step-ticket-B').waitFor();
  assert.equal(await dialog.getByTestId('journey-step-banner').count(), 1);
  assert.equal(await dialog.locator('strong').textContent(), 'Hands-on learning');
  assert.equal(await dialog.locator('script').count(), 0);
  assert.equal(await dialog.getByText('Spring Meeting').count(), 0, 'the source event is not repeated in the modal');
  assert.equal(await dialog.getByTestId('journey-step-continue').isDisabled(), true);
  await dialog.getByTestId('journey-step-ticket-B').getByText('Bob B').click();
  await mkdir('generated-artifacts/funnel-in-page', { recursive: true });
  await page.screenshot({ path: 'generated-artifacts/funnel-in-page/addon-step.png' });
  await dialog.getByTestId('journey-step-continue').click();
  await page.getByTestId('cart').waitFor();
  const [command] = await page.evaluate(() => window.calls);
  assert.deepEqual(command.tickets, [{ id: 'B', quantity: 1 }]);
  assert.equal(command.answers.attendeesByTicket.B[0].email, 'bob@example.org');
  assert.equal(command.answers.terms_accepted, true);
  assert.equal(command.answers.purchaser.email, 'pat@example.org');
  assert.equal(await page.getByTestId('journey-step-dialog').count(), 0);
  await page.close();
});

test('skip records an explicit skip and closing keeps the reservation unchanged', async () => {
  const page = await browser.newPage();
  await page.goto(origin);
  const dialog = page.getByTestId('journey-step-dialog');
  await dialog.getByTestId('journey-step-ticket-B').waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => window.calls.length), 0);
  await page.getByTestId('journey-step-reopen').click();
  await dialog.getByTestId('journey-step-skip').click();
  await page.getByTestId('cart').waitFor();
  assert.deepEqual(await page.evaluate(() => window.calls), [{ type: 'skip', nodeId: 'extra' }]);
  await page.close();
});

test('a rejected add-on shows its server reason in the modal and keeps the selection for retry', async () => {
  const page = await browser.newPage();
  await page.goto(origin);
  const dialog = page.getByTestId('journey-step-dialog');
  await dialog.getByTestId('journey-step-ticket-B').waitFor();
  await dialog.getByTestId('journey-step-ticket-B').getByText('Bob B').click();
  await page.evaluate(() => { window.rejectNextChoice = true; });
  await dialog.getByTestId('journey-step-continue').click();
  await dialog.getByRole('alert').getByText('These events use different payment or accounting accounts.', { exact: true }).waitFor();
  assert.equal(await dialog.getByText('We could not save that choice. Your reservation is unchanged.').count(), 0);
  assert.equal(await page.getByTestId('cart').count(), 0);
  assert.equal(await dialog.getByTestId('journey-step-ticket-B').getByRole('checkbox').nth(1).getAttribute('aria-checked'), 'true');
  await page.evaluate(() => { window.rejectNextChoice = false; });
  await dialog.getByTestId('journey-step-continue').click();
  await page.getByTestId('cart').waitFor();
  await page.close();
});

test('a further event step shows the step intro above the full event page, with its choices beside it', async () => {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.goto(origin + '/?event=1');
  const dialog = page.getByTestId('journey-step-dialog');
  await dialog.getByTestId('full-event-content').waitFor();
  assert.match(await dialog.getAttribute('class'), /w-\[90vw\]/);
  assert.equal(await dialog.getByText('Join our workshop', { exact: true }).count(), 1);
  assert.equal(await dialog.getByTestId('journey-step-banner').count(), 1);
  assert.equal(await dialog.locator('strong').first().textContent(), 'Hands-on learning');
  assert.equal(await dialog.getByTestId('full-event').getAttribute('data-event'), 'conference');
  const choices = dialog.getByTestId('full-event').getByTestId('journey-step-choices');
  await choices.getByTestId('journey-step-ticket-B').getByText('Bob B').click();
  await choices.getByTestId('journey-step-continue').click();
  await page.getByTestId('cart').waitFor();
  assert.deepEqual((await page.evaluate(() => window.calls))[0].tickets, [{ id: 'B', quantity: 1 }]);
  await page.close();
});

test('add-on content waits for both offer data and its image, then reveals together', async () => {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  let releaseOffer, releaseImage;
  const offer = new Promise(resolve => { releaseOffer = resolve; });
  const image = new Promise(resolve => { releaseImage = resolve; });
  await page.route('**/offer/extra', async route => { await offer; await route.continue().catch(() => {}); });
  await page.route('**/banner.svg', async route => { await image; await route.continue().catch(() => {}); });
  try {
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const dialog = page.getByTestId('journey-step-dialog');
    await dialog.getByText('Loading your options…').waitFor();
    const before = await dialog.boundingBox();
    assert.equal(await dialog.getByRole('heading', { name: 'Join our workshop' }).isVisible(), false);
    releaseOffer();
    await dialog.getByTestId('journey-step-ticket-B').waitFor({ state: 'attached' });
    assert.equal(await dialog.getByTestId('journey-step-ticket-B').isVisible(), false);
    assert.equal(await dialog.getByTestId('funnel-step-reveal').getAttribute('data-ready'), 'false');
    const during = await dialog.boundingBox();
    assert.ok(Math.abs(before.height - during.height) < 1, 'offer response must not resize the loading modal');
    releaseImage();
    await dialog.locator('[data-testid="funnel-step-reveal"][data-ready="true"]').waitFor();
    assert.equal(await dialog.getByTestId('journey-step-ticket-B').isVisible(), true);
    assert.equal(await dialog.getByRole('heading', { name: 'Join our workshop' }).isVisible(), true);
  } finally { releaseOffer(); releaseImage(); await page.close(); }
});

test('further event waits for dependent agenda and speakers without waiting for unrelated background requests', async () => {
  const page = await browser.newPage();
  let releaseDetails, releaseSpeakers;
  const details = new Promise(resolve => { releaseDetails = resolve; });
  const speakers = new Promise(resolve => { releaseSpeakers = resolve; });
  await page.route('**/step-details/conference', async route => { await details; await route.continue().catch(() => {}); });
  await page.route('**/step-speakers', async route => { await speakers; await route.continue().catch(() => {}); });
  try {
    await page.goto(origin + '/?event=1');
    const dialog = page.getByTestId('journey-step-dialog');
    await dialog.getByTestId('full-event').waitFor({ state: 'attached' });
    await page.evaluate(() => { void window.fixtureQueryClient.fetchQuery({
      queryKey: ['unrelated-background-task'], queryFn: () => new Promise(() => {}),
    }); });
    assert.equal(await dialog.getByTestId('full-event').isVisible(), false);
    releaseDetails();
    await dialog.getByTestId('loaded-agenda').waitFor({ state: 'attached' });
    assert.equal(await dialog.getByTestId('loaded-agenda').isVisible(), false);
    releaseSpeakers();
    await dialog.getByTestId('loaded-speakers').waitFor();
    assert.equal(await dialog.getByTestId('loaded-agenda').isVisible(), true);
    assert.equal(await dialog.getByTestId('journey-step-ticket-B').isVisible(), true);
  } finally { releaseDetails(); releaseSpeakers(); await page.close(); }
});

test('advancing to a larger event preserves the previous modal dimensions until the new step is ready', async () => {
  const page = await browser.newPage({ viewport: { width: 1200, height: 1000 } });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('**/offer/next', async route => { await gate; await route.continue().catch(() => {}); });
  try {
    await page.goto(origin + '/?sequence=1');
    const dialog = page.getByTestId('journey-step-dialog');
    await dialog.getByTestId('journey-step-ticket-B').waitFor();
    const before = await dialog.boundingBox();
    await dialog.getByTestId('journey-step-skip').click();
    await dialog.getByText('Loading your options…').waitFor();
    const during = await dialog.boundingBox();
    assert.ok(Math.abs(before.width - during.width) < 1, 'width changed before the new step was ready');
    assert.ok(Math.abs(before.height - during.height) < 1, 'height changed before the new step was ready');
    release();
    await dialog.getByRole('heading', { name: 'Next event' }).waitFor();
    assert.equal(await dialog.getByTestId('loaded-speakers').isVisible(), true);
    const after = await dialog.boundingBox();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const settled = await dialog.boundingBox();
    assert.ok(Math.abs(after.height - settled.height) < 1, 'revealed content changed size again');
  } finally { release(); await page.close(); }
});
