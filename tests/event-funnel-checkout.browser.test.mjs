import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
let browser,server,origin,fixture;
const id='00000000-0000-4000-8000-000000000001',orderId='00000000-0000-4000-8000-000000000002';
before(async()=>{
  const output=await build({stdin:{resolveDir:process.cwd(),loader:'jsx',contents:`
    import React from 'react';import {createRoot} from 'react-dom/client';
    import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
    import Checkout from './client/src/components/booking/EventFunnelCheckoutSlot.jsx';
    import {funnelLeaveHook,funnelPaymentStarted} from './client/src/lib/eventFunnelLeaveGuard.mjs';
    window.__leave={hook:id=>funnelLeaveHook(id),started:id=>funnelPaymentStarted(id)};
    function Journey(){
      const [snapshot,setSnapshot]=React.useState(JSON.parse(sessionStorage.getItem('fixture-route')||'null')||window.__snapshot
        ||{session:{id:'${id}',revision:2,state:'held',journey:{checkoutNow:true}}});
      window.__advance=snapshot=>{sessionStorage.setItem('fixture-route',JSON.stringify(snapshot));setSnapshot(snapshot);};
      return <Checkout snapshot={snapshot} checkoutEligibility={{allowed:true,canSubmitNow:()=>true}}
        change={async()=>{}} refresh={async()=>{
          if(window.holdReservationRefresh)await new Promise(resolve=>{window.releaseReservationRefresh=resolve;});
        }}/>;
    }
    createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient()}><Journey/></QueryClientProvider>);
  `},bundle:true,write:false,outdir:'out',format:'esm',jsx:'automatic',
    alias:{'@':path.resolve('client/src')},plugins:[{name:'isolated-funding-and-provider-ui',setup(b){
      b.onResolve({filter:/EventFunnelCheckout(Funding|Payment)$/},args=>({path:args.path,namespace:'fixture'}));
      b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export default function Fixture(){return null}; export const EventFunnelTrainingFund = Fixture; export const EventFunnelDiscountCode = Fixture;',loader:'js'}));
    }}]});
  const js=output.outputFiles.find(file=>file.path.endsWith('.js')).text;
  server=createServer(async(req,res)=>{
    if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(js);return;}
    if(req.url==='/api/event-funnels/checkout'){
      let raw='';for await(const part of req)raw+=part;
      const body=JSON.parse(raw);fixture.requests.push(body);
      res.setHeader('Content-Type','application/json');
      if(fixture.sequential){
        const phase=fixture.phase||0,revision=phase?4:2,amount=phase?27000:29600;
        const line={nodeId:phase?'dinner':'source',ticketId:phase?'D':'A',quantity:1,
          eventTitle:phase?'Dinner':'Conference',amountMinor:amount,payableMinor:amount,trainingFundMinor:0,voucherMinor:0};
        if(body.action==='summary')return res.end(JSON.stringify({revision,currency:'GBP',totalMinor:amount,
          atCheckout:true,checkoutStage:phase?null:{id:'pay',name:'Company checkout'},lines:[line],
          customers:[{kind:'member',id:phase?'final-payer':'stage-payer',name:phase?'Final buyer':'Stage buyer',
            invoicingAddress:{source:'structured',address:{invoicing_address_line1:'12 Fixture Road',invoicing_city:'Leeds',
              invoicing_postal_code:'LS1 1AA',invoicing_country:'United Kingdom'}}}],memberFunding:true,
          paymentMethods:['account'],trainingFund:{enabled:false},order:fixture.orders?.[phase]||null}));
        if(body.action==='quote')return res.end(JSON.stringify({revision,currency:'GBP',payableMinor:amount,
          paymentMethod:'account',paymentMethods:['account'],trainingFundMinor:0,voucherMinor:0,discountMinor:0,lines:[line]}));
        if(body.action==='prepare'){
          fixture.orders??=[];
          assert.equal(fixture.orders[phase],undefined,'no duplicate order');
          const order={id:phase?'00000000-0000-4000-8000-000000000004':orderId,
            state:'confirmed',paymentMethod:'account',currency:'GBP',payableMinor:amount};
          fixture.orders[phase]=order;
          if(phase&&fixture.loseFinalResponse){fixture.loseFinalResponse=false;res.statusCode=503;
            return res.end(JSON.stringify({error:'Isolated lost prepare response'}));}
          return res.end(JSON.stringify({order}));
        }
        if(body.action==='status')return res.end(JSON.stringify({orderId:body.orderId,state:'confirmed'}));
      }
      if(body.action==='summary'&&fixture.summary) return res.end(JSON.stringify({revision:2,customers:[],memberFunding:false,
        trainingFund:{enabled:false},order:fixture.order,...fixture.summary}));
      if(body.action==='summary') return res.end(JSON.stringify({revision:2,currency:'GBP',totalMinor:0,paymentMethods:['free'],
        atCheckout:true,customers:[],memberFunding:false,trainingFund:{enabled:false},order:fixture.order,
        lines:[{nodeId:'source',ticketId:'A',quantity:1,eventTitle:'Conference',ticketName:'Admission'}]}));
      if(body.action==='quote') return res.end(JSON.stringify({revision:2,currency:'GBP',payableMinor:0,
        trainingFundMinor:0,voucherMinor:0,discountMinor:0,discountCode:null,paymentMethod:'free',paymentMethods:['free'],invoiceMode:'per_event',
        lines:[{nodeId:'source',ticketId:'A',quantity:1,amountMinor:0,payableMinor:0,trainingFundMinor:0,voucherMinor:0}]}));
      if(body.action==='prepare'){
        if(fixture.prepareDelay)await new Promise(resolve=>setTimeout(resolve,fixture.prepareDelay));
        if(fixture.closed){res.statusCode=409;return res.end(JSON.stringify({error:'Closed',code:'CHECKOUT_NOT_READY'}));}
        fixture.order={id:orderId,state:fixture.confirmInPrepare?'confirmed':'payable',paymentMethod:'free',currency:'GBP',payableMinor:0};
        return res.end(JSON.stringify({order:fixture.order}));
      }
      if(body.action==='status'){
        const state=fixture.status || 'confirmed';
        if(fixture.order)fixture.order.state=state;
        return res.end(JSON.stringify({orderId,state}));
      }
      if(body.action==='payment'){
        if(fixture.failPayment){fixture.failPayment=false;res.statusCode=503;return res.end(JSON.stringify({error:'Uncertain fixture response'}));}
        return res.end(JSON.stringify({orderId,state:'requires_payment_method',clientSecret:'fixture',publishableKey:'fixture'}));
      }
      if(body.action==='cancel'){fixture.status='cancelled';fixture.order=null;return res.end(JSON.stringify({orderId,state:'cancelled'}));}
      res.statusCode=400;return res.end('{}');
    }
    if(req.url==='/api/event-funnels/journey'){
      let raw='';for await(const part of req)raw+=part;fixture.requests.push({journey:JSON.parse(raw)});
      res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({released:true}));
    }
    if(req.url==='/api/event-funnels/invoices'){
      let data='';for await(const chunk of req)data+=chunk;
      const body=JSON.parse(data);fixture.invoiceRequests??=[];fixture.invoiceRequests.push(body);
      if(fixture.invoiceFailure){res.statusCode=503;return res.end('{}');}
      if(fixture.invoiceState)return res.end(JSON.stringify(fixture.invoiceState));
      if(body.action==='list'&&fixture.invoicesPending>0){fixture.invoicesPending--;res.setHeader('Content-Type','application/json');
        return res.end(JSON.stringify({state:'pending',invoices:[{id:'00000000-0000-4000-8000-000000000003',number:null,status:'processing',available:false}],
          email:{to:'finance@example.test',state:'pending'}}));}
      if(body.action==='download'){res.setHeader('Content-Type','application/pdf');return res.end('%PDF-1.4 fixture');}
      res.setHeader('Content-Type','application/json');
      if(fixture.sequential)return res.end(JSON.stringify({state:'delivered',
        invoices:[{id:body.orderId===orderId?'00000000-0000-4000-8000-000000000003':'00000000-0000-4000-8000-000000000005',
          number:body.orderId===orderId?'INV-STAGE':'INV-FINAL',status:'complete',available:true}],
        email:{to:body.orderId===orderId?'company@example.test':'attendee@example.test',state:'sent'}}));
      return res.end(JSON.stringify({state:'delivered',invoices:[{id:'00000000-0000-4000-8000-000000000003',
        number:'INV-FIXTURE',status:'complete',available:true}],email:{to:'finance@example.test',state:'sent'}}));
    }
    res.setHeader('Content-Type','text/html');res.end('<!doctype html><div id="root"></div><script type="module" src="/app.js"></script>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin=`http://127.0.0.1:${server.address().port}`;
  browser=await chromium.launch({executablePath:execFileSync('which',['chromium'],{encoding:'utf8'}).trim(),headless:true,args:['--no-sandbox']});
});
after(async()=>{await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));});
async function open(closed=false,overrides={},setup=null){
  fixture={requests:[],order:null,closed,...overrides};
  const page=await browser.newPage();
  if(setup)await page.addInitScript(setup.script,setup.arg);
  await page.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort());
  await page.goto(origin);await page.getByTestId('event-funnel-checkout').waitFor();
  return page;
}
test('country dropdown supports keyboard changes and preserves selection when billing is reopened',async()=>{
  const page=await open(false,{summary:{
    revision:2,currency:'GBP',totalMinor:1000,atCheckout:true,paymentMethods:['card','public_invoice_po'],
    memberFunding:true,trainingFund:{enabled:false},lines:[{nodeId:'source',ticketId:'A',quantity:1,amountMinor:1000}],
    customers:[{kind:'member',id:'me',name:'Test member',invoicingAddress:{source:'structured',address:{
      invoicing_address_line1:'12 Test Road',invoicing_city:'Leeds',invoicing_postal_code:'LS1 1AA',invoicing_country:'',
    }}}],
  }});
  try{
    await page.getByRole('button',{name:'Change',exact:true}).click();
    const country=page.getByRole('combobox',{name:'Invoicing country',exact:true});
    assert.equal(await country.inputValue(),'United Kingdom');
    assert.equal(await country.getAttribute('required'),'');
    await page.getByLabel('Invoicing postcode / ZIP',{exact:true}).focus();
    await page.keyboard.press('Tab');
    assert.equal(await country.evaluate(node=>node===document.activeElement),true);
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowDown');
    assert.equal(await country.inputValue(),'Afghanistan');
    await page.keyboard.press('Tab');
    assert.equal(await country.evaluate(node=>node===document.activeElement),false);
    await page.getByRole('button',{name:'Done',exact:true}).click();
    await page.getByRole('button',{name:'Change',exact:true}).click();
    assert.equal(await country.inputValue(),'Afghanistan');
    await page.getByRole('radio',{name:'Invoice / PO',exact:false}).check();
    if(!await country.count())await page.getByRole('button',{name:'Change',exact:true}).click();
    assert.equal(await country.inputValue(),'Afghanistan');
    assert.equal(fixture.requests.some(request=>['quote','prepare','payment'].includes(request.action)),false);
  }finally{await page.close();}
});
test('one submit confirms silently and invoices show per-line progress',async()=>{
  const page=await open(false,{invoicesPending:1,prepareDelay:800});
  await page.waitForTimeout(300);
  assert.equal(fixture.requests.filter(r=>r.action==='prepare').length,0);
  // Record every text that appears while submitting; interim panels must not flash.
  await page.evaluate(()=>{window.seen=new Set();new MutationObserver(()=>window.seen.add(document.body.innerText))
    .observe(document.body,{subtree:true,childList:true,characterData:true});});
  await page.getByTestId('event-funnel-submit').click();
  await page.getByTestId('funnel-booking-progress').waitFor({ state: 'visible' });
  assert.match(await page.getByTestId('funnel-booking-progress').textContent(), /Booking your places/);
  await page.getByRole('heading',{name:'Booking confirmed'}).waitFor();
  const seen=[...await page.evaluate(()=>[...window.seen])].join('\n');
  for(const text of ['Recover your original submission','Your booking is not confirmed yet','Checking the original reservation','Your original checkout','Server status','Finishing your booking'])
    assert.ok(!seen.includes(text),`unexpected interim text: ${text}`);
  const preparations=fixture.requests.filter(r=>r.action==='prepare');
  assert.equal(preparations.length,1);assert.equal(preparations[0].command.expectedPayableMinor,0);
  assert.equal(preparations[0].command.submissionAccepted,true);
  assert.ok(fixture.requests.some(r=>r.action==='status'));
  // First the invoice row is being prepared with a wait helper, then it updates by itself.
  await page.locator('[data-testid="event-funnel-invoice-row"][data-status="preparing"]').waitFor();
  assert.equal(await page.getByTestId('funnel-booking-progress').count(), 0,
    'booking mask must be gone while the separate invoice progress remains');
  assert.match(await page.getByTestId('event-funnel-invoices-helper').textContent(),
    /We'll email your invoice to finance@example\.test as soon as it is ready, so you can close this window/);
  await page.locator('[data-testid="event-funnel-invoice-row"][data-status="ready"]').getByText('Invoice INV-FIXTURE').waitFor({timeout:10000});
  assert.equal(await page.getByTestId('event-funnel-invoices-helper').count(),0);
  assert.equal(await page.getByTestId('event-funnel-invoices-email').textContent(),'Emailed to finance@example.test.');
  const downloaded=page.waitForEvent('download');
  await page.getByRole('button',{name:'Download invoice'}).click();
  assert.equal((await downloaded).suggestedFilename(),'INV-FIXTURE.pdf');
  assert.deepEqual(fixture.invoiceRequests.at(-1),{action:'download',sessionId:id,orderId,
    invoiceId:'00000000-0000-4000-8000-000000000003'});
  await page.close();
});

test('confirmation removes booking progress even when the parent refresh is still awaiting completion',async()=>{
  const page=await open(false,{confirmInPrepare:true,invoicesPending:2},
    {script:()=>{window.holdReservationRefresh=true;}});
  try {
    await page.getByTestId('event-funnel-submit').click();
    await page.getByRole('heading',{name:'Booking confirmed'}).waitFor();
    await page.locator('[data-testid="event-funnel-invoice-row"][data-status="preparing"]').waitFor();
    assert.equal(await page.evaluate(()=>typeof window.releaseReservationRefresh),'function');
    assert.equal(await page.getByTestId('funnel-booking-progress').count(),0);
    await page.evaluate(()=>{window.holdReservationRefresh=false;window.releaseReservationRefresh();});
  } finally { await page.close(); }
});
test('an invoice list failure can be checked again without affecting the booking',async()=>{
  const page=await open(false,{invoiceFailure:true});
  await page.getByTestId('event-funnel-submit').click();
  await page.getByText('Invoices are not available right now. Your confirmed bookings have not changed.').waitFor();
  assert.equal(await page.getByRole('heading',{name:'Booking confirmed'}).count(),1);
  fixture.invoiceFailure=false;
  await page.getByRole('button',{name:'Check invoices again'}).click();
  await page.getByRole('button',{name:'Download invoice'}).waitFor();
  assert.equal(fixture.requests.filter(r=>r.action==='prepare').length,1);
  await page.close();
});

test('one mounted stage-to-final invoiced journey survives ambiguous preparation, reload, unavailable status and delayed delivery',async()=>{
  const page=await open(false,{sequential:true},{script:snap=>{window.__snapshot=snap;},arg:stageSnapshot});
  await page.getByTestId('event-funnel-submit').click();
  await page.getByRole('button',{name:'Download invoice'}).waitFor();
  const first=structuredClone(fixture.orders[0]);
  fixture.phase=1;
  await page.evaluate(snap=>window.__advance(snap),{session:{id,revision:4,state:'held',journey:{checkoutNow:true}},route:{checkoutStageId:null}});
  await page.getByTestId('event-funnel-total').filter({hasText:'£270.00'}).waitFor();
  fixture.invoiceFailure=true;fixture.loseFinalResponse=true;
  await page.getByTestId('event-funnel-submit').click();
  await page.getByRole('button',{name:'Check invoices again'}).waitFor();
  const finalId=fixture.orders[1].id;
  await page.reload();
  await page.getByRole('button',{name:'Check invoices again'}).waitFor();
  assert.match(await page.getByTestId('event-funnel-order-panel').innerText(),new RegExp(finalId));
  fixture.invoiceFailure=false;fixture.invoicesPending=1;
  await page.getByRole('button',{name:'Check invoices again'}).click();
  await page.locator('[data-status="preparing"]').waitFor();
  await page.getByRole('button',{name:'Download invoice'}).waitFor();
  await page.getByRole('button',{name:'Download invoice'}).click();
  await page.waitForFunction(()=>true);
  assert.equal(fixture.invoiceRequests.at(-1).orderId,finalId);
  assert.equal(fixture.requests.filter(r=>r.action==='prepare').length,2);
  assert.deepEqual(fixture.requests.filter(r=>r.action==='prepare').map(r=>[r.command.expectedRevision,r.command.customer.id]),[
    [2,'stage-payer'],[4,'final-payer'],
  ]);
  assert.deepEqual(fixture.orders[0],first);
  const fences=await page.evaluate(()=>Object.fromEntries(Object.entries(sessionStorage)));
  assert.equal(fences[`event-funnel-checkout-attempt:${id}:pay`],`order:${orderId}`);
  assert.equal(fences[`event-funnel-checkout-attempt:${id}`],`order:${finalId}`);
  await page.close();
});

test('review-required and unknown email outcomes never promise issuance or another send',async()=>{
  for(const email of ['pending','unconfirmed']){
    const page=await open(false,{invoiceState:{state:'needs_review',invoices:[],email:{to:'finance@example.test',state:email}}});
    await page.getByTestId('event-funnel-submit').click();
    await page.getByTestId('event-funnel-invoices-review').waitFor();
    assert.equal(await page.locator('[data-status="preparing"]').count(),0);
    assert.equal(await page.getByTestId('event-funnel-invoices-email').count(),0);
    assert.equal(await page.getByRole('button',{name:'Download invoice'}).count(),0);
    await page.getByRole('button',{name:'Check invoices again'}).click();
    assert.equal(fixture.requests.filter(r=>r.action==='prepare').length,1);
    assert.ok(fixture.invoiceRequests.every(r=>r.action==='list'));
    await page.close();
  }
});

test('email-only delay has a bounded wait and safe rechecking',async()=>{
  const page=await open(false,{invoiceState:{state:'running',invoices:[{id:'invoice',number:'INV',status:'complete',available:true}],
    email:{to:'finance@example.test',state:'pending'}}});
  await page.clock.install();
  await page.getByTestId('event-funnel-submit').click();
  await page.getByTestId('event-funnel-invoices-email').waitFor();
  await page.clock.fastForward(181000);
  await page.getByRole('button',{name:'Check invoices again'}).waitFor();
  assert.match(await page.getByTestId('event-funnel-invoices-helper').innerText(),/email delivery is taking longer/);
  assert.equal(await page.getByRole('button',{name:'Download invoice'}).count(),1);
  assert.equal(await page.getByText('Emailed to',{exact:false}).count(),0);
  await page.close();
});
test('closed activation never presents confirmation',async()=>{
  const page=await open(true);
  await page.getByTestId('event-funnel-submit').click();
  await page.getByRole('heading',{name:'Checkout is not available yet'}).waitFor();
  assert.equal(fixture.order,null);
  assert.equal(await page.getByRole('heading',{name:'Booking confirmed'}).count(),0);
  await page.close();
});
test('card payment shows plain wording and can go back to payment choices',async()=>{
  const page=await open(false,{order:{id:orderId,state:'payable',paymentMethod:'card',currency:'GBP',payableMinor:500},status:'requires_payment_method'});
  await page.getByRole('heading',{name:'Complete your payment'}).waitFor();
  const text=await page.getByTestId('event-funnel-checkout').innerText();
  for(const techy of ['locked to this original order','Server status','Check booking status','Request cancellation','verified resume'])
    assert.ok(!text.includes(techy),`unexpected wording: ${techy}`);
  await page.getByTestId('event-funnel-change-payment').click();
  await page.getByTestId('event-funnel-submit').waitFor();
  assert.equal(fixture.requests.filter(r=>r.action==='cancel').length,1);
  await page.getByText('Choose how you would like to pay and submit your booking again.').waitFor();
  assert.equal(fixture.requests.filter(r=>r.action==='prepare').length,0);
  assert.equal(await page.evaluate(key=>sessionStorage.getItem(key),`event-funnel-checkout-attempt:${id}`),null);
  await page.close();
});
test('closing with the card form open cancels the unpaid card attempt through the same path as Change payment method',async()=>{
  const page=await open(false,{order:{id:orderId,state:'payable',paymentMethod:'card',currency:'GBP',payableMinor:500},status:'requires_payment_method'});
  await page.getByRole('heading',{name:'Complete your payment'}).waitFor();
  assert.deepEqual(await page.evaluate(sid=>[Boolean(window.__leave.hook(sid)),window.__leave.started(sid)],id),[true,false]);
  assert.deepEqual(await page.evaluate(sid=>window.__leave.hook(sid)(),id),{ok:true});
  await page.getByTestId('event-funnel-submit').waitFor();
  assert.equal(fixture.requests.filter(r=>r.action==='cancel').length,1);
  assert.equal(await page.evaluate(sid=>Boolean(window.__leave.hook(sid)),id),false);
  await page.close();
});

test('ambiguous setup resumes only the same verified payment after explicit action',async()=>{
  const page=await open(false,{order:{id:orderId,state:'payable',paymentMethod:'card',currency:'GBP',payableMinor:500},
    status:'requires_payment_method',failPayment:true});
  await page.getByTestId('event-funnel-resume-payment').click();
  await page.getByTestId('event-funnel-checkout-error').waitFor();
  await page.getByRole('button',{name:'Check original checkout',exact:true}).click();
  const resume=page.getByRole('button',{name:'Continue to payment'});
  await resume.waitFor();
  assert.equal(fixture.requests.filter(r=>r.action==='payment').length,1);
  await resume.click();
  await page.waitForFunction(()=>!document.querySelector('[data-testid="event-funnel-resume-payment"]'));
  assert.equal(fixture.requests.filter(r=>r.action==='payment').length,2);
  assert.ok(fixture.requests.filter(r=>r.action==='payment').every(r=>r.orderId===orderId));
  assert.equal(fixture.requests.filter(r=>r.action==='prepare').length,0);
  await page.close();
});

const stageSnapshot={session:{id,revision:2,state:'held',journey:{checkoutNow:false}},route:{checkoutStageId:'pay'}};
test('a mid-journey checkout step keeps its own attempt record and the final checkout is not blocked by it',async()=>{
  const page=await open(false,{status:'requires_payment_method'},{script:snap=>{window.__snapshot=snap;},arg:stageSnapshot});
  await page.getByRole('heading',{name:'Checkout step'}).waitFor();
  await page.getByText('This checkout pays only for the items listed.',{exact:false}).waitFor();
  await page.getByTestId('event-funnel-submit').click();
  await page.waitForFunction(key=>sessionStorage.getItem(key)!==null,`event-funnel-checkout-attempt:${id}:pay`);
  assert.equal(await page.evaluate(key=>sessionStorage.getItem(key),`event-funnel-checkout-attempt:${id}`),null);
  await page.close();
});
test('an unverified attempt stored in the browser is recovered after reload, never resubmitted',async()=>{
  const page=await open(false,{},{script:([key,value])=>{sessionStorage.setItem(key,value);},
    arg:[`event-funnel-checkout-attempt:${id}`,`uncertain:${orderId}`]});
  await page.getByRole('heading',{name:'Recover your original submission'}).waitFor();
  assert.equal(await page.getByTestId('event-funnel-submit').isDisabled(),true);
  assert.equal(fixture.requests.filter(r=>r.action==='prepare').length,0);
  await page.close();
});
test('a remembered original order rejects a different summary without replacing its payment fence',async()=>{
  const page=await open(false,{order:{id:'00000000-0000-4000-8000-000000000004',state:'confirmed'}},
    {script:([key,value])=>sessionStorage.setItem(key,value),
      arg:[`event-funnel-checkout-attempt:${id}`,`uncertain:${orderId}`]});
  await page.getByTestId('event-funnel-checkout-error').waitFor();
  assert.match(await page.getByTestId('event-funnel-checkout-error').innerText(),/original checkout does not match/);
  assert.equal(await page.getByTestId('event-funnel-order-panel').count(),0);
  assert.equal(await page.evaluate(key=>sessionStorage.getItem(key),`event-funnel-checkout-attempt:${id}`),`uncertain:${orderId}`);
  // The bound order remains explicitly checkable even if summary is stale.
  await page.getByRole('button',{name:'Check original checkout',exact:true}).click();
  await page.getByTestId('event-funnel-order-panel').waitFor();
  assert.ok(fixture.requests.filter(r=>r.action==='status').every(r=>r.orderId===orderId));
  assert.equal(fixture.requests.filter(r=>r.action==='prepare').length,0);
  await page.close();
});
test('when everything was paid at earlier steps, the final checkout offers Finish instead of payment',async()=>{
  const page=await open(false,{summary:{currency:'GBP',totalMinor:0,paymentMethods:['free'],atCheckout:true,checkoutStage:null,
    nothingToPay:true,lines:[],settledLines:[{nodeId:'source',ticketId:'A',quantity:1,eventTitle:'Conference',ticketName:'Admission',amountMinor:1000}]}});
  await page.getByTestId('event-funnel-nothing-to-pay').waitFor();
  assert.match(await page.getByTestId('event-funnel-settled-lines').innerText(),/1 × Conference — Admission/);
  assert.equal(await page.getByTestId('event-funnel-submit').count(),0);
  await page.getByTestId('event-funnel-finish').click();
  await page.waitForFunction(()=>true);
  await new Promise(resolve=>setTimeout(resolve,300));
  assert.deepEqual(fixture.requests.filter(r=>r.journey).map(r=>r.journey),[{action:'release',sessionId:id}]);
  assert.equal(fixture.requests.filter(r=>r.action==='prepare').length,0);
  await page.close();
});
test('an accepted complimentary membership is a zero-value cart item, not a separate card',async()=>{
  const page=await open(false,{},{script:arg=>{window.__snapshot=arg;},arg:{session:{id,revision:2,state:'held',journey:{checkoutNow:true}},
    route:{acceptedMembershipNodeIds:['m1']},membershipOffers:{m1:{available:true,name:'2026-2027 Full member',scope:'member',recipientMode:'purchaser'}}}});
  const row=page.getByTestId('event-funnel-cart-membership-m1');
  await row.waitFor();
  assert.match(await row.textContent(),/2026-2027 Full member/);
  assert.match(await row.textContent(),/Complimentary membership/);
  assert.match(await row.locator('[data-label="Total"]').textContent(),/£0\.00/);
  assert.equal(await row.locator('[data-label="Member"]').textContent(),'You');
  assert.equal(await page.getByTestId('journey-membership-accepted').count(),0);
  assert.equal(await page.getByTestId('event-funnel-cart').locator('tbody tr').count(),2);
  await page.close();
});
